/// AE Commands — After Effects integration
/// Порт electron/main/processing/runScriptInAE.ts
///
/// Логика:
/// 1. Принимает путь к JSX-скрипту и объект аргументов (inObj).
/// 2. Создаёт временный JSX, подставляет inObj и добавляет обвязку для записи результата в JSON.
/// 3. Запускает AE с этим скриптом.
/// 4. Ждёт появления result-файла (polling) и возвращает его содержимое.
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::process::Stdio;

#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct AEResult {
    pub success: bool,
    pub data: Option<serde_json::Value>,
    pub error: Option<String>,
    /// Путь к сохранённому временному скрипту. Заполняется Rust (в AE-результате
    /// его нет), поэтому при десериализации result.json по умолчанию None.
    #[serde(default)]
    pub temp_script_path: Option<String>,
}

#[derive(Debug, Deserialize, specta::Type)]
pub struct RunScriptInAEArgs {
    /// Путь к исполняемому файлу AE (aerender или After Effects.app)
    pub ae_path: String,
    /// Путь к оригинальному JSX-скрипту
    pub script_path: String,
    /// Аргументы, которые попадут в `var inObj = {...}` внутри скрипта
    pub in_obj: serde_json::Value,
    /// Куда писать временные файлы (tmp dir). По умолчанию — системный temp.
    pub temp_dir: Option<String>,
    /// Не удалять временные файлы после выполнения
    pub keep_temp_files: Option<bool>,
    /// Таймаут ожидания результата в секундах (по умолчанию 120)
    pub timeout_sec: Option<u64>,
    /// Полоса прогона (`processing`/`posting`) — чей стоп прерывает ОЖИДАНИЕ AE.
    #[serde(default)]
    pub run_lane: Option<String>,
    /// Убивать предыдущий процесс AE перед запуском (Windows), чтобы "-r" гарантированно
    /// попал в холодный старт — AE не подхватывает "-r", если уже открыт. По умолчанию true;
    /// выключается галкой в ноде, если вдруг понадобится оставить AE открытым вручную.
    pub kill_previous_instance: Option<bool>,
}

// ==================== COMMAND ====================

#[tauri::command]
#[specta::specta]
pub async fn run_script_in_ae(
    args: RunScriptInAEArgs,
    processing_state: tauri::State<
        '_,
        std::sync::Mutex<super::processing_commands::ProcessingState>,
    >,
) -> Result<AEResult, String> {
    // Флаг СВОЕЙ полосы. Раньше ожидание AE не смотрело прерывание вообще: жёсткий
    // стоп не выходил из polling-цикла, и пайплайн продолжал ждать result-файл до
    // `timeout_sec` — то есть часами.
    let abort_flag = processing_state
        .lock()
        .map_err(|e| format!("ProcessingState lock poisoned: {}", e))?
        .lane_flag(&super::processing_commands::lane_name(
            args.run_lane.clone(),
        ));

    // Sync-команды Tauri выполняются на главном потоке и блокируют WebView event-loop.
    // Ожидание результата AE — это polling-цикл со sleep (до timeout, т.е. часы),
    // поэтому всю блокирующую работу уносим в tokio::task::spawn_blocking — иначе
    // весь интерфейс замерзает на время рендера.
    tokio::task::spawn_blocking(move || run_script_in_ae_blocking(args, abort_flag))
        .await
        .map_err(|e| format!("AE task panicked: {}", e))?
}

fn run_script_in_ae_blocking(
    args: RunScriptInAEArgs,
    abort_flag: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<AEResult, String> {
    let temp_dir = args
        .temp_dir
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);

    fs::create_dir_all(&temp_dir).map_err(|e| format!("Cannot create temp dir: {}", e))?;

    let uid = uuid_simple();
    let lock_path = temp_dir.join(format!("ae_{}.lock", uid));
    let result_path = temp_dir.join(format!("ae_{}.json", uid));
    let temp_script_path = temp_dir.join(format!("ae_{}.jsx", uid));

    // Читаем оригинальный скрипт
    let original_script =
        fs::read_to_string(&args.script_path).map_err(|e| format!("Cannot read script: {}", e))?;

    // Строим модифицированный JSX
    let script_content = build_script(&original_script, &args.in_obj, &lock_path, &result_path);

    fs::write(&temp_script_path, &script_content)
        .map_err(|e| format!("Cannot write temp script: {}", e))?;
    println!(
        "[aeProcess] временный скрипт сохранён: {}",
        temp_script_path.display()
    );

    // Запускаем AE
    println!(
        "[aeProcess] запуск AE: {} (скрипт: {})",
        args.ae_path,
        temp_script_path.display()
    );
    // _ae_child — handle к запущенному AE-процессу. На Windows мы ДЕРЖИМ его живым
    // на всё время поллинга (точно как mohoProject держит Child Moho через
    // exec_command). После выхода из функции handle дропается, но сам процесс AE
    // продолжает жить независимо (GUI-приложение). На macOS — None (там запуск
    // через osascript, который сам быстро выходит, а AE остаётся в памяти системы).
    let kill_previous = args.kill_previous_instance.unwrap_or(true);
    let _ae_child = launch_in_ae(&args.ae_path, &temp_script_path, kill_previous)?;

    // Ждём результата
    let timeout = Duration::from_secs(args.timeout_sec.unwrap_or(120));
    println!(
        "[aeProcess] ожидание результата (до {}s): {}",
        timeout.as_secs(),
        result_path.display()
    );
    let mut result = wait_for_result(
        &result_path,
        &lock_path,
        timeout,
        &abort_flag,
        &args.ae_path,
    )?;
    // Возвращаем путь сохранённого скрипта в плагин (для лога в окне приложения)
    result.temp_script_path = Some(temp_script_path.to_string_lossy().replace('\\', "/"));

    // Убираем временные файлы
    let keep = args.keep_temp_files.unwrap_or(false);
    if !keep {
        let _ = fs::remove_file(&temp_script_path);
        let _ = fs::remove_file(&lock_path);
        println!("[aeProcess] временные файлы удалены (keep_temp_files=false)");
    } else {
        println!(
            "[aeProcess] временные файлы оставлены: {}",
            temp_script_path.display()
        );
    }

    Ok(result)
}

/// Tauri-команда: просто запустить AE с готовым jsx-файлом (без ожидания результата)
#[tauri::command]
#[specta::specta]
pub fn launch_ae_with_script(ae_path: String, script_path: String) -> Result<(), String> {
    launch_in_ae(&ae_path, Path::new(&script_path), true).map(|_| ())
}

// ==================== HELPERS ====================

/// Модифицирует JSX-скрипт: подставляет inObj и добавляет обвязку для записи результата.
fn build_script(
    original: &str,
    in_obj: &serde_json::Value,
    lock_path: &Path,
    result_path: &Path,
) -> String {
    // Заменяем `var inObj = {}` на реальный объект
    let in_obj_json = serde_json::to_string(in_obj).unwrap_or_else(|_| "{}".to_string());
    let with_args = original.replacen("var inObj = {}", &format!("var inObj = {}", in_obj_json), 1);

    // Путь к файлам — слэши для JSX (AE использует POSIX-стиль внутри скрипта)
    let lock_str = lock_path.to_string_lossy().replace('\\', "/");
    let result_str = result_path.to_string_lossy().replace('\\', "/");

    // Билд (jsx-builder.js) помечает вызов entry-функции маркером AE_ENTRY_MARKER:
    //   /* @AE_ENTRY */
    //   myFn();
    // Находим этот вызов и заменяем его на lock/result-обвязку. Само выражение вызова
    // подставляется ДОСЛОВНО — по умолчанию `name()` (функция сама читает свой
    // локальный `var inObj`, который мы уже подменили выше), но если в вызове есть
    // аргументы — они сохраняются.
    let re_call = find_entry_call(&with_args);
    if let Some((call_expr, call_range)) = re_call {
        let wrapper = format!(
            r#"
var __lock__ = new File("{lock}");
__lock__.open("w");
__lock__.write("working");
__lock__.close();

try {{
    var __result__ = {call};
    var __rf__ = new File("{result}");
    __rf__.open("w");
    __rf__.write(JSON.stringify({{ success: true, data: __result__ }}));
    __rf__.close();
}} catch(e) {{
    var __rf__ = new File("{result}");
    __rf__.open("w");
    __rf__.write(JSON.stringify({{ success: false, error: e.message }}));
    __rf__.close();
}}

__lock__.remove();
"#,
            lock = lock_str,
            result = result_str,
            call = call_expr,
        );

        let mut result = with_args.clone();
        result.replace_range(call_range, &wrapper);
        return result;
    }

    // Если маркер не найден — добавляем обвязку в конец
    format!(
        "{}\n// [ae_commands.rs]: AE_ENTRY marker not found — script may not run\n",
        with_args
    )
}

/// Маркер, которым jsx-builder.js помечает вызов entry-функции.
const AE_ENTRY_MARKER: &str = "/* @AE_ENTRY */";

/// Находит вызов entry-функции, помеченный маркером AE_ENTRY_MARKER, и возвращает
/// само выражение вызова (`name()` или `name(args...)` — как написал билд) и диапазон
/// ОТ маркера ДО `;` включительно. Весь диапазон заменяется на lock/result-обвязку,
/// а выражение вызова подставляется как есть — аргументы сохраняются.
/// (Ограничение: аргументы вызова не должны содержать `;`.)
fn find_entry_call(script: &str) -> Option<(String, std::ops::Range<usize>)> {
    let marker_pos = script.find(AE_ENTRY_MARKER)?;
    let after = marker_pos + AE_ENTRY_MARKER.len();

    // Начало выражения вызова — первый непробельный символ после маркера
    let rel_call_start = script[after..].find(|c: char| !c.is_whitespace())?;
    let call_start = after + rel_call_start;

    // Конец вызова — первая `;` после него
    let rel_semi = script[call_start..].find(';')?;
    let semi_pos = call_start + rel_semi;

    let call_expr = script[call_start..semi_pos].trim().to_string();
    if call_expr.is_empty() {
        return None;
    }

    Some((call_expr, marker_pos..(semi_pos + 1)))
}

/// Запускает After Effects с переданным jsx-скриптом.
///
/// На Windows возвращает `Some(Child)` — handle нужно держать живым на всё время
/// поллинга результата (как делает exec_command для Moho в mohoProject). После того
/// как caller дропнет handle, сам процесс AE продолжит работать независимо.
/// На macOS возвращает `None` — там запуск идёт через osascript, который сам сразу
/// выходит, и AE живёт в памяти как обычное GUI-приложение.
fn launch_in_ae(
    ae_path: &str,
    script_path: &Path,
    #[cfg_attr(
        not(any(target_os = "windows", target_os = "macos")),
        allow(unused_variables)
    )]
    kill_previous_instance: bool,
) -> Result<Option<std::process::Child>, String> {
    let script_str = script_path.to_string_lossy();

    #[cfg(target_os = "macos")]
    {
        // Пробуем определить: это aerender или .app?
        if ae_path.ends_with("aerender") || ae_path.ends_with("aerender.exe") {
            // aerender — это CLI-рендерер: каждый запуск = свежий процесс, «предыдущего
            // инстанса» нет, поэтому kill_previous_instance тут неприменим.
            Command::new(ae_path)
                .args(["-script", &script_str])
                .spawn()
                .map_err(|e| format!("Failed to launch aerender: {}", e))?;
        } else {
            let app_name = Path::new(ae_path)
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy();

            // Как и на Windows: перед запуском убиваем предыдущий инстанс AE, чтобы
            // скрипт исполнился в заведомо холодном приложении (остаточный AE от
            // прошлого айтема мог остаться с открытым проектом/модалкой и подхватить
            // DoScriptFile в грязном состоянии). Отключается флагом (галка в ноде).
            if kill_previous_instance {
                // Точечно бьём по .app-бандлу из пути AE: pgrep/pkill -f матчат по полному
                // пути исполняемого процесса (…/Adobe After Effects 2026.app/Contents/
                // MacOS/After Effects), поэтому имя бандла в паттерне не заденет
                // посторонние процессы.
                let bundle = Path::new(ae_path)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| format!("{}.app", app_name));
                quit_ae_macos(&app_name, &bundle);
            }

            // Запускаем через osascript. `tell application` сам поднимет AE, если он
            // был убит выше, и выполнит скрипт уже в холодном инстансе.
            let applescript = format!(
                r#"tell application "{}" to DoScriptFile "{}""#,
                app_name, script_str
            );
            Command::new("osascript")
                .args(["-e", &applescript])
                .spawn()
                .map_err(|e| format!("Failed to launch AE via osascript: {}", e))?;
        }
        Ok(None)
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        // AfterFX.exe принимает "-r" ТОЛЬКО при холодном старте — если он уже открыт
        // (например, остался от предыдущего айтема пайплайна), повторный запуск с "-r"
        // просто не выполняет скрипт: окно не появляется, AE молча игнорирует команду.
        // Поэтому по умолчанию перед каждым запуском убиваем предыдущий инстанс —
        // это единственный надёжный способ гарантировать холодный старт. Отключается
        // флагом kill_previous_instance (галка в ноде), если нужно оставить AE открытым
        // вручную (например, для отладки скрипта).
        if kill_previous_instance {
            let exe_name = Path::new(ae_path)
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "AfterFX.exe".to_string());
            quit_ae_windows(&exe_name);
        }

        // У AfterFX.exe кастомный парсер аргументов: всё, что идёт после `-r`, он
        // трактует как путь к скрипту целиком (включая пробелы). При этом —
        // парадокс — если передать путь в кавычках "...", AE 2026 (и некоторые
        // более ранние версии) сразу закрывается, не выполнив скрипт. Это
        // задокументированный workaround от Adobe:
        //   https://helpx.adobe.com/after-effects/using/scripts.html
        //   «If the program closes immediately ... remove the quotes from the
        //    script path: afterfx.exe -r c:\...\Script Name with Spaces.jsx»
        // По умолчанию `Command::args(...)` сам закавычивает аргументы с пробелами,
        // поэтому используем `raw_arg` — он добавляет литеральный текст в командную
        // строку БЕЗ кавычек. AE сам разберётся.
        // Caller (run_script_in_ae_blocking) держит Child handle живым на время
        // поллинга — копирует pattern из exec_command (mohoProject).
        let child = Command::new(ae_path)
            .arg("-r")
            .raw_arg(script_str.as_ref())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to launch AE: {}", e))?;
        Ok(Some(child))
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Err("After Effects integration is only supported on macOS and Windows".to_string())
    }
}

/// Сколько ждём, пока AE закроется по-хорошему, прежде чем добить форс-киллом.
const GRACEFUL_QUIT_TIMEOUT: Duration = Duration::from_secs(15);

/// Пауза после завершения процесса — дать ОС освободить хендлы и single-instance lock.
const AFTER_KILL_SETTLE: Duration = Duration::from_millis(800);

/// Завершает After Effects НЕ форс-киллом: сначала просит закрыться сам.
///
/// Зачем: `pkill -9` (SIGKILL) не даёт AE закрыться корректно, и тот оставляет метку
/// аварийного завершения. При следующем старте AE показывает модалку «Crash Repair
/// Options», а пришедший в этот момент DoScriptFile отваливается с «Unable to execute
/// script file. Scripting Plugin is not installed» — скрипт не выполняется, result-файл
/// не появляется, и пайплайн висит до таймаута. То есть форс-килл сам создавал краш,
/// на котором спотыкался следующий запуск.
///
/// Форс-килл остаётся ЗАПАСНЫМ вариантом: если AE за GRACEFUL_QUIT_TIMEOUT не закрылся
/// (завис или показывает модалку «сохранить изменения?»), добиваем — иначе пайплайн
/// встанет насовсем.
#[cfg(target_os = "macos")]
fn quit_ae_macos(app_name: &str, bundle: &str) {
    if !ae_alive_macos(bundle) {
        return;
    }

    println!("[aeProcess] закрываю предыдущий AE по-хорошему (quit)");
    let quit = Command::new("osascript")
        .args(["-e", &format!(r#"tell application "{}" to quit"#, app_name)])
        .output();

    // AppleScript-ошибка -128 («User canceled») означает, что AE ОТКАЗАЛСЯ закрываться:
    // почти всегда потому, что у него висит модалка (диалог AE, вопрос о сохранении).
    // Ждать GRACEFUL_QUIT_TIMEOUT в этом случае бессмысленно — сам он не закроется,
    // поэтому добиваем сразу, не тратя 15 секунд впустую.
    let refused = match &quit {
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr);
            if !err.trim().is_empty() {
                eprintln!("[aeProcess] quit вернул: {}", err.trim());
            }
            err.contains("-128")
        }
        Err(e) => {
            eprintln!("[aeProcess] не удалось отправить quit: {}", e);
            true
        }
    };

    if refused {
        eprintln!(
            "[aeProcess] AE отказался закрываться (скорее всего висит модалка) — добиваю сразу"
        );
        let _ = Command::new("pkill").args(["-9", "-f", bundle]).status();
        std::thread::sleep(AFTER_KILL_SETTLE);
        return;
    }

    let deadline = Instant::now() + GRACEFUL_QUIT_TIMEOUT;
    while Instant::now() < deadline {
        if !ae_alive_macos(bundle) {
            println!("[aeProcess] предыдущий AE закрылся корректно");
            return;
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    eprintln!(
        "[aeProcess] AE не закрылся за {}s — добиваю форс-киллом (следующий старт покажет Crash Repair)",
        GRACEFUL_QUIT_TIMEOUT.as_secs()
    );
    let _ = Command::new("pkill").args(["-9", "-f", bundle]).status();
    std::thread::sleep(AFTER_KILL_SETTLE);
}

/// Жив ли процесс AE. Паттерн — имя .app-бандла из пути к AE.
#[cfg(target_os = "macos")]
fn ae_alive_macos(bundle: &str) -> bool {
    Command::new("pgrep")
        .args(["-f", bundle])
        .output()
        .map(|o| !o.stdout.is_empty())
        .unwrap_or(false)
}

/// Windows-аналог: `taskkill /IM` БЕЗ `/F` шлёт окну WM_CLOSE — приложение закрывается
/// штатно. `/F` — это принудительное завершение, аналог SIGKILL, и оно так же оставляет
/// метку краша. Логика та же: вежливо → ждём → добиваем.
#[cfg(target_os = "windows")]
fn quit_ae_windows(exe_name: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    if !ae_alive_windows(exe_name) {
        return;
    }

    println!("[aeProcess] закрываю предыдущий AE по-хорошему (taskkill без /F)");
    let _ = Command::new("taskkill")
        .args(["/IM", exe_name])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status();

    let deadline = Instant::now() + GRACEFUL_QUIT_TIMEOUT;
    while Instant::now() < deadline {
        if !ae_alive_windows(exe_name) {
            println!("[aeProcess] предыдущий AE закрылся корректно");
            return;
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    eprintln!(
        "[aeProcess] AE не закрылся за {}s — добиваю /F (следующий старт покажет Crash Repair)",
        GRACEFUL_QUIT_TIMEOUT.as_secs()
    );
    let _ = Command::new("taskkill")
        .args(["/F", "/IM", exe_name])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status();
    std::thread::sleep(AFTER_KILL_SETTLE);
}

/// Жив ли процесс AE на Windows. `tasklist` при отсутствии процесса печатает
/// «INFO: No tasks...», поэтому ищем само имя экзешника в выводе.
#[cfg(target_os = "windows")]
fn ae_alive_windows(exe_name: &str) -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    Command::new("tasklist")
        .args(["/FI", &format!("IMAGENAME eq {}", exe_name), "/NH"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).contains(exe_name))
        .unwrap_or(false)
}

/// Жив ли AE — для проверки во время ожидания результата.
///
/// На неподдерживаемых платформах возвращает true: лучше дождаться таймаута, чем
/// оборвать живой рендер из-за того, что мы не умеем проверить процесс.
fn ae_process_alive(ae_path: &str) -> bool {
    let name = Path::new(ae_path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    #[cfg(target_os = "macos")]
    {
        return ae_alive_macos(&name);
    }

    #[cfg(target_os = "windows")]
    {
        return ae_alive_windows(&name);
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = name;
        true
    }
}

/// Ждёт появления result-файла (polling каждые 200ms), читает и парсит его.
fn wait_for_result(
    result_path: &Path,
    lock_path: &Path,
    timeout: Duration,
    abort_flag: &std::sync::atomic::AtomicBool,
    ae_path: &str,
) -> Result<AEResult, String> {
    let start = Instant::now();
    let poll = Duration::from_millis(200);

    // Проверка живости AE. Раз в несколько секунд, а не на каждый поллинг: каждая
    // проверка — это запуск pgrep/tasklist, и 5 раз в секунду на протяжении таймаута
    // вылились бы в сотни лишних процессов.
    const LIVENESS_EVERY: Duration = Duration::from_secs(3);
    let mut last_liveness = Instant::now();
    // AE поднимается асинхронно (на macOS через osascript), поэтому в первые секунды
    // процесса может ещё не быть. Считаем исчезновение фатальным ТОЛЬКО после того,
    // как увидели его живым хотя бы раз — иначе оборвём запуск на старте.
    let mut seen_alive = false;

    loop {
        // Прерывание. Сам AfterFX НЕ убиваем: рендер принадлежит чужому приложению, и
        // пользователь может захотеть его достроить. Прекращаем ЖДАТЬ — этого хватает,
        // чтобы пайплайн остановился, а не висел до таймаута.
        if abort_flag.load(std::sync::atomic::Ordering::Relaxed) {
            eprintln!("[aeProcess] ожидание прервано пользователем");
            return Err("AE wait aborted by user".to_string());
        }

        if start.elapsed() > timeout {
            eprintln!(
                "[aeProcess] TIMEOUT после {}s — result-файл не появился: {}",
                timeout.as_secs(),
                result_path.display()
            );
            return Err(format!(
                "Timeout waiting for AE result after {}s",
                timeout.as_secs()
            ));
        }

        // AE умер, не записав результат — ждать оставшийся таймаут бессмысленно.
        // Самый частый случай: скрипт вообще не выполнился (AE встретил модалку
        // Crash Repair), и тогда lock-файла тоже нет — это видно в тексте ошибки.
        if last_liveness.elapsed() >= LIVENESS_EVERY {
            last_liveness = Instant::now();
            if ae_process_alive(ae_path) {
                seen_alive = true;
            } else if seen_alive {
                let started = lock_path.exists();
                eprintln!("[aeProcess] процесс AE исчез до появления результата");
                return Err(format!(
                    "AE завершился, не записав результат (скрипт {}). Проверь, не показывает ли AE диалог при старте",
                    if started { "успел начаться" } else { "даже не начался: lock-файла нет" }
                ));
            }
        }

        // Результат появляется когда lock-файл удалён и result-файл существует
        let lock_gone = !lock_path.exists();
        let result_exists = result_path.exists();

        if lock_gone && result_exists {
            // Небольшая пауза на случай если файл ещё пишется
            std::thread::sleep(Duration::from_millis(50));

            match fs::read_to_string(result_path) {
                Ok(content) => {
                    let _ = fs::remove_file(result_path);
                    println!("[aeProcess] результат получен: {}", result_path.display());
                    match serde_json::from_str::<AEResult>(&content) {
                        Ok(result) => return Ok(result),
                        Err(e) => {
                            return Ok(AEResult {
                                success: false,
                                data: None,
                                error: Some(format!("Failed to parse AE result JSON: {}", e)),
                                temp_script_path: None,
                            })
                        }
                    }
                }
                Err(e) => {
                    return Err(format!("Failed to read AE result file: {}", e));
                }
            }
        }

        std::thread::sleep(poll);
    }
}

/// Простой UUID v4 без внешней зависимости (8 hex chars достаточно для уникальности temp файлов)
fn uuid_simple() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .subsec_nanos();
    format!("{:08x}", t)
}
