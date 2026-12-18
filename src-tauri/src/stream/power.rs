//! Запрет сна на время эфира (design Д12).
//!
//! macOS: `NSProcessInfo.beginActivityWithOptions(UserInitiated | LatencyCritical)` —
//! запрещает сон по простою и App Nap процесса (без него при свёрнутом главном и скрытом
//! окне эфира macOS вправе «усыпить» программу: таймеры сливаются, приоритет падает —
//! такт из Rust начнёт опаздывать). Снятие — `endActivity`, на `Drop`.
//!
//! Сейчас этим пользуется прототип (группа 1), чтобы замеры шли в том же режиме, что
//! будет у эфира. Windows (`SetThreadExecutionState`) и подключение к сессии — задача 2.5.

/// Удержание: пока живо — машина не спит, программа не уходит в App Nap.
/// Держать в том потоке, где создано (на macOS объект активности не `Send`).
pub struct PowerHold {
    #[cfg(target_os = "macos")]
    activity: objc2::rc::Retained<objc2::runtime::ProtocolObject<dyn objc2_foundation::NSObjectProtocol>>,
}

impl PowerHold {
    pub fn begin(reason: &str) -> Self {
        #[cfg(target_os = "macos")]
        {
            use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
            let info = NSProcessInfo::processInfo();
            let activity = info.beginActivityWithOptions_reason(
                NSActivityOptions::UserInitiated | NSActivityOptions::LatencyCritical,
                &NSString::from_str(reason),
            );
            Self { activity }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = reason;
            Self {}
        }
    }
}

impl Drop for PowerHold {
    fn drop(&mut self) {
        #[cfg(target_os = "macos")]
        {
            use objc2_foundation::NSProcessInfo;
            // SAFETY: `activity` — ровно тот объект, что вернул beginActivity.
            unsafe { NSProcessInfo::processInfo().endActivity(&self.activity) };
        }
    }
}
