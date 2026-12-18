//! Прототип пути кадра (tasks 1.1–1.4, design Д15).
//!
//! Временный вход: `stream_proto_start({ url, minutes, scene })` / `stream_proto_stop()`,
//! кнопка в dev-режиме главного окна и папка-«почтовый ящик» для скрипта замера
//! `scripts/stream-proto/run.mjs` (только debug-сборка). Удаляются, когда путь кадра
//! покроет `stream_run` (задача 7.2); окно, такт, FLV, ffmpeg и счётчики остаются.
//!
//! Ход:
//! 1. тестовый ролик (1080p, свой щелчок и вспышка, дорожка в PCM) — один раз в
//!    `<app_data>/stream-proto/assets/`;
//! 2. ffmpeg эфира ждёт FLV в stdin; окно STREAM_WIN создаётся скрытым и подключается
//!    (`stream_window_attach`), готовит сцену и кодировщик и говорит `ready`;
//! 3. такт из Rust → окно рисует, кодирует, шлёт пакет и звук (`stream_push`) → FLV →
//!    ffmpeg; через `minutes` или по `stream_proto_stop` — остановка;
//! 4. всё пишется в папку прогона: `session.json` (pid'ы для замера), `stats.jsonl`
//!    (счётчики раз в секунду), `events.log`, в конце `summary.json`.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use super::ffmpeg::{self, FfmpegProgress, Sender, Sink, SinkError, WriterStats};
use super::flv::{self, FlvMuxer, StreamMeta};
use super::power::PowerHold;
use super::tick::{self, Offer, Step, SystemClock, TickGate};
use super::{window, StopMsg, StreamPushMeta, StreamTestVideo, StreamWinMsg, StreamWindowConfig, TickMsg};
use crate::commands::ffmpeg_commands::resolve_program_path;
use crate::commands::settings_commands::AppSettingsState;

/// Локальный приёмник задач 1.3–1.4.
pub const DEFAULT_URL: &str = "rtmp://127.0.0.1:1935/live/test";

const WIDTH: u32 = 1920;
const HEIGHT: u32 = 1080;
const FPS: u32 = 30;
const DEFAULT_KBPS: u32 = 6000;
const KEYFRAME_SEC: u32 = 2;
const AUDIO_KBPS: u32 = 128;
/// Ролик, шрифты, кодировщик — окну на подготовку.
const READY_TIMEOUT: Duration = Duration::from_secs(90);
/// Пакет кадра не пришёл за столько — кодировщик его выбросил, ворота открываются.
const STALE_PACKET: Duration = Duration::from_millis(500);
/// Очередь в stdin ffmpeg: ~4 с пакетов (видео + звук = 60 в секунду).
const SINK_QUEUE: usize = 240;

/// Версия тестового ролика: правка рецепта ниже = новая версия (старый файл не
/// подхватится).
const CLIP_VERSION: &str = "v1";
const CLIP_SECONDS: u32 = 20;

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StreamProtoArgs {
    /// Куда слать: адрес площадки с ключом; пусто — локальный приёмник `DEFAULT_URL`.
    pub url: String,
    /// Сколько минут идёт эфир, потом останавливается сам.
    pub minutes: f64,
    /// Сцена окна эфира: пока только `proto`.
    pub scene: String,
    /// Папка прогона; нет — `<app_data>/stream-proto/runs/<время>`.
    #[serde(default)]
    #[specta(optional)]
    pub out_dir: Option<String>,
    /// Видеобитрейт, кбит/с (1500–9000), по умолчанию 6000.
    #[serde(default)]
    #[specta(optional)]
    pub kbps: Option<u32>,
    /// Не брать запрет сна и App Nap — проверить, нужен ли он вообще.
    #[serde(default)]
    #[specta(optional)]
    pub no_activity: Option<bool>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StreamProtoStarted {
    pub session_id: String,
    pub out_dir: String,
}

// ───────────────────────────── журнал прогона ─────────────────────────────

#[derive(Clone)]
struct EventLog(Arc<Mutex<Option<File>>>);

impl EventLog {
    fn open(path: &Path) -> Self {
        let file = OpenOptions::new().create(true).append(true).open(path).ok();
        Self(Arc::new(Mutex::new(file)))
    }
    fn line(&self, text: &str) {
        eprintln!("[stream-proto] {text}");
        let stamp = chrono::Local::now().format("%H:%M:%S%.3f");
        if let Ok(mut f) = self.0.lock() {
            if let Some(f) = f.as_mut() {
                let _ = writeln!(f, "{stamp} {text}");
            }
        }
    }
}

// ───────────────────────────── сессия ─────────────────────────────

enum WinPhase {
    Loading,
    Ready(Value),
    Failed(String),
}

struct Out {
    mux: FlvMuxer,
    sink: Option<Sink>,
    last_video_n: Option<u64>,
}

#[derive(Default)]
struct Counters {
    ticks_fired: AtomicU64,
    ticks_late: AtomicU64,
    max_late_us: AtomicU64,
    video_packets: AtomicU64,
    key_packets: AtomicU64,
    video_bytes: AtomicU64,
    audio_blocks: AtomicU64,
    audio_samples: AtomicU64,
    audio_gap_samples: AtomicU64,
    audio_overlap_samples: AtomicU64,
    push_calls: AtomicU64,
    push_b64_bytes: AtomicU64,
    rust_decode_us: AtomicU64,
    js_ser_us: AtomicU64,
    js_invoke_us: AtomicU64,
    enc_us: AtomicU64,
    enc_max_us: AtomicU64,
    render_us: AtomicU64,
    render_max_us: AtomicU64,
    order_errors: AtomicU64,
    video_seeks: AtomicU64,
    video_stalls: AtomicU64,
    sink_full_events: AtomicU64,
}

fn ms_to_us(ms: f64) -> u64 {
    if ms.is_finite() && ms > 0.0 {
        (ms * 1000.0).round() as u64
    } else {
        0
    }
}

pub struct Session {
    id: String,
    out_dir: PathBuf,
    config: StreamWindowConfig,
    url_for_log: String,
    minutes: f64,
    no_activity: bool,
    ffmpeg_path: String,
    created: Instant,
    started_at: String,
    events: EventLog,
    stop: AtomicBool,
    stop_reason: Mutex<Option<String>>,
    closing: AtomicBool,
    finished: AtomicBool,
    win: Mutex<WinPhase>,
    win_cv: Condvar,
    window_info: Mutex<Value>,
    channel: Mutex<Option<Channel<StreamWinMsg>>>,
    gate: Mutex<TickGate>,
    out: Mutex<Out>,
    sender: Mutex<Option<Sender>>,
    ffmpeg_pid: u32,
    progress: Arc<Mutex<FfmpegProgress>>,
    writer: Arc<WriterStats>,
    counters: Counters,
    /// Последнее и наибольшее по модулю расхождение `<video>` с тактом, мс.
    drift: Mutex<(f64, f64)>,
    live_since: Mutex<Option<Instant>>,
    web_content_pid: AtomicI64,
}

static CURRENT: Mutex<Option<Arc<Session>>> = Mutex::new(None);
/// Два одновременных старта не должны оба пройти проверку «эфира нет».
static START: Mutex<()> = Mutex::new(());

fn current() -> Option<Arc<Session>> {
    CURRENT.lock().ok().and_then(|g| g.clone())
}

impl Session {
    fn request_stop(&self, reason: impl Into<String>) {
        let reason = reason.into();
        if let Ok(mut r) = self.stop_reason.lock() {
            if r.is_none() {
                self.events.line(&format!("остановка: {reason}"));
                *r = Some(reason);
            }
        }
        self.stop.store(true, Ordering::SeqCst);
        self.win_cv.notify_all();
    }

    fn stop_reason(&self) -> Option<String> {
        self.stop_reason.lock().ok().and_then(|r| r.clone())
    }

    /// Ждать `ready` окна. Ошибка окна, остановка или таймаут — `Err`.
    fn wait_ready(&self, timeout: Duration) -> Result<Value, String> {
        let deadline = Instant::now() + timeout;
        let mut phase = self.win.lock().map_err(|_| "замок окна отравлен")?;
        loop {
            match &*phase {
                WinPhase::Ready(info) => return Ok(info.clone()),
                WinPhase::Failed(msg) => return Err(format!("окно эфира: {msg}")),
                WinPhase::Loading => {}
            }
            if self.stop.load(Ordering::SeqCst) {
                return Err(self.stop_reason().unwrap_or_else(|| "остановлено".into()));
            }
            let now = Instant::now();
            if now >= deadline {
                return Err(format!("окно эфира не сказало «готово» за {} с", timeout.as_secs()));
            }
            phase = self
                .win_cv
                .wait_timeout(phase, deadline - now)
                .map_err(|_| "замок окна отравлен")?
                .0;
        }
    }

    fn send_to_window(&self, msg: StreamWinMsg) -> Result<(), String> {
        let ch = self.channel.lock().map_err(|_| "замок канала отравлен")?;
        match ch.as_ref() {
            Some(ch) => ch.send(msg).map_err(|e| e.to_string()),
            None => Err("окно эфира не подключено".into()),
        }
    }

    fn sink_send(&self, sink: Option<&Sink>, bytes: Vec<u8>) {
        let Some(sink) = sink else { return };
        match sink.send(bytes) {
            Ok(()) => {}
            Err(SinkError::Full) => {
                // Не чаще раза в 100 случаев — журнал не должен расти от затора.
                if self.counters.sink_full_events.fetch_add(1, Ordering::Relaxed) % 100 == 0 {
                    self.events.line("очередь в ffmpeg полна — данные отброшены");
                }
            }
            Err(SinkError::Closed) => self.request_stop("ffmpeg не принимает данные"),
        }
    }

    fn session_json(&self) -> Value {
        json!({
            "sessionId": self.id,
            "startedAt": self.started_at,
            "outDir": self.out_dir.to_string_lossy(),
            "url": self.url_for_log,
            "minutes": self.minutes,
            "fps": self.config.fps,
            "width": self.config.width,
            "height": self.config.height,
            "videoKbps": self.config.video_kbps,
            "keyframeSec": self.config.keyframe_sec,
            "audioKbps": AUDIO_KBPS,
            "activity": !self.no_activity,
            "transport": "t1 stream_push base64",
            "muxer": "m1 FLV в stdin",
            "pids": {
                "app": std::process::id(),
                "ffmpeg": self.ffmpeg_pid,
                "webContent": match self.web_content_pid.load(Ordering::Relaxed) { 0 => Value::Null, p => json!(p) },
            },
            "ffmpegPath": self.ffmpeg_path,
            "testVideo": self.config.test_video,
            "window": self.window_info.lock().map(|v| v.clone()).unwrap_or(Value::Null),
            "platform": std::env::consts::OS,
        })
    }

    fn write_session_json(&self) {
        let body = serde_json::to_vec_pretty(&self.session_json()).unwrap_or_default();
        if let Err(e) = crate::commands::fs_commands::write_atomic(&self.out_dir.join("session.json"), &body) {
            self.events.line(&format!("session.json не записан: {e}"));
        }
    }

    fn stats(&self) -> Value {
        let c = &self.counters;
        let g = |a: &AtomicU64| a.load(Ordering::Relaxed);
        let ms = |a: &AtomicU64| a.load(Ordering::Relaxed) as f64 / 1000.0;
        let gate = self.gate.lock().map(|g| (g.sent, g.lost, g.stale, g.audio_requested())).unwrap_or_default();
        let audio_written = self.out.lock().map(|o| o.mux.audio_next()).unwrap_or(0);
        let progress = self.progress.lock().map(|p| p.clone()).unwrap_or_default();
        let w = &self.writer;
        let (drift_last, drift_max) = self.drift.lock().map(|d| *d).unwrap_or_default();
        let live = self.live_since.lock().ok().and_then(|l| *l).map(|t| t.elapsed().as_secs_f64());
        let phase = if self.finished.load(Ordering::Relaxed) {
            "ended"
        } else if self.closing.load(Ordering::Relaxed) {
            "stopping"
        } else if live.is_some() {
            "live"
        } else {
            "preparing"
        };
        json!({
            "t": (self.created.elapsed().as_secs_f64() * 1000.0).round() / 1000.0,
            "liveSec": live.map(|v| (v * 1000.0).round() / 1000.0),
            "phase": phase,
            "ticks": {
                "fired": g(&c.ticks_fired),
                "sent": gate.0,
                "lost": gate.1,
                "stale": gate.2,
                "lateSkipped": g(&c.ticks_late),
                "maxLateMs": ms(&c.max_late_us),
            },
            "video": {
                "packets": g(&c.video_packets),
                "keys": g(&c.key_packets),
                "bytes": g(&c.video_bytes),
                "orderErrors": g(&c.order_errors),
            },
            "audio": {
                "blocks": g(&c.audio_blocks),
                "samples": g(&c.audio_samples),
                "gapSamples": g(&c.audio_gap_samples),
                "overlapSamples": g(&c.audio_overlap_samples),
                "requested": gate.3,
                "written": audio_written,
            },
            "push": {
                "calls": g(&c.push_calls),
                "b64Bytes": g(&c.push_b64_bytes),
                "rustDecodeMs": ms(&c.rust_decode_us),
                "jsSerMs": ms(&c.js_ser_us),
                "jsInvokeMs": ms(&c.js_invoke_us),
            },
            "window": {
                "encMsTotal": ms(&c.enc_us),
                "encMsMax": ms(&c.enc_max_us),
                "renderMsTotal": ms(&c.render_us),
                "renderMsMax": ms(&c.render_max_us),
                "videoDriftMs": drift_last,
                "videoDriftMaxMs": drift_max,
                "videoSeeks": g(&c.video_seeks),
                "videoStalls": g(&c.video_stalls),
                "webContentPid": match self.web_content_pid.load(Ordering::Relaxed) { 0 => Value::Null, p => json!(p) },
            },
            "writer": {
                "bytes": w.bytes.load(Ordering::Relaxed),
                "writes": w.writes.load(Ordering::Relaxed),
                "queued": w.queued.load(Ordering::Relaxed),
                "dropped": w.dropped.load(Ordering::Relaxed),
                "gapsOver1s": w.gaps_over_1s.load(Ordering::Relaxed),
                "maxGapMs": w.max_gap_ms.load(Ordering::Relaxed),
                "failed": w.failed.load(Ordering::Relaxed),
            },
            "ffmpeg": progress,
        })
    }
}

// ───────────────────────────── тестовый ролик ─────────────────────────────

/// Рецепт тестового ролика (design Д15): `testsrc2` 1080p30, притушенный, чтобы белая
/// вспышка выделялась; кадры 150 и 450 (5 и 15 с) — белые целиком. Звук: тихий гул
/// 330 Гц в обоих каналах и щелчок (10 мс, 3 кГц) в ПРАВОМ канале в 5 и 15 с — в тот же
/// момент, что вспышка. Общий щелчок сцены — в ЛЕВОМ канале, так что анализ различает,
/// чей щелчок слышен.
pub fn clip_args(encoder: &str, out: &Path) -> Vec<String> {
    let video = format!(
        "testsrc2=size={WIDTH}x{HEIGHT}:rate={FPS}:duration={CLIP_SECONDS},lutyuv=y=val*0.55,\
         drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='eq(n,{f1})+eq(n,{f2})'",
        f1 = 5 * FPS,
        f2 = 15 * FPS,
    );
    let audio = format!(
        "aevalsrc=exprs='0.05*sin(2*PI*330*t)|0.05*sin(2*PI*330*t)+0.8*sin(2*PI*3000*t)*between(mod(t,10),5,5.01)'\
         :s={rate}:d={CLIP_SECONDS}",
        rate = flv::AUDIO_RATE,
    );
    let mut args: Vec<String> = ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", &video, "-f", "lavfi", "-i", &audio]
        .iter()
        .map(|s| s.to_string())
        .collect();
    args.extend(["-c:v", encoder].iter().map(|s| s.to_string()));
    if encoder == "libx264" {
        args.extend(["-preset", "veryfast"].iter().map(|s| s.to_string()));
    }
    args.extend(
        [
            "-b:v", "8M", "-g", "30", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2",
            "-shortest", "-movflags", "+faststart",
        ]
        .iter()
        .map(|s| s.to_string()),
    );
    args.push(out.to_string_lossy().to_string());
    args
}

/// Дорожка ролика → PCM s16le 44,1 кГц стерео ровно на длину ролика (design Д5: так же
/// машина раскладывает звук видеослоёв при подготовке).
pub fn pcm_args(clip: &Path, out: &Path) -> Vec<String> {
    let samples = CLIP_SECONDS as u64 * flv::AUDIO_RATE as u64;
    vec![
        "-y".into(), "-hide_banner".into(), "-loglevel".into(), "error".into(),
        "-i".into(), clip.to_string_lossy().to_string(),
        "-vn".into(),
        "-af".into(), format!("apad=whole_len={samples},atrim=end_sample={samples}"),
        "-f".into(), "s16le".into(), "-ar".into(), "44100".into(), "-ac".into(), "2".into(),
        out.to_string_lossy().to_string(),
    ]
}

fn run_ffmpeg(ffmpeg: &str, args: &[String]) -> Result<(), String> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = crate::passport::run_cmd(Path::new(ffmpeg), &refs, Duration::from_secs(180))?;
    if out.code == 0 {
        Ok(())
    } else {
        let tail: String = out.stderr.trim().chars().rev().take(400).collect::<Vec<_>>().into_iter().rev().collect();
        Err(format!("код {}: {tail}", out.code))
    }
}

fn ensure_test_clip(app_data: &Path, ffmpeg: &str, events: &EventLog) -> Result<StreamTestVideo, String> {
    let dir = app_data.join("stream-proto").join("assets");
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let clip = dir.join(format!("clip-{CLIP_VERSION}.mp4"));
    let pcm = dir.join(format!("clip-{CLIP_VERSION}.pcm"));
    if !clip.exists() {
        let tmp = dir.join(format!("clip-{CLIP_VERSION}.part.mp4"));
        let mut last = String::new();
        let mut done = false;
        for encoder in ["libx264", "h264_videotoolbox", "h264_mf"] {
            events.line(&format!("тестовый ролик: кодирую {encoder}…"));
            match run_ffmpeg(ffmpeg, &clip_args(encoder, &tmp)) {
                Ok(()) => {
                    done = true;
                    break;
                }
                Err(e) => last = format!("{encoder}: {e}"),
            }
        }
        if !done {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("тестовый ролик не собран: {last}"));
        }
        std::fs::rename(&tmp, &clip).map_err(|e| format!("{}: {e}", clip.display()))?;
    }
    if !pcm.exists() {
        let tmp = dir.join(format!("clip-{CLIP_VERSION}.part.pcm"));
        run_ffmpeg(ffmpeg, &pcm_args(&clip, &tmp)).map_err(|e| format!("дорожка ролика в PCM: {e}"))?;
        std::fs::rename(&tmp, &pcm).map_err(|e| format!("{}: {e}", pcm.display()))?;
    }
    let bytes = std::fs::metadata(&pcm).map_err(|e| format!("{}: {e}", pcm.display()))?.len();
    let pcm_samples = bytes / flv::BYTES_PER_FRAME as u64;
    if pcm_samples < flv::AUDIO_RATE as u64 {
        return Err(format!("дорожка ролика слишком короткая: {pcm_samples} сэмплов"));
    }
    Ok(StreamTestVideo {
        video_path: clip.to_string_lossy().to_string(),
        pcm_path: pcm.to_string_lossy().to_string(),
        pcm_samples,
    })
}

// ───────────────────────────── вход ─────────────────────────────

/// Проверка входа → (адрес, битрейт). Пустой адрес — локальный приёмник.
fn validate(args: &StreamProtoArgs) -> Result<(String, u32), String> {
    if args.scene != "proto" {
        return Err(format!("сцена «{}» прототипу неизвестна — есть только «proto»", args.scene));
    }
    if !(args.minutes > 0.0 && args.minutes <= 24.0 * 60.0) {
        return Err(format!("minutes = {} — нужно от 0 до 1440", args.minutes));
    }
    let url = if args.url.trim().is_empty() { DEFAULT_URL.to_string() } else { args.url.trim().to_string() };
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("rtmp://") || lower.starts_with("rtmps://")) {
        return Err("адрес эфира должен начинаться с rtmp:// или rtmps://".into());
    }
    let kbps = args.kbps.unwrap_or(DEFAULT_KBPS);
    if !(1500..=9000).contains(&kbps) {
        return Err(format!("битрейт {kbps} кбит/с вне 1500–9000"));
    }
    Ok((url, kbps))
}

/// Запустить прототип. Блокирует на время подготовки (ролик собирается один раз),
/// эфир идёт в своих потоках.
pub fn start(app: AppHandle, args: StreamProtoArgs) -> Result<StreamProtoStarted, String> {
    let (url, kbps) = validate(&args)?;
    let _start = START.lock().map_err(|_| "замок старта отравлен")?;
    if let Some(s) = current() {
        if !s.finished.load(Ordering::SeqCst) {
            return Err(format!("прототип эфира уже идёт: {}", s.out_dir.display()));
        }
    }

    let app_data = app.path().app_data_dir().map_err(|e| format!("папка данных программы: {e}"))?;
    let out_dir = match args.out_dir.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => app_data
            .join("stream-proto")
            .join("runs")
            .join(chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()),
    };
    std::fs::create_dir_all(&out_dir).map_err(|e| format!("{}: {e}", out_dir.display()))?;
    let events = EventLog::open(&out_dir.join("events.log"));

    let (ffmpeg_path, _ffprobe) = {
        let settings = app.state::<Mutex<AppSettingsState>>();
        (resolve_program_path("ffmpeg", &settings), resolve_program_path("ffprobe", &settings))
    };
    events.line(&format!("ffmpeg: {ffmpeg_path}"));
    let test_video = ensure_test_clip(&app_data, &ffmpeg_path, &events)?;

    let args_ff = ffmpeg::sender_args(&url, AUDIO_KBPS);
    let url_for_log = ffmpeg::redact_url(&url);
    events.line(&format!("ffmpeg эфира: {}", ffmpeg::args_for_log(&args_ff, &url)));
    let log_for_ffmpeg = events.clone();
    let (sender, sink) = Sender::spawn(Path::new(&ffmpeg_path), &args_ff, SINK_QUEUE, move |line| {
        log_for_ffmpeg.line(&format!("ffmpeg: {line}"));
    })?;

    let id = uuid::Uuid::new_v4().to_string()[..8].to_string();
    let config = StreamWindowConfig {
        session_id: id.clone(),
        scene: args.scene.clone(),
        width: WIDTH,
        height: HEIGHT,
        fps: FPS,
        video_kbps: kbps,
        keyframe_sec: KEYFRAME_SEC,
        audio_rate: flv::AUDIO_RATE,
        audio_channels: flv::AUDIO_CHANNELS,
        test_video: Some(test_video),
    };
    let session = Arc::new(Session {
        id: id.clone(),
        out_dir: out_dir.clone(),
        config,
        url_for_log,
        minutes: args.minutes,
        no_activity: args.no_activity.unwrap_or(false),
        ffmpeg_path,
        created: Instant::now(),
        started_at: chrono::Local::now().to_rfc3339(),
        events,
        stop: AtomicBool::new(false),
        stop_reason: Mutex::new(None),
        closing: AtomicBool::new(false),
        finished: AtomicBool::new(false),
        win: Mutex::new(WinPhase::Loading),
        win_cv: Condvar::new(),
        window_info: Mutex::new(Value::Null),
        channel: Mutex::new(None),
        gate: Mutex::new(TickGate::new(FPS, STALE_PACKET)),
        out: Mutex::new(Out {
            mux: FlvMuxer::new(StreamMeta { width: WIDTH, height: HEIGHT, fps: FPS, video_kbps: kbps }),
            sink: Some(sink),
            last_video_n: None,
        }),
        ffmpeg_pid: sender.pid,
        progress: sender.progress.clone(),
        writer: sender.stats.clone(),
        sender: Mutex::new(Some(sender)),
        counters: Counters::default(),
        drift: Mutex::new((0.0, 0.0)),
        live_since: Mutex::new(None),
        web_content_pid: AtomicI64::new(0),
    });
    session.write_session_json();
    session.events.line(&format!(
        "старт {id}: {} мин, {kbps} кбит/с, адрес {}",
        args.minutes, session.url_for_log
    ));
    *CURRENT.lock().map_err(|_| "замок сессии отравлен")? = Some(session.clone());

    let (s1, a1) = (session.clone(), app.clone());
    std::thread::Builder::new()
        .name("stream-proto".into())
        .spawn(move || run_session(a1, s1))
        .map_err(|e| format!("поток эфира: {e}"))?;
    let (s2, a2) = (session.clone(), app);
    std::thread::Builder::new()
        .name("stream-proto-stats".into())
        .spawn(move || stats_loop(a2, s2))
        .map_err(|e| format!("поток счётчиков: {e}"))?;

    Ok(StreamProtoStarted { session_id: id, out_dir: out_dir.to_string_lossy().to_string() })
}

/// Остановить прототип; `false` — эфира нет.
pub fn stop(reason: &str) -> bool {
    match current() {
        Some(s) if !s.finished.load(Ordering::SeqCst) => {
            s.request_stop(reason);
            true
        }
        _ => false,
    }
}

fn run_session(app: AppHandle, s: Arc<Session>) {
    let outcome = live(&app, &s);
    if let Err(e) = &outcome {
        s.request_stop(e.clone());
    }
    let reason = s.stop_reason().unwrap_or_else(|| "время вышло".into());

    // Окно дописывает последний кадр и перестаёт кодировать.
    let _ = s.send_to_window(StreamWinMsg::Stop(StopMsg { reason: reason.clone() }));
    let wait_from = Instant::now();
    while wait_from.elapsed() < Duration::from_millis(1500) {
        let idle = s.gate.lock().map(|g| g.sent == 0 || s.counters.video_packets.load(Ordering::Relaxed) >= g.sent).unwrap_or(true);
        if idle {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    s.closing.store(true, Ordering::SeqCst);
    if let Ok(mut out) = s.out.lock() {
        let tail = out.mux.finish();
        let sink = out.sink.take();
        s.sink_send(sink.as_ref(), tail);
        // `sink` отбрасывается здесь: очередь закрыта, поток записи закроет stdin.
    }
    let sender = s.sender.lock().ok().and_then(|mut g| g.take());
    let (code, killed) = match sender {
        Some(sender) => sender.finish(Duration::from_secs(10)),
        None => (None, false),
    };
    window::close(&app);
    s.finished.store(true, Ordering::SeqCst);
    let mut summary = s.stats();
    summary["stopReason"] = json!(reason);
    summary["error"] = match &outcome {
        Err(e) => json!(e),
        Ok(()) => Value::Null,
    };
    summary["ffmpegExit"] = json!({ "code": code, "killed": killed });
    summary["session"] = s.session_json();
    if let Ok(body) = serde_json::to_vec_pretty(&summary) {
        let _ = crate::commands::fs_commands::write_atomic(&s.out_dir.join("summary.json"), &body);
    }
    s.events.line(&format!(
        "конец: {reason}; ffmpeg код {:?}{}",
        code,
        if killed { " (убит)" } else { "" }
    ));
}

/// Окно, ожидание готовности, такт. Возвращается по концу такта.
fn live(app: &AppHandle, s: &Arc<Session>) -> Result<(), String> {
    window::open(app, s.config.width, s.config.height)?;
    s.events.line("окно эфира создано (скрытое)");
    let info = s.wait_ready(READY_TIMEOUT)?;
    s.events.line(&format!("окно готово: {info}"));
    if let Some(pid) = window::web_content_pid(app) {
        s.web_content_pid.store(pid as i64, Ordering::Relaxed);
    }
    if let Ok(mut w) = s.window_info.lock() {
        *w = info;
    }
    s.write_session_json();

    let _hold = (!s.no_activity).then(|| PowerHold::begin("Эфир: прототип пути кадра"));
    if s.no_activity {
        s.events.line("запрет сна и App Nap НЕ взят (noActivity)");
    }

    let fps = s.config.fps;
    let end_tick = (s.minutes * 60.0 * fps as f64).round() as u64;
    let key_every = (fps * s.config.keyframe_sec) as u64;
    let mut last_key: Option<u64> = None;
    let mut prev_n: Option<u64> = None;
    let mut clock = SystemClock::new();
    if let Ok(mut l) = s.live_since.lock() {
        *l = Some(Instant::now());
    }
    s.events.line(&format!("такт пошёл: {end_tick} тактов"));
    let counters = tick::run(&mut clock, fps, |n, late| {
        if s.stop.load(Ordering::SeqCst) || n >= end_tick {
            return Step::Stop;
        }
        let c = &s.counters;
        c.ticks_fired.fetch_add(1, Ordering::Relaxed);
        if let Some(p) = prev_n {
            if n > p + 1 {
                c.ticks_late.fetch_add(n - p - 1, Ordering::Relaxed);
            }
        }
        prev_n = Some(n);
        c.max_late_us.fetch_max(late.as_micros() as u64, Ordering::Relaxed);

        let now = tick::deadline(n, fps) + late;
        let offer = s.gate.lock().map(|mut g| g.offer(n, now)).unwrap_or(Offer::Lost);
        if let Offer::Send { audio_from, audio_count } = offer {
            let key_frame = last_key.map_or(true, |k| n >= k + key_every);
            if key_frame {
                last_key = Some(n);
            }
            let msg = StreamWinMsg::Tick(TickMsg { n, audio_from, audio_count, key_frame });
            if let Err(e) = s.send_to_window(msg) {
                s.request_stop(format!("окно эфира не принимает такт: {e}"));
                return Step::Stop;
            }
        }
        Step::Continue
    });
    s.events.line(&format!(
        "такт остановлен: вызовов {}, проспано {}, наибольшее опоздание {:?}",
        counters.fired, counters.late_skipped, counters.max_late
    ));
    Ok(())
}

fn stats_loop(app: AppHandle, s: Arc<Session>) {
    let path = s.out_dir.join("stats.jsonl");
    let mut file = OpenOptions::new().create(true).append(true).open(&path).ok();
    let mut i: u64 = 0;
    loop {
        std::thread::sleep(Duration::from_secs(1));
        i += 1;
        if s.finished.load(Ordering::SeqCst) {
            break;
        }
        if !s.closing.load(Ordering::SeqCst) {
            let exited = s.sender.lock().ok().and_then(|mut g| g.as_mut().and_then(|x| x.exit_code()));
            if let Some(code) = exited {
                let tail = s.sender.lock().ok().and_then(|g| g.as_ref().map(|x| x.log_tail_text(4))).unwrap_or_default();
                s.request_stop(format!("ffmpeg вышел с кодом {code}: {tail}"));
            } else if s.writer.failed.load(Ordering::Relaxed) {
                s.request_stop("запись в stdin ffmpeg оборвалась");
            }
        }
        // WebContent может смениться (падение процесса окна) — перечитываем раз в 10 с.
        if i % 10 == 0 && s.live_since.lock().map(|l| l.is_some()).unwrap_or(false) {
            if let Some(pid) = window::web_content_pid(&app) {
                let old = s.web_content_pid.swap(pid as i64, Ordering::Relaxed);
                if old != pid as i64 {
                    s.events.line(&format!("WebContent окна эфира: pid {pid} (был {old})"));
                    s.write_session_json();
                }
            }
        }
        if let Some(f) = file.as_mut() {
            let _ = writeln!(f, "{}", s.stats());
        }
    }
}

// ───────────────────────────── IPC окна ─────────────────────────────

/// Окно эфира подключило свой `Channel`; в ответ — настройки сцены и кодирования.
pub fn attach(label: &str, channel: Channel<StreamWinMsg>) -> Result<StreamWindowConfig, String> {
    if label != window::LABEL {
        return Err(format!("подключаться к эфиру может только окно {}", window::LABEL));
    }
    let s = current().filter(|s| !s.finished.load(Ordering::SeqCst)).ok_or("эфира нет")?;
    *s.channel.lock().map_err(|_| "замок канала отравлен")? = Some(channel);
    s.events.line("окно подключило канал");
    Ok(s.config.clone())
}

/// Состояние окна: `ready` (сообщение — JSON с подробностями), `error`, `info` (строка в
/// журнал прогона).
pub fn window_state(label: &str, state: &str, message: Option<String>) -> Result<(), String> {
    if label != window::LABEL {
        return Err(format!("состояние эфира сообщает только окно {}", window::LABEL));
    }
    let Some(s) = current().filter(|s| !s.finished.load(Ordering::SeqCst)) else {
        return Ok(());
    };
    let message = message.unwrap_or_default();
    match state {
        "ready" => {
            let info = serde_json::from_str::<Value>(&message).unwrap_or(Value::String(message));
            if let Ok(mut w) = s.win.lock() {
                *w = WinPhase::Ready(info);
            }
            s.win_cv.notify_all();
        }
        "error" => {
            s.events.line(&format!("окно: ошибка: {message}"));
            if let Ok(mut w) = s.win.lock() {
                if matches!(*w, WinPhase::Loading) {
                    *w = WinPhase::Failed(message.clone());
                }
            }
            s.request_stop(format!("окно эфира: {message}"));
        }
        "info" => s.events.line(&format!("окно: {message}")),
        other => return Err(format!("неизвестное состояние окна эфира: {other}")),
    }
    Ok(())
}

/// Пакет от окна (транспорт т1): `video` — пакет H.264 такта `meta.n`, `audio` — блок
/// PCM s16le с сэмпла `meta.from`.
pub fn push(kind: &str, payload_b64: &str, meta: StreamPushMeta) -> Result<(), String> {
    let s = current().ok_or("эфира нет")?;
    if s.closing.load(Ordering::SeqCst) || s.finished.load(Ordering::SeqCst) {
        return Ok(());
    }
    let b64 = base64::engine::general_purpose::STANDARD;
    let started = Instant::now();
    let payload = b64.decode(payload_b64.as_bytes()).map_err(|e| format!("base64 пакета: {e}"))?;
    let avcc = match meta.avcc_b64.as_deref() {
        Some(v) => Some(b64.decode(v.as_bytes()).map_err(|e| format!("base64 avcC: {e}"))?),
        None => None,
    };
    let c = &s.counters;
    c.rust_decode_us.fetch_add(started.elapsed().as_micros() as u64, Ordering::Relaxed);
    c.push_calls.fetch_add(1, Ordering::Relaxed);
    c.push_b64_bytes.fetch_add(payload_b64.len() as u64, Ordering::Relaxed);
    c.js_ser_us.fetch_add(meta.ser_ms.map(ms_to_us).unwrap_or(0), Ordering::Relaxed);
    c.js_invoke_us.fetch_add(meta.invoke_ms.map(ms_to_us).unwrap_or(0), Ordering::Relaxed);

    match kind {
        "video" => {
            let n = meta.n.ok_or("у пакета видео нет n")?;
            let key = meta.key.unwrap_or(false);
            {
                let mut out = s.out.lock().map_err(|_| "замок FLV отравлен")?;
                if out.last_video_n.is_some_and(|prev| n <= prev) {
                    c.order_errors.fetch_add(1, Ordering::Relaxed);
                    return Ok(()); // не по порядку — отбрасываем, ffmpeg не любит метки назад
                }
                match out.mux.video(n, key, avcc.as_deref(), &payload) {
                    Ok(bytes) => {
                        out.last_video_n = Some(n);
                        s.sink_send(out.sink.as_ref(), bytes);
                    }
                    Err(e) => {
                        drop(out);
                        s.request_stop(format!("FLV: {e}"));
                        return Err(e);
                    }
                }
            }
            if let Ok(mut g) = s.gate.lock() {
                g.packet(n);
            }
            c.video_packets.fetch_add(1, Ordering::Relaxed);
            if key {
                c.key_packets.fetch_add(1, Ordering::Relaxed);
            }
            c.video_bytes.fetch_add(payload.len() as u64, Ordering::Relaxed);
            if let Some(v) = meta.enc_ms {
                c.enc_us.fetch_add(ms_to_us(v), Ordering::Relaxed);
                c.enc_max_us.fetch_max(ms_to_us(v), Ordering::Relaxed);
            }
            if let Some(v) = meta.render_ms {
                c.render_us.fetch_add(ms_to_us(v), Ordering::Relaxed);
                c.render_max_us.fetch_max(ms_to_us(v), Ordering::Relaxed);
            }
            if let Some(d) = meta.video_drift_ms.filter(|d| d.is_finite()) {
                if let Ok(mut dr) = s.drift.lock() {
                    dr.0 = d;
                    dr.1 = dr.1.max(d.abs());
                }
            }
            if let Some(v) = meta.video_seeks {
                c.video_seeks.store(v, Ordering::Relaxed);
            }
            if let Some(v) = meta.video_stalls {
                c.video_stalls.store(v, Ordering::Relaxed);
            }
            Ok(())
        }
        "audio" => {
            let from = meta.from.ok_or("у блока звука нет from")?;
            if payload.len() % flv::BYTES_PER_FRAME != 0 {
                return Err(format!("блок звука {} байт — не кратен 4 (s16le стерео)", payload.len()));
            }
            let mut out = s.out.lock().map_err(|_| "замок FLV отравлен")?;
            let w = out.mux.audio(from, &payload);
            s.sink_send(out.sink.as_ref(), w.bytes);
            drop(out);
            c.audio_blocks.fetch_add(1, Ordering::Relaxed);
            c.audio_samples.fetch_add((payload.len() / flv::BYTES_PER_FRAME) as u64, Ordering::Relaxed);
            c.audio_gap_samples.fetch_add(w.gap_samples, Ordering::Relaxed);
            c.audio_overlap_samples.fetch_add(w.overlap_samples, Ordering::Relaxed);
            Ok(())
        }
        other => Err(format!("вид пакета «{other}» прототип не принимает (снимки — задача 6.5)")),
    }
}

// ───────────────────────────── почтовый ящик (debug) ─────────────────────────────

/// Запрос скрипта замера: `{ requestId, args }` в `start.json` или `{ requestId }` в
/// `stop.json`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InboxRequest {
    request_id: String,
    #[serde(default)]
    args: Option<StreamProtoArgs>,
}

/// Только debug-сборка: раз в секунду смотрит `<app_data>/stream-proto/inbox/` —
/// `start.json` / `stop.json` от `scripts/stream-proto/run.mjs`; ответ — в
/// `<requestId>.result.json` рядом. Так скрипт запускает прототип в уже открытой
/// `npm run tauri:dev`, без кнопки и без своего экземпляра программы.
#[cfg(debug_assertions)]
pub fn spawn_dev_inbox(app: AppHandle) {
    let Ok(dir) = app.path().app_data_dir().map(|d| d.join("stream-proto").join("inbox")) else {
        return;
    };
    let _ = std::thread::Builder::new().name("stream-proto-inbox".into()).spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        for name in ["start.json", "stop.json"] {
            let path = dir.join(name);
            if !path.exists() {
                continue;
            }
            let raw = std::fs::read_to_string(&path).unwrap_or_default();
            let _ = std::fs::remove_file(&path);
            let req: InboxRequest = match serde_json::from_str(&raw) {
                Ok(r) => r,
                Err(e) => {
                    eprintln!("[stream-proto] inbox/{name}: {e}");
                    continue;
                }
            };
            let result = if name == "start.json" {
                match req.args {
                    Some(args) => match start(app.clone(), args) {
                        Ok(st) => json!({ "ok": true, "sessionId": st.session_id, "outDir": st.out_dir }),
                        Err(e) => json!({ "ok": false, "error": e }),
                    },
                    None => json!({ "ok": false, "error": "нет args" }),
                }
            } else {
                json!({ "ok": stop("остановлено скриптом замера") })
            };
            let safe: String = req.request_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
            let _ = std::fs::write(dir.join(format!("{safe}.result.json")), result.to_string());
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args() -> StreamProtoArgs {
        StreamProtoArgs {
            url: DEFAULT_URL.into(),
            minutes: 10.0,
            scene: "proto".into(),
            out_dir: None,
            kbps: None,
            no_activity: None,
        }
    }

    #[test]
    fn проверка_входа() {
        assert_eq!(validate(&args()), Ok((DEFAULT_URL.to_string(), 6000)));
        assert_eq!(validate(&StreamProtoArgs { url: " ".into(), ..args() }).unwrap().0, DEFAULT_URL);
        assert!(validate(&StreamProtoArgs { scene: "x".into(), ..args() }).is_err());
        assert!(validate(&StreamProtoArgs { minutes: 0.0, ..args() }).is_err());
        assert!(validate(&StreamProtoArgs { url: "http://x".into(), ..args() }).is_err());
        assert!(validate(&StreamProtoArgs { kbps: Some(20_000), ..args() }).is_err());
        assert_eq!(validate(&StreamProtoArgs { kbps: Some(4500), ..args() }).unwrap().1, 4500);
    }

    #[test]
    fn рецепт_ролика() {
        let a = clip_args("libx264", Path::new("/tmp/c.mp4")).join(" ");
        // Вспышка ровно на кадрах 5 и 15 с, щелчок в правом канале в те же моменты.
        assert!(a.contains("eq(n,150)+eq(n,450)"));
        assert!(a.contains("between(mod(t,10),5,5.01)"));
        assert!(a.contains("-preset veryfast"));
        assert!(a.ends_with("/tmp/c.mp4"));
        let p = pcm_args(Path::new("/tmp/c.mp4"), Path::new("/tmp/c.pcm")).join(" ");
        assert!(p.contains("whole_len=882000,atrim=end_sample=882000"));
        assert!(p.contains("-f s16le -ar 44100 -ac 2"));
    }

    /// Живой прогон пути «пакеты H.264 → FLV-писатель → ffmpeg `-c:v copy` + AAC →
    /// файл» без окна: пакеты делает ffmpeg (Annex B → AVCC), звук — синус. Проверяет,
    /// что ffmpeg принимает наш FLV и на выходе H.264 1080p30 + AAC 44,1 кГц.
    ///   STREAM_FFMPEG="$HOME/Library/Application Support/com.fsmanager.tauri.alexiv/bin/ffmpeg" \
    ///     cargo test --manifest-path src-tauri/Cargo.toml живой_flv_через_ffmpeg -- --ignored --nocapture
    #[test]
    #[ignore]
    fn живой_flv_через_ffmpeg() {
        let Ok(ffmpeg) = std::env::var("STREAM_FFMPEG") else {
            eprintln!("STREAM_FFMPEG не задан — пропуск");
            return;
        };
        let dir = std::env::temp_dir().join(format!("stream-flv-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let es = dir.join("v.h264");
        // 5 с, опорный раз в 60 кадров, без B-кадров — как VideoEncoder в realtime.
        run_ffmpeg(
            &ffmpeg,
            &[
                "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                "testsrc2=size=1920x1080:rate=30:duration=5", "-c:v", "libx264", "-preset", "ultrafast",
                "-bf", "0", "-g", "60", "-pix_fmt", "yuv420p", "-bsf:v", "h264_mp4toannexb", "-f", "h264",
            ]
            .iter()
            .map(|s| s.to_string())
            .chain([es.to_string_lossy().to_string()])
            .collect::<Vec<_>>(),
        )
        .expect("H.264 для теста");
        let annexb = std::fs::read(&es).unwrap();
        let (avcc, frames) = annexb_to_avcc(&annexb);
        assert!(frames.len() >= 150, "кадров {}", frames.len());

        let out = dir.join("out.flv");
        // Тот же набор аргументов, что у эфира, только вместо адреса — файл.
        let args = ffmpeg::sender_args(&out.to_string_lossy(), 128);
        let (sender, sink) = Sender::spawn(Path::new(&ffmpeg), &args, 1000, |l| eprintln!("ffmpeg: {l}")).unwrap();
        let mut mux = FlvMuxer::new(StreamMeta { width: 1920, height: 1080, fps: 30, video_kbps: 6000 });
        for (n, (key, payload)) in frames.iter().enumerate() {
            let n = n as u64;
            let from = tick::audio_end(n, 30) - 1470;
            let mut pcm = Vec::with_capacity(1470 * 4);
            for i in 0..1470u64 {
                let t = (from + i) as f64 / 44100.0;
                let v = ((t * 1000.0 * std::f64::consts::TAU).sin() * 8000.0) as i16;
                pcm.extend_from_slice(&v.to_le_bytes());
                pcm.extend_from_slice(&v.to_le_bytes());
            }
            sink.send(mux.audio(from, &pcm).bytes).unwrap();
            let cfg = (n == 0).then_some(avcc.as_slice());
            sink.send(mux.video(n, *key, cfg, payload).unwrap()).unwrap();
        }
        sink.send(mux.finish()).unwrap();
        drop(sink);
        let progress = sender.progress.clone();
        let stats = sender.stats.clone();
        let (code, killed) = sender.finish(Duration::from_secs(20));
        assert_eq!((code, killed), (Some(0), false));
        // Разбор -progress дошёл до конца, очередь записи пуста, ничего не отброшено.
        let p = progress.lock().unwrap().clone();
        eprintln!("{p:?}");
        assert!(p.ended && p.frame >= 150, "{p:?}");
        assert_eq!(stats.dropped.load(std::sync::atomic::Ordering::Relaxed), 0);
        assert_eq!(stats.queued.load(std::sync::atomic::Ordering::Relaxed), 0);

        let probe = Path::new(&ffmpeg).with_file_name("ffprobe");
        let info = std::process::Command::new(probe)
            .args(["-v", "error", "-show_entries", "stream=codec_name,width,height,r_frame_rate,sample_rate,channels", "-of", "json"])
            .arg(&out)
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&info.stdout);
        eprintln!("{text}");
        assert!(text.contains("\"h264\"") && text.contains("\"aac\""));
        assert!(text.contains("1920") && text.contains("1080") && text.contains("30/1"));
        assert!(text.contains("\"44100\""));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Тестовый ролик по рецепту: собирается, дорожка ровно 20 с, щелчки — только в правом
    /// канале и ровно в 5 и 15 с (там же, где белые кадры ролика).
    ///   STREAM_FFMPEG=… cargo test --manifest-path src-tauri/Cargo.toml живой_тестовый_ролик -- --ignored --nocapture
    #[test]
    #[ignore]
    fn живой_тестовый_ролик() {
        let Ok(ffmpeg) = std::env::var("STREAM_FFMPEG") else {
            eprintln!("STREAM_FFMPEG не задан — пропуск");
            return;
        };
        let dir = std::env::temp_dir().join(format!("stream-clip-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let events = EventLog::open(&dir.join("events.log"));
        let started = Instant::now();
        let tv = ensure_test_clip(&dir, &ffmpeg, &events).expect("ролик");
        eprintln!("ролик за {:?}: {tv:?}", started.elapsed());
        assert_eq!(tv.pcm_samples, 882_000);
        let pcm = std::fs::read(&tv.pcm_path).unwrap();
        let mut onsets: [Vec<u64>; 2] = [Vec::new(), Vec::new()];
        let mut last = [0i64 - 44_100; 2];
        for (i, frame) in pcm.chunks_exact(4).enumerate() {
            for ch in 0..2 {
                let v = i16::from_le_bytes([frame[ch * 2], frame[ch * 2 + 1]]) as i32;
                if v.abs() > 13_107 && i as i64 - last[ch] > 22_050 {
                    onsets[ch].push(i as u64);
                    last[ch] = i as i64;
                }
            }
        }
        eprintln!("щелчки: левый {:?}, правый {:?}", onsets[0], onsets[1]);
        assert!(onsets[0].is_empty(), "в левом канале ролика щелчков быть не должно");
        assert_eq!(onsets[1].len(), 2);
        for (got, want) in onsets[1].iter().zip([220_500u64, 661_500]) {
            assert!((*got as i64 - want as i64).abs() <= 44, "щелчок {got}, ждали {want} (±1 мс)");
        }
        // Повторный вызов ролик не пересобирает.
        let again = Instant::now();
        ensure_test_clip(&dir, &ffmpeg, &events).unwrap();
        assert!(again.elapsed() < Duration::from_secs(1));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Annex B → (avcC, [(опорный?, пакет AVCC)]) — только для живого теста.
    fn annexb_to_avcc(data: &[u8]) -> (Vec<u8>, Vec<(bool, Vec<u8>)>) {
        let mut nalus: Vec<&[u8]> = Vec::new();
        let mut i = 0;
        let mut start: Option<usize> = None;
        while i + 3 <= data.len() {
            let sc3 = data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1;
            if sc3 {
                if let Some(s) = start {
                    let mut end = i;
                    if end > s && data[end - 1] == 0 {
                        end -= 1;
                    }
                    nalus.push(&data[s..end]);
                }
                i += 3;
                start = Some(i);
            } else {
                i += 1;
            }
        }
        if let Some(s) = start {
            nalus.push(&data[s..]);
        }
        let mut sps = None;
        let mut pps = None;
        let mut frames: Vec<(bool, Vec<u8>)> = Vec::new();
        let mut cur: Vec<u8> = Vec::new();
        let mut cur_key = false;
        for n in nalus {
            let ty = n[0] & 0x1f;
            match ty {
                7 => sps = Some(n.to_vec()),
                8 => pps = Some(n.to_vec()),
                9 => {
                    // разделитель кадров
                    if !cur.is_empty() {
                        frames.push((cur_key, std::mem::take(&mut cur)));
                        cur_key = false;
                    }
                }
                1 | 5 => {
                    // первый срез кадра (first_mb_in_slice = 0 → старший бит 1)
                    if n.len() > 1 && n[1] & 0x80 != 0 && !cur.is_empty() {
                        frames.push((cur_key, std::mem::take(&mut cur)));
                        cur_key = false;
                    }
                    cur_key |= ty == 5;
                    cur.extend_from_slice(&(n.len() as u32).to_be_bytes());
                    cur.extend_from_slice(n);
                }
                _ => {}
            }
        }
        if !cur.is_empty() {
            frames.push((cur_key, cur));
        }
        let (sps, pps) = (sps.expect("SPS"), pps.expect("PPS"));
        let mut avcc = vec![1, sps[1], sps[2], sps[3], 0xff, 0xe1];
        avcc.extend_from_slice(&(sps.len() as u16).to_be_bytes());
        avcc.extend_from_slice(&sps);
        avcc.push(1);
        avcc.extend_from_slice(&(pps.len() as u16).to_be_bytes());
        avcc.extend_from_slice(&pps);
        (avcc, frames)
    }
}
