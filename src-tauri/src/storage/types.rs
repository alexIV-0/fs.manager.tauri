// Типы контракта storage-бэкенда (`innovation-hub`, /api/storage/v1).
//
// Формы взяты из реального кода роутов, не из документации:
//   app/api/storage/v1/{tree,delta,presign,notify,projects,capabilities,rename,mkdir,object}/route.ts
//
// ВАЖНО про идентичность (см. ideasAndTest/R2_SYNC_PLAN.md, разделы 4–5):
//   • `id` (file_id) — СТАБИЛЕН через переименования и переносы. Это наш ключ везде.
//   • `s3_key` — НЕПРОЗРАЧНЫЙ (`{uuid}-{safeName}`), логический путь из него не выводится.
//     Локальный путь строим из `folder_path` + `name`, иначе на диске появятся папки
//     вида `a3f9c1-clip.mov`.
//   • Папки (`is_folder = true`) существуют только строками в Postgres, объекта в R2 нет.

use serde::{Deserialize, Serialize};

// ─── Capabilities ────────────────────────────────────────────────────────────

/// `GET /capabilities` — что бэкенд умеет прямо сейчас.
/// Хардкодить флаги нельзя: они меняются его релизами, а не нашими.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub api_version: i64,
    pub multipart: bool,
    pub rename: bool,
    pub copy: bool,
    pub sharing: bool,
    #[serde(default)]
    pub clients: bool,
    #[serde(default)]
    pub origin_mtime: bool,
    #[serde(default)]
    pub content_hash: bool,
}

impl Default for Capabilities {
    /// Пессимистичный дефолт: пока не спросили бэкенд — не умеем ничего.
    /// Так UI не покажет кнопку, которая упадёт.
    fn default() -> Self {
        Self {
            api_version: 1,
            multipart: false,
            rename: false,
            copy: false,
            sharing: false,
            clients: false,
            origin_mtime: false,
            content_hash: false,
        }
    }
}

// ─── Клиенты и проекты ───────────────────────────────────────────────────────

/// Клиент — верхний уровень иерархии. Живёт только в Postgres:
/// в раскладке ключей R2 его нет, поэтому переименование бесплатно.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteClient {
    pub id: String,
    pub display_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteProject {
    pub id: String,
    pub name: String,
    /// `None` — проект не привязан к клиенту (лежит в корне).
    pub client_id: Option<String>,
    /// Владелец проекта — **первый уровень зеркала**.
    ///
    /// Раскладка бакета `projects/{userId}/{projectId}/…`, то есть уровень
    /// пользователя в данных есть всегда. А вот в ответе `/projects` его пока нет
    /// (`serializeProject` не кладёт `userId`, хотя рядом им же проверяет права) —
    /// поэтому поле опциональное, и пока бэкенд молчит, владелец добывается из
    /// `s3Key` первого же файла проекта. Появится в ответе — возьмём оттуда, код
    /// менять не придётся.
    #[serde(default)]
    pub user_id: Option<String>,
    pub group_name: String,
    pub is_active: bool,
    pub is_paused: bool,
    /// Проект убран в архив на сайте — **обработку по нему запускать нельзя**.
    ///
    /// Три флага рядом, и путать их нельзя (`STORAGE_API.md`, «Processing flags»):
    /// `is_paused` — пользователь приостановил, `is_active` — legacy-зеркало
    /// `!is_paused`, `is_archived` — проект уехал в архив. Архивность живёт именно
    /// здесь, а не в `group_name`: группа отвечает только за раскладку интерфейса
    /// сайта.
    #[serde(default)]
    pub is_archived: bool,
    /// Когда заархивировали. ISO-8601; `None` — не архивный.
    #[serde(default)]
    pub archived_at: Option<String>,
    /// Имя каталога проекта в зеркале, как его назначил сайт (`TEAM_FOLDERS_DESKTOP.md`).
    ///
    /// Уже безопасно для файловой системы и уникально у владельца: `test (ivanov)`
    /// рядом с `test (smirnov)`. Старый сайт поле не шлёт — тогда каталог строится из
    /// `name`, как раньше. Имя на сайте (`name`) остаётся чистым, и в интерфейс и в
    /// описания обработки идёт именно оно, а не каталог.
    #[serde(default)]
    pub mirror_name: Option<String>,
    /// Id профиля, создавшего папку. У командной папки владелец — команда, а
    /// создатель — человек; это разные люди.
    #[serde(default)]
    pub created_by: Option<String>,
    /// Метка создателя для подписи серым рядом с именем (`ivanov`). `None` — не
    /// подписываем. Отдельным полем, а не разбором суффикса `mirror_name`: папка
    /// «Отчёт (финал)» иначе показала бы «финал» как метку.
    #[serde(default)]
    pub creator_tag: Option<String>,
    /// В каталоге проекта есть `options/options.json` — папка автоматики. От сайта:
    /// дерева проекта, в который ещё не заходили, у программы нет, и по диску
    /// нескачанный файл не увидеть. Старый сайт поле не шлёт — `false`.
    #[serde(default)]
    pub is_automation: bool,
    /// ISO-8601.
    pub updated_at: String,
}

/// Владелец проектов. Приходит из `/projects`, когда бэкенд научится отдавать; до
/// тех пор существует только как идентификатор, добытый из ключа.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUser {
    pub id: String,
    /// **Основное имя папки владельца.** Email узнаваем и уникален, в отличие от
    /// `full_name`, который бывает пустым и повторяется.
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub full_name: String,
    /// Общий вариант, если бэкенд отдаёт одно готовое имя вместо полей.
    #[serde(default)]
    pub display_name: String,
    /// Команда профиля; `None` — личный. У одного входа личный и командные
    /// профили делят почту, и по одному email их не отличить — подпись разводит
    /// совпадения (`layout.rs`). Старый бэкенд поля не шлёт — тогда `None`.
    #[serde(default)]
    pub company_title: Option<String>,
    /// То же, под новым именем. Слово «команда» точнее «компании», но сайт не может
    /// переименовать поле разом: старая программа ждёт `companyTitle`. Поэтому сайт
    /// шлёт оба, мы читаем новое первым, старое уберут позже
    /// (`innovation-hub/docs/STORAGE_CLIENT_REQUESTS.md` §17).
    #[serde(default)]
    pub team_title: Option<String>,
}

impl RemoteUser {
    /// Команда профиля: `teamTitle`, иначе `companyTitle`. Пустое = личный профиль.
    pub fn team(&self) -> Option<&str> {
        [&self.team_title, &self.company_title]
            .into_iter()
            .flatten()
            .map(|t| t.as_str())
            .find(|t| !t.trim().is_empty())
    }

    /// Чем подписывать папку. Пусто — значит про владельца известен только id.
    pub fn label(&self) -> &str {
        for candidate in [&self.email, &self.full_name, &self.display_name] {
            if !candidate.trim().is_empty() {
                return candidate;
            }
        }
        ""
    }
}

/// Ответ `GET /projects`. Под ADMIN-токеном — все клиенты и проекты,
/// под scoped-токеном — только его проект.
#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectsResponse {
    #[serde(default)]
    pub clients: Vec<RemoteClient>,
    /// Владельцы проектов. Бэкенд пока не присылает — тогда имена берём из
    /// идентификаторов, добытых из ключей.
    #[serde(default)]
    pub users: Vec<RemoteUser>,
    #[serde(default)]
    pub projects: Vec<RemoteProject>,
}

// ─── Записи дерева ───────────────────────────────────────────────────────────

/// Строка каталога: файл или логическая папка.
/// Приходит из `/tree`; поля `etag`/`content_hash`/`origin_mtime` — то, по чему
/// мы решаем «устарела ли локальная копия» (см. 6.2 плана).
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TreeEntry {
    pub id: String,
    pub project_id: String,
    /// Логический путь папки-родителя: `"IN"`, `""` — корень проекта.
    pub folder_path: String,
    /// Логическое имя. Именно оно идёт в локальный путь, НЕ `s3_key`.
    pub name: String,
    pub is_folder: bool,
    /// `None` у папок.
    pub s3_key: Option<String>,
    #[serde(default)]
    pub size_bytes: Option<i64>,
    #[serde(default)]
    pub content_type: Option<String>,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub content_hash: Option<String>,
    /// Unix seconds. Исходное время файла, если бэкенду его прислали.
    #[serde(default)]
    pub origin_mtime: Option<i64>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
    #[serde(default)]
    pub last_seq: Option<i64>,
}

/// Ответ `GET /tree`. `cursor` — с него начинаем поллинг дельт.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TreeResponse {
    #[serde(default)]
    pub entries: Vec<TreeEntry>,
    #[serde(default)]
    pub cursor: i64,
}

// ─── Журнал изменений ────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum ChangeOp {
    Put,
    Delete,
    /// Перенос: `from`/`to` несут старые и новые координаты, а `name`/`folderPath` —
    /// уже новые. Для индекса это тот же upsert, что и `Put`; отличие в том, что
    /// перечитать надо ДВЕ папки, а не одну.
    Move,
    /// Операция, которой мы не знаем. Не ошибка разбора, а осознанный вариант —
    /// см. `Deserialize` ниже.
    Unknown,
}

/// Разбор руками, а не `derive`, и это принципиально.
///
/// Бэкенд добавил в журнал `move` уже после того, как клиент был написан, и
/// `derive`-разбор уронил на нём **страницу целиком**: одно незнакомое слово
/// делало неразбираемым весь ответ `/delta`. Дальше курсор проекта вставал
/// навсегда на событии перед первым `move` — догон возвращал ошибку, демон писал
/// её в stderr раз в 30 секунд, кнопка «Обновить» молчала, а человек видел, что
/// файлы, созданные на сайте, до программы не доезжают вообще.
///
/// Поэтому неизвестная операция обязана быть ЗНАЧЕНИЕМ, а не сбоем: она станет
/// `Unknown`, `apply_delta` пометит `needs_resync`, и проект честно перечитается
/// полным `/tree`. Медленно, зато знание о проекте остаётся верным, а следующая
/// новая операция на той стороне не остановит синхронизацию снова.
impl<'de> Deserialize<'de> for ChangeOp {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let s = String::deserialize(d)?;
        Ok(match s.as_str() {
            "put" => ChangeOp::Put,
            "delete" => ChangeOp::Delete,
            "move" => ChangeOp::Move,
            other => {
                eprintln!(
                    "[storage] незнакомая операция журнала «{other}» — перечитаем проект целиком"
                );
                ChangeOp::Unknown
            }
        })
    }
}

/// Координаты записи в журнале переноса: `from` — откуда, `to` — куда.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChangeLoc {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub folder_path: Option<String>,
}

/// Событие журнала. Переименование приходит парой delete+put с ОДНИМ `file_id` —
/// значит на нашей стороне это локальное переименование, без перекачивания.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub seq: i64,
    pub op: ChangeOp,
    pub key: String,
    pub project_id: String,
    #[serde(default)]
    pub file_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub folder_path: Option<String>,
    #[serde(default)]
    pub is_folder: Option<bool>,
    /// Только у `move`: откуда переехало. Нужны, чтобы перечитать и СТАРУЮ папку —
    /// сама по себе запись после переноса о прежнем месте ничего не помнит.
    #[serde(default)]
    pub from: Option<ChangeLoc>,
    /// Только у `move`: куда переехало. Дублирует `name`/`folderPath`; берём их как
    /// запасной источник, если основные поля пусты.
    #[serde(default)]
    pub to: Option<ChangeLoc>,
    #[serde(default)]
    pub size: Option<i64>,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub content_hash: Option<String>,
    #[serde(default)]
    pub content_type: Option<String>,
    /// Unix seconds.
    #[serde(default)]
    pub event_time: Option<i64>,
}

/// Ответ `GET /delta`. Максимум 5000 событий за вызов — крутить в цикле,
/// пока `cursor` растёт. `truncated = true` → курсор старше окна хранения
/// журнала (~90 дней): выбросить локальный индекс и сделать полный `/tree`.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DeltaResponse {
    #[serde(default)]
    pub changes: Vec<Change>,
    #[serde(default)]
    pub cursor: i64,
    #[serde(default)]
    pub truncated: bool,
    /// Ревизия ОБЩИХ СЛОВАРЕЙ (типы файлов, цвета, маски). Счётчик глобальный, к
    /// проекту не относится — едет здесь, чтобы не заводить второй поллинг: демон
    /// и так дёргает `/delta` каждые 3 секунды.
    #[serde(default)]
    pub settings_revision: Option<i64>,
    /// Ревизия набора плагинов для ЭТОЙ машины (use-plugin-catalog): sha1 номера
    /// эффективного набора и выбранных сборок. Меняется — машина берёт набор
    /// `GET /plugins`. Едет попутно, по тому же приёму, что и словари.
    #[serde(default)]
    pub plugins_revision: Option<String>,
}

// ─── Общие словари (settings) ────────────────────────────────────────────────

/// Запись словаря. Поля ровно те, что синхронизируются: `id` и `inactivePath`
/// машинно-локальные и на сервер не уходят вовсе.
///
/// Идентичность — по `name`, не по `id`: у дефолтов id человекочитаемый (`video`),
/// у пользовательских — nanoid, то есть на второй машине он другой. Вся система и
/// так ссылается на тип по имени (`searchType: "video"` в графе).
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SettingsEntry {
    pub name: String,
    /// Расширения у `fileType`, сегменты маски у `pathPattern`, у остальных пуст.
    #[serde(default)]
    pub path: Vec<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub is_default: bool,
}

/// Документ словарей целиком. Домен — массив, а не объект: порядок значим
/// (`getFileTypeByExt` возвращает ПЕРВОЕ совпадение).
#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SettingsDocument {
    #[serde(default)]
    pub revision: i64,
    #[serde(default)]
    pub domains: std::collections::HashMap<String, Vec<SettingsEntry>>,
}

/// Результат записи словарей.
///
/// `conflict = true` — это НЕ ошибка транспорта, а нормальный ответ протокола
/// (HTTP 409): ревизия на сервере уехала, в `document` лежит его текущее
/// состояние, и клиент обязан слить три стороны и повторить. Поэтому 409 не
/// превращается в `StorageError`: иначе renderer не отличил бы «слей и повтори»
/// от «сеть отвалилась» и слияние не запустилось бы никогда.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPutResult {
    pub conflict: bool,
    pub document: SettingsDocument,
}

// ─── Очередь задач ───────────────────────────────────────────────────────────

/// Задача из очереди сайта (`POST /api/storage/v1/queue`, action `claim`).
///
/// Ни путей, ни ссылок здесь нет намеренно: presigned URL живёт минуты, а задача
/// может простоять в очереди часы и переретраиться завтра. В `payload` лежит
/// идентичность файла — превращает её в локальный путь машина.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QueueTask {
    pub id: String,
    pub project_id: String,
    #[serde(default)]
    pub project_name: String,
    #[serde(default)]
    pub owner_email: String,
    /// Собранный сайтом объект обработки: `processingQueue`, шаги, `description`.
    pub payload: serde_json::Value,
    /// Набор плагинов, на котором сайт собрал задачу (use-plugin-catalog): все ноды
    /// задачи разрешаются в его рамках; `None` — задача без плагинов каталога.
    #[serde(default)]
    pub plugin_set: Option<u64>,
    #[serde(default)]
    pub attempts: i64,
    #[serde(default)]
    pub max_attempts: i64,
    /// До какого момента задача числится за этой машиной.
    #[serde(default)]
    pub lease_expires_at: Option<String>,
}

/// Ответ `ping`. Кроме подтверждения связи несёт ревизию сейфа вендорских ключей.
///
/// Ревизия растёт на любую правку секретов на сайте — включая отзыв. Машина
/// сравнивает её со своей и, если разошлось, идёт за ключами заново; без этого
/// единственной защитой был бы TTL копии, и отозванный ключ жил бы на машине до
/// конца срока (`VENDOR_KEYS_CONTRACT.md` §2).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuePingResponse {
    /// `default` не для красоты: старая сборка сайта поля не пришлёт вовсе, и пульс
    /// из-за этого останавливаться не должен.
    #[serde(default)]
    pub vault_revision: i64,
}

// ─── Сейф вендорских ключей ──────────────────────────────────────────────────

/// Что у нас уже лежит по этому сервису — пара «учётка + версия».
///
/// Пара, а не одна версия: нумерация у каждой учётки своя, и `v3` у `main` совпал
/// бы с `v3` у `test`, подтвердив нам чужой ключ как актуальный.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorKnownKey {
    pub account: String,
    /// id учётки: одинаковые метка и версия у разных владельцев не подтверждают друг друга.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub account_id: String,
    pub version: i64,
}

/// Выданный сайтом ключ.
///
/// `fields` здесь — НАСТОЯЩИЙ секрет, поэтому тип не `specta::Type`: в renderer он
/// не уходит ни при каких обстоятельствах, его принимает Rust и сразу кладёт в сейф.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorKeyIssued {
    pub slug: String,
    /// id учётки для безопасного `known` при совпадающих метках разных владельцев.
    #[serde(default)]
    pub account_id: String,
    /// Метка учётки. Она же лежит в поле проекта — не секрет и не id.
    pub account: String,
    pub version: i64,
    /// Именованные поля: `apiKey`, либо `login`+`password`, либо OAuth-набор.
    /// Объектом, а не строкой — первый же вендор с парой полей сломал бы строку.
    #[serde(default)]
    pub fields: std::collections::BTreeMap<String, String>,
    /// Потолок жизни копии, а не рекомендация: истёк — спрашиваем заново.
    #[serde(default)]
    pub ttl_sec: i64,
}

/// «Эта версия у тебя актуальная» — по паре учётка + слаг.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorKeyFresh {
    pub slug: String,
    pub account: String,
}

/// Из чего состоит секрет сервиса — по этому описанию рисуется форма заведения.
#[derive(Debug, Clone, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VendorSecretField {
    /// Ключ в объекте секрета. Под ним же значение ляжет в сейф.
    pub key: String,
    /// Подпись в форме. Пусто — показываем сам ключ.
    #[serde(default)]
    pub label: String,
    /// Прятать ли ввод: логин прятать незачем, пароль — обязательно.
    #[serde(default)]
    pub secret: bool,
}

/// Учётка сервиса в каталожной части ответа. Секрета здесь нет.
#[derive(Debug, Clone, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VendorAccountEndpoint {
    pub label: String,
    /// Не секрет: нужен для привязки копии и подтверждения версии конкретного владельца.
    #[serde(default)]
    pub account_id: String,
    /// Адрес ЭТОЙ установки. У вендора с одним публичным API совпадает с
    /// сервисным; у своих, поднятых по-разному, различается — и звать надо его.
    #[serde(default)]
    pub base_url: String,
    /// `platform` — наша учётка, `client` — клиента (владельца задачи).
    #[serde(default)]
    pub owner: String,
    /// `false` — законное состояние: свой сервис рядом может не требовать ключа.
    #[serde(default)]
    pub has_secret: bool,
}

/// Каталожная часть ответа: то, что не секрет.
///
/// Приезжает ВСЕГДА, в том числе когда ключ не менялся и ответ по нему `fresh`.
/// Секрет — только при устаревшей версии, а адрес и состав учёток нужны каждый раз:
/// положи их внутрь `issued`, правка адреса без ротации ключа до машины не доехала бы.
#[derive(Debug, Clone, Default, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VendorServiceEndpoint {
    pub slug: String,
    /// Адрес сервиса. Пусто — адрес знает сама нода.
    #[serde(default)]
    pub base_url: String,
    /// `bearer`, `header:<Имя>` или `query:<имя>`; не секрет.
    #[serde(default = "default_vendor_auth_scheme")]
    pub auth_scheme: String,
    /// Разрешённые источники запросов с ключом. Пусто — только источник base_url учётки.
    #[serde(default)]
    pub api_origins: Vec<String>,
    /// Учётки, доступные этой машине: все наши плюс учётка владельца задачи,
    /// если задача названа. Чужие клиентские сюда не попадают никогда.
    #[serde(default)]
    pub accounts: Vec<VendorAccountEndpoint>,
    #[serde(default)]
    pub secret_fields: Vec<VendorSecretField>,
}

fn default_vendor_auth_scheme() -> String {
    "bearer".into()
}

/// Команда владельца машинного токена, доступная для отладки в программе.
#[derive(Debug, Clone, Deserialize, Serialize, specta::Type)]
pub struct VendorTeam {
    pub id: String,
    pub title: String,
}

/// Ответ `{action:"keys"}`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorKeysResponse {
    #[serde(default)]
    pub keys: Vec<VendorKeyIssued>,
    /// Версия совпала — секрет по сети не поехал. Это основной режим работы.
    #[serde(default)]
    pub fresh: Vec<VendorKeyFresh>,
    /// Считается по каталогу, а не по «не выдали ключ»: сервис без ключа пригоден
    /// к работе, и попади он сюда, нода сняла бы задачу, для которой всё есть.
    #[serde(default)]
    pub unavailable: Vec<String>,
    #[serde(default)]
    pub services: Vec<VendorServiceEndpoint>,
    #[serde(default)]
    pub teams: Vec<VendorTeam>,
    /// Может ли токен получать платформенные ключи (вместе с teams — показ выбора команды).
    #[serde(default)]
    pub site_keys_allowed: bool,
    #[serde(default)]
    pub vault_revision: i64,
}

/// Строка потребления: единицы, а не деньги. Цену считает сайт по своему прайсу.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VendorUsageEntry {
    pub service: String,
    /// `token` | `char` | `sec` | `image` | `run`.
    pub unit: String,
    pub units: f64,
    /// Метка учётки, которой звали вендора — та же, что пришла в выдаче.
    /// Считать «чей это расход» нам не нужно: владельца знает сайт.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

/// Работа внешнего сервиса из `ctx.services.billing` плагина v2.
///
/// Сумму узнаёт сайт по `job`; `amount`/`unit` — объём результата, а не деньги.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VendorUsageJob {
    pub service: String,
    pub account: String,
    pub job: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amount: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
}

/// Ответ `{action:"usage"}`. Разбирать обязательно: `unpriced` и `noRate` означают,
/// что строка НЕ записана — расход потерян и его надо прислать позже.
#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VendorUsageResult {
    #[serde(default)]
    pub recorded: i64,
    /// Повтор по той же тройке (задача, сервис, мера) расход не удваивает — норма,
    /// именно это делает переотправку отчёта безопасной.
    #[serde(default)]
    pub duplicate: i64,
    #[serde(default)]
    pub unknown: Vec<String>,
    /// Цена меры не назначена.
    #[serde(default)]
    pub unpriced: Vec<String>,
    /// Нет курса валюты сервиса.
    #[serde(default)]
    pub no_rate: Vec<String>,
}

/// Ответ `claim`. `task: None` — очередь пуста; это штатный ответ, а не ошибка:
/// машина спрашивает на каждом пульсе и почти всегда получает именно его.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QueueClaimResponse {
    #[serde(default)]
    pub task: Option<QueueTask>,
}

/// Статус шага в `progress`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum QueueStepStatus {
    Running,
    Done,
    Error,
}

// ─── Presign ─────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "UPPERCASE")]
#[allow(dead_code)]
pub enum PresignMethod {
    Put,
    Get,
}

/// Ответ `POST /presign`. Ссылка живёт `expires_in` секунд (по умолчанию час),
/// поэтому запрашивать её надо В МОМЕНТ старта передачи, а не пачкой заранее.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PresignResponse {
    pub url: String,
    pub s3_key: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub folder_path: Option<String>,
    #[serde(default)]
    pub content_type: Option<String>,
    #[serde(default)]
    pub expires_in: Option<i64>,
}

// ─── Multipart ───────────────────────────────────────────────────────────────

/// Ответ `POST /multipart/create`: сессия заливки заведена.
///
/// `s3_key` назначает бэкенд и **всегда новый** (`{uuid}-{имя}`) — принять
/// известный ключ `create` не умеет. Отсюда правило маршрутизации в `put.rs`:
/// перезаливка известного файла идёт одиночным PUT, multipart — только для тех,
/// кого в каталоге ещё нет.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MultipartSession {
    pub upload_id: String,
    pub s3_key: String,
}

/// Ответ `POST /multipart/presign-part`. Остальные поля ответа (`method`,
/// `partNumber`, `expiresIn`) нам не нужны: номер мы и так знаем, метод всегда PUT.
#[derive(Debug, Clone, Deserialize)]
pub struct MultipartPartUrl {
    pub url: String,
}

/// Часть, которую приняло хранилище. `etag` кладём ровно таким, каким его вернул
/// заголовок ответа, вместе с кавычками: S3 сверяет его буквально.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MultipartPart {
    pub part_number: i64,
    pub etag: String,
}

/// Уцелевшая после перезапуска заливка: всё, что нужно, чтобы её продолжить.
#[derive(Debug, Clone)]
pub struct ResumableUpload {
    pub transfer_id: i64,
    pub upload_id: String,
    pub s3_key: String,
    /// Размер файла на момент нарезки — вместе с `source_mtime` это его отпечаток.
    pub bytes_total: i64,
    pub source_mtime: i64,
    pub parts: Vec<MultipartPart>,
}

// ─── Файл после мутации ──────────────────────────────────────────────────────

/// Что возвращают `/notify`, `/mkdir`, `/rename`.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    pub id: String,
    pub project_id: String,
    pub folder_path: String,
    pub name: String,
    pub is_folder: bool,
    #[serde(default)]
    pub s3_key: Option<String>,
    #[serde(default)]
    pub size_bytes: Option<i64>,
    #[serde(default)]
    pub content_type: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct FileEnvelope {
    pub file: ProjectFile,
}

// ─── Сайдкары: служебные JSON-ы проекта ──────────────────────────────────────

/// Три служебных файла в `options/`, которые живут НЕ по правилам обычных файлов.
///
/// Разница принципиальная, и на ней мы один раз обожглись (см. раздел 12
/// `STORAGE_CLIENT_REQUESTS.md`). Обычный файл едет `presign` → `PUT` → `notify`, и
/// ключ ему выписывает бэкенд — физический, с uuid: `options/{uuid}-folderState.json`.
/// А сайт читает эти три файла по ФИКСИРОВАННОМУ ключу (`projectFolderStateKey`,
/// `projectOptionsKey`, `projectDescriptionKey`). То есть залитый обычным путём
/// `folderState.json` ложился рядом с тем, который сайт читает, и **сайт наших
/// настроек не видел никогда**, а мы не видели его правок.
///
/// Поэтому здесь отдельный канал — `PUT/GET /sidecars`: он пишет ровно в
/// канонический ключ. Строки в каталоге (`project_files`) у сайдкаров нет, значит
/// нет ни `file_id`, ни значка синхронизации, ни дельт с `fileId` — событие в
/// журнале приходит без него, и это наш сигнал «сайт тронул сайдкар, подтяни».
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sidecar {
    /// `options/folderState.json` — вкл/выкл проекта и дата активности.
    FolderState,
    /// `options/options.json` — снимок настроек пайплайна.
    Options,
    /// `options/description.md` — описание проекта.
    Description,
}

impl Sidecar {
    /// Имя в API (`?name=` и поле `sidecar`).
    pub fn api_name(self) -> &'static str {
        match self {
            Self::FolderState => "folder-state",
            Self::Options => "options",
            Self::Description => "description",
        }
    }

    /// Имя файла на диске и в логическом пути.
    pub fn file_name(self) -> &'static str {
        match self {
            Self::FolderState => "folderState.json",
            Self::Options => "options.json",
            Self::Description => "description.md",
        }
    }

    /// Все сайдкары — для обхода при подтягивании.
    pub const ALL: [Sidecar; 3] = [Self::FolderState, Self::Options, Self::Description];

    /// Разряд в маске «что тронули» (`ApplyStats::sidecars_dirty`).
    pub fn bit(self) -> u8 {
        match self {
            Self::FolderState => 1,
            Self::Options => 2,
            Self::Description => 4,
        }
    }

    /// Разобрать маску обратно в сайдкары.
    pub fn from_mask(mask: u8) -> impl Iterator<Item = Sidecar> {
        Self::ALL.into_iter().filter(move |s| mask & s.bit() != 0)
    }

    /// Сайдкар ли это по логическому пути внутри проекта.
    ///
    /// Требуем ровно `options/<имя>`: файл с тем же именем в любой другой папке —
    /// обычный файл, и подменять ему канал нельзя.
    pub fn from_logical(folder_path: &str, name: &str) -> Option<Self> {
        if folder_path.trim_matches('/') != SIDECAR_FOLDER {
            return None;
        }
        Self::ALL.into_iter().find(|s| s.file_name() == name)
    }
}

/// Единственная папка, где живут сайдкары. Бэкенд её имя резервирует (403 на `mkdir`).
pub const SIDECAR_FOLDER: &str = "options";

/// Ответ `GET /sidecars`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarBody {
    /// Канонический ключ в R2 — для логов, решений на нём не принимаем.
    #[allow(dead_code)]
    pub key: String,
    pub body: String,
}

/// Ответ `PUT /sidecars` с `kind: "raw"`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarPutResult {
    #[serde(default)]
    pub etag: Option<String>,
}

// ─── Ошибки ──────────────────────────────────────────────────────────────────

/// Тело ошибки бэкенда: `{ "message": "…", "code"?: "…" }`.
///
/// `code` — машинный признак там, где одного статуса мало: 409 очереди бывает и
/// `machine-uuid-conflict` (uuid занят чужой машиной — повторять бессмысленно).
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct ApiErrorBody {
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
}

/// Ошибка обращения к бэкенду.
///
/// `Forbidden` выделен намеренно: «нет прав» надо показывать пользователю именно
/// так, а не как сетевой сбой. Программа обычно ходит под ADMIN-токеном, но
/// закладываться на это нельзя — у клиента токен может быть уже.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum StorageError {
    /// Не настроено подключение: нет адреса или токена.
    NotConfigured(String),
    /// Сеть, DNS, таймаут — то, что имеет смысл повторить.
    Network(String),
    /// 401 — токен невалиден или отозван.
    Unauthorized(String),
    /// 403 — прав нет (или токен привязан к другому проекту).
    Forbidden(String),
    /// 404 — проект или файл не найден.
    NotFound(String),
    /// 409 — конфликт: дубль имени, объект отсутствует в R2, несовпадение ETag.
    Conflict(String),
    /// Операция не поддерживается бэкендом (см. `Capabilities`).
    Unsupported(String),
    /// Прочее, включая 5xx и неразобранный ответ.
    Other(String),
}

impl std::fmt::Display for StorageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (tag, msg) = match self {
            Self::NotConfigured(m) => ("not_configured", m),
            Self::Network(m) => ("network", m),
            Self::Unauthorized(m) => ("unauthorized", m),
            Self::Forbidden(m) => ("forbidden", m),
            Self::NotFound(m) => ("not_found", m),
            Self::Conflict(m) => ("conflict", m),
            Self::Unsupported(m) => ("unsupported", m),
            Self::Other(m) => ("other", m),
        };
        write!(f, "{tag}: {msg}")
    }
}

impl std::error::Error for StorageError {}

pub type StorageResult<T> = Result<T, StorageError>;

// ─── Передачи ────────────────────────────────────────────────────────────────

/// Строка панели передач.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TransferRow {
    pub id: i64,
    pub file_id: Option<String>,
    pub project_id: String,
    /// `"down"` | `"up"`.
    pub direction: String,
    pub name: String,
    pub bytes_total: Option<i64>,
    pub bytes_done: i64,
    /// `queued` | `active` | `paused` | `error` | `done`.
    pub state: String,
    pub error: Option<String>,
    pub updated_at: i64,
}

// ─── Статистика поддерева ────────────────────────────────────────────────────

/// Прямой ребёнок папки с ГЛУБОКИМИ итогами по своему поддереву.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SubtreeChild {
    /// `""` — файлы, лежащие прямо в этой папке (не в подпапке).
    pub name: String,
    pub is_folder: bool,
    pub files: i64,
    pub bytes: i64,
    pub local_files: i64,
    pub local_bytes: i64,
    /// `options`, `_stats`, `_post` — служебное. Не скрываем, но приглушаем:
    /// «проект 52 ГБ» включает логи, и это надо отличать от контента.
    pub internal: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SubtreeStats {
    pub project_id: String,
    pub folder_path: String,
    /// `false` — полного `/tree` по проекту ещё не делали. Это НЕ то же самое,
    /// что «пусто»: показать «0 файлов» там, где мы просто не спрашивали, —
    /// худший вид вранья в интерфейсе.
    pub known: bool,
    pub files: i64,
    pub bytes: i64,
    pub local_files: i64,
    pub local_bytes: i64,
    pub children: Vec<SubtreeChild>,
}

/// Пара «финальная нода графа → файл результата» в `done` очереди (`outFilesByNode`).
///
/// `path` — в той же логической форме, что и `outFiles` (`OUT/08 August/x.mp4`), и
/// каждый такой путь есть в `outFiles`. `nodeId` — id терминальной ноды графа
/// (`options.json`), без суффикса итерации цикла `#N`. Поле необязательное: старый
/// сайт неизвестный ключ игнорирует, старая программа его не шлёт.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OutFileByNode {
    pub node_id: String,
    pub path: String,
}

// ─── Пресеты библиотеки (add-preset-library, design Д4) ─────────────────────

/// Операция API пресетов `/api/storage/v1/presets/**` (сайт `add-preset-library`, design Д8).
///
/// Закрытый перечень, а не «путь от renderer'а»: адрес собирает Rust, поэтому окно с токеном
/// программы ходит только в эти пять ручек и никуда больше.
#[derive(Debug, Clone)]
pub enum PresetsOp {
    /// Библиотеки, доступные токену: команда машины, команды человека, сайт.
    Scopes,
    /// Папки и пресеты одной библиотеки (`scope` — ключ из `Scopes`).
    List { scope: String },
    /// Пресет с графом текущей версии.
    Get { id: String },
    /// Новый пресет: `{ scope, folderId?, name, description, graph, accounts?, visibility? }`.
    Create { body: serde_json::Value },
    /// Новая версия: `{ graph, accounts? }`.
    Version { id: String, body: serde_json::Value },
    /// Название, описание, папка, видимость.
    Update { id: String, body: serde_json::Value },
}

/// Ответ API пресетов как есть: статус и тело (JSON; не JSON — строкой).
///
/// Отказ сайта — часть протокола, а не сбой: 404 на `scopes` значит «сайт без пресетов»,
/// 400 `invalid-account` — какие ноды на локальных учётках. Окно показывает это словами,
/// поэтому статус уходит наверх, а разбор тела живёт в TS (`src/Utils/presetApi.ts`).
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct PresetHttp {
    pub status: u16,
    pub body: serde_json::Value,
}

/// Id пресета в адресе: только то, что выдаёт сайт (`[A-Za-z0-9_-]`, до 64). Иначе `../`
/// в id увёл бы запрос с токеном в чужую ручку.
pub fn preset_id_ok(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
