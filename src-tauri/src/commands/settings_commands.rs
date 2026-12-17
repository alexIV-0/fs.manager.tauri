// Команды для AppSettings и ColorTypes.
// Хранение: JSON-файлы в app_data_dir/settings.json и app_data_dir/colorTypes.json.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

pub const APP_SETTINGS_VERSION: u32 = 1;
pub const COLOR_TYPES_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettingsState {
    pub settings: Value,
    pub color_types: Value,
    pub file_types: Value,
    pub program_paths: Value,
}

impl AppSettingsState {
    pub fn new() -> Self {
        Self {
            settings: default_app_settings(),
            color_types: default_color_types(),
            file_types: default_file_types(),
            program_paths: default_program_paths(),
        }
    }
}

fn default_app_settings() -> Value {
    json!({
        "version": APP_SETTINGS_VERSION,
        "processing": { "maxParallel": 3 },
        "scanSchedule": {
            "minScanWaitMin": 3,
            "maxScanWaitMin": 15,
            "foldersDelayMs": 200
        },
        // Пауза опроса очереди воркером, пока она пуста.
        // Держать синхронно с DEFAULT_APP_SETTINGS в src/types/appSettings.ts.
        "worker": { "pollSec": 10 },
        "resourcePools": {},
        "storage": {
            // Пусто намеренно: архив статистики В ПАПКУ ПРОЕКТА
            // (`options/_stats/$YYYY.$MM.jsonl`) больше не настройка — он пишется всегда,
            // см. `PROJECT_STATS_SEGMENTS` в `db_analytics.rs`. Здесь живут только
            // ДОПОЛНИТЕЛЬНЫЕ архивы, которые человек завёл себе сам.
            // Держать синхронно с DEFAULT_APP_SETTINGS в src/types/appSettings.ts.
            "localArchives": []
        },
        "cleanup": { "retentionDays": null, "autoDisableDays": null },
        "logs": { "retentionDays": 2 },
        "logging": { "bufferSize": 5000 },
        // Опорный часовой пояс для временных масок имён. "" — пояс машины.
        // Держать синхронно с DEFAULT_APP_SETTINGS в src/types/appSettings.ts.
        "time": { "zone": "" },
        "ui": { "showHints": false },
        "tgServer": {
            "enabled": false,
            "binPath": "",
            "apiId": "",
            "apiHash": "",
            "port": 8081
        }
    })
}

fn default_color_types() -> Value {
    json!({
        "version": COLOR_TYPES_VERSION,
        "types": [],
        "lastScannedAt": null
    })
}

fn default_file_types() -> Value {
    json!([
        {"id":"video","name":"video","path":["avi","mov","mp4","mpeg","mpg","m2v","m4v","ts","mxf","wmv","mkv","webm"],"color":"#0a84feff","inactivePath":[]},
        {"id":"audio","name":"audio","path":["wav","mp3","aac","m4a","flac","ogg","aiff","aif","opus","wma"],"color":"#ffae0cff","inactivePath":[]},
        {"id":"image","name":"image","path":["jpg","jpeg","png","tiff","tga","pdf","gif","pgf","bmp","webp","svg"],"color":"#00e308ff","inactivePath":[]},
        {"id":"text","name":"text","path":["txt","json","md","log","yaml","yml","xml","ini","toml","env"],"color":"#90bae5ff","inactivePath":[]},
        {"id":"title","name":"title","path":["vtt","lrc","srt"],"color":"#9be590ff","inactivePath":[]},
        {"id":"xlsx","name":"xlsx","path":["xlsx","tsv","csv"],"color":"rgb(99, 214, 81)","inactivePath":[]},
        {"id":"aep","name":"aep","path":["aep"],"color":"#9857ffff","inactivePath":[]},
        {"id":"moho","name":"moho","path":["moho"],"color":"#b20affff","inactivePath":[]},
        {"id":"ai","name":"ai","path":["ai","eps"],"color":null,"inactivePath":[]},
        {"id":"psd","name":"psd","path":["psd","psb"],"color":null,"inactivePath":[]},
        {"id":"scripts","name":"scripts","path":["js","jsx","lua"],"color":"rgb(0, 50, 200)","inactivePath":[]}
    ])
}

fn default_program_paths() -> Value {
    json!([
        {"id":"ffmpeg","name":"ffmpeg","path":[],"color":null,"inactivePath":[]},
        {"id":"ffprobe","name":"ffprobe","path":[],"color":null,"inactivePath":[]},
        {"id":"afterEffect","name":"afterEffect","path":[],"color":null,"inactivePath":[]},
        {"id":"moho","name":"moho","path":[],"color":null,"inactivePath":[]}
    ])
}

fn file_types_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all: {}", e))?;
    Ok(dir.join("fileTypes.json"))
}

/// База трёхстороннего слияния словарей: снимок серверного документа на момент
/// последней успешной синхронизации.
///
/// Файлом, а не в localStorage: у webview localStorage чистится вместе с кэшем, а
/// без базы слияние теряет способность различать «я поменял» и «сервер поменял» —
/// и правки начинают молча затираться в одну из сторон.
fn settings_sync_base_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all: {}", e))?;
    Ok(dir.join("settingsSyncBase.json"))
}

fn program_paths_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all: {}", e))?;
    Ok(dir.join("programPaths.json"))
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all: {}", e))?;
    Ok(dir.join("settings.json"))
}

fn color_types_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all: {}", e))?;
    Ok(dir.join("colorTypes.json"))
}

/// Читает JSON, при любой беде отдавая `fallback`.
///
/// Тело переехало в `fs_commands::read_json_or` — там же, где `write_atomic`, потому что
/// это одна и та же забота о файлах состояния. Здесь остаётся обёртка: она задаёт
/// привычный для модуля тип пути и держит вызовы ниже без изменений.
fn read_json(path: &PathBuf, fallback: Value) -> Value {
    super::fs_commands::read_json_or(path.as_path(), fallback)
}

/// Пишет JSON АТОМАРНО: во временный файл рядом, затем переименование.
///
/// Раньше здесь был `fs::write`, который сначала обрезает файл, а потом наполняет.
/// Крах или потеря питания в этом окне оставляли `settings.json` пустым, а `read_json`
/// молча подставлял дефолты — то есть пользователь терял все настройки без следа.
/// Переименование внутри одного каталога атомарно, поэтому файл на диске всегда либо
/// прежний целиком, либо новый целиком.
fn write_json(path: &PathBuf, value: &Value) -> Result<(), String> {
    let content =
        serde_json::to_string_pretty(value).map_err(|e| format!("to_string_pretty: {}", e))?;

    super::fs_commands::write_atomic(path, content.as_bytes())
}

// ==================== App Settings ====================

#[tauri::command]
#[specta::specta]
pub fn app_settings_get(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
) -> Result<Value, String> {
    let path = settings_path(&app)?;
    let value = read_json(&path, default_app_settings());
    if let Ok(mut st) = state.lock() {
        st.settings = value.clone();
    }
    Ok(value)
}

#[tauri::command]
#[specta::specta]
pub fn app_settings_set(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
    settings: Value,
) -> Result<Value, String> {
    let path = settings_path(&app)?;
    write_json(&path, &settings)?;
    if let Ok(mut st) = state.lock() {
        st.settings = settings.clone();
    }
    Ok(settings)
}

#[tauri::command]
#[specta::specta]
pub fn app_settings_patch(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
    patch: Value,
) -> Result<Value, String> {
    let path = settings_path(&app)?;
    let mut current = read_json(&path, default_app_settings());

    if let (Some(curr_obj), Some(patch_obj)) = (current.as_object_mut(), patch.as_object()) {
        for (k, v) in patch_obj {
            if let Some(curr_val) = curr_obj.get_mut(k) {
                if curr_val.is_object() && v.is_object() {
                    let curr_map = curr_val.as_object_mut().unwrap();
                    let patch_map = v.as_object().unwrap();
                    for (sub_k, sub_v) in patch_map {
                        curr_map.insert(sub_k.clone(), sub_v.clone());
                    }
                    continue;
                }
            }
            curr_obj.insert(k.clone(), v.clone());
        }
    }

    write_json(&path, &current)?;
    if let Ok(mut st) = state.lock() {
        st.settings = current.clone();
    }
    Ok(current)
}

// ==================== Cleanup ====================

/// Автоудаление старых результатов в локальной папке.
///
/// Локальное дерево бывает двух видов: дефолтное
/// `localFolder/mainFolderName/projectName/findTime/...` и укороченное
/// `localFolder/projectName/findTime/...` (пайплайн со своим `targetPath` без
/// `$mainFolderName`). Поэтому папки прогона распознаём ПО ИМЕНИ-ШТАМПУ
/// (`ДД.ММ-ЧЧ.мм`, фронтовый `FIND_TIME_PATTERN`), а не по позиции на уровне 3.
///
/// Правила:
/// - папка-штамп (findTime) — удаляется целиком, если самый свежий файл в её
///   поддереве старше `cleanup.retentionDays`. Возраст считается по
///   max(mtime файлов в поддереве), а не по mtime самой папки — иначе удаление
///   соседей бампало бы mtime родителя.
/// - остальные папки — только когда пусты, и при этом либо опустели в этом же
///   проходе (всё их содержимое было старее срока), либо сами не менялись
///   дольше `cleanup.retentionDays`.
///
/// Пустая папка, которую задача воркера только что завела под себя, моложе
/// cutoff и не трогается. Раньше пустые родители удалялись без проверки
/// возраста, чистку при работающем воркере пропускали целиком — и машина,
/// живущая только очередью сайта, не чистилась никогда. Теперь гонку закрывает
/// возрастная проверка, и чистку запускает и окно простоя воркера
/// (`remoteWorker/runner.ts`).
#[tauri::command]
#[specta::specta]
pub fn cleanup_auto_delete(app: tauri::AppHandle, local_folder: String) -> Result<Value, String> {
    if local_folder.is_empty() {
        return Ok(json!({ "deletedFindTime": 0, "deletedEmpty": 0 }));
    }

    let s_path = settings_path(&app)?;
    let settings = read_json(&s_path, default_app_settings());
    // Целое — как пишет UI. Дробное (старые настройки: поле раньше пропускало
    // 7.5 как есть) округляем, а не молча выключаем чистку.
    let retention_days = settings
        .get("cleanup")
        .and_then(|c| c.get("retentionDays"))
        .and_then(|v| v.as_u64().or_else(|| v.as_f64().map(|f| f.round() as u64)));
    let Some(days) = retention_days else {
        return Ok(json!({ "deletedFindTime": 0, "deletedEmpty": 0 }));
    };
    if days == 0 {
        return Ok(json!({ "deletedFindTime": 0, "deletedEmpty": 0 }));
    }

    let cutoff = match std::time::SystemTime::now()
        .checked_sub(std::time::Duration::from_secs(days * 24 * 60 * 60))
    {
        Some(t) => t,
        None => return Ok(json!({ "deletedFindTime": 0, "deletedEmpty": 0 })),
    };

    let root = std::path::Path::new(&local_folder);
    if !root.is_absolute() || !root.exists() || !root.is_dir() {
        return Ok(json!({ "deletedFindTime": 0, "deletedEmpty": 0 }));
    }

    let (deleted_findtime, deleted_empty) = cleanup_local_tree(root, cutoff);
    if deleted_findtime > 0 || deleted_empty > 0 {
        println!(
            "[cleanup_auto_delete] {} — removed findTime: {}, empty parents: {} (retention {}d)",
            root.display(),
            deleted_findtime,
            deleted_empty,
            days
        );
    }
    Ok(json!({
        "deletedFindTime": deleted_findtime,
        "deletedEmpty": deleted_empty,
    }))
}

/// Возвращает (удалённых папок-штампов, удалённых пустых родителей).
fn cleanup_local_tree(root: &std::path::Path, cutoff: std::time::SystemTime) -> (usize, usize) {
    let mut deleted_findtime = 0usize;
    let mut deleted_empty = 0usize;

    // Сам корень не трогаем — только его содержимое.
    if let Ok(iter) = fs::read_dir(root) {
        for entry in iter.flatten() {
            if is_real_dir(&entry) {
                cleanup_walk(
                    &entry.path(),
                    cutoff,
                    &mut deleted_findtime,
                    &mut deleted_empty,
                );
            }
        }
    }

    (deleted_findtime, deleted_empty)
}

/// Проход по поддереву. Возвращает true, если папки после прохода больше нет:
/// по этому флагу родитель понимает, что опустел в этом же проходе, и может
/// уйти сразу — всё его содержимое было старее срока.
fn cleanup_walk(
    dir: &std::path::Path,
    cutoff: std::time::SystemTime,
    deleted_findtime: &mut usize,
    deleted_empty: &mut usize,
) -> bool {
    // Папка прогона — атомарная единица чистки: решает возраст всего поддерева,
    // внутрь не идём. Свежий файл где-то в глубине обязан спасти папку целиком,
    // а вложенных штампов не бывает.
    if dir.file_name().map(is_find_time_name).unwrap_or(false) {
        if max_mtime_in_subtree(dir) < cutoff {
            match fs::remove_dir_all(dir) {
                Ok(_) => {
                    println!("[cleanup_auto_delete] removed findTime: {}", dir.display());
                    *deleted_findtime += 1;
                    return true;
                }
                Err(e) => {
                    eprintln!("[cleanup_auto_delete] failed: {} — {}", dir.display(), e);
                }
            }
        }
        return false;
    }

    let Ok(iter) = fs::read_dir(dir) else {
        return false;
    };
    let mut emptied_now = false;
    for entry in iter.flatten() {
        if is_real_dir(&entry)
            && cleanup_walk(&entry.path(), cutoff, deleted_findtime, deleted_empty)
        {
            emptied_now = true;
        }
    }

    if !is_dir_empty(dir) {
        return false;
    }

    // Пустая папка. Опустевшая в этом же проходе уходит сразу — содержимое было
    // старее срока целиком. Остававшаяся пустой до прохода — только когда сама
    // не менялась retention-дней: свежая пустая папка (задача только завела её)
    // моложе cutoff и не трогается. remove_dir, а не remove_dir_all: если между
    // проверкой пустоты и удалением в папку успели что-то положить, удаление
    // просто не состоится.
    if emptied_now || dir_mtime(dir) < cutoff {
        if fs::remove_dir(dir).is_ok() {
            println!(
                "[cleanup_auto_delete] removed empty parent: {}",
                dir.display()
            );
            *deleted_empty += 1;
            return true;
        }
    }
    false
}

/// Имя-штамп прогона: `ДД.ММ-ЧЧ.мм` (фронтовый `FIND_TIME_PATTERN = '$DD.$MM-$HH.$mm'`).
/// Кроме формата проверяем диапазоны, чтобы не принять за штамп случайное имя
/// вроде «99.99-99.99».
fn is_find_time_name(name: &std::ffi::OsStr) -> bool {
    let Some(s) = name.to_str() else { return false };
    let b = s.as_bytes();
    if b.len() != 11 || b[2] != b'.' || b[5] != b'-' || b[8] != b'.' {
        return false;
    }
    let two = |i: usize| -> Option<u32> {
        match (b.get(i), b.get(i + 1)) {
            (Some(a), Some(m)) if a.is_ascii_digit() && m.is_ascii_digit() => {
                Some(u32::from(a - b'0') * 10 + u32::from(m - b'0'))
            }
            _ => None,
        }
    };
    match (two(0), two(3), two(6), two(9)) {
        (Some(dd), Some(mm), Some(hh), Some(mi)) => {
            (1..=31).contains(&dd) && (1..=12).contains(&mm) && hh <= 23 && mi <= 59
        }
        _ => false,
    }
}

/// mtime папки. При ошибке — «сейчас»: то, что не прочиталось, не считается старым.
fn dir_mtime(path: &std::path::Path) -> std::time::SystemTime {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .unwrap_or_else(|_| std::time::SystemTime::now())
}

fn is_real_dir(entry: &fs::DirEntry) -> bool {
    match entry.file_type() {
        Ok(ft) => ft.is_dir() && !ft.is_symlink(),
        Err(_) => false,
    }
}

fn is_dir_empty(path: &std::path::Path) -> bool {
    match fs::read_dir(path) {
        Ok(mut it) => it.next().is_none(),
        Err(_) => false, // нет доступа — не удаляем
    }
}

/// max(mtime) по всем файлам в поддереве. Если файлов нет — mtime самой папки
/// (чтобы пустая findTime не выглядела как «возраст с 1970 года»).
fn max_mtime_in_subtree(dir: &std::path::Path) -> std::time::SystemTime {
    let mut latest = std::time::SystemTime::UNIX_EPOCH;
    let mut had_file = false;

    fn walk(dir: &std::path::Path, latest: &mut std::time::SystemTime, had_file: &mut bool) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                walk(&entry.path(), latest, had_file);
            } else if ft.is_file() {
                *had_file = true;
                if let Ok(meta) = entry.metadata() {
                    if let Ok(mt) = meta.modified() {
                        if mt > *latest {
                            *latest = mt;
                        }
                    }
                }
            }
        }
    }

    walk(dir, &mut latest, &mut had_file);

    if !had_file {
        if let Ok(meta) = fs::metadata(dir) {
            if let Ok(mt) = meta.modified() {
                latest = mt;
            }
        }
    }
    latest
}

// ==================== Database ====================

/// Стаб для db:registerFound. Реальный online-DB sync не реализован,
/// но фронту нужен **строковый** dbItemId для трекинга item'а в LogWindow и processItem.
/// Возвращаем детерминированный ID на основе pathForDelete + findTime — так чтобы
/// повторный вызов на тот же item дал тот же ID (как и должно быть при идемпотентной регистрации).
#[tauri::command]
#[specta::specta]
pub fn db_register_found(
    payload: Value,
    db_state: tauri::State<Mutex<super::db_analytics::DbState>>,
) -> Result<String, String> {
    let desc = payload.get("description").cloned().unwrap_or(Value::Null);
    let path_for_delete = desc
        .get("pathForDelete")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let find_time = desc.get("findTime").and_then(|v| v.as_str()).unwrap_or("");

    // Идентификатор, назначенный сайтом (задача из очереди), — в приоритете.
    //
    // Локальный id считается из `pathForDelete`, а это путь на ЭТОЙ машине: один и тот
    // же файл, обработанный на двух машинах, получил бы два разных `itemId`, и склейка
    // архивов на сайте увидела бы одну работу как две. Кто владеет жизненным циклом
    // задачи, тот и владеет её идентичностью (`SITE_STATS_LINK_PLAN.md`).
    let site_id = desc
        .get("dbItemId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let id = if !site_id.is_empty() {
        site_id
    } else if !path_for_delete.is_empty() && !find_time.is_empty() {
        format!("{}:{}", path_for_delete, find_time)
    } else if !path_for_delete.is_empty() {
        path_for_delete.to_string()
    } else {
        format!(
            "{}-{}",
            chrono::Utc::now().timestamp_millis(),
            uuid::Uuid::new_v4()
                .simple()
                .to_string()
                .chars()
                .take(8)
                .collect::<String>()
        )
    };

    let contact: Vec<String> = desc
        .get("contact")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let tags: Vec<String> = desc
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    let record = super::db_analytics::DbItemRecord {
        item_id: id.clone(),
        registered_at: chrono::Utc::now().to_rfc3339(),
        project_name: desc
            .get("projectName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        main_folder_name: desc
            .get("mainFolderName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        project_path_gd: desc
            .get("projectPathGD")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        contact,
        description: desc
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        tags,
        year: desc
            .get("year")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        find_time: find_time.to_string(),
        // Метка прогона: момент + смещение опорного пояса. Их снял фронт один раз на
        // элемент (`src/Utils/timeStamp.ts`) — здесь только переносим, чтобы маски в
        // путях статистики считались от того же времени, что и имена результатов.
        stamped_at: desc.get("stampedAt").and_then(|v| v.as_i64()),
        tz_offset_min: desc
            .get("tzOffsetMin")
            .and_then(|v| v.as_i64())
            .unwrap_or(0) as i32,
        cur_item: desc
            .get("curItem")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        size: desc.get("size").and_then(|v| v.as_i64()).unwrap_or(0),
        is_folder: desc
            .get("isFolder")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    };

    if let Ok(mut db) = db_state.lock() {
        db.items.insert(id.clone(), record);
    }
    println!("[db_register_found] registered item_id={}", id);
    Ok(id)
}

// ==================== Color Types ====================

#[tauri::command]
#[specta::specta]
pub fn color_types_get(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
) -> Result<Value, String> {
    let path = color_types_path(&app)?;
    let value = read_json(&path, default_color_types());
    if let Ok(mut st) = state.lock() {
        st.color_types = value.clone();
    }
    Ok(value)
}

#[tauri::command]
#[specta::specta]
pub fn color_types_set(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
    types: Value,
) -> Result<Value, String> {
    let path = color_types_path(&app)?;
    write_json(&path, &types)?;
    if let Ok(mut st) = state.lock() {
        st.color_types = types.clone();
    }
    Ok(types)
}

/// Пересканит установленные плагины и обновит список colorTypes:
/// — добавляет новые colorType (которые встречаются в `ui.json#data.colorType`)
/// — помечает orphan: true тем, что больше не используются ни одним плагином
/// — ничего не удаляет (юзер может вернуть плагин обратно)
///
/// Порт `electron/main/settings/colorTypes.ts#rescanColorTypes`.
#[tauri::command]
#[specta::specta]
pub fn color_types_rescan(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
    plugin_state: tauri::State<Mutex<super::plugin_commands::PluginManagerState>>,
) -> Result<Value, String> {
    let path = color_types_path(&app)?;
    let mut current = read_json(&path, default_color_types());

    // Системные типы — всегда присутствуют, их defaultLimit задан жёстко.
    // ffplay исключён полностью.
    let system_types: &[(&str, i64)] = &[
        ("afterEffect", 1),
        ("moho", 1),
        ("ffmpeg", 2),
        ("ffprobe", 4),
        ("ai", 1),
        ("helpers", 10),
        ("main", 5),
        ("posting", 5),
    ];
    let excluded: std::collections::HashSet<&str> = ["ffplay"].iter().copied().collect();

    // Собираем уникальные colorType из ui.json всех загруженных плагинов.
    let mut used: std::collections::HashSet<String> = std::collections::HashSet::new();
    // Системные типы всегда считаются "используемыми" (не orphan).
    for (name, _) in system_types {
        used.insert(name.to_string());
    }
    if let Ok(pm) = plugin_state.lock() {
        for plugin in pm.plugins.values() {
            let ui_file = plugin
                .manifest
                .ui
                .as_ref()
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty());
            let Some(ui_file) = ui_file else { continue };

            let ui_path = std::path::Path::new(&plugin.path).join(ui_file);
            if !ui_path.exists() {
                continue;
            }
            let Ok(raw) = fs::read_to_string(&ui_path) else {
                continue;
            };
            let Ok(json) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };

            if let Some(ct) = json
                .get("data")
                .and_then(|d| d.get("colorType"))
                .and_then(|c| c.as_str())
            {
                let trimmed = ct.trim();
                if !trimmed.is_empty() && !excluded.contains(trimmed) {
                    used.insert(trimmed.to_string());
                }
            }
        }
    }

    // Берём существующие записи, обновляем orphan-флаг. ffplay пропускаем.
    let mut merged: Vec<Value> = Vec::new();
    let mut existing_names: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Some(types_arr) = current.get("types").and_then(|t| t.as_array()) {
        for entry in types_arr {
            let name = entry
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if name.is_empty() || excluded.contains(name.as_str()) {
                continue;
            }
            let mut e = entry.clone();
            if let Some(obj) = e.as_object_mut() {
                obj.insert("orphan".to_string(), json!(!used.contains(&name)));
            }
            existing_names.insert(name);
            merged.push(e);
        }
    }

    // Добавляем системные типы, которых ещё нет в файле.
    for (name, default_limit) in system_types {
        if !existing_names.contains(*name) {
            merged.push(json!({
                "name": name,
                "defaultLimit": default_limit,
                "orphan": false,
            }));
            existing_names.insert(name.to_string());
        }
    }

    // Добавляем новые colorType из плагинов (не системные и не существующие).
    for name in &used {
        if !existing_names.contains(name) {
            merged.push(json!({
                "name": name,
                "defaultLimit": 1,
                "orphan": false,
            }));
        }
    }

    // Сортируем: сначала активные (по имени), потом orphan.
    merged.sort_by(|a, b| {
        let a_orphan = a.get("orphan").and_then(|v| v.as_bool()).unwrap_or(false);
        let b_orphan = b.get("orphan").and_then(|v| v.as_bool()).unwrap_or(false);
        if a_orphan != b_orphan {
            return if a_orphan {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Less
            };
        }
        let a_name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let b_name = b.get("name").and_then(|v| v.as_str()).unwrap_or("");
        a_name.cmp(b_name)
    });

    if let Some(obj) = current.as_object_mut() {
        obj.insert("types".to_string(), Value::Array(merged));
        obj.insert(
            "lastScannedAt".to_string(),
            json!(chrono::Utc::now().to_rfc3339()),
        );
    }

    write_json(&path, &current)?;
    if let Ok(mut st) = state.lock() {
        st.color_types = current.clone();
    }
    Ok(current)
}

#[tauri::command]
#[specta::specta]
pub fn color_types_add(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
    name: String,
    default_limit: Option<i64>,
) -> Result<Value, String> {
    let limit = default_limit.unwrap_or(1);
    let path = color_types_path(&app)?;
    let mut current = read_json(&path, default_color_types());

    if let Some(types) = current.get_mut("types").and_then(|t| t.as_array_mut()) {
        if !types
            .iter()
            .any(|t| t.get("name").and_then(|n| n.as_str()) == Some(&name))
        {
            types.push(json!({
                "name": name,
                "defaultLimit": limit,
                "orphan": false
            }));
        }
    }

    write_json(&path, &current)?;
    if let Ok(mut st) = state.lock() {
        st.color_types = current.clone();
    }
    Ok(current)
}

#[tauri::command]
#[specta::specta]
pub fn color_types_remove(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
    name: String,
) -> Result<Value, String> {
    let path = color_types_path(&app)?;
    let mut current = read_json(&path, default_color_types());

    if let Some(types) = current.get_mut("types").and_then(|t| t.as_array_mut()) {
        types.retain(|t| t.get("name").and_then(|n| n.as_str()) != Some(&name));
    }

    write_json(&path, &current)?;
    if let Ok(mut st) = state.lock() {
        st.color_types = current.clone();
    }
    Ok(current)
}

// ==================== Settings sync base ====================

/// Снимок словарей на момент последней успешной синхронизации.
///
/// `null` (первый запуск, файла нет) — база неизвестна, и слияние обязано вести
/// себя осторожно: считать местные записи «своими правками», а не «удалёнными на
/// сервере». Логика в `src/Utils/settingsSync.ts`.
#[tauri::command]
#[specta::specta]
pub fn settings_sync_base_get(app: tauri::AppHandle) -> Result<Value, String> {
    let path = settings_sync_base_path(&app)?;
    Ok(read_json(&path, Value::Null))
}

#[tauri::command]
#[specta::specta]
pub fn settings_sync_base_set(app: tauri::AppHandle, base: Value) -> Result<(), String> {
    let path = settings_sync_base_path(&app)?;
    write_json(&path, &base)
}

// ==================== File Types ====================

#[tauri::command]
#[specta::specta]
pub fn file_types_get(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
) -> Result<Value, String> {
    let path = file_types_path(&app)?;
    let value = read_json(&path, default_file_types());
    if let Ok(mut st) = state.lock() {
        st.file_types = value.clone();
    }
    Ok(value)
}

#[tauri::command]
#[specta::specta]
pub fn file_types_set(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
    types: Value,
) -> Result<Value, String> {
    let path = file_types_path(&app)?;
    write_json(&path, &types)?;
    if let Ok(mut st) = state.lock() {
        st.file_types = types.clone();
    }
    Ok(types)
}

// ==================== Program Paths ====================

#[tauri::command]
#[specta::specta]
pub fn program_paths_get(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
) -> Result<Value, String> {
    let path = program_paths_path(&app)?;
    let value = read_json(&path, default_program_paths());
    if let Ok(mut st) = state.lock() {
        st.program_paths = value.clone();
    }
    Ok(value)
}

#[tauri::command]
#[specta::specta]
pub fn program_paths_set(
    app: tauri::AppHandle,
    state: tauri::State<Mutex<AppSettingsState>>,
    paths: Value,
) -> Result<Value, String> {
    let path = program_paths_path(&app)?;
    write_json(&path, &paths)?;
    if let Ok(mut st) = state.lock() {
        st.program_paths = paths.clone();
    }
    Ok(paths)
}

/// Пути к программам прямо с диска (add-machine-passport).
///
/// Паспорт машины собирается независимо от того, звал ли уже фронт `program_paths_get`,
/// а до этого `AppSettingsState` держит умолчания — читать их значило бы не видеть путь,
/// вписанный человеком.
pub(crate) fn program_paths_load(app: &tauri::AppHandle) -> Value {
    match program_paths_path(app) {
        Ok(path) => read_json(&path, default_program_paths()),
        Err(_) => default_program_paths(),
    }
}

/// Записать пути к программам (паспорт вписывает найденную программу в пустую настройку).
/// Состояние обновляется тем же значением, что и в `program_paths_set`.
pub(crate) fn program_paths_store(app: &tauri::AppHandle, paths: &Value) -> Result<(), String> {
    let path = program_paths_path(app)?;
    write_json(&path, paths)?;
    if let Some(state) = app.try_state::<Mutex<AppSettingsState>>() {
        if let Ok(mut st) = state.lock() {
            st.program_paths = paths.clone();
        }
    }
    Ok(())
}

#[cfg(test)]
mod json_io_tests {
    use super::{read_json, write_json};
    use serde_json::json;
    use std::path::PathBuf;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fsm-settings-{}-{}", std::process::id(), tag));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn запись_и_чтение_туда_обратно() {
        let dir = tmpdir("roundtrip");
        let p = dir.join("settings.json");
        write_json(&p, &json!({"limit": 3})).unwrap();
        assert_eq!(read_json(&p, json!({})), json!({"limit": 3}));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Регрессия: `fs::write` сначала обрезает файл, потом наполняет. Крах в этом окне
    /// оставлял пустой settings.json, а чтение молча отдавало дефолты — пользователь
    /// терял пути к ffmpeg и лимиты пулов без следа. Теперь запись идёт через `.tmp`
    /// с переименованием, поэтому временных остатков после успеха быть не должно.
    #[test]
    fn после_записи_не_остаётся_временного_файла() {
        let dir = tmpdir("no-tmp");
        let p = dir.join("settings.json");
        write_json(&p, &json!({"a": 1})).unwrap();
        let tmp = dir.join("settings.json.tmp");
        assert!(p.exists(), "целевой файл должен появиться");
        assert!(
            !tmp.exists(),
            "временный файл обязан быть переименован, а не остаться"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn перезапись_не_теряет_прежнее_при_успехе() {
        let dir = tmpdir("overwrite");
        let p = dir.join("settings.json");
        write_json(&p, &json!({"v": 1})).unwrap();
        write_json(&p, &json!({"v": 2})).unwrap();
        assert_eq!(read_json(&p, json!({})), json!({"v": 2}));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Битый файл больше не исчезает молча: рядом остаётся `.corrupt`, по которому
    /// видно, что дефолты подставлены не просто так.
    #[test]
    fn битый_json_сохраняется_рядом_и_отдаёт_дефолты() {
        let dir = tmpdir("corrupt");
        let p = dir.join("settings.json");
        std::fs::write(&p, "{ это не json").unwrap();

        let got = read_json(&p, json!({"default": true}));
        assert_eq!(got, json!({"default": true}));

        let backup = p.with_extension("corrupt");
        assert!(backup.exists(), "копия битого файла должна сохраниться");
        assert_eq!(std::fs::read_to_string(&backup).unwrap(), "{ это не json");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn первая_копия_битого_файла_не_затирается() {
        let dir = tmpdir("corrupt-once");
        let p = dir.join("settings.json");
        let backup = p.with_extension("corrupt");

        std::fs::write(&p, "первая порча").unwrap();
        read_json(&p, json!({}));
        std::fs::write(&p, "вторая порча").unwrap();
        read_json(&p, json!({}));

        assert_eq!(
            std::fs::read_to_string(&backup).unwrap(),
            "первая порча",
            "сохранять надо ПЕРВУЮ порчу — она ближе к причине"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod cleanup_tests {
    use super::{cleanup_local_tree, is_find_time_name};
    use std::path::PathBuf;
    use std::time::SystemTime;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fsm-cleanup-{}-{}", std::process::id(), tag));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// cutoff «сейчас минус 7 дней»; OLD — момент, гарантированно старее любого cutoff.
    const RETENTION_DAYS: u64 = 7;
    fn cutoff() -> SystemTime {
        SystemTime::now() - std::time::Duration::from_secs(RETENTION_DAYS * 24 * 3600)
    }
    fn old(t: impl AsRef<std::path::Path>) {
        let ft = filetime::FileTime::from_unix_time(1_000_000, 0);
        filetime::set_file_mtime(t.as_ref(), ft).unwrap();
    }

    /// Пишет файл внутрь папки-штампа; `age_old = true` — mtime в 1970-м.
    fn run_file(root: &std::path::Path, stamp: &str, age_old: bool) {
        let dir = root.join(stamp);
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("result.mp4");
        std::fs::write(&f, b"x").unwrap();
        if age_old {
            old(&f);
        }
    }

    #[test]
    fn штамп_распознаётся_по_имени() {
        assert!(is_find_time_name(std::ffi::OsStr::new("11.02-14.25")));
        assert!(is_find_time_name(std::ffi::OsStr::new("05.11-09.00")));
        assert!(!is_find_time_name(std::ffi::OsStr::new("roblox")));
        assert!(!is_find_time_name(std::ffi::OsStr::new("11.02-14.2")));
        assert!(!is_find_time_name(std::ffi::OsStr::new("1.02-14.25")));
        // Формат похож, диапазоны — нет: такое имя штампом не считается.
        assert!(!is_find_time_name(std::ffi::OsStr::new("99.99-99.99")));
        assert!(
            is_find_time_name(std::ffi::OsStr::new("31.12-23.59")),
            "граничные значения — валидный штамп"
        );
    }

    #[test]
    fn укороченная_структура_старый_штамп_уносит_проект() {
        // Дерево как у пайплайнов со своим targetPath: localFolder/проект/штамп/файлы.
        let root = tmpdir("short-tree");
        let roblox = root.join("roblox");
        run_file(&roblox, "11.02-14.25", true);
        run_file(&roblox, "05.11-09.00", false);

        let (ft, empty) = cleanup_local_tree(&root, cutoff());
        assert_eq!(ft, 1, "старый штамп удаляется, свежий живёт");
        assert_eq!(empty, 0, "проект не пуст — остался");
        assert!(!roblox.join("11.02-14.25").exists());
        assert!(roblox.join("05.11-09.00").exists());
        assert!(roblox.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn дефолтная_структура_опустевший_проект_уходит_сразу() {
        // localFolder/главная/проект/штамп — все уровни после чистки пусты.
        let root = tmpdir("full-tree");
        let stamp = root.join("main").join("roblox").join("11.02-14.25");
        std::fs::create_dir_all(&stamp).unwrap();
        std::fs::write(stamp.join("a.mp4"), b"x").unwrap();
        old(stamp.join("a.mp4"));

        let (ft, empty) = cleanup_local_tree(&root, cutoff());
        assert_eq!(ft, 1);
        assert_eq!(
            empty, 2,
            "проект и главная опустели в этом же проходе — ушли сразу"
        );
        assert!(
            !root.join("main").exists(),
            "корень не трогаем, main внутри него удалён"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn пустые_родители_по_возрасту_а_не_сразу() {
        let root = tmpdir("empty-parents");
        std::fs::create_dir_all(root.join("давняя_пустая")).unwrap();
        old(&root.join("давняя_пустая"));
        std::fs::create_dir_all(root.join("свежая_пустая")).unwrap(); // только что заведена задачей

        let (ft, empty) = cleanup_local_tree(&root, cutoff());
        assert_eq!(ft, 0);
        assert_eq!(empty, 1, "уходит только давняя пустая");
        assert!(!root.join("давняя_пустая").exists());
        assert!(
            root.join("свежая_пустая").exists(),
            "свежая пустая папка задачи не тронута"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn файлы_вне_штампов_не_трогаются() {
        let root = tmpdir("loose-files");
        std::fs::create_dir_all(root.join("roblox")).unwrap();
        let f = root.join("roblox").join("важный.txt");
        std::fs::write(&f, b"x").unwrap();
        old(&f);

        let (ft, empty) = cleanup_local_tree(&root, cutoff());
        assert_eq!((ft, empty), (0, 0), "файлы чистка не удаляет никогда");
        assert!(f.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn свежий_файл_в_штампе_спасает_папку_целиком() {
        let root = tmpdir("mixed-stamp");
        let stamp = root.join("11.02-14.25");
        std::fs::create_dir_all(stamp.join("внутри")).unwrap();
        std::fs::write(stamp.join("внутри").join("старый.mov"), b"x").unwrap();
        old(stamp.join("внутри").join("старый.mov"));
        std::fs::write(stamp.join("новый.mov"), b"x").unwrap(); // mtime = сейчас

        let (ft, _) = cleanup_local_tree(&root, cutoff());
        assert_eq!(ft, 0, "возраст штампа = самый свежий файл в поддереве");
        assert!(stamp.exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
