# Design: реестр загрузок, восстановление прогресса и остановка

## Context

`deps_commands.rs` качает файлы через `download_to` (reqwest streaming, `.part` → rename, событие
`deps-progress` с `id` = имя файла/вида). Команды: `deps_download_ffmpeg`, `deps_download_whisper_model`,
`deps_download_tts_engine`, `deps_download_tts_model`, `deps_download_tg_server`, `deps_download_font`.
Фронт (`DepsDownloadPanel.tsx`) слушает `deps-progress` в каждом компоненте и держит `busy`/`downloading` в
локальном состоянии. При размонтировании (закрыли настройки) состояние теряется, а Rust-команда продолжает
работу; повторный клик запускает вторую команду с тем же `id` и тем же `.part`.

## Decisions

### Д1. Реестр активных загрузок и запрет дублей

В `deps_commands.rs`:
- `DepsDownload { id, phase, text, downloaded, total, percent }` (`Serialize`, `specta::Type`, camelCase) —
  тот же набор полей, что у события `deps-progress`.
- `DownloadRegistry { active: HashMap<String, ActiveDownload> }`, `ActiveDownload { snapshot: DepsDownload,
  cancel: Arc<AtomicBool> }`; глобальный `OnceLock<Mutex<DownloadRegistry>>`.
- `begin_download(id) -> Result<DownloadGuard, String>`: если `id` уже в `active` — ошибка
  `Загрузка «{id}» уже идёт`; иначе кладёт запись и возвращает `DownloadGuard`, который в `Drop` удаляет
  запись. Страж берётся в начале каждой команды загрузки на весь цикл (включая пару файлов TTS и несколько
  начертаний шрифтов).
- `emit_progress` обновляет `snapshot` активной записи (если есть) и эмитит событие как раньше.
- Команды `deps_downloads_active() -> Vec<DepsDownload>` и `deps_cancel_download(id) -> Result<bool, String>`
  (ставит `cancel = true`; `false` — загрузки с таким `id` уже нет). Регистрируются в `lib.rs`, типы — в
  `bindings.ts` (`cargo test export_bindings`).

### Д2. Отмена в `download_to`

- В начале и в цикле чтения чанков проверяется флаг `cancel` из реестра по `progress_id`.
- При отмене: удалить `.part`, вернуть `Err(DOWNLOAD_CANCELLED)` (`"скачивание остановлено"`).
- Вызывающие команды: при `DOWNLOAD_CANCELLED` не пробовать следующее зеркало, не эмитить `error` с текстом
  ошибки, вернуть `Err(DOWNLOAD_CANCELLED)` (страж снимет запись). Для ffmpeg — прервать перебор источников.
- Остальные ошибки — как раньше (`.part` удаляется, зеркало/следующий источник пробуется).

### Д3. Интерфейс

- Общий тип `DepsProgress` уже совпадает с `DepsDownload`.
- В секциях `DepsDownloadPanel.tsx`:
  - при монтировании (после загрузки списка для моделей) вызвать `commands.depsDownloadsActive()`, отобрать
    свои `id`, восстановить `busy`/`downloading` и `progress`/`progressByFile`;
  - в слушателе `deps-progress` на `phase === 'done' | 'error' | 'cancelled'` снимать активность; для моделей
    обновлять список (`refreshList`), для движка/ffmpeg — статус; `error` показывать текстом, `cancelled` — без
    красной ошибки;
  - кнопка «Остановить» (`Square` из lucide) рядом с прогрессом/спиннером вызывает
    `commands.depsCancelDownload(id)`; для моделей — `id = m.filename`, движок — `tts-engine`, ffmpeg — `ffmpeg`,
    tg — `tgserver`, шрифты — `fonts`.
- `downloadOne` при ошибке `"скачивание остановлено"` не пишет ошибку; при `"уже идёт"` восстанавливает
  активные загрузки вместо красной ошибки.
- Новых компонентов нет — правки в существующих секциях `DepsDownloadPanel.tsx`.

## Risks / Trade-offs

- [Отмена во время `res.chunk().await`] → флаг проверяется на каждом чанке; при зависшем соединении сработает
  `read_timeout` 60 с. Для длинных моделей чанки идут постоянно.
- [Отмена во время распаковки/проверки ffmpeg или llama.cpp] → кнопка «Остановить» активна только на этапе
  загрузки; распаковка короткая, после неё команда завершится.
- [Повторный клик после перезапуска программы] → активных записей нет, `.part` от прошлого запуска
  перезаписывается с нуля (докачка не делается).
