// Сейф учёток внешних сервисов (ключи вендоров: ElevenLabs, ComfyUI, …).
//
// Контракт: `ideasAndTest/VENDOR_KEYS_CONTRACT.md` §6. Коротко о модели:
//   • СЕРВИС — каталог (слаг, единицы, прайс); живёт на сайте, здесь его нет.
//   • УЧЁТКА — именованный секрет под сервисом: `(slug, label)`. Меток может быть
//     несколько на один слаг (`11labs-main` / `11labs-test` / ключ клиента), и
//     именно МЕТКА уезжает в `options.json` ноды. Секрет туда не попадает никогда.
//
// ── Почему метаданные и секрет лежат в РАЗНЫХ местах
//
// `vault/accounts.json` — только метаданные (слаг, метка, источник, версия, срок,
// подсказка `••••4f21`). Он не секретный по построению, поэтому список для дропдауна
// читается без единого обращения к хранилищу ОС — а обращение это на macOS может
// подниматься до диалога разблокировки связки.
//
// Сами поля секрета лежат на ДВУХ разных полках, и это не дублирование, а разные
// сроки жизни:
//
//   • учётка, заведённая руками (`local`) → хранилище учётных данных ОС (Keychain /
//     Credential Manager, крейт `keyring`). Это сильнее шифрованного файла рядом с
//     приложением: ключа шифрования у нас нет вовсе, значит его нельзя ни потерять,
//     ни утащить вместе с файлом. От `accounts/*.json` (plaintext) уходим сюда;
//
//   • ключ, выданный сайтом (`site`) → ТОЛЬКО память процесса, диска не касается.
//
// ── Почему ключи с сайта не кладутся в связку
//
// Keychain выдаёт доступ приложению, опознанному по подписи. Пока приложение не
// подписано стабильным Developer ID, каждая новая сборка для macOS — другое
// приложение, и система спрашивает пароль заново ПОСЛЕ КАЖДОГО ОБНОВЛЕНИЯ на каждой
// машине. На парке это неисполнимо: кликать «разрешить» руками негде.
//
// В память они ложатся не как обходной манёвр, а по существу: у выданной копии и так
// короткий `ttlSec`, гейт ходит за ключами перед каждым витком, и «копия не живёт
// дольше, чем нужно» — ровно то, ради чего ключи переехали на сайт. Плата: после
// перезапуска программы офлайн на этих ключах не поработать, нужен один поход к
// сайту. Локальные учётки офлайн работают как работали.
//
// ── Источник записи (`source`) — это не пометка, а правило жизни
//
//   `local` — учётку завёл человек на этой машине. На сайт не уезжает, срока нет,
//             задача с ней не может уехать в парк (на чужой машине её просто нет).
//   `site`  — копия выданного сайтом ключа. У неё ОБЯЗАН быть срок (`expiresAt`):
//             копия без срока — вечная копия, и тогда отзыв на сайте не отзывает
//             ничего, а отзыв — единственное, ради чего ключи туда переехали.
//
// ── Ограничение, о которое можно удариться на Windows
//
// Credential Manager держит в blob'е 2560 байт. API-ключи в него влезают с запасом,
// длинный OAuth-набор — уже не факт, поэтому размер проверяется явно и на записи, с
// внятной ошибкой: молчаливый отказ хранилища выглядел бы как «ключ пропал».

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

/// Имя «сервиса» в хранилище ОС. Учётка адресуется как `<slug>/<label>`.
const KEYRING_SERVICE: &str = "fs-manager-tauri.vault";

/// Потолок размера секрета. Ограничение Credential Manager (2560 байт), но
/// проверяем на всех платформах: иначе учётка, заведённая на macOS, молча не
/// сохранится на Windows, и разбираться придётся уже по факту пропажи.
const MAX_SECRET_BYTES: usize = 2400;

/// Метаданные учётки. Полей секрета здесь нет и быть не должно: этот тип уходит
/// в renderer целиком (дропдаун, список в настройках).
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VaultAccountMeta {
    /// Слаг сервиса из каталога сайта (`eleven-labs`). Неизменяем: он лежит в
    /// `ui.json` собранных плагинов и в `options.json` чужих проектов.
    pub slug: String,
    /// Метка учётки — то, что человек видит в дропдауне и что уезжает в options.json.
    pub label: String,
    /// `local` | `site` — см. шапку модуля.
    pub source: String,
    /// `••••4f21`, чтобы узнать ключ глазами, не доставая его.
    pub hint: String,
    /// Версия секрета на сайте. У локальных — 0.
    #[serde(default)]
    pub secret_version: i64,
    /// Unix-секунды, до которых копия считается годной. `None` — бессрочно (только `local`).
    #[serde(default)]
    pub expires_at: Option<i64>,
    #[serde(default)]
    pub updated_at: i64,
    /// Копия могла устареть: на сайте менялись секреты (ревизия сейфа выросла).
    ///
    /// Не то же самое, что `expired`. Протухшую копию отдавать нельзя вовсе, а
    /// несвежую — можно: задача, которая уже идёт, не должна рваться на середине
    /// ролика. Флаг влияет на другое — на `known` в следующем запросе ключей:
    /// несвежую версию мы не подтверждаем, и сайт присылает секрет заново.
    #[serde(default)]
    pub stale: bool,
    /// Посчитано на чтении, в файл не пишется: `expiresAt` в прошлом.
    #[serde(default)]
    pub expired: bool,
    /// Секрет доступен прямо сейчас. Тоже считается на чтении.
    ///
    /// У локальных всегда `true`: проверять означало бы лезть в связку ОС, а это и
    /// есть тот самый запрос пароля — на КАЖДОЕ открытие списка. У выданных сайтом
    /// зависит от памяти процесса: после перезапуска метаданные есть, ключа нет.
    #[serde(default)]
    pub loaded: bool,
    /// Адрес ЭТОЙ установки. Пусто — адрес знает сама нода.
    ///
    /// У вендора с одним публичным API совпадает с сервисным, у своих серверов
    /// различается: два своих ComfyUI — это один сервис и две учётки с разными
    /// адресами, а не два сервиса (у сервиса слаг уникален, и слаг = плагин).
    #[serde(default)]
    pub base_url: String,
    /// `platform` — наша учётка, `client` — клиента. У локальных пусто.
    #[serde(default)]
    pub owner: String,
    /// Есть ли у учётки ключ. `false` — законное состояние: свой сервис рядом
    /// может не требовать авторизации, у него есть только адрес.
    ///
    /// Дефолт `true`, а не `false`: все записи, сделанные до появления поля,
    /// заводились с секретом, и прочитать их как «без ключа» значило бы сломать
    /// работающие учётки при обновлении программы.
    #[serde(default = "default_true")]
    pub has_secret: bool,
    /// Задача, которой выдана копия. Пусто — отладочная копия без задачи; у local всегда пусто.
    #[serde(default)]
    pub task_id: Option<String>,
    /// id учётки на сайте: одинаковые метки разных владельцев не подтверждают друг друга.
    #[serde(default)]
    pub account_id: String,
    /// Как подставлять ключ: bearer | header:<Имя> | query:<имя>. У ручной — bearer.
    #[serde(default = "default_auth_scheme")]
    pub auth_scheme: String,
    /// Разрешённые источники запроса. Пусто — только источник base_url учётки.
    #[serde(default)]
    pub api_origins: Vec<String>,
}

fn default_auth_scheme() -> String {
    "bearer".into()
}

fn default_true() -> bool {
    true
}

/// Пара «сервис + метка» в отчёте о синхронизации.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VaultSyncedAccount {
    pub slug: String,
    pub label: String,
}

/// Итог похода за ключами. Секретов здесь нет — только что с чем случилось.
#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VaultSyncReport {
    /// Учётки, по которым приехал новый секрет.
    pub issued: Vec<VaultSyncedAccount>,
    /// Версия совпала — секрет по сети не поехал, работаем своей копией.
    pub fresh: Vec<VaultSyncedAccount>,
    /// Нет сервиса, пауза, отзыв или `proxy`. Копии с сайта по ним мы удалили.
    pub unavailable: Vec<String>,
    /// Учётки, пропавшие с сайта (удалены или отозваны) — их копии мы стёрли.
    pub revoked: Vec<VaultSyncedAccount>,
    /// Каталожная часть: адрес, состав учёток и поля секрета по каждому сервису.
    /// Приходит и тогда, когда секрет не менялся, — адрес нужен всегда.
    pub services: Vec<crate::storage::types::VendorServiceEndpoint>,
    /// Команды владельца токена для отладки (без задачи).
    #[serde(default)]
    pub teams: Vec<crate::storage::types::VendorTeam>,
    /// Доступны ли токену ключи сайта; вместе с teams управляет выбором команды в UI.
    #[serde(default)]
    pub site_keys_allowed: bool,
    pub vault_revision: i64,
}

// ─── Чистая часть: файл метаданных ───────────────────────────────────────────
//
// Вынесено из команд намеренно: хранилище ОС в тестах недоступно (на CI связки нет
// вовсе), а правила upsert'а, подсказки и протухания проверить надо.

fn now_sec() -> i64 {
    chrono::Utc::now().timestamp()
}

/// Слаг сервиса: строгий kebab. Строгость не косметическая — слаг идёт в ключ
/// хранилища ОС как `<slug>/<label>`, и `/` внутри слага дал бы коллизию адресов.
fn validate_slug(raw: &str) -> Result<String, String> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() {
        return Err("slug пустой".into());
    }
    if s.len() > 64 {
        return Err("slug длиннее 64 символов".into());
    }
    if !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("slug '{}': допустимы только a-z, 0-9 и дефис", raw));
    }
    Ok(s)
}

/// Метка учётки: человекочитаемая, но без управляющих символов — она едет в
/// `options.json` и в ключ хранилища ОС.
fn validate_label(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("метка учётки пустая".into());
    }
    if s.chars().count() > 64 {
        return Err("метка длиннее 64 символов".into());
    }
    if s.chars().any(|c| c.is_control()) {
        return Err("метка содержит управляющие символы".into());
    }
    Ok(s.to_string())
}

/// `••••4f21` — четыре последних символа самого длинного поля. Самого длинного, а
/// не первого попавшегося: у OAuth-набора первым по алфавиту идёт `client_id`, а
/// узнают ключ по хвосту секрета.
fn make_hint(fields: &BTreeMap<String, String>) -> String {
    let longest = fields.values().max_by_key(|v| v.chars().count());
    match longest {
        Some(v) if v.chars().count() >= 4 => {
            let tail: String = v.chars().skip(v.chars().count() - 4).collect();
            format!("••••{}", tail)
        }
        _ => "••••".to_string(),
    }
}

fn meta_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?
        .join("vault");
    fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all: {}", e))?;
    Ok(dir.join("accounts.json"))
}

/// Битый файл — пустой список, а не ошибка: единственная кривая строка не должна
/// делать неработоспособными все учётки разом.
fn read_meta(path: &PathBuf) -> Vec<VaultAccountMeta> {
    match fs::read_to_string(path) {
        Ok(s) => serde_json::from_str::<Vec<VaultAccountMeta>>(&s).unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

fn write_meta(path: &PathBuf, list: &[VaultAccountMeta]) -> Result<(), String> {
    let content =
        serde_json::to_string_pretty(list).map_err(|e| format!("to_string_pretty: {}", e))?;
    super::fs_commands::write_atomic(path, content.as_bytes())
}

/// Upsert по `(slug, label, taskId)`: одинаковая метка в двух задачах — разные копии.
fn upsert_meta(list: &mut Vec<VaultAccountMeta>, entry: VaultAccountMeta) {
    match list
        .iter_mut()
        .find(|m| m.slug == entry.slug && m.label == entry.label && m.task_id == entry.task_id)
    {
        Some(slot) => *slot = entry,
        None => list.push(entry),
    }
}

/// Досчитывает то, что не хранится: протухание и наличие секрета.
///
/// Считается на чтении, а не пишется в файл: иначе флаги пришлось бы обновлять по
/// таймеру, и они врали бы ровно в тот момент, когда важны.
fn mark_computed(list: &mut [VaultAccountMeta], now: i64) {
    for m in list.iter_mut() {
        m.expired = matches!(m.expires_at, Some(exp) if exp <= now);
        m.loaded = if m.source != "site" {
            true
        } else if !m.has_secret {
            // Сервис без авторизации: грузить нечего, значит и «не загружено» нет.
            true
        } else {
            site_loaded(&scoped_address(&m.slug, &m.label, m.task_id.as_deref()))
        };
    }
}

// ─── Хранилище ОС ────────────────────────────────────────────────────────────

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod os_store {
    use super::KEYRING_SERVICE;

    fn entry(address: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(KEYRING_SERVICE, address)
            .map_err(|e| format!("хранилище учётных данных недоступно: {}", e))
    }

    pub fn put(address: &str, blob: &str) -> Result<(), String> {
        entry(address)?
            .set_password(blob)
            .map_err(|e| format!("не записать в хранилище учётных данных: {}", e))
    }

    pub fn get(address: &str) -> Result<Option<String>, String> {
        match entry(address)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("не прочитать из хранилища учётных данных: {}", e)),
        }
    }

    pub fn delete(address: &str) -> Result<(), String> {
        match entry(address)?.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("не удалить из хранилища учётных данных: {}", e)),
        }
    }
}

// Linux и прочее: приложение туда не собирается (CI — только macOS и Windows), но
// компилироваться должно везде. Класть секреты в файл «на всякий случай» нельзя —
// это ровно то, от чего уходим, поэтому здесь честный отказ.
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod os_store {
    const MSG: &str = "сейф учёток поддержан только на macOS и Windows";
    pub fn put(_a: &str, _b: &str) -> Result<(), String> {
        Err(MSG.into())
    }
    pub fn get(_a: &str) -> Result<Option<String>, String> {
        Err(MSG.into())
    }
    pub fn delete(_a: &str) -> Result<(), String> {
        Err(MSG.into())
    }
}

// ─── Ключи с сайта: только память ────────────────────────────────────────────

/// Секреты, выданные сайтом. Живут ровно столько, сколько живёт процесс.
///
/// Статик, а не поле состояния Tauri, по той же причине, по которой сейф вообще
/// существует: сюда ходят и команды из renderer, и демон, и им нужен один набор.
static SITE_SECRETS: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<String, BTreeMap<String, String>>>,
> = std::sync::OnceLock::new();

fn site_secrets(
) -> &'static std::sync::Mutex<std::collections::HashMap<String, BTreeMap<String, String>>> {
    SITE_SECRETS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn site_put(addr: String, fields: BTreeMap<String, String>) {
    if let Ok(mut m) = site_secrets().lock() {
        m.insert(addr, fields);
    }
}

fn site_get(addr: &str) -> Option<BTreeMap<String, String>> {
    site_secrets().lock().ok()?.get(addr).cloned()
}

fn site_forget(addr: &str) {
    if let Ok(mut m) = site_secrets().lock() {
        m.remove(addr);
    }
}

fn site_loaded(addr: &str) -> bool {
    site_secrets()
        .lock()
        .map(|m| m.contains_key(addr))
        .unwrap_or(false)
}

fn address(slug: &str, label: &str) -> String {
    format!("{}/{}", slug, label)
}

/// Номер задачи идёт в адрес памяти, поэтому разделители пути запрещены.
fn validate_task_id(raw: &str) -> Result<String, String> {
    let id = raw.trim();
    if id.is_empty()
        || id.len() > 128
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("task_id: нужна непустая строка до 128 символов без разделителей пути".into());
    }
    Ok(id.to_string())
}

/// Адрес копии: под задачу — отдельное пространство, без задачи — прежнее.
fn scoped_address(slug: &str, label: &str, task_id: Option<&str>) -> String {
    match task_id {
        Some(id) => format!("task/{}/{}", id, address(slug, label)),
        None => address(slug, label),
    }
}

// ─── Команды ─────────────────────────────────────────────────────────────────

/// Список учёток БЕЗ секретов. `slug: None` — все, иначе только этого сервиса.
///
/// Хранилище ОС здесь не трогается вовсе: дропдаун открывается часто, а запрос к
/// связке — операция с возможным диалогом.
#[tauri::command]
#[specta::specta]
pub fn vault_list(
    app: tauri::AppHandle,
    slug: Option<String>,
    task_id: Option<String>,
) -> Result<Vec<VaultAccountMeta>, String> {
    let path = meta_file(&app)?;
    let task_id = task_id.as_deref().map(validate_task_id).transpose()?;
    let mut list = read_meta(&path);
    // В обычном UI служебные копии задач не показываем. Под задачей видны её копии,
    // отладочные без задачи и локальные — именно в таком порядке ищет их сейф.
    list.retain(|m| match task_id.as_deref() {
        Some(id) => m.source == "local" || m.task_id.as_deref().map_or(true, |t| t == id),
        None => m.task_id.is_none(),
    });
    if let Some(s) = slug {
        let s = validate_slug(&s)?;
        list.retain(|m| m.slug == s);
    }
    mark_computed(&mut list, now_sec());
    list.sort_by(|a, b| (&a.slug, &a.label).cmp(&(&b.slug, &b.label)));
    Ok(list)
}

/// Завести/обновить учётку. `fields` — набор именованных полей секрета
/// (`apiKey`, либо `login`+`password`, либо OAuth-набор): состав диктует описание
/// сервиса в каталоге, здесь он произвольный.
///
/// `ttl_sec` осмыслен только для `source = "site"`: у выданной сайтом копии обязан
/// быть срок. Локальной учётке срок не ставится — её никто не отзывает.
///
/// `base_url` — адрес этой установки. Вендору с одним публичным API не нужен, его
/// знает плагин; для своего сервера, поднятого рядом, это главное поле: два своих
/// ComfyUI — это одна нода, один слаг и две учётки с разными адресами.
#[tauri::command]
#[specta::specta]
pub fn vault_save(
    app: tauri::AppHandle,
    slug: String,
    label: String,
    fields: BTreeMap<String, String>,
    source: Option<String>,
    secret_version: Option<i64>,
    ttl_sec: Option<i64>,
    base_url: Option<String>,
) -> Result<VaultAccountMeta, String> {
    save_account(
        &app,
        &slug,
        &label,
        fields,
        source.as_deref().unwrap_or("local"),
        secret_version,
        ttl_sec,
        base_url.as_deref().unwrap_or("").trim(),
        "",
        None,
        "",
        "bearer",
        Vec::new(),
    )
}

/// Общее тело записи: им пользуются и команда, и выдача с сайта.
fn save_account(
    app: &tauri::AppHandle,
    slug: &str,
    label: &str,
    fields: BTreeMap<String, String>,
    source: &str,
    secret_version: Option<i64>,
    ttl_sec: Option<i64>,
    base_url: &str,
    owner: &str,
    task_id: Option<&str>,
    account_id: &str,
    auth_scheme: &str,
    api_origins: Vec<String>,
) -> Result<VaultAccountMeta, String> {
    let slug = validate_slug(slug)?;
    let label = validate_label(label)?;
    let task_id = task_id.map(validate_task_id).transpose()?;
    if source == "local" && task_id.is_some() {
        return Err("локальную учётку нельзя привязать к задаче".into());
    }
    if fields.is_empty() {
        return Err("не задано ни одного поля секрета".into());
    }
    if fields.values().any(|v| v.trim().is_empty()) {
        return Err("пустое значение поля секрета".into());
    }

    let source = match source {
        "local" => "local",
        "site" => "site",
        other => return Err(format!("неизвестный source '{}': local | site", other)),
    };

    let blob = serde_json::to_string(&fields).map_err(|e| format!("сериализация: {}", e))?;
    if blob.len() > MAX_SECRET_BYTES {
        return Err(format!(
            "секрет {} байт — больше потолка хранилища учётных данных ({})",
            blob.len(),
            MAX_SECRET_BYTES
        ));
    }

    let now = now_sec();
    let expires_at = if source == "site" {
        // Копия без срока = вечная копия, отзыв перестаёт работать. Дефолт — час,
        // ровно как presign: короткий срок, который всегда можно продлить запросом.
        Some(now + ttl_sec.filter(|t| *t > 0).unwrap_or(3600))
    } else {
        None
    };

    // Секрет — первым: если запись не удастся, метаданные не должны обещать учётку,
    // которой нет. Куда именно — решает источник: выданный сайтом ключ в связку не
    // кладём вовсе (см. шапку модуля).
    let addr = scoped_address(&slug, &label, task_id.as_deref());
    if source == "site" {
        site_put(addr, fields.clone());
    } else {
        os_store::put(&addr, &blob)?;
    }

    let entry = VaultAccountMeta {
        slug: slug.clone(),
        label: label.clone(),
        source: source.to_string(),
        hint: make_hint(&fields),
        secret_version: secret_version.unwrap_or(0),
        expires_at,
        updated_at: now,
        // Запись только что приехала (или её только что завели руками) — она свежая
        // по определению, что бы ни лежало на этом месте раньше.
        stale: false,
        expired: false,
        loaded: true,
        base_url: base_url.trim().to_string(),
        owner: owner.to_string(),
        has_secret: true,
        task_id,
        account_id: account_id.to_string(),
        auth_scheme: if auth_scheme.trim().is_empty() {
            default_auth_scheme()
        } else {
            auth_scheme.trim().to_string()
        },
        api_origins,
    };

    let path = meta_file(app)?;
    let mut list = read_meta(&path);
    upsert_meta(&mut list, entry.clone());
    write_meta(&path, &list)?;
    Ok(entry)
}

/// Пометить копии, выданные сайтом, несвежими. Возвращает число помеченных.
///
/// Зовётся демоном, когда ревизия сейфа на сайте изменилась. Не команда: это
/// внутренняя реакция на пульс, из renderer её дёргать незачем.
pub fn mark_site_stale(app: &tauri::AppHandle) -> Result<usize, String> {
    let path = meta_file(app)?;
    let mut list = read_meta(&path);
    let mut n = 0usize;
    for m in list.iter_mut() {
        if m.source == "site" && !m.stale {
            m.stale = true;
            n += 1;
        }
    }
    if n > 0 {
        write_meta(&path, &list)?;
    }
    Ok(n)
}

/// Что мы готовы подтвердить сайту как актуальное: `слаг/метка` → пара.
///
/// Ключ с меткой, потому что по одному сервису мы держим несколько учёток, и без
/// метки вторая затирала бы первую. Пара, а не версия: нумерация у каждой учётки
/// своя, и `v3` у `main` совпал бы с `v3` у `test`.
///
/// Несвежие и протухшие сюда не попадают намеренно: подтвердив такую версию, мы
/// получили бы в ответ `fresh` и остались бы с копией, которую сами же считаем
/// сомнительной. Ноль тоже не подтверждаем — у сайта версии начинаются с единицы.
fn known_keys(
    list: &[VaultAccountMeta],
    now: i64,
    task_id: Option<&str>,
) -> BTreeMap<String, crate::storage::types::VendorKnownKey> {
    let mut out = BTreeMap::new();
    for m in list {
        if m.source != "site"
            || m.stale
            || m.secret_version <= 0
            || !m.has_secret
            || m.task_id.as_deref() != task_id
        {
            continue;
        }
        // Секрет живёт в памяти процесса: после перезапуска метаданные с версией на
        // диске есть, а ключа нет. Подтверди мы такую версию — сайт ответил бы
        // «актуально», и мы остались бы с меткой без ключа.
        if !site_loaded(&scoped_address(&m.slug, &m.label, m.task_id.as_deref())) {
            continue;
        }
        if matches!(m.expires_at, Some(exp) if exp <= now) {
            continue;
        }
        out.insert(
            format!("{}/{}", m.slug, m.label),
            crate::storage::types::VendorKnownKey {
                account: m.label.clone(),
                account_id: m.account_id.clone(),
                version: m.secret_version,
            },
        );
    }
    out
}

/// Кандидаты в строгом порядке: копия задачи → отладочная копия → связка ОС.
fn account_candidates(
    list: &[VaultAccountMeta],
    slug: &str,
    label: &str,
    task_id: Option<&str>,
) -> Vec<VaultAccountMeta> {
    let mut out = Vec::new();
    if let Some(id) = task_id {
        out.extend(
            list.iter()
                .filter(|m| {
                    m.slug == slug
                        && m.label == label
                        && m.source == "site"
                        && m.task_id.as_deref() == Some(id)
                })
                .cloned(),
        );
    }
    out.extend(
        list.iter()
            .filter(|m| {
                m.slug == slug && m.label == label && m.source == "site" && m.task_id.is_none()
            })
            .cloned(),
    );
    out.extend(
        list.iter()
            .filter(|m| m.slug == slug && m.label == label && m.source == "local")
            .cloned(),
    );
    out
}

/// Метаданные и поля секрета. `None` у полей — законная учётка без авторизации.
fn resolve_account(
    list: &[VaultAccountMeta],
    slug: &str,
    label: &str,
    task_id: Option<&str>,
) -> Result<(VaultAccountMeta, Option<BTreeMap<String, String>>), String> {
    let candidates = account_candidates(list, slug, label, task_id);
    for meta in candidates {
        if matches!(meta.expires_at, Some(exp) if exp <= now_sec()) {
            if meta.source == "site" {
                site_forget(&scoped_address(
                    &meta.slug,
                    &meta.label,
                    meta.task_id.as_deref(),
                ));
            }
            continue;
        }
        if !meta.has_secret {
            return Ok((meta, None));
        }
        if meta.source == "site" {
            let addr = scoped_address(&meta.slug, &meta.label, meta.task_id.as_deref());
            if let Some(fields) = site_get(&addr) {
                return Ok((meta, Some(fields)));
            }
            // Копия не загружена (например, после перезапуска) — пробуем следующий источник.
            continue;
        }
        let blob = os_store::get(&address(&meta.slug, &meta.label))?.ok_or_else(|| {
            format!(
                "учётка '{}' ({}) есть в списке, но секрета в хранилище ОС нет",
                label, slug
            )
        })?;
        let fields =
            serde_json::from_str(&blob).map_err(|e| format!("секрет учётки не разобран: {}", e))?;
        return Ok((meta, Some(fields)));
    }
    Err(format!(
        "нет доступной учётки '{}' для сервиса '{}'",
        label, slug
    ))
}

/// Достать поля секрета — только в момент вызова вендора.
#[tauri::command]
#[specta::specta]
pub fn vault_get_secret(
    app: tauri::AppHandle,
    slug: String,
    label: String,
    task_id: Option<String>,
) -> Result<BTreeMap<String, String>, String> {
    let slug = validate_slug(&slug)?;
    let label = validate_label(&label)?;
    let task_id = task_id.as_deref().map(validate_task_id).transpose()?;
    let list = read_meta(&meta_file(&app)?);
    let (_, fields) = resolve_account(&list, &slug, &label, task_id.as_deref())?;
    fields.ok_or_else(|| format!("у учётки '{}' ({}) ключа нет", label, slug))
}

/// Удалить учётку целиком, включая все её копии под задачи. `false` — такой не было.
#[tauri::command]
#[specta::specta]
pub fn vault_delete(app: tauri::AppHandle, slug: String, label: String) -> Result<bool, String> {
    let slug = validate_slug(&slug)?;
    let label = validate_label(&label)?;
    let path = meta_file(&app)?;
    let mut list = read_meta(&path);
    for m in list
        .iter()
        .filter(|m| m.slug == slug && m.label == label && m.source == "site")
    {
        site_forget(&scoped_address(&m.slug, &m.label, m.task_id.as_deref()));
    }
    // На всякий случай чистим прежний беззадачный адрес даже при потерянных метаданных.
    site_forget(&address(&slug, &label));
    os_store::delete(&address(&slug, &label))?;
    let before = list.len();
    list.retain(|m| !(m.slug == slug && m.label == label));
    let removed = list.len() != before;
    if removed {
        write_meta(&path, &list)?;
    }
    Ok(removed)
}

/// Стереть память ключей одной задачи. Локальные и отладочные копии не трогаем.
fn forget_task_in_list(list: &mut Vec<VaultAccountMeta>, task_id: &str) -> usize {
    let mut removed = 0;
    list.retain(|m| {
        let mine = m.source == "site" && m.task_id.as_deref() == Some(task_id);
        if mine {
            site_forget(&scoped_address(&m.slug, &m.label, m.task_id.as_deref()));
            removed += 1;
        }
        !mine
    });
    removed
}

/// Зовётся воркером в `finally` при done/error/released: ключ не переживает задачу.
#[tauri::command]
#[specta::specta]
pub fn vault_forget_task(app: tauri::AppHandle, task_id: String) -> Result<usize, String> {
    let task_id = validate_task_id(&task_id)?;
    let path = meta_file(&app)?;
    let mut list = read_meta(&path);
    let removed = forget_task_in_list(&mut list, &task_id);
    if removed > 0 {
        write_meta(&path, &list)?;
    }
    Ok(removed)
}

// ─── Запрос к сервису с ключом, не покидающим Rust ───────────────────────────

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VaultServiceBodyFile {
    pub path: String,
    #[serde(default)]
    pub content_type: Option<String>,
    /// Задано — multipart/form-data с этим именем поля; иначе файл — всё тело.
    #[serde(default)]
    pub field: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VaultServiceRequest {
    #[serde(default)]
    pub task_id: Option<String>,
    pub slug: String,
    /// Метка из поля плагина `services:<слаг>`.
    pub label: String,
    #[serde(default)]
    pub method: Option<String>,
    pub path: String,
    #[serde(default)]
    pub query: BTreeMap<String, serde_json::Value>,
    #[serde(default)]
    pub json: Option<serde_json::Value>,
    #[serde(default)]
    pub body_file: Option<VaultServiceBodyFile>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// Канонические пути входов и tmp; заполняет JS-хозяин, не сам плагин.
    #[serde(default)]
    pub allowed_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VaultServiceResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub json: Option<serde_json::Value>,
    pub text: Option<String>,
}

const SERVICE_RESPONSE_MAX_BYTES: usize = 20 * 1024 * 1024;
const SERVICE_REQUEST_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

#[derive(Debug, Clone)]
enum AuthScheme {
    Bearer,
    Header(String),
    Query(String),
}

fn parse_auth_scheme(raw: &str) -> AuthScheme {
    let text = raw.trim();
    if let Some(name) = text.strip_prefix("header:") {
        if !name.is_empty()
            && name.len() <= 64
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        {
            return AuthScheme::Header(name.to_string());
        }
    }
    if let Some(name) = text.strip_prefix("query:") {
        if !name.is_empty()
            && name.len() <= 64
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
        {
            return AuthScheme::Query(name.to_string());
        }
    }
    AuthScheme::Bearer
}

fn origin_of(url: &url::Url) -> String {
    match (url.host_str(), url.port_or_known_default()) {
        (Some(host), Some(port)) => format!("{}://{}:{}", url.scheme(), host, port),
        _ => String::new(),
    }
}

/// URL запроса и список секретов для очистки ответа. Проверка источника идёт до запроса.
fn service_url(meta: &VaultAccountMeta, req: &VaultServiceRequest) -> Result<url::Url, String> {
    if req.path.trim().is_empty() || req.path.len() > 2000 {
        return Err("services.request: нет пути".into());
    }
    let mut origins = Vec::new();
    for raw in &meta.api_origins {
        if let Ok(url) = url::Url::parse(raw) {
            if matches!(url.scheme(), "http" | "https") {
                let origin = origin_of(&url);
                if !origin.is_empty() && !origins.contains(&origin) {
                    origins.push(origin);
                }
            }
        }
    }
    let base = if meta.base_url.trim().is_empty() {
        None
    } else {
        Some(
            url::Url::parse(meta.base_url.trim())
                .map_err(|_| "services.request: неверный base_url учётки".to_string())?,
        )
    };
    if origins.is_empty() {
        if let Some(base) = &base {
            if matches!(base.scheme(), "http" | "https") {
                let origin = origin_of(base);
                if !origin.is_empty() {
                    origins.push(origin);
                }
            }
        }
    }
    if origins.is_empty() {
        return Err("services.request: у сервиса не заданы разрешённые адреса".into());
    }
    let mut url = if req.path.starts_with('/') {
        let base_url = match &base {
            Some(base) if origins.contains(&origin_of(base)) => {
                meta.base_url.trim().trim_end_matches('/').to_string()
            }
            _ => origins[0].clone(),
        };
        url::Url::parse(&format!("{}{}", base_url, req.path))
            .map_err(|_| "services.request: неверный путь".to_string())?
    } else {
        url::Url::parse(req.path.trim())
            .map_err(|_| "services.request: полный адрес или путь, начинающийся с /".to_string())?
    };
    if !matches!(url.scheme(), "http" | "https") || !origins.contains(&origin_of(&url)) {
        return Err(format!(
            "services.request: адрес {} не разрешён для этого сервиса",
            origin_of(&url)
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("services.request: адрес с логином не разрешён".into());
    }
    url.set_fragment(None);
    for (key, value) in &req.query {
        let scalar = match value {
            serde_json::Value::String(v) => Some(v.clone()),
            serde_json::Value::Number(v) => Some(v.to_string()),
            serde_json::Value::Bool(v) => Some(v.to_string()),
            _ => None,
        };
        if let Some(value) = scalar {
            url.query_pairs_mut().append_pair(key, &value);
        }
    }
    Ok(url)
}

/// Одно значение ключа: у HeyGen это `secret`, у ручной учётки обычно `apiKey`.
fn auth_value(fields: &BTreeMap<String, String>) -> Result<&str, String> {
    if fields.len() == 1 {
        return fields
            .values()
            .next()
            .map(String::as_str)
            .ok_or_else(|| "пустой секрет".into());
    }
    for key in ["secret", "apiKey", "api_key", "token", "authorization"] {
        if let Some(value) = fields.get(key) {
            return Ok(value);
        }
    }
    Err("у учётки несколько полей; какое является ключом сервиса, неизвестно".into())
}

/// Тело файла — только вход или tmp. Канонизация закрывает `..` и symlink.
fn allowed_body_file(path: &str, allowed: &[String]) -> Result<PathBuf, String> {
    let file = std::fs::canonicalize(path)
        .map_err(|_| "services.request: bodyFile не найден".to_string())?;
    if !file.is_file() {
        return Err("services.request: bodyFile не файл".into());
    }
    for root in allowed {
        let Ok(root) = std::fs::canonicalize(root) else {
            continue;
        };
        if file == root || (root.is_dir() && file.starts_with(&root)) {
            return Ok(file);
        }
    }
    Err("services.request: bodyFile вне входов и временной папки".into())
}

fn scrub_service_text(mut text: String, fields: Option<&BTreeMap<String, String>>) -> String {
    if let Some(fields) = fields {
        for secret in fields.values().filter(|v| v.chars().count() >= 4) {
            text = text.replace(secret, "[ключ]");
        }
    }
    text
}

fn service_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::Client::builder()
        .user_agent("fs-manager-tauri")
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(SERVICE_REQUEST_TIMEOUT)
        // Редирект с ключом запрещён: другой источник не проходил бы проверку.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("services.request: HTTP-клиент: {e}"))?;
    Ok(CLIENT.get_or_init(|| client))
}
async fn perform_service_request(
    list: &[VaultAccountMeta],
    req: VaultServiceRequest,
) -> Result<VaultServiceResponse, String> {
    let slug = validate_slug(&req.slug)?;
    let label = validate_label(&req.label)?;
    let task_id = req.task_id.as_deref().map(validate_task_id).transpose()?;
    let (meta, fields) = resolve_account(list, &slug, &label, task_id.as_deref())?;
    let mut url = service_url(&meta, &req)?;
    let scheme = parse_auth_scheme(&meta.auth_scheme);
    let secret = fields.as_ref().map(auth_value).transpose()?;
    let secrets = fields.clone();

    let method = req
        .method
        .as_deref()
        .unwrap_or_else(|| {
            if req.json.is_some() || req.body_file.is_some() {
                "POST"
            } else {
                "GET"
            }
        })
        .to_ascii_uppercase();
    let method = match method.as_str() {
        "GET" | "POST" | "PUT" | "PATCH" | "DELETE" => {
            reqwest::Method::from_bytes(method.as_bytes()).unwrap()
        }
        _ => return Err("services.request: неизвестный метод".into()),
    };
    if let (AuthScheme::Query(name), Some(secret)) = (&scheme, secret) {
        // Плагин не может навязать своё значение параметра ключа: выкидываем его и из
        // исходного URL, и из req.query, затем добавляем настоящий секрет ровно один раз.
        let pairs: Vec<(String, String)> = url
            .query_pairs()
            .into_owned()
            .filter(|(key, _)| key != name)
            .collect();
        url.set_query(None);
        for (key, value) in pairs {
            url.query_pairs_mut().append_pair(&key, &value);
        }
        url.query_pairs_mut().append_pair(name, secret);
    }
    let mut call = service_http_client()?
        .request(method, url.clone())
        .timeout(SERVICE_REQUEST_TIMEOUT);
    let mut banned = vec![
        "authorization",
        "proxy-authorization",
        "cookie",
        "host",
        "content-length",
        "connection",
        "transfer-encoding",
    ];
    if let AuthScheme::Header(name) = &scheme {
        banned.push(name.as_str());
    }
    for (name, value) in &req.headers {
        let lower = name.to_ascii_lowercase();
        if banned.iter().any(|b| lower == b.to_ascii_lowercase())
            || name.is_empty()
            || name.len() > 64
            || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            || value.len() > 2000
            || value.contains(['\r', '\n'])
        {
            continue;
        }
        call = call.header(name, value);
    }
    if let Some(secret) = secret {
        match &scheme {
            AuthScheme::Bearer => call = call.bearer_auth(secret),
            AuthScheme::Header(name) => call = call.header(name, secret),
            AuthScheme::Query(_) => {}
        }
    }

    if req.json.is_some() && req.body_file.is_some() {
        return Err("services.request: json и bodyFile вместо друг друга".into());
    }
    if let Some(file) = &req.body_file {
        let path = allowed_body_file(&file.path, &req.allowed_paths)?;
        let handle = tokio::fs::File::open(&path)
            .await
            .map_err(|e| format!("services.request: не открыть bodyFile: {e}"))?;
        let size = handle.metadata().await.map_err(|e| e.to_string())?.len();
        let body = reqwest::Body::wrap_stream(tokio_util::io::ReaderStream::new(handle));
        if let Some(field) = file.field.as_deref().filter(|v| !v.is_empty()) {
            let name = file
                .name
                .clone()
                .or_else(|| path.file_name().map(|n| n.to_string_lossy().to_string()))
                .unwrap_or_else(|| "file".into());
            let mime = file
                .content_type
                .as_deref()
                .unwrap_or("application/octet-stream");
            let part = reqwest::multipart::Part::stream_with_length(body, size)
                .file_name(name)
                .mime_str(mime)
                .map_err(|e| format!("services.request: MIME: {e}"))?;
            call = call.multipart(reqwest::multipart::Form::new().part(field.to_string(), part));
        } else {
            call = call
                .header(
                    "Content-Type",
                    file.content_type
                        .as_deref()
                        .unwrap_or("application/octet-stream"),
                )
                .header("Content-Length", size)
                .body(body);
        }
    } else if let Some(json) = &req.json {
        call = call.json(json);
    }

    let response = call.send().await.map_err(|e| {
        scrub_service_text(
            format!("services.request: {}", e.without_url()),
            secrets.as_ref(),
        )
    })?;
    let status = response.status().as_u16();
    let mut headers = BTreeMap::new();
    for (name, value) in response.headers() {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "content-type"
                | "content-length"
                | "retry-after"
                | "location"
                | "etag"
                | "x-request-id"
                | "x-heygen-request-id"
        ) || lower.starts_with("x-ratelimit-")
        {
            if let Ok(value) = value.to_str() {
                headers.insert(
                    lower,
                    scrub_service_text(value.to_string(), secrets.as_ref()),
                );
            }
        }
    }
    if response
        .content_length()
        .is_some_and(|n| n > SERVICE_RESPONSE_MAX_BYTES as u64)
    {
        return Err("services.request: ответ больше 20 МиБ".into());
    }
    let mut response = response;
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("services.request: чтение ответа: {}", e.without_url()))?
    {
        if bytes.len() + chunk.len() > SERVICE_RESPONSE_MAX_BYTES {
            return Err("services.request: ответ больше 20 МиБ".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = scrub_service_text(
        String::from_utf8_lossy(&bytes).into_owned(),
        secrets.as_ref(),
    );
    let json = if text.trim().is_empty() {
        None
    } else {
        serde_json::from_str(&text).ok()
    };
    Ok(VaultServiceResponse {
        status,
        headers,
        text: if json.is_none() && !text.is_empty() {
            Some(text)
        } else {
            None
        },
        json,
    })
}

/// Запрос плагина к сервису: ключ подставляется здесь и в ответ IPC не попадает.
#[tauri::command]
#[specta::specta]
pub async fn vault_service_request(
    app: tauri::AppHandle,
    req: VaultServiceRequest,
) -> Result<VaultServiceResponse, String> {
    let list = read_meta(&meta_file(&app)?);
    perform_service_request(&list, req).await
}

// ─── Обмен с сайтом ──────────────────────────────────────────────────────────

/// Сходить на сайт за ключами нужных сервисов и положить их в сейф.
///
/// Звать ПЕРЕД задачей и только по тем сервисам, которые ей нужны, — не весь сейф
/// (§3 контракта). Запрос дешёвый: в `known` уходят версии, которые у нас уже есть,
/// и на совпадении секрет по сети не едет вовсе.
///
/// Секрет в renderer не возвращается ни в каком виде: сюда приезжает ответ сайта,
/// здесь же он кладётся в сейф, наружу уходит только отчёт «что с чем случилось».
#[tauri::command]
#[specta::specta]
pub async fn vault_sync_from_site(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::storage::StorageService>,
    services: Vec<String>,
    task_id: Option<String>,
    team_id: Option<String>,
) -> Result<VaultSyncReport, String> {
    let mut slugs = Vec::with_capacity(services.len());
    for s in &services {
        slugs.push(validate_slug(s)?);
    }
    slugs.sort();
    slugs.dedup();
    if slugs.is_empty() {
        return Ok(VaultSyncReport::default());
    }
    let task_id = task_id.as_deref().map(validate_task_id).transpose()?;
    let team_id = team_id.and_then(|id| {
        let id = id.trim().to_string();
        if id.is_empty() {
            None
        } else {
            Some(id)
        }
    });
    if task_id.is_some() && team_id.is_some() {
        return Err("team_id выбирается только для отладки без задачи".into());
    }

    let path = meta_file(&app)?;
    // Под задачей свежесть считается только по копиям ЭТОЙ задачи: чужая метка/версия
    // не должна дать сайту основание ответить fresh и оставить нас без её ключа.
    let known = known_keys(&read_meta(&path), now_sec(), task_id.as_deref());
    let resp = state
        .vault_keys(&slugs, &known, task_id.as_deref(), team_id.as_deref())
        .await?;

    let mut issued = Vec::new();
    for key in &resp.keys {
        let service = resp.services.iter().find(|e| e.slug == key.slug);
        let account = service.and_then(|e| e.accounts.iter().find(|a| a.label == key.account));
        let base_url = account
            .map(|a| a.base_url.clone())
            .unwrap_or_else(|| service.map(|e| e.base_url.clone()).unwrap_or_default());
        let owner = account.map(|a| a.owner.clone()).unwrap_or_default();
        let account_id = if key.account_id.is_empty() {
            account.map(|a| a.account_id.clone()).unwrap_or_default()
        } else {
            key.account_id.clone()
        };
        save_account(
            &app,
            &key.slug,
            &key.account,
            key.fields.clone(),
            "site",
            Some(key.version),
            Some(key.ttl_sec),
            &base_url,
            &owner,
            task_id.as_deref(),
            &account_id,
            service.map(|e| e.auth_scheme.as_str()).unwrap_or("bearer"),
            service.map(|e| e.api_origins.clone()).unwrap_or_default(),
        )?;
        issued.push(VaultSyncedAccount {
            slug: key.slug.clone(),
            label: key.account.clone(),
        });
    }

    let mut list = read_meta(&path);
    let mut dirty = false;
    // Схема и источники — не секрет, но нужны при каждом запросе, включая fresh.
    for e in &resp.services {
        for a in &e.accounts {
            let found = list.iter_mut().find(|m| {
                m.slug == e.slug && m.label == a.label && m.source == "site" && m.task_id == task_id
            });
            match found {
                Some(m) => {
                    let changed = m.base_url != a.base_url
                        || m.owner != a.owner
                        || m.has_secret != a.has_secret
                        || m.account_id != a.account_id
                        || m.auth_scheme != e.auth_scheme
                        || m.api_origins != e.api_origins;
                    if changed {
                        m.base_url = a.base_url.clone();
                        m.owner = a.owner.clone();
                        m.has_secret = a.has_secret;
                        m.account_id = a.account_id.clone();
                        m.auth_scheme = e.auth_scheme.clone();
                        m.api_origins = e.api_origins.clone();
                        dirty = true;
                    }
                }
                None if !a.has_secret => {
                    list.push(VaultAccountMeta {
                        slug: e.slug.clone(),
                        label: a.label.clone(),
                        source: "site".into(),
                        hint: "—".into(),
                        secret_version: 0,
                        expires_at: None,
                        updated_at: now_sec(),
                        stale: false,
                        expired: false,
                        loaded: true,
                        base_url: a.base_url.clone(),
                        owner: a.owner.clone(),
                        has_secret: false,
                        task_id: task_id.clone(),
                        account_id: a.account_id.clone(),
                        auth_scheme: e.auth_scheme.clone(),
                        api_origins: e.api_origins.clone(),
                    });
                    dirty = true;
                }
                None => {}
            }
        }
    }

    // Отзыв ограничен областью запроса: синхронизация одной задачи не стирает копии
    // другой задачи или другой отладочной команды, а один сервис — остальные сервисы.
    let mut revoked = Vec::new();
    list.retain(|m| {
        let in_scope = m.source == "site" && m.task_id == task_id && slugs.contains(&m.slug);
        if !in_scope {
            return true;
        }
        let gone = resp.unavailable.contains(&m.slug)
            || resp
                .services
                .iter()
                .find(|e| e.slug == m.slug)
                .map(|e| !e.accounts.iter().any(|a| a.label == m.label))
                .unwrap_or(false);
        if gone {
            site_forget(&scoped_address(&m.slug, &m.label, m.task_id.as_deref()));
            revoked.push(VaultSyncedAccount {
                slug: m.slug.clone(),
                label: m.label.clone(),
            });
        }
        !gone
    });
    if !revoked.is_empty() {
        dirty = true;
    }
    if dirty {
        write_meta(&path, &list)?;
    }

    Ok(VaultSyncReport {
        issued,
        fresh: resp
            .fresh
            .iter()
            .map(|f| VaultSyncedAccount {
                slug: f.slug.clone(),
                label: f.account.clone(),
            })
            .collect(),
        unavailable: resp.unavailable.clone(),
        revoked,
        services: resp.services.clone(),
        teams: resp.teams.clone(),
        site_keys_allowed: resp.site_keys_allowed,
        vault_revision: resp.vault_revision,
    })
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingUsageReport {
    #[serde(default)]
    task_id: Option<String>,
    #[serde(default)]
    run_id: Option<String>,
    #[serde(default)]
    entries: Vec<crate::storage::types::VendorUsageEntry>,
    #[serde(default)]
    jobs: Vec<crate::storage::types::VendorUsageJob>,
}

fn pending_usage_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?
        .join("vault");
    fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all: {}", e))?;
    Ok(dir.join("pending-usage.json"))
}

fn read_pending_usage(path: &PathBuf) -> Result<Vec<PendingUsageReport>, String> {
    match fs::read_to_string(path) {
        Ok(text) => {
            serde_json::from_str(&text).map_err(|e| format!("pending-usage.json не разобран: {e}"))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(format!("pending-usage.json не прочитан: {e}")),
    }
}

fn write_pending_usage(path: &PathBuf, reports: &[PendingUsageReport]) -> Result<(), String> {
    if reports.is_empty() {
        if path.exists() {
            fs::remove_file(path).map_err(|e| format!("pending-usage.json не удалён: {e}"))?;
        }
        return Ok(());
    }
    let text = serde_json::to_string_pretty(reports).map_err(|e| e.to_string())?;
    super::fs_commands::write_atomic(path, text.as_bytes())
}

fn enqueue_pending(path: &PathBuf, report: PendingUsageReport) -> Result<(), String> {
    let mut reports = read_pending_usage(path)?;
    if !reports.contains(&report) {
        reports.push(report);
        write_pending_usage(path, &reports)?;
    }
    Ok(())
}

fn pending_usage_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// Отправка очереди с подменяемым транспортом — так тест проверяет и обрыв, и восстановление.
async fn flush_pending_with<'a, F>(path: &PathBuf, mut send: F) -> Result<usize, String>
where
    F: FnMut(
        PendingUsageReport,
    ) -> futures_util::future::BoxFuture<
        'a,
        Result<crate::storage::types::VendorUsageResult, String>,
    >,
{
    let reports = read_pending_usage(path)?;
    let mut left = Vec::new();
    let mut sent = 0;
    for report in reports {
        match send(report.clone()).await {
            Ok(result) if result.unpriced.is_empty() && result.no_rate.is_empty() => sent += 1,
            Ok(_) | Err(_) => left.push(report),
        }
    }
    write_pending_usage(path, &left)?;
    Ok(sent)
}

/// Повтор недошедших отчётов на пульсе демона. Секретов в файле нет: только id и номера работ.
pub async fn flush_pending_usage(
    app: &tauri::AppHandle,
    state: &crate::storage::StorageService,
) -> Result<usize, String> {
    let _guard = pending_usage_lock().lock().await;
    let path = pending_usage_file(app)?;
    flush_pending_with(&path, |report| {
        Box::pin(async move {
            state
                .vault_usage(
                    report.task_id.as_deref(),
                    report.run_id.as_deref(),
                    &report.entries,
                    &report.jobs,
                )
                .await
        })
    })
    .await
}

/// Отправить потребление сайту — в единицах и номерах работ, не в деньгах.
/// Сбой сети и временно отсутствующий прайс сохраняются в `pending-usage.json`.
#[tauri::command]
#[specta::specta]
pub async fn vault_report_usage(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::storage::StorageService>,
    task_id: Option<String>,
    run_id: Option<String>,
    entries: Vec<crate::storage::types::VendorUsageEntry>,
    jobs: Vec<crate::storage::types::VendorUsageJob>,
) -> Result<crate::storage::types::VendorUsageResult, String> {
    if entries.is_empty() && jobs.is_empty() {
        return Err("нечего отправлять: список потребления и работ пуст".into());
    }
    if (task_id.is_some() && run_id.is_some()) || (task_id.is_none() && run_id.is_none()) {
        return Err("нужен ровно один идентификатор: taskId или runId".into());
    }
    let report = PendingUsageReport {
        task_id,
        run_id,
        entries,
        jobs,
    };
    let sent = state
        .vault_usage(
            report.task_id.as_deref(),
            report.run_id.as_deref(),
            &report.entries,
            &report.jobs,
        )
        .await;
    match sent {
        Ok(result) => {
            if !result.unpriced.is_empty() || !result.no_rate.is_empty() {
                let _guard = pending_usage_lock().lock().await;
                enqueue_pending(&pending_usage_file(&app)?, report)?;
            }
            Ok(result)
        }
        Err(error) => {
            let _guard = pending_usage_lock().lock().await;
            enqueue_pending(&pending_usage_file(&app)?, report)
                .map_err(|save| format!("{error}; отчёт не сохранён для повтора: {save}"))?;
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one_field() -> BTreeMap<String, String> {
        [("secret".to_string(), "x".to_string())]
            .into_iter()
            .collect()
    }

    fn f(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn слаг_только_kebab() {
        assert_eq!(validate_slug(" Eleven-Labs ").unwrap(), "eleven-labs");
        assert!(validate_slug("eleven/labs").is_err());
        assert!(validate_slug("eleven labs").is_err());
        assert!(validate_slug("").is_err());
    }

    #[test]
    fn слаг_без_слеша_чтобы_адрес_не_схлопнулся() {
        // `a/b` + `c` и `a` + `b/c` дали бы один адрес в хранилище ОС.
        assert!(validate_slug("a/b").is_err());
        assert_eq!(address("a", "b/c"), "a/b/c");
    }

    #[test]
    fn метка_обрезается_и_не_пускает_управляющие() {
        assert_eq!(validate_label("  мой ключ 1 ").unwrap(), "мой ключ 1");
        assert!(validate_label("плохая\nметка").is_err());
        assert!(validate_label("   ").is_err());
    }

    #[test]
    fn подсказка_по_самому_длинному_полю() {
        // client_id первый по алфавиту, но узнают ключ по хвосту секрета.
        let hint = make_hint(&f(&[
            ("client_id", "123.apps"),
            ("client_secret", "GOCSPX-ab4f21"),
        ]));
        assert_eq!(hint, "••••4f21");
    }

    #[test]
    fn подсказка_не_течёт_на_коротком_значении() {
        assert_eq!(make_hint(&f(&[("apiKey", "ab")])), "••••");
        assert_eq!(make_hint(&BTreeMap::new()), "••••");
    }

    #[test]
    fn upsert_по_паре_слаг_метка() {
        let mut list = vec![];
        let mk = |slug: &str, label: &str, hint: &str| VaultAccountMeta {
            slug: slug.into(),
            label: label.into(),
            source: "local".into(),
            hint: hint.into(),
            secret_version: 0,
            expires_at: None,
            updated_at: 0,
            stale: false,
            expired: false,
            loaded: true,
            base_url: String::new(),
            owner: String::new(),
            has_secret: true,
            task_id: None,
            account_id: String::new(),
            auth_scheme: default_auth_scheme(),
            api_origins: Vec::new(),
        };
        upsert_meta(&mut list, mk("eleven-labs", "main", "••••1111"));
        upsert_meta(&mut list, mk("eleven-labs", "test", "••••2222"));
        // тот же слаг и та же метка — замена, а не второй ряд
        upsert_meta(&mut list, mk("eleven-labs", "main", "••••3333"));
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].hint, "••••3333");
    }

    fn meta(slug: &str, label: &str, source: &str, ver: i64) -> VaultAccountMeta {
        VaultAccountMeta {
            slug: slug.into(),
            label: label.into(),
            source: source.into(),
            hint: "••••".into(),
            secret_version: ver,
            expires_at: None,
            updated_at: 0,
            stale: false,
            expired: false,
            loaded: true,
            base_url: String::new(),
            owner: String::new(),
            has_secret: true,
            task_id: None,
            account_id: String::new(),
            auth_scheme: default_auth_scheme(),
            api_origins: Vec::new(),
        }
    }

    #[test]
    fn known_подтверждает_только_годные_копии() {
        let mut stale = meta("s-stale", "main", "site", 3);
        stale.stale = true;
        let mut old = meta("s-old", "main", "site", 4);
        old.expires_at = Some(100);

        let list = vec![
            meta("s-ok", "main", "site", 7),
            stale,
            old,
            meta("s-local", "мой ключ", "local", 0),
            meta("s-zero", "main", "site", 0),
        ];

        // Секрет живёт в памяти процесса, поэтому «годная копия» — это ещё и
        // «ключ у нас на руках». Кладём только для s-ok.
        site_put(address("s-ok", "main"), one_field());

        let known = known_keys(&list, 150, None);
        assert_eq!(known.get("s-ok/main").map(|k| k.version), Some(7));
        assert_eq!(
            known.get("s-ok/main").map(|k| k.account.as_str()),
            Some("main")
        );
        // Несвежую версию подтверждать нельзя: в ответ придёт `fresh`, и мы
        // останемся с копией, которую сами считаем сомнительной.
        assert!(!known.contains_key("s-stale/main"));
        assert!(
            !known.contains_key("s-old/main"),
            "протухшая копия не подтверждается"
        );
        assert!(
            !known.contains_key("s-local/мой ключ"),
            "локальные сайту не показываем"
        );
        assert!(
            !known.contains_key("s-zero/main"),
            "у сайта версии начинаются с единицы"
        );
        assert_eq!(known.len(), 1);
        site_forget(&address("s-ok", "main"));
    }

    #[test]
    fn known_различает_учётки_одного_сервиса() {
        // Ключ с меткой, иначе вторая учётка затирала бы первую и сайт подтвердил
        // бы `test` версией от `main`.
        let list = vec![
            meta("eleven-labs", "main", "site", 7),
            meta("eleven-labs", "test", "site", 3),
        ];
        site_put(address("eleven-labs", "main"), one_field());
        site_put(address("eleven-labs", "test"), one_field());

        let known = known_keys(&list, 150, None);
        assert_eq!(known.get("eleven-labs/main").map(|k| k.version), Some(7));
        assert_eq!(known.get("eleven-labs/test").map(|k| k.version), Some(3));
        assert_eq!(known.len(), 2);

        // Перезапуск программы: метаданные с версией остались, память пуста.
        // Подтверди мы такую версию — сайт ответил бы «актуально», и мы остались бы
        // с меткой без ключа.
        site_forget(&address("eleven-labs", "test"));
        let after_restart = known_keys(&list, 150, None);
        assert_eq!(
            after_restart.len(),
            1,
            "неподгруженную версию не подтверждаем"
        );
        site_forget(&address("eleven-labs", "main"));
    }

    #[test]
    fn учётка_без_ключа_сайту_не_подтверждается() {
        // Сервис без авторизации: подтверждать нечего, версии у него нет.
        let mut no_key = meta("comfyui", "свой сервер", "site", 0);
        no_key.has_secret = false;
        assert!(known_keys(&[no_key], 150, None).is_empty());
    }

    #[test]
    fn ключ_с_сайта_живёт_в_памяти_а_не_в_связке() {
        // Смысл теста — зафиксировать развилку: у выданного сайтом ключа `loaded`
        // зависит от памяти процесса, у локального всегда true (лезть в связку ради
        // списка нельзя — это и есть запрос пароля на каждое открытие).
        let mut site = meta("comfyui", "forTest", "site", 7);
        let local = meta("comfyui", "мой", "local", 0);
        site.has_secret = true;

        let mut list = vec![site, local];
        mark_computed(&mut list, 150);
        assert!(!list[0].loaded, "секрета в памяти нет — значит не загружен");
        assert!(
            list[1].loaded,
            "локальный считаем доступным без обращения к связке"
        );

        site_put(
            address("comfyui", "forTest"),
            [("secret".to_string(), "x".to_string())]
                .into_iter()
                .collect(),
        );
        mark_computed(&mut list, 150);
        assert!(list[0].loaded, "после выдачи ключ доступен");
        site_forget(&address("comfyui", "forTest"));
    }

    #[test]
    fn протухание_считается_на_чтении() {
        let mut list = vec![
            VaultAccountMeta {
                slug: "s".into(),
                label: "старая".into(),
                source: "site".into(),
                hint: "••••".into(),
                secret_version: 7,
                expires_at: Some(100),
                updated_at: 0,
                stale: false,
                expired: false,
                loaded: true,
                base_url: String::new(),
                owner: String::new(),
                has_secret: true,
                task_id: None,
                account_id: String::new(),
                auth_scheme: default_auth_scheme(),
                api_origins: Vec::new(),
            },
            VaultAccountMeta {
                slug: "s".into(),
                label: "локальная".into(),
                source: "local".into(),
                hint: "••••".into(),
                secret_version: 0,
                expires_at: None,
                updated_at: 0,
                stale: false,
                expired: true, // прилетело из файла — должно быть пересчитано
                loaded: true,
                base_url: String::new(),
                owner: String::new(),
                has_secret: true,
                task_id: None,
                account_id: String::new(),
                auth_scheme: default_auth_scheme(),
                api_origins: Vec::new(),
            },
        ];
        mark_computed(&mut list, 150);
        assert!(list[0].expired, "site-копия со сроком в прошлом протухла");
        assert!(
            !list[1].expired,
            "у локальной срока нет — не протухает никогда"
        );
    }

    fn task_copy(task: &str, secret: &str) -> VaultAccountMeta {
        let mut m = meta("heygen", "main", "site", 1);
        m.task_id = Some(task.into());
        m.account_id = format!("account-{task}");
        m.expires_at = Some(now_sec() + 3600);
        m.base_url = "https://api.heygen.com".into();
        m.auth_scheme = "header:X-Api-Key".into();
        m.api_origins = vec![
            "https://api.heygen.com".into(),
            "https://upload.heygen.com".into(),
        ];
        site_put(
            scoped_address("heygen", "main", Some(task)),
            f(&[("secret", secret)]),
        );
        m
    }

    #[test]
    fn копии_двух_задач_не_подменяют_друг_друга() {
        let a = task_copy("task-a", "secret-a");
        let b = task_copy("task-b", "secret-b");
        let list = vec![a, b];
        let (_, first) = resolve_account(&list, "heygen", "main", Some("task-a")).unwrap();
        let (_, second) = resolve_account(&list, "heygen", "main", Some("task-b")).unwrap();
        assert_eq!(first.unwrap().get("secret").unwrap(), "secret-a");
        assert_eq!(second.unwrap().get("secret").unwrap(), "secret-b");
        let known = known_keys(&list, now_sec(), Some("task-a"));
        assert_eq!(known.len(), 1);
        assert_eq!(known["heygen/main"].account_id, "account-task-a");
        let mut left = list;
        assert_eq!(forget_task_in_list(&mut left, "task-a"), 1);
        assert!(site_get(&scoped_address("heygen", "main", Some("task-a"))).is_none());
        assert!(resolve_account(&left, "heygen", "main", Some("task-a")).is_err());
        assert!(resolve_account(&left, "heygen", "main", Some("task-b")).is_ok());
        site_forget(&scoped_address("heygen", "main", Some("task-b")));
    }

    #[test]
    fn ответ_сайта_разбирается_со_схемой_и_без_неё() {
        let with: crate::storage::types::VendorKeysResponse =
            serde_json::from_value(serde_json::json!({
                "services": [{
                    "slug": "heygen", "baseUrl": "https://api.heygen.com",
                    "authScheme": "header:X-Api-Key", "apiOrigins": ["https://upload.heygen.com"],
                    "accounts": [{"label": "main", "accountId": "a1", "hasSecret": true}]
                }],
                "teams": [{"id": "t1", "title": "Команда"}],
                "siteKeysAllowed": true
            }))
            .unwrap();
        assert_eq!(with.services[0].auth_scheme, "header:X-Api-Key");
        assert_eq!(with.services[0].api_origins, ["https://upload.heygen.com"]);
        assert_eq!(with.services[0].accounts[0].account_id, "a1");
        assert_eq!(with.teams[0].id, "t1");
        assert!(with.site_keys_allowed);
        let old: crate::storage::types::VendorKeysResponse =
            serde_json::from_value(serde_json::json!({
                "services": [{"slug": "heygen", "baseUrl": "https://api.heygen.com"}]
            }))
            .unwrap();
        assert_eq!(old.services[0].auth_scheme, "bearer");
        assert!(old.services[0].api_origins.is_empty());
        assert!(old.teams.is_empty());
    }

    #[tokio::test]
    async fn запрос_подставляет_ключ_в_rust_и_не_возвращает_его() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut data = Vec::new();
            let mut chunk = [0u8; 8192];
            loop {
                let n = socket.read(&mut chunk).await.unwrap();
                if n == 0 {
                    break;
                }
                data.extend_from_slice(&chunk[..n]);
                let text = String::from_utf8_lossy(&data).to_ascii_lowercase();
                if let Some(head) = text.find("\r\n\r\n") {
                    let length = text[..head]
                        .lines()
                        .find_map(|line| {
                            line.strip_prefix("content-length:")
                                .and_then(|v| v.trim().parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    if data.len() >= head + 4 + length {
                        break;
                    }
                }
            }
            let body = br#"{"data":{"echo":"task-secret","id":"job1"}}"#;
            socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nX-Request-Id: task-secret\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes()).await.unwrap();
            socket.write_all(body).await.unwrap();
            String::from_utf8(data).unwrap()
        });
        let root = std::env::temp_dir().join(format!(
            "vault-service-{}-{}",
            std::process::id(),
            now_sec()
        ));
        fs::create_dir_all(&root).unwrap();
        let input = root.join("in.mp4");
        fs::write(&input, b"video-bytes").unwrap();
        let origin = format!("http://127.0.0.1:{port}");
        let mut m = task_copy("task-http", "task-secret");
        m.base_url = origin.clone();
        m.api_origins = vec![origin.clone()];
        let response = perform_service_request(
            &[m],
            VaultServiceRequest {
                task_id: Some("task-http".into()),
                slug: "heygen".into(),
                label: "main".into(),
                method: Some("POST".into()),
                path: "/v3/lipsyncs".into(),
                query: BTreeMap::new(),
                json: None,
                body_file: Some(VaultServiceBodyFile {
                    path: input.to_string_lossy().into(),
                    content_type: Some("video/mp4".into()),
                    field: None,
                    name: None,
                }),
                headers: BTreeMap::new(),
                allowed_paths: vec![input.to_string_lossy().into()],
            },
        )
        .await
        .unwrap();
        let raw = server.await.unwrap();
        let lower = raw.to_ascii_lowercase();
        assert!(
            lower.contains("x-api-key: task-secret"),
            "заголовок схемы не пришёл: {lower}"
        );
        assert!(raw.ends_with("video-bytes"), "файл не ушёл телом: {raw}");
        assert_eq!(response.status, 200);
        let rendered = serde_json::to_string(&response).unwrap();
        assert!(
            !rendered.contains("task-secret"),
            "ключ вернулся в IPC: {rendered}"
        );
        assert!(rendered.contains("[ключ]"));
        assert_eq!(response.json.unwrap()["data"]["id"], "job1");
        site_forget(&scoped_address("heygen", "main", Some("task-http")));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn чужой_источник_отклоняется_до_запроса() {
        let m = task_copy("task-origin", "secret-origin");
        let err = service_url(
            &m,
            &VaultServiceRequest {
                task_id: Some("task-origin".into()),
                slug: "heygen".into(),
                label: "main".into(),
                method: None,
                path: "https://evil.example/v1".into(),
                query: BTreeMap::new(),
                json: None,
                body_file: None,
                headers: BTreeMap::new(),
                allowed_paths: Vec::new(),
            },
        )
        .unwrap_err();
        assert!(err.contains("не разрешён"));
        site_forget(&scoped_address("heygen", "main", Some("task-origin")));
    }

    #[tokio::test]
    async fn отчёт_копится_без_сети_и_уходит_после_неё() {
        let path = std::env::temp_dir().join(format!(
            "pending-usage-{}-{}.json",
            std::process::id(),
            now_sec()
        ));
        let report = PendingUsageReport {
            task_id: None,
            run_id: Some("plugin:12345678".into()),
            entries: Vec::new(),
            jobs: vec![crate::storage::types::VendorUsageJob {
                service: "heygen".into(),
                account: "main".into(),
                job: "job:1".into(),
                model: None,
                amount: Some(1.0),
                unit: Some("second".into()),
            }],
        };
        enqueue_pending(&path, report.clone()).unwrap();
        enqueue_pending(&path, report).unwrap();
        assert_eq!(read_pending_usage(&path).unwrap().len(), 1);
        let online = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let send = |_report| {
            let online = online.clone();
            Box::pin(async move {
                if online.load(std::sync::atomic::Ordering::SeqCst) {
                    Ok(crate::storage::types::VendorUsageResult::default())
                } else {
                    Err("offline".into())
                }
            })
                as futures_util::future::BoxFuture<
                    '_,
                    Result<crate::storage::types::VendorUsageResult, String>,
                >
        };
        assert_eq!(flush_pending_with(&path, send).await.unwrap(), 0);
        assert_eq!(read_pending_usage(&path).unwrap().len(), 1);
        online.store(true, std::sync::atomic::Ordering::SeqCst);
        assert_eq!(flush_pending_with(&path, send).await.unwrap(), 1);
        assert!(!path.exists());
    }
}
