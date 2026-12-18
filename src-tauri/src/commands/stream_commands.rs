// Эфир (openspec/changes/add-stream-runner): команды окна эфира STREAM_WIN и временный
// вход прототипа пути кадра. Логика — `crate::stream`.
//
// `stream_proto_start` / `stream_proto_stop` — временные (design Д15), удаляются вместе
// с кнопкой, когда путь кадра покроет `stream_run` (задача 7.2).

use tauri::ipc::Channel;

use crate::stream::proto::{self, StreamProtoArgs, StreamProtoStarted};
use crate::stream::{StreamPushMeta, StreamWinMsg, StreamWindowConfig};

/// Прототип: тестовая сцена в скрытом окне → RTMP на `url`, `minutes` минут.
/// Возвращается сразу после подготовки; эфир идёт в фоне, счётчики — в папке прогона.
#[tauri::command]
#[specta::specta]
pub async fn stream_proto_start(app: tauri::AppHandle, args: StreamProtoArgs) -> Result<StreamProtoStarted, String> {
    tokio::task::spawn_blocking(move || proto::start(app, args))
        .await
        .map_err(|e| format!("прототип эфира: {e}"))?
}

/// Прототип: остановить. `false` — эфира не было.
#[tauri::command]
#[specta::specta]
pub fn stream_proto_stop() -> bool {
    proto::stop("остановлено кнопкой")
}

/// STREAM_WIN: отдать свой `Channel` (такты, стоп) и получить настройки сцены.
#[tauri::command]
#[specta::specta]
pub fn stream_window_attach(
    webview: tauri::Webview,
    channel: Channel<StreamWinMsg>,
) -> Result<StreamWindowConfig, String> {
    proto::attach(webview.label(), channel)
}

/// STREAM_WIN: `ready` (сообщение — JSON подробностей), `error`, `info` (в журнал прогона).
#[tauri::command]
#[specta::specta]
pub fn stream_window_state(webview: tauri::Webview, state: String, message: Option<String>) -> Result<(), String> {
    proto::window_state(webview.label(), &state, message)
}

/// STREAM_WIN: пакет H.264 (`video`) или блок PCM s16le (`audio`) в base64 (транспорт т1,
/// design Д2). Асинхронная — чтобы 60 вызовов в секунду не шли через главный поток.
#[tauri::command]
#[specta::specta]
pub async fn stream_push(kind: String, payload_b64: String, meta: StreamPushMeta) -> Result<(), String> {
    proto::push(&kind, &payload_b64, meta)
}
