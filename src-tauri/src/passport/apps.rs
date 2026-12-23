//! Поиск After Effects, Moho, ffmpeg и моделей whisper (design Р3–Р5).
//!
//! Порядок для AE и Moho: путь из `programPaths.json`, если задан, — иначе стандартные
//! места установки, из нескольких — старшая версия. Версию читаем, если это просто
//! (Info.plist на macOS, свойства файла на Windows, имя папки как запасной путь);
//! не прочиталась — программа всё равно найдена, порог к ней не применяется.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Value};

use super::{compare_versions, major_version, run_cmd, AppInfo, MIN_AE_MAJOR, MIN_MOHO_MAJOR};
use crate::commands::ffmpeg_commands::{find_binary, program_path_from};

/// Установка, найденная на диске.
#[derive(Debug, Clone)]
struct Install {
    /// Что вписывать в настройки: `.app`/`AfterFX.exe` у AE, исполняемый файл у Moho.
    path: PathBuf,
    version: Option<String>,
}

// ─── Версии ─────────────────────────────────────────────────────────────────

#[cfg(target_os = "macos")]
fn bundle_version(app_bundle: &Path) -> Option<String> {
    let plist = app_bundle.join("Contents").join("Info.plist");
    if !plist.exists() {
        return None;
    }
    let plist = plist.to_string_lossy().to_string();
    let out = run_cmd(
        Path::new("/usr/bin/plutil"),
        &["-extract", "CFBundleShortVersionString", "raw", &plist],
        Duration::from_secs(5),
    )
    .ok()?;
    let v = out.stdout.trim().to_string();
    (out.code == 0 && !v.is_empty()).then_some(v)
}

#[cfg(target_os = "windows")]
fn file_version(exe: &Path) -> Option<String> {
    let literal = exe.to_string_lossy().replace('\'', "''");
    let script = format!("(Get-Item -LiteralPath '{literal}').VersionInfo.ProductVersion");
    let out = run_cmd(
        Path::new("powershell"),
        &["-NoProfile", "-NonInteractive", "-Command", &script],
        Duration::from_secs(15),
    )
    .ok()?;
    let v = out.stdout.trim().to_string();
    (out.code == 0 && !v.is_empty()).then_some(v)
}

/// Версия из имени папки: `Adobe After Effects 2026` → `26`, `Moho 14` → `14`,
/// `Moho Pro 13.5` → `13.5`. Год (четыре цифры от 2000) — это версия AE минус 2000.
fn version_from_name(name: &str) -> Option<String> {
    let token = name
        .split(|c: char| c.is_whitespace() || c == '_')
        .rev()
        .map(|t| t.trim_end_matches(".app").trim_end_matches(".exe"))
        .find(|t| !t.is_empty() && t.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false))?;
    let major = major_version(token)?;
    if (2000..2100).contains(&major) && !token.contains('.') {
        return Some((major - 2000).to_string());
    }
    Some(token.to_string())
}

/// Версия установки: из самой установки, иначе по имени папки.
fn install_version(path: &Path) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        if let Some(bundle) = enclosing_bundle(path) {
            if let Some(v) = bundle_version(&bundle) {
                return Some(v);
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        if path.is_file() {
            if let Some(v) = file_version(path) {
                return Some(v);
            }
        }
    }
    path.ancestors()
        .filter_map(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .find_map(|n| version_from_name(&n))
}

/// `.app`, внутри которого лежит путь (или сам путь, если это `.app`).
#[cfg(target_os = "macos")]
fn enclosing_bundle(path: &Path) -> Option<PathBuf> {
    path.ancestors()
        .find(|p| p.extension().map(|e| e == "app").unwrap_or(false))
        .map(Path::to_path_buf)
}

/// Порог: метка, только если версия не ниже. Версии нет — порог не применяется.
fn below_threshold(version: Option<&str>, min_major: u32) -> Option<String> {
    let v = version?;
    let major = major_version(v)?;
    (major < min_major).then(|| format!("версия {v} ниже {min_major}"))
}

fn newest(mut found: Vec<Install>) -> Option<Install> {
    found.sort_by(|a, b| {
        compare_versions(
            a.version.as_deref().unwrap_or("0"),
            b.version.as_deref().unwrap_or("0"),
        )
        .then_with(|| a.path.cmp(&b.path))
    });
    found.pop()
}

fn dir_entries(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|rd| rd.filter_map(|e| e.ok().map(|e| e.path())).collect())
        .unwrap_or_default();
    out.sort();
    out
}

fn name_of(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
}

// ─── After Effects ──────────────────────────────────────────────────────────

/// Папка установки AE по пути из настроек: рядом лежит `aerender`.
fn ae_install_dir(path: &Path) -> Option<PathBuf> {
    if path.extension().map(|e| e == "app").unwrap_or(false) || path.is_file() {
        return path.parent().map(Path::to_path_buf);
    }
    Some(path.to_path_buf())
}

fn aerender_in(dir: &Path) -> PathBuf {
    if cfg!(target_os = "windows") {
        dir.join("aerender.exe")
    } else {
        dir.join("aerender")
    }
}

/// `aerender -version` → `26.3x87`. Быстрый (замер 2026-12-17: мгновенно на AE 2026).
fn aerender_version(dir: &Path) -> Result<String, String> {
    let aerender = aerender_in(dir);
    if !aerender.exists() {
        return Err("aerender не найден рядом с After Effects".into());
    }
    let out = run_cmd(&aerender, &["-version"], Duration::from_secs(30))?;
    let text = format!("{}\n{}", out.stdout, out.stderr);
    let version = text
        .lines()
        .find_map(|l| l.trim().strip_prefix("aerender version "))
        .map(|v| v.trim().to_string());
    // Код выхода не смотрим: AE 2026 печатает версию и выходит с кодом 15 (замер
    // 2026-12-17). Признак живого aerender — напечатанная версия.
    version.ok_or_else(|| format!("aerender -version не сообщил версию (код {})", out.code))
}

fn scan_ae() -> Vec<Install> {
    let mut found = Vec::new();
    #[cfg(target_os = "macos")]
    for dir in dir_entries(Path::new("/Applications")) {
        let name = name_of(&dir);
        if !name.starts_with("Adobe After Effects") || !dir.is_dir() {
            continue;
        }
        let bundle = dir.join(format!("{name}.app"));
        let bundle = if bundle.exists() {
            Some(bundle)
        } else {
            dir_entries(&dir).into_iter().find(|p| {
                let n = name_of(p);
                n.starts_with("Adobe After Effects") && n.ends_with(".app") && !n.contains("Render Engine")
            })
        };
        if let Some(bundle) = bundle {
            let version = install_version(&bundle);
            found.push(Install { path: bundle, version });
        }
    }
    #[cfg(target_os = "windows")]
    for dir in dir_entries(Path::new("C:\\Program Files\\Adobe")) {
        if !name_of(&dir).starts_with("Adobe After Effects") {
            continue;
        }
        let exe = dir.join("Support Files").join("AfterFX.exe");
        if exe.exists() {
            let version = install_version(&exe);
            found.push(Install { path: exe, version });
        }
    }
    found
}

/// AE: путь из настроек или найденный; проверка запуска — `aerender -version`.
pub(super) fn detect_ae(paths: &Value) -> Option<AppInfo> {
    let (install, source) = match program_path_from(paths, "afterEffect") {
        Some(p) => {
            let path = PathBuf::from(&p);
            if !path.exists() {
                return Some(AppInfo {
                    ok: false,
                    reason: Some("путь из настроек не найден на диске".into()),
                    path: Some(p),
                    source: Some("settings".into()),
                    ..Default::default()
                });
            }
            let version = install_version(&path);
            (Install { path, version }, "settings")
        }
        None => (newest(scan_ae())?, "found"),
    };

    let dir = ae_install_dir(&install.path);
    let check = dir.as_deref().map(aerender_version).unwrap_or_else(|| Err("нет папки установки".into()));
    let version = install.version.clone().or_else(|| check.as_ref().ok().cloned());
    let reason = match &check {
        Err(e) => Some(e.clone()),
        Ok(_) => below_threshold(version.as_deref(), MIN_AE_MAJOR),
    };
    Some(AppInfo {
        ok: reason.is_none(),
        version,
        reason,
        path: Some(install.path.to_string_lossy().to_string()),
        source: Some(source.into()),
        models: None,
    })
}

// ─── Moho ───────────────────────────────────────────────────────────────────

/// Исполняемый файл внутри `.app` (Moho плагины запускают через `exec`).
#[cfg(target_os = "macos")]
fn bundle_executable(bundle: &Path) -> Option<PathBuf> {
    let macos = bundle.join("Contents").join("MacOS");
    let files = dir_entries(&macos);
    files
        .iter()
        .find(|p| name_of(p).starts_with("Moho") && p.is_file())
        .or_else(|| files.iter().find(|p| p.is_file()))
        .cloned()
}

fn scan_moho() -> Vec<Install> {
    let mut found = Vec::new();
    #[cfg(target_os = "macos")]
    for entry in dir_entries(Path::new("/Applications")) {
        let name = name_of(&entry);
        if !name.starts_with("Moho") {
            continue;
        }
        let bundles: Vec<PathBuf> = if name.ends_with(".app") {
            vec![entry.clone()]
        } else if entry.is_dir() {
            dir_entries(&entry)
                .into_iter()
                .filter(|p| name_of(p).starts_with("Moho") && name_of(p).ends_with(".app"))
                .collect()
        } else {
            vec![]
        };
        for bundle in bundles {
            if let Some(exe) = bundle_executable(&bundle) {
                let version = install_version(&exe);
                found.push(Install { path: exe, version });
            }
        }
    }
    #[cfg(target_os = "windows")]
    for dir in dir_entries(Path::new("C:\\Program Files")) {
        if !name_of(&dir).starts_with("Moho") || !dir.is_dir() {
            continue;
        }
        let exe = dir.join("Moho.exe");
        let exe = if exe.exists() {
            Some(exe)
        } else {
            dir_entries(&dir).into_iter().find(|p| {
                let n = name_of(p);
                n.starts_with("Moho") && n.ends_with(".exe")
            })
        };
        if let Some(exe) = exe {
            let version = install_version(&exe);
            found.push(Install { path: exe, version });
        }
    }
    found
}

/// Moho: путь из настроек или найденный. Запуском не проверяется (design Р3).
pub(super) fn detect_moho(paths: &Value) -> Option<AppInfo> {
    let (install, source) = match program_path_from(paths, "moho") {
        Some(p) => {
            let path = PathBuf::from(&p);
            if !path.exists() {
                return Some(AppInfo {
                    ok: false,
                    reason: Some("путь из настроек не найден на диске".into()),
                    path: Some(p),
                    source: Some("settings".into()),
                    ..Default::default()
                });
            }
            let version = install_version(&path);
            (Install { path, version }, "settings")
        }
        None => (newest(scan_moho())?, "found"),
    };
    let reason = below_threshold(install.version.as_deref(), MIN_MOHO_MAJOR);
    Some(AppInfo {
        ok: reason.is_none(),
        version: install.version,
        reason,
        path: Some(install.path.to_string_lossy().to_string()),
        source: Some(source.into()),
        models: None,
    })
}

// ─── Вписывание найденного пути ─────────────────────────────────────────────

/// Вписать путь найденной программы в её пустую запись `programPaths.json`.
/// Заданный путь не трогается никогда. `true` — что-то вписали.
fn fill_one(paths: &mut Value, name: &str, info: &mut Option<AppInfo>) -> bool {
    let Some(found) = info.as_mut() else { return false };
    if found.source.as_deref() != Some("found") {
        return false;
    }
    let Some(path) = found.path.clone() else { return false };
    if program_path_from(paths, name).is_some() {
        return false;
    }
    let Some(list) = paths.as_array_mut() else { return false };
    match list
        .iter_mut()
        .find(|e| e.get("name").and_then(|v| v.as_str()) == Some(name))
    {
        Some(entry) => entry["path"] = json!([path]),
        None => list.push(json!({ "id": name, "name": name, "path": [path], "color": null, "inactivePath": [] })),
    }
    found.source = Some("autofilled".into());
    true
}

pub(super) fn autofill(paths: &mut Value, ae: &mut Option<AppInfo>, moho: &mut Option<AppInfo>) -> bool {
    let a = fill_one(paths, "afterEffect", ae);
    let m = fill_one(paths, "moho", moho);
    a || m
}

// ─── ffmpeg ─────────────────────────────────────────────────────────────────

fn tool_version(path: &Path) -> Result<String, String> {
    let out = run_cmd(path, &["-hide_banner", "-version"], Duration::from_secs(10))?;
    if out.code != 0 {
        return Err(format!("{} -version: код {}", path.display(), out.code));
    }
    // «ffmpeg version 7.1 Copyright …» → 7.1; хвост сборки («9.0.1-https://…») отрезаем.
    Ok(out
        .stdout
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(2))
        .and_then(|v| v.split('-').next())
        .unwrap_or("")
        .to_string())
}

/// ffmpeg и ffprobe — тем же путём, что при обработке (`resolve_program_path`).
/// Возвращает и путь к ffmpeg — им гоняется проверка стрима.
pub(super) fn detect_ffmpeg(paths: &Value) -> (Option<AppInfo>, Option<String>) {
    let resolve = |name: &str| match program_path_from(paths, name) {
        Some(p) => (p, "settings"),
        None => (find_binary(name), "system"),
    };
    let (ffmpeg, source) = resolve("ffmpeg");
    let (ffprobe, _) = resolve("ffprobe");
    let main = tool_version(Path::new(&ffmpeg));
    let probe = tool_version(Path::new(&ffprobe));
    let reason = match (&main, &probe) {
        (Err(e), _) => Some(format!("ffmpeg не запускается: {e}")),
        (_, Err(e)) => Some(format!("ffprobe не запускается: {e}")),
        _ => None,
    };
    let ok = reason.is_none();
    let info = AppInfo {
        ok,
        version: main.ok().filter(|v| !v.is_empty()),
        reason,
        path: Some(ffmpeg.clone()),
        source: Some(source.into()),
        models: None,
    };
    (Some(info), ok.then_some(ffmpeg))
}

// ─── whisper ────────────────────────────────────────────────────────────────

/// Модели whisper: папка из «Путей» и хотя бы один `ggml-*.bin` в ней.
/// Сама `whisper-cli` лежит в плагине `transcribeVA` — её паспорт не проверяет.
pub(super) fn detect_whisper(dir: Option<&str>) -> Option<AppInfo> {
    let dir = dir.map(str::trim).filter(|d| !d.is_empty());
    let Some(dir) = dir else {
        return Some(AppInfo {
            ok: false,
            reason: Some("папка моделей whisper не задана".into()),
            models: Some(0),
            ..Default::default()
        });
    };
    let path = Path::new(dir);
    if !path.is_dir() {
        return Some(AppInfo {
            ok: false,
            reason: Some("папки моделей whisper нет на диске".into()),
            path: Some(dir.to_string()),
            source: Some("settings".into()),
            models: Some(0),
            ..Default::default()
        });
    }
    let models = dir_entries(path)
        .iter()
        .filter(|p| {
            let n = name_of(p);
            n.starts_with("ggml-") && n.ends_with(".bin") && p.metadata().map(|m| m.len() > 0).unwrap_or(false)
        })
        .count() as u32;
    Some(AppInfo {
        ok: models > 0,
        version: None,
        reason: (models == 0).then(|| "в папке моделей whisper нет ни одной модели".into()),
        path: Some(dir.to_string()),
        source: Some("settings".into()),
        models: Some(models),
    })
}

// ─── tts (Qwen3-TTS через llama.cpp) ─────────────────────────────────────

/// Озвучка: движок `llama-tts` из `app_data/bin/llama-b13171` отвечает `--version` и в
/// папке моделей TTS (из «Путей» или `app_data/tts-models`) есть хотя бы одна полная
/// пара «основная модель + mmproj». `models` — число таких пар.
pub(super) fn detect_tts(app: &tauri::AppHandle, dir: Option<&str>) -> Option<AppInfo> {
    use crate::commands::deps_commands;

    let engine_dir = deps_commands::llama_tts_dir(app).ok();
    let bin = engine_dir.as_deref().map(deps_commands::llama_tts_bin);
    let engine = match bin.as_deref() {
        Some(bin) if bin.is_file() => Some(deps_commands::llama_tts_version(bin)),
        _ => None,
    };

    let models_dir = deps_commands::target_tts_models_dir(app, dir.map(str::to_string)).ok();
    let models = models_dir
        .as_deref()
        .map(deps_commands::count_tts_pairs)
        .unwrap_or(0);

    let mut reasons = Vec::new();
    let version = match &engine {
        None => {
            reasons.push("движок llama.cpp (llama-tts) не установлен".to_string());
            None
        }
        Some(Err(e)) => {
            reasons.push(e.clone());
            None
        }
        Some(Ok(v)) => Some(v.clone()),
    };
    if models == 0 {
        reasons.push("в папке моделей TTS нет ни одной полной пары «модель + mmproj»".to_string());
    }
    let ok = reasons.is_empty();
    Some(AppInfo {
        ok,
        version,
        reason: (!ok).then(|| reasons.join("; ")),
        path: Some(
            bin.as_deref()
                .map(|p| p.to_string_lossy().to_string())
                .or_else(|| models_dir.as_ref().map(|p| p.to_string_lossy().to_string()))
                .unwrap_or_default(),
        ),
        source: Some("settings".into()),
        models: Some(models),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(ae: &[&str], moho: &[&str]) -> Value {
        json!([
            { "id": "ffmpeg", "name": "ffmpeg", "path": [], "color": null, "inactivePath": [] },
            { "id": "afterEffect", "name": "afterEffect", "path": ae, "color": null, "inactivePath": [] },
            { "id": "moho", "name": "moho", "path": moho, "color": null, "inactivePath": [] }
        ])
    }

    fn found(path: &str) -> Option<AppInfo> {
        Some(AppInfo { ok: true, path: Some(path.into()), source: Some("found".into()), ..Default::default() })
    }

    #[test]
    fn версия_по_имени_папки() {
        assert_eq!(version_from_name("Adobe After Effects 2026").as_deref(), Some("26"));
        assert_eq!(version_from_name("Moho 14").as_deref(), Some("14"));
        assert_eq!(version_from_name("Moho Pro 13.5").as_deref(), Some("13.5"));
        assert_eq!(version_from_name("Moho.app"), None);
    }

    #[test]
    fn порог_версии() {
        assert!(below_threshold(Some("25.6"), 26).is_some());
        assert!(below_threshold(Some("26.3.0"), 26).is_none());
        assert!(below_threshold(Some("12"), 12).is_none());
        // Версия не прочиталась — порог не применяется.
        assert!(below_threshold(None, 26).is_none());
    }

    #[test]
    fn старшая_установка() {
        let pick = newest(vec![
            Install { path: "/a/2025".into(), version: Some("25.6".into()) },
            Install { path: "/a/2026".into(), version: Some("26.3.0".into()) },
            Install { path: "/a/x".into(), version: None },
        ])
        .unwrap();
        assert_eq!(pick.path, PathBuf::from("/a/2026"));
    }

    #[test]
    fn пустой_путь_вписывается() {
        let mut p = paths(&[], &[]);
        let mut ae = found("/Applications/AE/AE.app");
        let mut moho = None;
        assert!(autofill(&mut p, &mut ae, &mut moho));
        assert_eq!(program_path_from(&p, "afterEffect").as_deref(), Some("/Applications/AE/AE.app"));
        assert_eq!(ae.unwrap().source.as_deref(), Some("autofilled"));
    }

    #[test]
    fn заданный_путь_не_трогается() {
        let mut p = paths(&["/manual/AE.app"], &[]);
        // Источник «settings» — путь взят из настроек, вписывать нечего.
        let mut ae = Some(AppInfo { ok: true, path: Some("/manual/AE.app".into()), source: Some("settings".into()), ..Default::default() });
        let mut moho = None;
        assert!(!autofill(&mut p, &mut ae, &mut moho));
        // Даже если поиск нашёл другое, а путь в настройках есть — не меняем.
        let mut other = found("/Applications/AE 2027/AE.app");
        assert!(!fill_one(&mut p, "afterEffect", &mut other));
        assert_eq!(program_path_from(&p, "afterEffect").as_deref(), Some("/manual/AE.app"));
    }

    #[test]
    fn нет_записи_moho_дописывается() {
        let mut p = json!([{ "id": "ffmpeg", "name": "ffmpeg", "path": [] }]);
        let mut moho = found("C:\\Program Files\\Moho 14\\Moho.exe");
        assert!(fill_one(&mut p, "moho", &mut moho));
        assert_eq!(program_path_from(&p, "moho").as_deref(), Some("C:\\Program Files\\Moho 14\\Moho.exe"));
    }

    #[test]
    fn модели_whisper() {
        let dir = std::env::temp_dir().join(format!("fsm-whisper-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let d = dir.to_string_lossy().to_string();
        assert!(!detect_whisper(Some(&d)).unwrap().ok);
        std::fs::write(dir.join("ggml-base.bin"), b"x").unwrap();
        let info = detect_whisper(Some(&d)).unwrap();
        assert!(info.ok);
        assert_eq!(info.models, Some(1));
        assert!(!detect_whisper(None).unwrap().ok);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Живой поиск на этой машине.
    ///   cargo test --manifest-path src-tauri/Cargo.toml живой_поиск -- --nocapture --ignored
    #[test]
    #[ignore]
    fn живой_поиск() {
        let p = paths(&[], &[]);
        eprintln!("AE:     {:?}", detect_ae(&p));
        eprintln!("Moho:   {:?}", detect_moho(&p));
        eprintln!("ffmpeg: {:?}", detect_ffmpeg(&p).0);
    }
}
