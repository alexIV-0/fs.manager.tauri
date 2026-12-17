//! Проверка стрима (design Р7): тянет ли машина 1080p30 на 6 Мбит/с.
//!
//! ffmpeg кодирует 10 секунд тестовой картинки в H.264 лучшим аппаратным кодировщиком
//! (иначе программным) и выбрасывает результат. Скорость = 10 / время. Генерация
//! картинки тоже тратит процессор — оценка выходит с запасом.
//!
//! Сейчас проверяется только кодирование. Когда после прототипа пути кадра в проверку
//! добавится отрисовка сцены, `STREAM_CHECK_VERSION` растёт — и все машины
//! перепроверяются сами (номер входит в ключ кеша).

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use super::{run_cmd, StreamCheck};

pub const STREAM_CHECK_VERSION: u32 = 1;

const SECONDS: f64 = 10.0;
const TIMEOUT: Duration = Duration::from_secs(60);
const MIN_SPEED: f64 = 2.0;
const MIN_CORES: u32 = 4;
const MIN_RAM_GB: f64 = 8.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Cache {
    pub key: String,
    pub stream: StreamCheck,
}

pub fn cache_key(ffmpeg_path: &str, ffmpeg_version: &str, gpu: &str, app_version: &str) -> String {
    format!("{ffmpeg_path}|{ffmpeg_version}|{gpu}|{app_version}|{STREAM_CHECK_VERSION}")
}

fn cache_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("machine_passport.json"))
}

pub fn load_cache(app: &tauri::AppHandle) -> Option<Cache> {
    let raw = std::fs::read_to_string(cache_path(app)?).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_cache(app: &tauri::AppHandle, key: &str, stream: &StreamCheck) {
    let Some(path) = cache_path(app) else { return };
    let cache = Cache { key: key.to_string(), stream: stream.clone() };
    match serde_json::to_string_pretty(&cache) {
        Ok(json) => {
            if let Err(e) = crate::commands::fs_commands::write_atomic(&path, json.as_bytes()) {
                eprintln!("[passport] кеш проверки стрима: {e}");
            }
        }
        Err(e) => eprintln!("[passport] кеш проверки стрима: {e}"),
    }
}

/// Аппаратные H.264-кодировщики машины — из той же пробы, что у обработки (кеш `hw_caps.json`).
pub fn h264_encoders(app: &tauri::AppHandle, ffmpeg_path: &str) -> Vec<String> {
    match crate::commands::hwaccel_commands::probe_blocking(app, ffmpeg_path, false) {
        Ok(caps) => caps
            .encoders
            .into_iter()
            .filter(|e| e.codec == "h264")
            .map(|e| e.id)
            .collect(),
        Err(e) => {
            eprintln!("[passport] проба кодировщиков: {e}");
            Vec::new()
        }
    }
}

fn encode_args(encoder: &str) -> Vec<String> {
    let mut args: Vec<String> = [
        "-hide_banner", "-nostats", "-loglevel", "error",
        "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30",
        "-t", "10",
        "-c:v", encoder,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    if encoder == "libx264" {
        args.extend(["-preset", "veryfast"].iter().map(|s| s.to_string()));
    }
    args.extend(
        ["-b:v", "6M", "-maxrate", "6M", "-bufsize", "12M", "-g", "60", "-pix_fmt", "yuv420p", "-an", "-f", "null", "-"]
            .iter()
            .map(|s| s.to_string()),
    );
    args
}

/// Итог по замеру и железу. Ядра и память не узнали — условие по ним не применяется.
fn verdict(encoder: &str, speed: f64, cores: Option<u32>, ram_gb: Option<f64>) -> StreamCheck {
    let mut reasons = Vec::new();
    if speed < MIN_SPEED {
        reasons.push(format!("кодирование {speed:.1}× реального времени, нужно не меньше {MIN_SPEED:.0}×"));
    }
    if let Some(c) = cores.filter(|c| *c < MIN_CORES) {
        reasons.push(format!("ядер {c}, нужно не меньше {MIN_CORES}"));
    }
    if let Some(r) = ram_gb.filter(|r| *r < MIN_RAM_GB) {
        reasons.push(format!("памяти {r} ГБ, нужно не меньше {MIN_RAM_GB:.0}"));
    }
    StreamCheck {
        ok: reasons.is_empty(),
        speed: Some((speed * 10.0).round() / 10.0),
        encoder: Some(encoder.to_string()),
        checked_at: Some(chrono::Utc::now().to_rfc3339()),
        reason: (!reasons.is_empty()).then(|| reasons.join("; ")),
    }
}

/// Прогнать проверку: аппаратные кодировщики по очереди, затем `libx264`.
pub fn run(ffmpeg: &Path, hw_encoders: &[String], cores: Option<u32>, ram_gb: Option<f64>) -> StreamCheck {
    let mut candidates: Vec<String> = hw_encoders.to_vec();
    candidates.push("libx264".into());
    let mut last_error = String::from("ни один кодировщик не запустился");
    for encoder in &candidates {
        let args = encode_args(encoder);
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        let started = Instant::now();
        match run_cmd(ffmpeg, &refs, TIMEOUT) {
            Ok(out) if out.code == 0 => {
                let secs = started.elapsed().as_secs_f64().max(0.01);
                return verdict(encoder, SECONDS / secs, cores, ram_gb);
            }
            Ok(out) => {
                let tail: String = out.stderr.trim().chars().rev().take(300).collect::<Vec<_>>().into_iter().rev().collect();
                last_error = format!("{encoder}: код {} {tail}", out.code);
            }
            Err(e) => last_error = format!("{encoder}: {e}"),
        }
    }
    StreamCheck {
        ok: false,
        speed: None,
        encoder: None,
        checked_at: Some(chrono::Utc::now().to_rfc3339()),
        reason: Some(last_error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ключ_меняется_от_любой_части() {
        let base = cache_key("/bin/ffmpeg", "7.1", "M2", "0.4.0");
        assert_ne!(base, cache_key("/bin/ffmpeg2", "7.1", "M2", "0.4.0"));
        assert_ne!(base, cache_key("/bin/ffmpeg", "7.2", "M2", "0.4.0"));
        assert_ne!(base, cache_key("/bin/ffmpeg", "7.1", "M3", "0.4.0"));
        assert_ne!(base, cache_key("/bin/ffmpeg", "7.1", "M2", "0.4.1"));
        assert!(base.ends_with(&format!("|{STREAM_CHECK_VERSION}")));
    }

    #[test]
    fn вердикт() {
        assert!(verdict("h264_videotoolbox", 3.4, Some(10), Some(64.0)).ok);
        let slow = verdict("libx264", 1.5, Some(10), Some(64.0));
        assert!(!slow.ok && slow.reason.unwrap().contains("1.5"));
        assert!(!verdict("libx264", 3.0, Some(2), Some(64.0)).ok);
        assert!(!verdict("libx264", 3.0, Some(8), Some(4.0)).ok);
        // Ядра и память не узнали — решает скорость.
        assert!(verdict("libx264", 3.0, None, None).ok);
    }

    #[test]
    fn программный_кодировщик_с_пресетом() {
        let args = encode_args("libx264");
        assert!(args.windows(2).any(|w| w[0] == "-preset" && w[1] == "veryfast"));
        assert!(!encode_args("h264_videotoolbox").contains(&"-preset".to_string()));
    }

    /// Живая проверка на ffmpeg программы.
    ///   PASSPORT_FFMPEG="$HOME/Library/Application Support/com.fsmanager.tauri.alexiv/bin/ffmpeg" \
    ///     cargo test --manifest-path src-tauri/Cargo.toml живая_проверка_стрима -- --nocapture --ignored
    #[test]
    #[ignore]
    fn живая_проверка_стрима() {
        let Ok(path) = std::env::var("PASSPORT_FFMPEG") else {
            eprintln!("PASSPORT_FFMPEG не задан — пропуск");
            return;
        };
        let hw = if cfg!(target_os = "macos") { vec!["h264_videotoolbox".to_string()] } else { vec![] };
        eprintln!("{:#?}", run(Path::new(&path), &hw, None, None));
    }
}
