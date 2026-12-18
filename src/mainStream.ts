// Окно эфира STREAM_WIN (openspec/changes/add-stream-runner, design Д4).
//
// Скрытое окно без интерфейса и без React: рисует сцену по такту из Rust, кодирует кадр
// `VideoEncoder`'ом и отдаёт пакеты и звук обратно в Rust. Говорит только с Rust (IPC и
// `Channel`); с другими окнами — никак.
import { startStreamWindow } from './STREAM_WIN';

startStreamWindow();
