// Проба аппаратного ускорения ffmpeg: что РЕАЛЬНО умеет ЭТА машина.
//
// ── Почему проба, а не таблица ────────────────────────────────────────────────
//
// `ffmpeg -encoders` перечисляет то, что умеет СБОРКА, а не машина: BtbN win64-gpl
// всегда показывает `h264_nvenc`, даже когда в компьютере нет ни карты, ни драйвера.
// Поверить списку — значит собрать команду, которая упадёт в середине ночного прогона.
// Поэтому каждый кандидат проверяется настоящим прогоном ffmpeg, и в ответ уходит
// только то, что действительно закодировало кадр.
//
// ── Три грабли, выстраданные замерами (подробности — ideasAndTest/HWACCEL_PLAN.md) ──
//
// 1. **Разрешение smoke-теста.** `h264_videotoolbox` отказывается открываться на
//    256×256, 320×240 и 480×270 (`Cannot create compression session: -12903`) и
//    работает с 640×360. Дешёвая проба «закодируй крохотный кадр» дала бы ложное
//    «железа нет» на машине, где железо есть. Тестируем 1280×720.
// 2. **Режим качества у энкодеров разный.** У nvenc/qsv/amf есть индекс качества
//    (`-cq`/`-global_quality`/`-qp`), а `h264_videotoolbox` на Intel-маке отвечает
//    `qscale not available for encoder. Use -b:v bitrate instead`. Угадывать нельзя —
//    поэтому проба ВЫЯСНЯЕТ режим вторым прогоном и кладёт его в `quality_mode`.
// 3. **Устройство проверяется без файла.** `-init_hw_device cuda=hw` создаёт контекст
//    и выходит: 0 — устройство есть, 244 + `Device creation failed` — нет. Не нужен
//    ни тестовый клип, ни временная папка.
//
// Результат кешируется по паре «путь к ffmpeg + версия»: подменили сборку — перепроба.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use super::ffmpeg_commands::resolve_program_path;
use super::process_utils::HiddenConsole;
use super::settings_commands::AppSettingsState;

/// Разрешение smoke-теста. Ниже 640×360 VideoToolbox отказывает — см. шапку.
const PROBE_SIZE: &str = "1280x720";
/// Потолок на один прогон ffmpeg. Битый драйвер умеет вешать вызов намертво.
const PROBE_TIMEOUT: Duration = Duration::from_secs(20);

/// Как энкодер принимает качество. Определяется пробой, а не таблицей.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum HwQualityMode {
    /// Индекс качества, шкала совместима с crf (`-cq` у nvenc, `-global_quality` у qsv).
    Cq,
    /// Квантователь (`-qp_i/-qp_p/-qp_b` у amf).
    Qp,
    /// Качества нет вовсе, только битрейт (`h264_videotoolbox` на Intel-маке).
    Bitrate,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct HwEncoder {
    /// Значение для `-c:v`: `h264_nvenc`, `h264_videotoolbox`, …
    pub id: String,
    /// Наш codec-id из `ffmpegCaps.ts` (`h264` | `h265`) — по нему ищет фронт.
    pub codec: String,
    /// Бэкенд: `cuda` | `qsv` | `amf` | `videotoolbox` | `vaapi`.
    pub backend: String,
    pub quality_mode: HwQualityMode,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct HwCaps {
    /// Бэкенд, у которого создалось устройство декода. `None` — железного декода нет.
    ///
    /// Отдельно от энкодеров намеренно: устройство может быть, а энкодер не открыться
    /// (лимит сессий, урезанный чип), и наоборот.
    pub decode_backend: Option<String>,
    /// Энкодеры, ПРОШЕДШИЕ smoke-тест. Не «перечисленные в -encoders».
    pub encoders: Vec<HwEncoder>,
    pub ffmpeg_version: String,
    /// Кандидаты, которые проба отвергла, с причиной — для UI и разбора полётов.
    pub rejected: Vec<String>,
    pub probed_at: String,
    /// Ответ отдан из кеша, ffmpeg не запускался.
    pub cached: bool,
}

/// Кандидаты энкодеров: (id, наш codec-id, бэкенд). Порядок = приоритет внутри кодека.
const ENCODER_CANDIDATES: &[(&str, &str, &str)] = &[
    ("h264_nvenc", "h264", "cuda"),
    ("hevc_nvenc", "h265", "cuda"),
    ("h264_qsv", "h264", "qsv"),
    ("hevc_qsv", "h265", "qsv"),
    ("h264_amf", "h264", "amf"),
    ("hevc_amf", "h265", "amf"),
    ("h264_videotoolbox", "h264", "videotoolbox"),
    ("hevc_videotoolbox", "h265", "videotoolbox"),
    ("h264_vaapi", "h264", "vaapi"),
    ("hevc_vaapi", "h265", "vaapi"),
];

/// Бэкенды декода по платформе, в порядке предпочтения.
fn decode_candidates() -> &'static [&'static str] {
    #[cfg(target_os = "macos")]
    {
        &["videotoolbox"]
    }
    #[cfg(target_os = "windows")]
    {
        &["cuda", "qsv", "d3d11va"]
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        &["cuda", "vaapi", "qsv"]
    }
}

/// Аргументы, которыми проверяется режим качества. Первый подошедший и есть режим.
fn quality_probes(encoder: &str) -> Vec<(HwQualityMode, Vec<String>)> {
    let mut out: Vec<(HwQualityMode, Vec<String>)> = Vec::new();
    if encoder.ends_with("_nvenc") {
        out.push((
            HwQualityMode::Cq,
            vec![
                "-rc".into(),
                "vbr".into(),
                "-cq".into(),
                "23".into(),
                "-b:v".into(),
                "0".into(),
            ],
        ));
    } else if encoder.ends_with("_qsv") {
        out.push((
            HwQualityMode::Cq,
            vec!["-global_quality".into(), "23".into()],
        ));
    } else if encoder.ends_with("_amf") {
        out.push((
            HwQualityMode::Qp,
            vec![
                "-rc".into(),
                "cqp".into(),
                "-qp_i".into(),
                "23".into(),
                "-qp_p".into(),
                "23".into(),
            ],
        ));
    } else if encoder.ends_with("_vaapi") {
        out.push((HwQualityMode::Qp, vec!["-qp".into(), "23".into()]));
    } else {
        // VideoToolbox: на Apple Silicon `-q:v` есть, на Intel — нет. Спрашиваем машину.
        out.push((HwQualityMode::Cq, vec!["-q:v".into(), "55".into()]));
    }
    out
}

// ==================== Запуск ffmpeg ====================

/// Прогон ffmpeg с потолком по времени. `None` = не уложился и был убит.
///
/// Потолок здесь не перестраховка: инициализация битого GPU-драйвера умеет висеть без
/// таймаута, и без убийства процесса зависла бы вся проба, а с ней старт прогона.
fn run_limited(ffmpeg: &Path, args: &[&str]) -> Option<(i32, String)> {
    let mut child = Command::new(ffmpeg)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .hide_console()
        .spawn()
        .ok()?;

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if started.elapsed() > PROBE_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(_) => return None,
        }
    };

    // Читаем ПОСЛЕ выхода: с `-loglevel error` вывод — сотни байт, буфер трубы (64 КБ)
    // не переполнится, а чтение в потоке ради этого — лишняя механика.
    let mut err = String::new();
    if let Some(mut pipe) = child.stderr.take() {
        let _ = pipe.read_to_string(&mut err);
    }
    Some((status.code().unwrap_or(-1), err))
}

/// Полный вывод команды (для списков `-encoders` / версии). Без потолка: эти вызовы
/// ничего не инициализируют и висеть им не на чем.
fn run_plain(ffmpeg: &Path, args: &[&str]) -> String {
    match Command::new(ffmpeg).args(args).hide_console().output() {
        Ok(out) => {
            let mut s = String::from_utf8_lossy(&out.stdout).to_string();
            s.push('\n');
            s.push_str(&String::from_utf8_lossy(&out.stderr));
            s
        }
        Err(_) => String::new(),
    }
}

/// Первая строка `-version` — она же ключ кеша.
fn ffmpeg_version(ffmpeg: &Path) -> String {
    run_plain(ffmpeg, &["-hide_banner", "-version"])
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_string()
}

/// Имена из `ffmpeg -encoders` (второй токен строки) — тем же способом, что и ffmpeg-gate.
fn encoder_names(ffmpeg: &Path) -> Vec<String> {
    run_plain(ffmpeg, &["-hide_banner", "-encoders"])
        .lines()
        .filter_map(|l| l.split_whitespace().nth(1).map(|s| s.to_string()))
        .collect()
}

// ==================== Проба ====================

/// Создаётся ли устройство бэкенда. Входной файл не нужен: `-init_hw_device` отрабатывает
/// до всякого декодирования.
fn device_available(ffmpeg: &Path, backend: &str) -> bool {
    let dev = format!("{}=hw", backend);
    matches!(
        run_limited(
            ffmpeg,
            &[
                "-hide_banner",
                "-loglevel",
                "error",
                "-init_hw_device",
                &dev,
                "-f",
                "lavfi",
                "-i",
                "nullsrc=s=64x64:d=0.1",
                "-f",
                "null",
                "-"
            ],
        ),
        Some((0, _))
    )
}

/// Реально ли энкодер кодирует и как принимает качество.
///
/// Сначала пустой прогон без параметров качества — открылся ли энкодер вообще. Затем
/// режимы по очереди; ни один не подошёл — значит остаётся битрейт.
fn probe_encoder(ffmpeg: &Path, id: &str) -> Result<HwQualityMode, String> {
    let src = format!("color=black:s={}:d=0.2:r=25", PROBE_SIZE);
    let base: Vec<&str> = vec![
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        &src,
        "-c:v",
        id,
    ];

    let mut plain = base.clone();
    plain.extend_from_slice(&["-b:v", "4M", "-f", "null", "-"]);
    match run_limited(ffmpeg, &plain) {
        None => return Err(format!("{}: таймаут {} с", id, PROBE_TIMEOUT.as_secs())),
        Some((0, _)) => {}
        Some((code, err)) => {
            let reason = err
                .lines()
                .find(|l| l.contains("Error") || l.contains("Cannot") || l.contains("Unknown"))
                .unwrap_or("")
                .trim()
                .to_string();
            return Err(format!("{}: exit {} {}", id, code, reason));
        }
    }

    for (mode, extra) in quality_probes(id) {
        let mut args: Vec<&str> = base.clone();
        for a in &extra {
            args.push(a.as_str());
        }
        args.extend_from_slice(&["-f", "null", "-"]);
        if let Some((0, _)) = run_limited(ffmpeg, &args) {
            return Ok(mode);
        }
    }
    Ok(HwQualityMode::Bitrate)
}

fn probe_now(ffmpeg: &Path) -> HwCaps {
    let version = ffmpeg_version(ffmpeg);
    let listed = encoder_names(ffmpeg);
    let mut encoders = Vec::new();
    let mut rejected = Vec::new();

    for (id, codec, backend) in ENCODER_CANDIDATES {
        if !listed.iter().any(|e| e == id) {
            continue; // сборка такого не умеет — это не отказ машины, молчим
        }
        match probe_encoder(ffmpeg, id) {
            Ok(quality_mode) => encoders.push(HwEncoder {
                id: (*id).to_string(),
                codec: (*codec).to_string(),
                backend: (*backend).to_string(),
                quality_mode,
            }),
            Err(reason) => rejected.push(reason),
        }
    }

    let decode_backend = decode_candidates()
        .iter()
        .find(|b| device_available(ffmpeg, b))
        .map(|b| (*b).to_string());

    HwCaps {
        decode_backend,
        encoders,
        ffmpeg_version: version,
        rejected,
        probed_at: chrono::Utc::now().to_rfc3339(),
        cached: false,
    }
}

// ==================== Кеш ====================

#[derive(Serialize, Deserialize)]
struct CachedCaps {
    key: String,
    caps: HwCaps,
}

fn cache_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?;
    Ok(dir.join("hw_caps.json"))
}

/// Ключ кеша — путь И версия: пользователь мог указать свой ffmpeg в настройках или
/// обновить скачанный, и старая проба к новой сборке отношения не имеет.
fn cache_key(ffmpeg: &Path, version: &str) -> String {
    format!("{}|{}", ffmpeg.to_string_lossy(), version)
}

pub(crate) fn probe_blocking(
    app: &tauri::AppHandle,
    ffmpeg_path: &str,
    force: bool,
) -> Result<HwCaps, String> {
    let ffmpeg = Path::new(ffmpeg_path);
    let version = ffmpeg_version(ffmpeg);
    if version.is_empty() {
        return Err(format!("ffmpeg не запускается: {}", ffmpeg_path));
    }
    let key = cache_key(ffmpeg, &version);
    let path = cache_path(app).ok();

    if !force {
        if let Some(p) = path.as_ref() {
            if let Ok(raw) = std::fs::read_to_string(p) {
                if let Ok(hit) = serde_json::from_str::<CachedCaps>(&raw) {
                    if hit.key == key {
                        let mut caps = hit.caps;
                        caps.cached = true;
                        return Ok(caps);
                    }
                }
            }
        }
    }

    let caps = probe_now(ffmpeg);

    if let Some(p) = path {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_string_pretty(&CachedCaps {
            key,
            caps: caps.clone(),
        }) {
            let _ = std::fs::write(&p, json);
        }
    }
    Ok(caps)
}

/// Что эта машина умеет ускорять аппаратно. Первый вызов гоняет ffmpeg (~1–3 с),
/// дальше отдаётся кеш; `force` — перепробовать принудительно.
#[tauri::command]
#[specta::specta]
pub async fn ffmpeg_hw_probe(
    force: Option<bool>,
    app: tauri::AppHandle,
    state: tauri::State<'_, Mutex<AppSettingsState>>,
) -> Result<HwCaps, String> {
    let ffmpeg = resolve_program_path("ffmpeg", &state);
    let force = force.unwrap_or(false);
    tokio::task::spawn_blocking(move || probe_blocking(&app, &ffmpeg, force))
        .await
        .map_err(|e| format!("hw probe: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Живая проба на настоящем бинарнике. Молча пропускается, если путь не задан:
    /// на CI и чужой машине ffmpeg лежит где угодно, а падать из-за этого тест не должен.
    ///
    ///   HWPROBE_FFMPEG="$HOME/Library/Application Support/com.fsmanager.tauri.alexiv/bin/ffmpeg" \
    ///     cargo test --manifest-path src-tauri/Cargo.toml живая_проба -- --nocapture --ignored
    #[test]
    #[ignore]
    fn живая_проба() {
        let Ok(path) = std::env::var("HWPROBE_FFMPEG") else {
            eprintln!("HWPROBE_FFMPEG не задан — пропуск");
            return;
        };
        let caps = probe_now(Path::new(&path));
        eprintln!("версия:        {}", caps.ffmpeg_version);
        eprintln!("декод:         {:?}", caps.decode_backend);
        for e in &caps.encoders {
            eprintln!(
                "энкодер:       {} ({}, {:?})",
                e.id, e.backend, e.quality_mode
            );
        }
        for r in &caps.rejected {
            eprintln!("отвергнут:     {}", r);
        }
        assert!(!caps.ffmpeg_version.is_empty(), "версия не прочиталась");
    }

    #[test]
    fn ключ_кеша_меняется_с_версией_и_путём() {
        let a = cache_key(Path::new("/bin/ffmpeg"), "ffmpeg version 7.1");
        let b = cache_key(Path::new("/bin/ffmpeg"), "ffmpeg version 9.0");
        let c = cache_key(Path::new("/opt/ffmpeg"), "ffmpeg version 7.1");
        assert_ne!(a, b, "смена сборки обязана инвалидировать пробу");
        assert_ne!(a, c, "другой бинарник — другая проба");
    }

    #[test]
    fn режим_качества_подбирается_по_семейству_энкодера() {
        // nvenc и qsv меряют качество индексом, amf — квантователем.
        assert_eq!(quality_probes("h264_nvenc")[0].0, HwQualityMode::Cq);
        assert_eq!(quality_probes("hevc_qsv")[0].0, HwQualityMode::Cq);
        assert_eq!(quality_probes("h264_amf")[0].0, HwQualityMode::Qp);
        // VideoToolbox сначала пробуем как Cq: на Apple Silicon `-q:v` работает, на
        // Intel-маке отваливается и остаётся Bitrate — решает не эта таблица, а прогон.
        assert_eq!(quality_probes("h264_videotoolbox")[0].0, HwQualityMode::Cq);
    }

    #[test]
    fn все_кандидаты_известных_кодеков_и_бэкендов() {
        // Бэкенд и суффикс энкодера — РАЗНЫЕ имена, и это не описка: у NVIDIA бэкенд
        // называется `cuda`, а энкодер `h264_nvenc`. Фронт ищет по `codec` и разводит
        // аргументы по `backend`, поэтому проверяем оба словаря, а не их совпадение.
        const BACKENDS: &[&str] = &["cuda", "qsv", "amf", "videotoolbox", "vaapi"];
        for (id, codec, backend) in ENCODER_CANDIDATES {
            assert!(
                *codec == "h264" || *codec == "h265",
                "{} объявляет кодек {}, которого нет в ffmpegCaps.ts",
                id,
                codec
            );
            assert!(
                BACKENDS.contains(backend),
                "{}: бэкенд {} не разбирается в buildHwEncodeArgs",
                id,
                backend
            );
            let prefix = if *codec == "h264" { "h264_" } else { "hevc_" };
            assert!(
                id.starts_with(prefix),
                "{} должен начинаться с {} — по префиксу его ищут глазами в логах",
                id,
                prefix
            );
        }
    }
}
