// Паспорт машины (openspec/changes/add-machine-passport): команды для окна настроек и
// MAIN_WIN. Сама логика — `crate::passport`.

use crate::passport::{self, Passport, RefreshInput};

/// Текущий паспорт; `None` — ещё не собран (MAIN_WIN зовёт `refresh` после загрузки).
#[tauri::command]
#[specta::specta]
pub fn machine_passport_get() -> Option<Passport> {
    passport::current()
}

/// Найти программы и модели заново, собрать железо. Проверку стрима не гоняет —
/// её итог берётся из кеша, а нужна ли новая, говорит `streamNeeded`.
#[tauri::command]
#[specta::specta]
pub async fn machine_passport_refresh(
    app: tauri::AppHandle,
    input: RefreshInput,
) -> Result<Passport, String> {
    tokio::task::spawn_blocking(move || passport::refresh(&app, input))
        .await
        .map_err(|e| format!("паспорт: {e}"))
}

/// Проверка стрима. Без `force` — только если нужна. Зовёт MAIN_WIN в простое.
#[tauri::command]
#[specta::specta]
pub async fn machine_passport_stream_check(
    app: tauri::AppHandle,
    force: Option<bool>,
) -> Result<Passport, String> {
    let force = force.unwrap_or(false);
    tokio::task::spawn_blocking(move || passport::stream_check(&app, force))
        .await
        .map_err(|e| format!("проверка стрима: {e}"))?
}
