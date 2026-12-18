// Каталог подписанных плагинов: договор набора, проверка, атомарная установка,
// сохранение наборов, resolver и удержание builds задачами. Сеть сюда не входит:
// источник (локальный fixture или HTTP) только отдаёт байты общему install_set_with.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use super::plugin_commands::{parse_manifest, PluginManifest};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrustedPublicKey {
    pub id: String,
    pub public_key: String,
}

/// Открытые ключи подписи боевого каталога — ОДИН файл на программу и CI релиза:
/// `src-tauri/plugin-trusted-keys.json` вшивается сюда при сборке, его же читает
/// подготовка стартового набора (`plugins-dev/_packScripts/starter-set.mjs`). Ключ
/// берётся только отсюда, никогда из ответа сайта. Смена ключа — новая запись в
/// файле и выпуск программы (старую убирают выпуском позже).
const RELEASE_TRUSTED_KEYS_JSON: &str = include_str!("../../plugin-trusted-keys.json");

/// Ключи release-программы: только боевой ключ каталога. Файл проверяется тестом
/// `боевой_ключ_вшит_и_его_id_выведен_из_ключа`; если он однажды не разберётся,
/// список пуст и любой набор отклоняется (fail-closed), а не принимается без проверки.
pub fn default_trusted_keys() -> Vec<TrustedPublicKey> {
    parse_trusted_keys(RELEASE_TRUSTED_KEYS_JSON).unwrap_or_else(|e| {
        eprintln!("[PluginCatalog] вшитые ключи не разобраны: {e} — любой набор будет отклонён");
        Vec::new()
    })
}

/// Список `[{id, publicKey}]`: непустой, у каждого непустой `id` и открытый ключ
/// ed25519 — ровно 32 байта в base64. Общий разбор вшитого файла и
/// `YUVER_PLUGIN_TRUSTED_KEYS`.
fn parse_trusted_keys(raw: &str) -> Result<Vec<TrustedPublicKey>, String> {
    let keys: Vec<TrustedPublicKey> =
        serde_json::from_str(raw).map_err(|e| format!("не список {{id, publicKey}}: {}", e))?;
    if keys.is_empty() {
        return Err("пустой список ключей".into());
    }
    for key in &keys {
        let bytes = BASE64
            .decode(key.public_key.trim().as_bytes())
            .map_err(|e| format!("ключ {:?}: {}", key.id, e))?;
        if key.id.trim().is_empty() || bytes.len() != 32 {
            return Err(format!(
                "ключ {:?}: нужен непустой id и 32 байта ed25519 в base64",
                key.id
            ));
        }
        // id — не произвольная метка: CI и сайт выводят его из ключа. Несовпадение —
        // опечатка в файле, с которой ни одна подпись не сошлась бы.
        if key_id_of(&key.public_key)? != key.id {
            return Err(format!(
                "ключ {:?}: id не равен sha256 SPKI открытого ключа",
                key.id
            ));
        }
    }
    Ok(keys)
}

/// keyId ключа так, как его считают CI и сайт (`pluginKeyId` в plugin-signature.js):
/// sha256 от DER SubjectPublicKeyInfo ed25519 (фиксированный префикс + 32 байта).
pub fn key_id_of(public_key_base64: &str) -> Result<String, String> {
    const SPKI_ED25519_PREFIX: [u8; 12] = [
        0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
    ];
    let raw = BASE64
        .decode(public_key_base64.trim().as_bytes())
        .map_err(|e| e.to_string())?;
    if raw.len() != 32 {
        return Err(format!("ключ ed25519 — 32 байта, получено {}", raw.len()));
    }
    let mut der = SPKI_ED25519_PREFIX.to_vec();
    der.extend_from_slice(&raw);
    Ok(hex_sha256(&der))
}

/// Живой локальный прогон каталога в dev-программе: `1` — виток каталога работает и в
/// dev (обычно он там выключен, правки едут из `distr-plugins`). Только debug-сборка:
/// release эту переменную не читает вообще.
#[cfg_attr(not(debug_assertions), allow(dead_code))] // release не ссылается на неё вовсе
pub const DEV_CATALOG_LIVE_ENV: &str = "YUVER_PLUGIN_CATALOG_LIVE";
/// Путь к JSON `[{"id": <keyId>, "publicKey": <base64 32 байта>}]` — заменяет
/// fixture-ключи dev-программы (например, ключ локального сайта). Только debug.
pub const DEV_TRUSTED_KEYS_ENV: &str = "YUVER_PLUGIN_TRUSTED_KEYS";

/// Ключ локального fixture-набора для dev-программы (группы 1–3 работают без
/// сети против src-tauri/fixtures/plugin-catalog), либо — при заданной
/// `YUVER_PLUGIN_TRUSTED_KEYS` — ключи из указанного файла ВМЕСТО fixture. Только
/// debug-сборка: release берёт только боевой ключ (`default_trusted_keys`).
pub fn dev_trusted_keys() -> Vec<TrustedPublicKey> {
    #[cfg(debug_assertions)]
    {
        let override_path = std::env::var_os(DEV_TRUSTED_KEYS_ENV).map(PathBuf::from);
        dev_trusted_keys_from(override_path.as_deref())
    }
    #[cfg(not(debug_assertions))]
    {
        Vec::new()
    }
}

/// Чистая часть `dev_trusted_keys`: без переменной — fixture-ключ (прежнее
/// поведение); с переменной — только ключи файла. Нечитаемый или пустой файл даёт
/// пустой список (любой набор отклоняется), а не молчаливый откат к fixture: иначе
/// опечатка в пути выглядела бы как «подпись сайта неверна».
#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub(crate) fn dev_trusted_keys_from(override_path: Option<&Path>) -> Vec<TrustedPublicKey> {
    match override_path.filter(|path| !path.as_os_str().is_empty()) {
        Some(path) => match read_trusted_keys_file(path) {
            Ok(keys) => {
                println!(
                    "[PluginCatalog] доверенные ключи из {}={} ({} шт.) вместо fixture",
                    DEV_TRUSTED_KEYS_ENV,
                    path.display(),
                    keys.len()
                );
                keys
            }
            Err(e) => {
                eprintln!(
                    "[PluginCatalog] {}: {} — ключей нет, любой набор будет отклонён",
                    DEV_TRUSTED_KEYS_ENV, e
                );
                Vec::new()
            }
        },
        None => {
            let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("fixtures")
                .join("plugin-catalog")
                .join("trusted-keys.json");
            fs::read_to_string(&path)
                .ok()
                .and_then(|raw| serde_json::from_str(&raw).ok())
                .unwrap_or_default()
        }
    }
}

/// Список доверенных ключей из файла: непустой, у каждого непустой `id` и открытый
/// ключ ed25519 — ровно 32 байта в base64 (тот же вид, что в fixture).
#[cfg_attr(not(debug_assertions), allow(dead_code))]
fn read_trusted_keys_file(path: &Path) -> Result<Vec<TrustedPublicKey>, String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("{}: {}", path.display(), e))?;
    parse_trusted_keys(&raw).map_err(|e| format!("{}: {}", path.display(), e))
}

/// Включён ли живой каталог в dev-программе (`YUVER_PLUGIN_CATALOG_LIVE=1`). Значение
/// читается один раз за процесс. В release всегда `false`, переменная не читается.
pub fn dev_catalog_live() -> bool {
    #[cfg(debug_assertions)]
    {
        static LIVE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        *LIVE.get_or_init(|| {
            let live = dev_catalog_live_from(std::env::var(DEV_CATALOG_LIVE_ENV).ok().as_deref());
            if live {
                println!(
                    "[PluginCatalog] {}=1: живой каталог в dev-программе включён",
                    DEV_CATALOG_LIVE_ENV
                );
            }
            live
        })
    }
    #[cfg(not(debug_assertions))]
    {
        false
    }
}

/// Разбор значения переменной: включает только явное `1`.
#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub(crate) fn dev_catalog_live_from(value: Option<&str>) -> bool {
    matches!(value.map(str::trim), Some("1"))
}

/// Работает ли сетевой виток каталога (`storage::daemon::plugins_round`): у prod-
/// программы — всегда; у dev — только в живом локальном прогоне.
pub fn catalog_sync_enabled(is_dev: bool, dev_live: bool) -> bool {
    !is_dev || dev_live
}

/// Сборка набора — машинный DTO сайта (`GET /api/storage/v1/plugins`,
/// `/api/plugins/release-set`; тип `PluginMachineBuild` в innovation-hub):
/// `{id, buildId, line, build, hash, apiVersion, minApp, keyId, signature, buildJson,
/// archiveUrl, archiveUrlExpiresIn}`. Источник правды — `build_json`: ровно те байты,
/// что подписал CI и сохранил сайт. Подпись проверяется по ним, затем поля DTO
/// сверяются с разобранным `build_json` (`verify_build_signature`). Второго формата
/// подписи нет: без `buildJson` сборка не принимается.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogBuild {
    /// id плагина (не UUID записи каталога).
    pub id: String,
    /// UUID записи каталога сайта. В подпись не входит, только для журнала.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub build_id: Option<String>,
    pub line: String,
    pub build: u32,
    pub hash: String,
    pub api_version: i32,
    pub min_app: String,
    pub key_id: String,
    pub signature: String,
    /// Канонические подписанные байты build.json (строкой, без пересборки).
    pub build_json: String,
    /// Относительный архив fixture либо путь в ресурсах. Не входит в подпись:
    /// подмена расположения без совпадения подписанного content-hash бесполезна.
    #[serde(default)]
    pub archive: Option<String>,
    /// Часовая ссылка сайта на архив (`archiveUrl`). Тоже не входит в подпись.
    #[serde(default, alias = "archiveUrl")]
    pub url: Option<String>,
}

impl CatalogBuild {
    pub fn version(&self) -> String {
        format!("{}.{}", self.line, self.build)
    }
    pub fn key(&self) -> String {
        format!("{}@{}", self.id, self.version())
    }
}

/// Набор: выдача сайта `{set, pluginsRevision, builds, unavailable}` (unavailable
/// программе не нужен и пропускается) либо сохранённый/локальный set.json.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginSet {
    #[serde(alias = "set", alias = "setNumber")]
    pub number: u64,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default, alias = "pluginsRevision")]
    pub revision: Option<String>,
    pub builds: Vec<CatalogBuild>,
}

impl PluginSet {
    /// Сайт обязан выдавать только сборки из запрошенного списка `api`
    /// (`?api=1,2`). Чужая apiVersion в ответе — ошибка выдачи, а не повод ставить.
    pub fn check_requested_api(&self, api_versions: &[i32]) -> Result<(), String> {
        for build in &self.builds {
            if !api_versions.contains(&build.api_version) {
                return Err(format!(
                    "{}: сайт выдал apiVersion={} при запросе api={:?}",
                    build.key(),
                    build.api_version,
                    api_versions
                ));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginResolution {
    /// Ключ модуля и кеша: `<id>@<линия>.<сборка>` (или `.dev` у ручной).
    pub key: String,
    /// Относительный путь для plugin://, включая `starter/`/`system/` ресурса.
    pub protocol_path: String,
    pub line: String,
    pub build: String,
    /// Откуда сборка: `manual`, `dev`, `system`, `pinned`, `current`, `starter`,
    /// `previous` (сохранённая сборка прошлого набора), `0.3`.
    pub source: String,
    pub set_number: Option<u64>,
    pub path: String,
    pub held_by_task: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SetInstallReport {
    pub set_number: u64,
    pub installed: usize,
    pub reused: usize,
    pub activated: bool,
}

/// Откуда сборка (для окна): набор с сайта, стартовый набор установщика, ручная
/// `.fsmplug` (`.dev`), dev-папка разработчика, папка от 0.3, системный плагин бандла.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PluginBuildSource {
    Set,
    Starter,
    Manual,
    Dev,
    Legacy,
    System,
}

/// Какой набор действует для локальных графов: полученный с сайта, стартовый из
/// установщика или никакой (только ручные/0.3/dev).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ActiveSetSource {
    Current,
    Starter,
    None,
}

/// Одна сборка на диске или в ресурсах.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginBuildStatus {
    pub id: String,
    /// Линия — то, что хранит граф (`0.2`, у системных — `1.0.0`).
    pub line: String,
    /// Версия из имени папки: `0.2.1` (набор/starter), `0.2.dev` (вручную),
    /// `0.2` (0.3 или dev), `1.0.0` (системный).
    pub version: String,
    /// Имя папки `<id>@<version>`. Для снятия ручной сборки:
    /// `plugin_manager_delete(id, version)` с этим `version` (`0.2.dev`).
    pub key: String,
    pub source: PluginBuildSource,
    /// Resolver выбирает именно её для новых локальных запусков этой линии.
    pub active: bool,
    /// Входит в текущий набор с сайта.
    pub in_current: bool,
    /// Лежит в стартовом наборе установщика (ресурсы, только чтение).
    pub in_starter: bool,
    /// Незаконченные задачи, которые её держат («держит задача»).
    pub held_by_tasks: Vec<String>,
    /// Путь для `plugin://` (с `starter/`/`system/` у ресурсов бандла).
    pub protocol_path: String,
    pub path: String,
}

/// Состояние каталога для «Настройки → Plugins» (`plugin_catalog_status`).
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginCatalogStatus {
    /// Номер текущего набора с сайта; `None` — ещё ни разу не получали.
    pub current_set: Option<u64>,
    /// Номер стартового набора установщика; `None` — его нет в этой сборке программы.
    pub starter_set: Option<u64>,
    /// Стартовый набор есть, но не прошёл проверку подписи (тогда он не используется).
    pub starter_error: Option<String>,
    pub active_set: ActiveSetSource,
    /// Ходит ли программа в каталог: release — да; dev — только с `YUVER_PLUGIN_CATALOG_LIVE=1`.
    pub sync_enabled: bool,
    pub is_dev: bool,
    /// Хранилище подключено (иначе спрашивать сайт не с чем).
    pub connected: bool,
    /// Виток идёт прямо сейчас.
    pub checking: bool,
    /// Время последней проверки и последнего успеха, мс Unix.
    pub last_check_at: Option<u64>,
    pub last_success_at: Option<u64>,
    pub last_result: Option<CatalogCheckResult>,
    pub last_error: Option<String>,
    /// Номер, который сайт назначил машине при последнем ответе.
    pub site_set: Option<u64>,
    /// Ревизия последнего успешно обработанного набора.
    pub plugins_revision: Option<String>,
    pub builds: Vec<PluginBuildStatus>,
}

#[derive(Debug)]
pub struct PluginCatalogState {
    pub install_root: PathBuf,
    pub resource_root: PathBuf,
    pub trusted_keys: Vec<TrustedPublicKey>,
    pub current: Option<PluginSet>,
    /// Полный путь → проверенный content-hash. Кеш живёт до перезапуска; запись
    /// появляется только после фактической сверки содержимого.
    verified: BTreeMap<PathBuf, String>,
    /// taskId → полные ключи builds. Счётчик поддерживает повторный hold той же задачи.
    pub held_by_task: HashMap<String, HashMap<String, usize>>,
    pub last_plugins_revision: Option<String>,
    pub retry_revision: Option<String>,
    /// Когда повторить неудачную ревизию (пауза «через минуту», решение 2).
    pub retry_at: Option<std::time::Instant>,
    /// Стартовый набор из ресурсов: файлы бандла неизменны, пока программа запущена,
    /// поэтому set.json читается и проверяется подписью один раз, а не на каждый resolve.
    starter_cache: std::sync::OnceLock<Result<Option<PluginSet>, String>>,
    /// Что видел и чем кончился последний виток каталога — для окна настроек.
    pub sync: CatalogSyncState,
    /// Сборки сохранённых наборов `.sets/<N>.json` по линиям — для шага «прошлый набор»
    /// resolver'а. Читается при первом обращении, сбрасывается записью набора.
    saved_builds: Option<SavedBuildIndex>,
}

/// (id, линия) → ключ сборки → (наибольший номер сохранённого набора с ней, сборка).
/// Подписи здесь ещё не проверены: их проверяет `previous_build` у выбранной сборки.
type SavedBuildIndex = BTreeMap<(String, String), BTreeMap<String, (u64, CatalogBuild)>>;

/// Итог последнего обращения к каталогу (фоновый виток или «Проверить сейчас»).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CatalogCheckResult {
    /// Набор с сайта скачан, проверен и стал текущим.
    Installed,
    /// Сайт назначил тот же набор, что уже стоит: ничего не скачивалось.
    Unchanged,
    /// Сайт ответил, что набора для этой машины нет (404): работают current/starter.
    NoSet,
    /// Сеть, подпись, хеш или установка не удались: current не изменился.
    Failed,
    /// Каталог не синхронизируется: dev-программа без `YUVER_PLUGIN_CATALOG_LIVE=1`.
    Disabled,
    /// Хранилище не подключено: спросить сайт не с чем.
    NotConnected,
}

/// Состояние витков каталога. Время — миллисекунды Unix (для окна).
#[derive(Debug, Clone, Default)]
pub struct CatalogSyncState {
    pub checking: bool,
    pub last_check_at: Option<u64>,
    pub last_success_at: Option<u64>,
    pub last_result: Option<CatalogCheckResult>,
    pub last_error: Option<String>,
    /// Номер набора, который сайт назначил машине при последнем ответе.
    pub site_set: Option<u64>,
}

pub fn unix_ms_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl PluginCatalogState {
    pub fn new(install_root: PathBuf, resource_root: PathBuf) -> Self {
        Self {
            install_root,
            resource_root,
            trusted_keys: default_trusted_keys(),
            current: None,
            verified: BTreeMap::new(),
            held_by_task: HashMap::new(),
            last_plugins_revision: None,
            retry_revision: None,
            retry_at: None,
            starter_cache: std::sync::OnceLock::new(),
            sync: CatalogSyncState::default(),
            saved_builds: None,
        }
    }

    pub fn with_trusted_keys(mut self, keys: Vec<TrustedPublicKey>) -> Self {
        self.trusted_keys = keys;
        self
    }

    fn sets_dir(&self) -> PathBuf {
        self.install_root.join(".sets")
    }

    fn current_pointer(&self) -> PathBuf {
        self.sets_dir().join("current")
    }

    fn starter_dir(&self) -> PathBuf {
        self.resource_root.join("starter")
    }

    /// Системные плагины бандла (`updater`, `remoteWorker`): каталог их не раздаёт и
    /// не заменяет, они обновляются вместе с программой (design, решение 6).
    pub fn system_dir(&self) -> PathBuf {
        self.resource_root.join("system")
    }

    pub fn read_set(&self, path: &Path) -> Result<PluginSet, String> {
        let raw = fs::read_to_string(path)
            .map_err(|e| format!("не прочитан set.json {}: {}", path.display(), e))?;
        let set: PluginSet = serde_json::from_str(&raw)
            .map_err(|e| format!("не разобран set.json {}: {}", path.display(), e))?;
        validate_set(&set, &self.trusted_keys)?;
        Ok(set)
    }

    /// Стартовый набор установщика (`resource/plugins/starter/set.json`): те же
    /// проверки подписи, что у скачанного набора. Нет файла — `None` (сборка без
    /// секретов каталога или dev). Читается один раз за процесс.
    pub fn starter_set(&self) -> Result<Option<PluginSet>, String> {
        self.starter_cache
            .get_or_init(|| {
                let path = self.starter_dir().join("set.json");
                if !path.exists() {
                    return Ok(None);
                }
                self.read_set(&path).map(Some)
            })
            .clone()
    }

    pub fn restore_current(&mut self) -> Result<(), String> {
        let pointer = self.current_pointer();
        if !pointer.exists() {
            self.current = None;
            return Ok(());
        }
        let number = fs::read_to_string(&pointer)
            .map_err(|e| e.to_string())?
            .trim()
            .parse::<u64>()
            .map_err(|e| format!("некорректный current set: {}", e))?;
        let set = self.read_set(&self.sets_dir().join(format!("{}.json", number)))?;
        if set.number != number {
            return Err(format!(
                "current указывает на {}, а файл содержит {}",
                number, set.number
            ));
        }
        self.current = Some(set);
        Ok(())
    }

    pub fn saved_set(&self, number: u64) -> Result<PluginSet, String> {
        if self.current.as_ref().is_some_and(|s| s.number == number) {
            return self
                .current
                .clone()
                .ok_or_else(|| "current недоступен".into());
        }
        let saved = self.sets_dir().join(format!("{}.json", number));
        if saved.exists() {
            return self.read_set(&saved);
        }
        match self.starter_set() {
            Ok(Some(starter)) if starter.number == number => return Ok(starter),
            Ok(_) => {}
            Err(e) => {
                return Err(format!(
                    "набор {} не установлен; starter не прошёл проверку: {}",
                    number, e
                ))
            }
        }
        Err(format!(
            "набор {} не установлен и не является starter",
            number
        ))
    }

    /// Локальный источник: archive в set.json относительно папки set.json.
    /// Сетевых вызовов здесь нет по построению.
    pub fn install_local(
        &mut self,
        set_path: &Path,
        activate: bool,
    ) -> Result<SetInstallReport, String> {
        let set = self.read_set(set_path)?;
        let base = set_path.parent().unwrap_or_else(|| Path::new("."));
        self.install_set_with(set, activate, |build| {
            let archive = build
                .archive
                .as_deref()
                .ok_or_else(|| format!("у {} нет archive", build.key()))?;
            let path = base.join(archive);
            fs::read(&path).map_err(|e| format!("архив {}: {}", path.display(), e))
        })
    }

    /// Общий контур установки. Все подписи проверяются ДО первого скачивания/чтения.
    /// Ошибки отдельных архивов собираются, но current меняется только при полном успехе.
    pub fn install_set_with<F>(
        &mut self,
        set: PluginSet,
        activate: bool,
        mut load_archive: F,
    ) -> Result<SetInstallReport, String>
    where
        F: FnMut(&CatalogBuild) -> Result<Vec<u8>, String>,
    {
        validate_set(&set, &self.trusted_keys)?;
        for build in &set.builds {
            compatibility_error(
                build,
                super::plugin_commands::SUPPORTED_API_VERSIONS,
                env!("CARGO_PKG_VERSION"),
                super::plugin_commands::DEV_BUILD,
            )
            .map_err(|e| format!("{}: {}", build.key(), e))?;
        }

        let mut installed = 0;
        let mut reused = 0;
        let mut errors = Vec::new();
        for build in &set.builds {
            if self.find_verified(build)?.is_some() {
                reused += 1;
                continue;
            }
            match load_archive(build).and_then(|bytes| {
                let destination = self.install_root.join(build.key());
                unpack_archive_atomic(
                    &bytes,
                    &destination,
                    super::plugin_commands::SUPPORTED_API_VERSIONS,
                    Some(build),
                )?;
                self.verified.insert(destination, build.hash.clone());
                Ok(())
            }) {
                Ok(()) => installed += 1,
                Err(e) => errors.push(format!("{}: {}", build.key(), e)),
            }
        }
        if !errors.is_empty() {
            return Err(format!(
                "набор {} неполон; current не изменён: {}",
                set.number,
                errors.join("; ")
            ));
        }

        fs::create_dir_all(self.sets_dir()).map_err(|e| e.to_string())?;
        let json = serde_json::to_vec_pretty(&set).map_err(|e| e.to_string())?;
        super::fs_commands::write_atomic(
            &self.sets_dir().join(format!("{}.json", set.number)),
            &json,
        )?;
        self.saved_builds = None;
        if activate {
            super::fs_commands::write_atomic(
                &self.current_pointer(),
                set.number.to_string().as_bytes(),
            )?;
            self.current = Some(set.clone());
        }
        Ok(SetInstallReport {
            set_number: set.number,
            installed,
            reused,
            activated: activate,
        })
    }

    /// Проверка полного pinned/current набора без смены current.
    pub fn ensure_saved_set(&mut self, number: u64) -> Result<SetInstallReport, String> {
        let set = self.saved_set(number)?;
        let mut reused = 0;
        for build in &set.builds {
            compatibility_error(
                build,
                super::plugin_commands::SUPPORTED_API_VERSIONS,
                env!("CARGO_PKG_VERSION"),
                super::plugin_commands::DEV_BUILD,
            )
            .map_err(|e| format!("{}: {}", build.key(), e))?;
            if self.find_verified(build)?.is_none() {
                return Err(format!(
                    "набор {} неполон: {} отсутствует или не прошёл проверку",
                    number,
                    build.key()
                ));
            }
            reused += 1;
        }
        Ok(SetInstallReport {
            set_number: number,
            installed: 0,
            reused,
            activated: false,
        })
    }

    fn find_verified(&mut self, build: &CatalogBuild) -> Result<Option<(PathBuf, String)>, String> {
        let name = build.key();
        let installed = self.install_root.join(&name);
        let starter = self.starter_dir().join(&name);
        for (path, protocol_path) in [
            (installed, name.clone()),
            (starter, format!("starter/{}", name)),
        ] {
            if path.is_dir() && self.verify_existing(&path, build)? {
                return Ok(Some((path, protocol_path)));
            }
        }
        Ok(None)
    }

    fn verify_existing(&mut self, path: &Path, build: &CatalogBuild) -> Result<bool, String> {
        if !path.is_dir() {
            return Ok(false);
        }
        if self
            .verified
            .get(path)
            .is_some_and(|hash| hash == &build.hash)
        {
            return Ok(true);
        }
        let manifest_path = path.join("plugin.json");
        if !manifest_path.is_file() {
            return Ok(false);
        }
        let manifest = match fs::read_to_string(&manifest_path)
            .map_err(|e| e.to_string())
            .and_then(|raw| parse_manifest(&raw, super::plugin_commands::SUPPORTED_API_VERSIONS))
        {
            Ok(m) => m,
            Err(_) => return Ok(false),
        };
        if manifest.id != build.id
            || manifest.version != build.line
            || manifest.build != Some(build.build)
            || manifest.api_version != build.api_version
            || manifest.min_app.as_deref() != Some(build.min_app.as_str())
            || manifest.hash.as_deref() != Some(build.hash.as_str())
        {
            return Ok(false);
        }
        if content_hash(path)? != build.hash {
            return Ok(false);
        }
        self.verified.insert(path.to_path_buf(), build.hash.clone());
        Ok(true)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn resolve(
        &mut self,
        id: &str,
        line: &str,
        set_number: Option<u64>,
        is_dev: bool,
        dev_root: &Path,
    ) -> Result<PluginResolution, String> {
        super::plugin_commands::validate_path_component(id, "id")?;
        super::plugin_commands::validate_path_component(line, "line")?;

        // Явная ручная сборка — всегда первый источник, в том числе над dev и pinned set.
        let manual_version = format!("{}.dev", line);
        let manual = self.install_root.join(format!("{}@{}", id, manual_version));
        if let Some(resolution) = legacy_resolution(
            &manual,
            id,
            &manual_version,
            "manual",
            "",
            &self.held_by_task,
        )? {
            return Ok(resolution);
        }

        if is_dev {
            let dev = dev_root.join(format!("{}@{}", id, line));
            if let Some(resolution) =
                legacy_resolution(&dev, id, line, "dev", "", &self.held_by_task)?
            {
                return Ok(resolution);
            }
        }

        // Системный плагин бандла (`resource/plugins/system/<id>@<версия>`): выше набора
        // и выше папки, оставшейся от 0.3. Каталог системные id не публикует, а если бы
        // и опубликовал — сюда он не дотягивается: системные обновляются только вместе с
        // программой. Ручная `.dev` и dev-сборка остаются выше — для проверки до выпуска.
        let system = self.system_dir().join(format!("{}@{}", id, line));
        if let Some(resolution) =
            legacy_resolution(&system, id, line, "system", "system/", &self.held_by_task)?
        {
            return Ok(resolution);
        }

        if let Some(number) = set_number {
            // Pinned set никогда не подменяется current/starter другого номера.
            let set = self.saved_set(number)?;
            self.ensure_saved_set(number)?;
            let build = select_compatible_build(
                &set.builds,
                id,
                line,
                super::plugin_commands::SUPPORTED_API_VERSIONS,
                env!("CARGO_PKG_VERSION"),
                super::plugin_commands::DEV_BUILD,
            )?;
            if let Some((path, protocol_path)) = self.find_verified(build)? {
                return Ok(self.resolution(build, path, protocol_path, "pinned", Some(number)));
            }
            return Err(format!(
                "{} отсутствует в закреплённом наборе {}",
                build.key(),
                number
            ));
        }

        let mut reasons = Vec::new();
        if let Some(set) = self.current.clone() {
            match select_compatible_build(
                &set.builds,
                id,
                line,
                super::plugin_commands::SUPPORTED_API_VERSIONS,
                env!("CARGO_PKG_VERSION"),
                super::plugin_commands::DEV_BUILD,
            ) {
                Ok(build) => match self.find_verified(build)? {
                    Some((path, protocol_path)) => {
                        return Ok(self.resolution(
                            build,
                            path,
                            protocol_path,
                            "current",
                            Some(set.number),
                        ));
                    }
                    None => reasons.push(format!(
                        "current {}: {} не проверен/не установлен",
                        set.number,
                        build.key()
                    )),
                },
                Err(e) => reasons.push(format!("current {}: {}", set.number, e)),
            }
        }

        // Сломанный starter (подпись не сошлась) не роняет разрешение остальных
        // линий: причина уходит в текст ошибки, дальше — папки 0.3.
        match self.starter_set() {
            Ok(Some(starter)) if starter.builds.iter().any(|b| b.id == id && b.line == line) => {
                match select_compatible_build(
                    &starter.builds,
                    id,
                    line,
                    super::plugin_commands::SUPPORTED_API_VERSIONS,
                    env!("CARGO_PKG_VERSION"),
                    super::plugin_commands::DEV_BUILD,
                ) {
                    Ok(build) => match self.find_verified(build)? {
                        Some((path, protocol_path)) => {
                            return Ok(self.resolution(
                                build,
                                path,
                                protocol_path,
                                "starter",
                                Some(starter.number),
                            ));
                        }
                        None => reasons.push(format!(
                            "starter {}: {} не прошёл проверку содержимого",
                            starter.number,
                            build.key()
                        )),
                    },
                    Err(e) => reasons.push(format!("starter {}: {}", starter.number, e)),
                }
            }
            Ok(Some(_)) => {}
            Ok(None) => {}
            Err(e) => reasons.push(format!("starter: {}", e)),
        }

        // Линию сняли с набора (или её сборки current/starter нет на диске), а локальные
        // графы сайту не видны: нода работает на последней сборке линии, которую каталог
        // уже проверил и установил (spec «Старые линии остаются разрешимыми»). Ниже
        // starter — тот назначен выпуском программы; выше папки 0.3.
        if let Some((build, number, path)) = self.previous_build(id, line, &mut reasons) {
            let protocol_path = build.key();
            return Ok(self.resolution(&build, path, protocol_path, "previous", Some(number)));
        }

        let legacy = self.install_root.join(format!("{}@{}", id, line));
        if let Some(resolution) =
            legacy_resolution(&legacy, id, line, "0.3", "", &self.held_by_task)?
        {
            return Ok(resolution);
        }
        if reasons.is_empty() {
            reasons.push(format!(
                "линия {}@{} отсутствует во всех разрешённых источниках",
                id, line
            ));
        }
        Err(reasons.join("; "))
    }

    /// Сборка прошлого набора: последняя (наибольший номер сборки) сборка линии в папке
    /// установки, записанная в сохранённом наборе, с верной подписью build.json,
    /// совместимая с программой и с тем же content-hash. Папка вида
    /// `<id>@<линия>.<сборка>` без записи в наборе не берётся. Причины отказа по
    /// сборкам, которые лежат на диске, уходят в `reasons`.
    fn previous_build(
        &mut self,
        id: &str,
        line: &str,
        reasons: &mut Vec<String>,
    ) -> Option<(CatalogBuild, u64, PathBuf)> {
        let sets_dir = self.sets_dir();
        let mut candidates: Vec<(u64, CatalogBuild)> = self
            .saved_builds
            .get_or_insert_with(|| read_saved_build_index(&sets_dir))
            .get(&(id.to_string(), line.to_string()))
            .map(|builds| builds.values().cloned().collect())
            .unwrap_or_default();
        candidates.sort_by(|a, b| b.1.build.cmp(&a.1.build));
        for (number, build) in candidates {
            let path = self.install_root.join(build.key());
            if !path.is_dir() {
                // Убрана уборкой или не скачивалась на эту машину.
                continue;
            }
            let checked = compatibility_error(
                &build,
                super::plugin_commands::SUPPORTED_API_VERSIONS,
                env!("CARGO_PKG_VERSION"),
                super::plugin_commands::DEV_BUILD,
            )
            .map_err(|e| format!("{}: {}", build.key(), e))
            .and_then(|()| verify_build_signature(&build, &self.trusted_keys));
            if let Err(e) = checked {
                reasons.push(format!("прошлый набор {}: {}", number, e));
                continue;
            }
            match self.verify_existing(&path, &build) {
                Ok(true) => return Some((build, number, path)),
                Ok(false) => reasons.push(format!(
                    "прошлый набор {}: {} не прошёл проверку содержимого",
                    number,
                    build.key()
                )),
                Err(e) => reasons.push(format!("прошлый набор {}: {}: {}", number, build.key(), e)),
            }
        }
        None
    }

    fn resolution(
        &self,
        build: &CatalogBuild,
        path: PathBuf,
        protocol_path: String,
        source: &str,
        set_number: Option<u64>,
    ) -> PluginResolution {
        let key = build.key();
        let held = self
            .held_by_task
            .values()
            .any(|builds| builds.contains_key(&key));
        PluginResolution {
            key,
            protocol_path,
            line: build.line.clone(),
            build: build.version(),
            source: source.to_string(),
            set_number,
            path: path.to_string_lossy().to_string(),
            held_by_task: held,
        }
    }

    pub fn hold_set(&mut self, task_id: &str, number: u64) -> Result<(), String> {
        self.ensure_saved_set(number)?;
        let set = self.saved_set(number)?;
        let mut keys = Vec::new();
        for build in &set.builds {
            self.find_verified(build)?
                .ok_or_else(|| format!("{} недоступен", build.key()))?;
            keys.push(build.key());
        }
        let holds = self.held_by_task.entry(task_id.to_string()).or_default();
        for key in keys {
            *holds.entry(key).or_insert(0) += 1;
        }
        Ok(())
    }

    pub fn release_task(&mut self, task_id: &str) {
        self.held_by_task.remove(task_id);
    }

    pub fn held_keys(&self) -> HashSet<String> {
        self.held_by_task
            .values()
            .flat_map(|m| m.keys().cloned())
            .collect()
    }

    // ── Что действует сейчас: список плагинов и состояние для окна ─────────────

    /// Все пары (id, линия), о которых знает программа: папки установки и dev-папка
    /// (по их plugin.json), системные плагины бандла, current и starter. По ним
    /// строится список плагинов — ровно тем же resolver'ом, что выбирает сборку для
    /// запуска, поэтому окна видят ту сборку, на которой нода и выполнится.
    pub fn known_lines(
        &self,
        is_dev: bool,
        dev_root: &Path,
    ) -> std::collections::BTreeSet<(String, String)> {
        let mut lines = std::collections::BTreeSet::new();
        let mut roots = vec![self.install_root.clone(), self.system_dir()];
        if is_dev && dev_root != self.install_root {
            roots.push(dev_root.to_path_buf());
        }
        for root in roots {
            for (_, path) in plugin_dirs(&root) {
                if let Some((id, version)) = manifest_id_version(&path) {
                    lines.insert((id, version));
                }
            }
        }
        if let Some(set) = &self.current {
            lines.extend(set.builds.iter().map(|b| (b.id.clone(), b.line.clone())));
        }
        if let Ok(Some(starter)) = self.starter_set() {
            lines.extend(
                starter
                    .builds
                    .iter()
                    .map(|b| (b.id.clone(), b.line.clone())),
            );
        }
        lines
    }

    /// Разрешение каждой известной линии для локальных графов (без закреплённого
    /// набора). Линия, которую resolver не может дать, в список не попадает — причина
    /// в журнал.
    pub fn effective_plugins(&mut self, is_dev: bool, dev_root: &Path) -> Vec<PluginResolution> {
        let mut out = Vec::new();
        for (id, line) in self.known_lines(is_dev, dev_root) {
            match self.resolve(&id, &line, None, is_dev, dev_root) {
                Ok(resolution) => out.push(resolution),
                Err(e) => eprintln!("[PluginCatalog] {}@{} не разрешается: {}", id, line, e),
            }
        }
        out
    }

    /// Все сборки на диске и в ресурсах с источником и пометками — для окна
    /// «Настройки → Plugins» (задача 5.5). `active` — сборку выбирает resolver
    /// для локальных графов прямо сейчас.
    pub fn build_statuses(&mut self, is_dev: bool, dev_root: &Path) -> Vec<PluginBuildStatus> {
        let active: HashSet<PathBuf> = self
            .effective_plugins(is_dev, dev_root)
            .into_iter()
            .map(|r| PathBuf::from(r.path))
            .collect();
        let current_keys: HashSet<String> = self
            .current
            .as_ref()
            .map(|s| s.builds.iter().map(CatalogBuild::key).collect())
            .unwrap_or_default();
        let starter = self.starter_set().ok().flatten();
        let starter_keys: HashSet<String> = starter
            .as_ref()
            .map(|s| s.builds.iter().map(CatalogBuild::key).collect())
            .unwrap_or_default();

        let mut found: Vec<(PluginBuildSource, String, PathBuf, String)> = Vec::new();
        let mut install_roots = vec![self.install_root.clone()];
        if is_dev && dev_root != self.install_root {
            install_roots.push(dev_root.to_path_buf());
        }
        for root in install_roots {
            for (name, path) in plugin_dirs(&root) {
                let source = if name.ends_with(".dev") {
                    PluginBuildSource::Manual
                } else if is_catalog_build_dir(&path, &name) {
                    PluginBuildSource::Set
                } else if is_dev {
                    PluginBuildSource::Dev
                } else {
                    PluginBuildSource::Legacy
                };
                found.push((source, name.clone(), path, name));
            }
        }
        for (name, path) in plugin_dirs(&self.starter_dir()) {
            // В ресурсах — ровно сборки set.json; посторонняя папка — не сборка набора.
            if starter_keys.contains(&name) {
                found.push((
                    PluginBuildSource::Starter,
                    name.clone(),
                    path,
                    format!("starter/{}", name),
                ));
            }
        }
        for (name, path) in plugin_dirs(&self.system_dir()) {
            found.push((
                PluginBuildSource::System,
                name.clone(),
                path,
                format!("system/{}", name),
            ));
        }

        let mut out = Vec::new();
        for (source, key, path, protocol_path) in found {
            let Some((id, line)) = manifest_id_version(&path) else {
                continue;
            };
            let version = key
                .split_once('@')
                .map(|(_, v)| v.to_string())
                .unwrap_or_default();
            let mut held_by_tasks: Vec<String> = self
                .held_by_task
                .iter()
                .filter(|(_, builds)| builds.contains_key(&key))
                .map(|(task, _)| task.clone())
                .collect();
            held_by_tasks.sort();
            out.push(PluginBuildStatus {
                active: active.contains(&path),
                in_current: current_keys.contains(&key)
                    && matches!(source, PluginBuildSource::Set | PluginBuildSource::Starter),
                in_starter: source == PluginBuildSource::Starter,
                id,
                line,
                version,
                key,
                source,
                held_by_tasks,
                protocol_path,
                path: path.to_string_lossy().to_string(),
            });
        }
        out.sort_by(|a, b| {
            (&a.id, &a.line, &a.version, a.source as u8).cmp(&(
                &b.id,
                &b.line,
                &b.version,
                b.source as u8,
            ))
        });
        out
    }

    /// Какой набор машина сообщает сайту параметром `pluginSet` в `GET /plugins`:
    /// только текущий, полученный с сайта. Стартовый не сообщается — его сайт машине
    /// не назначал, и записанный у неё номер он бы исказил.
    pub fn reported_set_number(&self) -> Option<u64> {
        self.current.as_ref().map(|s| s.number)
    }

    /// Снимок для окна: номера наборов, итог последней проверки и все сборки.
    pub fn status(
        &mut self,
        is_dev: bool,
        dev_root: &Path,
        sync_enabled: bool,
        connected: bool,
    ) -> PluginCatalogStatus {
        let (starter_set, starter_error) = match self.starter_set() {
            Ok(set) => (set.map(|s| s.number), None),
            Err(e) => (None, Some(e)),
        };
        let current_set = self.current.as_ref().map(|s| s.number);
        let active_set = if current_set.is_some() {
            ActiveSetSource::Current
        } else if starter_set.is_some() {
            ActiveSetSource::Starter
        } else {
            ActiveSetSource::None
        };
        let builds = self.build_statuses(is_dev, dev_root);
        PluginCatalogStatus {
            current_set,
            starter_set,
            starter_error,
            active_set,
            sync_enabled,
            is_dev,
            connected,
            checking: self.sync.checking,
            last_check_at: self.sync.last_check_at,
            last_success_at: self.sync.last_success_at,
            last_result: self.sync.last_result,
            last_error: self.sync.last_error.clone(),
            site_set: self.sync.site_set,
            plugins_revision: self.last_plugins_revision.clone(),
            builds,
        }
    }

    // ── Виток синхронизации с каталогом (группа 4) ──────────────────────────
    //
    // Решение «брать ли набор» — чистые функции: демон только доставляет сеть.

    /// Готов ли виток взять набор этой ревизии. Та же успешная ревизия — нет;
    /// неудачная — только когда прошла минута; новая — да.
    pub fn should_sync_revision(&self, revision: &str, now: std::time::Instant) -> bool {
        if self.last_plugins_revision.as_deref() == Some(revision) {
            return false;
        }
        if self.retry_revision.as_deref() == Some(revision) {
            return matches!(self.retry_at, Some(at) if now >= at);
        }
        true
    }

    pub fn note_sync_success(&mut self, revision: &str) {
        self.last_plugins_revision = Some(revision.to_string());
        self.retry_revision = None;
        self.retry_at = None;
    }

    pub fn note_sync_failure(&mut self, revision: &str, now: std::time::Instant) {
        self.retry_revision = Some(revision.to_string());
        self.retry_at = Some(now + std::time::Duration::from_secs(60));
    }

    /// Подписи всех build.json и совместимость — ДО первого скачивания: набор с
    /// чужой подписью не стоит ни одного байта трафика. `install_set_with`
    /// повторяет ту же проверку на входе (дёшево, правило одно).
    pub fn precheck_set(&self, set: &PluginSet) -> Result<(), String> {
        validate_set(set, &self.trusted_keys)?;
        for build in &set.builds {
            compatibility_error(
                build,
                super::plugin_commands::SUPPORTED_API_VERSIONS,
                env!("CARGO_PKG_VERSION"),
                super::plugin_commands::DEV_BUILD,
            )
            .map_err(|e| format!("{}: {}", build.key(), e))?;
        }
        Ok(())
    }

    /// Этот набор уже текущий и целиком на месте: тот же номер, те же сборки, и
    /// каждая проверена (в папке установки или в starter). Тогда виток ничего не
    /// качает. Если сборки current пропали (новая версия программы принесла другой
    /// starter) — `false`, и виток докачает недостающее.
    pub fn set_is_applied(&mut self, set: &PluginSet) -> Result<bool, String> {
        let Some(current) = self.current.clone() else {
            return Ok(false);
        };
        if current.number != set.number {
            return Ok(false);
        }
        let keys = |s: &PluginSet| {
            s.builds
                .iter()
                .map(CatalogBuild::key)
                .collect::<std::collections::BTreeSet<_>>()
        };
        if keys(&current) != keys(set) {
            return Ok(false);
        }
        for build in &current.builds {
            if self.find_verified(build)?.is_none() {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// Нужна ли докачка: сборки нет ни в установленных, ни в starter с тем же хешем.
    pub fn is_build_ready(&mut self, build: &CatalogBuild) -> Result<bool, String> {
        Ok(self.find_verified(build)?.is_some())
    }

    /// Удаляются только свободные сборки каталога в папке установки: не из current и
    /// не удержанные задачей. Линия целиком не удаляется никогда: если сборки current
    /// этой линии здесь нет (линию сняли с набора или current берёт её из starter),
    /// остаётся одна свободная — та, что resolver берёт как сборку прошлого набора
    /// (а без такой — с наибольшим номером). На ней работают локальные графы, которых
    /// сайт не видит. Ручные `.dev`, 0.3, starter и системные сюда не входят.
    pub fn cleanup(&mut self) -> Result<Vec<String>, String> {
        let current_keys: HashSet<String> = self
            .current
            .as_ref()
            .map(|s| s.builds.iter().map(CatalogBuild::key).collect())
            .unwrap_or_default();
        let held = self.held_keys();
        let mut by_line: BTreeMap<(String, String), Vec<(u32, String, PathBuf)>> = BTreeMap::new();
        for (name, path) in plugin_dirs(&self.install_root) {
            if !is_catalog_build_dir(&path, &name) {
                continue;
            }
            if let Some((id, line, build)) = catalog_key_parts(&name) {
                by_line
                    .entry((id, line))
                    .or_default()
                    .push((build, name, path));
            }
        }
        let mut removed = Vec::new();
        for ((id, line), builds) in by_line {
            let current_here = builds
                .iter()
                .any(|(_, name, _)| current_keys.contains(name));
            let keep = if current_here {
                None
            } else {
                self.previous_build(&id, &line, &mut Vec::new())
                    .map(|(build, _, _)| build.key())
                    .or_else(|| {
                        builds
                            .iter()
                            .filter(|(_, name, _)| !held.contains(name))
                            .max_by_key(|(build, _, _)| *build)
                            .map(|(_, name, _)| name.clone())
                    })
            };
            for (_, name, path) in builds {
                if current_keys.contains(&name)
                    || held.contains(&name)
                    || keep.as_ref() == Some(&name)
                {
                    continue;
                }
                fs::remove_dir_all(&path)
                    .map_err(|e| format!("удаление {}: {}", path.display(), e))?;
                self.verified.remove(&path);
                removed.push(name);
            }
        }
        Ok(removed)
    }
}

// ==================== IPC ====================

/// Ключ сборки для ноды графа: ручная → dev в dev-режиме → системная → закреплённый
/// или текущий набор → starter → сохранённая сборка прошлого набора → остатки 0.3.
/// В графе остаётся только линия — полный номер сборки живёт в разрешении, не в
/// сохранённом флоу.
#[tauri::command]
#[specta::specta]
pub fn plugin_resolve(
    id: String,
    line: String,
    set_number: Option<u64>,
    catalog: tauri::State<'_, std::sync::Mutex<PluginCatalogState>>,
    plugins: tauri::State<'_, std::sync::Mutex<super::plugin_commands::PluginManagerState>>,
) -> Result<PluginResolution, String> {
    // dev-режим и его корень — из менеджера плагинов: единый источник про paths.
    let (is_dev, dev_root) = {
        let plugins = plugins.lock().map_err(|e| e.to_string())?;
        (plugins.is_dev, plugins.plugins_path.clone())
    };
    let mut catalog = catalog.lock().map_err(|e| e.to_string())?;
    catalog.resolve(&id, &line, set_number, is_dev, &dev_root)
}

/// Локальная установка набора из set.json (fixtures, dev-проверка). Сеть не
/// участвует: архивы читаются с диска рядом с set.json. При успешной активации
/// перезагружает списки плагинов и рассылает `plugins-changed` всем окнам.
#[tauri::command]
#[specta::specta]
pub fn plugin_install_local_set(
    set_path: String,
    activate: bool,
    catalog: tauri::State<'_, std::sync::Mutex<PluginCatalogState>>,
    plugins: tauri::State<'_, std::sync::Mutex<super::plugin_commands::PluginManagerState>>,
    app: tauri::AppHandle,
) -> Result<SetInstallReport, String> {
    let mut catalog_guard = catalog.lock().map_err(|e| e.to_string())?;
    let report = catalog_guard.install_local(std::path::Path::new(&set_path), activate)?;

    // Активированный набор обязан стать видимым: перечитываем папки плагинов и
    // оповещаем окна. Частичная загрузка сюда не доходит (install_local вернул Err).
    if report.activated {
        let mut plugins_guard = plugins.lock().map_err(|e| e.to_string())?;
        super::plugin_commands::reload_plugins(&mut plugins_guard, &mut catalog_guard)?;
        drop(plugins_guard);
        drop(catalog_guard);
        {
            use tauri::Emitter;
            let _ = app.emit(
                "plugins-changed",
                serde_json::json!({ "source": "set", "setNumber": report.set_number }),
            );
        }
    }
    Ok(report)
}

/// Обеспечить набор задачи (use-plugin-catalog, решение 3): набор есть среди
/// скачанных или это starter — проверить целиком; нет — скачать как обычный виток,
/// НО без смены текущего: локальные графы продолжают на своём наборе. Набор с
/// другим номером или неполный — ошибка: задача уходит в `release` с причиной,
/// а не выполняется на текущем/стартовом.
#[tauri::command]
#[specta::specta]
pub async fn plugin_ensure_set(
    number: u64,
    catalog: tauri::State<'_, std::sync::Mutex<PluginCatalogState>>,
    svc: tauri::State<'_, crate::storage::StorageService>,
) -> Result<SetInstallReport, String> {
    let reported = {
        let mut guard = catalog.lock().map_err(|e| e.to_string())?;
        if guard.saved_set(number).is_ok() {
            return guard.ensure_saved_set(number);
        }
        guard.reported_set_number()
    };
    // Локально набора нет: единственный источник — эффективный набор сайта.
    // Свой current сообщаем и здесь: запрос тот же, сайт его так же записывает.
    let set = svc.plugins_set(reported).await?;
    if set.number != number {
        return Err(format!(
            "набор {number} недоступен: сайт назначил этой машине {} — задача вернётся в очередь",
            set.number
        ));
    }
    let mut wanted: Vec<(String, String)> = Vec::new();
    {
        let mut guard = catalog.lock().map_err(|e| e.to_string())?;
        for build in &set.builds {
            if guard.is_build_ready(build)? {
                continue;
            }
            let url = build
                .url
                .clone()
                .ok_or_else(|| format!("{}: нет ссылки", build.key()))?;
            wanted.push((build.key(), url));
        }
    }
    let mut archives: std::collections::HashMap<String, Vec<u8>> = std::collections::HashMap::new();
    for (key, url) in &wanted {
        let bytes = svc.download_bytes(url).await?;
        archives.insert(key.clone(), bytes);
    }
    let mut guard = catalog.lock().map_err(|e| e.to_string())?;
    guard.install_set_with(set, false, |build| {
        archives
            .get(&build.key())
            .cloned()
            .ok_or_else(|| "архив не скачан".to_string())
    })?;
    guard.ensure_saved_set(number)
}

/// Задача держит сборки своего набора от запуска до завершения (задача 4.4):
/// смена current посреди выполнения не освобождает их для уборки.
#[tauri::command]
#[specta::specta]
pub fn plugin_hold_set(
    task_id: String,
    number: u64,
    catalog: tauri::State<'_, std::sync::Mutex<PluginCatalogState>>,
) -> Result<(), String> {
    let mut guard = catalog.lock().map_err(|e| e.to_string())?;
    guard.hold_set(&task_id, number)
}

/// Снять удержание задачи: дальше работают обычные правила уборки.
#[tauri::command]
#[specta::specta]
pub fn plugin_release_task(
    task_id: String,
    catalog: tauri::State<'_, std::sync::Mutex<PluginCatalogState>>,
) -> Result<(), String> {
    let mut guard = catalog.lock().map_err(|e| e.to_string())?;
    guard.release_task(&task_id);
    Ok(())
}

/// `(id, линия, сборка)` из ключа сборки каталога `<id>@<линия>.<сборка>`; ручные
/// `.dev` и папки 0.3 `<id>@<линия>` — `None`.
fn catalog_key_parts(key: &str) -> Option<(String, String, u32)> {
    let (id, version) = key.split_once('@')?;
    let (line, build) = version.rsplit_once('.')?;
    let build = build.parse::<u32>().ok()?;
    if !line.contains('.') {
        return None;
    }
    Some((id.to_string(), line.to_string(), build))
}

/// Сборки сохранённых наборов по линиям. `.sets/<N>.json` пишет только полная
/// установка набора (`install_set_with`) — запись в нём и есть след того, что сборку
/// проверил и поставил каталог. Битый файл или файл с чужим номером пропускается.
fn read_saved_build_index(sets_dir: &Path) -> SavedBuildIndex {
    let mut index = SavedBuildIndex::new();
    let entries = fs::read_dir(sets_dir)
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok());
    for entry in entries {
        let path = entry.path();
        let number = path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_suffix(".json"))
            .and_then(|stem| stem.parse::<u64>().ok());
        let Some(number) = number else { continue };
        let set = fs::read_to_string(&path)
            .map_err(|e| e.to_string())
            .and_then(|raw| serde_json::from_str::<PluginSet>(&raw).map_err(|e| e.to_string()));
        let set = match set {
            Ok(set) if set.number == number => set,
            Ok(set) => {
                eprintln!(
                    "[PluginCatalog] {} содержит набор {}, пропущен",
                    path.display(),
                    set.number
                );
                continue;
            }
            Err(e) => {
                eprintln!(
                    "[PluginCatalog] сохранённый набор {} не прочитан: {}",
                    path.display(),
                    e
                );
                continue;
            }
        };
        for build in set.builds {
            let slot = index
                .entry((build.id.clone(), build.line.clone()))
                .or_default()
                .entry(build.key())
                .or_insert_with(|| (number, build.clone()));
            if number > slot.0 {
                *slot = (number, build);
            }
        }
    }
    index
}

/// Подпапки плагинов `<id>@<версия>` (без скрытых, временных `.installing-` и `.sets`).
fn plugin_dirs(root: &Path) -> Vec<(String, PathBuf)> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out: Vec<(String, PathBuf)> = entries
        .filter_map(|e| e.ok())
        .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
        .filter(|(name, path)| !name.starts_with('.') && name.contains('@') && path.is_dir())
        .collect();
    out.sort();
    out
}

/// `(id, version)` из plugin.json папки; битый или чужой манифест — `None`.
fn manifest_id_version(path: &Path) -> Option<(String, String)> {
    let raw = fs::read_to_string(path.join("plugin.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let id = value.get("id")?.as_str()?.to_string();
    let version = value.get("version")?.as_str()?.to_string();
    (!id.is_empty() && !version.is_empty()).then_some((id, version))
}

pub(crate) fn is_catalog_build_dir(path: &Path, name: &str) -> bool {
    if catalog_key_parts(name).is_none() {
        return false;
    }
    let Ok(raw) = fs::read_to_string(path.join("plugin.json")) else {
        return false;
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return false;
    };
    value.get("build").and_then(|v| v.as_u64()).is_some()
        && value.get("hash").and_then(|v| v.as_str()).is_some()
}

/// Разрешение по папке без подписи (ручная, dev, системная, 0.3): папка
/// `<id>@<version>` с plugin.json этой линии. `protocol_prefix` — подпапка корня
/// `plugin://` (`system/` для ресурсов бандла, пусто для папки установки).
fn legacy_resolution(
    path: &Path,
    id: &str,
    version: &str,
    source: &str,
    protocol_prefix: &str,
    holds: &HashMap<String, HashMap<String, usize>>,
) -> Result<Option<PluginResolution>, String> {
    if !path.is_dir() {
        return Ok(None);
    }
    let key = format!("{}@{}", id, version);
    let raw = match fs::read_to_string(path.join("plugin.json")) {
        Ok(raw) => raw,
        Err(_) => return Ok(None),
    };
    let manifest = match parse_manifest(&raw, super::plugin_commands::SUPPORTED_API_VERSIONS) {
        Ok(m) => m,
        Err(e) => return Err(format!("{}: {}", key, e)),
    };
    if manifest.id != id || manifest.version != version.trim_end_matches(".dev") {
        return Ok(None);
    }
    Ok(Some(PluginResolution {
        protocol_path: format!("{}{}", protocol_prefix, key),
        line: manifest.version.clone(),
        build: version.to_string(),
        source: source.to_string(),
        set_number: None,
        path: path.to_string_lossy().to_string(),
        held_by_task: holds.values().any(|builds| builds.contains_key(&key)),
        key,
    }))
}

/// Поля подписанного build.json — единственный формат CI → сайт → программа
/// (`plugins-dev/_packScripts/plugin-signature.js`): канонический JSON ровно из
/// `apiVersion, build, hash, id, line, minApp, version`, ключи по алфавиту, без пробелов.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedBuild {
    pub id: String,
    pub line: String,
    pub build: u32,
    pub version: String,
    pub hash: String,
    pub api_version: i32,
    pub min_app: String,
}

const SIGNED_BUILD_KEYS: [&str; 7] = [
    "apiVersion",
    "build",
    "hash",
    "id",
    "line",
    "minApp",
    "version",
];

/// id плагина: буква/цифра, затем буквы, цифры, «_», «.», «-» (как у CI и сайта).
pub fn is_plugin_id(value: &str) -> bool {
    let mut chars = value.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

/// Линия: неотрицательные целые без ведущих нулей через точку (0.2, 1.0.0).
pub fn is_plugin_line(value: &str) -> bool {
    !value.is_empty()
        && value.split('.').all(|part| {
            !part.is_empty()
                && part.chars().all(|c| c.is_ascii_digit())
                && (part == "0" || !part.starts_with('0'))
        })
}

fn is_hex64(value: &str) -> bool {
    value.len() == 64 && value.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))
}

/// Строгий разбор подписанных байтов: ровно семь полей и ровно каноническая запись.
pub fn parse_signed_build_json(raw: &str) -> Result<SignedBuild, String> {
    let value: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("build.json не JSON: {}", e))?;
    let object = value.as_object().ok_or("build.json должен быть объектом")?;
    let mut keys: Vec<&str> = object.keys().map(String::as_str).collect();
    keys.sort_unstable();
    if keys != SIGNED_BUILD_KEYS {
        return Err(format!(
            "build.json: ровно поля {:?}, получено {:?}",
            SIGNED_BUILD_KEYS, keys
        ));
    }
    let text = |key: &str| {
        object
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .ok_or_else(|| format!("build.json: {} — строка", key))
    };
    let id = text("id")?;
    let line = text("line")?;
    let version = text("version")?;
    let hash = text("hash")?;
    let min_app = text("minApp")?;
    let build = object
        .get("build")
        .and_then(|v| v.as_u64())
        .filter(|b| *b >= 1 && *b <= u32::MAX as u64)
        .ok_or("build.json: build — положительное целое")? as u32;
    let api_version = object
        .get("apiVersion")
        .and_then(|v| v.as_i64())
        .filter(|v| *v >= 1 && *v <= i32::MAX as i64)
        .ok_or("build.json: apiVersion — положительное целое")? as i32;
    if !is_plugin_id(&id) {
        return Err(format!("build.json: некорректный id {:?}", id));
    }
    if !is_plugin_line(&line) {
        return Err(format!("build.json: некорректная линия {:?}", line));
    }
    if version != format!("{}.{}", line, build) {
        return Err(format!(
            "build.json: version {:?} не равна <line>.<build>",
            version
        ));
    }
    if !is_hex64(&hash) {
        return Err("build.json: hash — 64 строчных hex-символа".into());
    }
    semver::Version::parse(&min_app)
        .map_err(|e| format!("build.json: minApp {:?}: {}", min_app, e))?;
    if canonical_json(&value)? != raw {
        return Err("build.json: байты не в каноническом виде".into());
    }
    Ok(SignedBuild {
        id,
        line,
        build,
        version,
        hash,
        api_version,
        min_app,
    })
}

/// Подпись ed25519 — над сырыми байтами `build_json` (ровно как подписал CI),
/// затем поля DTO сайта обязаны совпасть с подписанными. Пересборки JSON нет.
pub fn verify_build_signature(
    build: &CatalogBuild,
    keys: &[TrustedPublicKey],
) -> Result<(), String> {
    let key = keys
        .iter()
        .find(|key| key.id == build.key_id)
        .ok_or_else(|| {
            format!(
                "{}: неизвестный ключ подписи {:?}",
                build.key(),
                build.key_id
            )
        })?;
    let public = BASE64
        .decode(key.public_key.as_bytes())
        .map_err(|e| format!("публичный ключ {}: {}", key.id, e))?;
    let signature = BASE64
        .decode(build.signature.as_bytes())
        .map_err(|e| format!("подпись {}: {}", build.key(), e))?;
    UnparsedPublicKey::new(&ED25519, public)
        .verify(build.build_json.as_bytes(), &signature)
        .map_err(|_| format!("{}: неверная ed25519-подпись build.json", build.key()))?;
    let signed = parse_signed_build_json(&build.build_json)
        .map_err(|e| format!("{}: {}", build.key(), e))?;
    let mismatch = [
        ("id", signed.id == build.id),
        ("line", signed.line == build.line),
        ("build", signed.build == build.build),
        ("hash", signed.hash == build.hash),
        ("apiVersion", signed.api_version == build.api_version),
        ("minApp", signed.min_app == build.min_app),
    ]
    .into_iter()
    .filter(|(_, same)| !same)
    .map(|(field, _)| field)
    .collect::<Vec<_>>();
    if !mismatch.is_empty() {
        return Err(format!(
            "{}: поля {:?} не совпадают с подписанным build.json",
            build.key(),
            mismatch
        ));
    }
    Ok(())
}

pub fn validate_set(set: &PluginSet, keys: &[TrustedPublicKey]) -> Result<(), String> {
    if set.builds.is_empty() {
        return Err(format!("набор {} пуст", set.number));
    }
    let mut unique = HashSet::new();
    for build in &set.builds {
        if !is_plugin_id(&build.id) || !is_plugin_line(&build.line) || !is_hex64(&build.hash) {
            return Err(format!("{}: некорректные id/line/hash сборки", build.key()));
        }
        if !unique.insert((build.id.clone(), build.line.clone())) {
            return Err(format!(
                "набор {} содержит дубль {}@{}",
                set.number, build.id, build.line
            ));
        }
        verify_build_signature(build, keys)?;
    }
    Ok(())
}

/// Единый фильтр v1/v2. Формат сам по себе не даёт приоритета: вызывающий получает
/// первую совместимую запись в порядке каталога. `dev` — программа dev-сборка: `minApp`
/// тогда не проверяется (`plugin_commands::DEV_BUILD`), `apiVersion` проверяется всегда —
/// его программа поддерживает или нет независимо от номера версии.
pub fn compatibility_error(
    build: &CatalogBuild,
    api_versions: &[i32],
    app_version: &str,
    dev: bool,
) -> Result<(), String> {
    if !api_versions.contains(&build.api_version) {
        return Err(format!(
            "apiVersion={} не поддерживается ({:?}); обновите программу",
            build.api_version, api_versions
        ));
    }
    if super::plugin_commands::min_app_too_new(&build.min_app, app_version, dev)? {
        return Err(format!(
            "minApp={} новее программы {}; обновите программу",
            build.min_app, app_version
        ));
    }
    Ok(())
}

pub fn select_compatible_build<'a>(
    builds: &'a [CatalogBuild],
    id: &str,
    line: &str,
    api_versions: &[i32],
    app_version: &str,
    dev: bool,
) -> Result<&'a CatalogBuild, String> {
    let candidates: Vec<&CatalogBuild> = builds
        .iter()
        .filter(|b| b.id == id && b.line == line)
        .collect();
    if candidates.is_empty() {
        return Err(format!("линия {}@{} отсутствует", id, line));
    }
    let mut reasons = Vec::new();
    for build in candidates {
        match compatibility_error(build, api_versions, app_version, dev) {
            Ok(()) => return Ok(build),
            Err(e) => reasons.push(format!("{}: {}", build.key(), e)),
        }
    }
    Err(format!(
        "для {}@{} нет совместимой сборки: {}",
        id,
        line,
        reasons.join("; ")
    ))
}

/// Канонический хеш содержимого — ОДИН алгоритм с CI (`plugin-hash.js`) и сайтом
/// (`pluginArchiveContentHash`): sha256 от `JSON.stringify` списка пар
/// `[относительный путь, sha256 файла]`, отсортированного по пути в порядке UTF-16
/// (как `<` в JS). Корневой plugin.json хешируется каноническим JSON без служебных
/// `build`/`hash`; корневые build.json и build.json.sig в содержимое не входят.
pub fn content_hash(root: &Path) -> Result<String, String> {
    let mut files = Vec::new();
    collect_files(root, root, &mut files)?;
    let mut entries = Vec::with_capacity(files.len());
    for (name, path) in files {
        if name == "build.json" || name == "build.json.sig" {
            continue;
        }
        let bytes = fs::read(&path).map_err(|e| format!("чтение {}: {}", path.display(), e))?;
        let digest = if name == "plugin.json" {
            hex_sha256(canonical_manifest_text(&bytes)?.as_bytes())
        } else {
            hex_sha256(&bytes)
        };
        entries.push((name, digest));
    }
    hash_canonical_entries(entries)
}

/// sha256(JSON.stringify(пар)) после сортировки по пути (UTF-16 code units).
pub fn hash_canonical_entries(mut entries: Vec<(String, String)>) -> Result<String, String> {
    entries.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    if entries.windows(2).any(|pair| pair[0].0 == pair[1].0) {
        return Err("повтор пути в содержимом сборки".into());
    }
    let json = serde_json::to_string(&entries).map_err(|e| e.to_string())?;
    Ok(hex_sha256(json.as_bytes()))
}

/// plugin.json для хеша: канонический JSON без верхнеуровневых `build` и `hash`.
pub fn canonical_manifest_text(bytes: &[u8]) -> Result<String, String> {
    let mut manifest: serde_json::Value =
        serde_json::from_slice(bytes).map_err(|e| format!("plugin.json: {}", e))?;
    let object = manifest
        .as_object_mut()
        .ok_or("plugin.json должен быть объектом")?;
    object.remove("build");
    object.remove("hash");
    canonical_json(&manifest)
}

/// Канонический JSON, побайтно равный `canonicalJson` CI и сайта: ключи объектов
/// отсортированы по UTF-16, без пробелов, строки экранируются как JSON.stringify.
/// Числа — целые как есть; дробные — только без экспоненты (иначе запись JS и Rust
/// может разойтись, и такой plugin.json отклоняется, а не хешируется по-другому).
pub fn canonical_json(value: &serde_json::Value) -> Result<String, String> {
    use serde_json::Value;
    Ok(match value {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => {
            // За пределами 2^53 JS теряет точность — запись разошлась бы: отказ.
            const SAFE: u64 = 9_007_199_254_740_991;
            if let Some(i) = n.as_i64() {
                if i.unsigned_abs() > SAFE {
                    return Err(format!("целое {} вне безопасного диапазона JSON", i));
                }
                i.to_string()
            } else if n.is_u64() {
                return Err(format!("целое {} вне безопасного диапазона JSON", n));
            } else {
                let f = n.as_f64().ok_or("число вне f64")?;
                if f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 {
                    (f as i64).to_string()
                } else {
                    let text = n.to_string();
                    if text.contains(['e', 'E']) {
                        return Err(format!(
                            "число {} с экспонентой не поддерживается каноническим JSON",
                            text
                        ));
                    }
                    text
                }
            }
        }
        Value::String(text) => serde_json::to_string(text).map_err(|e| e.to_string())?,
        Value::Array(items) => {
            let parts = items
                .iter()
                .map(canonical_json)
                .collect::<Result<Vec<_>, _>>()?;
            format!("[{}]", parts.join(","))
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            let mut parts = Vec::with_capacity(keys.len());
            for key in keys {
                let encoded = serde_json::to_string(key).map_err(|e| e.to_string())?;
                parts.push(format!("{}:{}", encoded, canonical_json(&map[key])?));
            }
            format!("{{{}}}", parts.join(","))
        }
    })
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| format!("чтение {}: {}", dir.display(), e))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        let path = entry.path();
        if file_type.is_symlink() {
            return Err(format!("симлинк в сборке запрещён: {}", path.display()));
        }
        if file_type.is_dir() {
            collect_files(root, &path, out)?;
        } else if file_type.is_file() {
            let name = path
                .strip_prefix(root)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .replace('\\', "/");
            out.push((name, path));
        }
    }
    Ok(())
}

fn hex_sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{:02x}", b)).collect()
}

/// plugin.json корня сборки: в архиве CI он лежит в корне, у старых `.fsmplug` —
/// в единственной папке. Берётся самый короткий путь, а не первый попавшийся:
/// вложенный `assets/plugin.json` не должен сдвигать корень распаковки.
fn root_manifest_name(
    archive: &mut zip::ZipArchive<std::io::Cursor<Vec<u8>>>,
) -> Result<String, String> {
    (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_string()))
        .filter(|name| name == "plugin.json" || name.ends_with("/plugin.json"))
        .min_by_key(|name| (name.matches('/').count(), name.clone()))
        .ok_or_else(|| "Invalid plugin file: plugin.json not found".to_string())
}

/// Общая распаковка ручной и каталожной установки. Временная папка скрыта и не
/// видна load_all_plugins; конечное rename происходит после всех проверок.
pub fn unpack_archive_atomic(
    bytes: &[u8],
    destination: &Path,
    api_versions: &[i32],
    expected: Option<&CatalogBuild>,
) -> Result<PluginManifest, String> {
    let parent = destination
        .parent()
        .ok_or_else(|| "у назначения нет родительской папки".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let file_name = destination
        .file_name()
        .unwrap_or_default()
        .to_string_lossy();
    let temp = parent.join(format!(
        ".{}.installing-{}",
        file_name,
        uuid::Uuid::new_v4()
    ));
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes.to_vec()))
        .map_err(|e| format!("zip: {}", e))?;
    let manifest_name = root_manifest_name(&mut archive)?;
    let prefix = manifest_name.trim_end_matches("plugin.json").to_string();
    if expected.is_some() {
        // build.json и подпись приходят отдельно (выдача сайта), а не в архиве.
        for i in 0..archive.len() {
            let name = archive
                .by_index(i)
                .map_err(|e| e.to_string())?
                .name()
                .to_string();
            let relative = name.strip_prefix(prefix.as_str()).unwrap_or(&name);
            if relative == "build.json" || relative == "build.json.sig" {
                return Err(format!(
                    "{} передаётся отдельно, а не внутри архива",
                    relative
                ));
            }
        }
    }
    let result = (|| {
        fs::create_dir(&temp).map_err(|e| e.to_string())?;
        super::plugin_commands::extract_plugin_archive(
            &mut archive,
            &temp,
            &prefix,
            &super::plugin_commands::ArchiveLimits::DEFAULT,
        )?;
        let raw = fs::read_to_string(temp.join("plugin.json")).map_err(|e| e.to_string())?;
        let manifest = parse_manifest(&raw, api_versions)?;
        if let Some(build) = expected {
            if manifest.id != build.id
                || manifest.version != build.line
                || manifest.build != Some(build.build)
                || manifest.api_version != build.api_version
                || manifest.min_app.as_deref() != Some(build.min_app.as_str())
                || manifest.hash.as_deref() != Some(build.hash.as_str())
            {
                return Err(format!(
                    "plugin.json не совпадает с подписанным build.json {}",
                    build.key()
                ));
            }
            let actual = content_hash(&temp)?;
            if actual != build.hash {
                return Err(format!(
                    "sha256 содержимого {} не совпадает: ожидался {}, получен {}",
                    build.key(),
                    build.hash,
                    actual
                ));
            }
        }
        if destination.exists() {
            // Существующая валидная catalog build отсеивается до распаковки как reuse.
            // Здесь это либо явно заменяемый manual override, либо повреждённая папка.
            fs::remove_dir_all(destination).map_err(|e| e.to_string())?;
        }
        fs::rename(&temp, destination).map_err(|e| format!("атомарное переименование: {}", e))?;
        Ok(manifest)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&temp);
    }
    result
}

/// Ручной `.fsmplug`: тот же безопасный архиватор, отдельный override `.dev`.
pub fn install_manual_archive(
    bytes: &[u8],
    install_root: &Path,
    api_versions: &[i32],
) -> Result<(PluginManifest, PathBuf), String> {
    let mut archive =
        zip::ZipArchive::new(std::io::Cursor::new(bytes.to_vec())).map_err(|e| e.to_string())?;
    let manifest_name = root_manifest_name(&mut archive)?;
    let raw = {
        let mut file = archive.by_name(&manifest_name).map_err(|e| e.to_string())?;
        let mut text = String::new();
        std::io::Read::read_to_string(&mut file, &mut text).map_err(|e| e.to_string())?;
        text
    };
    let manifest = parse_manifest(&raw, api_versions)?;
    super::plugin_commands::validate_path_component(&manifest.id, "plugin id")?;
    super::plugin_commands::validate_path_component(&manifest.version, "plugin line")?;
    let version = format!("{}.dev", manifest.version);
    let destination = install_root.join(format!("{}@{}", manifest.id, version));
    let checked = unpack_archive_atomic(bytes, &destination, api_versions, None)?;
    Ok((checked, destination))
}

// ==================== ТЕСТЫ (группа 2: локальный set.json, без сети) ====================
// Источник данных — src-tauri/fixtures/plugin-catalog (генерируется
// scripts/plugin-catalog-fixtures.mjs). Сетевых вызовов нет ни в одном тесте:
// источник передаётся замыканием load_archive, читающим локальные файлы.

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static COUNTER: AtomicU32 = AtomicU32::new(0);

    fn fixtures() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("fixtures")
            .join("plugin-catalog")
    }

    fn set_path(name: &str) -> PathBuf {
        fixtures().join(name)
    }

    fn trusted_keys() -> Vec<TrustedPublicKey> {
        serde_json::from_str(&fs::read_to_string(fixtures().join("trusted-keys.json")).unwrap())
            .unwrap()
    }

    /// Временная папка по образцу остальных тестов проекта: без tempfile-крейта,
    /// уникальный суффикс + уборка в Drop.
    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(tag: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "fsm-plugin-catalog-{}-{}-{}",
                tag,
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn state(tag: &str) -> (TempDirGuard, TempDirGuard, PluginCatalogState) {
        let install = TempDirGuard::new(&format!("{tag}-install"));
        let resource = TempDirGuard::new(&format!("{tag}-resource"));
        let catalog =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(trusted_keys());
        (install, resource, catalog)
    }

    fn installing_leftovers(root: &Path) -> Vec<String> {
        fs::read_dir(root)
            .map(|entries| {
                entries
                    .filter_map(|e| e.ok())
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .filter(|name| name.contains(".installing-"))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn fixture_build(
        id: &str,
        line: &str,
        build: u32,
        api_version: i32,
        min_app: &str,
    ) -> CatalogBuild {
        CatalogBuild {
            id: id.to_string(),
            build_id: None,
            line: line.to_string(),
            build,
            hash: "a".repeat(64),
            api_version,
            min_app: min_app.to_string(),
            key_id: "test".to_string(),
            signature: String::new(),
            build_json: String::new(),
            archive: None,
            url: None,
        }
    }

    /// Фильтр матрицы: линия `demo@0.1`, программа 0.4.0, apiVersion 1 и 2. `dev` — как у программы:
    /// `false` — выпуск, проверка `minApp` строгая; `true` — dev-сборка.
    fn выбрать_сборку<'a>(
        builds: &'a [CatalogBuild],
        dev: bool,
    ) -> Result<&'a CatalogBuild, String> {
        select_compatible_build(builds, "demo", "0.1", &[1, 2], "0.4.0", dev)
    }

    // ── 2.1: чтение set.json и проверка ed25519 ──────────────────────────────

    #[test]
    fn верный_набор_проходит_контроль_и_активируется() {
        let (install, _resource, mut catalog) = state("valid");
        let report = catalog.install_local(&set_path("set.json"), true).unwrap();
        assert_eq!(report.set_number, 12);
        assert_eq!(report.installed, 3);
        assert_eq!(report.reused, 0);
        assert!(
            report.activated,
            "полный набор обязан активироваться (сигнал plugins-changed)"
        );
        assert_eq!(catalog.current.as_ref().unwrap().number, 12);
        for key in [
            "fileInfo@0.2.1",
            "overlayAndOffset@0.2.1",
            "genericFixture@0.1.1",
        ] {
            assert!(install.path().join(key).is_dir(), "нет папки {key}");
        }
        assert!(install.path().join(".sets").join("12.json").is_file());
        assert!(
            installing_leftovers(install.path()).is_empty(),
            "временных папок быть не должно"
        );

        // current восстанавливается из сохранённого указателя.
        catalog.current = None;
        catalog.restore_current().unwrap();
        assert_eq!(catalog.current.as_ref().unwrap().number, 12);
    }

    #[test]
    fn неверная_подпись_отклоняется_и_текущий_набор_не_меняется() {
        let (install, _resource, mut catalog) = state("bad-sig");
        catalog.install_local(&set_path("set.json"), true).unwrap();

        let err = catalog
            .install_local(&set_path("bad-signature-set.json"), true)
            .unwrap_err();
        assert!(err.contains("неверная ed25519-подпись"), "{err}");
        assert_eq!(
            catalog.current.as_ref().unwrap().number,
            12,
            "current обязан остаться прежним"
        );
        assert!(
            !install.path().join(".sets").join("15.json").exists(),
            "непроверенный набор не сохраняется"
        );
    }

    #[test]
    fn неизвестный_ключ_подписи_отклоняется() {
        let (_install, _resource, mut catalog) = state("unknown-key");
        let err = catalog
            .install_local(&set_path("unknown-key-set.json"), true)
            .unwrap_err();
        assert!(err.contains("неизвестный ключ подписи"), "{err}");
        assert!(catalog.current.is_none());
    }

    #[test]
    fn изменённый_build_json_отклоняется_подписью() {
        let (_install, _resource, mut catalog) = state("modified");
        // Подпись на исходный payload: изменённый minApp=0.5.0 ей не соответствует.
        let err = catalog
            .install_local(&set_path("modified-build-set.json"), true)
            .unwrap_err();
        assert!(err.contains("неверная ed25519-подпись"), "{err}");
        assert!(catalog.current.is_none());
    }

    #[test]
    fn пустой_список_ключей_отклоняет_любой_набор() {
        let (_install, _resource, mut catalog) = state("no-keys");
        catalog.trusted_keys = Vec::new();
        let err = catalog.read_set(&set_path("set.json")).unwrap_err();
        assert!(err.contains("неизвестный ключ подписи"), "{err}");
    }

    /// Release принимает только боевой ключ каталога: ни fixture-подписи, ни
    /// подписи локального сайта ему не годятся.
    #[test]
    fn release_принимает_только_боевой_ключ() {
        let (_install, _resource, mut catalog) = state("release-keys");
        catalog.trusted_keys = default_trusted_keys();
        let err = catalog.read_set(&set_path("set.json")).unwrap_err();
        assert!(
            err.contains("неизвестный ключ подписи"),
            "fixture-набор: {err}"
        );
        let site: PluginSet =
            serde_json::from_str(&site_delivery("delivery-api-1-2.json")).unwrap();
        let err = validate_set(&site, &catalog.trusted_keys).unwrap_err();
        assert!(
            err.contains("неизвестный ключ подписи"),
            "набор локального сайта: {err}"
        );
        // Состояние каталога по умолчанию — те же боевые ключи (так стартует release).
        let fresh =
            PluginCatalogState::new(PathBuf::from("/nonexistent"), PathBuf::from("/nonexistent"));
        assert_eq!(fresh.trusted_keys, default_trusted_keys());
    }

    /// Вшитый файл — ровно боевой ключ, и его id выведен из самого ключа тем же
    /// правилом, что у CI и сайта (sha256 SPKI): опечатка в id или ключе ловится здесь,
    /// а не отказом каждого набора на машинах.
    #[test]
    fn боевой_ключ_вшит_и_его_id_выведен_из_ключа() {
        let keys = default_trusted_keys();
        assert_eq!(
            keys,
            vec![TrustedPublicKey {
                id: "45c299c04cf1a5455203cf2faf8339b080bded41a1b1c3624967398c7e447a06".into(),
                public_key: "o5ar7nwaE+9DzvWLCk+W/U22tkzg17ys3rVHCH+PcgQ=".into(),
            }]
        );
        for key in keys.iter().chain(trusted_keys().iter()) {
            assert_eq!(
                key_id_of(&key.public_key).unwrap(),
                key.id,
                "id ключа {:?} не выведен из ключа",
                key.id
            );
        }
        assert!(key_id_of("AAAA").is_err());
    }

    // ── 2.2: sha256 содержимого и переиспользование ──────────────────────────

    #[test]
    fn неверный_хеш_не_создаёт_доступной_папки() {
        let (install, _resource, mut catalog) = state("bad-hash");
        catalog.install_local(&set_path("set.json"), true).unwrap();

        // Подпись верна (переподписана генератором), но подписанный хеш не равен
        // фактическому. Контур защиты срабатывает на первом расхождении: у fixture
        // plugin.json внутри архива несёт настоящий хеш, поэтому отказ приходит с
        // проверки «plugin.json не совпадает с подписанным build.json», а не с
        // сверки содержимого; оба отказа — целостность, сборка не ставится.
        let err = catalog
            .install_local(&set_path("bad-hash-set.json"), true)
            .unwrap_err();
        assert!(
            err.contains("не совпадает") && err.contains("fileInfo@0.2.1"),
            "ожидался отказ целостности: {err}"
        );
        // Прежняя проверенная сборка того же ключа не затёрта плохим содержимым,
        // и никакой новой доступной загрузчику папки не появилось.
        assert!(
            install
                .path()
                .join("fileInfo@0.2.1")
                .join("plugin.json")
                .is_file(),
            "валидная сборка сохранена"
        );
        assert_eq!(catalog.current.as_ref().unwrap().number, 12);
        assert!(
            installing_leftovers(install.path()).is_empty(),
            "временные файлы убраны"
        );

        // Чистая сверка содержимого: любое изменение файла меняет хеш.
        let dir = TempDirGuard::new("content-hash");
        fs::write(dir.path().join("plugin.json"), "{}\n").unwrap();
        fs::write(dir.path().join("run.js"), "export default 1;\n").unwrap();
        let before = content_hash(dir.path()).unwrap();
        fs::write(dir.path().join("run.js"), "export default 2;\n").unwrap();
        let after = content_hash(dir.path()).unwrap();
        assert_ne!(
            before, after,
            "изменение содержимого обязано менять sha256 набора"
        );
        assert_eq!(before.len(), 64);
    }

    #[test]
    fn повторная_установка_не_читает_архивы() {
        let (_install, _resource, mut catalog) = state("reuse");
        let reads = std::sync::Arc::new(AtomicU32::new(0));
        let set = catalog.read_set(&set_path("set.json")).unwrap();

        let first = {
            let reads = reads.clone();
            catalog
                .install_set_with(set.clone(), true, |build| {
                    reads.fetch_add(1, Ordering::Relaxed);
                    let archive = build.archive.as_deref().unwrap();
                    fs::read(fixtures().join(archive)).map_err(|e| e.to_string())
                })
                .unwrap()
        };
        assert_eq!(first.installed, 3);

        let second = {
            let reads = reads.clone();
            catalog
                .install_set_with(set, true, |build| {
                    reads.fetch_add(1, Ordering::Relaxed);
                    let archive = build.archive.as_deref().unwrap();
                    fs::read(fixtures().join(archive)).map_err(|e| e.to_string())
                })
                .unwrap()
        };
        assert_eq!(second.installed, 0, "ничего не распаковывается повторно");
        assert_eq!(second.reused, 3);
        assert_eq!(
            reads.load(Ordering::Relaxed),
            3,
            "совпавший хеш исключает повторное чтение/скачивание"
        );
    }

    #[test]
    fn стартовая_сборка_с_тем_же_хешем_не_копируется() {
        let (install, resource, mut catalog) = state("starter-reuse");
        // Готовим starter: ставим набор, переносим сборки в ресурсы, затираем app_data.
        catalog.install_local(&set_path("set.json"), true).unwrap();
        let starter = resource.path().join("starter");
        fs::create_dir_all(&starter).unwrap();
        fs::copy(set_path("starter-set.json"), starter.join("set.json")).unwrap();
        for key in [
            "fileInfo@0.2.1",
            "overlayAndOffset@0.2.1",
            "genericFixture@0.1.1",
        ] {
            fs::rename(install.path().join(key), starter.join(key)).unwrap();
        }

        // Новое состояние — без кеша verified: решение принимает по содержимому.
        let mut fresh =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(trusted_keys());
        let report = fresh.install_local(&set_path("set.json"), true).unwrap();
        assert_eq!(
            report.installed, 0,
            "starter с тем же хешем не копируется в app_data"
        );
        assert_eq!(report.reused, 3);
        for key in [
            "fileInfo@0.2.1",
            "overlayAndOffset@0.2.1",
            "genericFixture@0.1.1",
        ] {
            assert!(
                !install.path().join(key).exists(),
                "{key} не должна попасть в app_data"
            );
        }
        assert_eq!(fresh.current.as_ref().unwrap().number, 12);
    }

    // ── 2.3: единый фильтр совместимости ─────────────────────────────────────

    #[test]
    fn набор_с_несовместимой_сборкой_не_устанавливается() {
        let (_install, _resource, mut catalog) = state("incompat");
        let err = catalog
            .install_local(&set_path("incompatible-v2-set.json"), true)
            .unwrap_err();
        assert!(err.contains("apiVersion=3 не поддерживается"), "{err}");

        // minApp новее программы. Выпуск отказывает до скачивания — тот же подписанный набор
        // через единый фильтр с `dev = false`. Тесты идут в профиле cargo `dev`, а он для
        // программы — dev-сборка (`DEV_BUILD`): в ней `minApp` не проверяется, и установку
        // этого набора останавливает следующая проверка — архив не совпадает с подписанным
        // build.json.
        let set = catalog
            .read_set(&set_path("incompatible-v1-set.json"))
            .unwrap();
        let err = compatibility_error(
            &set.builds[0],
            &super::super::plugin_commands::SUPPORTED_API_VERSIONS,
            env!("CARGO_PKG_VERSION"),
            false,
        )
        .unwrap_err();
        assert!(err.contains("minApp=99.0.0"), "{err}");
        assert!(err.contains("обновите программу"), "{err}");

        if super::super::plugin_commands::DEV_BUILD {
            let err = catalog
                .install_local(&set_path("incompatible-v1-set.json"), true)
                .unwrap_err();
            assert!(
                err.contains("не совпадает с подписанным build.json"),
                "{err}"
            );
        }
    }

    #[test]
    fn матрица_v1_v2_не_приоритизирует_формат() {
        let v1 = fixture_build("demo", "0.1", 1, 1, "0.4.0");
        let v2 = fixture_build("demo", "0.1", 2, 2, "0.4.0");
        // Формат сам по себе не признак новизны: побеждает порядок каталога.
        let first_v1 = [v1.clone(), v2.clone()];
        let picked = выбрать_сборку(&first_v1, false).unwrap();
        assert_eq!(picked.build, 1, "v1 в каталоге раньше — выбран он, а не v2");
        let first_v2 = [v2, v1.clone()];
        let picked = выбрать_сборку(&first_v2, false).unwrap();
        assert_eq!(picked.build, 2, "v2 в каталоге раньше — выбран он");

        // v2 несовместим по apiVersion — выбирается совместимый v1.
        let v2_bad_api = fixture_build("demo", "0.1", 2, 3, "0.4.0");
        let bad_first = [v2_bad_api, v1];
        let picked = выбрать_сборку(&bad_first, false).unwrap();
        assert_eq!(
            picked.build, 1,
            "несовместимый v2 не блокирует совместимый v1"
        );

        // Линия без единой совместимой сборки отклоняется с причиной.
        let v3 = fixture_build("demo", "0.1", 3, 3, "0.4.0");
        let all_incompatible = [v3, fixture_build("demo", "0.1", 2, 3, "0.4.0")];
        let err = выбрать_сборку(&all_incompatible, false).unwrap_err();
        assert!(err.contains("нет совместимой сборки"), "{err}");
        assert!(err.contains("обновите программу"), "{err}");

        // minApp новее программы: в выпуске линия отклоняется.
        let newer = [fixture_build("demo", "0.1", 4, 2, "99.0.0")];
        let err = выбрать_сборку(&newer, false).unwrap_err();
        assert!(err.contains("minApp=99.0.0"), "{err}");

        // В dev-сборке minApp не проверяется — та же линия выбирается. `apiVersion` проверяется
        // и в dev: его программа поддерживает или нет независимо от номера версии.
        assert_eq!(
            выбрать_сборку(&newer, true).unwrap().build,
            4,
            "в dev-сборке minApp новее номера программы — не причина отказа"
        );
        assert!(выбрать_сборку(&all_incompatible, true)
            .unwrap_err()
            .contains("apiVersion=3"));

        // Отсутствующая линия — отдельная причина.
        let present = [fixture_build("demo", "0.1", 1, 1, "0.4.0")];
        let err =
            select_compatible_build(&present, "demo", "0.9", &[1, 2], "0.4.0", false).unwrap_err();
        assert!(err.contains("линия demo@0.9 отсутствует"), "{err}");
    }

    // ── 2.4: атомарная распаковка ────────────────────────────────────────────

    #[test]
    fn битый_архив_не_оставляет_ни_папки_ни_временных_файлов() {
        let (install, _resource, _catalog) = state("broken-zip");
        let destination = install.path().join("demo@0.1.1");
        let err =
            unpack_archive_atomic(b"not a zip at all", &destination, &[1, 2], None).unwrap_err();
        assert!(err.contains("zip"), "{err}");
        assert!(
            !destination.exists(),
            "полусобранная папка не видна загрузчику"
        );
        assert!(
            installing_leftovers(install.path()).is_empty(),
            "временные файлы убраны: {:?}",
            installing_leftovers(install.path())
        );
    }

    // ── 2.5: полный набор, докачка, откат ────────────────────────────────────

    #[test]
    fn частичная_загрузка_не_активирует_набор() {
        let (install, _resource, mut catalog) = state("partial");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        // Имитируем машину, у которой одной сборки набора нет (чистая папка или
        // уборка): у остальных переиспользование, у overlayAndOffset — обрыв.
        fs::remove_dir_all(install.path().join("overlayAndOffset@0.2.1")).unwrap();

        let err = catalog
            .install_local(&set_path("partial-set.json"), true)
            .unwrap_err();
        assert!(err.contains("missing.zip"), "{err}");
        assert!(err.contains("current не изменён"), "{err}");
        // Набор 14 не стал текущим и не сохранён как установленный.
        assert_eq!(catalog.current.as_ref().unwrap().number, 12);
        assert!(!install.path().join(".sets").join("14.json").exists());
        assert!(
            !install.path().join("overlayAndOffset@0.2.1").exists(),
            "сборка без архива не появляется"
        );
        // Частичная загрузка не даёт сигнала plugins-changed: activated=false
        // недостижим, потому что весь вызов завершается ошибкой.
        assert!(err.starts_with("набор 14 неполон"), "{err}");
    }

    #[test]
    fn повтор_докачивает_только_недостающее() {
        let (_install, _resource, mut catalog) = state("retry");
        let set = catalog.read_set(&set_path("set.json")).unwrap();
        let overlay_key = "overlayAndOffset@0.2.1";

        // Первая попытка: у overlayAndOffset «обрыв сети».
        let fail = catalog.install_set_with(set.clone(), true, |build| {
            if build.key() == overlay_key {
                return Err("сеть недоступна".to_string());
            }
            let archive = build.archive.as_deref().unwrap();
            fs::read(fixtures().join(archive)).map_err(|e| e.to_string())
        });
        let err = fail.unwrap_err();
        assert!(err.contains("сеть недоступна"), "{err}");
        assert!(catalog.current.is_none(), "частичный набор не активирован");

        // Повтор: недостающая сборка ставится, уже установленные переиспользуются.
        let report = catalog
            .install_set_with(set, true, |build| {
                let archive = build.archive.as_deref().unwrap();
                fs::read(fixtures().join(archive)).map_err(|e| e.to_string())
            })
            .unwrap();
        assert_eq!(report.installed, 1, "докачана только одна сборка");
        assert_eq!(report.reused, 2);
        assert!(
            report.activated,
            "полный повтор активирует набор (сигнал plugins-changed)"
        );
        assert_eq!(catalog.current.as_ref().unwrap().number, 12);
    }

    #[test]
    fn откат_на_более_ранний_набор_работает() {
        let (install, _resource, mut catalog) = state("rollback");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        assert_eq!(catalog.current.as_ref().unwrap().number, 12);

        // Назначенный каталогом откат: номер меньше, набор проверен целиком.
        let report = catalog
            .install_local(&set_path("rollback-set.json"), true)
            .unwrap();
        assert_eq!(report.set_number, 11);
        assert!(
            report.activated,
            "rollback активирует ранний набор (сигнал plugins-changed)"
        );
        assert_eq!(
            catalog.current.as_ref().unwrap().number,
            11,
            "меньший номер — не препятствие"
        );
        assert!(install.path().join(".sets").join("11.json").is_file());

        // Откат с недоступной сборкой текущим не становится.
        fs::remove_dir_all(install.path().join("overlayAndOffset@0.2.1")).unwrap();
        let err = catalog
            .install_local(&set_path("partial-set.json"), true)
            .unwrap_err();
        assert!(err.contains("current не изменён"), "{err}");
        assert_eq!(catalog.current.as_ref().unwrap().number, 11);
    }

    #[test]
    fn неизвестный_набор_для_задачи_не_подменяется() {
        let (_install, _resource, mut catalog) = state("ensure");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        // Установленный набор проверяется без смены current.
        let report = catalog.ensure_saved_set(12).unwrap();
        assert!(
            !report.activated,
            "ensure не активирует и не трогает current"
        );
        assert_eq!(report.reused, 3);
        // Неизвестный номер — ошибка, а не откат на current.
        let err = catalog.ensure_saved_set(999).unwrap_err();
        assert!(err.contains("999"), "{err}");
    }

    // ── 3.1: приоритеты resolver ─────────────────────────────────────────────

    /// Папка «как из 0.3 / dev / вручную»: plugin.json v1 без build и hash.
    fn legacy_folder(root: &Path, key: &str, id: &str, version: &str) {
        let dir = root.join(key);
        fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({ "id": id, "name": id, "version": version, "apiVersion": 1, "main": "run.js" });
        fs::write(
            dir.join("plugin.json"),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        fs::write(dir.join("run.js"), "export default 1;\n").unwrap();
    }

    /// Стартовый набор в ресурсах: set.json + распакованные сборки.
    fn prepare_starter(resource: &TempDirGuard, number_named: &str) {
        let (_install, _res, mut catalog) = state("starter-prep");
        catalog
            .install_local(&set_path(number_named), false)
            .unwrap();
        let starter = resource.path().join("starter");
        fs::create_dir_all(&starter).unwrap();
        fs::copy(set_path(number_named), starter.join("set.json")).unwrap();
        for key in [
            "fileInfo@0.2.1",
            "overlayAndOffset@0.2.1",
            "genericFixture@0.1.1",
        ] {
            fs::rename(_install.path().join(key), starter.join(key)).unwrap();
        }
    }

    #[test]
    fn ручная_сборка_перекрывает_набор() {
        let (install, _resource, mut catalog) = state("manual-prio");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        legacy_folder(install.path(), "fileInfo@0.2.dev", "fileInfo", "0.2");

        let r = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(r.source, "manual");
        assert_eq!(
            r.key, "fileInfo@0.2.dev",
            "ручная сборка — отдельный ключ линии"
        );
        // Ручная перекрывает и закреплённый набор задачи.
        let r = catalog
            .resolve("fileInfo", "0.2", Some(12), false, install.path())
            .unwrap();
        assert_eq!(r.source, "manual");
        // И dev-сборку в dev-режиме: ручная — первый источник всегда.
        let dev_root = TempDirGuard::new("manual-over-dev");
        legacy_folder(dev_root.path(), "fileInfo@0.2", "fileInfo", "0.2");
        let r = catalog
            .resolve("fileInfo", "0.2", None, true, dev_root.path())
            .unwrap();
        assert_eq!(r.source, "manual");

        // Override сняли — resolver возвращается к обычному порядку (набор).
        fs::remove_dir_all(install.path().join("fileInfo@0.2.dev")).unwrap();
        let r = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(r.source, "current");
    }

    /// Ручной `.fsmplug` (задача 5.4): та же проверенная распаковка, отдельный
    /// ключ `<id>@<линия>.dev`.
    #[test]
    fn ручная_установка_кладётся_в_dev_папку() {
        let (install, _resource, _catalog) = state("manual-dev-key");
        let bytes = fs::read(fixtures().join("archives/overlayAndOffset@0.2.1.zip")).unwrap();
        let (manifest, dest) = install_manual_archive(
            &bytes,
            install.path(),
            super::super::plugin_commands::SUPPORTED_API_VERSIONS,
        )
        .unwrap();
        assert_eq!(manifest.id, "overlayAndOffset");
        assert_eq!(manifest.version, "0.2");
        assert_eq!(
            dest.file_name().unwrap().to_string_lossy(),
            "overlayAndOffset@0.2.dev",
            "ключ ручной сборки — линия с суффиксом .dev"
        );
        assert!(install
            .path()
            .join("overlayAndOffset@0.2.dev")
            .join("run.js")
            .is_file());
        assert!(installing_leftovers(install.path()).is_empty());
    }

    #[test]
    fn dev_сборка_перекрывает_каталог_только_в_dev_режиме() {
        let (_install, _resource, mut catalog) = state("dev-prio");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        let dev_root = TempDirGuard::new("dev-prio-root");
        legacy_folder(dev_root.path(), "fileInfo@0.2", "fileInfo", "0.2");

        let r = catalog
            .resolve("fileInfo", "0.2", None, true, dev_root.path())
            .unwrap();
        assert_eq!(
            r.source, "dev",
            "в dev-режиме distr-plugins перекрывает набор"
        );

        let r = catalog
            .resolve("fileInfo", "0.2", None, false, dev_root.path())
            .unwrap();
        assert_eq!(
            r.source, "current",
            "вне dev-режима папка разработчика не участвует"
        );
        assert_eq!(r.key, "fileInfo@0.2.1");
    }

    /// Номер dev-сборки программы отстаёт от её кода — его поднимает только выпуск. Плагин
    /// разработчика с `minApp` новее этого номера (возможность программы, которая выйдет следующим
    /// выпуском) в dev-режиме разрешается из папки разработчика; в выпуске та же папка отклоняется
    /// с причиной «обновите программу».
    #[test]
    fn dev_сборка_программы_не_проверяет_min_app_папки_разработчика() {
        let (_install, _resource, mut catalog) = state("dev-min-app");
        let dev_root = TempDirGuard::new("dev-min-app-root");
        let dir = dev_root.path().join("chart@0.1");
        fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": "chart", "name": "Chart", "version": "0.1", "apiVersion": 2,
            "hosts": ["machine", "site"], "files": { "layer": true }, "minApp": "99.0.0"
        });
        fs::write(
            dir.join("plugin.json"),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        fs::write(dir.join("layer.js"), "export default 1;\n").unwrap();

        // Тесты идут в профиле cargo `dev` — как программа в `npm run tauri:dev`.
        let resolved = catalog.effective_plugins(true, dev_root.path());
        let chart = resolved.iter().find(|r| r.key == "chart@0.1");
        if super::super::plugin_commands::DEV_BUILD {
            assert_eq!(chart.map(|r| r.source.as_str()), Some("dev"));
        } else {
            assert!(
                chart.is_none(),
                "в выпуске папка новее программы не разрешается"
            );
        }
    }

    #[test]
    fn закреплённый_набор_задачи_не_подменяется_current() {
        let (install, _resource, mut catalog) = state("pinned");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        // Набор 11 сохранён, но не активирован: current остаётся 12.
        catalog
            .install_local(&set_path("rollback-set.json"), false)
            .unwrap();
        assert_eq!(catalog.current.as_ref().unwrap().number, 12);

        let r = catalog
            .resolve("overlayAndOffset", "0.2", Some(11), false, install.path())
            .unwrap();
        assert_eq!(r.source, "pinned", "задача держит свой набор");
        assert_eq!(r.set_number, Some(11));

        // Неизвестный закреплённый номер — явная ошибка, а не тихий откат на current.
        let err = catalog
            .resolve("overlayAndOffset", "0.2", Some(999), false, install.path())
            .unwrap_err();
        assert!(err.contains("999"), "{err}");
    }

    #[test]
    fn current_перекрывает_starter_даже_с_меньшим_номером() {
        let (install, resource, mut catalog) = state("current-over-starter");
        prepare_starter(&resource, "set.json"); // starter номер 12
        catalog
            .install_local(&set_path("rollback-set.json"), true)
            .unwrap(); // current 11 < 12

        let r = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            r.source, "current",
            "назначенный админом откат (меньший номер) перекрывает starter"
        );
        assert_eq!(r.set_number, Some(11));
    }

    #[test]
    fn сайту_сообщается_только_current_а_не_starter() {
        let (_install, resource, mut catalog) = state("reported-set");
        prepare_starter(&resource, "set.json"); // starter номер 12
        assert_eq!(
            catalog.reported_set_number(),
            None,
            "машина на стартовом наборе pluginSet не передаёт"
        );
        catalog
            .install_local(&set_path("rollback-set.json"), true)
            .unwrap(); // current 11
        assert_eq!(catalog.reported_set_number(), Some(11));
    }

    #[test]
    fn starter_используется_когда_нет_current() {
        let (install, resource, mut catalog) = state("starter-only");
        prepare_starter(&resource, "starter-set.json");
        assert!(catalog.current.is_none());

        let r = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            r.source, "starter",
            "новая машина без набора с сайта работает на starter"
        );
        assert_eq!(r.key, "fileInfo@0.2.1");
        assert_eq!(
            r.protocol_path, "starter/fileInfo@0.2.1",
            "загрузчик идёт в ресурсы бандла"
        );
    }

    #[test]
    fn остатки_0_3_последний_источник() {
        let (install, _resource, mut catalog) = state("legacy303");
        legacy_folder(install.path(), "fileInfo@0.2", "fileInfo", "0.2");

        let r = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(r.source, "0.3");
        assert_eq!(r.key, "fileInfo@0.2");
    }

    #[test]
    fn отсутствующая_линия_даёт_понятную_ошибку() {
        let (install, _resource, mut catalog) = state("no-line");
        let err = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap_err();
        assert!(
            err.contains("линия fileInfo@0.2 отсутствует во всех разрешённых источниках"),
            "{err}"
        );
    }

    // ── 3.4/3.5: вертикальный срез и offline-переходы ────────────────────────

    /// Вертикальный срез на локальном наборе (задача 3.4): установить → разрешить →
    /// файлы для выполнения на месте. Обе ноды среза и «ещё один fixture-плагин»
    /// идут одним механизмом: в resolver нет веток по идентификаторам.
    #[test]
    fn вертикальный_срез_двух_нод_и_расширение_без_веток() {
        let (install, _resource, mut catalog) = state("slice");
        catalog.install_local(&set_path("set.json"), true).unwrap();

        for (id, line, key) in [
            ("fileInfo", "0.2", "fileInfo@0.2.1"),
            ("overlayAndOffset", "0.2", "overlayAndOffset@0.2.1"),
            // Добавленный в набор третий плагин разрешается тем же кодом.
            ("genericFixture", "0.1", "genericFixture@0.1.1"),
        ] {
            let r = catalog
                .resolve(id, line, None, false, install.path())
                .unwrap();
            assert_eq!(r.key, key);
            assert_eq!(r.source, "current", "{key}");
            assert_eq!(r.set_number, Some(12));
            // Загрузчику нужно ровно это: манифест v2, точка входа run.js и node.json.
            let dir = Path::new(&r.path);
            let manifest: serde_json::Value =
                serde_json::from_str(&fs::read_to_string(dir.join("plugin.json")).unwrap())
                    .unwrap();
            assert_eq!(manifest["apiVersion"], 2, "{key}");
            assert!(dir.join("run.js").is_file(), "{key}: нет run.js");
            assert!(dir.join("node.json").is_file(), "{key}: нет node.json");
        }
    }

    // ── 4.1: дедупликация ревизии и пауза повтора ─────────────────────────────

    #[test]
    fn повторная_ревизия_не_запускает_установку() {
        let (_install, _resource, mut catalog) = state("dedup");
        let now = std::time::Instant::now();
        assert!(
            catalog.should_sync_revision("rev-1", now),
            "новая ревизия — берём"
        );
        catalog.note_sync_success("rev-1");
        assert!(
            !catalog.should_sync_revision("rev-1", now),
            "та же успешная ревизия — пропуск"
        );
        assert!(!catalog.should_sync_revision("rev-1", now + std::time::Duration::from_secs(120)));
        assert!(
            catalog.should_sync_revision("rev-2", now),
            "другая ревизия — берём"
        );
    }

    #[test]
    fn неудачная_ревизия_повторяется_через_минуту() {
        let (_install, _resource, mut catalog) = state("retry-rev");
        let now = std::time::Instant::now();
        catalog.note_sync_failure("rev-1", now);
        assert!(
            !catalog.should_sync_revision("rev-1", now),
            "сразу после сбоя — пауза"
        );
        assert!(
            catalog.should_sync_revision("rev-1", now + std::time::Duration::from_secs(61)),
            "через минуту — повтор"
        );
        catalog.note_sync_success("rev-1");
        assert!(
            !catalog.should_sync_revision("rev-1", now),
            "после успеха ревизия закрыта"
        );
    }

    // ── 4.2: сетевой виток на локальном HTTP (без выхода в сеть) ──────────────
    //
    // Крошечный сервер на 127.0.0.1 раздаёт байты fixture-архива по «подписанной
    // ссылке»; виток = скачать недостающее + установить тем же install_set_with.
    // Это ровно то, что делает plugins_round в демоне, без AppHandle.

    async fn serve_once(bytes: Vec<u8>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let _ = tokio::io::AsyncReadExt::read(&mut sock, &mut buf).await;
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                bytes.len()
            );
            let _ = tokio::io::AsyncWriteExt::write_all(&mut sock, head.as_bytes()).await;
            let _ = tokio::io::AsyncWriteExt::write_all(&mut sock, &bytes).await;
        });
        format!("http://{addr}/archive.zip")
    }

    #[tokio::test]
    async fn сетевой_виток_качает_по_ссылке_и_ставит_тем_же_контуром() {
        let (install, _resource, mut catalog) = state("http-round");
        // Один билд набора «с сайта»: подпись из fixture, ссылка — на локальный сервер.
        let mut set = catalog.read_set(&set_path("set.json")).unwrap();
        let archive_bytes =
            fs::read(fixtures().join("archives/overlayAndOffset@0.2.1.zip")).unwrap();
        let url = serve_once(archive_bytes).await;
        set.builds.retain(|b| b.id == "overlayAndOffset");
        for build in &mut set.builds {
            build.url = Some(url.clone());
            build.archive = None;
        }

        // Качаем только недостающее, как plugins_round.
        let mut archives = std::collections::HashMap::new();
        for build in &set.builds {
            assert!(!catalog.is_build_ready(build).unwrap(), "сборки ещё нет");
            let url = build.url.clone().unwrap();
            let resp = reqwest::get(&url).await.unwrap();
            assert!(resp.status().is_success());
            archives.insert(build.key(), resp.bytes().await.unwrap().to_vec());
        }
        let report = catalog
            .install_set_with(set, true, |build| {
                archives
                    .get(&build.key())
                    .cloned()
                    .ok_or_else(|| "не скачан".to_string())
            })
            .unwrap();
        assert_eq!(report.installed, 1);
        assert!(report.activated);
        assert!(install
            .path()
            .join("overlayAndOffset@0.2.1")
            .join("plugin.json")
            .is_file());

        // Неверная подпись отклоняется тем же контуром ещё ДО скачивания, current не
        // трогается. Набор с боевой доставкой приходит байтами, поэтому валидация
        // здесь — на входе install_set_with, а не в read_set с диска.
        let raw = fs::read_to_string(set_path("bad-signature-set.json")).unwrap();
        let bad: PluginSet = serde_json::from_str(&raw).unwrap();
        let err = catalog
            .install_set_with(bad, true, |_build| Ok(vec![1, 2, 3]))
            .map(|_| ())
            .unwrap_err();
        assert!(err.contains("неверная ed25519-подпись"), "{err}");
        assert_eq!(catalog.current.as_ref().unwrap().number, 12);
    }

    // ── 4.4/4.5: удержание задачей и правила уборки ───────────────────────────

    /// Копия установленной сборки под другим номером: для уборки важен ключ папки
    /// и наличие build/hash в plugin.json, подпись тут не участвует.
    fn clone_build_as(install: &Path, from: &str, to: &str) {
        let src = install.join(from);
        let dst = install.join(to);
        fs::create_dir_all(&dst).unwrap();
        for entry in fs::read_dir(&src).unwrap() {
            let entry = entry.unwrap();
            if entry.path().is_file() {
                fs::copy(entry.path(), dst.join(entry.file_name())).unwrap();
            }
        }
        let manifest_path = dst.join("plugin.json");
        let mut manifest: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&manifest_path).unwrap()).unwrap();
        manifest["build"] =
            serde_json::json!(to.rsplit('.').next().unwrap().parse::<u64>().unwrap());
        fs::write(
            &manifest_path,
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
    }

    /// current без fileInfo: самодельное поле состояния, уборка смотрит только на ключи.
    fn current_without_file_info(number: u64, builds: &[(&str, &str, u32)]) -> PluginSet {
        PluginSet {
            number,
            status: Some("current".into()),
            revision: None,
            builds: builds
                .iter()
                .map(|(id, line, build)| CatalogBuild {
                    id: id.to_string(),
                    build_id: None,
                    line: line.to_string(),
                    build: *build,
                    hash: "f".repeat(64),
                    api_version: 2,
                    min_app: "0.4.0".into(),
                    key_id: "x".into(),
                    signature: String::new(),
                    build_json: String::new(),
                    archive: None,
                    url: None,
                })
                .collect(),
        }
    }

    #[test]
    fn задача_держит_build_и_уборка_не_трогает_линию_целиком() {
        let (install, _resource, mut catalog) = state("hold-cleanup");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        // Свободный build той же линии и защищённые источники.
        clone_build_as(install.path(), "fileInfo@0.2.1", "fileInfo@0.2.2");
        legacy_folder(install.path(), "fileInfo@0.2.dev", "fileInfo", "0.2");
        legacy_folder(install.path(), "fileInfo@0.1", "fileInfo", "0.1");
        // Задача держит набор 12 (его ключ fileInfo@0.2.1), current уходит дальше без fileInfo.
        catalog.hold_set("t1", 12).unwrap();
        catalog.current = Some(current_without_file_info(
            20,
            &[("overlayAndOffset", "0.2", 1)],
        ));

        let removed = catalog.cleanup().unwrap();
        // Удержанный build цел, свободный 0.2.2 убран, линия не удалена целиком.
        assert!(
            install.path().join("fileInfo@0.2.1").is_dir(),
            "задача держит свой build при смене current"
        );
        assert!(
            !install.path().join("fileInfo@0.2.2").exists(),
            "свободный build внутри линии удалён: {removed:?}"
        );
        assert!(
            install.path().join("fileInfo@0.2.dev").is_dir(),
            "ручная сборка не удаляется никогда"
        );
        assert!(
            install.path().join("fileInfo@0.1").is_dir(),
            "остатки 0.3 не удаляются никогда"
        );

        // Задача закончилась: обычные правила — последний build линии остаётся.
        catalog.release_task("t1");
        let removed = catalog.cleanup().unwrap();
        assert!(
            install.path().join("fileInfo@0.2.1").is_dir(),
            "последний build сохранённой линии не удаляется: {removed:?}"
        );
        assert_eq!(catalog.held_keys().len(), 0);
    }

    #[test]
    fn удержание_счётчиком_и_повторное_снятие_безопасно() {
        let (install, _resource, mut catalog) = state("hold-count");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        catalog.hold_set("t1", 12).unwrap();
        catalog.hold_set("t1", 12).unwrap(); // повторный hold той же задачи — счётчик
        catalog.current = Some(current_without_file_info(
            21,
            &[("overlayAndOffset", "0.2", 1)],
        ));
        let removed = catalog.cleanup().unwrap();
        assert!(
            install.path().join("fileInfo@0.2.1").is_dir(),
            "счётчик держит build: {removed:?}"
        );
        catalog.release_task("t1");
        catalog.release_task("t1"); // идемпотентно
        assert!(catalog.held_keys().is_empty());
    }

    #[test]
    fn несуществующий_набор_для_удержания_отклоняется() {
        let (_install, _resource, mut catalog) = state("hold-unknown");
        catalog.install_local(&set_path("set.json"), true).unwrap();
        let err = catalog.hold_set("t9", 999).unwrap_err();
        assert!(err.contains("999"), "{err}");
    }

    /// Offline-переходы (задача 3.5): сети нет по построению (у состояния её нет),
    /// поэтому проверяем порядок источников и отказ без подмены линии.
    #[test]
    fn offline_от_starter_к_ошибке_без_подмены_линии() {
        let (install, resource, mut catalog) = state("offline");
        prepare_starter(&resource, "starter-set.json");

        // Машина ещё не связывалась с сайтом: работает starter.
        let r = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(r.source, "starter");
        assert_eq!(r.protocol_path, "starter/fileInfo@0.2.1");

        // Недоступной линии не подставляется другая и не предлагается посторонний build.
        let err = catalog
            .resolve("fileInfo", "0.9", None, false, install.path())
            .unwrap_err();
        assert!(err.contains("0.9"), "{err}");
        assert!(
            !err.contains("0.2.1"),
            "ошибка не должна предлагать сборку другой линии: {err}"
        );
    }

    // ── Живой локальный прогон dev-программы (YUVER_PLUGIN_CATALOG_LIVE / _TRUSTED_KEYS) ──
    //
    // Проверяются чистые части: переменные окружения в тестах не трогаются (тесты
    // идут параллельно в одном процессе).

    #[test]
    fn без_переменной_dev_программа_каталог_не_синхронизирует() {
        // Прежнее поведение: dev без явного включения — виток каталога выключен.
        assert!(!dev_catalog_live_from(None));
        assert!(!catalog_sync_enabled(true, dev_catalog_live_from(None)));
        // Включает только явное «1»; прочие значения — как отсутствие.
        for value in ["", "0", "true", "yes", "11"] {
            assert!(
                !dev_catalog_live_from(Some(value)),
                "{value:?} не должно включать каталог"
            );
        }
        assert!(dev_catalog_live_from(Some("1")));
        assert!(dev_catalog_live_from(Some(" 1 ")));
        assert!(catalog_sync_enabled(true, true));
        // Prod-программа синхронизирует всегда, флаг dev на неё не влияет.
        assert!(catalog_sync_enabled(false, false));
        assert!(catalog_sync_enabled(false, true));
    }

    #[test]
    fn без_переменной_ключей_dev_берёт_fixture() {
        assert_eq!(dev_trusted_keys_from(None), trusted_keys());
        assert_eq!(dev_trusted_keys_from(Some(Path::new(""))), trusted_keys());
        // Набор fixture по-прежнему проходит, ответ «чужого» сайта — нет.
        let keys = dev_trusted_keys_from(None);
        validate_set(
            &serde_json::from_str(&fs::read_to_string(set_path("set.json")).unwrap()).unwrap(),
            &keys,
        )
        .unwrap();
        let site: PluginSet =
            serde_json::from_str(&site_delivery("delivery-api-1-2.json")).unwrap();
        assert!(validate_set(&site, &keys).is_err());
    }

    #[test]
    fn переменная_ключей_заменяет_fixture_целиком() {
        let dir = TempDirGuard::new("trusted-override");
        let path = dir.path().join("keys.json");
        fs::copy(site_fixtures().join("trusted-keys.json"), &path).unwrap();
        let keys = dev_trusted_keys_from(Some(&path));
        assert!(!keys.is_empty());
        assert_ne!(keys, trusted_keys());

        // Ответ сайта, подписанный ключом из файла, принимается; fixture-набор — нет:
        // ключи заменяются, а не добавляются.
        let site: PluginSet =
            serde_json::from_str(&site_delivery("delivery-api-1-2.json")).unwrap();
        validate_set(&site, &keys).unwrap();
        let fixture: PluginSet =
            serde_json::from_str(&fs::read_to_string(set_path("set.json")).unwrap()).unwrap();
        assert!(validate_set(&fixture, &keys).is_err());
    }

    #[test]
    fn битый_файл_ключей_не_откатывается_к_fixture() {
        let dir = TempDirGuard::new("trusted-broken");
        let cases = [
            ("missing.json", None),
            ("not-json.json", Some("не JSON")),
            ("empty.json", Some("[]")),
            ("short-key.json", Some(r#"[{"id":"k","publicKey":"AAAA"}]"#)),
            (
                "no-id.json",
                Some(r#"[{"id":"","publicKey":"zrGZY9vIxG5SdGQo67/QgXtK0AoZovmtnBvfdOXsfVs="}]"#),
            ),
            (
                "wrong-id.json",
                Some(
                    r#"[{"id":"36f42416f4f56c433ee5d30d00117b3633694a314a9bdf4808bc414ec4cde67f","publicKey":"zrGZY9vIxG5SdGQo67/QgXtK0AoZovmtnBvfdOXsfVs="}]"#,
                ),
            ),
        ];
        for (name, body) in cases {
            let path = dir.path().join(name);
            if let Some(body) = body {
                fs::write(&path, body).unwrap();
            }
            assert!(
                dev_trusted_keys_from(Some(&path)).is_empty(),
                "{name}: ожидался пустой список (fail-closed)"
            );
        }
    }

    /// Живой локальный прогон без окна: сохранённый ответ `GET /api/storage/v1/plugins`
    /// локального сайта ставится тем же контуром, что и `plugins_round`: ключи — из
    /// `YUVER_PLUGIN_TRUSTED_KEYS`, архивы — по часовым ссылкам ответа. Ничего не знает
    /// о конкретных id. Запуск:
    /// `YUVER_LIVE_PLUGINS_JSON=<ответ.json> YUVER_PLUGIN_TRUSTED_KEYS=<ключи.json>
    ///  cargo test --lib живой_ответ -- --ignored`
    #[tokio::test]
    #[ignore = "нужен живой локальный сайт и YUVER_LIVE_PLUGINS_JSON"]
    async fn живой_ответ_локального_сайта_ставится_программой() {
        let delivery =
            std::env::var_os("YUVER_LIVE_PLUGINS_JSON").expect("YUVER_LIVE_PLUGINS_JSON");
        let keys_path = std::env::var_os(DEV_TRUSTED_KEYS_ENV).expect("YUVER_PLUGIN_TRUSTED_KEYS");
        let keys = dev_trusted_keys_from(Some(Path::new(&keys_path)));
        assert!(!keys.is_empty(), "ключи локального сайта не прочитаны");

        let set: PluginSet = serde_json::from_str(&fs::read_to_string(delivery).unwrap()).unwrap();
        assert!(!set.builds.is_empty(), "в ответе нет сборок");
        set.check_requested_api(super::super::plugin_commands::SUPPORTED_API_VERSIONS)
            .unwrap();
        validate_set(&set, &keys).unwrap();
        assert!(
            validate_set(&set, &trusted_keys()).is_err(),
            "fixture-ключ не должен принимать подпись локального сайта"
        );

        let install = TempDirGuard::new("live-install");
        let resource = TempDirGuard::new("live-resource");
        let mut catalog =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(keys);
        let mut archives = HashMap::new();
        for build in &set.builds {
            assert!(!catalog.is_build_ready(build).unwrap());
            let url = build.url.clone().expect("archiveUrl");
            let resp = reqwest::get(&url).await.unwrap();
            assert!(
                resp.status().is_success(),
                "{}: HTTP {}",
                build.key(),
                resp.status()
            );
            archives.insert(build.key(), resp.bytes().await.unwrap().to_vec());
        }
        let number = set.number;
        let expected: Vec<(String, String, String)> = set
            .builds
            .iter()
            .map(|b| (b.id.clone(), b.line.clone(), b.key()))
            .collect();
        let report = catalog
            .install_set_with(set, true, |build| {
                archives
                    .get(&build.key())
                    .cloned()
                    .ok_or_else(|| "не скачан".to_string())
            })
            .unwrap();
        assert!(report.activated);
        assert_eq!(
            (report.set_number, report.installed, report.reused),
            (number, expected.len(), 0)
        );
        for (id, line, key) in &expected {
            assert!(
                install.path().join(key).join("plugin.json").is_file(),
                "{key}: папка сборки"
            );
            let r = catalog
                .resolve(id, line, None, false, install.path())
                .unwrap();
            assert_eq!(
                (r.key.as_str(), r.source.as_str(), r.set_number),
                (key.as_str(), "current", Some(number))
            );
            println!("установлено и разрешено: {key} (набор {number})");
        }
        assert!(installing_leftovers(install.path()).is_empty());
    }

    // ── Единый формат CI → сайт → программа ──────────────────────────────────
    //
    // Векторы хеша — те же, что у CI (plugins-dev/_packScripts/plugin-hash.test.mjs)
    // и сайта (innovation-hub scripts/plugin-catalog-check.mts).

    #[test]
    fn content_hash_cross_vector() {
        let entries = vec![(
            "a.txt".to_string(),
            "06f961b802bc46ee168555f066d28f4f0e9afdf3f88174c1ee6f9de004fc30a0".to_string(),
        )];
        assert_eq!(
            hash_canonical_entries(entries).unwrap(),
            "057136aaafd0302389f10cf32f158f638cf90d3da64051086794966e81bea7c0"
        );

        let dir = TempDirGuard::new("cross-vector");
        let plugin = serde_json::json!({
            "version": "0.2", "id": "vector", "build": 3, "hash": "f".repeat(64),
            "apiVersion": 2, "files": { "b": true, "a": 1 }, "name": "Вектор"
        });
        let pretty = serde_json::to_string_pretty(&plugin).unwrap();
        assert_eq!(
            canonical_manifest_text(pretty.as_bytes()).unwrap(),
            r#"{"apiVersion":2,"files":{"a":1,"b":true},"id":"vector","name":"Вектор","version":"0.2"}"#
        );
        fs::create_dir_all(dir.path().join("dir")).unwrap();
        fs::write(dir.path().join("plugin.json"), pretty).unwrap();
        fs::write(dir.path().join("run.js"), "export default 1;\n").unwrap();
        fs::write(
            dir.path().join("dir").join("\u{00c4}.bin"),
            [0u8, 1, 2, 255],
        )
        .unwrap();
        fs::write(dir.path().join("b.txt"), "A\n").unwrap();
        fs::write(dir.path().join("build.json"), r#"{"detached":true}"#).unwrap();
        assert_eq!(
            content_hash(dir.path()).unwrap(),
            "9da27cfd801deaefdf0194d937dff009a16c738fef9193bfddd1b3a952ec8323"
        );
    }

    #[test]
    fn канонический_json_совпадает_с_js() {
        let value: serde_json::Value =
            serde_json::from_str(r#"{"b":[1,2.0,-3,0.5,"\u0001\"/\\é"],"a":null,"Z":true,"é":{}}"#)
                .unwrap();
        // JSON.stringify: 2.0 → 2, управляющие символы → \u0001, «/» и не-ASCII как есть.
        assert_eq!(
            canonical_json(&value).unwrap(),
            r#"{"Z":true,"a":null,"b":[1,2,-3,0.5,"\u0001\"/\\é"],"é":{}}"#
        );
        let exponent: serde_json::Value = serde_json::from_str(r#"{"x":1.5e300}"#).unwrap();
        assert!(
            canonical_json(&exponent).is_err(),
            "запись с экспонентой не угадывается — отказ, а не другой хеш"
        );
    }

    #[test]
    fn строгий_разбор_подписанного_build_json() {
        let ok = r#"{"apiVersion":2,"build":3,"hash":"0000000000000000000000000000000000000000000000000000000000000000","id":"a","line":"0.2","minApp":"0.4.0","version":"0.2.3"}"#;
        let parsed = parse_signed_build_json(ok).unwrap();
        assert_eq!(
            (parsed.line.as_str(), parsed.build, parsed.version.as_str()),
            ("0.2", 3, "0.2.3")
        );
        for (bad, why) in [
            (
                ok.replace(r#""version":"0.2.3""#, r#""version":"0.2.4""#),
                "version",
            ),
            (
                ok.replace(r#""apiVersion":2,"#, r#""apiVersion":2,"keyId":"x","#),
                "ровно поля",
            ),
            (ok.replace(r#""line":"0.2""#, r#""line":"v0.2""#), "линия"),
            (
                ok.replace(r#""minApp":"0.4.0""#, r#""minApp":"0.4""#),
                "minApp",
            ),
            (ok.replace(',', ", "), "канонич"),
        ] {
            let err = parse_signed_build_json(&bad).unwrap_err();
            assert!(err.contains(why), "{why}: {err}");
        }
    }

    fn site_fixtures() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("fixtures")
            .join("plugin-catalog-site")
    }

    /// Ответ сайта ровно в тех байтах, что отдал бы GET /api/storage/v1/plugins —
    /// разбирается тем же serde, что `StorageApi::plugins_set`.
    fn site_delivery(name: &str) -> String {
        fs::read_to_string(site_fixtures().join(name)).unwrap()
    }

    fn site_state(tag: &str) -> (TempDirGuard, TempDirGuard, PluginCatalogState) {
        let install = TempDirGuard::new(&format!("{tag}-install"));
        let resource = TempDirGuard::new(&format!("{tag}-resource"));
        let keys: Vec<TrustedPublicKey> = serde_json::from_str(
            &fs::read_to_string(site_fixtures().join("trusted-keys.json")).unwrap(),
        )
        .unwrap();
        let catalog =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(keys);
        (install, resource, catalog)
    }

    fn site_archive(build: &CatalogBuild) -> Result<Vec<u8>, String> {
        assert!(
            build
                .url
                .as_deref()
                .is_some_and(|u| u.contains("admin/plugins/")),
            "archiveUrl из DTO сайта"
        );
        fs::read(
            site_fixtures()
                .join("archives")
                .join(format!("{}.zip", build.key())),
        )
        .map_err(|e| e.to_string())
    }

    /// Сквозной путь: подпись и архив — кодом CI, приём и выдача — кодом сайта
    /// (innovation-hub scripts/plugin-catalog-e2e.mts), здесь — разбор, подпись,
    /// поля, хеш и установка кодом программы.
    #[test]
    fn сквозной_ответ_сайта_ставится_программой() {
        let set: PluginSet = serde_json::from_str(&site_delivery("delivery-api-1-2.json")).unwrap();
        assert_eq!(set.number, 7, "set → number");
        assert!(
            set.revision.as_deref().is_some_and(|r| r.len() == 40),
            "pluginsRevision → revision"
        );
        set.check_requested_api(&[1, 2]).unwrap();
        let alpha = set.builds.iter().find(|b| b.id == "e2eAlpha").unwrap();
        assert_eq!(
            alpha.build_id.as_deref(),
            Some("00000000-0000-4000-8000-00000000a002"),
            "id плагина и UUID записи разведены"
        );
        assert_eq!(
            (alpha.line.as_str(), alpha.build, alpha.api_version),
            ("0.3", 2, 2)
        );

        let signed_bytes: Vec<String> = set.builds.iter().map(|b| b.build_json.clone()).collect();
        let (install, _resource, mut catalog) = site_state("site-e2e");
        validate_set(&set, &catalog.trusted_keys).unwrap();
        let report = catalog.install_set_with(set, true, site_archive).unwrap();
        assert_eq!(
            (report.installed, report.reused, report.activated),
            (2, 0, true)
        );
        for key in ["e2eAlpha@0.3.2", "e2eBeta@1.0.1"] {
            let manifest: serde_json::Value = serde_json::from_str(
                &fs::read_to_string(install.path().join(key).join("plugin.json")).unwrap(),
            )
            .unwrap();
            assert!(
                key.ends_with(&format!(
                    "@{}.{}",
                    manifest["version"].as_str().unwrap(),
                    manifest["build"]
                )),
                "plugin.json: version — линия, build — номер"
            );
        }
        assert!(install
            .path()
            .join("e2eAlpha@0.3.2")
            .join("assets")
            .join("Ä-нота.txt")
            .is_file());
        let r = catalog
            .resolve("e2eAlpha", "0.3", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.key.as_str(), r.source.as_str(), r.set_number),
            ("e2eAlpha@0.3.2", "current", Some(7))
        );

        // Сохранённый набор перечитывается и проверяется заново с теми же байтами.
        catalog.current = None;
        catalog.restore_current().unwrap();
        let restored: Vec<String> = catalog
            .current
            .as_ref()
            .unwrap()
            .builds
            .iter()
            .map(|b| b.build_json.clone())
            .collect();
        assert_eq!(
            restored, signed_bytes,
            "подписанные байты пережили сохранение без пересборки"
        );
    }

    /// Изменить одну сборку в настоящем ответе сайта и разобрать его заново.
    fn tampered(
        id: &str,
        edit: impl Fn(&mut serde_json::Map<String, serde_json::Value>),
    ) -> PluginSet {
        let mut value: serde_json::Value =
            serde_json::from_str(&site_delivery("delivery-api-1-2.json")).unwrap();
        for build in value["builds"].as_array_mut().unwrap() {
            if build["id"] == id {
                edit(build.as_object_mut().unwrap());
            }
        }
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn сквозные_негативы_ответа_сайта() {
        let (install, _resource, mut catalog) = site_state("site-e2e-neg");
        let keys = catalog.trusted_keys.clone();

        // 1. Изменён один байт buildJson (номер сборки 2 → 3) — подпись не сходится.
        let set = tampered("e2eAlpha", |b| {
            let raw = b["buildJson"]
                .as_str()
                .unwrap()
                .replace(r#""build":2"#, r#""build":3"#);
            b.insert("buildJson".into(), raw.into());
        });
        let err = validate_set(&set, &keys).unwrap_err();
        assert!(err.contains("неверная ed25519-подпись"), "{err}");

        // 2. Подменён id плагина в DTO: подпись верна, но поле не совпадает с подписанным.
        let set = tampered("e2eAlpha", |b| {
            b.insert("id".into(), "e2eBeta".into());
        });
        let err = validate_set(&set, &keys).unwrap_err();
        assert!(
            err.contains("\"id\"") && err.contains("не совпадают"),
            "{err}"
        );

        // 3. Неизвестный keyId.
        let set = tampered("e2eAlpha", |b| {
            b.insert("keyId".into(), "f".repeat(64).into());
        });
        let err = validate_set(&set, &keys).unwrap_err();
        assert!(err.contains("неизвестный ключ подписи"), "{err}");

        // 4а. Неверный hash в DTO — не совпадает с подписанным.
        let set = tampered("e2eAlpha", |b| {
            b.insert("hash".into(), "0".repeat(64).into());
        });
        let err = validate_set(&set, &keys).unwrap_err();
        assert!(err.contains("\"hash\""), "{err}");
        // 4б. Подписанный hash верен, но архив чужой — содержимое не совпадает, current не меняется.
        let set: PluginSet = serde_json::from_str(&site_delivery("delivery-api-1-2.json")).unwrap();
        let err = catalog
            .install_set_with(set, true, |build| {
                let other = if build.id == "e2eAlpha" {
                    "e2eBeta@1.0.1"
                } else {
                    "e2eAlpha@0.3.2"
                };
                fs::read(
                    site_fixtures()
                        .join("archives")
                        .join(format!("{other}.zip")),
                )
                .map_err(|e| e.to_string())
            })
            .unwrap_err();
        assert!(err.contains("не совпадает"), "{err}");
        assert!(catalog.current.is_none());
        assert!(installing_leftovers(install.path()).is_empty());

        // 5. Сборка apiVersion=2 при запросе api=1: настоящий ответ сайта её не содержит,
        //    а подмешанная — отклоняется проверкой запроса и фильтром совместимости.
        let api1: PluginSet = serde_json::from_str(&site_delivery("delivery-api-1.json")).unwrap();
        assert_eq!(
            api1.builds
                .iter()
                .map(|b| b.id.as_str())
                .collect::<Vec<_>>(),
            ["e2eBeta"]
        );
        api1.check_requested_api(&[1]).unwrap();
        let both: PluginSet =
            serde_json::from_str(&site_delivery("delivery-api-1-2.json")).unwrap();
        let err = both.check_requested_api(&[1]).unwrap_err();
        assert!(err.contains("apiVersion=2"), "{err}");
        let alpha = both.builds.iter().find(|b| b.id == "e2eAlpha").unwrap();
        assert!(compatibility_error(alpha, &[1], "0.4.0", false)
            .unwrap_err()
            .contains("apiVersion=2"));

        // DTO без buildJson — второго (legacy) формата подписи нет.
        let mut value: serde_json::Value =
            serde_json::from_str(&site_delivery("delivery-api-1.json")).unwrap();
        value["builds"][0]
            .as_object_mut()
            .unwrap()
            .remove("buildJson");
        assert!(serde_json::from_value::<PluginSet>(value).is_err());
    }

    // ── 5.1/5.3/выпуск 0.4: системные, starter, список плагинов, состояние ─────
    //
    // Наборы с РАЗНЫМИ сборками подписываются здесь же одноразовым ключом (ring):
    // fixture-наборы 10/11/12 содержат одинаковые сборки, а откат и перекрытие
    // starter нужно проверить на разном содержимом.

    struct TestSigner {
        pair: ring::signature::Ed25519KeyPair,
        key: TrustedPublicKey,
        staging: TempDirGuard,
    }

    impl TestSigner {
        fn new() -> Self {
            use ring::signature::KeyPair;
            let rng = ring::rand::SystemRandom::new();
            let pkcs8 = ring::signature::Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
            let pair = ring::signature::Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
            let public_key = BASE64.encode(pair.public_key().as_ref());
            let key = TrustedPublicKey {
                id: key_id_of(&public_key).unwrap(),
                public_key,
            };
            Self {
                pair,
                key,
                staging: TempDirGuard::new("signer"),
            }
        }

        /// Подписанная сборка v2 и её архив (как у CI: plugin.json с build/hash в корне).
        fn build(&self, id: &str, line: &str, build: u32, body: &str) -> (CatalogBuild, Vec<u8>) {
            let dir = self.staging.path().join(format!(
                "{id}@{line}.{build}-{}",
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&dir).unwrap();
            let mut manifest = serde_json::json!({
                "id": id, "name": id, "version": line, "apiVersion": 2,
                "hosts": ["machine", "site"], "minApp": "0.4.0", "colorType": "helpers"
            });
            fs::write(
                dir.join("plugin.json"),
                serde_json::to_string_pretty(&manifest).unwrap(),
            )
            .unwrap();
            fs::write(dir.join("run.js"), format!("export default {body:?};\n")).unwrap();
            fs::write(dir.join("node.json"), "{}\n").unwrap();
            let hash = content_hash(&dir).unwrap();
            manifest["build"] = serde_json::json!(build);
            manifest["hash"] = serde_json::json!(hash);
            fs::write(
                dir.join("plugin.json"),
                serde_json::to_string_pretty(&manifest).unwrap(),
            )
            .unwrap();
            assert_eq!(
                content_hash(&dir).unwrap(),
                hash,
                "build/hash не входят в хеш"
            );

            let signed = serde_json::json!({
                "apiVersion": 2, "build": build, "hash": hash, "id": id, "line": line,
                "minApp": "0.4.0", "version": format!("{line}.{build}")
            });
            let build_json = canonical_json(&signed).unwrap();
            let signature = BASE64.encode(self.pair.sign(build_json.as_bytes()).as_ref());

            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            for name in ["plugin.json", "run.js", "node.json"] {
                zip.start_file(name, options).unwrap();
                std::io::Write::write_all(&mut zip, &fs::read(dir.join(name)).unwrap()).unwrap();
            }
            let archive = zip.finish().unwrap().into_inner();
            let catalog_build = CatalogBuild {
                id: id.into(),
                build_id: None,
                line: line.into(),
                build,
                hash,
                api_version: 2,
                min_app: "0.4.0".into(),
                key_id: self.key.id.clone(),
                signature,
                build_json,
                archive: None,
                url: None,
            };
            (catalog_build, archive)
        }

        /// Подписанная v1-сборка старой линии и её архив — как у `release-legacy-plugins.mjs`:
        /// обычная v1 (`main` + `ui.json` со своим типом ноды), в plugin.json дописаны
        /// `minApp`, `build`, `hash`; build.json — apiVersion 1.
        fn build_v1(
            &self,
            id: &str,
            line: &str,
            build: u32,
            ui_type: &str,
        ) -> (CatalogBuild, Vec<u8>) {
            let dir = self.staging.path().join(format!(
                "{id}@{line}.{build}-{}",
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&dir).unwrap();
            let main = format!("{id}.js");
            let mut manifest = serde_json::json!({
                "id": id, "name": id, "description": "", "version": line, "apiVersion": 1,
                "type": ["nodeui", "processing"], "main": main, "ui": "ui.json", "external": [], "minApp": "0.4.0"
            });
            let ui = serde_json::json!({
                "id": "", "type": ui_type, "position": {"x": 0, "y": 0}, "width": 280, "height": 120,
                "data": {
                    "label": "Copy Item", "colorType": "helpers", "output": {"sourceProperty": "inputFile"},
                    "properties": [{"id": "inputFile", "controlType": "link", "isInput": true, "controlProps": {"label": "Input File"}}]
                }
            });
            fs::write(
                dir.join("plugin.json"),
                serde_json::to_string_pretty(&manifest).unwrap(),
            )
            .unwrap();
            fs::write(
                dir.join(&main),
                "export async function copyFileFunc() { return []; }\n",
            )
            .unwrap();
            fs::write(
                dir.join("ui.json"),
                serde_json::to_string_pretty(&ui).unwrap(),
            )
            .unwrap();
            let hash = content_hash(&dir).unwrap();
            manifest["build"] = serde_json::json!(build);
            manifest["hash"] = serde_json::json!(hash);
            fs::write(
                dir.join("plugin.json"),
                serde_json::to_string_pretty(&manifest).unwrap(),
            )
            .unwrap();

            let signed = serde_json::json!({
                "apiVersion": 1, "build": build, "hash": hash, "id": id, "line": line,
                "minApp": "0.4.0", "version": format!("{line}.{build}")
            });
            let build_json = canonical_json(&signed).unwrap();
            let signature = BASE64.encode(self.pair.sign(build_json.as_bytes()).as_ref());
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            for name in ["plugin.json", main.as_str(), "ui.json"] {
                zip.start_file(name, options).unwrap();
                std::io::Write::write_all(&mut zip, &fs::read(dir.join(name)).unwrap()).unwrap();
            }
            let archive = zip.finish().unwrap().into_inner();
            let catalog_build = CatalogBuild {
                id: id.into(),
                build_id: None,
                line: line.into(),
                build,
                hash,
                api_version: 1,
                min_app: "0.4.0".into(),
                key_id: self.key.id.clone(),
                signature,
                build_json,
                archive: None,
                url: None,
            };
            (catalog_build, archive)
        }
    }

    fn signed_set(number: u64, builds: &[&(CatalogBuild, Vec<u8>)]) -> PluginSet {
        PluginSet {
            number,
            status: None,
            revision: Some(format!("rev-{number}")),
            builds: builds.iter().map(|(b, _)| b.clone()).collect(),
        }
    }

    fn archive_source<'a>(
        all: &'a [&'a (CatalogBuild, Vec<u8>)],
    ) -> impl FnMut(&CatalogBuild) -> Result<Vec<u8>, String> + 'a {
        move |build| {
            all.iter()
                .find(|(b, _)| b.key() == build.key())
                .map(|(_, bytes)| bytes.clone())
                .ok_or_else(|| format!("{}: нет архива", build.key()))
        }
    }

    /// Стартовый набор «как из установщика»: set.json + распакованные архивы.
    fn put_starter(resource: &Path, set: &PluginSet, archives: &[&(CatalogBuild, Vec<u8>)]) {
        let starter = resource.join("starter");
        fs::create_dir_all(&starter).unwrap();
        fs::write(
            starter.join("set.json"),
            serde_json::to_vec_pretty(set).unwrap(),
        )
        .unwrap();
        for (build, bytes) in archives {
            unpack_archive_atomic(
                bytes,
                &starter.join(build.key()),
                super::super::plugin_commands::SUPPORTED_API_VERSIONS,
                Some(build),
            )
            .unwrap();
        }
    }

    /// Системный плагин бандла: v1, как собирает `build-system-plugins.mjs`.
    fn put_system(resource: &Path, id: &str, version: &str, body: &str) {
        let dir = resource.join("system").join(format!("{id}@{version}"));
        fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id, "name": id, "version": version, "apiVersion": 1, "type": ["system"], "main": format!("{id}.js")
        });
        fs::write(
            dir.join("plugin.json"),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        fs::write(dir.join(format!("{id}.js")), body).unwrap();
    }

    fn signed_state(
        tag: &str,
        signer: &TestSigner,
    ) -> (TempDirGuard, TempDirGuard, PluginCatalogState) {
        let install = TempDirGuard::new(&format!("{tag}-install"));
        let resource = TempDirGuard::new(&format!("{tag}-resource"));
        let catalog =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(vec![signer.key.clone()]);
        (install, resource, catalog)
    }

    fn manager(install: &Path, is_dev: bool) -> super::super::plugin_commands::PluginManagerState {
        super::super::plugin_commands::PluginManagerState {
            plugins: HashMap::new(),
            plugins_path: install.to_path_buf(),
            is_dev,
            api_versions: super::super::plugin_commands::SUPPORTED_API_VERSIONS,
        }
    }

    #[test]
    fn системный_плагин_из_бандла_выше_набора_и_папки_0_3_но_ниже_ручной() {
        let (install, resource, mut catalog) = state("system-prio");
        put_system(
            resource.path(),
            "updater",
            "1.0.0",
            "export const v = 'bundle';\n",
        );
        // Ручная установка 0.3: та же версия 1.0.0 в app_data — остаётся на диске,
        // но линию выбирает бандл (системные обновляются вместе с программой).
        legacy_folder(install.path(), "updater@1.0.0", "updater", "1.0.0");

        let r = catalog
            .resolve("updater", "1.0.0", None, false, install.path())
            .unwrap();
        assert_eq!(r.source, "system");
        assert_eq!(
            r.protocol_path, "system/updater@1.0.0",
            "загрузчик идёт в ресурсы бандла"
        );
        assert!(
            install.path().join("updater@1.0.0").is_dir(),
            "папку 0.3 никто не трогает (откат на 0.3)"
        );

        // Проверка до выпуска: ручная .dev перекрывает системный.
        legacy_folder(install.path(), "updater@1.0.0.dev", "updater", "1.0.0");
        let r = catalog
            .resolve("updater", "1.0.0", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("manual", "updater@1.0.0.dev")
        );
        fs::remove_dir_all(install.path().join("updater@1.0.0.dev")).unwrap();

        // dev-сборка из distr-plugins в dev-режиме — тоже выше бандла.
        let dev_root = TempDirGuard::new("system-dev-root");
        legacy_folder(dev_root.path(), "updater@1.0.0", "updater", "1.0.0");
        let r = catalog
            .resolve("updater", "1.0.0", None, true, dev_root.path())
            .unwrap();
        assert_eq!(r.source, "dev");

        // Без бандла (сборка программы без ресурсов) — прежнее поведение: папка 0.3.
        fs::remove_dir_all(resource.path().join("system")).unwrap();
        let r = catalog
            .resolve("updater", "1.0.0", None, false, install.path())
            .unwrap();
        assert_eq!(r.source, "0.3");
    }

    #[test]
    fn набор_с_id_системного_плагина_его_не_перекрывает() {
        let signer = TestSigner::new();
        let (_install, resource, mut catalog) = signed_state("system-vs-set", &signer);
        put_system(
            resource.path(),
            "remoteWorker",
            "1.0.0",
            "export const v = 'bundle';\n",
        );
        let fake = signer.build("remoteWorker", "1.0.0", 7, "из каталога");
        catalog
            .install_set_with(signed_set(30, &[&fake]), true, archive_source(&[&fake]))
            .unwrap();
        let r = catalog
            .resolve(
                "remoteWorker",
                "1.0.0",
                None,
                false,
                Path::new("/nonexistent"),
            )
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.protocol_path.as_str()),
            ("system", "system/remoteWorker@1.0.0")
        );
        // Набор задачи тоже не дотягивается до системного.
        let r = catalog
            .resolve(
                "remoteWorker",
                "1.0.0",
                Some(30),
                false,
                Path::new("/nonexistent"),
            )
            .unwrap();
        assert_eq!(r.source, "system");
    }

    /// 5.3 целиком на разных сборках: starter без сети → current с сайта (часть
    /// сборок совпадает со starter и не копируется) → откат на набор с меньшим
    /// номером → снова свой current. Starter не перекрывает назначенный набор ни
    /// разу, а уборка его не трогает.
    #[test]
    fn starter_current_и_откат_на_разных_сборках() {
        let signer = TestSigner::new();
        let (install, resource, mut catalog) = signed_state("starter-flow", &signer);
        let file_info_1 = signer.build("fileInfo", "0.2", 1, "fileInfo 1");
        let overlay_1 = signer.build("overlayAndOffset", "0.2", 1, "overlay 1");
        let file_info_2 = signer.build("fileInfo", "0.2", 2, "fileInfo 2");
        let file_info_3 = signer.build("fileInfo", "0.2", 3, "fileInfo 3");
        let all = [&file_info_1, &overlay_1, &file_info_2, &file_info_3];

        // Установщик принёс набор 20: fileInfo 0.2.2 + overlay 0.2.1.
        put_starter(
            resource.path(),
            &signed_set(20, &[&file_info_2, &overlay_1]),
            &[&file_info_2, &overlay_1],
        );

        // 1. Чистая машина без сети: обе ноды — из starter.
        for (id, key) in [
            ("fileInfo", "fileInfo@0.2.2"),
            ("overlayAndOffset", "overlayAndOffset@0.2.1"),
        ] {
            let r = catalog
                .resolve(id, "0.2", None, false, install.path())
                .unwrap();
            assert_eq!(
                (r.source.as_str(), r.key.as_str(), r.set_number),
                ("starter", key, Some(20))
            );
            assert_eq!(r.protocol_path, format!("starter/{key}"));
        }

        // 2. Сайт назначил набор 25: fileInfo 0.2.3 (новая) + overlay 0.2.1 (как в starter).
        let report = catalog
            .install_set_with(
                signed_set(25, &[&file_info_3, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        assert_eq!(
            (report.installed, report.reused),
            (1, 1),
            "совпавший со starter хеш не качается и не копируется"
        );
        assert!(!install.path().join("overlayAndOffset@0.2.1").exists());
        let r = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str(), r.set_number),
            ("current", "fileInfo@0.2.3", Some(25))
        );
        let r = catalog
            .resolve("overlayAndOffset", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.protocol_path.as_str()),
            ("current", "starter/overlayAndOffset@0.2.1")
        );

        // 3. Откат админом на набор 18 (< starter 20) с fileInfo 0.2.1 — current важнее starter.
        let report = catalog
            .install_set_with(
                signed_set(18, &[&file_info_1, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        assert_eq!(
            (report.installed, report.reused, report.activated),
            (1, 1, true)
        );
        catalog.cleanup().unwrap();
        let r = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str(), r.set_number),
            ("current", "fileInfo@0.2.1", Some(18))
        );
        assert!(
            resource
                .path()
                .join("starter")
                .join("fileInfo@0.2.2")
                .is_dir(),
            "уборка не трогает starter"
        );

        // 4. После перезапуска (новое состояние, тот же диск) — тот же откат, без сети.
        let mut restarted =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(vec![signer.key.clone()]);
        restarted.restore_current().unwrap();
        let r = restarted
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("current", "fileInfo@0.2.1")
        );
        assert!(
            restarted
                .set_is_applied(&signed_set(18, &[&file_info_1, &overlay_1]))
                .unwrap(),
            "тот же набор — качать нечего"
        );
        assert!(!restarted
            .set_is_applied(&signed_set(25, &[&file_info_3, &overlay_1]))
            .unwrap());
    }

    /// Новая версия программы принесла другой starter: сборки current, жившие в
    /// старом starter, пропали. Набор не считается применённым (виток докачает), а
    /// до докачки линия не падает — её даёт новый starter.
    #[test]
    fn current_из_прежнего_starter_докачивается_после_обновления_программы() {
        let signer = TestSigner::new();
        let (install, resource, mut catalog) = signed_state("starter-upgrade", &signer);
        let old = signer.build("fileInfo", "0.2", 4, "старый starter");
        let new = signer.build("fileInfo", "0.2", 5, "новый starter");
        put_starter(resource.path(), &signed_set(40, &[&old]), &[&old]);
        catalog
            .install_set_with(signed_set(40, &[&old]), true, archive_source(&[&old]))
            .unwrap();
        assert!(
            !install.path().join("fileInfo@0.2.4").exists(),
            "сборка жила только в ресурсах"
        );

        // «Обновили программу»: ресурсы заменены.
        fs::remove_dir_all(resource.path().join("starter")).unwrap();
        put_starter(resource.path(), &signed_set(41, &[&new]), &[&new]);
        let mut after =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(vec![signer.key.clone()]);
        after.restore_current().unwrap();
        assert!(
            !after.set_is_applied(&signed_set(40, &[&old])).unwrap(),
            "сборки current нет на диске — качать"
        );
        let r = after
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("starter", "fileInfo@0.2.5"),
            "до докачки работает новый starter"
        );
        let report = after
            .install_set_with(signed_set(40, &[&old]), true, archive_source(&[&old]))
            .unwrap();
        assert_eq!(report.installed, 1);
        let r = after
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("current", "fileInfo@0.2.4")
        );
    }

    #[test]
    fn подпись_проверяется_до_скачивания() {
        let signer = TestSigner::new();
        let other = TestSigner::new();
        let (_install, _resource, catalog) = signed_state("precheck", &signer);
        let good = signer.build("fileInfo", "0.2", 1, "ok");
        let foreign = other.build("overlayAndOffset", "0.2", 1, "чужой ключ");
        catalog.precheck_set(&signed_set(1, &[&good])).unwrap();
        let err = catalog
            .precheck_set(&signed_set(2, &[&good, &foreign]))
            .unwrap_err();
        assert!(err.contains("неизвестный ключ подписи"), "{err}");
    }

    #[test]
    fn сломанный_starter_не_роняет_остальные_линии() {
        let signer = TestSigner::new();
        let other = TestSigner::new();
        let (install, resource, mut catalog) = signed_state("starter-broken", &signer);
        // starter подписан чужим ключом — не используется, но 0.3 и системные работают.
        let foreign = other.build("fileInfo", "0.2", 1, "чужой");
        put_starter(resource.path(), &signed_set(9, &[&foreign]), &[&foreign]);
        legacy_folder(install.path(), "copyFile@0.1", "copyFile", "0.1");
        let r = catalog
            .resolve("copyFile", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(r.source, "0.3");
        let err = catalog
            .resolve("fileInfo", "0.2", None, false, install.path())
            .unwrap_err();
        assert!(err.contains("starter"), "причина называет starter: {err}");
        let status = catalog.status(false, install.path(), true, false);
        assert_eq!(status.starter_set, None);
        assert!(status.starter_error.is_some());
    }

    /// Список плагинов (окна, NODE_WIN) строится тем же resolver'ом: на чистой
    /// машине в нём системные и стартовые плагины из ресурсов, ручная сборка
    /// перекрывает линию, после смены набора запись указывает на новую сборку.
    #[test]
    fn список_плагинов_совпадает_с_resolver() {
        use super::super::plugin_commands::reload_plugins;
        let signer = TestSigner::new();
        let (install, resource, mut catalog) = signed_state("plugin-list", &signer);
        let file_info_1 = signer.build("fileInfo", "0.2", 1, "1");
        let file_info_2 = signer.build("fileInfo", "0.2", 2, "2");
        put_starter(
            resource.path(),
            &signed_set(5, &[&file_info_1]),
            &[&file_info_1],
        );
        put_system(resource.path(), "updater", "1.0.0", "export const v = 1;\n");
        put_system(
            resource.path(),
            "remoteWorker",
            "1.0.0",
            "export const v = 1;\n",
        );
        legacy_folder(install.path(), "copyFile@0.1", "copyFile", "0.1");

        let mut plugins = manager(install.path(), false);
        reload_plugins(&mut plugins, &mut catalog).unwrap();
        let path_of = |p: &super::super::plugin_commands::PluginManagerState, key: &str| {
            p.plugins
                .get(key)
                .map(|l| PathBuf::from(&l.path))
                .unwrap_or_else(|| {
                    panic!(
                        "нет {key} в списке: {:?}",
                        p.plugins.keys().collect::<Vec<_>>()
                    )
                })
        };
        assert_eq!(
            path_of(&plugins, "fileInfo@0.2"),
            resource.path().join("starter").join("fileInfo@0.2.1")
        );
        assert_eq!(
            path_of(&plugins, "updater@1.0.0"),
            resource.path().join("system").join("updater@1.0.0")
        );
        assert_eq!(
            path_of(&plugins, "remoteWorker@1.0.0"),
            resource.path().join("system").join("remoteWorker@1.0.0")
        );
        assert_eq!(
            path_of(&plugins, "copyFile@0.1"),
            install.path().join("copyFile@0.1")
        );

        // Набор с сайта: запись линии переезжает на сборку набора.
        catalog
            .install_set_with(
                signed_set(6, &[&file_info_2]),
                true,
                archive_source(&[&file_info_2]),
            )
            .unwrap();
        reload_plugins(&mut plugins, &mut catalog).unwrap();
        assert_eq!(
            path_of(&plugins, "fileInfo@0.2"),
            install.path().join("fileInfo@0.2.2")
        );

        // Ручная .dev перекрывает линию в списке так же, как при запуске.
        let bytes = archive_source(&[&file_info_1])(&file_info_1.0).unwrap();
        install_manual_archive(
            &bytes,
            install.path(),
            super::super::plugin_commands::SUPPORTED_API_VERSIONS,
        )
        .unwrap();
        reload_plugins(&mut plugins, &mut catalog).unwrap();
        assert_eq!(
            path_of(&plugins, "fileInfo@0.2"),
            install.path().join("fileInfo@0.2.dev")
        );
        fs::remove_dir_all(install.path().join("fileInfo@0.2.dev")).unwrap();
        reload_plugins(&mut plugins, &mut catalog).unwrap();
        assert_eq!(
            path_of(&plugins, "fileInfo@0.2"),
            install.path().join("fileInfo@0.2.2")
        );

        // Свободная старая сборка набора (не current) в список не попадает мимо resolver.
        clone_build_as(install.path(), "fileInfo@0.2.2", "fileInfo@0.2.9");
        reload_plugins(&mut plugins, &mut catalog).unwrap();
        assert_eq!(
            path_of(&plugins, "fileInfo@0.2"),
            install.path().join("fileInfo@0.2.2")
        );
        assert_eq!(plugins.plugins.len(), 4);
    }

    /// Старая линия v1 из каталога (use-plugin-catalog, задача 7.1): набор ставит v1-сборку
    /// `copyFile@0.1.<n>`, resolver отдаёт её ноде с `pluginVersion: "0.1"` (и задаче с
    /// закреплённым набором), список плагинов грузит её как v1, а UI-нода получает тип из
    /// ui.json — `copyItem`, ровно как у папки, оставшейся от 0.3. Линия 0.2 (v2) рядом —
    /// тип = id.
    #[test]
    fn v1_сборка_старой_линии_из_набора_даёт_ту_же_ноду_что_папка_0_3() {
        use super::super::plugin_commands::{collect_ui_nodes, reload_plugins};
        let signer = TestSigner::new();
        let (install, _resource, mut catalog) = signed_state("legacy-v1", &signer);
        let copy_v1 = signer.build_v1("copyFile", "0.1", 1, "copyItem");
        let copy_v2 = signer.build("copyFile", "0.2", 1, "copyFile 0.2");
        let all = [&copy_v1, &copy_v2];
        let report = catalog
            .install_set_with(signed_set(40, &all), true, archive_source(&all))
            .unwrap();
        assert!(report.activated);
        assert!(
            install
                .path()
                .join("copyFile@0.1.1")
                .join("ui.json")
                .is_file(),
            "ui.json v1 распакован"
        );

        let r = catalog
            .resolve("copyFile", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(
            (
                r.source.as_str(),
                r.key.as_str(),
                r.line.as_str(),
                r.protocol_path.as_str()
            ),
            ("current", "copyFile@0.1.1", "0.1", "copyFile@0.1.1")
        );
        let r = catalog
            .resolve("copyFile", "0.1", Some(40), false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("pinned", "copyFile@0.1.1"),
            "задача с сайта получает ту же сборку"
        );

        let mut plugins = manager(install.path(), false);
        reload_plugins(&mut plugins, &mut catalog).unwrap();
        let v1 = plugins
            .plugins
            .get("copyFile@0.1")
            .expect("линия 0.1 в списке плагинов");
        assert_eq!(
            (v1.manifest.api_version, v1.manifest.main.as_str()),
            (1, "copyFile.js")
        );
        assert_eq!(
            PathBuf::from(&v1.path),
            install.path().join("copyFile@0.1.1")
        );
        let nodes = collect_ui_nodes(&plugins);
        let node_of = |line: &str| {
            nodes
                .iter()
                .find(|n| {
                    n.plugin_id.as_deref() == Some("copyFile")
                        && n.plugin_version.as_deref() == Some(line)
                })
                .unwrap_or_else(|| panic!("нет ноды copyFile@{line}"))
                .clone()
        };
        let from_set = node_of("0.1");
        assert_eq!(
            from_set.node_type, "copyItem",
            "тип ноды v1 — из ui.json, не id"
        );
        assert_eq!(node_of("0.2").node_type, "copyFile", "у v2 тип = id");

        // Та же сборка папкой 0.3 (без каталога): та же нода.
        let legacy_root = TempDirGuard::new("legacy-v1-0.3");
        unpack_archive_atomic(
            &copy_v1.1,
            &legacy_root.path().join("copyFile@0.1"),
            super::super::plugin_commands::SUPPORTED_API_VERSIONS,
            None,
        )
        .unwrap();
        let legacy_resource = TempDirGuard::new("legacy-v1-res");
        let mut legacy_catalog = PluginCatalogState::new(
            legacy_root.path().to_path_buf(),
            legacy_resource.path().to_path_buf(),
        )
        .with_trusted_keys(vec![signer.key.clone()]);
        let r = legacy_catalog
            .resolve("copyFile", "0.1", None, false, legacy_root.path())
            .unwrap();
        assert_eq!((r.source.as_str(), r.key.as_str()), ("0.3", "copyFile@0.1"));
        let mut legacy_plugins = manager(legacy_root.path(), false);
        reload_plugins(&mut legacy_plugins, &mut legacy_catalog).unwrap();
        let from_folder = collect_ui_nodes(&legacy_plugins)
            .into_iter()
            .find(|n| n.plugin_id.as_deref() == Some("copyFile"))
            .expect("нода из папки 0.3");
        assert_eq!(
            (
                from_folder.node_type.as_str(),
                from_folder.plugin_version.as_deref(),
                &from_folder.data,
                from_folder.ui_type.as_deref()
            ),
            (
                from_set.node_type.as_str(),
                from_set.plugin_version.as_deref(),
                &from_set.data,
                from_set.ui_type.as_deref()
            ),
        );
    }

    #[test]
    fn состояние_каталога_для_окна() {
        let signer = TestSigner::new();
        let (install, resource, mut catalog) = signed_state("status", &signer);
        let file_info_1 = signer.build("fileInfo", "0.2", 1, "1");
        let file_info_2 = signer.build("fileInfo", "0.2", 2, "2");
        let overlay_1 = signer.build("overlayAndOffset", "0.2", 1, "o");
        put_starter(
            resource.path(),
            &signed_set(5, &[&file_info_1, &overlay_1]),
            &[&file_info_1, &overlay_1],
        );
        put_system(resource.path(), "updater", "1.0.0", "export const v = 1;\n");
        legacy_folder(install.path(), "copyFile@0.1", "copyFile", "0.1");

        let status = catalog.status(false, install.path(), true, true);
        assert_eq!(
            (status.current_set, status.starter_set, status.active_set),
            (None, Some(5), ActiveSetSource::Starter)
        );

        // Набор 6 с сайта, задача держит его; затем current уходит на 7 — 0.2.2 «держит задача».
        let all = [&file_info_1, &file_info_2, &overlay_1];
        catalog
            .install_set_with(
                signed_set(6, &[&file_info_2, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        catalog.hold_set("task-1", 6).unwrap();
        catalog
            .install_set_with(
                signed_set(7, &[&file_info_1, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        legacy_folder(
            install.path(),
            "overlayAndOffset@0.2.dev",
            "overlayAndOffset",
            "0.2",
        );

        let status = catalog.status(false, install.path(), true, true);
        assert_eq!(
            (status.current_set, status.active_set),
            (Some(7), ActiveSetSource::Current)
        );
        let find = |key: &str, source: PluginBuildSource| {
            status
                .builds
                .iter()
                .find(|b| b.key == key && b.source == source)
                .cloned()
                .unwrap_or_else(|| panic!("нет {key} {source:?}"))
        };
        let held = find("fileInfo@0.2.2", PluginBuildSource::Set);
        assert_eq!(held.held_by_tasks, vec!["task-1".to_string()]);
        assert!(!held.active && !held.in_current);
        // fileInfo 0.2.1 набора 7 совпадает со starter: в app_data её нет, current
        // берёт её из ресурсов — это одна и та же запись «starter, в current, активна».
        assert!(!status
            .builds
            .iter()
            .any(|b| b.key == "fileInfo@0.2.1" && b.source == PluginBuildSource::Set));
        let active = find("fileInfo@0.2.1", PluginBuildSource::Starter);
        assert!(
            active.active && active.in_current && active.in_starter,
            "{active:?}"
        );
        let manual = find("overlayAndOffset@0.2.dev", PluginBuildSource::Manual);
        assert!(manual.active && manual.version == "0.2.dev", "{manual:?}");
        let overlay = find("overlayAndOffset@0.2.1", PluginBuildSource::Starter);
        assert!(
            overlay.in_current && !overlay.active,
            "ручная перекрывает набор: {overlay:?}"
        );
        assert!(find("updater@1.0.0", PluginBuildSource::System).active);
        let legacy = find("copyFile@0.1", PluginBuildSource::Legacy);
        assert!(legacy.active && legacy.line == "0.1");
    }

    /// Сквозная проверка формата: стартовый набор, разложенный настоящим
    /// `plugins-dev/_packScripts/starter-set.mjs`, читается и разрешается программой
    /// (подпись, хеш, ключ `starter/` в plugin://). Запуск:
    /// `YUVER_STARTER_RESOURCE=<папка, где лежит starter/> YUVER_PLUGIN_TRUSTED_KEYS=<ключи.json>
    ///  cargo test --lib стартовый_набор_из_скрипта -- --ignored`
    #[test]
    #[ignore = "нужен набор, разложенный starter-set.mjs, и YUVER_STARTER_RESOURCE"]
    fn стартовый_набор_из_скрипта_читается_программой() {
        let resource = PathBuf::from(
            std::env::var_os("YUVER_STARTER_RESOURCE").expect("YUVER_STARTER_RESOURCE"),
        );
        let keys_path = std::env::var_os(DEV_TRUSTED_KEYS_ENV).expect("YUVER_PLUGIN_TRUSTED_KEYS");
        let keys = dev_trusted_keys_from(Some(Path::new(&keys_path)));
        let install = TempDirGuard::new("script-starter-install");
        let mut catalog =
            PluginCatalogState::new(install.path().to_path_buf(), resource).with_trusted_keys(keys);
        let starter = catalog.starter_set().unwrap().expect("starter/set.json");
        assert!(!starter.builds.is_empty());
        for build in &starter.builds {
            let r = catalog
                .resolve(&build.id, &build.line, None, false, install.path())
                .unwrap();
            assert_eq!((r.source.as_str(), r.key.clone()), ("starter", build.key()));
            assert_eq!(r.protocol_path, format!("starter/{}", build.key()));
            println!(
                "starter {}: {} → {}",
                starter.number,
                build.key(),
                r.protocol_path
            );
        }
        // Первый набор с сайта = тот же starter: ничего не качается и не копируется.
        let report = catalog
            .install_set_with(starter.clone(), true, |b| {
                Err(format!("{}: качать нельзя", b.key()))
            })
            .unwrap();
        assert_eq!((report.installed, report.reused), (0, starter.builds.len()));
    }

    /// Задача 6.3 по коду: папки 0.3 (`<id>@<линия>`, ручные v1) после всех
    /// действий 0.4 (набор, откат, уборка, ручная установка, список) остаются
    /// байт-в-байт, 0.4 их видит, а правило загрузки 0.3 (apiVersion == 1, ключ
    /// `id@version`, скрытые пропускаются) находит ровно свои плагины: сборки
    /// каталога v2 и служебные `.sets` ему не видны. Сам откат установщиком — руками.
    #[test]
    fn миграция_0_3_папки_целы_и_0_3_видит_свои_плагины() {
        use super::super::plugin_commands::reload_plugins;
        let signer = TestSigner::new();
        let (install, _resource, mut catalog) = signed_state("migration-03", &signer);
        legacy_folder(install.path(), "copyFile@0.1", "copyFile", "0.1");
        legacy_folder(install.path(), "fileInfo@0.1", "fileInfo", "0.1");
        legacy_folder(install.path(), "updater@1.0.0", "updater", "1.0.0");
        let snapshot = |root: &Path| -> BTreeMap<String, String> {
            ["copyFile@0.1", "fileInfo@0.1", "updater@1.0.0"]
                .iter()
                .map(|k| (k.to_string(), content_hash(&root.join(k)).unwrap()))
                .collect()
        };
        let before = snapshot(install.path());

        let file_info_1 = signer.build("fileInfo", "0.2", 1, "1");
        let file_info_2 = signer.build("fileInfo", "0.2", 2, "2");
        let all = [&file_info_1, &file_info_2];
        catalog
            .install_set_with(signed_set(1, &[&file_info_1]), true, archive_source(&all))
            .unwrap();
        catalog
            .install_set_with(signed_set(2, &[&file_info_2]), true, archive_source(&all))
            .unwrap();
        catalog.cleanup().unwrap();
        catalog
            .install_set_with(signed_set(1, &[&file_info_1]), true, archive_source(&all))
            .unwrap();
        catalog.cleanup().unwrap();
        let mut plugins = manager(install.path(), false);
        reload_plugins(&mut plugins, &mut catalog).unwrap();
        assert_eq!(
            snapshot(install.path()),
            before,
            "0.4 не меняет и не удаляет папки 0.3"
        );

        // 0.4 видит линии 0.3 рядом с линией из набора.
        for key in ["copyFile@0.1", "fileInfo@0.1", "fileInfo@0.2"] {
            assert!(plugins.plugins.contains_key(key), "0.4 не видит {key}");
        }

        // Правило 0.3 (plugin_commands.rs на 0.3.x): папки с '@', не скрытые,
        // apiVersion == 1, ключ id@version из plugin.json.
        let mut seen_by_03: Vec<String> = fs::read_dir(install.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|name| !name.starts_with('.') && name.contains('@'))
            .filter_map(|name| {
                let raw =
                    fs::read_to_string(install.path().join(&name).join("plugin.json")).ok()?;
                let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
                if v["apiVersion"] != 1 {
                    return None;
                }
                Some(format!("{}@{}", v["id"].as_str()?, v["version"].as_str()?))
            })
            .collect();
        seen_by_03.sort();
        assert_eq!(
            seen_by_03,
            vec!["copyFile@0.1", "fileInfo@0.1", "updater@1.0.0"],
            "0.3 после отката видит ровно свои плагины"
        );
    }

    // ── Старые линии остаются разрешимыми: сборка прошлого набора ───────────────
    //
    // spec plugin-resolution, «Старые линии остаются разрешимыми»: линию сняли с
    // набора, а локальный граф (сайту не виден) на ней остался. Нода работает на
    // последней сохранённой сборке линии — проверенной и установленной каталогом
    // (запись в `.sets/<N>.json`, подпись build.json, content-hash), а не на любой
    // папке вида `<id>@<линия>.<сборка>`.

    #[test]
    fn линия_снятая_с_набора_разрешается_в_сохранённую_сборку() {
        let signer = TestSigner::new();
        let (install, resource, mut catalog) = signed_state("previous-line", &signer);
        let file_info_2 = signer.build("fileInfo", "0.1", 2, "fileInfo 2");
        let file_info_3 = signer.build("fileInfo", "0.1", 3, "fileInfo 3");
        let overlay_1 = signer.build("overlayAndOffset", "0.2", 1, "overlay 1");
        let overlay_2 = signer.build("overlayAndOffset", "0.2", 2, "overlay 2");
        let all = [&file_info_2, &file_info_3, &overlay_1, &overlay_2];
        catalog
            .install_set_with(
                signed_set(10, &[&file_info_2, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        catalog
            .install_set_with(
                signed_set(11, &[&file_info_3, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        // Админ снял линию fileInfo@0.1 с набора.
        catalog
            .install_set_with(signed_set(12, &[&overlay_2]), true, archive_source(&all))
            .unwrap();

        let r = catalog
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str(), r.set_number),
            ("previous", "fileInfo@0.1.3", Some(11))
        );
        assert_eq!(r.protocol_path, "fileInfo@0.1.3");

        // Папка того же вида (build и hash в plugin.json), но без записи в сохранённых
        // наборах, не берётся, даже с большим номером сборки.
        clone_build_as(install.path(), "fileInfo@0.1.3", "fileInfo@0.1.9");
        let r = catalog
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(
            r.key, "fileInfo@0.1.3",
            "произвольная папка не подменяет проверенную сборку"
        );

        // Уборка оставляет ровно ту сборку линии, которую выбирает resolver.
        let removed = catalog.cleanup().unwrap();
        assert!(
            install.path().join("fileInfo@0.1.3").is_dir(),
            "сборка снятой линии остаётся: {removed:?}"
        );
        assert!(
            !install.path().join("fileInfo@0.1.2").exists(),
            "свободная старая сборка линии убрана: {removed:?}"
        );
        assert!(
            !install.path().join("fileInfo@0.1.9").exists(),
            "папка без записи убрана: {removed:?}"
        );
        assert!(
            !install.path().join("overlayAndOffset@0.2.1").exists(),
            "у линии в current старые сборки убираются: {removed:?}"
        );
        assert!(install.path().join("overlayAndOffset@0.2.2").is_dir());

        // Список плагинов и окно настроек видят ту же сборку: «прошлый набор», действует.
        let lines: Vec<(String, String)> = catalog
            .effective_plugins(false, install.path())
            .into_iter()
            .map(|r| (r.key, r.source))
            .collect();
        assert!(
            lines.contains(&("fileInfo@0.1.3".to_string(), "previous".to_string())),
            "{lines:?}"
        );
        let status = catalog.status(false, install.path(), true, true);
        let kept = status
            .builds
            .iter()
            .find(|b| b.key == "fileInfo@0.1.3")
            .expect("нет fileInfo@0.1.3 в состоянии");
        assert_eq!(kept.source, PluginBuildSource::Set);
        assert!(kept.active && !kept.in_current, "{kept:?}");

        // После перезапуска (новое состояние, тот же диск, без сети) — то же разрешение.
        let mut restarted =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(vec![signer.key.clone()]);
        restarted.restore_current().unwrap();
        let r = restarted
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("previous", "fileInfo@0.1.3")
        );

        // Изменённое содержимое проверку не проходит: линия не разрешается, причина названа.
        fs::write(
            install.path().join("fileInfo@0.1.3").join("run.js"),
            "export default 'подмена';\n",
        )
        .unwrap();
        let mut tampered =
            PluginCatalogState::new(install.path().to_path_buf(), resource.path().to_path_buf())
                .with_trusted_keys(vec![signer.key.clone()]);
        tampered.restore_current().unwrap();
        let err = tampered
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap_err();
        assert!(err.contains("fileInfo@0.1.3"), "{err}");
    }

    #[test]
    fn прошлый_набор_не_перекрывает_current_и_starter() {
        let signer = TestSigner::new();
        let (install, resource, mut catalog) = signed_state("previous-order", &signer);
        let file_info_4 = signer.build("fileInfo", "0.1", 4, "4");
        let file_info_5 = signer.build("fileInfo", "0.1", 5, "5");
        let overlay_1 = signer.build("overlayAndOffset", "0.2", 1, "o1");
        let overlay_3 = signer.build("overlayAndOffset", "0.2", 3, "o3");
        let all = [&file_info_4, &file_info_5, &overlay_1, &overlay_3];
        put_starter(
            resource.path(),
            &signed_set(5, &[&overlay_1]),
            &[&overlay_1],
        );

        // Набор 6 принёс fileInfo 0.1.5 и overlay 0.2.3; затем админ откатил fileInfo на
        // 0.1.4 и снял overlay (набор 7). До уборки на диске всё.
        catalog
            .install_set_with(
                signed_set(6, &[&file_info_5, &overlay_3]),
                true,
                archive_source(&all),
            )
            .unwrap();
        catalog
            .install_set_with(signed_set(7, &[&file_info_4]), true, archive_source(&all))
            .unwrap();
        assert!(
            install.path().join("fileInfo@0.1.5").is_dir()
                && install.path().join("overlayAndOffset@0.2.3").is_dir()
        );

        // Линия в current: берётся current, даже если в прошлом наборе номер сборки больше.
        let r = catalog
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str(), r.set_number),
            ("current", "fileInfo@0.1.4", Some(7))
        );
        // Линии нет в current, но она есть в starter: starter выше прошлого набора.
        let r = catalog
            .resolve("overlayAndOffset", "0.2", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("starter", "overlayAndOffset@0.2.1")
        );
        // Закреплённый набор задачи прошлым набором не подменяется.
        let r = catalog
            .resolve("fileInfo", "0.1", Some(6), false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("pinned", "fileInfo@0.1.5")
        );

        // Уборка: у линии в current свободные сборки уходят; снятая линия, которую даёт
        // starter, всё равно сохраняет одну свою сборку в папке установки.
        let removed = catalog.cleanup().unwrap();
        assert!(
            !install.path().join("fileInfo@0.1.5").exists(),
            "{removed:?}"
        );
        assert!(
            install.path().join("overlayAndOffset@0.2.3").is_dir(),
            "{removed:?}"
        );
    }

    #[test]
    fn ручная_и_dev_сборки_главнее_прошлого_набора_а_папка_0_3_ниже() {
        let signer = TestSigner::new();
        let (install, _resource, mut catalog) = signed_state("previous-manual", &signer);
        let file_info_3 = signer.build("fileInfo", "0.1", 3, "3");
        let overlay_1 = signer.build("overlayAndOffset", "0.2", 1, "o1");
        let all = [&file_info_3, &overlay_1];
        catalog
            .install_set_with(
                signed_set(1, &[&file_info_3, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        catalog
            .install_set_with(signed_set(2, &[&overlay_1]), true, archive_source(&all))
            .unwrap();
        // Папка 0.3 той же линии: прошлый набор выше неё.
        legacy_folder(install.path(), "fileInfo@0.1", "fileInfo", "0.1");
        let r = catalog
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("previous", "fileInfo@0.1.3")
        );

        // Ручная .dev — первая всегда.
        legacy_folder(install.path(), "fileInfo@0.1.dev", "fileInfo", "0.1");
        let r = catalog
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("manual", "fileInfo@0.1.dev")
        );
        fs::remove_dir_all(install.path().join("fileInfo@0.1.dev")).unwrap();

        // dev-сборка в dev-режиме — тоже выше.
        let dev_root = TempDirGuard::new("previous-dev-root");
        legacy_folder(dev_root.path(), "fileInfo@0.1", "fileInfo", "0.1");
        let r = catalog
            .resolve("fileInfo", "0.1", None, true, dev_root.path())
            .unwrap();
        assert_eq!(r.source, "dev");

        let r = catalog
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(r.source, "previous", "override сняли — снова прошлый набор");
    }

    /// Удержание задачей работает как раньше (её build цел до снятия), и при этом
    /// уборка не удаляет сборку, на которой работают локальные графы снятой линии.
    #[test]
    fn уборка_хранит_сборку_снятой_линии_и_удержанную_задачей() {
        let signer = TestSigner::new();
        let (install, _resource, mut catalog) = signed_state("previous-hold", &signer);
        let file_info_2 = signer.build("fileInfo", "0.1", 2, "2");
        let file_info_3 = signer.build("fileInfo", "0.1", 3, "3");
        let file_info_4 = signer.build("fileInfo", "0.1", 4, "4");
        let overlay_1 = signer.build("overlayAndOffset", "0.2", 1, "o1");
        let all = [&file_info_2, &file_info_3, &file_info_4, &overlay_1];
        catalog
            .install_set_with(
                signed_set(1, &[&file_info_2, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        catalog
            .install_set_with(
                signed_set(2, &[&file_info_3, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        catalog
            .install_set_with(
                signed_set(3, &[&file_info_4, &overlay_1]),
                true,
                archive_source(&all),
            )
            .unwrap();
        catalog.hold_set("task-1", 1).unwrap();
        catalog
            .install_set_with(signed_set(4, &[&overlay_1]), true, archive_source(&all))
            .unwrap();

        let removed = catalog.cleanup().unwrap();
        assert!(
            install.path().join("fileInfo@0.1.2").is_dir(),
            "задача держит свой build: {removed:?}"
        );
        assert!(
            install.path().join("fileInfo@0.1.4").is_dir(),
            "сборка, на которой работают локальные графы: {removed:?}"
        );
        assert!(
            !install.path().join("fileInfo@0.1.3").exists(),
            "свободная сборка внутри линии убрана: {removed:?}"
        );
        let r = catalog
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("previous", "fileInfo@0.1.4")
        );
        let r = catalog
            .resolve("fileInfo", "0.1", Some(1), false, install.path())
            .unwrap();
        assert_eq!(
            (r.source.as_str(), r.key.as_str()),
            ("pinned", "fileInfo@0.1.2")
        );

        catalog.release_task("task-1");
        let removed = catalog.cleanup().unwrap();
        assert!(
            !install.path().join("fileInfo@0.1.2").exists(),
            "задача закончилась — build свободен: {removed:?}"
        );
        assert!(
            install.path().join("fileInfo@0.1.4").is_dir(),
            "линия не удаляется целиком: {removed:?}"
        );
        let r = catalog
            .resolve("fileInfo", "0.1", None, false, install.path())
            .unwrap();
        assert_eq!(r.key, "fileInfo@0.1.4");
    }
}
