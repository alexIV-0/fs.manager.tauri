// db_analytics.rs — хранит записи об элементах обработки и пишет статистику в файлы.
//
// Аналог electron/main/dbExporter.ts + templates/*.ts, но реализован на Rust.
// Вызывается из settings_commands (db_register_found) и window_commands (log_window_emit_item_end).

use chrono::{DateTime, Datelike, FixedOffset, TimeZone, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

// ── Структура записи об item'е ────────────────────────────────────────────────

#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct DbItemRecord {
    pub item_id: String,
    pub registered_at: String,
    pub project_name: String,
    pub main_folder_name: String,
    pub project_path_gd: String,
    pub contact: Vec<String>,
    pub description: String,
    pub tags: Vec<String>,
    pub year: String,
    pub find_time: String,
    /// Момент прогона (epoch ms, UTC), снятый фронтом один раз на элемент.
    /// `None` — запись из старого потока: тогда падаем на текущее время.
    pub stamped_at: Option<i64>,
    /// Смещение опорного пояса от UTC в этот момент, минуты на восток.
    ///
    /// Едет числом, а не именем пояса, намеренно: имя требовало бы здесь второй
    /// копии базы часовых поясов и второго набора правил перехода на летнее время.
    /// Смещение уже посчитано там, где эти правила есть (`src/Utils/timeStamp.ts`),
    /// и на один конкретный момент — значит переходы учтены по определению.
    pub tz_offset_min: i32,
    pub cur_item: String,
    pub size: i64,
    pub is_folder: bool,
}

// ── In-memory хранилище item'ов ───────────────────────────────────────────────

pub struct DbState {
    pub items: HashMap<String, DbItemRecord>,
}

impl DbState {
    pub fn new() -> Self {
        Self {
            items: HashMap::new(),
        }
    }
}

// ── Хелперы для работы со временем ───────────────────────────────────────────

/// Парсит "HH:MM:SS", "MM:SS" или просто секунды → u64 секунд.
fn parse_duration_secs(s: &str) -> u64 {
    let s = s.trim();
    let parts: Vec<&str> = s.split(':').collect();
    match parts.as_slice() {
        [h, m, sec] => {
            let h: u64 = h.parse().unwrap_or(0);
            let m: u64 = m.parse().unwrap_or(0);
            let sc: u64 = sec.parse::<f64>().unwrap_or(0.0) as u64;
            h * 3600 + m * 60 + sc
        }
        [m, sec] => {
            let m: u64 = m.parse().unwrap_or(0);
            let sc: u64 = sec.parse::<f64>().unwrap_or(0.0) as u64;
            m * 60 + sc
        }
        [sec] => sec.parse::<f64>().unwrap_or(0.0) as u64,
        _ => 0,
    }
}

fn secs_to_hms(secs: u64) -> String {
    format!(
        "{:02}:{:02}:{:02}",
        secs / 3600,
        (secs % 3600) / 60,
        secs % 60
    )
}

/// Считает разницу в секундах между двумя ISO-8601 строками (ended_at - registered_at).
fn render_secs(registered_at: &str, ended_at: &str) -> u64 {
    use chrono::DateTime;
    let parse =
        |s: &str| -> Option<i64> { DateTime::parse_from_rfc3339(s).map(|d| d.timestamp()).ok() };
    let start = parse(registered_at).unwrap_or(0);
    let end = parse(ended_at).unwrap_or(start);
    (end - start).max(0) as u64
}

/// Нормализует ISO-8601 строку к UTC "…Z" с миллисекундами.
/// registeredAt из Rust приходит как "+00:00" (микросекунды), а endedAt/startedAt из JS —
/// уже "Z" (мс). Приводим всё к единому виду, чтобы парсеры графиков не спотыкались.
fn iso_utc_z(s: &str) -> String {
    use chrono::{DateTime, SecondsFormat};
    DateTime::parse_from_rfc3339(s)
        .map(|d| {
            d.with_timezone(&Utc)
                .to_rfc3339_opts(SecondsFormat::Millis, true)
        })
        .unwrap_or_else(|_| s.to_string())
}

/// Расширение файла в нижнем регистре ("clip.MP4" → "mp4"). Без точки → "".
fn file_ext(name: &str) -> String {
    match name.rfind('.') {
        Some(i) if i + 1 < name.len() => name[i + 1..].to_lowercase(),
        _ => String::new(),
    }
}

/// Путь относительно корня проекта: strip project_path_gd, разделители → "/".
/// Файл не под корнем (нетипично) → оставляем абсолютный путь как есть.
fn rel_to_project(abs: &str, project_root: &str) -> String {
    let path = Path::new(abs);
    let root = Path::new(project_root);
    if let Ok(rel) = path.strip_prefix(root) {
        return rel.to_string_lossy().replace('\\', "/");
    }
    // Файл мог уехать в СОСЕДНИЙ проект ('../../srtEdit/IN') — так строятся цепочки
    // проектов. Тогда режем от главной папки и возвращаем путь с '../': иначе в архив
    // попал бы абсолютный путь этой машины, а .jsonl уезжает в облако и читается сайтом,
    // где `/Users/<кто-то>/...` не значит ничего и вдобавок светит локальную раскладку.
    if let Some(main_root) = root.parent() {
        if let Ok(rel) = path.strip_prefix(main_root) {
            return format!("../{}", rel.to_string_lossy().replace('\\', "/"));
        }
    }
    abs.to_string()
}

// ── Вспомогательные функции ───────────────────────────────────────────────────

fn month_name(month: u32) -> &'static str {
    match month {
        1 => "January",
        2 => "February",
        3 => "March",
        4 => "April",
        5 => "May",
        6 => "June",
        7 => "July",
        8 => "August",
        9 => "September",
        10 => "October",
        11 => "November",
        12 => "December",
        _ => "Unknown",
    }
}

/// Момент, от которого печатаются временные маски этой записи.
///
/// Раньше здесь стоял `Utc::now()`, и это был отдельный от фронта источник времени:
/// фронт печатал маски в локальном поясе машины, Rust — в UTC. Одна и та же маска
/// `$YYYY` в имени результата и в пути архива статистики могла разойтись на год в
/// новогоднюю ночь, а на границе месяца — расходилась регулярно. Теперь момент один
/// и приходит вместе с записью.
fn stamp_time(record: &DbItemRecord) -> DateTime<FixedOffset> {
    let offset = FixedOffset::east_opt(record.tz_offset_min * 60)
        .unwrap_or_else(|| FixedOffset::east_opt(0).expect("нулевое смещение всегда валидно"));
    match record
        .stamped_at
        .and_then(|ms| Utc.timestamp_millis_opt(ms).single())
    {
        Some(at) => at.with_timezone(&offset),
        None => Utc::now().with_timezone(&offset),
    }
}

// Здесь жили `apply_vars` и `resolve_path` — второй движок подстановки масок, ручной
// дубль `src/Utils/masks.ts`. Он знал 14 масок против 21 фронтовой, и расхождение ничем
// не ловилось: добавленная на фронте маска в путь архива не подставлялась, доезжала до
// файловой системы буквально и молча заводила папку с именем `$curItemName`.
//
// Наследие electron-родителя: команду инициирует фронт (`processItem.ts` → `item:end`),
// и все данные для пути у него есть — он просто слал сюда сырые сегменты. Теперь пути
// приходят готовыми из `src/PROCESSING/utils/statsArchivePaths.ts`, и источник масок
// в программе ровно один.
//
// Что осталось здесь намеренно: `stamp_time` и ключи периода (`day_key`/`month_key`/
// `year_key`) — это СОДЕРЖИМОЕ строк статистики, а не путь, и на фронт им незачем.

// ── Чтение / запись JSON-файлов ───────────────────────────────────────────────

/// Читает агрегат периода; отсутствующий или битый файл даёт пустой объект.
///
/// Раньше здесь было своё чтение, которое при неразобранном JSON молча возвращало `{}`.
/// Для агрегата это не «взяли дефолт», а **обнуление накопленной статистики периода**:
/// следующая запись легла бы поверх пустого объекта, и месяц начался бы заново без следа.
/// Теперь чтение общее с настройками (`fs_commands::read_json_or`) — битый файл остаётся
/// рядом как `.corrupt` и попадает в лог, так что потеря перестала быть немой.
fn read_json(path: &Path) -> Value {
    super::fs_commands::read_json_or(path, json!({}))
}

/// Пишет агрегат периода АТОМАРНО.
///
/// Раньше был `std::fs::write`, который обрезает файл перед наполнением. Обрыв в этом
/// окне давал усечённый файл, а `read_json` при ошибке разбора возвращает `{}` — то есть
/// **вся накопленная статистика периода молча обнулялась** и начинала считаться заново.
/// Окно возникает постоянно: на каждый обработанный item пишется четыре таких файла.
fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let content = serde_json::to_string_pretty(value).map_err(|e| format!("serialize: {}", e))?;
    // write_atomic сам создаёт родительские каталоги.
    super::fs_commands::write_atomic(path, content.as_bytes())
}

// ── Period stats — ключи ─────────────────────────────────────────────────────

// Ключи периодов — от метки записи, а не от `Utc::now()`: иначе на границе суток
// путь файла (`$YYYY`/`$MM` через apply_vars) и ключ периода внутри него считались бы
// по разным часам, и один прогон разъезжался бы по двум корзинам.

/// "05 (21 May)"
pub fn day_key(record: &DbItemRecord) -> String {
    let now = stamp_time(record);
    format!(
        "{:02} ({:02} {})",
        now.month(),
        now.day(),
        month_name(now.month())
    )
}

/// "05 May"
pub fn month_key(record: &DbItemRecord) -> String {
    let now = stamp_time(record);
    format!("{:02} {}", now.month(), month_name(now.month()))
}

/// "2026"
pub fn year_key(record: &DbItemRecord) -> String {
    format!("{}", stamp_time(record).year())
}

// ── Запись статистики ─────────────────────────────────────────────────────────

/// ВАЖНО про параллелизм: `read_json` → `upsert_period` → `write_json` — это
/// read-modify-write, и он НЕ защищён сам по себе. Сериализуется он тем, что
/// вызывающий (`log_window_emit_item_end`) держит замок `DbState` через весь
/// `write_analytics`. Замок этот существует ради `DbState.items`, а файловый цикл
/// закрывает заодно — то есть защита случайная.
///
/// Если когда-нибудь захочется «оптимизировать» и отпускать замок раньше (склонировать
/// запись и работать с файлами без него — обычно так и правильно), инкременты начнут
/// теряться: два одновременно завершившихся item'а прочитают одно значение и запишут
/// каждый своё. Тогда сюда нужен собственный замок.
fn upsert_period(
    existing: &mut Value,
    key: &str,
    record: &DbItemRecord,
    status: &str,
    cost: f64,
    ended_at: &str,
    duration: &str,
) {
    let success: u64 = if status == "done" { 1 } else { 0 };
    let error: u64 = if status == "error" { 1 } else { 0 };

    // duration — суммарная длительность выходных медиафайлов, переданная из processItem.
    let media_secs = parse_duration_secs(duration);
    // renderTime — фактическое время обработки (конец − старт).
    let render_s = render_secs(&record.registered_at, ended_at);

    match existing.get_mut(key).and_then(|e| e.as_object_mut()) {
        Some(obj) => {
            let files = obj.get("files").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
            obj.insert("files".into(), json!(files));

            let mut projects: Vec<String> = obj
                .get("project")
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|v| v.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            if !projects.contains(&record.project_name) {
                projects.push(record.project_name.clone());
            }
            obj.insert("project".into(), json!(projects));

            let sc = obj
                .get("successCount")
                .and_then(|v| v.as_u64())
                .unwrap_or(0)
                + success;
            obj.insert("successCount".into(), json!(sc));
            let ec = obj.get("errorCount").and_then(|v| v.as_u64()).unwrap_or(0) + error;
            obj.insert("errorCount".into(), json!(ec));

            let tc = obj.get("totalCost").and_then(|v| v.as_f64()).unwrap_or(0.0) + cost;
            obj.insert("totalCost".into(), json!(tc));

            let dur = parse_duration_secs(
                obj.get("duration")
                    .and_then(|v| v.as_str())
                    .unwrap_or("00:00:00"),
            );
            obj.insert("duration".into(), json!(secs_to_hms(dur + media_secs)));

            let rt = parse_duration_secs(
                obj.get("renderTime")
                    .and_then(|v| v.as_str())
                    .unwrap_or("00:00:00"),
            );
            obj.insert("renderTime".into(), json!(secs_to_hms(rt + render_s)));
        }
        None => {
            existing[key] = json!({
                "files": 1,
                "project": [&record.project_name],
                "successCount": success,
                "errorCount": error,
                "totalCost": cost,
                "duration": secs_to_hms(media_secs),
                "renderTime": secs_to_hms(render_s),
            });
        }
    }
}

pub fn write_by_day(
    path: &Path,
    record: &DbItemRecord,
    status: &str,
    cost: f64,
    ended_at: &str,
    duration: &str,
) -> Result<(), String> {
    let mut data = read_json(path);
    upsert_period(
        &mut data,
        &day_key(record),
        record,
        status,
        cost,
        ended_at,
        duration,
    );
    write_json(path, &data)
}

pub fn write_by_month(
    path: &Path,
    record: &DbItemRecord,
    status: &str,
    cost: f64,
    ended_at: &str,
    duration: &str,
) -> Result<(), String> {
    let mut data = read_json(path);
    upsert_period(
        &mut data,
        &month_key(record),
        record,
        status,
        cost,
        ended_at,
        duration,
    );
    write_json(path, &data)
}

pub fn write_by_year(
    path: &Path,
    record: &DbItemRecord,
    status: &str,
    cost: f64,
    ended_at: &str,
    duration: &str,
) -> Result<(), String> {
    let mut data = read_json(path);
    upsert_period(
        &mut data,
        &year_key(record),
        record,
        status,
        cost,
        ended_at,
        duration,
    );
    write_json(path, &data)
}

pub fn write_total_by_project(
    path: &Path,
    record: &DbItemRecord,
    status: &str,
    cost: f64,
    ended_at: &str,
    duration: &str,
) -> Result<(), String> {
    let mut data = read_json(path);
    let success: u64 = if status == "done" { 1 } else { 0 };
    let error: u64 = if status == "error" { 1 } else { 0 };

    let media_secs = parse_duration_secs(duration);
    let render_s = render_secs(&record.registered_at, ended_at);

    if let Some(obj) = data.as_object_mut() {
        let files = obj.get("files").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
        obj.insert("files".into(), json!(files));
        obj.insert("project".into(), json!(&record.project_name));

        let sc = obj
            .get("successCount")
            .and_then(|v| v.as_u64())
            .unwrap_or(0)
            + success;
        obj.insert("successCount".into(), json!(sc));
        let ec = obj.get("errorCount").and_then(|v| v.as_u64()).unwrap_or(0) + error;
        obj.insert("errorCount".into(), json!(ec));

        let tc = obj.get("totalCost").and_then(|v| v.as_f64()).unwrap_or(0.0) + cost;
        obj.insert("totalCost".into(), json!(tc));

        let mut contacts: Vec<String> = obj
            .get("contact")
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        for c in &record.contact {
            if !contacts.contains(c) {
                contacts.push(c.clone());
            }
        }
        obj.insert("contact".into(), json!(contacts));

        let dur = parse_duration_secs(
            obj.get("duration")
                .and_then(|v| v.as_str())
                .unwrap_or("00:00:00"),
        );
        obj.insert("duration".into(), json!(secs_to_hms(dur + media_secs)));

        let rt = parse_duration_secs(
            obj.get("renderTime")
                .and_then(|v| v.as_str())
                .unwrap_or("00:00:00"),
        );
        obj.insert("renderTime".into(), json!(secs_to_hms(rt + render_s)));
    } else {
        data = json!({
            "project": &record.project_name,
            "contact": &record.contact,
            "files": 1,
            "successCount": success,
            "errorCount": error,
            "totalCost": cost,
            "duration": secs_to_hms(media_secs),
            "renderTime": secs_to_hms(render_s),
        });
    }
    write_json(path, &data)
}

// Версия схемы JSONL-строки. Растёт при добавлении/переименовании ключей.
// Читатели статистики должны ветвиться по этому полю (v1: см. ideasAndTest/STATS_SCHEMA_PLAN.md).
const LOCAL_ARCHIVE_SCHEMA_VERSION: u32 = 1;

/// Пофайловая запись статистики (пресет "Локальный архив (JSONL)").
/// Атомарные факты по одному item'у; агрегаты (за период / по проекту / платные-бесплатные)
/// считаются на чтении. Схема заморожена в v1.
///
/// - `started_at` — реальный старт обработки (из лог-группы), НЕ registeredAt (= время находки).
/// - `duration`   — хронометраж ВЫХОДНЫХ медиафайлов ("HH:MM:SS"), считается ffprobe на фронте.
/// - `out_files`  — абсолютные пути финальных файлов; здесь режутся до пути от корня проекта.
/// Дописать метку машины перед расширением: `2026.08.jsonl` → `2026.08.alexeys-imac-a1b2.jsonl`.
///
/// Метка — hostname плюс хвост ключа машины (`crate::machine`). Только hostname не
/// годится: дефолтные имена маков совпадают, и две такие машины писали бы в один
/// объект, затирая строки друг друга, — ровно то, от чего метка и защищает. Только
/// uuid тоже не годится: через полгода по имени файла никто не поймёт, чья это
/// статистика.
///
/// `in_mirror = false` — путь возвращается как есть. Флаг аргументом, а не чтением
/// глобального состояния внутри: так функция чистая и её тест не зависит от того,
/// что параллельно делают другие тесты.
fn machine_scoped_if(path: &Path, in_mirror: bool) -> std::path::PathBuf {
    if !in_mirror {
        return path.to_path_buf();
    }
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("stat");
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("jsonl");
    path.with_file_name(format!("{stem}.{}.{ext}", crate::machine::slug()))
}

pub fn write_local_archive(
    path: &Path,
    record: &DbItemRecord,
    status: &str,
    cost: f64,
    ended_at: &str,
    started_at: &str,
    duration: &str,
    out_files: &[String],
) -> Result<(), String> {
    // local-archive пишет в .jsonl (одна JSON-строка на item), И В ФАЙЛ СВОЕЙ МАШИНЫ.
    //
    // Имя машины в названии обязательно: в объектном хранилище нет дописывания в
    // конец, заливка перезаписывает объект целиком. Две машины, пишущие один
    // `2026.08.jsonl`, затрут строки друг друга — и потеря будет тихой, задним
    // числом. Со своим файлом у каждой машины конфликта нет по построению, а чтение
    // статистики за месяц становится склейкой файлов (это впереди).
    // Метка машины — ТОЛЬКО если файл уедет в облако. В локальной папке, которая ни
    // с чем не синхронизируется, затирать друг друга некому, а имя хоста в названии
    // будет только мешать глазам.
    let plain = path.with_extension("jsonl");
    let jsonl_path = machine_scoped_if(&plain, crate::storage::paths::under_global_mirror(&plain));
    if let Some(parent) = jsonl_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("mkdir: {}", e))?;
    }

    // Пути финальных файлов — относительно корня проекта (projectPathGD не пишем: на разных
    // машинах он разный, корень восстанавливается из расположения самого .jsonl).
    let out_rel: Vec<String> = out_files
        .iter()
        .map(|f| rel_to_project(f, &record.project_path_gd))
        .collect();
    let out_type = out_rel.first().map(|f| file_ext(f)).unwrap_or_default();

    let entry = json!({
        "schemaVersion":  LOCAL_ARCHIVE_SCHEMA_VERSION,
        "itemId":         &record.item_id,
        "status":         status,
        "project":        &record.project_name,
        "mainFolder":     &record.main_folder_name,
        "curItem":        &record.cur_item,
        "inType":         file_ext(&record.cur_item),
        "outType":        out_type,
        "registeredAt":   iso_utc_z(&record.registered_at),  // нашли файл
        "startedAt":      iso_utc_z(started_at),              // старт обработки
        "endedAt":        iso_utc_z(ended_at),                // конец
        "outSec":         parse_duration_secs(duration),      // хронометраж результата, сек
        "renderSec":      render_secs(started_at, ended_at),  // честный рендер без очереди
        "out":            out_rel,
        "totalCost":      cost,
    });

    use std::io::Write as IoWrite;
    // Собираем строку с переносом ЗАРАНЕЕ и пишем одним write_all → один syscall.
    // O_APPEND на локальной ФС делает такой write атомарным, поэтому параллельная
    // обработка нескольких item'ов не переплетает строки в середине (в отличие от
    // writeln!, который мог дробить вывод на data + '\n').
    let line = format!(
        "{}\n",
        serde_json::to_string(&entry).map_err(|e| e.to_string())?
    );
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&jsonl_path)
        .map_err(|e| format!("open {}: {}", jsonl_path.display(), e))?;
    file.write_all(line.as_bytes())
        .map_err(|e| format!("write: {}", e))
}

// ── Встроенный архив проекта ─────────────────────────────────────────────────

// Сегменты встроенного архива (`$projectPathGD/options/_stats/$YYYY.$MM`) переехали на
// фронт — `PROJECT_STATS_SEGMENTS` в `src/PROCESSING/utils/statsArchivePaths.ts`. Там же
// объяснено, почему это не настройка, а встроенный путь: файл — канал доставки статистики
// на сайт (`PIPELINE.md` §14), и галочкой в settings.json одной машины он быть не может.
//
// Формат имени согласован с сайтом и с `ideasAndTest/+STATS_SCHEMA_PLAN.md` — менять его
// в одиночку нельзя ни с той стороны, ни с этой.

/// Папка встроенного архива внутри проекта — по ней узнаём настроечные дубли.
/// Дубль константы с фронтом: имена папок здесь обязаны совпадать с теми, что строит
/// `statsArchivePaths.ts`, иначе сторож двойной записи перестанет узнавать свой путь.
const PROJECT_STATS_DIR: [&str; 2] = ["options", "_stats"];

/// Ведёт ли настроечный архив в ту же папку, что встроенный.
///
/// Нужно ровно для того, чтобы не писать item дважды. Сравниваем КАТАЛОГ, а не файл:
/// у человека в настройках может стоять своя маска имени (`$MM.$YYYY` вместо
/// `$YYYY.$MM`), и по имени файла дубль бы не опознался — в `_stats` лежали бы два
/// файла с одними и теми же строками.
fn is_project_stats_dir(path: &Path, record: &DbItemRecord) -> bool {
    if record.project_path_gd.is_empty() {
        return false;
    }
    let mut expected = PathBuf::from(&record.project_path_gd);
    for seg in PROJECT_STATS_DIR {
        expected = expected.join(seg);
    }
    path.parent().map(|p| p == expected).unwrap_or(false)
}

// ── Главная точка входа ───────────────────────────────────────────────────────

/// Цель дополнительного архива: готовый путь и шаблон, которым его писать.
pub struct ArchiveTarget {
    pub template_id: String,
    pub path: PathBuf,
}

/// Пишет встроенный архив проекта и дополнительные архивы — по ГОТОВЫМ путям.
///
/// Пути считает фронт (`src/PROCESSING/utils/statsArchivePaths.ts`): там же живут маски
/// и там же читаются `storage.localArchives` из настроек. Сюда приходит результат.
///
/// `record` по-прежнему нужен и остаётся: из него берётся СОДЕРЖИМОЕ строк — проект,
/// теги, контакт, метка времени для ключа периода. Это не путь, и на фронт оно не ездит.
pub fn write_analytics(
    item_id: &str,
    status: &str,
    total_cost: f64,
    ended_at: &str,
    started_at: &str,
    duration: &str,
    out_files: &[String],
    project_stats_path: Option<&Path>,
    archives: &[ArchiveTarget],
    db_state: &DbState,
) {
    let record = match db_state.items.get(item_id) {
        Some(r) => r.clone(),
        None => {
            println!("[db_analytics] itemId={} not found in DbState (registerFound was not called or failed)", item_id);
            return;
        }
    };

    // ── 1. Встроенный архив проекта — до настроек и независимо от них ─────────
    //
    // Идёт первым намеренно: он обязательный, а всё дальше — добавки человека. Сбой
    // чтения settings.json не должен уносить с собой статистику проекта.
    match project_stats_path {
        Some(p) => {
            match write_local_archive(
                p, &record, status, total_cost, ended_at, started_at, duration, out_files,
            ) {
                Ok(()) => println!("[db_analytics] ✓ проект: {}", p.display()),
                Err(e) => println!("[db_analytics] ✗ проект: {}", e),
            }
        }
        // Пустой `projectPathGD` — единственная причина: путь стал бы относительным
        // и файл ушёл бы в рабочий каталог процесса, поэтому фронт шлёт `null`.
        None => println!(
            "[db_analytics] встроенный архив пропущен: не разобран projectPathGD (item={})",
            item_id
        ),
    }

    // ── 2. Дополнительные архивы ─────────────────────────────────────────────
    println!(
        "[db_analytics] {} archives, item={} project={} status={}",
        archives.len(),
        item_id,
        record.project_name,
        status
    );

    for archive in archives {
        let template_id = archive.template_id.as_str();
        let resolved = &archive.path;

        // Настроечная запись «архив в папку проекта» — встроенный архив уже написан
        // выше. Молча писать ещё раз нельзя: в `_stats` появился бы второй файл с теми
        // же строками, и сайт, склеивающий папку целиком, посчитал бы каждую работу
        // дважды.
        //
        // Фронт отсеивает такие цели ещё до IPC, и эта проверка выглядит дублирующей.
        // Она здесь намеренно: защита от удвоения обязана стоять у того, кто ПИШЕТ файл.
        // Иначе единственный сторож живёт в слое, где тестраннера нет вообще, и любая
        // будущая правка расчёта путей снимет его молча.
        if is_project_stats_dir(resolved, &record) {
            println!(
                "[db_analytics] template={} ведёт в options/_stats проекта — пропущен, \
                 этот архив теперь пишется всегда (запись в настройках можно удалить)",
                template_id
            );
            continue;
        }

        println!(
            "[db_analytics] template={} → {}",
            template_id,
            resolved.display()
        );

        let result = match template_id {
            "by-day" => write_by_day(resolved, &record, status, total_cost, ended_at, duration),
            "by-month" => write_by_month(resolved, &record, status, total_cost, ended_at, duration),
            "by-year" => write_by_year(resolved, &record, status, total_cost, ended_at, duration),
            "total-by-project" => {
                write_total_by_project(resolved, &record, status, total_cost, ended_at, duration)
            }
            "local-archive" => write_local_archive(
                resolved, &record, status, total_cost, ended_at, started_at, duration, out_files,
            ),
            other => {
                println!("[db_analytics] unknown template: {}", other);
                continue;
            }
        };

        match result {
            Ok(()) => println!("[db_analytics] ✓ {}", resolved.display()),
            Err(e) => println!("[db_analytics] ✗ template={} err={}", template_id, e),
        }
    }
}

#[cfg(test)]
mod project_stats_tests {
    use super::*;

    fn record(project_path_gd: &str) -> DbItemRecord {
        DbItemRecord {
            item_id: "i1".into(),
            registered_at: "2026-08-19T10:00:00Z".into(),
            project_name: "пр".into(),
            main_folder_name: "гл".into(),
            project_path_gd: project_path_gd.into(),
            contact: vec![],
            description: String::new(),
            tags: vec![],
            year: String::new(),
            find_time: String::new(),
            stamped_at: None,
            tz_offset_min: 0,
            cur_item: "123.mp4".into(),
            size: 0,
            is_folder: false,
        }
    }

    /// Запись с меткой прогона: возвращает `record`, но со снятым временем.
    fn stamped(project_path_gd: &str, stamped_at_ms: i64, tz_offset_min: i32) -> DbItemRecord {
        let mut r = record(project_path_gd);
        r.stamped_at = Some(stamped_at_ms);
        r.tz_offset_min = tz_offset_min;
        r
    }

    /// 2026-08-17T21:30:00Z — момент, на котором пояс меняет ДАТУ, а не только часы.
    const AT: i64 = 1_787_002_200_000;

    /// Маски печатаются в опорном поясе записи, а не в UTC машины.
    ///
    /// Это и есть вся суть: два воркера в разных поясах, взявшие один момент, обязаны
    /// написать одни и те же цифры — иначе результаты одного прогона расходятся по
    /// разным папкам и по именам уже не собираются обратно.
    #[test]
    fn ключи_периода_печатаются_в_опорном_поясе() {
        // Печать масок в путях уехала на фронт вместе с `apply_vars`, но тот же
        // `stamp_time` остался под ключами периода — на них проверка и переехала.
        assert_eq!(day_key(&stamped("/m/к/п", AT, 180)), "08 (18 August)"); // UTC+3 — уже 18-е
        assert_eq!(day_key(&stamped("/m/к/п", AT, 0)), "08 (17 August)"); // UTC — ещё 17-е

        // Западный пояс — смещение отрицательное, дата откатывается назад.
        assert_eq!(day_key(&stamped("/m/к/п", AT, -240)), "08 (17 August)"); // UTC-4
    }

    /// Ключ периода считается от ТОЙ ЖЕ метки, что и путь файла.
    ///
    /// Разойдись они — прогон в ночь на 18-е писал бы в файл за 18 августа корзину
    /// «17 August», и суточная сводка была бы неверна ровно в те дни, когда работали
    /// ночью, то есть чаще всего.
    #[test]
    fn ключ_периода_и_путь_считаются_от_одной_метки() {
        let msk = stamped("/m/к/п", AT, 180);
        assert_eq!(day_key(&msk), "08 (18 August)");
        assert_eq!(month_key(&msk), "08 August");
        assert_eq!(year_key(&msk), "2026");
    }

    /// `$curMonthStr` — тоже из метки: он уходит в имена папок наравне с цифрами.
    #[test]
    fn название_месяца_из_метки() {
        // 2026-01-01T00:30:00Z в UTC+3 — это уже 03:30 первого января,
        // а в UTC-4 ещё 31 декабря прошлого года.
        let ny_eve: i64 = 1_767_227_400_000;
        let msk = stamped("/m/к/п", ny_eve, 180);
        assert_eq!(month_key(&msk), "01 January");
        assert_eq!(year_key(&msk), "2026");

        let ny = stamped("/m/к/п", ny_eve, -240);
        assert_eq!(month_key(&ny), "12 December");
        assert_eq!(year_key(&ny), "2025");
    }

    /// Путь, который шлёт фронт для встроенного архива, обязан опознаваться своим же
    /// сторожем. Разойдись форма пути и форма проверки — сторож перестал бы срабатывать
    /// молча, и настроечный дубль снова начал бы удваивать статистику.
    #[test]
    fn встроенный_путь_опознаётся_как_папка_статистики() {
        let r = record("/m/клиент/проект");
        let встроенный = Path::new("/m/клиент/проект/options/_stats/2026.08.json");
        assert!(is_project_stats_dir(встроенный, &r));
    }

    /// Дубль опознаётся по КАТАЛОГУ: у человека в настройках может стоять своя
    /// маска имени, и сравнение по файлу пропустило бы вторую копию тех же строк.
    #[test]
    fn настроечный_архив_с_другой_маской_имени_считается_дублем() {
        let r = record("/m/клиент/проект");
        // `$MM.$YYYY` вместо `$YYYY.$MM` — имя другое, каталог тот же.
        let свой = Path::new("/m/клиент/проект/options/_stats/08.2026.json");
        assert!(is_project_stats_dir(свой, &r));
    }

    /// А архив в своей папке — не дубль, его писать надо.
    #[test]
    fn чужая_папка_дублем_не_считается() {
        let r = record("/m/клиент/проект");
        let чужой = Path::new("/Users/x/render/total/2026.08.json");
        assert!(!is_project_stats_dir(чужой, &r));
    }

    /// Пустой `projectPathGD` — единственный случай, когда встроенный архив писать
    /// некуда. Проверка должна отвечать «не дубль», а не сравнивать с относительным
    /// `options/_stats`, иначе чужой архив с таким же хвостом был бы съеден.
    #[test]
    fn без_пути_проекта_дублей_нет() {
        let r = record("");
        assert!(!is_project_stats_dir(
            Path::new("options/_stats/2026.08.json"),
            &r
        ));
    }
}

#[cfg(test)]
mod machine_tests {
    use super::*;

    /// Имя машины в имени файла статистики — защита от тихой потери строк: в R2 нет
    /// дописывания, и две машины, пишущие один `2026.08.jsonl`, затрут друг друга.
    /// Метка машины нужна ТОЛЬКО там, где файл уедет в облако: в R2 нет дописывания,
    /// и две машины, заливающие один `2026.08.jsonl`, затрут строки друг друга.
    #[test]
    fn в_зеркале_имя_машины_дописывается() {
        let p = Path::new("/mirror/Кл/Пр/options/__stat/2026.08.jsonl");
        let name = machine_scoped_if(p, true)
            .file_name()
            .unwrap()
            .to_string_lossy()
            .to_string();
        assert!(name.starts_with("2026.08."), "получили {name}");
        assert!(name.ends_with(".jsonl"), "получили {name}");
        assert_ne!(name, "2026.08.jsonl", "имя машины обязано появиться");
    }

    /// А в локальной папке, которая ни с чем не синхронизируется, затирать друг
    /// друга некому — метка была бы мусором в имени.
    #[test]
    fn вне_зеркала_имя_остаётся_чистым() {
        let p = Path::new("/Users/x/Work/проект/options/__stat/2026.08.jsonl");
        assert_eq!(machine_scoped_if(p, false), p.to_path_buf());
    }

    // Санитизация имени хоста переехала в `crate::machine` вместе с ключом машины —
    // её тесты там же.
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_utc_z_normalizes_rust_and_js_timestamps() {
        // registeredAt из Rust: "+00:00" с микросекундами → "…Z" с мс
        assert_eq!(
            iso_utc_z("2026-07-08T13:44:54.816390+00:00"),
            "2026-07-08T13:44:54.816Z"
        );
        // endedAt из JS: уже "…Z" (мс) → идемпотентно
        assert_eq!(
            iso_utc_z("2026-07-08T13:55:54.011Z"),
            "2026-07-08T13:55:54.011Z"
        );
        // смещение приводится к UTC
        assert_eq!(
            iso_utc_z("2026-07-08T16:44:54.000+03:00"),
            "2026-07-08T13:44:54.000Z"
        );
        // мусор — оставляем как есть, без паники
        assert_eq!(iso_utc_z(""), "");
        assert_eq!(iso_utc_z("not-a-date"), "not-a-date");
    }

    #[test]
    fn file_ext_extracts_lowercase_extension() {
        assert_eq!(file_ext("clip.MP4"), "mp4");
        // реальный curItem с двойной точкой перед расширением
        assert_eq!(file_ext("1 - Открытие. Слово..mp4"), "mp4");
        assert_eq!(file_ext("noext"), "");
        assert_eq!(file_ext("trailingdot."), "");
        assert_eq!(file_ext("a.b.mov"), "mov");
    }

    #[test]
    fn rel_to_project_strips_root() {
        let root = "/Users/x/newMainFolder/reels from vid";
        assert_eq!(
            rel_to_project(
                "/Users/x/newMainFolder/reels from vid/OUT/shorts/clip_01.mp4",
                root
            ),
            "OUT/shorts/clip_01.mp4"
        );
        // соседний проект в той же главной папке — режем от неё, с '../'
        assert_eq!(
            rel_to_project("/Users/x/newMainFolder/srtEdit/IN/clip_01.mp4", root),
            "../srtEdit/IN/clip_01.mp4"
        );
        // файл вне главной папки — оставляем абсолютный путь
        assert_eq!(rel_to_project("/tmp/other.mp4", root), "/tmp/other.mp4");
    }

    #[test]
    fn render_secs_uses_started_not_registered() {
        // старт 13:50:12 → конец 13:55:54 = 342 c (очередь до старта НЕ входит)
        assert_eq!(
            render_secs("2026-07-08T13:50:12.000Z", "2026-07-08T13:55:54.000Z"),
            342
        );
    }
}
