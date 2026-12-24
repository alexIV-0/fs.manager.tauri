# Tasks

## 1. Rust: реестр загрузок и отмена

- [x] 1.1 `src-tauri/src/commands/deps_commands.rs`: `DepsDownload` (specta), `DownloadRegistry` в
  `OnceLock<Mutex<...>>`, `begin_download`/`DownloadGuard` (запрет дубля по `id`), `emit_progress` обновляет
  снимок; команды `deps_downloads_active`, `deps_cancel_download`; регистрация в `lib.rs`, `bindings.ts`
  перегенерирован. Проверка: `cargo check`, `cargo test export_bindings`, `npx tsc --noEmit`.
- [x] 1.2 `download_to`: проверка флага отмены до и между чанками, удаление `.part`, `DOWNLOAD_CANCELLED`;
  команды `deps_download_ffmpeg`, `deps_download_whisper_model`, `deps_download_tts_engine`,
  `deps_download_tts_model`, `deps_download_tg_server`, `deps_download_font` берут страж и не перебирают
  зеркала после отмены. Проверка: `cargo check`, `cargo test`.
- [x] 1.3 Юнит-тесты реестра: повторный `begin_download` с тем же `id` — ошибка; после `Drop` стража — можно
  снова; `deps_cancel_download` ставит флаг. Проверка: `cargo test`.

## 2. Интерфейс «Пути» (`DepsDownloadPanel.tsx`)

- [x] 2.1 Восстановление активных загрузок при монтировании секций (`depsDownloadsActive`) и обработка
  `done`/`error`/`cancelled` в слушателе `deps-progress` (снять активность, обновить список/статус; отмена без
  красной ошибки; «уже идёт» — восстановить активные). Проверка: `npx tsc --noEmit`.
- [x] 2.2 Кнопка «Остановить» у всех загрузок: ffmpeg, whisper-модели, движок llama.cpp, модели TTS,
  telegram-bot-api, шрифты. Проверка: `npx tsc --noEmit`.
- [ ] 2.3 Живая проверка: закрыть/открыть настройки во время загрузки — прогресс на месте, повторный клик не
  запускает второй поток, «Остановить» прекращает загрузку и удаляет `.part`; полоса пары TTS идёт монотонно
  от модели к mmproj.

## 3. Итог

- [x] 3.1 `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`, `cargo test`,
  `npm run plugins:check` (известное падение `chartMarket (j4)` не связано). Проверено (2026-12-24): TS — зелёный,
  `cargo check`/`cargo test` (556 passed) — зелёные, `plugins:check` — только известное `chartMarket (j4)`.
