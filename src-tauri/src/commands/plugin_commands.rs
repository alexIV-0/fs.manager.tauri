use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

// ==================== TYPES ====================

fn default_cost() -> String {
    "0".to_string()
}

fn default_cost_unit() -> String {
    "run".to_string()
}

/// Версии формата плагина, которые понимает программа. 1 — старый (`main` + `ui.json`),
/// 2 — переносимый (`run.js` + `node.json`, общий с сайтом: `kit/plugin/contract.ts`,
/// openspec/changes/add-portable-plugins). До 0.4 версия сверялась на равенство с 1.
pub const SUPPORTED_API_VERSIONS: &[i32] = &[1, 2];

/// Программа — dev-сборка (`npm run tauri:dev`, профиль cargo `dev`): тот же признак, что `is_dev`
/// у `PluginManagerState`. Номер версии отстаёт от кода dev-сборки: две первые цифры ставит
/// владелец, третью — только выпуск (`release.yml`), и номер приходит в рабочую ветку лишь вместе
/// с остальным из `main`. Сверять `minApp` с этим номером нечего — в dev проверка выключена
/// (`min_app_too_new`), в выпуске номер настоящий и проверка строгая.
pub(crate) const DEV_BUILD: bool = cfg!(debug_assertions);

/// Требует ли `minApp` программу новее, чем `app_version`. `dev` — программа dev-сборка
/// (`DEV_BUILD`): проверка выключена, считается, что программа новее любой `minApp`, — плагин
/// разработчика пишется под программу, которая выйдет следующим выпуском, а не под номер
/// dev-сборки. Битый `minApp` отвергается и в dev: это ошибка плагина, а не номера программы.
pub(crate) fn min_app_too_new(min_app: &str, app_version: &str, dev: bool) -> Result<bool, String> {
    let required = semver::Version::parse(min_app)
        .map_err(|e| format!("некорректный minApp {:?}: {}", min_app, e))?;
    if dev {
        return Ok(false);
    }
    let current = semver::Version::parse(app_version)
        .map_err(|e| format!("некорректная версия программы: {}", e))?;
    Ok(current < required)
}

/// Файлы сборки v2 (`PLUGIN_FILES` договора).
pub const V2_RUN_FILE: &str = "run.js";
pub const V2_NODE_FILE: &str = "node.json";
/// Слой сцены сборки v2 (add-chart-plugin).
pub const V2_LAYER_FILE: &str = "layer.js";
/// Сцена эфира сборки v2 — плагин «Сцена» (add-stream-runner).
pub const V2_SCENE_FILE: &str = "scene.js";

/// Необязательные файлы сборки v2 (`files` в plugin.json).
#[derive(Debug, Serialize, Deserialize, Clone, Default, specta::Type)]
pub struct PluginFilesV2 {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upgrade: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub graph: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<bool>,
    #[serde(rename = "windowCss", default, skip_serializing_if = "Option::is_none")]
    pub window_css: Option<bool>,
    /// Слой сцены `layer.js` (add-chart-plugin): плагин-слой рисует кадр по времени.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<bool>,
    /// Сцена эфира `scene.js` (add-stream-runner): собирает кадр и звук эфира из слоёв.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scene: Option<bool>,
}

/// Манифест плагина. Один тип на оба формата: у v2 (`PluginManifestV2` договора) нет
/// `main`, `ui`, `type`, `external` — их подставляет `normalize_manifest` при загрузке,
/// чтобы остальной код менеджера и фронта не различал форматы.
#[derive(Debug, Serialize, Deserialize, Clone, specta::Type)]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub version: String,
    #[serde(rename = "apiVersion")]
    pub api_version: i32,
    #[serde(rename = "type", default)]
    pub plugin_type: Vec<String>,
    #[serde(default)]
    pub main: String,
    #[serde(default)]
    pub ui: Option<serde_json::Value>,
    #[serde(default)]
    pub external: Vec<String>,
    // ── Формат v2 ───────────────────────────────────────────────────────────
    /// Где сборка может выполняться: `machine`, `site`. Машина грузит только с `machine`.
    #[serde(default)]
    pub hosts: Vec<String>,
    /// На каких системах: `mac`, `win`, `linux`. Нет — на любых.
    #[serde(default)]
    pub platforms: Option<Vec<String>>,
    #[serde(default)]
    pub files: Option<PluginFilesV2>,
    #[serde(rename = "colorType", default)]
    pub color_type: Option<String>,
    #[serde(rename = "minApp", default)]
    pub min_app: Option<String>,
    /// Номер сборки и хеш содержимого — ставят сборщик и каталог (add-plugin-catalog).
    #[serde(default)]
    pub build: Option<u32>,
    #[serde(default)]
    pub hash: Option<String>,
    // Централизованная цена ноды. Хранится в plugin.json, редактируется в Settings → Plugins,
    // подтягивается во все флоу через syncCostsFromManifest. Старые plugin.json без этих полей
    // получают дефолты (serde(default)).
    #[serde(default = "default_cost")]
    pub cost: String,
    #[serde(rename = "costUnit", default = "default_cost_unit")]
    pub cost_unit: String,
    // Ресурсный пул (local/online/ffmpeg/helpers). Если не задан — фронт берёт дефолт
    // по colorType. Прокидывается в processItem для резолва семафора пула.
    #[serde(rename = "resourcePool", default)]
    pub resource_pool: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, specta::Type)]
pub struct PluginInfo {
    pub id: String,
    pub version: String,
    pub name: String,
    pub description: String,
    #[serde(rename = "type")]
    pub plugin_type: Vec<String>,
    #[serde(rename = "hasUI")]
    pub has_ui: bool,
    pub path: String,
    pub manifest: PluginManifest,
    #[serde(rename = "uiType")]
    pub ui_type: Option<String>,
    // Дублируем cost/costUnit на верхний уровень, чтобы фронтенд читал их напрямую
    // (plugin_store строит PluginItem из этих полей), а не лез в manifest.
    pub cost: String,
    #[serde(rename = "costUnit")]
    pub cost_unit: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, specta::Type)]
pub struct PluginUINode {
    pub id: String,
    #[serde(rename = "type")]
    pub node_type: String,
    pub position: serde_json::Value,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub plugin_id: Option<String>,
    #[serde(default)]
    pub plugin_version: Option<String>,
    #[serde(default)]
    pub plugin_path: Option<String>,
    #[serde(default)]
    pub plugin_name: Option<String>,
    #[serde(default)]
    pub ui_type: Option<String>,
    pub data: serde_json::Value,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LoadedPlugin {
    pub key: String,
    pub id: String,
    pub version: String,
    pub manifest: PluginManifest,
    pub path: String,
}

// ==================== PLUGIN MANAGER STATE ====================

pub struct PluginManagerState {
    pub plugins: HashMap<String, LoadedPlugin>,
    pub plugins_path: PathBuf,
    pub is_dev: bool,
    /// Допустимые `apiVersion` плагинов (`SUPPORTED_API_VERSIONS`).
    pub api_versions: &'static [i32],
}

impl PluginManagerState {
    pub fn new(is_dev: bool, app_data_dir: PathBuf) -> Self {
        let plugins_path = if is_dev {
            // В dev режиме - distr-plugins в корне проекта
            // current_dir() указывает на src-tauri/, поднимаемся на уровень выше
            std::env::current_dir()
                .unwrap_or(app_data_dir.clone())
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or(app_data_dir.clone())
                .join("distr-plugins")
        } else {
            app_data_dir.join("plugins")
        };

        Self {
            plugins: HashMap::new(),
            plugins_path,
            is_dev,
            api_versions: SUPPORTED_API_VERSIONS,
        }
    }
}

// ==================== INITIALIZATION ====================

#[tauri::command]
#[specta::specta]
#[allow(unused_variables)]
pub fn plugin_manager_init(
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
    catalog: tauri::State<'_, std::sync::Mutex<super::plugin_catalog::PluginCatalogState>>,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    // Загружаем все плагины
    {
        let state_guard = state.lock().map_err(|e| e.to_string())?;

        // Защита от повторной инициализации: если плагины уже загружены —
        // выходим молча. Иначе при открытии каждого окна (main/nodeWin/preview/log)
        // мы бы перечитывали все плагины и спамили в консоль.
        if !state_guard.plugins.is_empty() {
            return Ok(true);
        }

        let plugins_path = state_guard.plugins_path.clone();
        let is_dev = state_guard.is_dev;

        println!("[PluginManager] ========== INIT ==========");
        println!("[PluginManager] is_dev: {}", is_dev);
        println!("[PluginManager] plugins_path: {}", plugins_path.display());
        println!(
            "[PluginManager] plugins_path exists: {}",
            plugins_path.exists()
        );

        drop(state_guard);

        // Создаём директорию плагинов (зависит от режима)
        if is_dev {
            // В dev режиме - distr-plugins в корне проекта
            if !plugins_path.exists() {
                fs::create_dir_all(&plugins_path).map_err(|e| e.to_string())?;
                println!(
                    "[PluginManager] Created dev plugins dir: {}",
                    plugins_path.display()
                );
            }
            // Листинг директории
            if let Ok(entries) = fs::read_dir(&plugins_path) {
                for entry in entries {
                    if let Ok(e) = entry {
                        println!("[PluginManager] Found: {:?}", e.file_name());
                    }
                }
            }
        } else {
            // В prod режиме - app_data/plugins
            fs::create_dir_all(&plugins_path).map_err(|e| e.to_string())?;
        }

        // Замки: каталог, затем менеджер — тот же порядок, что у витка каталога.
        let mut catalog_guard = catalog.lock().map_err(|e| e.to_string())?;
        let mut state_guard = state.lock().map_err(|e| e.to_string())?;
        println!("[PluginManager] Calling reload_plugins...");
        reload_plugins(&mut state_guard, &mut catalog_guard)?;
        println!(
            "[PluginManager] Total loaded plugins: {}",
            state_guard.plugins.len()
        );
        println!("[PluginManager] ========== END INIT ==========");
    }

    Ok(true)
}

/// Список плагинов заново: сначала то, что выбирает resolver каталога для каждой
/// известной линии (ручная → dev → системная → current → starter → прошлый набор → 0.3), затем
/// остальные папки установки как раньше. Так окна видят ровно ту сборку, на которой
/// нода выполнится, а системные и стартовые плагины из ресурсов бандла — в общем
/// списке рядом с установленными. Порядок замков у вызывающих: каталог, затем менеджер.
pub(crate) fn reload_plugins(
    state: &mut PluginManagerState,
    catalog: &mut super::plugin_catalog::PluginCatalogState,
) -> Result<(), String> {
    let plugins_path = state.plugins_path.clone();
    if !plugins_path.exists() {
        fs::create_dir_all(&plugins_path).map_err(|e| e.to_string())?;
    }
    state.plugins.clear();
    let api_versions = state.api_versions;
    for resolution in catalog.effective_plugins(state.is_dev, &plugins_path) {
        let path = PathBuf::from(&resolution.path);
        let folder = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        if let Err(e) = load_plugin_internal(state, &path, &folder, api_versions) {
            eprintln!(
                "[PluginManager] {} ({}): {}",
                resolution.key, resolution.source, e
            );
        }
    }
    load_all_plugins(state, &plugins_path, api_versions)
}

/// Остальные папки установки по старому правилу (ключ `id@version` из plugin.json,
/// первый выигрывает). Каталожные сборки `<id>@<линия>.<сборка>` сюда не попадают:
/// их выбирает только resolver — по подписи, хешу и текущему набору.
pub(crate) fn load_all_plugins(
    state: &mut PluginManagerState,
    plugins_path: &PathBuf,
    api_versions: &[i32],
) -> Result<(), String> {
    if !plugins_path.exists() {
        fs::create_dir_all(plugins_path).map_err(|e| e.to_string())?;
        return Ok(());
    }

    let entries = fs::read_dir(plugins_path).map_err(|e| e.to_string())?;

    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();

        if !path.is_dir() {
            continue;
        }

        let folder_name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();

        // Пропускаем скрытые и системные файлы
        if folder_name.starts_with('.') || !folder_name.contains('@') {
            continue;
        }
        if super::plugin_catalog::is_catalog_build_dir(&path, &folder_name) {
            continue;
        }

        match load_plugin_internal(state, &path, &folder_name, api_versions) {
            Ok(_) => println!("[PluginManager] Loaded {}", folder_name),
            Err(e) => eprintln!("[PluginManager] Failed to load {}: {}", folder_name, e),
        }
    }

    Ok(())
}

/// Система, на которой работает программа, в словаре `platforms` договора.
pub(crate) fn current_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "mac"
    } else if cfg!(target_os = "windows") {
        "win"
    } else {
        "linux"
    }
}

/// Разбор plugin.json любого формата: проверка версии, хозяев и системы, подстановка
/// полей v2. Общий для загрузки с диска и установки из архива — правила одни.
pub(crate) fn parse_manifest(
    manifest_str: &str,
    api_versions: &[i32],
) -> Result<PluginManifest, String> {
    let mut manifest: PluginManifest =
        serde_json::from_str(manifest_str).map_err(|e| e.to_string())?;
    check_manifest(&manifest, api_versions, current_platform(), DEV_BUILD)?;
    normalize_manifest(&mut manifest);
    Ok(manifest)
}

/// Можно ли грузить сборку на этой машине. `platform` и `dev` — параметрами, ради тестов.
fn check_manifest(
    manifest: &PluginManifest,
    api_versions: &[i32],
    platform: &str,
    dev: bool,
) -> Result<(), String> {
    if !api_versions.contains(&manifest.api_version) {
        return Err(format!(
            "API version mismatch: plugin={}, app поддерживает {:?}",
            manifest.api_version, api_versions
        ));
    }
    if let Some(min_app) = manifest.min_app.as_deref() {
        if min_app_too_new(min_app, env!("CARGO_PKG_VERSION"), dev)? {
            return Err(format!(
                "сборка {}@{} требует программу minApp={}, установлена {} — обновите программу",
                manifest.id,
                manifest.version,
                min_app,
                env!("CARGO_PKG_VERSION")
            ));
        }
    }
    if manifest.api_version >= 2 && !manifest.hosts.iter().any(|h| h == "machine") {
        return Err(format!(
            "сборка {}@{} выполняется только на {:?} — не на машине",
            manifest.id, manifest.version, manifest.hosts
        ));
    }
    if let Some(platforms) = &manifest.platforms {
        if !platforms.is_empty() && !platforms.iter().any(|p| p == platform) {
            return Err(format!(
                "сборка {}@{} для систем {:?}, а программа работает на «{}»",
                manifest.id, manifest.version, platforms, platform
            ));
        }
    }
    Ok(())
}

/// У сборки v2 нет `main`, `ui`, `type` в старом виде: точка входа — `run.js`, описание
/// ноды — `node.json`, плагин — нода обработки. Подставляем, чтобы проверки «есть ли
/// точка входа» и «есть ли UI» и фронтовые фильтры по `type` работали без развилок.
fn normalize_manifest(manifest: &mut PluginManifest) {
    if manifest.api_version < 2 {
        return;
    }
    if manifest.main.is_empty() {
        manifest.main = V2_RUN_FILE.to_string();
    }
    if manifest.ui.is_none() {
        manifest.ui = Some(serde_json::Value::String(V2_NODE_FILE.to_string()));
    }
    if manifest.plugin_type.is_empty() {
        manifest.plugin_type = vec!["nodeui".to_string(), "processing".to_string()];
    }
}

/// Сборка v2 без ноды: плагин-слой (add-chart-plugin, `layer.js`, `files.layer`) или плагин
/// «Сцена» (add-stream-runner, `scene.js`, `files.scene`) без `node.json`. Это не нода обработки:
/// UI ноды нет, тип — `layer` и/или `scene` (фронт показывает нодами только `nodeui`), точка
/// входа — `layer.js`, у одной сцены — `scene.js`. Грузит их скрытое окно эфира; здесь — только
/// не ломаться и не показывать их нодой. Решается по папке: в манифесте ноду не отличить от её
/// отсутствия.
pub(crate) fn apply_layer_only(manifest: &mut PluginManifest, has_node_file: bool) {
    let files = manifest.files.as_ref();
    let has_layer = files.and_then(|f| f.layer).unwrap_or(false);
    let has_scene = files.and_then(|f| f.scene).unwrap_or(false);
    if manifest.api_version < 2 || !(has_layer || has_scene) || has_node_file {
        return;
    }
    manifest.main = if has_layer { V2_LAYER_FILE } else { V2_SCENE_FILE }.to_string();
    manifest.ui = None;
    manifest.plugin_type = [(has_layer, "layer"), (has_scene, "scene")]
        .into_iter()
        .filter(|(has, _)| *has)
        .map(|(_, kind)| kind.to_string())
        .collect();
}

fn load_plugin_internal(
    state: &mut PluginManagerState,
    plugin_path: &PathBuf,
    folder_name: &str,
    api_versions: &[i32],
) -> Result<(), String> {
    let manifest_path = plugin_path.join("plugin.json");

    if !manifest_path.exists() {
        return Err(format!("plugin.json not found in {}", folder_name));
    }

    let manifest_str = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
    let mut manifest = parse_manifest(&manifest_str, api_versions)?;
    apply_layer_only(&mut manifest, plugin_path.join(V2_NODE_FILE).exists());

    if manifest.main.is_empty() {
        return Err(format!(
            "Plugin {}@{} has no \"main\" entry",
            manifest.id, manifest.version
        ));
    }

    let key = format!("{}@{}", manifest.id, manifest.version);

    if state.plugins.contains_key(&key) {
        return Ok(()); // Уже загружен
    }

    let entry_path = plugin_path.join(&manifest.main);
    if !entry_path.exists() {
        return Err(format!("Main file not found: {:?}", entry_path));
    }

    let plugin = LoadedPlugin {
        key: key.clone(),
        id: manifest.id.clone(),
        version: manifest.version.clone(),
        manifest: manifest.clone(),
        path: plugin_path.to_string_lossy().to_string(),
    };

    state.plugins.insert(key, plugin);

    Ok(())
}

/// Проверяет, что строка — ОДИН компонент пути, годный как имя папки плагина.
///
/// Имя папки плагина всегда имеет вид `<id>@<version>`, то есть ровно один компонент.
/// Но собиралось оно из строк, пришедших по IPC, и уходило в `plugins_path.join(...)`
/// без всякой проверки — в том числе в `plugin_manager_delete`, где дальше стоит
/// `fs::remove_dir_all`.
///
/// Произвольное удаление через это не выходит: `@` между id и версией всегда попадает
/// внутрь одного из компонентов и ломает traversal, так что понадобилась бы реально
/// существующая папка с `@` в имени. То есть подтверждённой уязвимости здесь нет.
/// Но непроверенная склейка пути, ведущая в рекурсивное удаление, — плохая ставка:
/// инвариант очевиден, а проверка стоит пять строк.
pub(crate) fn validate_path_component(value: &str, what: &str) -> Result<(), String> {
    if value.is_empty() {
        return Err(format!("{} пустой", what));
    }
    if value.contains('/') || value.contains('\\') {
        return Err(format!(
            "{} не может содержать разделители пути: {:?}",
            what, value
        ));
    }
    if value == ".." || value == "." {
        return Err(format!("{} недопустим: {:?}", what, value));
    }
    Ok(())
}

// ==================== LOAD SINGLE PLUGIN ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_load_plugin(
    folder_name: String,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<bool, String> {
    validate_path_component(&folder_name, "folder_name")?;

    let mut state = state.lock().map_err(|e| e.to_string())?;

    let plugin_path = state.plugins_path.join(&folder_name);

    if !plugin_path.exists() {
        return Err(format!("Plugin folder not found: {}", folder_name));
    }

    let api_versions = state.api_versions;
    load_plugin_internal(&mut state, &plugin_path, &folder_name, api_versions)?;

    Ok(true)
}

// ==================== UNLOAD PLUGIN ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_unload_plugin(
    plugin_id: String,
    version: String,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<bool, String> {
    let mut state = state.lock().map_err(|e| e.to_string())?;
    let key = format!("{}@{}", plugin_id, version);

    if state.plugins.remove(&key).is_some() {
        println!("[PluginManager] Unloaded {}", key);
        Ok(true)
    } else {
        Err(format!("Plugin not found: {}", key))
    }
}

// ==================== GET ALL PLUGINS INFO ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_get_all_plugins(
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<Vec<PluginInfo>, String> {
    let state = state.lock().map_err(|e| e.to_string())?;

    let info: Vec<PluginInfo> = state
        .plugins
        .values()
        .map(|plugin| PluginInfo {
            id: plugin.id.clone(),
            version: plugin.version.clone(),
            name: plugin.manifest.name.clone(),
            description: plugin.manifest.description.clone(),
            plugin_type: plugin.manifest.plugin_type.clone(),
            has_ui: plugin
                .manifest
                .ui
                .as_ref()
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false),
            path: plugin.path.clone(),
            manifest: plugin.manifest.clone(),
            ui_type: None,
            cost: plugin.manifest.cost.clone(),
            cost_unit: plugin.manifest.cost_unit.clone(),
        })
        .collect();

    Ok(info)
}

// ==================== GET PLUGINS BY TYPE ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_get_plugins_by_type(
    plugin_type: String,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<Vec<PluginInfo>, String> {
    let all = plugin_manager_get_all_plugins(state)?;

    Ok(all
        .into_iter()
        .filter(|p| p.plugin_type.contains(&plugin_type))
        .collect())
}

// ==================== GET PLUGIN ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_get_plugin(
    plugin_id: String,
    version: Option<String>,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<Option<PluginInfo>, String> {
    let state = state.lock().map_err(|e| e.to_string())?;

    let plugin = if let Some(ver) = version {
        let key = format!("{}@{}", plugin_id, ver);
        state.plugins.get(&key)
    } else {
        // Возвращаем последнюю версию
        let matches: Vec<&LoadedPlugin> = state
            .plugins
            .values()
            .filter(|p| p.id == plugin_id)
            .collect();

        if matches.is_empty() {
            None
        } else {
            let mut sorted = matches.clone();
            sorted.sort_by(|a, b| b.version.cmp(&a.version));
            sorted.first().copied()
        }
    };

    Ok(plugin.map(|p| PluginInfo {
        id: p.id.clone(),
        version: p.version.clone(),
        name: p.manifest.name.clone(),
        description: p.manifest.description.clone(),
        plugin_type: p.manifest.plugin_type.clone(),
        has_ui: p
            .manifest
            .ui
            .as_ref()
            .and_then(|v| v.as_str())
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false),
        path: p.path.clone(),
        manifest: p.manifest.clone(),
        ui_type: None,
        cost: p.manifest.cost.clone(),
        cost_unit: p.manifest.cost_unit.clone(),
    }))
}

// ==================== SET PLUGIN COST ====================

/// Записывает централизованную цену (cost/costUnit) в plugin.json плагина и обновляет
/// in-memory manifest. Вызывается из Settings → Plugins. Пишем именно в загруженный
/// plugin.json (plugin.path) — то, что читает менеджер; читаем JSON как Value и правим
/// только два поля, чтобы не потерять остальные/порядок ключей.
#[tauri::command]
#[specta::specta]
pub fn plugin_manager_set_cost(
    plugin_id: String,
    version: String,
    cost: String,
    cost_unit: String,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<bool, String> {
    let mut state = state.lock().map_err(|e| e.to_string())?;
    let key = format!("{}@{}", plugin_id, version);
    let plugin = state
        .plugins
        .get_mut(&key)
        .ok_or_else(|| format!("Plugin not found: {}", key))?;

    let manifest_path = Path::new(&plugin.path).join("plugin.json");
    let raw = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
    let mut json: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    if let Some(obj) = json.as_object_mut() {
        obj.insert("cost".to_string(), serde_json::Value::String(cost.clone()));
        obj.insert(
            "costUnit".to_string(),
            serde_json::Value::String(cost_unit.clone()),
        );
    } else {
        return Err(format!("plugin.json is not an object: {:?}", manifest_path));
    }

    let pretty = serde_json::to_string_pretty(&json).map_err(|e| e.to_string())?;
    super::fs_commands::write_atomic(&manifest_path, pretty.as_bytes())?;

    // Обновляем in-memory manifest, чтобы get_all_plugins/get_all_ui_nodes сразу
    // отдавали свежее значение без перезагрузки плагинов.
    plugin.manifest.cost = cost;
    plugin.manifest.cost_unit = cost_unit;

    Ok(true)
}

// ==================== UI-НОДА СБОРКИ V2 ====================

/// UI-нода сборки v2: `node.json` как есть в `data.node` с пометкой `data.apiVersion: 2`.
/// В свойства NODE_WIN его переводит TS (`src/Utils/pluginNodeV2.ts`) — разбор описания
/// в одном месте, общем с проверкой формата (`npm run plugins:check`). Цена и группа
/// кладутся рядом, как у v1 (`syncCostsFromManifest`, раскладка по группам).
fn v2_ui_node(plugin: &LoadedPlugin, node: serde_json::Value) -> PluginUINode {
    let color_type = node
        .get("colorType")
        .and_then(|c| c.as_str())
        .map(|s| s.to_string())
        .or_else(|| plugin.manifest.color_type.clone());
    let data = serde_json::json!({
        "apiVersion": plugin.manifest.api_version,
        "node": node,
        "colorType": color_type,
        "cost": plugin.manifest.cost,
        "costUnit": plugin.manifest.cost_unit,
    });
    PluginUINode {
        id: String::new(),
        node_type: plugin.manifest.id.clone(),
        position: serde_json::json!({"x": 0, "y": 0}),
        width: 320.0,
        height: 200.0,
        plugin_id: Some(plugin.id.clone()),
        plugin_version: Some(plugin.version.clone()),
        plugin_path: Some(plugin.path.clone()),
        plugin_name: Some(plugin.manifest.name.clone()),
        ui_type: color_type,
        data,
    }
}

// ==================== GET PLUGIN UI DATA ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_get_plugin_ui(
    plugin_id: String,
    version: String,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<Option<PluginUINode>, String> {
    let state = state.lock().map_err(|e| e.to_string())?;
    let key = format!("{}@{}", plugin_id, version);

    let plugin = state
        .plugins
        .get(&key)
        .ok_or_else(|| format!("Plugin not found: {}", key))?;

    let ui_file = plugin
        .manifest
        .ui
        .as_ref()
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty());

    if ui_file.is_none() {
        return Ok(None);
    }

    let ui_file = ui_file.unwrap();
    let ui_path = Path::new(&plugin.path).join(ui_file);

    if !ui_path.exists() {
        return Err(format!("UI file not found: {:?}", ui_path));
    }

    let raw = fs::read_to_string(&ui_path).map_err(|e| e.to_string())?;
    let ui_data: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    if plugin.manifest.api_version >= 2 {
        return Ok(Some(v2_ui_node(plugin, ui_data)));
    }

    // Извлекаем uiType из data.colorType
    let ui_type = ui_data
        .get("data")
        .and_then(|d| d.get("colorType"))
        .and_then(|c| c.as_str())
        .map(|s| s.to_string());

    Ok(Some(PluginUINode {
        id: ui_data
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        node_type: ui_data
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        position: ui_data
            .get("position")
            .cloned()
            .unwrap_or(serde_json::json!({"x": 0, "y": 0})),
        width: ui_data
            .get("width")
            .and_then(|v| v.as_f64())
            .unwrap_or(300.0),
        height: ui_data
            .get("height")
            .and_then(|v| v.as_f64())
            .unwrap_or(200.0),
        plugin_id: Some(plugin.id.clone()),
        plugin_version: Some(plugin.version.clone()),
        plugin_path: Some(plugin.path.clone()),
        plugin_name: Some(plugin.manifest.name.clone()),
        ui_type,
        data: ui_data
            .get("data")
            .cloned()
            .unwrap_or(serde_json::json!({})),
    }))
}

// ==================== GET ALL UI NODES ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_get_all_ui_nodes(
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<Vec<PluginUINode>, String> {
    let state = state.lock().map_err(|e| e.to_string())?;
    Ok(collect_ui_nodes(&state))
}

/// UI-ноды всех загруженных плагинов: v1 — `ui.json` как есть (тип ноды — его `type`,
/// у части старых линий он не равен id: `copyFile` 0.1 → `copyItem`), v2 — `node.json`
/// в `data.node`. Источник сборки (набор, starter, ручная, 0.3) на вид ноды не влияет:
/// v1-сборка из каталога даёт ту же ноду, что папка, оставшаяся от 0.3.
pub(crate) fn collect_ui_nodes(state: &PluginManagerState) -> Vec<PluginUINode> {
    let mut ui_nodes = Vec::new();

    for plugin in state.plugins.values() {
        let ui_file = plugin
            .manifest
            .ui
            .as_ref()
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty());

        if ui_file.is_none() {
            continue;
        }

        let ui_file = ui_file.unwrap();
        let ui_path = Path::new(&plugin.path).join(ui_file);

        if !ui_path.exists() {
            eprintln!(
                "[PluginManager] UI file not found for {}: {:?}",
                plugin.key, ui_path
            );
            continue;
        }

        match fs::read_to_string(&ui_path) {
            Ok(raw) => {
                match serde_json::from_str::<serde_json::Value>(&raw) {
                    Ok(ui_data) if plugin.manifest.api_version >= 2 => {
                        ui_nodes.push(v2_ui_node(plugin, ui_data));
                    }
                    Ok(ui_data) => {
                        let ui_type = ui_data
                            .get("data")
                            .and_then(|d| d.get("colorType"))
                            .and_then(|c| c.as_str())
                            .map(|s| s.to_string());

                        // Цена живёт в plugin.json, а не в ui.json. Прокидываем её в data,
                        // чтобы node-definitions несли cost/costUnit и syncCostsFromManifest
                        // мог перезаписать значения в нодах флоу актуальной ценой.
                        let mut node_data = ui_data
                            .get("data")
                            .cloned()
                            .unwrap_or(serde_json::json!({}));
                        if let Some(obj) = node_data.as_object_mut() {
                            obj.insert("cost".to_string(), serde_json::json!(plugin.manifest.cost));
                            obj.insert(
                                "costUnit".to_string(),
                                serde_json::json!(plugin.manifest.cost_unit),
                            );
                        }

                        ui_nodes.push(PluginUINode {
                            id: ui_data
                                .get("id")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            node_type: ui_data
                                .get("type")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            position: ui_data
                                .get("position")
                                .cloned()
                                .unwrap_or(serde_json::json!({"x": 0, "y": 0})),
                            width: ui_data
                                .get("width")
                                .and_then(|v| v.as_f64())
                                .unwrap_or(300.0),
                            height: ui_data
                                .get("height")
                                .and_then(|v| v.as_f64())
                                .unwrap_or(200.0),
                            plugin_id: Some(plugin.id.clone()),
                            plugin_version: Some(plugin.version.clone()),
                            plugin_path: Some(plugin.path.clone()),
                            plugin_name: Some(plugin.manifest.name.clone()),
                            ui_type,
                            data: node_data,
                        });
                    }
                    Err(e) => eprintln!(
                        "[PluginManager] Failed to parse UI data for {}: {}",
                        plugin.key, e
                    ),
                }
            }
            Err(e) => eprintln!(
                "[PluginManager] Failed to read UI file for {}: {}",
                plugin.key, e
            ),
        }
    }

    ui_nodes
}

// ==================== GET UI NODES (deprecated) ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_get_ui_nodes(
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<Vec<PluginUINode>, String> {
    eprintln!("[PluginManager] getUINodes() is deprecated, use getAllUINodes() instead");
    plugin_manager_get_all_ui_nodes(state)
}

// ==================== LIST PLUGINS ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_list(
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<Vec<serde_json::Value>, String> {
    let state = state.lock().map_err(|e| e.to_string())?;

    let list: Vec<serde_json::Value> = state
        .plugins
        .values()
        .map(|p| {
            serde_json::json!({
                "id": p.id,
                "version": p.version,
                "name": p.manifest.name,
                "description": p.manifest.description,
                "type": p.manifest.plugin_type,
            })
        })
        .collect();

    Ok(list)
}

// ==================== GET STATE ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_get_state(
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<serde_json::Value, String> {
    let state = state.lock().map_err(|e| e.to_string())?;

    let plugins_count = state.plugins.len();
    let ui_count = state
        .plugins
        .values()
        .filter(|p| {
            p.manifest
                .ui
                .as_ref()
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
        })
        .count();

    Ok(serde_json::json!({
        "initialized": true,
        "pluginsCount": plugins_count,
        "uiPluginsCount": ui_count,
        "pluginsPath": state.plugins_path.to_string_lossy().to_string(),
        "isDev": state.is_dev,
    }))
}

// ==================== CALL PLUGIN METHOD ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_call(
    plugin_id: String,
    version: String,
    method: String,
    args: Vec<serde_json::Value>,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<serde_json::Value, String> {
    let key = format!("{}@{}", plugin_id, version);

    let state = state.lock().map_err(|e| e.to_string())?;
    let plugin = state
        .plugins
        .get(&key)
        .ok_or_else(|| format!("Plugin not loaded: {}", key))?;

    // В Tauri мы не можем напрямую вызывать JS функции плагинов
    // Возвращаем информацию о том, что метод нужно вызвать через JS
    // Это будет обработано на стороне фронтенда

    eprintln!(
        "[PluginManager] Call method '{}' on {} - plugin processing requires JS runtime",
        method, key
    );

    Ok(serde_json::json!({
        "pluginId": plugin.id,
        "version": plugin.version,
        "method": method,
        "args": args,
        "pluginPath": plugin.path,
        "requiresJSRuntime": true,
    }))
}

// ==================== INSTALL PLUGIN FROM .fsmplug ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_install(
    file_path: String,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
    catalog: tauri::State<'_, std::sync::Mutex<super::plugin_catalog::PluginCatalogState>>,
    app: tauri::AppHandle,
) -> Result<PluginInfo, String> {
    println!("[PluginManager] Installing plugin from: {}", file_path);

    let path = Path::new(&file_path);
    if !path.exists() {
        return Err(format!("Plugin file not found: {}", file_path));
    }

    let zip_data = fs::read(path).map_err(|e| e.to_string())?;

    // Версия формата, хозяева и система — те же правила, что при загрузке с диска.
    let state_ref = state.lock().map_err(|e| e.to_string())?;
    let api_versions = state_ref.api_versions;
    let plugins_path = state_ref.plugins_path.clone();
    drop(state_ref);

    // Ручная установка — отдельный override `<id>@<линия>.dev` с пометкой «вручную»
    // (use-plugin-catalog, задача 5.4): перекрывает сборку набора той же линии до
    // явного снятия и не удаляется автоуборкой. Внутри — та же атомарная распаковка,
    // что у каталожной установки (задача 2.4): прерванная установка не оставляет
    // полусобранной папки.
    let (manifest, dest_path) =
        super::plugin_catalog::install_manual_archive(&zip_data, &plugins_path, api_versions)?;
    let folder_name = dest_path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();

    println!("[PluginManager] Extracted to: {:?}", dest_path);

    // Список заново: ручная сборка перекрывает линию (resolver ставит её первой),
    // поэтому запись `id@линия` теперь указывает на папку `.dev`. Раньше здесь
    // грузилась одна папка по правилу «первый выигрывает»: при уже загруженной
    // сборке набора той же линии ручная в список не попадала, а поиск по ключу
    // `.dev` возвращал «PluginInfo not found» при успешной установке.
    {
        let mut catalog_guard = catalog.lock().map_err(|e| e.to_string())?;
        let mut state_ref = state.lock().map_err(|e| e.to_string())?;
        reload_plugins(&mut state_ref, &mut catalog_guard)?;
    }

    // Ключ в карте плагинов — `id@линия` (version в plugin.json — линия).
    let info = plugin_manager_get_plugin(manifest.id, Some(manifest.version), state.clone())?;
    let info =
        info.ok_or_else(|| format!("PluginInfo not found after install: {}", folder_name))?;
    if Path::new(&info.path) != dest_path.as_path() {
        return Err(format!(
            "ручная сборка {} установлена, но линию выбирает {}",
            folder_name, info.path
        ));
    }
    // Успешная ручная установка — сигнал всем окнам обновить списки без
    // перезапуска (use-plugin-catalog, спека plugin-install). Частичных ручных
    // установок не бывает: ошибка выше прерывает функцию до эмита.
    {
        use tauri::Emitter;
        let _ = app.emit(
            "plugins-changed",
            serde_json::json!({ "source": "manual", "id": info.id, "version": info.version }),
        );
    }
    Ok(info)
}

/// Потолки на распаковку архива плагина.
///
/// Параметром, а не константой внутри: иначе проверку не проверить — тест на
/// настоящий предел потребовал бы собрать двухгигабайтный архив. Тесты подставляют
/// крошечные значения и убеждаются, что обе границы реально срабатывают.
pub(crate) struct ArchiveLimits {
    /// Максимум записей в архиве.
    pub entries: usize,
    /// Максимум суммарного РАСПАКОВАННОГО размера.
    pub unpacked_total: u64,
}

impl ArchiveLimits {
    /// Запас большой: плагин — это собранный esbuild'ом файл плюс, в редких
    /// случаях, бинарник-хелпер (whisper-cli ~150 МБ). Если законный плагин
    /// однажды упрётся в потолок, в тексте ошибки будет и он, и сам предел.
    pub(crate) const DEFAULT: Self = Self {
        entries: 5_000,
        unpacked_total: 2 * 1024 * 1024 * 1024,
    };
}

/// Распаковывает архив плагина в `dest_path`, проверяя каждое имя и держа потолок
/// на объём. Вызывающий обязан снести `dest_path` при ошибке.
pub(crate) fn extract_plugin_archive(
    archive: &mut zip::ZipArchive<std::io::Cursor<Vec<u8>>>,
    dest_path: &Path,
    prefix: &str,
    limits: &ArchiveLimits,
) -> Result<(), String> {
    // ZIP-БОМБА. Размер архива ничего не говорит о размере распакованного: 42 КБ
    // разворачиваются в терабайты, потому что степень сжатия нулей неограниченна.
    // Traversal мы закрыли, но без потолка остаётся второй способ навредить —
    // забить диск досуха. Считаем и записи, и распакованные байты.
    //
    // Значения с большим запасом: плагин — это собранный esbuild'ом файл плюс,
    // в редких случаях, бинарник-хелпер (whisper-cli ~150 МБ). Если законный
    // плагин однажды упрётся в потолок, в тексте ошибки будет и он, и сам предел.
    if archive.len() > limits.entries {
        return Err(format!(
            "в архиве {} записей при пределе {} — установка отменена",
            archive.len(),
            limits.entries
        ));
    }
    let mut unpacked_total: u64 = 0;

    // Извлекаем все файлы
    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;

        if file.is_dir() {
            continue;
        }

        // Объявленный в заголовке размер — быстрый отказ, ещё не читая запись.
        if file.size() > limits.unpacked_total {
            return Err(format!(
                "запись {:?} объявляет {} байт при пределе {} — установка отменена",
                file.name(),
                file.size(),
                limits.unpacked_total
            ));
        }

        // ZIP SLIP. Имя записи в архиве — внешние данные, и раньше оно уходило в
        // `dest_path.join(...)` как есть. Запись с именем `../../../Library/LaunchAgents/x`
        // писалась КУДА УГОДНО, куда есть доступ у приложения (а capability даёт
        // `fs:write-all` и `scope-home`). Канал доставки плагинов — zip-архивы, то есть
        // подменённый в пути архив означал произвольную запись файлов.
        //
        // Проверяем той же функцией, что и протокол `plugin://` — опасность одна и та
        // же, а держать две копии проверки нельзя.
        let entry_name = file.name().to_string();
        let stripped = entry_name.strip_prefix(prefix).unwrap_or(&entry_name);
        let Some(relative_path) = super::plugin_protocol::sanitize_relative(stripped) else {
            return Err(format!(
                "архив содержит небезопасное имя файла: {:?} — установка отменена",
                entry_name
            ));
        };

        let out_path = dest_path.join(&relative_path);

        // Двойная защита: даже если проверка выше однажды ослабнет, результат обязан
        // остаться внутри папки плагина.
        if !out_path.starts_with(dest_path) {
            return Err(format!(
                "путь из архива уходит за пределы папки плагина: {:?}",
                entry_name
            ));
        }

        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        // Заголовок может врать, поэтому читаем через `take` с остатком бюджета +1
        // байт: перебор обнаружится по факту, а не по обещанию архива.
        let remaining = limits.unpacked_total - unpacked_total;
        let mut contents = Vec::new();
        std::io::Read::read_to_end(
            &mut std::io::Read::take(&mut file, remaining + 1),
            &mut contents,
        )
        .map_err(|e| e.to_string())?;

        if contents.len() as u64 > remaining {
            return Err(format!(
                "суммарный распакованный размер превысил предел {} байт — установка отменена",
                limits.unpacked_total
            ));
        }
        unpacked_total += contents.len() as u64;

        fs::write(&out_path, contents).map_err(|e| e.to_string())?;
    }

    Ok(())
}

// ==================== DELETE PLUGIN ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_delete(
    plugin_id: String,
    version: String,
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
    catalog: tauri::State<'_, std::sync::Mutex<super::plugin_catalog::PluginCatalogState>>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    // Проверяем ДО склейки: дальше по коду стоит fs::remove_dir_all.
    validate_path_component(&plugin_id, "plugin_id")?;
    validate_path_component(&version, "version")?;

    // Папка — `<id>@<version>` в папке установки: ручная `0.2.dev`, папка 0.3
    // `0.2`. Сборки набора `<линия>.<сборка>` удаляет только уборка каталога: их
    // держат current и задачи, ручное удаление сломало бы набор. Ресурсы бандла
    // (starter, системные) этим путём недостижимы — они не в папке установки.
    let key = format!("{}@{}", plugin_id, version);
    let plugin_path = state
        .lock()
        .map_err(|e| e.to_string())?
        .plugins_path
        .join(&key);
    if super::plugin_catalog::is_catalog_build_dir(&plugin_path, &key) {
        return Err(format!(
            "{} — сборка набора каталога, её убирает каталог; снять можно ручную сборку (.dev)",
            key
        ));
    }

    if plugin_path.exists() {
        fs::remove_dir_all(&plugin_path).map_err(|e| e.to_string())?;
        println!(
            "[PluginManager] Deleted plugin from disk: {:?}",
            plugin_path
        );
    }

    // Список заново: снятая ручная сборка уступает линию набору / starter / 0.3.
    {
        let mut catalog_guard = catalog.lock().map_err(|e| e.to_string())?;
        let mut state_ref = state.lock().map_err(|e| e.to_string())?;
        reload_plugins(&mut state_ref, &mut catalog_guard)?;
    }

    // Снятие ручной сборки (override) — то же событие, что установка и смена
    // набора: окна обновляют списки и выбранные builds без перезапуска
    // (use-plugin-catalog, спека plugin-install).
    {
        use tauri::Emitter;
        let _ = app.emit(
            "plugins-changed",
            serde_json::json!({ "source": "removed", "id": plugin_id, "version": version }),
        );
    }
    Ok(())
}

// ==================== DESTROY ====================

#[tauri::command]
#[specta::specta]
pub fn plugin_manager_destroy(
    state: tauri::State<'_, std::sync::Mutex<PluginManagerState>>,
) -> Result<(), String> {
    let mut state = state.lock().map_err(|e| e.to_string())?;
    state.plugins.clear();
    println!("[PluginManager] Destroyed");
    Ok(())
}

// ==================== BUILD PLUGIN (dev only) ====================

/// Результат сборки плагина. Форма совпадает с тем, что ждёт фронтовый handleBuild
/// (success/stdout/stderr/error).
#[derive(Debug, Serialize, Clone, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginBuildResult {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Собирает один плагин из `plugins-dev/<id>` в `distr-plugins/` через
/// `plugins-dev/_packScripts/build-plugin.js` (esbuild). Доступно только в dev —
/// в собранном приложении нет ни исходников, ни node.
///
/// GUI-процесс на macOS не наследует PATH из шелла, поэтому node запускается через
/// login-shell (`$SHELL -lc`), который подтягивает PATH из профиля (homebrew/nvm).
#[tauri::command]
#[specta::specta]
pub fn plugin_build(plugin_id: String) -> Result<PluginBuildResult, String> {
    check_dev_plugin_id(&plugin_id)?;
    let repo_root = dev_repo_root()?;
    let build_script = repo_root
        .join("plugins-dev")
        .join("_packScripts")
        .join("build-plugin.js");

    if !build_script.exists() {
        return Err(format!(
            "Build script not found: {} — сборка плагинов доступна только в dev-окружении с исходниками репозитория.",
            build_script.display()
        ));
    }

    let output = run_node_script(&repo_root, &build_script, &[&plugin_id], None)?;
    Ok(script_result(output, "build-plugin.js"))
}

/// id плагина уходит в shell-строку — пускаем только безопасные символы.
fn check_dev_plugin_id(plugin_id: &str) -> Result<(), String> {
    if plugin_id.is_empty()
        || !plugin_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
    {
        return Err(format!("Invalid plugin id: {:?}", plugin_id));
    }
    Ok(())
}

/// Корень репозитория в dev: current_dir() = src-tauri/, корень — на уровень выше.
fn dev_repo_root() -> Result<PathBuf, String> {
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    Ok(cwd.parent().map(|p| p.to_path_buf()).unwrap_or(cwd))
}

/// Вывод node-скрипта → результат команды; ненулевой код — `error` с подсказкой.
fn script_result(output: std::process::Output, script: &str) -> PluginBuildResult {
    let success = output.status.success();
    PluginBuildResult {
        success,
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        error: if success {
            None
        } else {
            Some(format!(
                "{} завершился с кодом {:?}. Проверь, что установлен node (см. stderr).",
                script,
                output.status.code()
            ))
        },
    }
}

/// Действия `node-source.mjs` — точечная правка `node.ts` из конструктора плагинов v2
/// (openspec/changes/add-v2-plugin-builder).
const NODE_SOURCE_ACTIONS: [&str; 3] = ["read", "write", "create"];

fn check_node_source_request(plugin_id: &str, action: &str) -> Result<(), String> {
    check_dev_plugin_id(plugin_id)?;
    if !NODE_SOURCE_ACTIONS.contains(&action) {
        return Err(format!("Unknown node-source action: {:?}", action));
    }
    Ok(())
}

/// Описание ноды плагина v2 для конструктора: `read` — описание и закрытые пути, `write` —
/// точечная правка `node.ts`, `create` — новый плагин из заготовки. Ответ скрипта — JSON
/// в `stdout`; `payload` уходит ему в stdin. Только dev, как `plugin_build`.
#[tauri::command]
#[specta::specta]
pub fn plugin_node_source(
    plugin_id: String,
    action: String,
    payload: Option<String>,
) -> Result<PluginBuildResult, String> {
    check_node_source_request(&plugin_id, &action)?;
    let repo_root = dev_repo_root()?;
    let script = repo_root
        .join("plugins-dev")
        .join("_packScripts")
        .join("node-source.mjs");
    if !script.exists() {
        return Err(format!(
            "Script not found: {} — конструктор плагинов v2 доступен только в dev-окружении с исходниками репозитория.",
            script.display()
        ));
    }
    let output = run_node_script(
        &repo_root,
        &script,
        &[&action, &plugin_id],
        payload.as_deref(),
    )?;
    Ok(script_result(output, "node-source.mjs"))
}

/// Запуск с вводом: `stdin` — текст или пусто (как у `Command::output`).
fn spawn_with_stdin(
    mut command: std::process::Command,
    stdin: Option<&str>,
) -> std::io::Result<std::process::Output> {
    use std::io::Write;
    use std::process::Stdio;
    command
        .stdin(if stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn()?;
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        pipe.write_all(text.as_bytes())?;
        // pipe закрывается здесь — скрипт видит конец ввода.
    }
    child.wait_with_output()
}

#[cfg(not(target_os = "windows"))]
fn run_node_script(
    repo_root: &Path,
    script: &Path,
    args: &[&str],
    stdin: Option<&str>,
) -> Result<std::process::Output, String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    // cd в корень репо (скрипты читают process.cwd()) + node <script> <args>.
    let mut cmd = format!(
        "cd {} && node {}",
        sh_single_quote(&repo_root.to_string_lossy()),
        sh_single_quote(&script.to_string_lossy()),
    );
    for arg in args {
        cmd.push(' ');
        cmd.push_str(&sh_single_quote(arg));
    }
    let mut command = std::process::Command::new(&shell);
    command.arg("-lc").arg(&cmd);
    spawn_with_stdin(command, stdin)
        .map_err(|e| format!("Не удалось запустить shell '{}': {}", shell, e))
}

#[cfg(target_os = "windows")]
fn run_node_script(
    repo_root: &Path,
    script: &Path,
    args: &[&str],
    stdin: Option<&str>,
) -> Result<std::process::Output, String> {
    let mut command = std::process::Command::new("node");
    command.current_dir(repo_root).arg(script).args(args);
    spawn_with_stdin(command, stdin).map_err(|e| {
        format!(
            "Не удалось запустить node: {}. Убедись, что node в PATH.",
            e
        )
    })
}

/// Экранирование строки для помещения в одиночные кавычки POSIX-shell.
#[cfg(not(target_os = "windows"))]
fn sh_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

#[cfg(test)]
mod node_source_tests {
    use super::check_node_source_request;

    #[test]
    fn известные_действия_и_безопасный_id_проходят() {
        for action in ["read", "write", "create"] {
            assert!(
                check_node_source_request("cutSegment", action).is_ok(),
                "{action}"
            );
        }
    }

    /// Живой вызов настоящего скрипта (нужны node и исходники): `read`, затем `write` того же
    /// описания через stdin — файл не меняется. `cargo test --lib -- --ignored живой_node_source`.
    #[test]
    #[ignore]
    fn живой_node_source_read_и_write_без_правок() {
        let read =
            super::plugin_node_source("cutSegment".into(), "read".into(), None).expect("read");
        assert!(read.success, "{}", read.stderr);
        let answer: serde_json::Value =
            serde_json::from_str(read.stdout.trim().lines().last().unwrap()).unwrap();
        assert_eq!(answer["ok"], true, "{}", read.stdout);
        let payload = serde_json::json!({ "node": answer["node"] }).to_string();
        let write = super::plugin_node_source("cutSegment".into(), "write".into(), Some(payload))
            .expect("write");
        assert!(write.success, "{}", write.stderr);
        assert!(
            write.stdout.contains("\"changed\":false"),
            "{}",
            write.stdout
        );
    }

    #[test]
    fn чужое_действие_и_опасный_id_отвергаются() {
        assert!(check_node_source_request("cutSegment", "rm").is_err());
        assert!(check_node_source_request("cutSegment", "").is_err());
        for bad in ["", "a b", "a;b", "$(x)", "a'b", "../x"] {
            assert!(
                check_node_source_request(bad, "read").is_err(),
                "должно отвергаться: {bad:?}"
            );
        }
    }
}

#[cfg(test)]
mod path_component_tests {
    use super::validate_path_component;

    #[test]
    fn нормальные_имена_папок_проходят() {
        for ok in [
            "copyFile@0.1",
            "autoPostVK@0.1",
            "updater@1.0.0",
            "a",
            "x-y_z@1.2.3",
        ] {
            assert!(
                validate_path_component(ok, "id").is_ok(),
                "должно проходить: {ok}"
            );
        }
    }

    /// Эти значения уходили в `plugins_path.join(...)`, а в delete — дальше в
    /// `fs::remove_dir_all`. Проверки не было вообще.
    #[test]
    fn разделители_и_traversal_не_проходят() {
        for bad in [
            "..",
            ".",
            "",
            "../x",
            "a/b",
            "a\\b",
            "../../Documents",
            "/etc",
        ] {
            assert!(
                validate_path_component(bad, "id").is_err(),
                "должно отвергаться: {bad:?}"
            );
        }
    }

    #[test]
    fn текст_ошибки_называет_поле() {
        let e = validate_path_component("../x", "plugin_id").unwrap_err();
        assert!(
            e.contains("plugin_id"),
            "в ошибке должно быть имя поля: {e}"
        );
    }
}

#[cfg(test)]
mod archive_tests {
    use super::{extract_plugin_archive, ArchiveLimits};
    use std::io::{Cursor, Write};
    use std::path::{Path, PathBuf};

    /// Собирает настоящий zip в памяти из пар (имя записи, содержимое).
    fn архив(entries: &[(&str, &[u8])]) -> zip::ZipArchive<Cursor<Vec<u8>>> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut w = zip::ZipWriter::new(&mut buf);
            for (name, data) in entries {
                w.start_file(*name, zip::write::SimpleFileOptions::default())
                    .unwrap();
                w.write_all(data).unwrap();
            }
            w.finish().unwrap();
        }
        zip::ZipArchive::new(buf).unwrap()
    }

    /// Отдельная папка на каждый тест: тесты в одном процессе идут параллельно.
    fn песочница(имя: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fsm_zip_test_{имя}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn обычный_архив_распаковывается() {
        let dir = песочница("ok");
        let mut a = архив(&[("plugin.json", b"{}"), ("copyFile.js", b"export {}")]);
        extract_plugin_archive(&mut a, &dir, "", &ArchiveLimits::DEFAULT).unwrap();

        assert_eq!(std::fs::read(dir.join("plugin.json")).unwrap(), b"{}");
        assert!(dir.join("copyFile.js").is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ZIP SLIP на настоящем архиве. Раньше имя записи уходило в `join` как есть,
    /// а capability даёт `fs:write-all` + `scope-home` — то есть запись куда угодно.
    #[test]
    fn запись_с_traversal_не_пишет_наружу() {
        let dir = песочница("slip");
        let наружу = dir.parent().unwrap().join("fsm_zip_test_ESCAPED.txt");
        let _ = std::fs::remove_file(&наружу);

        let mut a = архив(&[
            ("plugin.json", b"{}"),
            ("../fsm_zip_test_ESCAPED.txt", b"pwned"),
        ]);
        let err = extract_plugin_archive(&mut a, &dir, "", &ArchiveLimits::DEFAULT).unwrap_err();

        assert!(
            err.contains("небезопасное"),
            "ошибка должна называть причину: {err}"
        );
        assert!(
            !наружу.exists(),
            "файл записан ЗА пределы папки плагина: {наружу:?}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn слишком_много_записей_отвергается() {
        let dir = песочница("entries");
        let mut a = архив(&[("a", b"1"), ("b", b"2"), ("c", b"3")]);
        let limits = ArchiveLimits {
            entries: 2,
            unpacked_total: 1024,
        };

        let err = extract_plugin_archive(&mut a, &dir, "", &limits).unwrap_err();
        assert!(
            err.contains("записей"),
            "ошибка должна называть записи: {err}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ZIP-БОМБА: сжатие нулей неограниченно, поэтому маленький архив может
    /// распаковаться в терабайты и забить диск досуха.
    #[test]
    fn превышение_суммарного_размера_отвергается() {
        let dir = песочница("bomb");
        let mut a = архив(&[("zeros.bin", &[0u8; 4096])]);
        let limits = ArchiveLimits {
            entries: 10,
            unpacked_total: 64,
        };

        let err = extract_plugin_archive(&mut a, &dir, "", &limits).unwrap_err();
        assert!(err.contains("64"), "ошибка должна называть предел: {err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Потолок именно СУММАРНЫЙ: каждая запись по отдельности в предел влезает.
    #[test]
    fn сумма_по_записям_копится() {
        let dir = песочница("sum");
        let mut a = архив(&[("a", &[1u8; 40]), ("b", &[2u8; 40])]);
        let limits = ArchiveLimits {
            entries: 10,
            unpacked_total: 64,
        };

        let err = extract_plugin_archive(&mut a, &dir, "", &limits).unwrap_err();
        assert!(err.contains("суммарный"), "должен упасть на сумме: {err}");
        // первая запись успела лечь — потому вызывающий и сносит папку целиком
        assert!(Path::new(&dir.join("a")).is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod manifest_tests {
    use super::{
        apply_layer_only, check_manifest, min_app_too_new, normalize_manifest, PluginManifest,
        SUPPORTED_API_VERSIONS,
    };

    /// Плагин-слой (add-chart-plugin): `layer.js` без `node.json` — не нода.
    const LAYER: &str = r#"{
        "id": "chart", "name": "Chart", "version": "0.1", "apiVersion": 2,
        "hosts": ["machine", "site"], "files": { "layer": true }
    }"#;

    #[test]
    fn слой_без_ноды_не_нода() {
        let mut m = разобрать(LAYER);
        assert!(check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", false).is_ok());
        normalize_manifest(&mut m);
        apply_layer_only(&mut m, false);
        assert_eq!(m.main, "layer.js");
        assert!(m.ui.is_none(), "у слоя нет UI ноды");
        assert_eq!(m.plugin_type, vec!["layer".to_string()]);
    }

    #[test]
    fn нода_со_слоем_остаётся_нодой() {
        let mut m = разобрать(LAYER);
        normalize_manifest(&mut m);
        apply_layer_only(&mut m, true);
        assert_eq!(m.main, "run.js");
        assert!(m.plugin_type.contains(&"nodeui".to_string()));
    }

    /// Плагин «Сцена» (add-stream-runner): `scene.js` без `node.json` — тоже не нода.
    const SCENE: &str = r#"{
        "id": "streamScene", "name": "Stream scene", "version": "0.1", "apiVersion": 2,
        "hosts": ["machine", "site"], "files": { "scene": true }
    }"#;

    #[test]
    fn сцена_без_ноды_не_нода() {
        let mut m = разобрать(SCENE);
        assert!(check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", false).is_ok());
        normalize_manifest(&mut m);
        apply_layer_only(&mut m, false);
        assert_eq!(m.main, "scene.js");
        assert!(m.ui.is_none(), "у сцены нет UI ноды");
        assert_eq!(m.plugin_type, vec!["scene".to_string()]);
        assert!(!m.plugin_type.contains(&"nodeui".to_string()));
        // files.scene переживает разбор и обратную запись (фронт видит, что это сцена).
        let json = serde_json::to_value(&m).unwrap();
        assert_eq!(json["files"]["scene"], serde_json::json!(true));
    }

    fn разобрать(json: &str) -> PluginManifest {
        serde_json::from_str(json).expect("plugin.json разбирается")
    }

    const V1: &str = r#"{
        "id": "copyFile", "name": "Copy", "description": "", "version": "0.1", "apiVersion": 1,
        "type": ["nodeui", "processing"], "main": "copyFile.js", "ui": "ui.json", "external": []
    }"#;

    /// plugin.json сборки v2 — как его пишет сборщик (PluginManifestV2 договора).
    const V2: &str = r#"{
        "id": "fileInfo", "name": "File Info", "version": "0.2", "apiVersion": 2,
        "hosts": ["machine", "site"], "colorType": "helpers", "files": { "upgrade": true }
    }"#;

    #[test]
    fn v1_разбирается_как_раньше() {
        let mut m = разобрать(V1);
        assert!(check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", false).is_ok());
        normalize_manifest(&mut m);
        assert_eq!(m.main, "copyFile.js");
        assert_eq!(m.ui.as_ref().and_then(|v| v.as_str()), Some("ui.json"));
        assert!(m.hosts.is_empty());
    }

    #[test]
    fn v2_без_main_и_ui_получает_run_и_node() {
        let mut m = разобрать(V2);
        assert!(check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", false).is_ok());
        normalize_manifest(&mut m);
        assert_eq!(m.main, "run.js");
        assert_eq!(m.ui.as_ref().and_then(|v| v.as_str()), Some("node.json"));
        assert_eq!(m.plugin_type, vec!["nodeui", "processing"]);
        assert_eq!(m.description, "");
        assert_eq!(m.files.as_ref().and_then(|f| f.upgrade), Some(true));
        assert_eq!(m.color_type.as_deref(), Some("helpers"));
    }

    #[test]
    fn незнакомая_версия_формата_отвергается() {
        let m = разобрать(&V2.replace("\"apiVersion\": 2", "\"apiVersion\": 3"));
        let e = check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", false).unwrap_err();
        assert!(e.contains("API version"), "{e}");
    }

    #[test]
    fn сборка_только_для_сайта_на_машине_не_грузится() {
        let m = разобрать(&V2.replace(r#"["machine", "site"]"#, r#"["site"]"#));
        let e = check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", false).unwrap_err();
        assert!(e.contains("не на машине"), "{e}");
    }

    /// plugin.json с `minApp` новее любой программы.
    fn с_min_app(min_app: &str) -> PluginManifest {
        разобрать(&V2.replace(
            r#""colorType""#,
            &format!(r#""minApp": "{min_app}", "colorType""#),
        ))
    }

    #[test]
    fn более_новая_min_app_отклоняется() {
        let m = с_min_app("99.0.0");
        let e = check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", false).unwrap_err();
        assert!(e.contains("minApp=99.0.0"), "{e}");
        assert!(e.contains("обновите программу"), "{e}");
    }

    /// Номер dev-сборки отстаёт от её кода: его поднимает только выпуск. Сверять `minApp` с этим
    /// номером нечего — сборка разработчика грузится и с `minApp` новее номера.
    #[test]
    fn в_dev_сборке_min_app_не_проверяется() {
        let m = с_min_app("99.0.0");
        assert!(check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", true).is_ok());
        assert_eq!(min_app_too_new("99.0.0", "0.4.0", true), Ok(false));
        assert_eq!(min_app_too_new("0.4.0", "0.4.0", true), Ok(false));
        assert_eq!(min_app_too_new("0.4.1", "0.4.0", false), Ok(true));
        assert_eq!(min_app_too_new("0.4.0", "0.4.0", false), Ok(false));
        assert_eq!(min_app_too_new("0.3.23", "0.4.0", false), Ok(false));
        // Битый `minApp` — ошибка плагина, а не номера программы: отвергается и в dev.
        let e =
            check_manifest(&с_min_app("newest"), SUPPORTED_API_VERSIONS, "mac", true).unwrap_err();
        assert!(e.contains("некорректный minApp"), "{e}");
    }

    #[test]
    fn чужая_система_не_грузится() {
        let m = разобрать(&V2.replace(
            r#""colorType""#,
            r#""platforms": ["mac", "win"], "colorType""#,
        ));
        assert!(check_manifest(&m, SUPPORTED_API_VERSIONS, "mac", false).is_ok());
        assert!(check_manifest(&m, SUPPORTED_API_VERSIONS, "win", false).is_ok());
        let e = check_manifest(&m, SUPPORTED_API_VERSIONS, "linux", false).unwrap_err();
        assert!(e.contains("linux"), "{e}");
    }
}
