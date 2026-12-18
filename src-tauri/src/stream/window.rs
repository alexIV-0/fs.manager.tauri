//! Окно эфира STREAM_WIN (design Д4).
//!
//! Скрытое окно-realm, которое никто не видит и не закрывает: `streamWin.html` →
//! `src/mainStream.ts` → `src/STREAM_WIN/`. Говорит только с Rust (IPC и `Channel`), с
//! другими окнами — никак. Одно окно на сессию, закрывается с ней.
//!
//! `background_throttling(Disabled)` — на macOS 14+ это `WKInactiveSchedulingPolicy::None`:
//! скрытый webview не притормаживается и не выгружается. На Windows не действует — режим
//! окна там решает прототип (задача 1.7).

use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "streamWin";

/// Создать окно эфира (старое, если осталось, — закрыть). Звать не из главного потока:
/// построение окна ждёт цикл событий.
pub fn open(app: &AppHandle, width: u32, height: u32) -> Result<WebviewWindow, String> {
    close(app);
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("streamWin.html".into()))
        .title("fsManager — Stream")
        .inner_size(width as f64, height as f64)
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .resizable(false)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .build()
        .map_err(|e| format!("окно эфира не создано: {e}"))
}

/// Закрыть окно эфира, если оно есть.
pub fn close(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}

/// pid процесса WebContent окна эфира (macOS) — чтобы замер CPU и памяти смотрел ровно
/// на него, а не на все webview машины. Закрытое свойство WKWebView
/// `_webProcessIdentifier`; нет его — `None`.
pub fn web_content_pid(app: &AppHandle) -> Option<i32> {
    #[cfg(target_os = "macos")]
    {
        let win = app.get_webview_window(LABEL)?;
        let (tx, rx) = std::sync::mpsc::channel();
        win.with_webview(move |pw| {
            let ptr = pw.inner();
            let pid = if ptr.is_null() {
                None
            } else {
                use objc2::runtime::AnyObject;
                use objc2::{msg_send, sel};
                // SAFETY: `inner()` на macOS — указатель на живой WKWebView; зовём на
                // главном потоке (with_webview), селектор проверяем до вызова.
                unsafe {
                    let obj: &AnyObject = &*(ptr as *const AnyObject);
                    let responds: bool = msg_send![obj, respondsToSelector: sel!(_webProcessIdentifier)];
                    if responds {
                        let pid: i32 = msg_send![obj, _webProcessIdentifier];
                        (pid > 0).then_some(pid)
                    } else {
                        None
                    }
                }
            };
            let _ = tx.send(pid);
        })
        .ok()?;
        rx.recv_timeout(std::time::Duration::from_secs(2)).ok().flatten()
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        None
    }
}
