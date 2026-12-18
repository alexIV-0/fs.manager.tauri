//! ffmpeg эфира (design Д2, Д10): FLV в stdin → `-c:v copy`, звук → AAC → RTMP(S).
//!
//! Не `ffmpeg_exec_with_progress`: тот — разовый «файл → файл» по аргументам; здесь
//! процесс со stdin на часы. Общий с обработкой — путь к ffmpeg (`resolve_program_path`).
//!
//! - stdin пишет отдельный поток из ограниченной очереди: медленный канал не блокирует
//!   IPC окна эфира, переполнение очереди считается и видно в счётчиках;
//! - stderr читает второй поток: строки `-progress pipe:2` (`key=value`) → счётчики,
//!   остальное — журнал (без ключа эфира, см. `redact_url`).
//!
//! Переподключение (2/4/8/16/30 с) — задача 2.4, здесь его нет: прототип на локальном
//! приёмнике просто завершается, если ffmpeg вышел.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::commands::process_utils::HiddenConsole;

/// Аргументы ffmpeg эфира: FLV из stdin, видео без перекодирования, звук → AAC.
pub fn sender_args(url: &str, audio_kbps: u32) -> Vec<String> {
    let b_a = format!("{audio_kbps}k");
    [
        "-hide_banner", "-loglevel", "warning", "-nostats",
        "-stats_period", "1", "-progress", "pipe:2",
        "-f", "flv", "-i", "pipe:0",
        "-map", "0:v:0", "-map", "0:a:0",
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", &b_a, "-ar", "44100", "-ac", "2",
        "-f", "flv", "-flvflags", "no_duration_filesize",
        url,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

/// Адрес для журнала: последний сегмент пути (ключ эфира) — «…», запрос отрезан.
/// `rtmps://a.rtmps.youtube.com/live2/xxxx-xxxx` → `rtmps://a.rtmps.youtube.com/live2/…`.
pub fn redact_url(url: &str) -> String {
    let Some((scheme, rest)) = url.split_once("://") else {
        return "…".into();
    };
    let rest = rest.split(['?', '#']).next().unwrap_or("");
    let mut parts: Vec<&str> = rest.split('/').collect();
    // host / app / key — ключ есть, только если сегментов пути два и больше.
    if parts.len() >= 3 && !parts.last().unwrap_or(&"").is_empty() {
        let last = parts.len() - 1;
        parts[last] = "…";
    }
    format!("{scheme}://{}", parts.join("/"))
}

/// Строка запуска для журнала: адрес — без ключа.
pub fn args_for_log(args: &[String], url: &str) -> String {
    args.iter()
        .map(|a| if a == url { redact_url(url) } else { a.clone() })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Последний блок `-progress`.
#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegProgress {
    pub frame: u64,
    pub bitrate_kbps: Option<f64>,
    pub total_size: u64,
    pub out_time_sec: f64,
    pub speed: Option<f64>,
    pub dup_frames: u64,
    pub drop_frames: u64,
    /// Сколько блоков пришло (раз в секунду).
    pub blocks: u64,
    pub ended: bool,
}

/// Строка stderr: поле прогресса, конец блока или прочее (в журнал).
#[derive(Debug, PartialEq)]
pub enum StderrLine {
    Field,
    BlockEnd,
    Other,
}

/// Разбор одной строки stderr ffmpeg в `progress`.
pub fn parse_progress_line(p: &mut FfmpegProgress, line: &str) -> StderrLine {
    let Some((key, value)) = line.trim().split_once('=') else {
        return StderrLine::Other;
    };
    let value = value.trim();
    let num = |v: &str| v.trim_end_matches(|c: char| c.is_ascii_alphabetic() || c == '/').trim().parse::<f64>().ok();
    match key.trim() {
        "frame" => p.frame = value.parse().unwrap_or(p.frame),
        "bitrate" => p.bitrate_kbps = num(value),
        "total_size" => p.total_size = value.parse().unwrap_or(p.total_size),
        "out_time_us" => {
            if let Ok(us) = value.parse::<i64>() {
                p.out_time_sec = us as f64 / 1e6;
            }
        }
        "speed" => p.speed = num(value),
        "dup_frames" => p.dup_frames = value.parse().unwrap_or(p.dup_frames),
        "drop_frames" => p.drop_frames = value.parse().unwrap_or(p.drop_frames),
        "progress" => {
            p.blocks += 1;
            p.ended = value == "end";
            return StderrLine::BlockEnd;
        }
        // Остальные поля прогресса (fps, out_time, stream_0_0_q, …) не нужны.
        k if k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && !k.is_empty() => {}
        _ => return StderrLine::Other,
    }
    StderrLine::Field
}

/// Счётчики потока записи в stdin.
#[derive(Debug, Default)]
pub struct WriterStats {
    pub bytes: AtomicU64,
    pub writes: AtomicU64,
    /// В очереди на запись.
    pub queued: AtomicUsize,
    /// Отброшено из-за полной очереди.
    pub dropped: AtomicU64,
    /// Промежутки между записями дольше секунды — паузы потока со стороны программы.
    pub gaps_over_1s: AtomicU64,
    pub max_gap_ms: AtomicU64,
    /// Запись в stdin упала (ffmpeg закрыл вход).
    pub failed: AtomicBool,
}

/// Вход ffmpeg для писателя FLV: кладёт байты в очередь потока записи.
#[derive(Clone)]
pub struct Sink {
    tx: SyncSender<Vec<u8>>,
    stats: Arc<WriterStats>,
}

#[derive(Debug, PartialEq)]
pub enum SinkError {
    /// Очередь полна — байты отброшены.
    Full,
    /// ffmpeg больше не принимает данные.
    Closed,
}

impl Sink {
    pub fn send(&self, bytes: Vec<u8>) -> Result<(), SinkError> {
        if bytes.is_empty() {
            return Ok(());
        }
        // Счёт — до отправки: поток записи вычитает сразу, как получит.
        self.stats.queued.fetch_add(1, Ordering::Relaxed);
        match self.tx.try_send(bytes) {
            Ok(()) => Ok(()),
            Err(TrySendError::Full(_)) => {
                self.stats.queued.fetch_sub(1, Ordering::Relaxed);
                self.stats.dropped.fetch_add(1, Ordering::Relaxed);
                Err(SinkError::Full)
            }
            Err(TrySendError::Disconnected(_)) => {
                self.stats.queued.fetch_sub(1, Ordering::Relaxed);
                Err(SinkError::Closed)
            }
        }
    }
}

/// Запущенный ffmpeg эфира.
pub struct Sender {
    child: Child,
    writer: Option<JoinHandle<()>>,
    reader: Option<JoinHandle<()>>,
    pub pid: u32,
    pub progress: Arc<Mutex<FfmpegProgress>>,
    pub stats: Arc<WriterStats>,
    /// Последние строки журнала ffmpeg (для причины ошибки).
    pub log_tail: Arc<Mutex<VecDeque<String>>>,
}

const LOG_TAIL: usize = 40;

fn writer_loop(mut stdin: ChildStdin, rx: Receiver<Vec<u8>>, stats: Arc<WriterStats>) {
    let mut last: Option<Instant> = None;
    for buf in rx {
        stats.queued.fetch_sub(1, Ordering::Relaxed);
        if stats.failed.load(Ordering::Relaxed) {
            continue; // дочитываем очередь, чтобы отправители не висели
        }
        if let Err(_e) = stdin.write_all(&buf) {
            stats.failed.store(true, Ordering::Relaxed);
            continue;
        }
        let now = Instant::now();
        if let Some(prev) = last {
            let gap = now.duration_since(prev).as_millis() as u64;
            stats.max_gap_ms.fetch_max(gap, Ordering::Relaxed);
            if gap > 1000 {
                stats.gaps_over_1s.fetch_add(1, Ordering::Relaxed);
            }
        }
        last = Some(now);
        stats.bytes.fetch_add(buf.len() as u64, Ordering::Relaxed);
        stats.writes.fetch_add(1, Ordering::Relaxed);
    }
    let _ = stdin.flush();
    // stdin закрывается здесь — ffmpeg видит конец входа.
}

impl Sender {
    /// Запустить ffmpeg. `queue` — глубина очереди записи (в пакетах); `on_log` получает
    /// строки журнала ffmpeg (не прогресс).
    pub fn spawn(
        ffmpeg: &Path,
        args: &[String],
        queue: usize,
        on_log: impl Fn(String) + Send + 'static,
    ) -> Result<(Self, Sink), String> {
        let mut child = Command::new(ffmpeg)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .hide_console()
            .spawn()
            .map_err(|e| format!("ffmpeg не запустился ({}): {e}", ffmpeg.display()))?;
        let pid = child.id();
        let stdin = child.stdin.take().ok_or("нет stdin у ffmpeg")?;
        let stderr = child.stderr.take().ok_or("нет stderr у ffmpeg")?;

        let stats = Arc::new(WriterStats::default());
        let (tx, rx) = sync_channel::<Vec<u8>>(queue);
        let writer_stats = stats.clone();
        let writer = std::thread::Builder::new()
            .name("stream-ffmpeg-stdin".into())
            .spawn(move || writer_loop(stdin, rx, writer_stats))
            .map_err(|e| format!("поток записи ffmpeg: {e}"))?;

        let progress = Arc::new(Mutex::new(FfmpegProgress::default()));
        let log_tail = Arc::new(Mutex::new(VecDeque::with_capacity(LOG_TAIL)));
        let (p2, t2) = (progress.clone(), log_tail.clone());
        let reader = std::thread::Builder::new()
            .name("stream-ffmpeg-stderr".into())
            .spawn(move || {
                let mut current = FfmpegProgress::default();
                for line in BufReader::new(stderr).lines() {
                    let Ok(line) = line else { break };
                    match parse_progress_line(&mut current, &line) {
                        StderrLine::BlockEnd => {
                            if let Ok(mut p) = p2.lock() {
                                *p = current.clone();
                            }
                        }
                        StderrLine::Field => {}
                        StderrLine::Other => {
                            let text = line.trim().to_string();
                            if text.is_empty() {
                                continue;
                            }
                            if let Ok(mut t) = t2.lock() {
                                if t.len() == LOG_TAIL {
                                    t.pop_front();
                                }
                                t.push_back(text.clone());
                            }
                            on_log(text);
                        }
                    }
                }
            })
            .map_err(|e| format!("поток журнала ffmpeg: {e}"))?;

        let sink = Sink { tx, stats: stats.clone() };
        Ok((
            Self { child, writer: Some(writer), reader: Some(reader), pid, progress, stats, log_tail },
            sink,
        ))
    }

    /// Жив ли процесс; `Some(код)` — вышел.
    pub fn exit_code(&mut self) -> Option<i32> {
        match self.child.try_wait() {
            Ok(Some(st)) => Some(st.code().unwrap_or(-1)),
            _ => None,
        }
    }

    pub fn log_tail_text(&self, lines: usize) -> String {
        self.log_tail
            .lock()
            .map(|t| t.iter().rev().take(lines).rev().cloned().collect::<Vec<_>>().join(" | "))
            .unwrap_or_default()
    }

    /// Дождаться выхода после закрытия входа (все `Sink` уже отброшены): не дольше
    /// `wait`, потом — убить. Возвращает код выхода и «убит ли».
    pub fn finish(mut self, wait: Duration) -> (Option<i32>, bool) {
        let started = Instant::now();
        let mut killed = false;
        let code = loop {
            if let Some(code) = self.exit_code() {
                break Some(code);
            }
            if started.elapsed() >= wait {
                let _ = self.child.kill();
                killed = true;
                break self.child.wait().ok().and_then(|s| s.code());
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        if let Some(w) = self.writer.take() {
            let _ = w.join();
        }
        if let Some(r) = self.reader.take() {
            let _ = r.join();
        }
        (code, killed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn аргументы_по_д2() {
        let a = sender_args("rtmp://127.0.0.1:1935/live/test", 128);
        let s = a.join(" ");
        assert!(s.contains("-f flv -i pipe:0"));
        assert!(s.contains("-c:v copy"));
        assert!(s.contains("-c:a aac -b:a 128k -ar 44100"));
        assert!(s.ends_with("-f flv -flvflags no_duration_filesize rtmp://127.0.0.1:1935/live/test"));
        assert!(s.contains("-progress pipe:2"));
    }

    #[test]
    fn адрес_без_ключа() {
        assert_eq!(
            redact_url("rtmps://a.rtmps.youtube.com/live2/abcd-efgh-ijkl"),
            "rtmps://a.rtmps.youtube.com/live2/…"
        );
        assert_eq!(redact_url("rtmp://127.0.0.1:1935/live/test"), "rtmp://127.0.0.1:1935/live/…");
        assert_eq!(redact_url("rtmp://host/app/key?token=secret"), "rtmp://host/app/…");
        // Адрес без ключа остаётся как есть.
        assert_eq!(redact_url("rtmp://host/app"), "rtmp://host/app");
        assert_eq!(redact_url("мусор"), "…");
        let url = "rtmps://a.rtmps.youtube.com/live2/SECRET-KEY";
        let line = args_for_log(&sender_args(url, 128), url);
        assert!(!line.contains("SECRET-KEY"));
        assert!(line.contains("live2/…"));
    }

    #[test]
    fn разбор_прогресса() {
        let mut p = FfmpegProgress::default();
        let block = "frame=300\nfps=30.00\nstream_0_0_q=-1.0\nbitrate=6012.4kbits/s\ntotal_size=7516160\n\
                     out_time_us=10000000\nout_time_ms=10000000\nout_time=00:00:10.000000\ndup_frames=0\n\
                     drop_frames=0\nspeed=1.01x\nprogress=continue";
        let mut kinds = Vec::new();
        for l in block.lines() {
            kinds.push(parse_progress_line(&mut p, l));
        }
        assert_eq!(kinds.last(), Some(&StderrLine::BlockEnd));
        assert!(kinds[..kinds.len() - 1].iter().all(|k| *k == StderrLine::Field));
        assert_eq!(p.frame, 300);
        assert_eq!(p.bitrate_kbps, Some(6012.4));
        assert_eq!(p.total_size, 7_516_160);
        assert_eq!(p.out_time_sec, 10.0);
        assert_eq!(p.speed, Some(1.01));
        assert!(!p.ended);
        assert_eq!(parse_progress_line(&mut p, "speed=N/A"), StderrLine::Field);
        assert_eq!(p.speed, None);
        assert_eq!(parse_progress_line(&mut p, "progress=end"), StderrLine::BlockEnd);
        assert!(p.ended);
        // Журнальные строки — не прогресс.
        assert_eq!(
            parse_progress_line(&mut p, "[flv @ 0x7f] Failed to update header with correct duration."),
            StderrLine::Other
        );
        assert_eq!(parse_progress_line(&mut p, "rtmp://127.0.0.1/live/x: Connection refused"), StderrLine::Other);
    }
}
