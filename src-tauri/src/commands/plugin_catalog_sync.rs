// Виток каталога плагинов (use-plugin-catalog): одна процедура на три повода —
//   • ревизия набора, приехавшая попутно с `/delta` тёплого проекта (как раньше);
//   • независимая проверка: сразу после подключения к хранилищу и раз в
//     `CHECK_EVERY` — `GET /api/storage/v1/plugins` напрямую, без открытых проектов
//     (иначе обработчик задач без открытого проекта о наборе не узнал бы никогда);
//   • кнопка «Проверить сейчас» в окне (`plugin_catalog_check_now`).
//
// Сеть — здесь, решения и проверка — в `PluginCatalogState`: подписи всех build.json
// сверяются ДО первого скачивания, архивы качаются вне замка каталога, ставятся общим
// контуром `install_set_with` (sha256 содержимого, атомарная папка), текущим набор
// становится только целиком. Виток живёт в СВОЕЙ задаче, а не в пульсе хранилища:
// долгая загрузка архива не останавливает дельты, заливку и ping.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use super::plugin_catalog::{
    catalog_sync_enabled, dev_catalog_live, unix_ms_now, CatalogCheckResult, PluginCatalogState,
    PluginCatalogStatus, PluginSet, SetInstallReport,
};
use super::plugin_commands::PluginManagerState;
use crate::storage::StorageService;

/// Такт фонового цикла: ревизию из `/delta` замечаем почти сразу. В покое такт
/// стоит один захват мьютекса и сравнение строк — сети нет.
pub const TICK: Duration = Duration::from_secs(3);
/// Независимая проверка набора без `/delta` — раз в 10 минут.
pub const CHECK_EVERY: Duration = Duration::from_secs(10 * 60);
/// После неудачной независимой проверки — повтор через минуту (design, решение 2).
pub const RETRY_AFTER: Duration = Duration::from_secs(60);

/// Почему виток пошёл к сайту.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Trigger {
    /// Новая ревизия пришла попутно с `/delta`.
    Delta(String),
    /// Независимая проверка: подключение или таймер.
    Direct,
    /// «Проверить сейчас» из окна.
    Manual,
}

/// Итог витка.
#[derive(Debug, Clone)]
pub struct RoundOutcome {
    pub result: CatalogCheckResult,
    pub error: Option<String>,
    pub report: Option<SetInstallReport>,
}

impl RoundOutcome {
    fn plain(result: CatalogCheckResult) -> Self {
        Self {
            result,
            error: None,
            report: None,
        }
    }
    fn failed(error: String) -> Self {
        Self {
            result: CatalogCheckResult::Failed,
            error: Some(error),
            report: None,
        }
    }
}

/// Ответ «Проверить сейчас»: итог этой проверки и свежий снимок состояния.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginCatalogCheck {
    pub result: CatalogCheckResult,
    pub error: Option<String>,
    /// Что установлено и переиспользовано, если набор сменился.
    pub report: Option<SetInstallReport>,
    pub status: PluginCatalogStatus,
}

/// Один виток за раз: фон и кнопка не качают одно и то же параллельно.
static ROUND: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Пора ли независимой проверки: подключились заново (новое поколение `attach`)
/// или подошёл срок.
pub(crate) fn direct_check_due(
    seen_generation: u64,
    generation: u64,
    next_at: Option<Instant>,
    now: Instant,
) -> bool {
    seen_generation != generation || next_at.is_none_or(|at| now >= at)
}

fn dev_state(app: &tauri::AppHandle) -> Result<(bool, std::path::PathBuf), String> {
    let plugins = app.state::<Mutex<PluginManagerState>>();
    let guard = plugins.lock().map_err(|e| e.to_string())?;
    Ok((guard.is_dev, guard.plugins_path.clone()))
}

/// Запустить фоновый цикл один раз на приложение (зовётся из `storage::daemon::start`).
pub fn start(app: tauri::AppHandle) {
    static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if STARTED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let mut seen_generation = 0u64;
        let mut next_direct: Option<Instant> = None;
        loop {
            tokio::time::sleep(TICK).await;
            let svc: tauri::State<'_, StorageService> = app.state();
            if !svc.is_attached().await {
                continue;
            }
            let now = Instant::now();
            let generation = svc.attach_generation();
            if direct_check_due(seen_generation, generation, next_direct, now) {
                seen_generation = generation;
                let outcome = round(&app, Trigger::Direct).await;
                next_direct = Some(
                    now + if outcome.result == CatalogCheckResult::Failed {
                        RETRY_AFTER
                    } else {
                        CHECK_EVERY
                    },
                );
                log_outcome("проверка набора", &outcome);
                continue;
            }
            // Ревизия из `/delta` тёплых проектов — прежний путь, без изменений по сути.
            if let Some(revision) = svc.plugins_revision().await {
                let due = {
                    let catalog = app.state::<Mutex<PluginCatalogState>>();
                    let guard = match catalog.lock() {
                        Ok(g) => g,
                        Err(_) => continue,
                    };
                    guard.should_sync_revision(&revision, now)
                };
                if due {
                    let outcome = round(&app, Trigger::Delta(revision)).await;
                    log_outcome("ревизия набора", &outcome);
                }
            }
        }
    });
}

fn log_outcome(what: &str, outcome: &RoundOutcome) {
    match (&outcome.result, &outcome.report, &outcome.error) {
        (CatalogCheckResult::Installed, Some(r), _) => println!(
            "[storage] набор плагинов {}: установлено {}, переиспользовано {}",
            r.set_number, r.installed, r.reused
        ),
        (CatalogCheckResult::Failed, _, Some(e)) => {
            eprintln!("[storage] каталог плагинов ({what}): {e}")
        }
        _ => {}
    }
}

/// Один виток. Ошибки не выбрасываются, а записываются в состояние каталога
/// (`last_error`, `last_result`) — их показывает окно.
pub async fn round(app: &tauri::AppHandle, trigger: Trigger) -> RoundOutcome {
    let (is_dev, _) = match dev_state(app) {
        Ok(v) => v,
        Err(e) => return RoundOutcome::failed(e),
    };
    if !catalog_sync_enabled(is_dev, dev_catalog_live()) {
        let outcome = RoundOutcome::plain(CatalogCheckResult::Disabled);
        if trigger == Trigger::Manual {
            record(app, &outcome, false);
        }
        return outcome;
    }
    let svc: tauri::State<'_, StorageService> = app.state();
    if !svc.is_attached().await {
        let outcome = RoundOutcome::plain(CatalogCheckResult::NotConnected);
        if trigger == Trigger::Manual {
            record(app, &outcome, false);
        }
        return outcome;
    }

    // Кнопка ждёт идущий виток; фоновый повод при занятом витке просто пропускается
    // (его повторит следующий такт).
    let _round = match trigger {
        Trigger::Manual => ROUND.lock().await,
        _ => match ROUND.try_lock() {
            Ok(g) => g,
            Err(_) => return RoundOutcome::plain(CatalogCheckResult::Unchanged),
        },
    };
    let now = Instant::now();
    if let Trigger::Delta(revision) = &trigger {
        // Пока ждали замок, ревизию мог закрыть другой виток.
        let catalog = app.state::<Mutex<PluginCatalogState>>();
        let due = catalog
            .lock()
            .map(|g| g.should_sync_revision(revision, now))
            .unwrap_or(false);
        if !due {
            return RoundOutcome::plain(CatalogCheckResult::Unchanged);
        }
    }
    set_checking(app, true);
    let outcome = fetch_and_install(app, &svc, &trigger, now).await;
    record(app, &outcome, true);
    outcome
}

fn set_checking(app: &tauri::AppHandle, checking: bool) {
    let catalog = app.state::<Mutex<PluginCatalogState>>();
    if let Ok(mut g) = catalog.lock() {
        g.sync.checking = checking;
        if checking {
            g.sync.last_check_at = Some(unix_ms_now());
        }
    };
}

fn record(app: &tauri::AppHandle, outcome: &RoundOutcome, checked: bool) {
    let catalog = app.state::<Mutex<PluginCatalogState>>();
    if let Ok(mut g) = catalog.lock() {
        g.sync.checking = false;
        let now = unix_ms_now();
        if !checked {
            g.sync.last_check_at = Some(now);
        }
        g.sync.last_result = Some(outcome.result);
        match outcome.result {
            CatalogCheckResult::Installed
            | CatalogCheckResult::Unchanged
            | CatalogCheckResult::NoSet => {
                g.sync.last_success_at = Some(now);
                g.sync.last_error = None;
            }
            CatalogCheckResult::Failed => g.sync.last_error = outcome.error.clone(),
            CatalogCheckResult::Disabled | CatalogCheckResult::NotConnected => {}
        }
    };
}

async fn fetch_and_install(
    app: &tauri::AppHandle,
    svc: &StorageService,
    trigger: &Trigger,
    now: Instant,
) -> RoundOutcome {
    let delta_revision = match trigger {
        Trigger::Delta(r) => Some(r.clone()),
        _ => None,
    };
    let fail = |e: String, revision: Option<&str>| {
        let catalog = app.state::<Mutex<PluginCatalogState>>();
        if let (Ok(mut g), Some(rev)) = (catalog.lock(), revision.or(delta_revision.as_deref())) {
            g.note_sync_failure(rev, now);
        }
        RoundOutcome::failed(e)
    };

    // Сайт записывает, какой набор стоит у машины (как с `/delta`): без открытых
    // проектов `/delta` нет, и админка иначе не узнала бы. Только current, не starter.
    let reported = {
        let catalog = app.state::<Mutex<PluginCatalogState>>();
        let guard = catalog.lock();
        guard.ok().and_then(|g| g.reported_set_number())
    };
    let set = match svc.plugins_set_optional(reported).await {
        Ok(Some(set)) => set,
        Ok(None) => {
            // Каталог для этой машины пуст: работаем на current/starter, ничего не трогаем.
            let catalog = app.state::<Mutex<PluginCatalogState>>();
            if let Ok(mut g) = catalog.lock() {
                g.sync.site_set = None;
                if let Some(rev) = &delta_revision {
                    g.note_sync_success(rev);
                }
            }
            return RoundOutcome::plain(CatalogCheckResult::NoSet);
        }
        Err(e) => return fail(e, None),
    };
    let revision = set.revision.clone();

    // Подписи и совместимость — ДО скачивания; тот же набор уже стоит — ничего не качаем.
    let missing = {
        let catalog = app.state::<Mutex<PluginCatalogState>>();
        let mut g = match catalog.lock() {
            Ok(g) => g,
            Err(e) => return RoundOutcome::failed(e.to_string()),
        };
        g.sync.site_set = Some(set.number);
        if let Err(e) = g.precheck_set(&set) {
            drop(g);
            return fail(e, revision.as_deref());
        }
        match g.set_is_applied(&set) {
            Ok(true) => {
                for rev in revision.iter().chain(delta_revision.iter()) {
                    g.note_sync_success(rev);
                }
                return RoundOutcome::plain(CatalogCheckResult::Unchanged);
            }
            Ok(false) => {}
            Err(e) => {
                drop(g);
                return fail(e, revision.as_deref());
            }
        }
        match missing_archives(&mut g, &set) {
            Ok(m) => m,
            Err(e) => {
                drop(g);
                return fail(e, revision.as_deref());
            }
        }
    };

    let mut archives: std::collections::HashMap<String, Vec<u8>> = std::collections::HashMap::new();
    for (key, url) in &missing {
        match svc.download_bytes(url).await {
            Ok(bytes) => {
                archives.insert(key.clone(), bytes);
            }
            Err(e) => {
                return fail(
                    format!(
                        "набор {} неполон; current не изменён: {}: {}",
                        set.number, key, e
                    ),
                    revision.as_deref(),
                )
            }
        }
    }

    let report = {
        let catalog = app.state::<Mutex<PluginCatalogState>>();
        let mut g = match catalog.lock() {
            Ok(g) => g,
            Err(e) => return RoundOutcome::failed(e.to_string()),
        };
        let outcome = g
            .install_set_with(set, true, |build| {
                archives
                    .get(&build.key())
                    .cloned()
                    .ok_or_else(|| format!("{}: архив не скачан", build.key()))
            })
            .and_then(|report| {
                g.cleanup()
                    .map_err(|e| format!("уборка: {e}"))
                    .map(|_| report)
            });
        let report = match outcome {
            Ok(report) => report,
            Err(e) => {
                drop(g);
                return fail(e, revision.as_deref());
            }
        };
        for rev in revision.iter().chain(delta_revision.iter()) {
            g.note_sync_success(rev);
        }
        // Активированный набор обязан стать видимым без перезапуска окон.
        // Замки: каталог, затем менеджер.
        let plugins = app.state::<Mutex<PluginManagerState>>();
        match plugins.lock() {
            Ok(mut pg) => {
                if let Err(e) = super::plugin_commands::reload_plugins(&mut pg, &mut g) {
                    eprintln!(
                        "[PluginCatalog] список плагинов после набора {}: {}",
                        report.set_number, e
                    );
                }
            }
            Err(e) => eprintln!("[PluginCatalog] менеджер плагинов недоступен: {}", e),
        }
        report
    };
    svc.note_plugin_set(Some(report.set_number)).await;
    {
        use tauri::Emitter;
        let _ = app.emit(
            "plugins-changed",
            serde_json::json!({ "source": "set", "setNumber": report.set_number }),
        );
    }
    RoundOutcome {
        result: CatalogCheckResult::Installed,
        error: None,
        report: Some(report),
    }
}

/// Какие архивы качать: сборки набора, которых нет ни в папке установки, ни в
/// стартовом наборе с тем же хешем.
fn missing_archives(
    catalog: &mut PluginCatalogState,
    set: &PluginSet,
) -> Result<Vec<(String, String)>, String> {
    let mut out = Vec::new();
    for build in &set.builds {
        if catalog.is_build_ready(build)? {
            continue;
        }
        let url = build
            .url
            .clone()
            .ok_or_else(|| format!("{}: в наборе нет ссылки на архив", build.key()))?;
        out.push((build.key(), url));
    }
    Ok(out)
}

fn status_of(app: &tauri::AppHandle, connected: bool) -> Result<PluginCatalogStatus, String> {
    let (is_dev, dev_root) = dev_state(app)?;
    let catalog = app.state::<Mutex<PluginCatalogState>>();
    let mut g = catalog.lock().map_err(|e| e.to_string())?;
    Ok(g.status(
        is_dev,
        &dev_root,
        catalog_sync_enabled(is_dev, dev_catalog_live()),
        connected,
    ))
}

// ==================== IPC ====================

/// Состояние каталога для «Настройки → Plugins»: номера current и starter, итог и
/// время последней проверки, все сборки с источником (набор / starter / вручную /
/// dev / 0.3 / системный), пометками «держит задача» и тем, какую выбирает resolver.
#[tauri::command]
#[specta::specta]
pub async fn plugin_catalog_status(
    app: tauri::AppHandle,
    svc: tauri::State<'_, StorageService>,
) -> Result<PluginCatalogStatus, String> {
    let connected = svc.is_attached().await;
    status_of(&app, connected)
}

/// «Проверить сейчас»: тот же запрос и тот же контур, что фоновый виток
/// (`GET /api/storage/v1/plugins` → подписи → докачка → установка). Частичный набор
/// не активируется. Ждёт идущий фоновый виток, а не запускает второй параллельно.
#[tauri::command]
#[specta::specta]
pub async fn plugin_catalog_check_now(
    app: tauri::AppHandle,
    svc: tauri::State<'_, StorageService>,
) -> Result<PluginCatalogCheck, String> {
    let outcome = round(&app, Trigger::Manual).await;
    let connected = svc.is_attached().await;
    Ok(PluginCatalogCheck {
        result: outcome.result,
        error: outcome.error,
        report: outcome.report,
        status: status_of(&app, connected)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn независимая_проверка_сразу_после_подключения_и_по_таймеру() {
        let now = Instant::now();
        // Первый такт после подключения: поколение сменилось с 0 на 1.
        assert!(direct_check_due(0, 1, Some(now + CHECK_EVERY), now));
        // Переподключение между тактами (1 → 2) — тоже сразу.
        assert!(direct_check_due(1, 2, Some(now + CHECK_EVERY), now));
        // То же подключение, срок не вышел — нет.
        assert!(!direct_check_due(2, 2, Some(now + CHECK_EVERY), now));
        // Срок вышел — да.
        assert!(direct_check_due(2, 2, Some(now), now));
        assert!(direct_check_due(2, 2, None, now));
        // Повтор после сбоя короче обычного срока.
        assert!(RETRY_AFTER < CHECK_EVERY);
    }
}
