//! Эфир на машине (openspec/changes/add-stream-runner).
//!
//! Путь кадра (design Д1–Д3): Rust задаёт такт → скрытое окно STREAM_WIN рисует сцену и
//! кодирует кадр `VideoEncoder`'ом → пакет H.264 и блок PCM возвращаются в Rust
//! (`stream_push`) → FLV-писатель → stdin ffmpeg (`-c:v copy`, звук → AAC) → RTMP(S).
//!
//! | модуль | что |
//! |---|---|
//! | `tick` | поток такта с абсолютными дедлайнами, ворота «кадр в пути» |
//! | `flv` | FLV-писатель (м1): заголовок AVC из avcC, кадры, PCM 44,1 кГц |
//! | `ffmpeg` | процесс ffmpeg эфира: очередь в stdin, разбор `-progress` |
//! | `window` | окно STREAM_WIN (скрытое, без притормаживания) |
//! | `power` | запрет сна и App Nap (macOS) |
//! | `proto` | прототип (группа 1): временный вход `stream_proto_start/stop` |
//!
//! Сессия эфира из очереди сайта (`session`, `reporter`) — группы 2 и 6.

pub mod ffmpeg;
pub mod flv;
pub mod power;
pub mod proto;
pub mod tick;
pub mod window;

use serde::{Deserialize, Serialize};

/// Такт для окна эфира.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TickMsg {
    /// Номер такта; время кадра — `n / fps`.
    pub n: u64,
    /// Первый ещё не запрошенный сэмпл звука (44,1 кГц).
    pub audio_from: u64,
    /// Сколько сэмплов отдать: звук до конца этого такта, включая пропущенные такты.
    pub audio_count: u64,
    /// Сделать этот кадр опорным.
    pub key_frame: bool,
}

/// Конец эфира для окна.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StopMsg {
    pub reason: String,
}

/// Сообщения окну эфира через `Channel` (`stream_window_attach`). `Apply` и `Snapshot` —
/// группы 6.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum StreamWinMsg {
    Tick(TickMsg),
    Stop(StopMsg),
}

/// Тестовый ролик сцены прототипа: видео 1080p со своей звуковой дорожкой и та же
/// дорожка в PCM s16le 44,1 кГц стерео (design Д5).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StreamTestVideo {
    pub video_path: String,
    pub pcm_path: String,
    /// Длина дорожки в сэмплах — она же длина круга ролика.
    pub pcm_samples: u64,
}

/// Что получает окно эфира при подключении.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StreamWindowConfig {
    pub session_id: String,
    /// Сцена: пока только `proto` (тестовая сцена прототипа).
    pub scene: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub video_kbps: u32,
    pub keyframe_sec: u32,
    pub audio_rate: u32,
    pub audio_channels: u32,
    pub test_video: Option<StreamTestVideo>,
}

/// Подробности пакета от окна. Поля по виду: `video` — `n`, `key`, `avccB64`; `audio` —
/// `from`. Остальное — диагностика прототипа (мс, со стороны окна).
#[derive(Debug, Clone, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct StreamPushMeta {
    #[specta(optional)]
    pub n: Option<u64>,
    #[specta(optional)]
    pub key: Option<bool>,
    /// avcC (base64) — у первого пакета и при смене настроек кодировщика.
    #[specta(optional)]
    pub avcc_b64: Option<String>,
    /// Первый сэмпл блока звука.
    #[specta(optional)]
    pub from: Option<u64>,
    /// Кодирование base64 этого пакета в окне.
    #[specta(optional)]
    pub ser_ms: Option<f64>,
    /// Время прошлого вызова `stream_push` туда-обратно.
    #[specta(optional)]
    pub invoke_ms: Option<f64>,
    /// От `encode()` до выхода пакета.
    #[specta(optional)]
    pub enc_ms: Option<f64>,
    /// Отрисовка кадра сценой.
    #[specta(optional)]
    pub render_ms: Option<f64>,
    /// Расхождение `<video>` с временем такта (со знаком).
    #[specta(optional)]
    pub video_drift_ms: Option<f64>,
    /// Перемоток `<video>` с начала эфира.
    #[specta(optional)]
    pub video_seeks: Option<u64>,
    /// Тактов, на которых кадр `<video>` не сдвинулся, хотя должен был.
    #[specta(optional)]
    pub video_stalls: Option<u64>,
}
