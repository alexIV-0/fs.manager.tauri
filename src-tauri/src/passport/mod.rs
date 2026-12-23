//! Паспорт машины (openspec/changes/add-machine-passport).
//!
//! Что стоит на этой машине (After Effects, Moho, ffmpeg, модели whisper), какое у неё
//! железо и тянет ли она стрим — и метки, по которым сайт решает, какие задачи ей
//! давать (`innovation-hub/openspec/changes/add-machine-capabilities`).
//!
//! Устройство:
//! - `refresh` — быстрая часть (поиск программ, железо); зовёт MAIN_WIN при запуске и
//!   по «Перепроверить». Папку моделей whisper и рабочую папку знает только фронт
//!   (localStorage), поэтому они приходят аргументами.
//! - `stream_check` — тяжёлая проверка стрима (10 с кодирования). Её запускает MAIN_WIN,
//!   когда ни воркер, ни обработка не заняты: о занятости знает только фронт.
//! - Итог проверки стрима кешируется в `machine_passport.json` по ключу «ffmpeg +
//!   видеокарта + версия программы + версия проверки»: повтор — только когда что-то
//!   из этого сменилось или по кнопке.
//! - На сайт паспорт уходит из демона хранилища (`storage/daemon.rs`) на такте `ping`:
//!   при подключении, при изменении и повтором после сбоя сети.

mod apps;
mod hardware;
mod stream_check;

use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::Emitter;

use crate::commands::process_utils::HiddenConsole;

/// Версия формата, который уходит на сайт.
pub const SCHEMA: u32 = 1;

/// Метки — как `MACHINE_LABELS` в `kit/plugin/contract.ts`; порядок тот же.
pub const LABELS: [&str; 6] = ["ffmpeg", "ae", "moho", "whisper", "tts", "stream"];

/// Пороги «не ниже» (решение владельца 2026-12-17): старшее число версии. Не прочиталась
/// версия — порог не применяется: машины настраиваем сами, версия — не главное.
pub const MIN_AE_MAJOR: u32 = 26;
pub const MIN_MOHO_MAJOR: u32 = 12;

/// Паспорт поменялся — всем окнам (broadcast).
pub const EVENT_CHANGED: &str = "machine-passport-changed";
/// Паспорт вписал найденную программу в `programPaths.json` — сторы путей перечитать.
pub const EVENT_PROGRAM_PATHS: &str = "program-paths-changed";

/// Что нашлось по одной программе (или по моделям whisper).
#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// Метка ставится: найдено, версия не ниже порога, проверка прошла.
    pub ok: bool,
    pub version: Option<String>,
    /// Почему метки нет — для окна и для сайта.
    pub reason: Option<String>,
    /// Путь на этой машине. Только для окна настроек — на сайт не уходит.
    pub path: Option<String>,
    /// Откуда путь: `settings` — вписан человеком, `autofilled` — найден и вписан
    /// паспортом, `system` — найден системным поиском (ffmpeg). Только окно.
    pub source: Option<String>,
    /// Модели whisper: сколько файлов в папке.
    pub models: Option<u32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Apps {
    pub ae: Option<AppInfo>,
    pub moho: Option<AppInfo>,
    pub ffmpeg: Option<AppInfo>,
    pub whisper: Option<AppInfo>,
    /// Движок llama.cpp (`llama-tts`) и пары моделей Qwen3-TTS.
    pub tts: Option<AppInfo>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    /// `mac` | `win` | `linux` — как `PluginPlatform`.
    pub os: String,
    pub os_version: Option<String>,
    pub cpu: Option<String>,
    /// Физические ядра (если не узнать — логические).
    pub cores: Option<u32>,
    pub ram_gb: Option<f64>,
    pub gpu: Option<String>,
    /// Свободно на диске с рабочей папкой (или домашней).
    pub disk_free_gb: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StreamCheck {
    pub ok: bool,
    /// Во сколько раз кодирование быстрее реального времени.
    pub speed: Option<f64>,
    pub encoder: Option<String>,
    pub checked_at: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Passport {
    pub schema: u32,
    pub labels: Vec<String>,
    pub apps: Apps,
    pub hardware: Hardware,
    /// Итог проверки стрима; `None` — ещё не проверяли.
    pub stream: Option<StreamCheck>,
    /// Версия программы.
    pub app: String,
    pub scanned_at: String,
    /// Проверку стрима надо (пере)провести: итога нет или сменился ключ кеша.
    pub stream_needed: bool,
    /// Проверка стрима идёт прямо сейчас.
    pub stream_running: bool,
}

/// Аргументы `refresh`: то, что знает только фронт (localStorage MAIN_WIN).
#[derive(Debug, Clone, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RefreshInput {
    /// Папка моделей whisper из «Путей» (`folderPath.whisper[0]`).
    pub whisper_dir: Option<String>,
    /// Папка моделей Qwen3-TTS из «Путей» (`folderPath.tts[0]`).
    pub tts_dir: Option<String>,
    /// Локальная рабочая папка — по ней считается свободное место.
    pub work_dir: Option<String>,
}

#[derive(Default)]
struct Store {
    current: Option<Passport>,
    /// Ключ кеша проверки стрима для текущего ffmpeg и железа.
    stream_key: Option<String>,
    /// Путь к ffmpeg, которым гонять проверку стрима.
    ffmpeg_path: Option<String>,
    /// Что последним дошло до сайта (сериализованный паспорт для сайта).
    delivered: Option<String>,
}

fn store() -> &'static Mutex<Store> {
    static STORE: OnceLock<Mutex<Store>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(Store::default()))
}

static STREAM_RUNNING: AtomicBool = AtomicBool::new(false);

/// Текущий паспорт (для окна настроек).
pub fn current() -> Option<Passport> {
    store().lock().ok()?.current.clone()
}

/// Метки по найденному: порядок — как в `LABELS`.
fn compute_labels(apps: &Apps, stream: Option<&StreamCheck>) -> Vec<String> {
    let ok = |a: &Option<AppInfo>| a.as_ref().map(|x| x.ok).unwrap_or(false);
    let ffmpeg = ok(&apps.ffmpeg);
    let mut out = Vec::new();
    for label in LABELS {
        let has = match label {
            "ffmpeg" => ffmpeg,
            "ae" => ok(&apps.ae),
            "moho" => ok(&apps.moho),
            "whisper" => ok(&apps.whisper),
            "tts" => ok(&apps.tts),
            // Стрим без рабочего ffmpeg не пойдёт, даже если когда-то проверка прошла.
            "stream" => ffmpeg && stream.map(|s| s.ok).unwrap_or(false),
            _ => false,
        };
        if has {
            out.push(label.to_string());
        }
    }
    out
}

fn emit_changed(app: &tauri::AppHandle, passport: &Passport) {
    if let Err(e) = app.emit(EVENT_CHANGED, passport) {
        eprintln!("[passport] событие: {e}");
    }
}

/// Быстрая часть паспорта: программы, модели, железо. Итог стрима — из кеша.
pub fn refresh(app: &tauri::AppHandle, input: RefreshInput) -> Passport {
    let mut paths = crate::commands::settings_commands::program_paths_load(app);

    let mut ae = apps::detect_ae(&paths);
    let mut moho = apps::detect_moho(&paths);
    // Нашли, а путь пуст — вписываем (решение владельца): плагины берут путь из настроек,
    // и метка без пути значила бы задачу, которая здесь упадёт.
    let filled = apps::autofill(&mut paths, &mut ae, &mut moho);
    if filled {
        match crate::commands::settings_commands::program_paths_store(app, &paths) {
            Ok(()) => {
                let _ = app.emit(EVENT_PROGRAM_PATHS, ());
            }
            Err(e) => eprintln!("[passport] запись путей к программам: {e}"),
        }
    }
    let (ffmpeg, ffmpeg_path) = apps::detect_ffmpeg(&paths);
    let whisper = apps::detect_whisper(input.whisper_dir.as_deref());
    let tts = apps::detect_tts(app, input.tts_dir.as_deref());
    let hardware = hardware::collect(input.work_dir.as_deref());

    let app_version = env!("CARGO_PKG_VERSION").to_string();
    let stream_key = ffmpeg.as_ref().filter(|f| f.ok).map(|f| {
        stream_check::cache_key(
            ffmpeg_path.as_deref().unwrap_or(""),
            f.version.as_deref().unwrap_or(""),
            hardware.gpu.as_deref().unwrap_or(""),
            &app_version,
        )
    });
    let cache = stream_check::load_cache(app);
    // Ключ сменился — прежний итог остаётся до новой проверки (метка не мигает, пока
    // машина занята), но проверка помечается нужной.
    let stream = cache.as_ref().map(|c| c.stream.clone());
    let stream_needed = match (&stream_key, &cache) {
        (Some(key), Some(c)) => &c.key != key,
        (Some(_), None) => true,
        // Без рабочего ffmpeg проверять нечем.
        (None, _) => false,
    };

    let apps = Apps { ae, moho, ffmpeg, whisper, tts };
    let labels = compute_labels(&apps, stream.as_ref());
    let passport = Passport {
        schema: SCHEMA,
        labels,
        apps,
        hardware,
        stream,
        app: app_version,
        scanned_at: chrono::Utc::now().to_rfc3339(),
        stream_needed,
        stream_running: STREAM_RUNNING.load(Ordering::SeqCst),
    };

    if let Ok(mut st) = store().lock() {
        st.current = Some(passport.clone());
        st.stream_key = stream_key;
        st.ffmpeg_path = ffmpeg_path;
    }
    emit_changed(app, &passport);
    passport
}

/// Проверка стрима. Без `force` — только если она нужна (`stream_needed`).
pub fn stream_check(app: &tauri::AppHandle, force: bool) -> Result<Passport, String> {
    let (mut passport, key, ffmpeg_path) = {
        let st = store().lock().map_err(|_| "паспорт недоступен".to_string())?;
        let current = st
            .current
            .clone()
            .ok_or_else(|| "паспорт ещё не собран".to_string())?;
        (current, st.stream_key.clone(), st.ffmpeg_path.clone())
    };
    if !force && !passport.stream_needed {
        return Ok(passport);
    }
    let (Some(key), Some(ffmpeg_path)) = (key, ffmpeg_path) else {
        return Err("ffmpeg не найден — проверять стрим нечем".into());
    };
    if STREAM_RUNNING.swap(true, Ordering::SeqCst) {
        return Err("проверка стрима уже идёт".into());
    }

    set_running(app, true);
    let encoders = stream_check::h264_encoders(app, &ffmpeg_path);
    let result = stream_check::run(
        Path::new(&ffmpeg_path),
        &encoders,
        passport.hardware.cores,
        passport.hardware.ram_gb,
    );
    stream_check::save_cache(app, &key, &result);
    STREAM_RUNNING.store(false, Ordering::SeqCst);

    if let Ok(mut st) = store().lock() {
        if let Some(current) = st.current.as_mut() {
            current.stream = Some(result);
            current.stream_needed = false;
            current.stream_running = false;
            current.labels = compute_labels(&current.apps, current.stream.as_ref());
            passport = current.clone();
        }
    }
    emit_changed(app, &passport);
    Ok(passport)
}

fn set_running(app: &tauri::AppHandle, running: bool) {
    let snapshot = store().lock().ok().and_then(|mut st| {
        let current = st.current.as_mut()?;
        current.stream_running = running;
        Some(current.clone())
    });
    if let Some(p) = snapshot {
        emit_changed(app, &p);
    }
}

// ─── Сайт ───────────────────────────────────────────────────────────────────

/// Запись программы для сайта: без путей и источника; пустые поля не шлём.
fn site_app(info: &AppInfo) -> Value {
    let mut m = Map::new();
    m.insert("ok".into(), json!(info.ok));
    if let Some(v) = &info.version {
        m.insert("version".into(), json!(v));
    }
    if let Some(r) = &info.reason {
        m.insert("reason".into(), json!(r));
    }
    if let Some(n) = info.models {
        m.insert("models".into(), json!(n));
    }
    Value::Object(m)
}

fn put_some<T: Serialize>(m: &mut Map<String, Value>, key: &str, value: &Option<T>) {
    if let Some(v) = value {
        m.insert(key.into(), json!(v));
    }
}

/// Паспорт в том виде, в каком его принимает сайт (design Р8 обоих изменений).
pub fn site_payload(p: &Passport) -> Value {
    let mut apps = Map::new();
    for (name, info) in [
        ("ae", &p.apps.ae),
        ("moho", &p.apps.moho),
        ("ffmpeg", &p.apps.ffmpeg),
        ("whisper", &p.apps.whisper),
        ("tts", &p.apps.tts),
    ] {
        if let Some(info) = info {
            apps.insert(name.into(), site_app(info));
        }
    }

    let h = &p.hardware;
    let mut hardware = Map::new();
    hardware.insert("os".into(), json!(h.os));
    put_some(&mut hardware, "osVersion", &h.os_version);
    put_some(&mut hardware, "cpu", &h.cpu);
    put_some(&mut hardware, "cores", &h.cores);
    put_some(&mut hardware, "ramGb", &h.ram_gb);
    put_some(&mut hardware, "gpu", &h.gpu);
    put_some(&mut hardware, "diskFreeGb", &h.disk_free_gb);

    let mut out = Map::new();
    out.insert("schema".into(), json!(p.schema));
    out.insert("labels".into(), json!(p.labels));
    out.insert("apps".into(), Value::Object(apps));
    out.insert("hardware".into(), Value::Object(hardware));
    if let Some(s) = &p.stream {
        let mut stream = Map::new();
        stream.insert("ok".into(), json!(s.ok));
        put_some(&mut stream, "speed", &s.speed);
        put_some(&mut stream, "encoder", &s.encoder);
        put_some(&mut stream, "checkedAt", &s.checked_at);
        put_some(&mut stream, "reason", &s.reason);
        out.insert("stream".into(), Value::Object(stream));
    }
    out.insert("app".into(), json!(p.app));
    Value::Object(out)
}

/// Паспорт для сайта, если он ещё не доходил в этом виде. Зовёт демон на такте `ping`.
pub fn pending_site_payload() -> Option<(Value, String)> {
    let st = store().lock().ok()?;
    let current = st.current.as_ref()?;
    let payload = site_payload(current);
    let text = serde_json::to_string(&payload).ok()?;
    if st.delivered.as_deref() == Some(text.as_str()) {
        return None;
    }
    Some((payload, text))
}

/// Этот вид паспорта сайт принял (или отказал так, что повтор не поможет).
pub fn mark_delivered(text: String) {
    if let Ok(mut st) = store().lock() {
        st.delivered = Some(text);
    }
}

/// Переподключение хранилища: сайт мог смениться — паспорт отправить заново.
pub fn mark_undelivered() {
    if let Ok(mut st) = store().lock() {
        st.delivered = None;
    }
}

// ─── Запуск команд ──────────────────────────────────────────────────────────

pub(crate) struct CmdOut {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Запуск с потолком по времени; вывод читается в потоках, чтобы большой вывод
/// (`system_profiler -json`) не упёрся в буфер трубы. `Err` — не запустилось или не
/// уложилось (процесс убит).
pub(crate) fn run_cmd(program: &Path, args: &[&str], timeout: Duration) -> Result<CmdOut, String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .hide_console()
        .spawn()
        .map_err(|e| format!("{}: {e}", program.display()))?;

    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_thread = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(p) = out_pipe.as_mut() {
            let _ = p.read_to_string(&mut s);
        }
        s
    });
    let err_thread = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(p) = err_pipe.as_mut() {
            let _ = p.read_to_string(&mut s);
        }
        s
    });

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if started.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "{}: не уложился в {} с",
                        program.display(),
                        timeout.as_secs()
                    ));
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(e) => return Err(format!("{}: {e}", program.display())),
        }
    };
    Ok(CmdOut {
        code: status.code().unwrap_or(-1),
        stdout: out_thread.join().unwrap_or_default(),
        stderr: err_thread.join().unwrap_or_default(),
    })
}

/// Старшее число версии: `26.3.0` → 26, `26.3x87` → 26, `14` → 14.
pub(crate) fn major_version(version: &str) -> Option<u32> {
    let digits: String = version
        .trim()
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

/// Сравнение версий по числам через точку (`26.10` > `26.9`); нечисловой хвост
/// части отбрасывается (`3x87` → 3).
pub(crate) fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    let parts = |v: &str| -> Vec<u64> {
        v.split('.')
            .map(|p| {
                p.chars()
                    .take_while(|c| c.is_ascii_digit())
                    .collect::<String>()
                    .parse()
                    .unwrap_or(0)
            })
            .collect()
    };
    parts(a).cmp(&parts(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(ok: bool) -> Option<AppInfo> {
        Some(AppInfo { ok, ..Default::default() })
    }

    #[test]
    fn метки_по_найденному() {
        let apps = Apps { ae: found(true), moho: found(false), ffmpeg: found(true), whisper: None, tts: None };
        let stream = StreamCheck { ok: true, ..Default::default() };
        assert_eq!(compute_labels(&apps, Some(&stream)), vec!["ffmpeg", "ae", "stream"]);
        let apps = Apps { tts: found(true), ..Default::default() };
        assert_eq!(compute_labels(&apps, None), vec!["tts"]);
    }

    #[test]
    fn стрим_без_ffmpeg_не_метится() {
        let apps = Apps { ffmpeg: found(false), ..Default::default() };
        let stream = StreamCheck { ok: true, ..Default::default() };
        assert!(compute_labels(&apps, Some(&stream)).is_empty());
    }

    #[test]
    fn старшее_число_версии() {
        assert_eq!(major_version("26.3.0"), Some(26));
        assert_eq!(major_version("26.3x87"), Some(26));
        assert_eq!(major_version("14"), Some(14));
        assert_eq!(major_version("beta"), None);
    }

    #[test]
    fn сравнение_версий() {
        use std::cmp::Ordering::*;
        assert_eq!(compare_versions("26.10", "26.9"), Greater);
        assert_eq!(compare_versions("13.5", "14"), Less);
        assert_eq!(compare_versions("26.3x87", "26.3"), Equal);
    }

    /// Настоящий паспорт этой машины в виде для сайта — сверка договора со схемой сайта
    /// (`innovation-hub/lib/pipeline/machine-passport.ts`).
    ///   PASSPORT_FFMPEG="$HOME/Library/Application Support/com.fsmanager.tauri.alexiv/bin/ffmpeg" \
    ///     cargo test --manifest-path src-tauri/Cargo.toml живой_паспорт_для_сайта -- --nocapture --ignored
    #[test]
    #[ignore]
    fn живой_паспорт_для_сайта() {
        let ffmpeg = std::env::var("PASSPORT_FFMPEG").unwrap_or_else(|_| "ffmpeg".into());
        let paths = json!([{ "name": "ffmpeg", "path": [ffmpeg] }, { "name": "ffprobe", "path": [ffmpeg.replace("ffmpeg", "ffprobe")] }]);
        let (ffmpeg_info, ffmpeg_path) = apps::detect_ffmpeg(&paths);
        let hardware = hardware::collect(None);
        let stream = ffmpeg_path.as_ref().map(|p| {
            let hw = if cfg!(target_os = "macos") { vec!["h264_videotoolbox".to_string()] } else { vec![] };
            stream_check::run(Path::new(p), &hw, hardware.cores, hardware.ram_gb)
        });
        let apps = Apps {
            ae: apps::detect_ae(&json!([])),
            moho: apps::detect_moho(&json!([])),
            ffmpeg: ffmpeg_info,
            whisper: apps::detect_whisper(None),
            tts: None,
        };
        let p = Passport {
            schema: SCHEMA,
            labels: compute_labels(&apps, stream.as_ref()),
            apps,
            hardware,
            stream,
            app: env!("CARGO_PKG_VERSION").into(),
            scanned_at: chrono::Utc::now().to_rfc3339(),
            stream_needed: false,
            stream_running: false,
        };
        println!("PASSPORT_JSON={}", site_payload(&p));
    }

    #[test]
    fn сайту_без_путей_и_пустых_полей() {
        let p = Passport {
            schema: SCHEMA,
            labels: vec!["ae".into()],
            apps: Apps {
                ae: Some(AppInfo {
                    ok: true,
                    version: Some("26.3.0".into()),
                    path: Some("/Applications/AE.app".into()),
                    source: Some("settings".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            hardware: Hardware { os: "mac".into(), cores: Some(10), ..Default::default() },
            stream: None,
            app: "0.4.0".into(),
            scanned_at: "x".into(),
            stream_needed: true,
            stream_running: false,
        };
        let v = site_payload(&p);
        let text = v.to_string();
        assert!(!text.contains("path"), "{text}");
        assert!(!text.contains("source"), "{text}");
        assert!(!text.contains("streamNeeded"), "{text}");
        assert!(!text.contains("null"), "{text}");
        assert_eq!(v["apps"]["ae"]["version"], "26.3.0");
        assert_eq!(v["hardware"]["cores"], 10);
        assert!(v.get("stream").is_none());
        assert!(v["apps"].get("moho").is_none());
    }
}
