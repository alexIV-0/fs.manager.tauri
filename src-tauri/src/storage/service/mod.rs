// Сервис хранилища: владеет состоянием и следит за дисциплиной блокировок.
//
// ── Почему это отдельный слой, а не команды ──────────────────────────────────
// Скачивание гигабайта не должно держать глобальный лок: иначе на время закачки
// встанет весь интерфейс. Поэтому здесь строгое правило:
//
//     глобальный лок берём КОРОТКИМИ порциями — прочитать решение, записать итог.
//     Между ними (presign, передача байтов) он ОТПУЩЕН.
//
// Провайдер и корень зеркала лежат отдельными полями именно ради этого: передача
// не трогает `sync` вообще.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};

use serde::Serialize;
use sha2::{Digest, Sha256};

#[cfg(test)]
use super::index::Index;
use super::paths::{self, parse_mirror_path, under_mirror};
use super::provider::Provider;
use super::state::FileState;
use super::sync::Sync;
use super::types::*;

mod browse;
mod changes;
mod copy;
mod evict_run;
mod hydrate;
mod mutate;
mod projects;
mod put;
mod relocate;
pub use relocate::{DirConflict, ProjectDirRow};

/// Итог освобождения диска от копий одного владельца.
#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DropOwnerReport {
    pub removed: i64,
    pub freed_bytes: i64,
    /// Сколько копий оставили: в них работа, которой в облаке ещё нет.
    pub kept_unsafe: i64,
}

/// Итог выжигания проекта: что ушло, что бэкенд не отдал.
///
/// Считается по каталогу «до минус после», а не сложением удалённых записей: папка
/// удаляется одним запросом с каскадом на стороне бэкенда, и сколько файлов внутри
/// него ушло, из ответа не видно.
#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PurgeReport {
    pub files_deleted: i64,
    pub freed_bytes: i64,
    /// Осталось в облаке. `0` — проект пуст, и в нём осталась только запись самого
    /// проекта (её программа удалить не может, эндпоинта нет).
    pub files_left: i64,
    /// Локальную папку проекта убрали с диска.
    pub local_removed: bool,
    /// Почему папку оставили. `None` — убрали, или её на диске и не было.
    pub local_kept: Option<String>,
    /// Что бэкенд не отдал — с его же текстом отказа. Догадка о причине здесь хуже
    /// цитаты: `options` защищён 403 по контракту, а сеть отваливается своими словами.
    pub skipped: Vec<PurgeSkipped>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PurgeSkipped {
    /// Логический путь внутри проекта (`IN/a.mov`, `options`).
    pub path: String,
    pub error: String,
}

/// Что сделало (или сделает) удаление. Интерфейсу нужно различать: после первой
/// ступени файл остаётся в облаке, после второй — нет.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DeleteStage {
    /// Убрали только локальную копию. Файл остался в облаке.
    LocalCopy,
    /// Копии не было — удалили в облаке.
    Online,
    /// В каталоге записи нет: файл жил только на диске, в облаке удалять нечего.
    LocalOnly,
    /// Вторая ступень требует подтверждения: пока у бэкенда нет корзины, удаление
    /// в облаке необратимо.
    NeedsConfirm,
}

/// Итог переименования в облаке — для интерфейса и логов.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RenameReport {
    pub file_id: String,
    pub old_path: String,
    pub new_path: String,
    pub is_folder: bool,
}

/// Сведения о проекте для прикладного кода: обрабатывать его или нет.
///
/// Три флага рядом, и путать их нельзя (`STORAGE_API.md`, «Processing flags»):
/// `paused` — человек приостановил, `archived` — проект уехал в архив на сайте.
/// Архивность живёт в своём поле, а не в `group_name`: группа отвечает только за
/// раскладку интерфейса сайта.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub project_id: String,
    pub name: String,
    pub archived: bool,
    pub archived_at: Option<String>,
    pub paused: bool,
    /// Владелец проекта (у папки команды — команда). `None` — не известен.
    pub owner_id: Option<String>,
    /// Каталоги в зеркале: `<owner_dir>/<project_dir>`. Имя каталога может нести
    /// метку создателя (`test (ivanov)`), поэтому для людей и описаний обработки —
    /// `name`, а не эти поля.
    pub owner_dir: String,
    pub project_dir: String,
    /// Метка создателя для подписи серым. Только от сайта, суффикс каталога не
    /// разбираем.
    pub creator_tag: Option<String>,
    /// Папка автоматики (`options/options.json` в каталоге) — по данным сайта.
    pub is_automation: bool,
}

/// Имя файла в запросе подписи, которым спрашивают владельца проекта.
///
/// Файл с этим именем НЕ создаётся: подпись — это подпись, объект появляется от PUT.
/// Имя всё равно говорящее — если оно однажды всплывёт в логах бэкенда, должно быть
/// сразу понятно, откуда оно.
const OWNER_PROBE_NAME: &str = "owner-probe.tmp";

/// Как часто опрашивать счётчик отправленных байтов во время заливки.
///
/// Полсекунды — это заметно человеку и почти бесплатно для базы: одна запись за
/// тик, и только когда счётчик реально сдвинулся. У скачивания порог свой (4 МБ) и
/// живёт в цикле чтения чанков: там события идут от сети, а не от таймера.
const PROGRESS_TICK: std::time::Duration = std::time::Duration::from_millis(500);

// ─── Результат гидрации ──────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum EnsureOutcome {
    /// Путь не под зеркалом — вернули как есть. Это самый частый исход и он
    /// бесплатный: локальная рабочая папка, абсолютные пути, режим без облака.
    NotInMirror,
    /// Локальная копия уже актуальна. Ни одного запроса в сеть.
    AlreadyFresh,
    /// Скачали.
    Downloaded,
    /// Файл есть на диске, но в каталоге его нет — значит положили руками.
    /// Его надо ЗАЛИТЬ, а не качать; путь возвращаем как есть.
    LocalOnly,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnsureResult {
    pub path: String,
    pub outcome: EnsureOutcome,
    pub bytes: Option<i64>,
}

/// Одна строка листинга по ФАЙЛОВОМУ пути — то, чем колонки рисуют зеркало.
///
/// Отличие от `StorageDirEntry`: здесь есть `path`, потому что колонкам нужен путь,
/// а не логические координаты. Имя и путь — РАЗНЫЕ поля не случайно: на уровнях
/// клиента и проекта имя человеческое, а путь — реальное место на диске.
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowseEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: Option<i64>,
    /// Идентификатор записи: для файла и папки внутри проекта — `file_id` каталога,
    /// для строки клиента — `client_id`, для строки проекта — `project_id`.
    /// Интерфейсу нужен именно он, чтобы связать строку с сущностью каталога.
    pub file_id: Option<String>,
    pub state: Option<super::FileState>,
    pub aggregate: Option<super::FolderAggregate>,
    pub pinned: bool,
    pub progress: Option<f64>,
    pub error: Option<String>,
    /// Только у строки проекта: проект приостановлен на сайте (`is_paused`).
    ///
    /// Чекбокс во второй колонке обязан это отражать: если человек выключил проект на
    /// сайте, программа не должна его обрабатывать и показывать включённым.
    pub paused: bool,
    /// Только у строки проекта: проект убран в архив на сайте.
    ///
    /// Обработку по нему запускать нельзя, и человек обязан видеть это в колонке —
    /// иначе «почему проект не обрабатывается» отлаживается только чтением БД.
    pub archived: bool,
}

/// Одно имя в папке зеркала — всё, что нужно листингу.
///
/// Отдельно от `BrowseEntry`: тому нужны значки, агрегаты и прогресс, и он платит
/// за них запросом на каждую подпапку. Обработке и плагинам нужен только состав.
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MirrorName {
    /// Имя в папке. При рекурсии — путь относительно запрошенной папки через `/`,
    /// как у `recursive_find_files`.
    pub name: String,
    pub is_folder: bool,
}

/// Строка вкладки «Не в облаке»: файл есть здесь, а в хранилище его нет.
///
/// Зачем отдельный список: значок такого файла видно только в той папке, куда
/// человек зашёл, а вопрос «всё ли я отправил» — про зеркало целиком. Особенно
/// после ручной остановки: такой файл не поедет сам никогда (см. `Pending::decline`),
/// и без списка он остаётся незамеченным навсегда.
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NotUploadedRow {
    pub path: String,
    pub name: String,
    /// Папка относительно корня зеркала — чтобы понять, чей это файл, не читая путь.
    pub folder: String,
    pub size_bytes: i64,
    /// Unix-секунды mtime: по нему сортируется список.
    pub mtime: i64,
    /// `new` — в облаке нет вовсе; `modified` — правили здесь; `stopped` — заливку
    /// остановили вручную, сама она не возобновится.
    pub reason: String,
}

/// Строка вкладки «локальные копии»: файл, который синхронизирован И лежит на диске.
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LocalFileRow {
    pub file_id: String,
    pub name: String,
    pub path: String,
    /// Клиент/проект — чтобы понимать, откуда файл, не читая длинный путь.
    pub project: String,
    pub size_bytes: i64,
    /// Unix-секунды последнего обращения: по нему считается вытеснение.
    pub last_access: i64,
    pub pinned: bool,
}

// ─── Сервис ──────────────────────────────────────────────────────────────────

pub struct StorageService {
    /// Каталог: индекс + провайдер. Лок берём короткими порциями.
    sync: tokio::sync::Mutex<Option<Sync>>,
    /// Копия провайдера для передач — чтобы не трогать `sync` во время скачивания.
    provider: StdMutex<Option<Provider>>,
    mirror_root: StdMutex<PathBuf>,
    /// Выше этого размера выгоднее multipart. Из настроек; в тестах занижаем,
    /// чтобы проверить, что гейт срабатывает ДО передачи байтов.
    multipart_threshold: StdMutex<i64>,
    /// Размер части, если его назначили снаружи. `None` — считаем по файлу
    /// (`part_size_for`). Нужен тестам: иначе любой файл, который можно завести в
    /// тесте, укладывается в одну часть, и ни возобновление, ни порядок частей не
    /// проверить вовсе.
    multipart_part_size: StdMutex<Option<i64>>,
    /// Single-flight: два запроса одного файла качают его один раз, второй ждёт.
    inflight: StdMutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Отменённые передачи. Цикл чтения смотрит сюда между кусками — иначе
    /// «отмена» означала бы «дождаться конца и сделать вид».
    cancelled: StdMutex<std::collections::HashSet<i64>>,
    /// Соответствие «project_id ↔ папки клиента/проекта». Кэш: раскладка нужна
    /// на каждый путь, а меняется только вместе со списком проектов.
    dirs: StdMutex<super::layout::MirrorDirs>,
    /// Кандидаты на заливку: кто сказал «посмотри сюда». Наполняется вотчером и
    /// явными вызовами раннера, разгружается демоном. `Arc` — потому что ту же
    /// очередь держит вотчер в своём потоке.
    pending: Arc<StdMutex<super::pending::Pending>>,
    /// Живой вотчер зеркала. `None` — хранилище не подключено либо слежка не
    /// поднялась (тогда работает редкий полный обход).
    watcher: StdMutex<Option<super::watcher::MirrorWatcher>>,
    /// **Охват синхронизации**: папки владельцев, добавленные в программу через
    /// «+ из облака» (их присылает главное окно, `storage_set_scope`).
    ///
    /// Корень зеркала может делить несколько программ (основная и тестовая сборка
    /// на одной машине), и в нём лежат папки, которых в ЭТОЙ программе нет. Сама
    /// она их не проверяет вовсе: слежка, полный обход, список «Не в облаке»,
    /// сверка правок и перенос каталогов смотрят только сюда. Без этого свежая
    /// программа, указанная на чужое зеркало, принимала каждый его файл за новый и
    /// пыталась залить его заново («conflict: already exists» по кругу).
    ///
    /// Пусто — в охвате нет ничего, а не «всё»: до первого сообщения от окна
    /// безопаснее молчать. Явные команды («залить сейчас», «файл готов» от раннера,
    /// повтор передачи) идут мимо охвата — это прямое указание, а не проверка.
    ///
    /// `Arc` — тот же список читает вотчер в своём потоке. Отключение его не
    /// сбрасывает: это настройка интерфейса, а не состояние подключения.
    scope: Arc<StdMutex<Vec<PathBuf>>>,
    /// Очередь массового скачивания: что человек попросил притащить папками.
    /// Разгружают её фоновые задачи демона — см. `bulk.rs`.
    pub(super) downloads: StdMutex<super::bulk::DownloadQueue>,
    /// До каких проектов дотрагивались и когда. **Это и есть охват синхронизации.**
    ///
    /// Режимов («ленивый»/«активный») нет и не нужно: правило одно — синхронизируется
    /// то, с чем работают. Дотронулись рукой (открыли папку пользователя, зашли в
    /// проект) или кодом (раннер взял проект в виток) — проект становится тёплым и
    /// живёт в опросе дельт. Не трогали `WARM_WINDOW` — выпадает сам.
    ///
    /// Отсюда же и обе картины, которые описывал человек: оператор лазает по папкам,
    /// и тёплым оказывается то, что он открывал; машина обработки трогает один проект
    /// задачи, и только он и синхронизируется — не вся папка пользователя.
    warm: StdMutex<HashMap<String, std::time::Instant>>,
    /// Хэндл приложения — только чтобы сообщать интерфейсу об изменившихся файлах.
    ///
    /// Без этого значок менялся лишь тогда, когда действие начал сам интерфейс:
    /// фоновая передача (префетч, заливка демоном, вытеснение) оставляла на экране
    /// прежнюю картинку — файл уже на диске, а нарисовано «только в облаке».
    app: StdMutex<Option<tauri::AppHandle>>,
    /// Последняя известная ревизия ОБЩИХ СЛОВАРЕЙ. `-1` — ещё не знаем.
    ///
    /// Нужна, чтобы событие «словари изменились» летело в renderer только на
    /// изменение: ревизия приезжает попутным полем каждого `/delta`, то есть раз
    /// в три секунды, и без сравнения интерфейс перечитывал бы словари постоянно.
    known_settings_revision: std::sync::atomic::AtomicI64,
    /// Каталоги проектов, которые не смогли переехать: новое место занято
    /// (`relocate.rs`). Пересобирается каждым тиком переноса.
    dir_conflicts: StdMutex<HashMap<String, relocate::DirConflict>>,
    http: reqwest::Client,
    /// Счётчик подключений: растёт на каждом `attach`. По нему виток каталога
    /// плагинов видит «только что подключились» (в том числе переподключение к
    /// другому сайту между тиками) и сразу спрашивает набор.
    attach_generation: std::sync::atomic::AtomicU64,
}

impl Default for StorageService {
    fn default() -> Self {
        Self::new()
    }
}

impl StorageService {
    pub fn new() -> Self {
        Self {
            sync: tokio::sync::Mutex::new(None),
            provider: StdMutex::new(None),
            mirror_root: StdMutex::new(PathBuf::new()),
            multipart_threshold: StdMutex::new(96 * 1024 * 1024),
            multipart_part_size: StdMutex::new(None),
            inflight: StdMutex::new(HashMap::new()),
            cancelled: StdMutex::new(std::collections::HashSet::new()),
            dirs: StdMutex::new(Default::default()),
            pending: Arc::new(StdMutex::new(super::pending::Pending::new())),
            watcher: StdMutex::new(None),
            scope: Arc::new(StdMutex::new(Vec::new())),
            downloads: StdMutex::new(Default::default()),
            warm: StdMutex::new(HashMap::new()),
            app: StdMutex::new(None),
            known_settings_revision: std::sync::atomic::AtomicI64::new(-1),
            dir_conflicts: StdMutex::new(HashMap::new()),
            http: reqwest::Client::new(),
            attach_generation: std::sync::atomic::AtomicU64::new(0),
        }
    }

    /// Номер подключения (0 — ещё не подключались ни разу).
    pub fn attach_generation(&self) -> u64 {
        self.attach_generation
            .load(std::sync::atomic::Ordering::SeqCst)
    }

    /// Отметить, что с проектом работают. Зовётся из каждой точки касания.
    pub fn touch_project(&self, project_id: &str) {
        self.warm
            .lock()
            .unwrap()
            .insert(project_id.to_string(), std::time::Instant::now());
    }

    /// Проекты, которых касались не позже `window` назад. Остывшие выкидываем тут же:
    /// иначе список рос бы вечно и «ленивое» превратилось бы в «всё подряд».
    pub fn warm_projects(&self, window: std::time::Duration) -> Vec<String> {
        let mut g = self.warm.lock().unwrap();
        let now = std::time::Instant::now();
        g.retain(|_, at| now.duration_since(*at) <= window);
        g.keys().cloned().collect()
    }

    /// Запомнить хэндл приложения — источник события `storage-changed`.
    pub fn set_app(&self, app: tauri::AppHandle) {
        *self.app.lock().unwrap() = Some(app);
    }

    /// Сообщить интерфейсу, что по этим путям изменилось состояние файла.
    ///
    /// Broadcast'ом, без адресата: событие нужно каждому окну, которое рисует
    /// колонки, а `emit_to` в чужое окно до слушателя не дойдёт.
    ///
    /// Тихо ничего не делает, если хэндла нет (тесты, ещё не подключились): значок
    /// не обновится, но операция обязана завершиться нормально.
    pub(super) fn emit_changed(&self, paths: &[String]) {
        if paths.is_empty() {
            return;
        }
        let guard = self.app.lock().unwrap();
        if let Some(app) = guard.as_ref() {
            use tauri::Emitter;
            let _ = app.emit("storage-changed", paths);
        }
    }

    pub async fn attach(&self, sync: Sync, mirror_root: PathBuf) {
        *self.provider.lock().unwrap() = Some(sync.provider.clone());
        *self.mirror_root.lock().unwrap() = mirror_root.clone();
        // Карту строим ДО передачи `sync` внутрь: без неё ни один путь в зеркале
        // не разберётся, и первое же обращение ушло бы мимо каталога.
        Self::build_dirs_into(&self.dirs, &sync);
        *self.sync.lock().await = Some(sync);
        self.attach_generation
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        // Статистика спрашивает корень зеркала глобально: ей надо знать, уедет ли
        // её файл в облако.
        paths::set_global_mirror_root(Some(mirror_root.clone()));
        self.restart_watcher(&mirror_root);
    }

    /// Поднять слежку за зеркалом заново (подключение, смена папки зеркала).
    ///
    /// Не роняем подключение, если слежка не встала: без вотчера программа
    /// работает, просто новые файлы находятся редким полным обходом, а не сразу.
    /// Молча это оставлять тоже нельзя — иначе «почему файл не залился» станет
    /// неотлаживаемым.
    fn restart_watcher(&self, root: &Path) {
        let mut slot = self.watcher.lock().unwrap();
        *slot = None; // старый снимаем ДО поднятия нового: две слежки за одним деревом не нужны
        match super::watcher::start(root, self.pending.clone(), self.scope.clone()) {
            Ok(w) => *slot = Some(w),
            Err(e) => eprintln!("[storage] {e}; заливка будет находить файлы полным обходом"),
        }
    }

    /// Сообщить об изменившихся путях. `ready` — «файл готов, ждать затишья не надо».
    ///
    /// Вне зеркала пути отбрасываются: явный вызов стоит по всему коду, и
    /// разбираться «а это точно облачный путь?» на стороне вызывающего не нужно.
    /// Возвращает, сколько путей принято.
    /// Убрать задачу из списка передач.
    ///
    /// Для упавшей передачи это единственный способ закрыть вопрос: пока строка
    /// висит, список врёт, что что-то ещё не в порядке.
    pub async fn dismiss_transfer(&self, id: i64) -> Result<(), String> {
        self.with_sync(move |s| s.index.delete_transfer(id)).await
    }

    /// Повторить упавшую передачу.
    ///
    /// Заливка ставится обратно в очередь кандидатов сразу (`ready`), без ожидания
    /// «затишья»: файл лежит на диске давно, ждать его дописывания незачем.
    /// Скачивание запускаем задачей — оно может идти минутами, и команда не должна
    /// держать интерфейс.
    ///
    /// Если файла на диске больше нет — это не ошибка передачи, а исчезнувший
    /// источник; задачу тогда просто снимаем и говорим об этом прямо.
    pub async fn retry_transfer(&self, id: i64) -> Result<String, String> {
        let Some((direction, local_path, _)) =
            self.with_sync(move |s| s.index.transfer_row(id)).await?
        else {
            return Err(format!("Передача {id} не найдена"));
        };
        let path = PathBuf::from(&local_path);
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| local_path.clone());

        if direction == "up" {
            if !path.exists() {
                self.dismiss_transfer(id).await?;
                return Ok(format!(
                    "«{name}»: файла больше нет на диске — задача снята"
                ));
            }
            // Спрашиваем ДО постановки в очередь: файл мог доехать в облако с
            // прошлой попытки, и тогда повтор не сделает ничего. Задача при этом
            // исчезнет из списка — а человек так и не узнает, почему. Молчаливое
            // исчезновение хуже отказа.
            if !self.needs_upload(&path).await? {
                self.dismiss_transfer(id).await?;
                return Ok(format!("«{name}» уже синхронизирован — задача снята"));
            }
            // Явное решение человека снимает прошлую остановку.
            self.allow_upload(&path);
            self.mark_dirty(&[path], true);
            self.dismiss_transfer(id).await?;
            return Ok(format!("«{name}» поставлен в очередь заливки"));
        }

        // Скачивание — своей задачей: гидрация большого файла идёт минутами, и
        // команда, которая её дожидается, повесила бы интерфейс.
        let app = self.app.lock().unwrap().clone();
        self.dismiss_transfer(id).await?;
        let Some(app) = app else {
            return Err("Приложение не готово — повтор скачивания недоступен".into());
        };
        tauri::async_runtime::spawn(async move {
            use tauri::Manager;
            let svc: tauri::State<'_, StorageService> = app.state();
            if let Err(e) = svc.ensure_local(&path).await {
                eprintln!("[storage] повтор скачивания не удался: {e}");
            }
        });
        Ok(format!("«{name}»: скачивание перезапущено"))
    }

    /// Снять запрет на автозаливку — по явной команде человека.
    pub fn allow_upload(&self, path: &Path) {
        self.pending.lock().unwrap().allow(path);
    }

    /// Остановлена ли заливка вручную.
    pub fn is_upload_declined(&self, path: &Path) -> bool {
        self.pending.lock().unwrap().is_declined(path)
    }

    pub fn mark_dirty(&self, paths: &[PathBuf], ready: bool) -> usize {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return 0;
        }
        let mut q = self.pending.lock().unwrap();
        let mut accepted = 0;
        for p in paths {
            if !under_mirror(&root, p) {
                continue;
            }
            if ready {
                q.mark_ready(p.clone());
            } else {
                q.touch(p.clone());
            }
            accepted += 1;
        }
        accepted
    }

    /// Задать охват синхронизации — папки, добавленные в программу «+ из облака».
    ///
    /// Список целиком, не дельтой: главное окно присылает его при запуске и на
    /// каждое изменение первой колонки. Пустые строки отбрасываем. Возвращает,
    /// сколько папок в охвате.
    pub fn set_scope(&self, roots: Vec<PathBuf>) -> usize {
        let roots: Vec<PathBuf> = roots
            .into_iter()
            .filter(|r| !r.as_os_str().is_empty())
            .collect();
        let n = roots.len();
        *self.scope.lock().unwrap() = roots;
        n
    }

    /// Лежит ли путь в одной из папок охвата.
    pub fn in_scope(&self, path: &Path) -> bool {
        paths::under_any(&self.scope.lock().unwrap(), path)
    }

    /// Оставить только пути из охвата.
    pub(super) fn retain_in_scope(&self, paths: Vec<PathBuf>) -> Vec<PathBuf> {
        let scope = self.scope.lock().unwrap().clone();
        paths
            .into_iter()
            .filter(|p| paths::under_any(&scope, p))
            .collect()
    }

    /// С каких папок начинать обход зеркала: папки охвата, лежащие под ним.
    ///
    /// Папка выше корня зеркала (или он сам) значит «всё зеркало» — обходим от
    /// корня, а не от неё: иначе обход ушёл бы по всему диску. Папки вне зеркала
    /// отбрасываем — заливать оттуда некуда.
    pub(super) fn scope_walk_roots(&self, mirror_root: &Path) -> Vec<PathBuf> {
        let mut out: Vec<PathBuf> = Vec::new();
        for r in self.scope.lock().unwrap().iter() {
            let start = if under_mirror(mirror_root, r) {
                r.clone()
            } else if under_mirror(r, mirror_root) {
                mirror_root.to_path_buf()
            } else {
                continue;
            };
            // Вложенные и повторы не обходим дважды.
            if out.iter().any(|o| under_mirror(o, &start)) {
                continue;
            }
            out.retain(|o| !under_mirror(&start, o));
            out.push(start);
        }
        out
    }

    /// Объявить готовыми всех накопившихся кандидатов. Конец витка обработки:
    /// писать больше некому, ждать затишья незачем.
    pub fn flush_pending(&self) -> usize {
        self.pending.lock().unwrap().mark_all_ready()
    }

    /// Забрать кандидатов, которых пора заливать.
    pub fn take_upload_candidates(&self, quiet_pulses: u32, limit: usize) -> Vec<PathBuf> {
        self.pending
            .lock()
            .unwrap()
            .collect_ready(stat_for_pending, quiet_pulses, limit)
    }

    /// Очередь потеряла картину (было слишком много событий разом) — нужен
    /// полный обход. Флаг снимается тем же вызовом: обход всё подберёт.
    pub fn take_pending_overflow(&self) -> bool {
        let mut q = self.pending.lock().unwrap();
        let over = q.overflowed();
        if over {
            q.clear_overflow();
        }
        over
    }

    /// Заход закончил с файлом — убрать его из «взятых» в списке очереди.
    pub fn finish_upload_candidate(&self, path: &Path) {
        self.pending.lock().unwrap().finish(path);
    }

    /// Очередь заливки целиком, по порядку — для вкладки «Передачи».
    pub fn upload_queue(&self) -> Vec<super::pending::UploadQueueItem> {
        self.pending.lock().unwrap().snapshot()
    }

    pub fn pending_len(&self) -> usize {
        self.pending.lock().unwrap().len()
    }

    /// Поднята ли слежка за зеркалом и за тем ли корнем.
    ///
    /// Второе не придирка: корень зеркала меняется в настройках, а вотчер живёт с
    /// того момента, когда его подняли. Слежка за прошлой папкой выглядит как
    /// работающая, но не увидит ни одного файла.
    pub fn is_watching(&self) -> bool {
        let root = self.mirror_root();
        match self.watcher.lock().unwrap().as_ref() {
            Some(w) => w.root() == root,
            None => false,
        }
    }

    /// Отпустить хранилище: клиент больше не поднят.
    ///
    /// Локальные копии и индекс НЕ трогаем: файлы на диске принадлежат человеку, а
    /// индекс пригодится при следующем подключении. Отключение — это про «клиент
    /// больше не работает», а не про «сотри всё».
    pub async fn detach(&self) {
        *self.sync.lock().await = None;
        *self.provider.lock().unwrap() = None;
        *self.mirror_root.lock().unwrap() = PathBuf::new();
        *self.dirs.lock().unwrap() = Default::default();
        // Незавершённые передачи брошены вместе с провайдером — чистим отметки,
        // иначе следующая передача с тем же id считалась бы отменённой.
        self.cancelled.lock().unwrap().clear();
        self.inflight.lock().unwrap().clear();
        // Слежку снимаем и очередь чистим: путь без подключения залить некуда, а
        // остаться она может только мусором к следующему подключению — где корень
        // зеркала уже может быть другим.
        *self.watcher.lock().unwrap() = None;
        self.pending.lock().unwrap().clear();
        // То же и у массового скачивания: пути без подключения качать некуда, а к
        // следующему подключению корень зеркала может быть уже другим.
        self.downloads.lock().unwrap().clear();
        self.dir_conflicts.lock().unwrap().clear();
        paths::set_global_mirror_root(None);
    }

    fn build_dirs_into(slot: &StdMutex<super::layout::MirrorDirs>, sync: &Sync) {
        // Первый уровень зеркала — ВЛАДЕЛЕЦ проекта, не клиент: `client_id` в живых
        // данных не заполнен, а раскладка бакета `projects/{userId}/{projectId}/…`
        // даёт пользователя всегда. Имена владельцев бэкенд пока не отдаёт — тогда
        // папка называется идентификатором.
        let users = sync.index.users().unwrap_or_default();
        let projects = sync.index.projects(None).unwrap_or_default();
        // Где каталоги лежат сейчас: при совпадении имён каталог остаётся за тем,
        // кто его уже занимает (`relocate.rs`).
        let held = sync.index.project_dirs().unwrap_or_default();
        *slot.lock().unwrap() =
            super::layout::MirrorDirs::build_with_held(&users, &projects, &held);
    }

    /// Узнать владельцев проектов, о которых бэкенд умолчал.
    ///
    /// Пока `/projects` не отдаёт `userId`, владелец берётся из ключа
    /// (`projects/{userId}/{projectId}/…`) — двумя способами, и порядок важен:
    ///
    /// 1. **ключ из индекса** — бесплатно, если дерево проекта уже загружено;
    /// 2. **`/presign` на PUT** — один запрос, ноль байт. Ключ бэкенд строит сам из
    ///    владельца проекта (`projectUploadObjectKey(access.ownerId, …)`), а объекта
    ///    при этом НЕ создаёт: подписанная ссылка — это только подпись, файл в
    ///    хранилище появляется от PUT, а строка в каталоге — от `/notify`. Ни того,
    ///    ни другого мы не делаем.
    ///
    /// Второй способ и есть настоящий: он работает у **пустого** проекта, где ключей
    /// нет вообще. Первая версия умела только первый способ — и у человека
    /// определились владельцы лишь двух проектов из пяти: у двух каталог пуст, а у
    /// третьего в нём лежали только папки, а у папок ключей не бывает.
    ///
    /// Возвращает, сколько владельцев определили.
    pub async fn discover_owners(&self) -> Result<usize, String> {
        let unknown = self.with_sync(|s| s.index.projects_without_owner()).await?;
        if unknown.is_empty() {
            return Ok(0);
        }

        let mut found = 0;
        for pid in unknown {
            match self.owner_of_project(&pid).await {
                Ok(Some(owner)) => {
                    let pid2 = pid.clone();
                    self.with_sync(move |s| s.index.set_project_owner(&pid2, &owner))
                        .await?;
                    found += 1;
                }
                Ok(None) => {}
                // Один недоступный проект не должен ронять раскладку остальных:
                // права могли не дать именно на него.
                Err(e) => eprintln!("[storage] владелец {pid} не определён: {e}"),
            }
        }

        if found > 0 {
            // Карта строится из владельцев — без пересборки новые папки не появятся.
            self.refresh_dirs().await;
        }
        Ok(found)
    }

    async fn owner_of_project(&self, project_id: &str) -> Result<Option<String>, String> {
        // Дешёвый путь: ключ уже лежит в индексе.
        let key = self
            .with_sync({
                let pid = project_id.to_string();
                move |s| s.index.any_s3_key(&pid)
            })
            .await?;
        if let Some(owner) = key
            .as_deref()
            .and_then(|k| super::layout::owner_from_s3_key(k, project_id))
        {
            return Ok(Some(owner));
        }

        // Спрашиваем бэкенд: он выпишет ключ, из которого владелец и виден.
        let provider = self
            .provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        let resp = provider
            .presign_put(
                project_id,
                "",
                OWNER_PROBE_NAME,
                "application/octet-stream",
                Some(60),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        Ok(super::layout::owner_from_s3_key(&resp.s3_key, project_id))
    }

    /// Пересобрать раскладку — после обновления списка проектов. Переименовали
    /// проект на сайте: имя папки обязано поехать следом, иначе пути перестанут
    /// разбираться и файлы «пропадут» из колонок.
    pub async fn refresh_dirs(&self) {
        let g = self.sync.lock().await;
        if let Some(s) = g.as_ref() {
            Self::build_dirs_into(&self.dirs, s);
        }
    }

    pub fn dirs(&self) -> super::layout::MirrorDirs {
        self.dirs.lock().unwrap().clone()
    }

    pub async fn is_attached(&self) -> bool {
        self.sync.lock().await.is_some()
    }

    #[cfg(test)]
    pub fn set_multipart_threshold(&self, bytes: i64) {
        *self.multipart_threshold.lock().unwrap() = bytes;
    }

    #[cfg(test)]
    pub fn set_multipart_part_size(&self, bytes: i64) {
        *self.multipart_part_size.lock().unwrap() = Some(bytes);
    }

    /// Размер части для этого файла: назначенный снаружи, если он годится, иначе
    /// расчётный. Негодный (файл не влезает в потолок числа частей) молча
    /// заменяем расчётным — назначение размера это подсказка, а не приказ ценой
    /// отказа протокола.
    pub(super) fn part_size_for_file(&self, size: i64) -> i64 {
        let forced = *self.multipart_part_size.lock().unwrap();
        match forced {
            Some(p)
                if p > 0
                    && crate::storage::upload::parts_count(size, p)
                        <= crate::storage::upload::MAX_PARTS =>
            {
                p
            }
            _ => crate::storage::upload::part_size_for(size),
        }
    }

    pub fn mirror_root_str(&self) -> String {
        self.mirror_root
            .lock()
            .unwrap()
            .to_string_lossy()
            .to_string()
    }

    pub(super) fn mirror_root(&self) -> PathBuf {
        self.mirror_root.lock().unwrap().clone()
    }

    fn provider(&self) -> Option<Provider> {
        self.provider.lock().unwrap().clone()
    }

    // ─── Очередь задач ───────────────────────────────────────────────────────
    //
    // Очередь к синхронизации каталога отношения не имеет и через `Sync` не идёт: там
    // лок держится на время обхода дерева, а очередь дёргается на каждом пульсе и
    // должна отвечать мгновенно. Поэтому — прямо через провайдера.
    //
    // Идентичность машины подставляется здесь, а не приходит от вызывающего: она одна
    // на процесс, и давать renderer'у возможность прислать чужой uuid незачем.

    fn require_provider(&self) -> Result<Provider, String> {
        self.provider()
            .ok_or_else(|| "Хранилище не подключено".to_string())
    }

    fn machine(&self) -> (&'static str, &'static str) {
        let id = crate::machine::identity();
        (id.uuid.as_str(), id.label.as_str())
    }

    // ─── Общие словари ───────────────────────────────────────────────────────

    /// Прочитать словари с сервера. Пустой список доменов — все.
    pub async fn settings_get(&self, domains: Vec<String>) -> Result<SettingsDocument, String> {
        let p = self.require_provider()?;
        p.settings_get(&domains).await.map_err(|e| e.to_string())
    }

    /// Записать словари от известной ревизии. 409 доезжает результатом
    /// (`conflict = true`), а не ошибкой — см. `SettingsPutResult`.
    pub async fn settings_put(
        &self,
        base_revision: i64,
        domains: serde_json::Value,
    ) -> Result<SettingsPutResult, String> {
        let p = self.require_provider()?;
        let out = p
            .settings_put(base_revision, domains)
            .await
            .map_err(|e| e.to_string())?;
        // Свою же запись запоминаем как известную: иначе первый же `/delta` после
        // записи сообщил бы «ревизия изменилась» и renderer пошёл бы тянуть то, что
        // только что сам и отправил.
        if !out.conflict {
            self.known_settings_revision
                .store(out.document.revision, std::sync::atomic::Ordering::Relaxed);
        }
        Ok(out)
    }

    /// Сообщить интерфейсу, что общие словари на сервере изменились.
    ///
    /// Зовётся после догона проекта: ревизия приезжает попутным полем `/delta`,
    /// поэтому отдельного поллинга нет. Событие эмитится ТОЛЬКО на изменение —
    /// иначе renderer тянул бы словари каждые три секунды.
    fn emit_settings_revision(&self, revision: i64) {
        use std::sync::atomic::Ordering;
        let known = self.known_settings_revision.load(Ordering::Relaxed);
        if known == revision {
            return;
        }
        self.known_settings_revision
            .store(revision, Ordering::Relaxed);
        // Первое известное значение — не «изменилось»: при подключении словари
        // читаются безусловно, и лишнее событие только удвоило бы запрос.
        if known < 0 {
            return;
        }
        let guard = self.app.lock().unwrap();
        if let Some(app) = guard.as_ref() {
            use tauri::Emitter;
            let _ = app.emit("settings-revision-changed", revision);
        }
    }

    // ─── Каталог плагинов (use-plugin-catalog) ───────────────────────────────

    /// Ревизия набора плагинов из последнего `/delta`. `None` — хранилище не
    /// подключено либо сайт о плагинах для этой машины не рассказывает.
    pub async fn plugins_revision(&self) -> Option<String> {
        let g = self.sync.lock().await;
        g.as_ref().and_then(|s| s.plugins_revision.clone())
    }

    /// Запомнить номер установленного набора: уезжает параметром `pluginSet` в
    /// каждый следующий `/delta`, чтобы сайт считал эффективный набор с учётом
    /// того, что уже стоит на машине.
    pub async fn note_plugin_set(&self, number: Option<u64>) {
        let mut g = self.sync.lock().await;
        if let Some(s) = g.as_mut() {
            s.plugin_set = number;
        }
    }

    /// Набор плагинов для этой машины: машинный DTO сайта — подписанные байты
    /// `buildJson`, подписи и часовые ссылки. Подписи и хеши проверяет общий
    /// контур установки; здесь — только то, что сайт ответил на наш запрос `api`.
    /// `current_set` — номер текущего набора машины (не стартового): сайт его записывает.
    pub async fn plugins_set(
        &self,
        current_set: Option<u64>,
    ) -> Result<crate::commands::plugin_catalog::PluginSet, String> {
        let p = self.require_provider()?;
        let set = p
            .plugins_set(
                env!("CARGO_PKG_VERSION"),
                super::client::PLUGIN_API_VERSIONS,
                current_set,
            )
            .await
            .map_err(|e| e.to_string())?;
        set.check_requested_api(super::client::PLUGIN_API_VERSIONS)?;
        Ok(set)
    }

    /// То же, что `plugins_set`, но «набора нет» (404 `no-plugin-set` — каталог пуст
    /// или сайт без каталога) — это `Ok(None)`, а не ошибка: машина просто работает на
    /// своём current/starter. Для независимой проверки набора (без `/delta`).
    pub async fn plugins_set_optional(
        &self,
        current_set: Option<u64>,
    ) -> Result<Option<crate::commands::plugin_catalog::PluginSet>, String> {
        let p = self.require_provider()?;
        match p
            .plugins_set(
                env!("CARGO_PKG_VERSION"),
                super::client::PLUGIN_API_VERSIONS,
                current_set,
            )
            .await
        {
            Ok(set) => {
                set.check_requested_api(super::client::PLUGIN_API_VERSIONS)?;
                Ok(Some(set))
            }
            Err(super::types::StorageError::NotFound(_)) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Скачать архив плагина по подписанной ссылке. Клиент передачи с таймаутами
    /// (соединение 15 с, простой 60 с — `http_client::transfer`) плюс общий потолок
    /// на запрос `PLUGIN_ARCHIVE_TIMEOUT`: зависшая или ползущая ссылка заканчивается
    /// ошибкой, набор не активируется, виток повторяется позже. `self.http` (без
    /// таймаутов, им ходят заливки и докачки зеркала) сюда намеренно не берётся.
    pub async fn download_bytes(&self, url: &str) -> Result<Vec<u8>, String> {
        download_archive(
            crate::commands::http_client::transfer(),
            url,
            PLUGIN_ARCHIVE_TIMEOUT,
        )
        .await
    }

    pub async fn queue_ping(&self) -> Result<i64, String> {
        let p = self.require_provider()?;
        let (uuid, hostname) = self.machine();
        p.queue_ping(&super::client::MachineRef { uuid, hostname })
            .await
            .map_err(|e| e.to_string())
    }

    /// Отправить паспорт машины. Ошибка — с видом: демон повторяет только сетевые.
    pub async fn queue_passport(
        &self,
        passport: serde_json::Value,
    ) -> Result<(), super::types::StorageError> {
        let p = self
            .require_provider()
            .map_err(super::types::StorageError::NotConfigured)?;
        let (uuid, hostname) = self.machine();
        p.queue_passport(&super::client::MachineRef { uuid, hostname }, passport)
            .await
    }

    // ─── Пресеты библиотеки (add-preset-library) ─────────────────────────────

    /// Операция API пресетов от имени токена программы. Токен остаётся здесь: окно получает
    /// только статус и тело ответа.
    pub async fn presets(&self, op: PresetsOp) -> Result<PresetHttp, String> {
        let p = self.require_provider()?;
        p.presets(&op).await.map_err(|e| e.to_string())
    }

    // ─── Сейф вендорских ключей ──────────────────────────────────────────────

    pub async fn vault_keys(
        &self,
        services: &[String],
        known: &std::collections::BTreeMap<String, VendorKnownKey>,
        task_id: Option<&str>,
        team_id: Option<&str>,
    ) -> Result<VendorKeysResponse, String> {
        let p = self.require_provider()?;
        p.vault_keys(services, known, task_id, team_id)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn vault_usage(
        &self,
        task_id: Option<&str>,
        run_id: Option<&str>,
        entries: &[VendorUsageEntry],
        jobs: &[VendorUsageJob],
    ) -> Result<VendorUsageResult, String> {
        let p = self.require_provider()?;
        p.vault_usage(task_id, run_id, entries, jobs)
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn queue_claim(&self) -> Result<Option<QueueTask>, String> {
        let p = self.require_provider()?;
        let (uuid, hostname) = self.machine();
        p.queue_claim(&super::client::MachineRef { uuid, hostname })
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn queue_progress(
        &self,
        task_id: &str,
        step_id: &str,
        status: QueueStepStatus,
        message: Option<&str>,
    ) -> Result<(), String> {
        let p = self.require_provider()?;
        let (uuid, hostname) = self.machine();
        // Сообщение шага уезжает на сайт и оседает в его журнале. Затираем здесь, а
        // не у вызывающего: точек вызова со временем станет больше, а забытая точка
        // означает ключ в чужом хранилище логов (VENDOR_KEYS_CONTRACT.md §3).
        let safe = message.map(crate::redact::redact_secrets);
        p.queue_progress(
            &super::client::MachineRef { uuid, hostname },
            task_id,
            step_id,
            status,
            safe.as_deref(),
        )
        .await
        .map_err(|e| e.to_string())
    }

    pub async fn queue_done(
        &self,
        task_id: &str,
        out_files: Vec<String>,
        out_files_by_node: Option<Vec<super::types::OutFileByNode>>,
        total_cost: f64,
    ) -> Result<(), String> {
        let p = self.require_provider()?;
        let (uuid, hostname) = self.machine();
        p.queue_done(
            &super::client::MachineRef { uuid, hostname },
            task_id,
            out_files,
            out_files_by_node,
            total_cost,
        )
        .await
        .map_err(|e| e.to_string())
    }

    pub async fn queue_failed(&self, task_id: &str, error: &str) -> Result<(), String> {
        let p = self.require_provider()?;
        let (uuid, hostname) = self.machine();
        p.queue_failed(
            &super::client::MachineRef { uuid, hostname },
            task_id,
            error,
        )
        .await
        .map_err(|e| e.to_string())
    }

    pub async fn queue_release(&self, task_id: &str) -> Result<(), String> {
        let p = self.require_provider()?;
        let (uuid, hostname) = self.machine();
        p.queue_release(&super::client::MachineRef { uuid, hostname }, task_id)
            .await
            .map_err(|e| e.to_string())
    }

    /// Короткий доступ к каталогу. Внутри замыкания `.await` быть не должно —
    /// в этом весь смысл дисциплины.
    pub async fn with_sync<T>(
        &self,
        f: impl FnOnce(&mut Sync) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut g = self.sync.lock().await;
        let s = g
            .as_mut()
            .ok_or_else(|| "Хранилище не подключено".to_string())?;
        f(s)
    }

    /// Асинхронная работа с каталогом (обход дерева, дельты). Здесь лок держится
    /// дольше — это осознанно: сетевые вызовы каталога короткие, а гонок с ними
    /// быть не должно.
    pub async fn sync_mut(&self) -> tokio::sync::MutexGuard<'_, Option<Sync>> {
        self.sync.lock().await
    }

    /// Только для тестов: достать мок, чтобы проверить, что и как мы ему прислали.
    #[cfg(test)]
    pub async fn mock_handle(&self) -> Option<super::mock::MockApi> {
        match self.provider()? {
            Provider::Mock(m) => Some(m),
            _ => None,
        }
    }

    /// Только для тестов: изобразить бэкенд с multipart, чтобы проверить гейт.
    #[cfg(test)]
    pub async fn force_caps_multipart(&self, on: bool) {
        if let Some(Provider::Mock(m)) = self.provider() {
            m.with(|s| s.caps.multipart = on);
        }
        let mut g = self.sync.lock().await;
        if let Some(s) = g.as_mut() {
            let _ = s.refresh_capabilities().await;
        }
    }

    /// Части, с которыми пришёл последний `complete`. Только для тестов: порядок
    /// и полнота списка — то, из чего хранилище склеивает объект.
    #[cfg(test)]
    pub async fn mock_parts(&self) -> Vec<super::types::MultipartPart> {
        match self.provider() {
            Some(Provider::Mock(m)) => m.with(|s| s.last_multipart_parts.clone()),
            _ => Vec::new(),
        }
    }

    /// Сколько раз заводили multipart-сессию. По этому числу отличается
    /// возобновление от заливки заново — снаружи они выглядят одинаково.
    #[cfg(test)]
    pub async fn mock_creates(&self) -> usize {
        match self.provider() {
            Some(Provider::Mock(m)) => m.with(|s| s.multipart_creates),
            _ => 0,
        }
    }

    #[cfg(test)]
    pub async fn mock_aborts(&self) -> usize {
        match self.provider() {
            Some(Provider::Mock(m)) => m.with(|s| s.multipart_aborts),
            _ => 0,
        }
    }

    /// Путь в зеркале для записи каталога. Строится из ЛОГИЧЕСКОГО пути
    /// (`folder_path` + `name`), не из `s3_key`: ключ непрозрачный, и по нему на
    /// диске появились бы папки вида `a3f9c1-clip.mov`.
    pub async fn mirror_path_for(&self, file_id: &str) -> Result<String, String> {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return Err("Папка зеркала не настроена".into());
        }
        let id = file_id.to_string();
        let e = self
            .with_sync(move |s| s.index.entry(&id))
            .await?
            .ok_or_else(|| format!("Нет такой записи: {file_id}"))?;
        paths::mirror_path(&root, &self.dirs(), &e.project_id, &e.folder_path, &e.name)
            .map(|p| p.to_string_lossy().to_string())
            .ok_or_else(|| format!("Проект {} не найден в раскладке зеркала", e.project_id))
    }

    /// Путь в зеркале по ЛОГИЧЕСКОМУ адресу — проект + `folder_path` + `name`, без
    /// записи в каталоге. Нужен для источников, у которых записи нет вовсе: папка в
    /// `IN` в каталоге не значится (папки там — производное от путей файлов), и
    /// задача на неё приходит без `file_id`.
    pub fn mirror_path_at(
        &self,
        project_id: &str,
        folder_path: &str,
        name: &str,
    ) -> Result<String, String> {
        let root = self.mirror_root();
        if root.as_os_str().is_empty() {
            return Err("Папка зеркала не настроена".into());
        }
        paths::mirror_path(&root, &self.dirs(), project_id, folder_path, name)
            .map(|p| p.to_string_lossy().to_string())
            .ok_or_else(|| format!("Проект {project_id} не найден в раскладке зеркала"))
    }

    /// Отменить передачу. Само прерывание происходит в цикле чтения: он проверяет
    /// флаг между кусками и бросает недокачанный `.part`.
    pub async fn cancel_transfer(&self, id: i64) -> Result<(), String> {
        self.cancelled.lock().unwrap().insert(id);

        // Остановленную ЗАЛИВКУ нельзя молча начинать заново. Полный обход зеркала
        // (страховка раз в 10 минут) видит «файл на диске есть, в облаке нет» и
        // ставит его в очередь снова — то есть через несколько минут программа
        // спорила бы с человеком, который только что нажал «Остановить».
        // Запрет снимается изменением файла или явной командой, см. `Pending::decline`.
        if let Ok(Some((direction, local_path, _))) =
            self.with_sync(move |s| s.index.transfer_row(id)).await
        {
            if direction == "up" {
                let path = PathBuf::from(local_path);
                let seen = std::fs::metadata(&path).ok().map(|m| super::pending::Seen {
                    size: m.len(),
                    mtime: m
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_secs() as i64)
                        .unwrap_or(0),
                });
                self.pending.lock().unwrap().decline(path, seen);
            }
        }

        self.with_sync(move |s| s.index.finish_transfer(id, Some("отменено")))
            .await
    }

    fn is_cancelled(&self, id: i64) -> bool {
        self.cancelled.lock().unwrap().contains(&id)
    }

    fn forget_cancel(&self, id: i64) {
        self.cancelled.lock().unwrap().remove(&id);
    }

    pub async fn transfers(&self, limit: i64) -> Result<Vec<super::TransferRow>, String> {
        self.with_sync(move |s| s.index.list_transfers(limit)).await
    }

    /// Пути идущих передач — чтобы обновлять их строки, пока они качаются.
    pub async fn active_transfer_paths(&self) -> Result<Vec<String>, String> {
        self.with_sync(|s| s.index.active_transfer_paths()).await
    }

    pub async fn clear_finished_transfers(&self) -> Result<i64, String> {
        self.with_sync(|s| s.index.clear_finished_transfers()).await
    }

    fn file_lock(&self, file_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut m = self.inflight.lock().unwrap();
        m.entry(file_id.to_string())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    }

    fn drop_file_lock(&self, file_id: &str) {
        let mut m = self.inflight.lock().unwrap();
        if let Some(l) = m.get(file_id) {
            // Убираем только если на него больше никто не держится: иначе
            // следующий ждущий возьмёт уже другой мьютекс и single-flight сломается.
            if Arc::strong_count(l) == 1 {
                m.remove(file_id);
            }
        }
    }
}

// ─── Заливка ─────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UploadResult {
    /// Пусто у сайдкара: строки в каталоге у служебных JSON-ов нет вовсе.
    pub file_id: String,
    /// Пусто у сайдкара: ключ ему назначает бэкенд, и он канонический, не физический.
    pub s3_key: String,
    pub bytes: i64,
    pub strategy: super::upload::UploadStrategy,
    /// Ушло каналом сайдкаров (`PUT /sidecars`), а не `presign` + `notify`.
    #[serde(default)]
    pub sidecar: bool,
}

// ─── Сведения о пути без гидрации ────────────────────────────────────────────

/// Ответ на «что это за путь» БЕЗ скачивания.
///
/// Нужен там, где коду нужны метаданные, а не содержимое: проверки существования
/// и `stat` при обходе дерева. Если бы они гидратировали, первый же обход проекта
/// скачал бы весь архив.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    /// Путь под зеркалом. `false` — обычный локальный файл, всё как раньше.
    pub in_mirror: bool,
    /// Существует ли: на диске ИЛИ в облаке. Для кода, решающего «обрабатывать
    /// или пропустить», облачный файл существует — он просто ещё не здесь.
    pub exists: bool,
    /// Есть ли локальная копия прямо сейчас.
    pub local: bool,
    pub is_folder: bool,
    pub size: Option<i64>,
    /// Unix seconds. Для облачного файла — исходное время из каталога.
    pub mtime: Option<i64>,
    pub file_id: Option<String>,
}

/// Чем объясняется расхождение файла — обе стороны и baseline между ними.
///
/// Зачем отдельно от `PathInfo`: тот отвечает на «существует ли и какой размер», а
/// здесь вопрос человека у значка «в облаке новее»: **что с чем сравнили**. Значок
/// говорит вывод, а сравнить числа глазами до этого было нельзя — и любое действие
/// приходилось выбирать вслепую.
///
/// Всё, кроме `local_size`/`local_mtime`, приходит из каталога. Эти два — один
/// `stat`, и он здесь уместен: спрашивают про ОДИН файл и по явному наведению, а не
/// на каждую строку листинга.
#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SyncDetail {
    pub in_mirror: bool,
    /// `None` — каталог про этот путь ничего не знает (файл только на диске).
    pub state: Option<FileState>,
    pub local_exists: bool,
    pub local_size: Option<i64>,
    /// Unix-секунды: время копии на диске СЕЙЧАС.
    pub local_mtime: Option<i64>,
    /// Каким файл был на момент последней синхронизации.
    pub base_size: Option<i64>,
    pub base_mtime: Option<i64>,
    /// Когда синхронизировали последний раз (unix-секунды).
    pub synced_at: Option<i64>,
    pub remote_size: Option<i64>,
    /// Время файла в облаке. Обычно `null`: бэкенд его не отдаёт, а выдумывать
    /// нельзя — «неизвестно» обязано остаться «неизвестно». Поэтому «что новее»
    /// интерфейс говорит состоянием, а числами — только тем, что знает точно.
    pub remote_mtime: Option<i64>,
}

// ─── Копирование из зеркала («переписать устаревший») ────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CopyAction {
    /// Скопировали.
    Copied,
    /// Файл на месте уже есть, а перезапись не разрешена.
    SkippedExists,
    /// Файл на месте есть и сделан из ТОЙ ЖЕ версии источника. Ничего не качали.
    SkippedUpToDate,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CopyReport {
    pub action: CopyAction,
    pub bytes: Option<i64>,
    /// Пришлось ли скачивать источник. `false` при `SkippedUpToDate` — в этом весь смысл.
    pub hydrated: bool,
}

fn now_sec() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Убрать путь с диска, не считая отсутствие ошибкой.
///
/// Файла может не быть штатно: облачный файл не скачан, или прошлый прогон
/// оборвался. Возвращает 1, если что-то реально удалили.
///
/// Раньше здесь был свой `std::fs::remove_*`, а ЛЮБАЯ ошибка `metadata` — включая
/// «отказано в доступе» — трактовалась как «файла нет» и возвращала `Ok(0)`, то
/// есть успех. Теперь «нет» означает только `NotFound`, всё остальное уезжает
/// наверх ошибкой: молчаливый успех при живом файле на диске — ровно то, из-за
/// чего исходники переживали «удалить после обработки».
fn remove_path(path: &Path) -> Result<usize, String> {
    let removed = crate::commands::fs_remove::remove_with_retry(path)?;
    Ok(if removed { 1 } else { 0 })
}

/// Осмотр кандидата для очереди заливки: размер и время, либо `None`.
///
/// Папка отдаёт `None` осознанно: событие файловой системы приходит и на папку
/// (её mtime меняется, когда внутри появился файл), а заливать папку нечем —
/// в каталоге она строка, а не объект.
fn stat_for_pending(path: &Path) -> Option<super::pending::Seen> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    Some(super::pending::Seen {
        size: meta.len(),
        mtime: file_mtime(path).unwrap_or(0),
    })
}

fn file_mtime(path: &Path) -> Option<i64> {
    std::fs::metadata(path)
        .ok()?
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs() as i64)
}

/// Общий потолок на скачивание ОДНОГО архива плагина. Сборки — десятки килобайт,
/// редкие с бинарником-хелпером — до сотен мегабайт: 15 минут хватает и на медленной
/// линии, а ссылка, которая «отвечает по байту в минуту», всё равно кончится.
pub const PLUGIN_ARCHIVE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15 * 60);

/// Скачать архив с общим таймаутом запроса (включая тело). Отдельно от сервиса —
/// чтобы проверить потолок тестом на локальном зависшем сервере.
pub(crate) async fn download_archive(
    client: &reqwest::Client,
    url: &str,
    total: std::time::Duration,
) -> Result<Vec<u8>, String> {
    let resp = client
        .get(url)
        .timeout(total)
        .send()
        .await
        // without_url: текст ошибки reqwest иначе несёт ссылку с подписью целиком.
        .map_err(|e| format!("архив {}: {}", redact_query(url), e.without_url()))?;
    if !resp.status().is_success() {
        return Err(format!(
            "архив {}: HTTP {}",
            redact_query(url),
            resp.status()
        ));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("архив {}: {}", redact_query(url), e.without_url()))?;
    Ok(bytes.to_vec())
}

/// Подписанная ссылка без параметров подписи — в журнал и в статус каталога.
fn redact_query(url: &str) -> &str {
    url.split('?').next().unwrap_or(url)
}

// ─── Тесты ───────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests;

#[cfg(test)]
mod download_tests {
    use super::*;

    /// Сервер принимает соединение и молчит: без общего таймаута запрос висел бы
    /// вечно и держал виток каталога.
    #[tokio::test]
    async fn зависшая_ссылка_заканчивается_ошибкой_по_таймауту() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (sock, _) = listener.accept().await.unwrap();
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
            drop(sock);
        });
        let started = std::time::Instant::now();
        let err = download_archive(
            crate::commands::http_client::transfer(),
            &format!("http://{addr}/a.zip?X-Amz-Signature=secret"),
            std::time::Duration::from_millis(500),
        )
        .await
        .unwrap_err();
        assert!(
            started.elapsed() < std::time::Duration::from_secs(10),
            "таймаут не сработал: {err}"
        );
        assert!(
            !err.contains("secret"),
            "подпись ссылки не должна попадать в текст ошибки: {err}"
        );
    }

    #[tokio::test]
    async fn ответ_не_2xx_ошибка_с_кодом() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = tokio::io::AsyncReadExt::read(&mut sock, &mut buf).await;
            let _ = tokio::io::AsyncWriteExt::write_all(
                &mut sock,
                b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            )
            .await;
        });
        let err = download_archive(
            crate::commands::http_client::transfer(),
            &format!("http://{addr}/a.zip"),
            PLUGIN_ARCHIVE_TIMEOUT,
        )
        .await
        .unwrap_err();
        assert!(err.contains("403"), "{err}");
    }
}
