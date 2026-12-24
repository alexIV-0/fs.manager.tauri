// Авто-загрузка зависимостей: ffmpeg/ffprobe и whisper-модели.
//
// Идея: ничего не бандлим в приложение — качаем по требованию в app_data_dir и
// подключаем в те же настройки, что и ручной выбор (programPaths.json / folderPath).
//
// ffmpeg: единого источника «со всем» нет, поэтому держим список кандидат-сборок на
// платформу (предпочитая full/gpl) и после скачивания прогоняем через GATE —
// проверяем, что сборка содержит всё, что используют плагины (ffmpeg_requirements.json).
// Берём первый кандидат, прошедший gate. Источники подтверждены эмпирически (hap+snappy,
// libass, libx264): martin-riedl (mac/linux, стабильный latest-redirect) + BtbN gpl (win).
// Все источники отдают .zip → хватает уже подключённого crate `zip`.
//
// Биндинги: команды зарегистрированы в lib.rs (collect_commands! + generate_handler!),
// src/bindings.ts регенерируется автоматически в debug.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{Emitter, Manager};

use super::process_utils::HiddenConsole;
use super::settings_commands::AppSettingsState;

// Манифест требуемых возможностей — вшивается в бинарь; его же читает dev-сканер.
const FFMPEG_REQUIREMENTS: &str = include_str!("../../ffmpeg_requirements.json");

// ==================== Манифест ====================

#[derive(Debug, Clone, Deserialize)]
struct Requirements {
    required: RequiredCaps,
    optional: OptionalCaps,
}

#[derive(Debug, Clone, Deserialize)]
struct RequiredCaps {
    encoders: Vec<String>,
    filters: Vec<String>,
    demuxers: Vec<String>,
    #[serde(default)]
    encoder_opts: HashMap<String, Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
struct OptionalCaps {
    encoders: Vec<String>,
    #[serde(default)]
    filters: Vec<String>,
}

fn load_requirements() -> Result<Requirements, String> {
    serde_json::from_str(FFMPEG_REQUIREMENTS)
        .map_err(|e| format!("ffmpeg_requirements.json parse error: {}", e))
}

// ==================== Типы результатов (→ TS через specta) ====================

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub ffmpeg_path: Option<String>,
    pub ffprobe_path: Option<String>,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegInstallResult {
    /// true только если ffmpeg+ffprobe скачаны И gate по required пройден.
    pub ok: bool,
    pub version: Option<String>,
    pub source: Option<String>,
    pub ffmpeg_path: Option<String>,
    pub ffprobe_path: Option<String>,
    /// Отсутствующие ОБЯЗАТЕЛЬНЫЕ возможности (если непусто → ok=false, пути не подключать).
    pub missing_required: Vec<String>,
    /// Отсутствующие необязательные (предупреждение в UI, не блок).
    pub missing_optional: Vec<String>,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WhisperModel {
    pub name: String,
    pub filename: String,
    pub size_bytes: u64,
    pub size_label: String,
    pub downloaded: bool,
    pub recommended: bool,
}

/// Пара файлов Qwen3-TTS: основная модель и mmproj (речевой энкодер/проектор).
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TtsModel {
    pub name: String,
    pub filename: String,
    pub mmproj_filename: String,
    pub size_bytes: u64,
    pub size_label: String,
    pub downloaded: bool,
    pub recommended: bool,
    /// Модель из каталога загрузок, а не только найденная в папке.
    pub known: bool,
    /// Основная модель есть, но парного mmproj нет — пара неполная.
    pub partial: bool,
}

/// Найденная в папке основная модель TTS и её mmproj (если он есть и непустой).
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TtsInstalledModel {
    pub filename: String,
    pub mmproj_filename: Option<String>,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TtsEngineStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub path: Option<String>,
}

/// Снимок активной загрузки — те же поля, что у события `deps-progress`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DepsDownload {
    pub id: String,
    pub phase: String,
    pub text: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: f64,
}

// ==================== app_data пути ====================

fn app_data(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {}", e))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all: {}", e))?;
    Ok(dir)
}

fn bin_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app_data(app)?.join("bin");
    std::fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all bin: {}", e))?;
    Ok(dir)
}

fn models_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app_data(app)?.join("whisper-models");
    std::fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all whisper-models: {}", e))?;
    Ok(dir)
}

fn tts_models_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app_data(app)?.join("tts-models");
    std::fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all tts-models: {}", e))?;
    Ok(dir)
}

/// Куда смотреть и качать модели: подключённая папка «tts» из «Путей», а если её
/// нет — папка программы `tts-models`.
pub(crate) fn target_tts_models_dir(app: &tauri::AppHandle, dir: Option<String>) -> Result<PathBuf, String> {
    match dir.map(|d| d.trim().to_string()).filter(|d| !d.is_empty()) {
        Some(d) => {
            let path = PathBuf::from(d);
            std::fs::create_dir_all(&path)
                .map_err(|e| format!("папка моделей TTS {}: {}", path.display(), e))?;
            Ok(path)
        }
        None => tts_models_dir(app),
    }
}

/// Куда смотреть и качать модели: подключённая папка «whisper» из «Путей» (например, на
/// другом диске — модели весят гигабайты), а если её нет — папка программы. Подключённой
/// папки может ещё не быть на диске: человек выбрал пустую — заводим.
fn target_models_dir(app: &tauri::AppHandle, dir: Option<String>) -> Result<PathBuf, String> {
    match dir.map(|d| d.trim().to_string()).filter(|d| !d.is_empty()) {
        Some(d) => {
            let path = PathBuf::from(d);
            std::fs::create_dir_all(&path)
                .map_err(|e| format!("папка моделей {}: {}", path.display(), e))?;
            Ok(path)
        }
        None => models_dir(app),
    }
}

/// Папка шрифтов приложения: `app_data/fonts`.
///
/// Заводится сама на любой машине — это и есть ответ на «на второй машине нужного
/// шрифта нет». Её просматривает `fonts_get_list` (ПЕРВОЙ, см. `fs_commands.rs`),
/// поэтому шрифт отсюда виден и панели настроек, и `fonts.find` у плагинов, а в
/// ffmpeg он уезжает через `fontsdir` — устанавливать его в систему не нужно.
pub fn fonts_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app_data(app)?.join("fonts");
    std::fs::create_dir_all(&dir).map_err(|e| format!("create_dir_all fonts: {}", e))?;
    Ok(dir)
}

fn exe_name(base: &str) -> String {
    if cfg!(target_os = "windows") {
        format!("{}.exe", base)
    } else {
        base.to_string()
    }
}

// ==================== Источники ffmpeg ====================

struct FfSource {
    name: &'static str,
    /// zip с ffmpeg-бинарником.
    ffmpeg_zip: String,
    /// zip с ffprobe-бинарником (может совпадать с ffmpeg_zip — тогда один скачиваем).
    ffprobe_zip: String,
}

fn platform_target() -> String {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    match (os, arch) {
        ("macos", "aarch64") => "mac-arm64",
        ("macos", _) => "mac-x64",
        ("windows", "aarch64") => "win-arm64",
        ("windows", _) => "win-x64",
        ("linux", "aarch64") => "linux-arm64",
        ("linux", _) => "linux-x64",
        _ => "unknown",
    }
    .to_string()
}

/// martin-riedl latest-redirect: стабильный URL, отдаёт ffmpeg/ffprobe раздельными zip.
fn mr(os: &str, arch: &str, bin: &str) -> String {
    format!(
        "https://ffmpeg.martin-riedl.de/redirect/latest/{}/{}/release/{}.zip",
        os, arch, bin
    )
}

/// Кандидат-источники под платформу (по приоритету). Финальный выбор — за gate.
fn ffmpeg_sources(target: &str) -> Vec<FfSource> {
    match target {
        "mac-arm64" => vec![
            FfSource {
                name: "martin-riedl (macos/arm64)",
                ffmpeg_zip: mr("macos", "arm64", "ffmpeg"),
                ffprobe_zip: mr("macos", "arm64", "ffprobe"),
            },
            FfSource {
                name: "osxexperts (arm64)",
                ffmpeg_zip: "https://www.osxexperts.net/ffmpeg81arm.zip".into(),
                ffprobe_zip: "https://www.osxexperts.net/ffprobe81arm.zip".into(),
            },
        ],
        "mac-x64" => vec![
            FfSource {
                name: "martin-riedl (macos/amd64)",
                ffmpeg_zip: mr("macos", "amd64", "ffmpeg"),
                ffprobe_zip: mr("macos", "amd64", "ffprobe"),
            },
            FfSource {
                name: "evermeet (intel)",
                ffmpeg_zip: "https://evermeet.cx/ffmpeg/getrelease/ffmpeg/zip".into(),
                ffprobe_zip: "https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip".into(),
            },
        ],
        "win-x64" => {
            let z = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip".to_string();
            vec![FfSource {
                name: "BtbN (win64-gpl)",
                ffmpeg_zip: z.clone(),
                ffprobe_zip: z,
            }]
        }
        "win-arm64" => {
            // Своего win-arm64 gpl нет → берём win64 (идёт через эмуляцию).
            let z = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip".to_string();
            vec![FfSource {
                name: "BtbN (win64-gpl, emulated on arm64)",
                ffmpeg_zip: z.clone(),
                ffprobe_zip: z,
            }]
        }
        "linux-x64" => vec![FfSource {
            name: "martin-riedl (linux/amd64)",
            ffmpeg_zip: mr("linux", "amd64", "ffmpeg"),
            ffprobe_zip: mr("linux", "amd64", "ffprobe"),
        }],
        "linux-arm64" => vec![FfSource {
            name: "martin-riedl (linux/arm64)",
            ffmpeg_zip: mr("linux", "arm64", "ffmpeg"),
            ffprobe_zip: mr("linux", "arm64", "ffprobe"),
        }],
        _ => vec![],
    }
}

// ==================== Прогресс-события ====================

/// Эмитит `deps-progress`. id: "ffmpeg" или имя файла модели. phase: download|extract|verify|done|error.
fn emit_progress(
    app: &tauri::AppHandle,
    id: &str,
    phase: &str,
    text: &str,
    downloaded: u64,
    total: Option<u64>,
) {
    let percent = match total {
        Some(t) if t > 0 => (downloaded as f64 / t as f64 * 100.0).min(100.0),
        _ => 0.0,
    };
    let snapshot = DepsDownload {
        id: id.to_string(),
        phase: phase.to_string(),
        text: text.to_string(),
        downloaded,
        total,
        percent,
    };
    if let Ok(mut reg) = download_registry().lock() {
        if let Some(entry) = reg.active.get_mut(id) {
            entry.snapshot = snapshot.clone();
        }
    }
    let _ = app.emit("deps-progress", snapshot);
}

// ==================== Реестр активных загрузок ====================

struct ActiveDownload {
    snapshot: DepsDownload,
    cancel: Arc<AtomicBool>,
}

struct DownloadRegistry {
    active: HashMap<String, ActiveDownload>,
}

fn download_registry() -> &'static Mutex<DownloadRegistry> {
    static REGISTRY: OnceLock<Mutex<DownloadRegistry>> = OnceLock::new();
    REGISTRY.get_or_init(|| {
        Mutex::new(DownloadRegistry {
            active: HashMap::new(),
        })
    })
}

/// Страж активной загрузки: снимает запись при любом выходе из команды.
struct DownloadGuard {
    id: String,
}

impl Drop for DownloadGuard {
    fn drop(&mut self) {
        if let Ok(mut reg) = download_registry().lock() {
            reg.active.remove(&self.id);
        }
    }
}

/// Начинает загрузку с данным `id`; пока она активна, второй запуск с тем же `id`
/// отклоняется — иначе два потока писали бы в один `.part` и прогресс «скакал».
fn begin_download(id: &str) -> Result<DownloadGuard, String> {
    let mut reg = download_registry()
        .lock()
        .map_err(|_| "реестр загрузок недоступен".to_string())?;
    if reg.active.contains_key(id) {
        return Err(format!("Загрузка «{}» уже идёт", id));
    }
    reg.active.insert(
        id.to_string(),
        ActiveDownload {
            snapshot: DepsDownload {
                id: id.to_string(),
                phase: "download".to_string(),
                text: String::new(),
                downloaded: 0,
                total: None,
                percent: 0.0,
            },
            cancel: Arc::new(AtomicBool::new(false)),
        },
    );
    Ok(DownloadGuard { id: id.to_string() })
}

fn cancel_flag(id: &str) -> Option<Arc<AtomicBool>> {
    download_registry()
        .lock()
        .ok()?
        .active
        .get(id)
        .map(|entry| entry.cancel.clone())
}

fn is_cancelled(id: &str) -> bool {
    cancel_flag(id)
        .map(|flag| flag.load(Ordering::Relaxed))
        .unwrap_or(false)
}

const DOWNLOAD_CANCELLED: &str = "скачивание остановлено";

fn is_download_cancelled(error: &str) -> bool {
    error == DOWNLOAD_CANCELLED
}

/// Сообщает окну об остановке и возвращает текст ошибки для команды.
fn cancelled_error(app: &tauri::AppHandle, id: &str) -> String {
    emit_progress(app, id, "cancelled", "остановлено", 0, None);
    DOWNLOAD_CANCELLED.to_string()
}

/// Активные загрузки — чтобы окно настроек восстановило прогресс после переоткрытия.
#[tauri::command]
#[specta::specta]
pub fn deps_downloads_active() -> Vec<DepsDownload> {
    download_registry()
        .lock()
        .map(|reg| {
            let mut list: Vec<DepsDownload> = reg.active.values().map(|a| a.snapshot.clone()).collect();
            list.sort_by(|a, b| a.id.cmp(&b.id));
            list
        })
        .unwrap_or_default()
}

/// Останавливает активную загрузку по `id`; `false` — такой загрузки уже нет.
#[tauri::command]
#[specta::specta]
pub fn deps_cancel_download(id: String) -> Result<bool, String> {
    let reg = download_registry()
        .lock()
        .map_err(|_| "реестр загрузок недоступен".to_string())?;
    match reg.active.get(&id) {
        Some(entry) => {
            entry.cancel.store(true, Ordering::Relaxed);
            Ok(true)
        }
        None => Ok(false),
    }
}

// ==================== Скачивание (reqwest streaming) ====================

/// Качает `url` в `dest` потоком, с прогрессом.
///
/// Три вещи, которых здесь раньше не было и каждая из них видна пользователю:
///
/// 1. **Таймауты.** `Client::builder()` без них не имеет никаких: зависший
///    зеркальный сервер держал загрузку вечно, и выйти можно было только
///    перезапуском приложения. Полного таймаута нет намеренно — трёхгигабайтная
///    модель качается долго и законно; вместо него таймаут ПРОСТОЯ.
///
/// 2. **Проверка полноты.** Если сервер прислал `Content-Length`, а скачалось
///    меньше — это обрыв, а не успех. Хеши не проверяем: их негде взять, апстрим
///    их не публикует. А вот усечение по длине ловится надёжно.
///
/// 3. **Запись через временный файл.** Раньше поток лился прямо в `dest`, и обрыв
///    оставлял усечённый файл на месте настоящего. Для ffmpeg это ловил гейт
///    возможностей, а вот усечённая whisper-модель просто загружалась и давала
///    невнятную ошибку или мусорный результат. Теперь `dest` появляется только
///    целиком: пишем в `<dest>.part` и переименовываем (в том же каталоге, то есть
///    атомарно).
async fn download_to(
    app: &tauri::AppHandle,
    url: &str,
    dest: &Path,
    progress_id: &str,
    label: &str,
) -> Result<(), String> {
    download_to_with_progress(app, url, dest, progress_id, label, 0, None).await
}

/// То же, что `download_to`, но с учётом уже скачанного `offset` и общего `total`
/// (для пары файлов TTS: полоса идёт монотонно от модели к mmproj).
async fn download_to_with_progress(
    app: &tauri::AppHandle,
    url: &str,
    dest: &Path,
    progress_id: &str,
    label: &str,
    offset: u64,
    combined_total: Option<u64>,
) -> Result<(), String> {
    if is_cancelled(progress_id) {
        return Err(cancelled_error(app, progress_id));
    }
    let client = reqwest::Client::builder()
        .user_agent("fs-manager-tauri")
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    let mut res = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("download request failed ({}): {}", url, e))?;
    if !res.status().is_success() {
        return Err(format!("HTTP {} downloading {}", res.status(), url));
    }

    let file_total = res.content_length();
    let total = combined_total.or(file_total);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    if is_cancelled(progress_id) {
        return Err(cancelled_error(app, progress_id));
    }

    let mut part = dest.as_os_str().to_os_string();
    part.push(".part");
    let part = PathBuf::from(part);
    let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;

    let mut downloaded: u64 = 0;
    let mut last = std::time::Instant::now();
    let mut first = true;
    emit_progress(app, progress_id, "download", label, offset, total);

    let stream_result = async {
        while let Some(chunk) = res
            .chunk()
            .await
            .map_err(|e| format!("download stream error: {}", e))?
        {
            if is_cancelled(progress_id) {
                return Err(DOWNLOAD_CANCELLED.to_string());
            }
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            downloaded += chunk.len() as u64;
            if first || last.elapsed().as_millis() >= 150 {
                first = false;
                last = std::time::Instant::now();
                emit_progress(app, progress_id, "download", label, offset + downloaded, total);
            }
        }
        file.flush().map_err(|e| e.to_string())
    }
    .await;

    // Недокачанный `.part` не оставляем: иначе он копится в app_data и путает глаз.
    if let Err(e) = stream_result {
        drop(file);
        let _ = std::fs::remove_file(&part);
        if is_download_cancelled(&e) {
            emit_progress(app, progress_id, "cancelled", "остановлено", offset + downloaded, total);
        }
        return Err(e);
    }

    if let Some(expected) = file_total {
        if downloaded != expected {
            drop(file);
            let _ = std::fs::remove_file(&part);
            return Err(format!(
                "загрузка неполная: получено {} из {} байт ({}). Повторите попытку.",
                downloaded, expected, url
            ));
        }
    }

    drop(file);
    std::fs::rename(&part, dest).map_err(|e| format!("не удалось завершить загрузку: {}", e))?;

    emit_progress(
        app,
        progress_id,
        "download",
        label,
        offset + downloaded,
        total.or(Some(offset + downloaded)),
    );
    Ok(())
}

// ==================== Распаковка zip ====================

/// Извлекает из zip первый файл, чей basename == `target` (поддерживает и плоские,
/// и вложенные `*/bin/ffmpeg.exe` архивы). Возвращает true если нашёл и записал.
fn extract_binary_from_zip(zip_path: &Path, target: &str, dest: &Path) -> Result<bool, String> {
    let data = std::fs::read(zip_path).map_err(|e| e.to_string())?;
    let mut archive =
        zip::ZipArchive::new(std::io::Cursor::new(data)).map_err(|e| e.to_string())?;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().to_string();
        let base = Path::new(&name)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        if base.eq_ignore_ascii_case(target) {
            let mut out = std::fs::File::create(dest).map_err(|e| e.to_string())?;

            // С границей, а не голым `io::copy`: степень сжатия нулей неограниченна,
            // поэтому запись с нужным именем внутри архива может писать на диск
            // бесконечно. Здесь риск ниже, чем у плагинов (адреса фиксированные,
            // HTTPS), но цена защиты — одна строка. Предел заведомо больше любого
            // ffmpeg/whisper-бинаря (те — сотни МБ).
            const MAX_BINARY_BYTES: u64 = 1024 * 1024 * 1024;
            let written = std::io::copy(
                &mut std::io::Read::take(&mut entry, MAX_BINARY_BYTES + 1),
                &mut out,
            )
            .map_err(|e| e.to_string())?;

            if written > MAX_BINARY_BYTES {
                drop(out);
                let _ = std::fs::remove_file(dest);
                return Err(format!(
                    "{} в архиве больше предела {} байт — распаковка отменена",
                    target, MAX_BINARY_BYTES
                ));
            }

            set_executable(dest)?;
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(unix)]
fn set_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = std::fs::metadata(path)
        .map_err(|e| e.to_string())?
        .permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(path, perms).map_err(|e| e.to_string())
}

#[cfg(not(unix))]
fn set_executable(_path: &Path) -> Result<(), String> {
    Ok(())
}

// ==================== GATE: проверка возможностей сборки ====================

/// Парсит вывод `ffmpeg -encoders/-filters/-demuxers` → множество имён (2-й токен строки).
fn parse_capability_names(output: &str) -> HashSet<String> {
    let mut set = HashSet::new();
    for line in output.lines() {
        let toks: Vec<&str> = line.split_whitespace().collect();
        if toks.len() < 2 || toks[1] == "=" {
            continue; // заголовки/легенда (` V..... = Video`)
        }
        // Колонка флагов — только буквы и точки (V....D, TSC, D.). Иначе это не строка списка.
        if !toks[0].chars().all(|c| c.is_ascii_alphabetic() || c == '.') {
            continue;
        }
        set.insert(toks[1].to_string());
    }
    set
}

fn run_ffmpeg(ffmpeg: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new(ffmpeg)
        .args(args)
        .hide_console()
        .output()
        .map_err(|e| format!("failed to run ffmpeg: {}", e))?;
    // ffmpeg печатает списки в stdout, версию/help — тоже; объединяем на всякий случай.
    let mut s = String::from_utf8_lossy(&out.stdout).to_string();
    s.push('\n');
    s.push_str(&String::from_utf8_lossy(&out.stderr));
    Ok(s)
}

struct GateResult {
    version: String,
    missing_required: Vec<String>,
    missing_optional: Vec<String>,
}

/// Прогоняет gate: версия + наличие required/optional возможностей + опции энкодеров.
fn run_gate(ffmpeg: &Path, ffprobe: &Path, req: &Requirements) -> Result<GateResult, String> {
    // ffprobe должен хотя бы запускаться.
    let probe_ok = Command::new(ffprobe)
        .arg("-version")
        .hide_console()
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if !probe_ok {
        return Err("ffprobe не запускается".into());
    }

    let version = run_ffmpeg(ffmpeg, &["-hide_banner", "-version"])?
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_string();

    let encoders = parse_capability_names(&run_ffmpeg(ffmpeg, &["-hide_banner", "-encoders"])?);
    let filters = parse_capability_names(&run_ffmpeg(ffmpeg, &["-hide_banner", "-filters"])?);
    let demuxers = parse_capability_names(&run_ffmpeg(ffmpeg, &["-hide_banner", "-demuxers"])?);

    let mut missing_required = Vec::new();
    for e in &req.required.encoders {
        if !encoders.contains(e) {
            missing_required.push(format!("encoder:{}", e));
        }
    }
    for f in &req.required.filters {
        if !filters.contains(f) {
            missing_required.push(format!("filter:{}", f));
        }
    }
    for d in &req.required.demuxers {
        if !demuxers.contains(d) {
            missing_required.push(format!("demuxer:{}", d));
        }
    }
    // Опции энкодеров (напр. hap → snappy): проверяем только если сам энкодер есть.
    for (enc, opts) in &req.required.encoder_opts {
        if encoders.contains(enc) {
            let help = run_ffmpeg(ffmpeg, &["-hide_banner", "-h", &format!("encoder={}", enc)])
                .unwrap_or_default();
            for opt in opts {
                if !help.contains(opt.as_str()) {
                    missing_required.push(format!("encoder_opt:{}:{}", enc, opt));
                }
            }
        }
    }

    let mut missing_optional = Vec::new();
    for e in &req.optional.encoders {
        if !encoders.contains(e) {
            missing_optional.push(format!("encoder:{}", e));
        }
    }
    for f in &req.optional.filters {
        if !filters.contains(f) {
            missing_optional.push(format!("filter:{}", f));
        }
    }

    Ok(GateResult {
        version,
        missing_required,
        missing_optional,
    })
}

// ==================== Команды: статус ffmpeg ====================

#[tauri::command]
#[specta::specta]
pub fn deps_ffmpeg_status(
    state: tauri::State<Mutex<AppSettingsState>>,
) -> Result<FfmpegStatus, String> {
    let ffmpeg = super::ffmpeg_commands::resolve_program_path("ffmpeg", &state);
    let ffprobe = super::ffmpeg_commands::resolve_program_path("ffprobe", &state);

    let ffmpeg_path = Path::new(&ffmpeg);
    let runs = ffmpeg_path.is_absolute() && ffmpeg_path.exists();
    if !runs {
        return Ok(FfmpegStatus {
            installed: false,
            version: None,
            ffmpeg_path: None,
            ffprobe_path: None,
        });
    }
    let version = run_ffmpeg(ffmpeg_path, &["-hide_banner", "-version"])
        .ok()
        .and_then(|s| s.lines().next().map(|l| l.trim().to_string()));

    Ok(FfmpegStatus {
        installed: version.is_some(),
        version,
        ffmpeg_path: Some(ffmpeg),
        ffprobe_path: Some(ffprobe),
    })
}

// ==================== Команды: скачать ffmpeg+ffprobe ====================

#[tauri::command]
#[specta::specta]
pub async fn deps_download_ffmpeg(app: tauri::AppHandle) -> Result<FfmpegInstallResult, String> {
    let req = load_requirements()?;
    let target = platform_target();
    let sources = ffmpeg_sources(&target);
    if sources.is_empty() {
        return Err(format!("нет источников ffmpeg для платформы {}", target));
    }

    let _guard = begin_download("ffmpeg")?;
    let dest_dir = bin_dir(&app)?;
    let ffmpeg_dest = dest_dir.join(exe_name("ffmpeg"));
    let ffprobe_dest = dest_dir.join(exe_name("ffprobe"));
    let ffmpeg_base = exe_name("ffmpeg");
    let ffprobe_base = exe_name("ffprobe");

    let tmp = std::env::temp_dir();
    // Бинарники каждой сборки распаковываем в staging (в dest копируем только выбранную);
    // лучшего кандидата держим в best_* — чтобы не остановиться на первой рабочей сборке,
    // а найти самую полную (с optional-возможностями вроде filter:rubberband).
    let stage_ffmpeg = tmp.join("fsm_stage_ffmpeg");
    let stage_ffprobe = tmp.join("fsm_stage_ffprobe");
    let best_ffmpeg = tmp.join("fsm_best_ffmpeg");
    let best_ffprobe = tmp.join("fsm_best_ffprobe");
    let mut best: Option<FfmpegInstallResult> = None;
    let mut last_result: Option<FfmpegInstallResult> = None;

    for src in &sources {
        emit_progress(
            &app,
            "ffmpeg",
            "download",
            &format!("Источник: {}", src.name),
            0,
            None,
        );

        // 1) Скачиваем zip(ы).
        let ffmpeg_zip = tmp.join("fsm_ffmpeg.zip");
        let ffprobe_zip = tmp.join("fsm_ffprobe.zip");
        if let Err(e) = download_to(
            &app,
            &src.ffmpeg_zip,
            &ffmpeg_zip,
            "ffmpeg",
            &format!("⬇️ ffmpeg ({})", src.name),
        )
        .await
        {
            if is_download_cancelled(&e) {
                return Err(e);
            }
            continue;
        }
        let same = src.ffprobe_zip == src.ffmpeg_zip;
        if !same {
            if let Err(e) = download_to(
                &app,
                &src.ffprobe_zip,
                &ffprobe_zip,
                "ffmpeg",
                &format!("⬇️ ffprobe ({})", src.name),
            )
            .await
            {
                if is_download_cancelled(&e) {
                    return Err(e);
                }
                continue;
            }
        }
        let probe_zip_path = if same {
            ffmpeg_zip.clone()
        } else {
            ffprobe_zip.clone()
        };

        // 2+3) Распаковка zip и GATE — блокирующие (std::fs + subprocess ffmpeg), поэтому
        // уводим в spawn_blocking, чтобы не подвешивать async-runtime и параллельный IPC
        // (та же причина, что у ffprobe_get_info).
        emit_progress(
            &app,
            "ffmpeg",
            "extract",
            "Распаковка и проверка возможностей…",
            0,
            None,
        );
        let (req_c, fz, pz, fmd, fpd, fmb, fpb) = (
            req.clone(),
            ffmpeg_zip.clone(),
            probe_zip_path,
            stage_ffmpeg.clone(),
            stage_ffprobe.clone(),
            ffmpeg_base.clone(),
            ffprobe_base.clone(),
        );
        let gate = tokio::task::spawn_blocking(move || -> Result<GateResult, String> {
            let got_ffmpeg = extract_binary_from_zip(&fz, &fmb, &fmd).unwrap_or(false);
            let got_ffprobe = extract_binary_from_zip(&pz, &fpb, &fpd).unwrap_or(false);
            let _ = std::fs::remove_file(&fz);
            if pz != fz {
                let _ = std::fs::remove_file(&pz);
            }
            if !got_ffmpeg || !got_ffprobe {
                return Err("в архиве не найден бинарник".into());
            }
            run_gate(&fmd, &fpd, &req_c)
        })
        .await
        .map_err(|e| format!("join error: {}", e))?;

        let gate = match gate {
            Ok(g) => g,
            Err(_) => continue,
        };

        let result = FfmpegInstallResult {
            ok: gate.missing_required.is_empty(),
            version: Some(gate.version.clone()),
            source: Some(src.name.to_string()),
            ffmpeg_path: Some(ffmpeg_dest.to_string_lossy().to_string()),
            ffprobe_path: Some(ffprobe_dest.to_string_lossy().to_string()),
            missing_required: gate.missing_required.clone(),
            missing_optional: gate.missing_optional.clone(),
        };

        if result.ok && result.missing_optional.is_empty() {
            // Идеальная сборка (есть всё, включая optional) — фиксируем в dest и выходим.
            std::fs::copy(&stage_ffmpeg, &ffmpeg_dest)
                .map_err(|e| format!("copy ffmpeg: {}", e))?;
            std::fs::copy(&stage_ffprobe, &ffprobe_dest)
                .map_err(|e| format!("copy ffprobe: {}", e))?;
            emit_progress(
                &app,
                "ffmpeg",
                "done",
                &format!("✅ {} ({})", gate.version, src.name),
                1,
                Some(1),
            );
            return Ok(result);
        }
        if result.ok {
            // Прошла required, но не хватает optional — кандидат. Держим лучшего (минимум
            // missing_optional) в best_* и пробуем следующий источник: вдруг полнее.
            let better = match &best {
                None => true,
                Some(b) => result.missing_optional.len() < b.missing_optional.len(),
            };
            if better {
                let _ = std::fs::copy(&stage_ffmpeg, &best_ffmpeg);
                let _ = std::fs::copy(&stage_ffprobe, &best_ffprobe);
                best = Some(result);
            }
            continue;
        }
        // Не прошёл required — запоминаем и пробуем следующий источник.
        last_result = Some(result);
    }

    // Идеальной сборки (без missing_optional) не нашлось — берём лучшего кандидата,
    // прошедшего required (минимум optional-дыр).
    if let Some(b) = best {
        std::fs::copy(&best_ffmpeg, &ffmpeg_dest).map_err(|e| format!("copy ffmpeg: {}", e))?;
        std::fs::copy(&best_ffprobe, &ffprobe_dest).map_err(|e| format!("copy ffprobe: {}", e))?;
        emit_progress(
            &app,
            "ffmpeg",
            "done",
            &format!(
                "✅ {} ({}) — нет optional: {}",
                b.version.clone().unwrap_or_default(),
                b.source.clone().unwrap_or_default(),
                b.missing_optional.join(", ")
            ),
            1,
            Some(1),
        );
        return Ok(b);
    }

    // Ни один источник не прошёл gate. Возвращаем последний (с missing), не подключая пути.
    if let Some(r) = last_result {
        emit_progress(
            &app,
            "ffmpeg",
            "error",
            &format!("Сборка не содержит: {}", r.missing_required.join(", ")),
            0,
            None,
        );
        return Ok(r);
    }
    let msg = "не удалось скачать ни один кандидат ffmpeg".to_string();
    emit_progress(&app, "ffmpeg", "error", &msg, 0, None);
    Err(msg)
}

// ==================== Команды: whisper-модели ====================

/// Каталог моделей whisper.cpp (имена из download-ggml-model.sh). Размеры — приблизительные,
/// для отображения; точный размер берётся из Content-Length при скачивании.
fn whisper_catalog() -> Vec<(&'static str, u64, bool)> {
    // (имя, размер в байтах, рекомендуемая). Размеры — реальные Content-Length из
    // ggerganov/whisper.cpp; точный размер всё равно берётся при скачивании.
    vec![
        ("tiny", 77_691_713, false),
        ("base", 147_951_465, false),
        ("small", 487_601_967, false),
        ("medium", 1_533_763_059, false),
        ("large-v2", 3_094_623_691, false),
        ("large-v3", 3_095_033_483, false),
        ("large-v3-turbo", 1_624_555_275, true),
        ("large-v3-turbo-q5_0", 574_041_195, false),
        ("large-v3-turbo-q8_0", 874_188_075, false),
    ]
}

fn human_size(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let f = bytes as f64;
    if f >= GB {
        format!("{:.1} GB", f / GB)
    } else if f >= MB {
        format!("{:.0} MB", f / MB)
    } else {
        format!("{:.0} KB", f / KB)
    }
}

/// Защита от path-traversal: имя модели — только `ggml-*.bin` без разделителей.
/// Одна на скачивание и на удаление: удаление по имени с фронта опаснее, и
/// собственная копия проверки рано или поздно разошлась бы с этой.
fn check_model_filename(filename: &str) -> Result<(), String> {
    if !filename.starts_with("ggml-")
        || !filename.ends_with(".bin")
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
    {
        return Err(format!("недопустимое имя модели: {}", filename));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        begin_download, check_model_filename, check_tts_model_filename, count_tts_pairs,
        deps_cancel_download, deps_downloads_active, extract_binary_from_zip, human_size,
        is_cancelled, parse_capability_names, scan_tts_pairs, TTS_MODEL_SPECS,
    };
    use std::io::Write;
    use std::path::PathBuf;

    /// Отдельная папка на тест: тесты в одном процессе идут параллельно.
    fn песочница(имя: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fsm_deps_test_{имя}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Пишет настоящий zip на диск: `extract_binary_from_zip` работает с файлом.
    fn архив(path: &std::path::Path, entries: &[(&str, &[u8])]) {
        let f = std::fs::File::create(path).unwrap();
        let mut w = zip::ZipWriter::new(f);
        for (name, data) in entries {
            w.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap();
    }

    /// Реестр загрузок: дубль по тому же id отклоняется, отмена ставит флаг, страж снимает запись.
    #[test]
    fn повторная_загрузка_с_тем_же_id_отклоняется_а_отмена_ставит_флаг() {
        let id = "test-download-guard";
        let guard = begin_download(id).unwrap();
        assert!(begin_download(id).is_err(), "второй запуск с тем же id — ошибка");
        assert!(deps_cancel_download(id.to_string()).unwrap());
        assert!(is_cancelled(id));
        assert!(deps_downloads_active().iter().any(|d| d.id == id));
        drop(guard);
        assert!(!is_cancelled(id));
        assert!(!deps_downloads_active().iter().any(|d| d.id == id));
        let guard2 = begin_download(id).unwrap();
        drop(guard2);
        assert!(!deps_cancel_download(id.to_string()).unwrap());
    }

    /// Пара TTS считается только когда есть оба файла и оба непустые; `.part` не считается.
    #[test]
    fn пара_tts_считается_по_двум_непустым_файлам() {
        let dir = песочница("tts-pairs");
        let spec = &TTS_MODEL_SPECS[0];
        assert_eq!(count_tts_pairs(&dir), 0);
        std::fs::write(dir.join(spec.filename), b"main").unwrap();
        assert_eq!(count_tts_pairs(&dir), 0);
        std::fs::write(dir.join(spec.mmproj_filename), b"").unwrap();
        assert_eq!(count_tts_pairs(&dir), 0);
        std::fs::write(dir.join(spec.mmproj_filename), b"mmproj").unwrap();
        assert_eq!(count_tts_pairs(&dir), 1);
        std::fs::write(dir.join(format!("{}.part", spec.mmproj_filename)), b"tail").unwrap();
        assert_eq!(count_tts_pairs(&dir), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Папка — источник правды: произвольные имена основных моделей и mmproj тоже пары.
    #[test]
    fn произвольные_имена_tts_считаются_парами() {
        let dir = песочница("tts-custom");
        std::fs::write(dir.join("my-voice-Q8_0.gguf"), b"main").unwrap();
        std::fs::write(dir.join("mmproj-my-voice-Q8_0.gguf"), b"mm").unwrap();
        assert_eq!(count_tts_pairs(&dir), 1);
        let pairs = scan_tts_pairs(&dir);
        assert_eq!(pairs.len(), 1);
        assert_eq!(pairs[0].filename, "my-voice-Q8_0.gguf");
        assert_eq!(
            pairs[0].mmproj_filename.as_deref(),
            Some("mmproj-my-voice-Q8_0.gguf")
        );

        // Один mmproj в папке подходит и модели с другим именем.
        std::fs::write(dir.join("custom-speech.gguf"), b"main").unwrap();
        assert_eq!(count_tts_pairs(&dir), 2);
        // Второй основной модели с произвольным именем тоже достаётся единственный mmproj.
        std::fs::write(dir.join("lonely-model-Q4_K_M.gguf"), b"main").unwrap();
        assert_eq!(count_tts_pairs(&dir), 3);
        // Появился второй mmproj — неоднозначные основные без пары больше не считаются.
        std::fs::write(dir.join("mmproj-other-bf16.gguf"), b"mm").unwrap();
        assert_eq!(count_tts_pairs(&dir), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn имя_модели_tts_не_пускает_traversal() {
        assert!(check_tts_model_filename("my-model.gguf").is_ok());
        assert!(check_tts_model_filename("mmproj-my-model.gguf").is_ok());
        for плохое in [
            "",
            "../model.gguf",
            "a/model.gguf",
            "a\\model.gguf",
            "model.bin",
            "model.gguf.part",
        ] {
            assert!(
                check_tts_model_filename(плохое).is_err(),
                "пропущено: {}",
                плохое
            );
        }
    }

    /// Раскладка архива — дело чужой стороны (martin-riedl отдаёт плоский, BtbN —
    /// вложенный `ffmpeg-*/bin/ffmpeg`). Ищем по basename именно поэтому.
    #[test]
    fn бинарь_находится_и_в_плоском_и_во_вложенном_архиве() {
        let dir = песочница("zip-layout");

        let flat = dir.join("flat.zip");
        архив(&flat, &[("ffmpeg", b"BINARY")]);
        let dest = dir.join("out-flat");
        assert!(extract_binary_from_zip(&flat, "ffmpeg", &dest).unwrap());
        assert_eq!(std::fs::read(&dest).unwrap(), b"BINARY");

        let nested = dir.join("nested.zip");
        архив(
            &nested,
            &[
                ("ffmpeg-7.1/README.txt", b"hi"),
                ("ffmpeg-7.1/bin/ffmpeg", b"NESTED"),
            ],
        );
        let dest2 = dir.join("out-nested");
        assert!(extract_binary_from_zip(&nested, "ffmpeg", &dest2).unwrap());
        assert_eq!(std::fs::read(&dest2).unwrap(), b"NESTED");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Нужного файла в архиве нет — это `Ok(false)`, а не ошибка и не пустой файл на
    /// месте бинаря: вызывающий обязан различать «скачали не то» и «распаковка упала».
    #[test]
    fn отсутствие_бинаря_не_ошибка() {
        let dir = песочница("zip-miss");
        let z = dir.join("a.zip");
        архив(&z, &[("readme.txt", b"nothing here")]);
        let dest = dir.join("out");
        assert!(!extract_binary_from_zip(&z, "ffprobe", &dest).unwrap());
        assert!(
            !dest.exists(),
            "файл-пустышка на месте бинаря хуже, чем его отсутствие"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Имена берутся из второй колонки, а легенда и заголовки — не берутся. Если сюда
    /// протечёт мусор, гейт сборки решит, что libass есть, и титры молча не отрисуются.
    #[test]
    fn список_возможностей_разбирается_без_легенды() {
        let out = "\
Encoders:
 V..... = Video
 A..... = Audio
 ------
 V....D libx264             libx264 H.264 / AVC
 A....D aac                 AAC (Advanced Audio Coding)
";
        let set = parse_capability_names(out);
        assert!(set.contains("libx264"));
        assert!(set.contains("aac"));
        assert!(!set.contains("="), "легенда не имя");
        assert!(!set.contains("Video"));
        assert!(!set.contains("Encoders:"), "заголовок не имя");
    }

    /// Имя модели приходит с фронта и уходит в `join` — и на скачивание, и на УДАЛЕНИЕ.
    #[test]
    fn имя_модели_не_пускает_traversal() {
        assert!(check_model_filename("ggml-large-v3-turbo.bin").is_ok());

        for плохое in [
            "../../../etc/passwd",
            "ggml-../../x.bin",
            "ggml-a/b.bin",
            "ggml-a\\b.bin",
            "large-v3.bin",  // без префикса
            "ggml-large-v3", // без расширения
        ] {
            assert!(
                check_model_filename(плохое).is_err(),
                "пропущено: {}",
                плохое
            );
        }
    }

    #[test]
    fn размер_печатается_в_подходящих_единицах() {
        assert_eq!(human_size(77_691_713), "74 MB");
        assert_eq!(human_size(3_094_623_691), "2.9 GB");
        assert_eq!(human_size(2048), "2 KB");
    }
}

#[tauri::command]
#[specta::specta]
pub fn deps_whisper_models_dir(app: tauri::AppHandle) -> Result<String, String> {
    Ok(models_dir(&app)?.to_string_lossy().to_string())
}

#[tauri::command]
#[specta::specta]
pub fn deps_list_whisper_models(
    app: tauri::AppHandle,
    dir: Option<String>,
) -> Result<Vec<WhisperModel>, String> {
    let dir = target_models_dir(&app, dir)?;
    let existing: HashSet<String> = std::fs::read_dir(&dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default();

    let models = whisper_catalog()
        .into_iter()
        .map(|(name, size, recommended)| {
            let filename = format!("ggml-{}.bin", name);
            let downloaded = existing.contains(&filename);
            WhisperModel {
                name: name.to_string(),
                filename: filename.clone(),
                size_bytes: size,
                size_label: human_size(size),
                downloaded,
                recommended,
            }
        })
        .collect();
    Ok(models)
}

#[tauri::command]
#[specta::specta]
pub async fn deps_download_whisper_model(
    app: tauri::AppHandle,
    filename: String,
    dir: Option<String>,
) -> Result<String, String> {
    check_model_filename(&filename)?;
    let _guard = begin_download(&filename)?;

    let dir = target_models_dir(&app, dir)?;
    let dest = dir.join(&filename);
    // Качаем во временный .part, затем атомарно переименовываем — чтобы прерванная
    // загрузка не выглядела как готовая модель.
    let part = dir.join(format!("{}.part", filename));

    // Базовые хосты по приоритету: основной HF и зеркало (на случай, если HF режется в сети).
    // ВАЖНО: репозиторий ggml-моделей — ggerganov/whisper.cpp (подтверждено: отдаёт анонимно,
    // 206). НЕ ggml-org/whisper.cpp — тот возвращает 401. (.pt-чекпоинты OpenAI whisper.cpp не
    // использует — ему нужны именно ggml .bin.)
    let bases = [
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main",
        "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main",
    ];

    let mut last_err = String::new();
    for base in bases {
        let url = format!("{}/{}", base, filename);
        match download_to(&app, &url, &part, &filename, &format!("⬇️ {}", filename)).await {
            Ok(_) => {
                std::fs::rename(&part, &dest).map_err(|e| format!("rename: {}", e))?;
                emit_progress(
                    &app,
                    &filename,
                    "done",
                    &format!("✅ {}", filename),
                    1,
                    Some(1),
                );
                return Ok(dest.to_string_lossy().to_string());
            }
            Err(e) => {
                if is_download_cancelled(&e) {
                    let _ = std::fs::remove_file(&part);
                    return Err(e);
                }
                last_err = format!("{} → {}", url, e);
            }
        }
    }
    let _ = std::fs::remove_file(&part);
    let msg = format!("не удалось скачать {}: {}", filename, last_err);
    emit_progress(&app, &filename, "error", &msg, 0, None);
    Err(msg)
}

/// Удаляет скачанную модель. Модель весит до 3 ГБ, а каталог показывает только
/// «скачано/нет» — без удаления единственный способ освободить место был лезть в
/// папку руками. Заодно подчищаем `.part` того же имени: недокачанный огрызок
/// места занимает столько же, а в списке не виден вовсе.
#[tauri::command]
#[specta::specta]
pub fn deps_delete_whisper_model(
    app: tauri::AppHandle,
    filename: String,
    dir: Option<String>,
) -> Result<(), String> {
    check_model_filename(&filename)?;

    let dir = target_models_dir(&app, dir)?;
    let path = dir.join(&filename);
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("удаление {}: {}", filename, e))?;
    }
    let _ = std::fs::remove_file(dir.join(format!("{}.part", filename)));
    Ok(())
}

// ==================== Команды: движок llama.cpp и модели Qwen3-TTS ====================
//
// Озвучка идёт через `llama-tts` из фиксированного релиза llama.cpp (`LLAMA_TAG`):
// пользователь ничего не ставит руками — программа качает архив своей ОС/арх в
// `app_data/bin/llama-b13171` и снимает карантин macOS. Модели — пары «основная +
// mmproj» из `ggml-org/Qwen3-TTS-12Hz-1.7B-Base-GGUF` в папку «tts» из «Путей»
// (или `app_data/tts-models`, пока папка не подключена), как у whisper.

pub const LLAMA_TAG: &str = "b13171";

struct TtsModelSpec {
    name: &'static str,
    filename: &'static str,
    mmproj_filename: &'static str,
    main_bytes: u64,
    mmproj_bytes: u64,
    recommended: bool,
}

/// Пары моделей Qwen3-TTS (подтверждены HEAD-запросами к репозиторию HF). Размеры —
/// сумма основной модели и mmproj. Менять имена — только вместе с плагином озвучки.
const TTS_MODEL_SPECS: [TtsModelSpec; 3] = [
    TtsModelSpec {
        name: "Qwen3-TTS 1.7B Base Q8_0",
        filename: "Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf",
        mmproj_filename: "mmproj-Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf",
        main_bytes: 1_847_874_400,
        mmproj_bytes: 446_422_912,
        recommended: true,
    },
    TtsModelSpec {
        name: "Qwen3-TTS 1.7B Base Q4_K_M",
        filename: "Qwen3-TTS-12Hz-1.7B-Base-Q4_K_M.gguf",
        mmproj_filename: "mmproj-Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf",
        main_bytes: 1_035_965_280,
        mmproj_bytes: 446_422_912,
        recommended: false,
    },
    TtsModelSpec {
        name: "Qwen3-TTS 1.7B Base bf16",
        filename: "Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf",
        mmproj_filename: "mmproj-Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf",
        main_bytes: 3_472_593_760,
        mmproj_bytes: 669_081_472,
        recommended: false,
    },
];

const TTS_REPO_BASE: [&str; 2] = [
    "https://huggingface.co/ggml-org/Qwen3-TTS-12Hz-1.7B-Base-GGUF/resolve/main",
    "https://hf-mirror.com/ggml-org/Qwen3-TTS-12Hz-1.7B-Base-GGUF/resolve/main",
];

/// Пара, найденная в папке TTS (основная модель + подобранный mmproj).
#[derive(Debug, Clone)]
pub(crate) struct InstalledTtsPair {
    pub filename: String,
    pub mmproj_filename: Option<String>,
    pub main_bytes: u64,
    pub mmproj_bytes: u64,
}

fn is_gguf_name(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".gguf")
}

fn is_mmproj_name(name: &str) -> bool {
    is_gguf_name(name) && name.to_ascii_lowercase().starts_with("mmproj")
}

/// Непустые `.gguf`-файлы папки: имя → размер. `.part` и пустые файлы отбрасываются.
fn nonempty_gguf_files(dir: &Path) -> Vec<(String, u64)> {
    let mut files: Vec<(String, u64)> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| {
                    let name = e.file_name().to_string_lossy().to_string();
                    if !is_gguf_name(&name) {
                        return None;
                    }
                    let len = e.metadata().ok()?.len();
                    (len > 0).then_some((name, len))
                })
                .collect()
        })
        .unwrap_or_default();
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}

fn mmproj_core(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    let stem = lower.strip_suffix(".gguf").unwrap_or(&lower);
    stem.strip_prefix("mmproj-")
        .or_else(|| stem.strip_prefix("mmproj_"))
        .unwrap_or(stem)
        .to_string()
}

/// Какой mmproj подходит основной модели: известная пара каталога, затем
/// `mmproj-<имя>`, затем единственный mmproj в папке, затем совпадение по варианту
/// (последнему токену имени, например `Q8_0` / `bf16`).
fn match_mmproj(main: &str, mmprojs: &[(String, u64)]) -> Option<(String, u64)> {
    if let Some(spec) = TTS_MODEL_SPECS.iter().find(|s| s.filename == main) {
        if let Some(hit) = mmprojs.iter().find(|(name, _)| name == spec.mmproj_filename) {
            return Some(hit.clone());
        }
    }
    let direct = format!("mmproj-{}", main);
    if let Some(hit) = mmprojs.iter().find(|(name, _)| name == &direct) {
        return Some(hit.clone());
    }
    if let Some(hit) = mmprojs.iter().find(|(name, _)| name.eq_ignore_ascii_case(&direct)) {
        return Some(hit.clone());
    }
    if mmprojs.len() == 1 {
        return Some(mmprojs[0].clone());
    }
    let main_lower = main.to_ascii_lowercase();
    let stem = main_lower.strip_suffix(".gguf").unwrap_or(&main_lower);
    let variant = stem.rsplit('-').next().unwrap_or("");
    if !variant.is_empty() {
        let matches: Vec<&(String, u64)> = mmprojs
            .iter()
            .filter(|(name, _)| {
                let core = mmproj_core(name);
                core == variant || core.ends_with(&format!("-{}", variant))
            })
            .collect();
        if matches.len() == 1 {
            return Some(matches[0].clone());
        }
    }
    None
}

/// Все основные модели `.gguf` в папке (любые имена) с подобранным mmproj.
/// Сортировка по имени файла. mmproj без основной модели в список не попадает.
pub(crate) fn scan_tts_pairs(dir: &Path) -> Vec<InstalledTtsPair> {
    let files = nonempty_gguf_files(dir);
    let mmprojs: Vec<(String, u64)> = files
        .iter()
        .filter(|(name, _)| is_mmproj_name(name))
        .cloned()
        .collect();
    files
        .into_iter()
        .filter(|(name, _)| !is_mmproj_name(name))
        .map(|(filename, main_bytes)| {
            let matched = match_mmproj(&filename, &mmprojs);
            let (mmproj_filename, mmproj_bytes) = match matched {
                Some((name, bytes)) => (Some(name), bytes),
                None => (None, 0),
            };
            InstalledTtsPair {
                filename,
                mmproj_filename,
                main_bytes,
                mmproj_bytes,
            }
        })
        .collect()
}

fn check_tts_model_filename(filename: &str) -> Result<(), String> {
    if filename.is_empty()
        || !is_gguf_name(filename)
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
    {
        return Err(format!("недопустимое имя модели TTS: {}", filename));
    }
    Ok(())
}

/// Папка движка llama.cpp в `app_data/bin`.
pub fn llama_tts_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(bin_dir(app)?.join(format!("llama-{}", LLAMA_TAG)))
}

pub fn llama_tts_bin(dir: &Path) -> PathBuf {
    dir.join(exe_name("llama-tts"))
}

/// Запуск `llama-tts --version` из папки движка (там же dylib-ы): на macOS `@rpath`
/// ищет библиотеки по `DYLD_LIBRARY_PATH`/cwd. Успех — код 0 и непустая версия.
pub fn llama_tts_version(bin: &Path) -> Result<String, String> {
    let dir = bin.parent().unwrap_or_else(|| Path::new("."));
    let mut cmd = Command::new(bin);
    cmd.arg("--version").current_dir(dir);
    #[cfg(target_os = "macos")]
    cmd.env("DYLD_LIBRARY_PATH", dir);
    #[cfg(target_os = "linux")]
    cmd.env("LD_LIBRARY_PATH", dir);
    let out = cmd
        .hide_console()
        .output()
        .map_err(|e| format!("llama-tts не запускается: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "llama-tts --version: код {}",
            out.status.code().unwrap_or(-1)
        ));
    }
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let line = text
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .to_string();
    if line.is_empty() {
        return Err("llama-tts не сообщил версию".into());
    }
    Ok(line.chars().take(120).collect())
}

/// Ассет релиза llama.cpp под текущую ОС/арх: (имя файла, tar.gz или zip).
fn llama_asset() -> Option<(String, bool)> {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    match (os, arch) {
        ("macos", "aarch64") => Some((format!("llama-{}-bin-macos-arm64.tar.gz", LLAMA_TAG), true)),
        ("macos", "x86_64") => Some((format!("llama-{}-bin-macos-x64.tar.gz", LLAMA_TAG), true)),
        ("linux", "aarch64") => Some((format!("llama-{}-bin-ubuntu-arm64.tar.gz", LLAMA_TAG), true)),
        ("linux", "x86_64") => Some((format!("llama-{}-bin-ubuntu-x64.tar.gz", LLAMA_TAG), true)),
        ("windows", "x86_64") => Some((format!("llama-{}-bin-win-cpu-x64.zip", LLAMA_TAG), false)),
        ("windows", "aarch64") => Some((format!("llama-{}-bin-win-cpu-arm64.zip", LLAMA_TAG), false)),
        _ => None,
    }
}

/// Все обычные файлы в папке — с правом запуска (dylib-ы и бинарники архива).
#[cfg(unix)]
fn make_tree_executable(root: &Path) -> Result<(), String> {
    for entry in std::fs::read_dir(root).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let ft = entry.file_type().map_err(|e| e.to_string())?;
        if ft.is_dir() {
            make_tree_executable(&path)?;
        } else if ft.is_file() {
            set_executable(&path)?;
        }
    }
    Ok(())
}

#[cfg(not(unix))]
fn make_tree_executable(_root: &Path) -> Result<(), String> {
    Ok(())
}

/// Распаковать архив llama.cpp во временную папку, поднять верхний каталог (`llama-b13171/`)
/// как содержимое `final_dir`. В архиве есть symlink-и dylib-ов — их сохраняет tar/zip.
fn install_llama_archive(archive: &Path, is_tar_gz: bool, final_dir: &Path) -> Result<(), String> {
    let parent = final_dir
        .parent()
        .ok_or_else(|| "у папки движка нет родителя".to_string())?;
    let stage = parent.join(format!(".llama-install-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&stage);
    std::fs::create_dir_all(&stage).map_err(|e| format!("папка распаковки: {}", e))?;

    let extract_result = (|| -> Result<(), String> {
        if is_tar_gz {
            let file = std::fs::File::open(archive).map_err(|e| e.to_string())?;
            let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
            tar.unpack(&stage)
                .map_err(|e| format!("распаковка tar.gz: {}", e))?;
        } else {
            let file = std::fs::File::open(archive).map_err(|e| e.to_string())?;
            let mut zip =
                zip::ZipArchive::new(std::io::BufReader::new(file)).map_err(|e| e.to_string())?;
            const MAX_FILE: u64 = 4 * 1024 * 1024 * 1024;
            for i in 0..zip.len() {
                let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
                let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
                    return Err("в zip недопустимый путь".into());
                };
                if entry.is_dir() {
                    std::fs::create_dir_all(stage.join(&rel)).map_err(|e| e.to_string())?;
                    continue;
                }
                let dest = stage.join(&rel);
                if let Some(p) = dest.parent() {
                    std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
                }
                let mut out = std::fs::File::create(&dest).map_err(|e| e.to_string())?;
                let written = std::io::copy(
                    &mut std::io::Read::take(&mut entry, MAX_FILE + 1),
                    &mut out,
                )
                .map_err(|e| e.to_string())?;
                if written > MAX_FILE {
                    return Err(format!("файл {} в архиве слишком большой", rel.display()));
                }
            }
        }
        Ok(())
    })();

    if let Err(e) = extract_result {
        let _ = std::fs::remove_dir_all(&stage);
        return Err(e);
    }

    // Верхний каталог архива (llama-b13171/) — если он один, поднимаем его содержимое.
    let mut entries: Vec<PathBuf> = std::fs::read_dir(&stage)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .collect();
    let root = if entries.len() == 1 && entries[0].is_dir() {
        entries.remove(0)
    } else {
        stage.clone()
    };

    if final_dir.exists() {
        std::fs::remove_dir_all(final_dir)
            .map_err(|e| format!("удаление старого движка: {}", e))?;
    }
    std::fs::rename(&root, final_dir)
        .map_err(|e| format!("перенос движка в {}: {}", final_dir.display(), e))?;
    let _ = std::fs::remove_dir_all(&stage);

    make_tree_executable(final_dir)?;

    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("xattr")
            .arg("-dr")
            .arg("com.apple.quarantine")
            .arg(final_dir)
            .status();
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn deps_tts_engine_status(app: tauri::AppHandle) -> Result<TtsEngineStatus, String> {
    let dir = llama_tts_dir(&app)?;
    let bin = llama_tts_bin(&dir);
    if !bin.is_file() {
        return Ok(TtsEngineStatus {
            installed: false,
            version: None,
            path: None,
        });
    }
    match llama_tts_version(&bin) {
        Ok(version) => Ok(TtsEngineStatus {
            installed: true,
            version: Some(version),
            path: Some(bin.to_string_lossy().to_string()),
        }),
        Err(_) => Ok(TtsEngineStatus {
            installed: false,
            version: None,
            path: None,
        }),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn deps_download_tts_engine(app: tauri::AppHandle) -> Result<TtsEngineStatus, String> {
    let (asset, is_tar_gz) = llama_asset().ok_or_else(|| {
        format!(
            "нет сборки llama.cpp под эту ОС/арх ({}/{})",
            std::env::consts::OS,
            std::env::consts::ARCH
        )
    })?;
    let _guard = begin_download("tts-engine")?;
    let url = format!(
        "https://github.com/ggml-org/llama.cpp/releases/download/{}/{}",
        LLAMA_TAG, asset
    );
    let archive = std::env::temp_dir().join(&asset);
    emit_progress(
        &app,
        "tts-engine",
        "download",
        &format!("⬇️ {}", asset),
        0,
        None,
    );
    if let Err(e) = download_to(&app, &url, &archive, "tts-engine", &format!("⬇️ {}", asset)).await {
        if is_download_cancelled(&e) {
            return Err(e);
        }
        emit_progress(&app, "tts-engine", "error", &e, 0, None);
        return Err(e);
    }

    emit_progress(
        &app,
        "tts-engine",
        "extract",
        "Распаковка llama.cpp…",
        0,
        None,
    );
    let final_dir = llama_tts_dir(&app)?;
    let archive_for_job = archive.clone();
    let final_for_job = final_dir.clone();
    let res = match tokio::task::spawn_blocking(move || {
        install_llama_archive(&archive_for_job, is_tar_gz, &final_for_job)
    })
    .await
    {
        Ok(res) => res,
        Err(e) => {
            let msg = format!("распаковка llama.cpp: {}", e);
            emit_progress(&app, "tts-engine", "error", &msg, 0, None);
            return Err(msg);
        }
    };
    let _ = std::fs::remove_file(&archive);
    if let Err(e) = res {
        emit_progress(&app, "tts-engine", "error", &e, 0, None);
        return Err(e);
    }

    let status = deps_tts_engine_status(app.clone())?;
    if status.installed {
        emit_progress(
            &app,
            "tts-engine",
            "done",
            &format!(
                "✅ {}",
                status.version.clone().unwrap_or_else(|| "llama.cpp".into())
            ),
            1,
            Some(1),
        );
    } else {
        emit_progress(
            &app,
            "tts-engine",
            "error",
            "llama-tts установлен, но не запускается",
            0,
            None,
        );
    }
    Ok(status)
}

#[tauri::command]
#[specta::specta]
pub fn deps_tts_models_dir(app: tauri::AppHandle) -> Result<String, String> {
    Ok(tts_models_dir(&app)?.to_string_lossy().to_string())
}

/// Число полных пар «основная модель + mmproj» в папке моделей TTS (для паспорта).
/// Считаются любые имена файлов, не только каталог: папка — источник правды.
pub fn count_tts_pairs(dir: &Path) -> u32 {
    scan_tts_pairs(dir)
        .iter()
        .filter(|p| p.mmproj_filename.is_some())
        .count() as u32
}

#[tauri::command]
#[specta::specta]
pub fn deps_list_tts_models(
    app: tauri::AppHandle,
    dir: Option<String>,
) -> Result<Vec<TtsModel>, String> {
    let dir = target_tts_models_dir(&app, dir)?;
    let scanned = scan_tts_pairs(&dir);
    let mut out: Vec<TtsModel> = Vec::new();

    for s in TTS_MODEL_SPECS.iter() {
        let hit = scanned.iter().find(|p| p.filename == s.filename);
        let downloaded = hit.map(|p| p.mmproj_filename.is_some()).unwrap_or(false);
        out.push(TtsModel {
            name: s.name.to_string(),
            filename: s.filename.to_string(),
            mmproj_filename: hit
                .and_then(|p| p.mmproj_filename.clone())
                .unwrap_or_else(|| s.mmproj_filename.to_string()),
            size_bytes: s.main_bytes + s.mmproj_bytes,
            size_label: human_size(s.main_bytes + s.mmproj_bytes),
            downloaded,
            recommended: s.recommended,
            known: true,
            partial: hit.is_some() && !downloaded,
        });
    }

    for p in scanned
        .iter()
        .filter(|p| !TTS_MODEL_SPECS.iter().any(|s| s.filename == p.filename))
    {
        let bytes = p.main_bytes + p.mmproj_bytes;
        out.push(TtsModel {
            name: p.filename.clone(),
            filename: p.filename.clone(),
            mmproj_filename: p
                .mmproj_filename
                .clone()
                .unwrap_or_else(|| format!("mmproj-{}", p.filename)),
            size_bytes: bytes,
            size_label: human_size(bytes),
            downloaded: p.mmproj_filename.is_some(),
            recommended: false,
            known: false,
            partial: p.mmproj_filename.is_none(),
        });
    }

    Ok(out)
}

/// Список установленных в папке основных моделей TTS (любые имена) с парным mmproj.
/// Его же использует словарь `ttsModels` плагинов и исполнение `voiceScenario`.
#[tauri::command]
#[specta::specta]
pub fn deps_tts_installed_models(
    app: tauri::AppHandle,
    dir: Option<String>,
) -> Result<Vec<TtsInstalledModel>, String> {
    let dir = target_tts_models_dir(&app, dir)?;
    Ok(scan_tts_pairs(&dir)
        .into_iter()
        .map(|p| TtsInstalledModel {
            filename: p.filename,
            mmproj_filename: p.mmproj_filename,
        })
        .collect())
}

#[tauri::command]
#[specta::specta]
pub async fn deps_download_tts_model(
    app: tauri::AppHandle,
    filename: String,
    dir: Option<String>,
) -> Result<String, String> {
    // Имя приходит с фронта: берём пару только из каталога, а не склеиваем URL из строки.
    let spec = TTS_MODEL_SPECS
        .iter()
        .find(|s| s.filename == filename)
        .ok_or_else(|| format!("неизвестная модель TTS: {}", filename))?;
    let _guard = begin_download(&filename)?;
    let dir = target_tts_models_dir(&app, dir)?;

    // Будущие файлы пары: только чего ещё нет на диске. Прогресс считаем от общего
    // размера пары, чтобы полоса не прыгала назад при переходе от модели к mmproj.
    let files = [
        (spec.filename, spec.main_bytes, "модель"),
        (spec.mmproj_filename, spec.mmproj_bytes, "mmproj"),
    ];
    let mut missing: Vec<(&str, u64, &str)> = Vec::new();
    for (file, bytes, what) in files {
        let dest = dir.join(file);
        if !dest.metadata().map(|m| m.len() > 0).unwrap_or(false) {
            missing.push((file, bytes, what));
        }
    }
    let combined_total: u64 = missing.iter().map(|(_, bytes, _)| *bytes).sum();
    let mut offset: u64 = 0;

    for (file, bytes, what) in missing {
        if is_cancelled(&filename) {
            return Err(cancelled_error(&app, &filename));
        }
        let dest = dir.join(file);
        let mut last_err = String::new();
        let mut ok = false;
        for base in TTS_REPO_BASE {
            let url = format!("{}/{}", base, file);
            match download_to_with_progress(
                &app,
                &url,
                &dest,
                &filename,
                &format!("⬇️ {} ({})", file, what),
                offset,
                Some(combined_total),
            )
            .await
            {
                Ok(()) => {
                    ok = true;
                    break;
                }
                Err(e) => {
                    if is_download_cancelled(&e) {
                        return Err(e);
                    }
                    last_err = format!("{} → {}", url, e);
                }
            }
        }
        if !ok {
            let msg = format!("не удалось скачать {}: {}", file, last_err);
            emit_progress(&app, &filename, "error", &msg, offset, Some(combined_total));
            return Err(msg);
        }
        offset += bytes;
    }

    let model_path = dir.join(spec.filename);
    emit_progress(
        &app,
        &filename,
        "done",
        &format!("✅ {}", spec.name),
        1,
        Some(1),
    );
    Ok(model_path.to_string_lossy().to_string())
}

/// Удаляет основную модель TTS (каталога или найденную в папке) и её `.part`; парный
/// mmproj удаляется, только если его не использует другая оставшаяся модель (иначе Q4_K_M
/// уносил бы общий mmproj Q8_0 у установленной Q8_0).
#[tauri::command]
#[specta::specta]
pub fn deps_delete_tts_model(
    app: tauri::AppHandle,
    filename: String,
    dir: Option<String>,
) -> Result<(), String> {
    check_tts_model_filename(&filename)?;
    if is_mmproj_name(&filename) {
        return Err(format!(
            "нельзя удалить mmproj отдельно — выберите основную модель: {}",
            filename
        ));
    }
    let dir = target_tts_models_dir(&app, dir)?;
    let scanned = scan_tts_pairs(&dir);
    let mmproj = scanned
        .iter()
        .find(|p| p.filename == filename)
        .and_then(|p| p.mmproj_filename.clone())
        .or_else(|| {
            TTS_MODEL_SPECS
                .iter()
                .find(|s| s.filename == filename)
                .map(|s| s.mmproj_filename.to_string())
        });

    let remove = |name: &str| -> Result<(), String> {
        let path = dir.join(name);
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| format!("удаление {}: {}", name, e))?;
        }
        let _ = std::fs::remove_file(dir.join(format!("{}.part", name)));
        Ok(())
    };
    remove(&filename)?;
    if let Some(mmproj) = mmproj {
        let still_used = scan_tts_pairs(&dir)
            .iter()
            .any(|p| p.mmproj_filename.as_deref() == Some(mmproj.as_str()));
        if !still_used {
            remove(&mmproj)?;
        }
    }
    Ok(())
}

// ==================== Локальный telegram-bot-api server ====================

/// Имя ассета бинаря под текущую ОС/арх (совпадает с именами в CI tg-bot-api-builds).
fn tg_server_asset() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => Some("telegram-bot-api-macos-arm64"),
        ("macos", _) => Some("telegram-bot-api-macos-x86_64"),
        ("windows", _) => Some("telegram-bot-api-windows-x86_64.exe"),
        _ => None,
    }
}

/// Релиз с собранными бинарями telegram-bot-api (CI-репо tg-bot-api-builds, тег latest).
const TG_SERVER_RELEASE_BASE: &str =
    "https://github.com/alexIV-0/tg-bot-api-builds/releases/download/latest";

/// Скачивает бинарь telegram-bot-api под текущую ОС из фиксированного релиза в app_data/bin,
/// ставит +x и снимает карантин на macOS. Возвращает путь к бинарю.
#[tauri::command]
#[specta::specta]
pub async fn deps_download_tg_server(app: tauri::AppHandle) -> Result<String, String> {
    let asset = tg_server_asset().ok_or_else(|| {
        format!(
            "нет сборки telegram-bot-api под эту ОС ({}/{})",
            std::env::consts::OS,
            std::env::consts::ARCH
        )
    })?;
    let _guard = begin_download("tgserver")?;
    let url = format!("{}/{}", TG_SERVER_RELEASE_BASE, asset);
    let dest = bin_dir(&app)?.join(asset);

    if let Err(e) = download_to(&app, &url, &dest, "tgserver", "telegram-bot-api").await {
        if !is_download_cancelled(&e) {
            emit_progress(&app, "tgserver", "error", &e, 0, None);
        }
        return Err(e);
    }
    set_executable(&dest)?;

    // macOS: снять карантин, иначе Gatekeeper не даст запустить скачанный неподписанный бинарь.
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("xattr")
            .arg("-dr")
            .arg("com.apple.quarantine")
            .arg(&dest)
            .status();
    }

    emit_progress(&app, "tgserver", "done", "готово", 1, Some(1));
    Ok(dest.to_string_lossy().to_string())
}

// ==================== Шрифты (Google Fonts) ====================
//
// Запасной путь для «шрифта нет на этой машине»: качаем начертания семейства с
// Google Fonts в `app_data/fonts`. Только свободные шрифты — фирменного или
// платного там нет, такой кладётся в ту же папку руками.
//
// Формат отдаётся ПО USER-AGENT: современному клиенту прилетает woff2, который
// libass не читает, поэтому представляемся древним браузером и получаем ttf.

const GF_CSS2: &str = "https://fonts.googleapis.com/css2";

/// UA, которому Google Fonts отдаёт ttf (современному досталcя бы woff2).
const GF_UA: &str = "Mozilla/5.0 (Windows NT 6.1)";

/// Начертание семейства: имя файла (оно же `name` в списке шрифтов) и ссылка.
#[derive(Debug, PartialEq)]
struct GfFace {
    stem: String,
    url: String,
}

/// Имя семейства приходит от пользователя и становится частью URL и имени файла.
fn check_font_family(family: &str) -> Result<(), String> {
    let ok = !family.trim().is_empty()
        && family.len() <= 64
        && family
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == ' ' || c == '-');
    if !ok {
        return Err(format!(
            "недопустимое имя шрифта: «{}» (буквы, цифры, пробел и дефис)",
            family
        ));
    }
    Ok(())
}

/// Разбирает CSS от css2 в список начертаний.
///
/// Свой мини-парсер вместо regex: зависимости нет, а формат у Google жёсткий —
/// блоки `@font-face` с `font-style`, `font-weight` и `src: url(...)`. Имя файла
/// собираем человеческим («Roboto Bold Italic»), потому что `fonts_get_list`
/// показывает именно stem файла, и в панели настроек шрифт должен читаться.
fn parse_gf_css(css: &str, family: &str) -> Vec<GfFace> {
    let mut faces: Vec<GfFace> = Vec::new();

    for block in css.split("@font-face").skip(1) {
        let value = |prop: &str| -> Option<String> {
            let at = block.find(prop)?;
            let rest = &block[at + prop.len()..];
            let colon = rest.find(':')?;
            let end = rest.find(';')?;
            if colon > end {
                return None;
            }
            Some(rest[colon + 1..end].trim().to_string())
        };

        let url = match block.find("url(") {
            Some(at) => {
                let rest = &block[at + 4..];
                match rest.find(')') {
                    Some(end) => rest[..end].trim_matches(['\'', '"']).to_string(),
                    None => continue,
                }
            }
            None => continue,
        };
        // Берём только то, что понимает libass: woff2 из css2 приходит, если UA
        // не распознан как древний, и молча положить его в папку — хуже, чем не класть.
        let lower = url.to_lowercase();
        if !(lower.ends_with(".ttf") || lower.ends_with(".otf")) {
            continue;
        }

        let italic = value("font-style")
            .map(|v| v.contains("italic"))
            .unwrap_or(false);
        let weight = value("font-weight")
            .and_then(|v| {
                v.split_whitespace()
                    .last()
                    .and_then(|w| w.parse::<u32>().ok())
            })
            .unwrap_or(400);

        let mut stem = family.to_string();
        match weight {
            400 => {}
            700 => stem.push_str(" Bold"),
            w => stem.push_str(&format!(" {}", w)),
        }
        if italic {
            stem.push_str(" Italic");
        }

        let ext = if lower.ends_with(".otf") {
            "otf"
        } else {
            "ttf"
        };
        let stem = format!("{}|{}", stem, ext);
        if !faces.iter().any(|f| f.stem == stem) {
            faces.push(GfFace { stem, url });
        }
    }

    faces
}

/// Запрашивает css2 для семейства. `axes` — строка осей или пусто.
async fn fetch_gf_css(family: &str, axes: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .user_agent(GF_UA)
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;

    let family_param = if axes.is_empty() {
        family.replace(' ', "+")
    } else {
        format!("{}:{}", family.replace(' ', "+"), axes)
    };
    let url = format!("{}?family={}", GF_CSS2, family_param);

    let res = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("запрос к Google Fonts не удался: {}", e))?;
    if !res.status().is_success() {
        return Err(format!("Google Fonts ответил HTTP {}", res.status()));
    }
    res.text().await.map_err(|e| e.to_string())
}

/// Скачивает семейство с Google Fonts в `app_data/fonts`. Возвращает пути файлов.
///
/// Сначала просим четыре начертания (обычное/жирное/курсив/жирный курсив) — титры
/// пользуются всеми. Семейство без этих осей Google отвергает целиком, поэтому
/// на неудачу повторяем запрос без осей и берём что есть.
#[tauri::command]
#[specta::specta]
pub async fn deps_download_font(
    app: tauri::AppHandle,
    family: String,
) -> Result<Vec<String>, String> {
    let family = family.trim().to_string();
    check_font_family(&family)?;
    let _guard = begin_download("fonts")?;

    let dir = fonts_dir(&app)?;
    emit_progress(
        &app,
        "fonts",
        "download",
        &format!("⬇️ {}", family),
        0,
        None,
    );

    let css = match fetch_gf_css(&family, "ital,wght@0,400;0,700;1,400;1,700").await {
        Ok(css) => css,
        Err(_) => match fetch_gf_css(&family, "").await {
            Ok(css) => css,
            Err(e) => {
                emit_progress(&app, "fonts", "error", &e, 0, None);
                return Err(e);
            }
        },
    };

    let faces = parse_gf_css(&css, &family);
    if faces.is_empty() {
        let msg = format!(
            "«{}» на Google Fonts не найден (там только свободные шрифты) — положите файл в {}",
            family,
            dir.to_string_lossy()
        );
        emit_progress(&app, "fonts", "error", &msg, 0, None);
        return Err(msg);
    }

    let mut saved: Vec<String> = Vec::new();
    for face in &faces {
        if is_cancelled("fonts") {
            return Err(cancelled_error(&app, "fonts"));
        }
        let (stem, ext) = face
            .stem
            .split_once('|')
            .unwrap_or((face.stem.as_str(), "ttf"));
        let dest = dir.join(format!("{}.{}", stem, ext));
        if dest.exists() {
            saved.push(dest.to_string_lossy().to_string());
            continue;
        }
        if let Err(e) = download_to(&app, &face.url, &dest, "fonts", &format!("⬇️ {}", stem)).await {
            if !is_download_cancelled(&e) {
                emit_progress(&app, "fonts", "error", &e, 0, None);
            }
            return Err(e);
        }
        saved.push(dest.to_string_lossy().to_string());
    }

    emit_progress(
        &app,
        "fonts",
        "done",
        &format!("✅ {} ({} начертаний)", family, saved.len()),
        1,
        Some(1),
    );
    Ok(saved)
}

/// Путь к папке шрифтов — для кнопки «открыть папку» и текста ошибок.
#[tauri::command]
#[specta::specta]
pub fn deps_fonts_dir(app: tauri::AppHandle) -> Result<String, String> {
    Ok(fonts_dir(&app)?.to_string_lossy().to_string())
}

/// Имена файлов в папке шрифтов приложения (что уже скачано или положено руками).
#[tauri::command]
#[specta::specta]
pub fn deps_list_downloaded_fonts(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let dir = fonts_dir(&app)?;
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .filter(|n| !n.ends_with(".part"))
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    Ok(names)
}

/// Удаляет файл из папки шрифтов приложения (системные не трогаем — только свою папку).
#[tauri::command]
#[specta::specta]
pub fn deps_delete_font(app: tauri::AppHandle, filename: String) -> Result<(), String> {
    if filename.contains('/') || filename.contains('\\') || filename.contains("..") {
        return Err(format!("недопустимое имя файла: {}", filename));
    }
    let path = fonts_dir(&app)?.join(&filename);
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("удаление {}: {}", filename, e))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests_fonts {
    use super::{check_font_family, parse_gf_css};

    /// Ответ css2 в том виде, в каком его отдаёт Google древнему UA (ttf).
    const CSS: &str = r#"
@font-face {
  font-family: 'Roboto';
  font-style: normal;
  font-weight: 400;
  src: url(https://fonts.gstatic.com/s/roboto/v30/regular.ttf) format('truetype');
}
@font-face {
  font-family: 'Roboto';
  font-style: normal;
  font-weight: 700;
  src: url(https://fonts.gstatic.com/s/roboto/v30/bold.ttf) format('truetype');
}
@font-face {
  font-family: 'Roboto';
  font-style: italic;
  font-weight: 700;
  src: url(https://fonts.gstatic.com/s/roboto/v30/bolditalic.ttf) format('truetype');
}
"#;

    #[test]
    fn разбирает_начертания_с_человеческими_именами() {
        let faces = parse_gf_css(CSS, "Roboto");
        let stems: Vec<&str> = faces.iter().map(|f| f.stem.as_str()).collect();
        assert_eq!(
            stems,
            ["Roboto|ttf", "Roboto Bold|ttf", "Roboto Bold Italic|ttf"]
        );
        assert!(faces[0].url.ends_with("regular.ttf"));
    }

    /// woff2 libass не читает: молча положить его в папку хуже, чем не класть.
    #[test]
    fn woff2_отбрасывается() {
        let css = CSS.replace(".ttf)", ".woff2)");
        assert!(parse_gf_css(&css, "Roboto").is_empty());
    }

    #[test]
    fn имя_семейства_проверяется() {
        assert!(check_font_family("PT Sans").is_ok());
        for плохое in ["", "../../etc/passwd", "Roboto/../x", "Roboto;rm"] {
            assert!(check_font_family(плохое).is_err(), "пропущено: {}", плохое);
        }
    }
}
