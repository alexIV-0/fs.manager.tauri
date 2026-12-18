# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-stream-tool`; график — `add-chart-plugin` (программа),
`add-chart-tool` (сайт). Основа — `add-machine-passport`. Решения — proposal, «Решения владельца»; устройство —
design, Д1–Д15. Каждая новая IPC-команда регистрируется в `collect_commands!` (`specta_builder`) и сопровождается
регенерацией `src/bindings.ts`: `cargo test --manifest-path src-tauri/Cargo.toml export_bindings`.

## 1. Прототип пути кадра (первым; итог — «идём / не идём»)

Задачи 1.1–1.5 идут на локальный приёмник и не требуют ни ключа YouTube, ни Windows (их владелец подготовит позже).
После «идём» в 1.5 начинаются группы 2–8; 1.6 и 1.7 делаются, когда будут ключ и машина.

- [x] 1.1 Каркас `src-tauri/src/stream/` (`mod.rs`, `window.rs`, `tick.rs`, `flv.rs`, `ffmpeg.rs`) и realm STREAM_WIN:
  `streamWin.html`, `src/mainStream.ts`, `src/STREAM_WIN/`, вход `streamWin` в `vite.config.ts`. Окно по Д4
  (`visible(false)`, `background_throttling(Disabled)`). Команды `stream_proto_start({ url, minutes, scene })`,
  `stream_proto_stop()` (временные), `stream_window_attach(channel)`, `stream_push(kind, payload_b64, meta)` в
  `commands/stream_commands.rs` + регенерация `src/bindings.ts`. Проверка: `cargo check`, `npx tsc --noEmit`, в
  `bindings.ts` есть четыре команды.
  Сделано 2026-12-18: команд пять — `stream_window_state` добавлена сразу (Д14; `ready` / `error` / `info`), а
  `stream_window_attach` возвращает настройки окна; плюс `proto.rs` и `power.rs` (macOS) — design «Расхождения».
- [x] 1.2 Тестовая сцена в STREAM_WIN (Д15): three.js (одна установка `three` по правилу CLAUDE.md), видео 1080p
  текстурой со своей звуковой дорожкой (щелчок и вспышка в самом ролике), текст с часами и номером такта, тон 1 кГц
  со щелчком и вспышкой раз в 10 с; звук видео — через PCM по Д5 и поправку `<video>` по Д6. `VideoEncoder` по Д2,
  пакеты и PCM — `stream_push` (т1). Rust: такт по Д3, FLV-писатель м1, ffmpeg `-f flv -i pipe:0 -c:v copy -c:a aac
  -f flv <url>`, счётчики. Тесты `cargo test stream::`: FLV — заголовок, тег AVC из avcC, метки времени,
  флаги PCM 44,1 кГц; такт — 100 000 тактов на поддельных часах без дрейфа.
  Сделано 2026-12-18: `cargo test stream::` — 17 тестов зелёные (+ 2 `#[ignore]` на ffmpeg программы: FLV через
  ffmpeg, тестовый ролик); three 0.187. Скрипт замера 1.3/1.4 — `scripts/stream-proto/run.mjs`, как запускать —
  design «Итоги прототипа». Окно вживую не запускалось — первым его проверит прогон 1.3.
- [ ] 1.3 macOS, 10 минут на локальный приёмник `ffmpeg -listen 1 -i rtmp://127.0.0.1:1935/live/test -c copy
  proto.flv` при свёрнутом окне программы. Проверка: `ffprobe proto.flv` — H.264 1920×1080 30 к/с и AAC 44,1 кГц;
  замер доли CPU на сериализацию `stream_push`; решено т1 или т2, м1 или м2 (Д2) — записано в design, «Итоги
  прототипа».
- [ ] 1.4 macOS, 2 часа на тот же локальный приёмник (сон на время прогона — `caffeinate -i` руками, свой запрет сна —
  2.5): окно эфира скрыто, главное окно свёрнуто; по 10 минут — перекрытое окно, погашенный экран, заблокированный
  экран; скрытое окно дольше 5 минут не выгружается. Снять: потерянные такты, паузы потока, `speed` ffmpeg, CPU
  программы + WebContent + ffmpeg (`top -pid`), память по времени, исходящий трафик (`nettop`, петля 127.0.0.1),
  рассинхрон щелчка и вспышки — общего тона и дорожки видеослоя — в `proto.flv`.
- [ ] 1.5 Решение «идём / не идём» по macOS на данных 1.3–1.4, записано в design «Итоги прототипа». **Идём**, если
  выполнено всё: потерянных тактов ≤ 0,5 % и ни одной паузы потока дольше 1 с; `speed` ≥ 0,98 после первых 10 с;
  рассинхрон в конце ≤ 100 мс и у общего тона, и у звука видеослоя; CPU всего пути в среднем ≤ 150 % (полтора ядра)
  этой машины и не растёт, транспорт пакетов ≤ 5 % ядра; рост памяти ≤ 200 МБ за 2 часа; эфир пережил все состояния
  окна и экрана из 1.4; исходящий трафик = битрейт ± 15 %. **Не идём** — реализация останавливается, разбор с
  владельцем (720p, вариант Б на 720p, отказ от скрытого окна). «Идём» открывает группы 2–8.
- [ ] 1.6 macOS, 2 часа на тестовый ключ YouTube владельца (когда ключ готов): тот же путь, что 1.4, при свёрнутом
  главном окне. **Идём**, если здоровье потока в YouTube Studio «Отлично» или «Хорошо» без ошибок, кроме совета по
  битрейту, и выполнены критерии 1.5 по счётчикам программы. Не идём — разбор с владельцем (битрейт, интервал
  опорного кадра, профиль H.264). Итог — в design.
- [ ] 1.7 Windows (когда машина готова): 10 минут и 2 часа по 1.3–1.4 на локальный приёмник, затем 30 минут на
  YouTube; режимы окна по Д4 (скрытое → за экраном → флаги WebView2 со своей папкой данных); `VideoEncoder` в
  WebView2 аппаратный. Те же критерии 1.5. Итог в design: режим окна для Windows или «Windows не входит в
  `STREAM_RUNNER_PLATFORMS`, метки `stream` там нет» (Д11) — macOS идёт дальше в любом случае.
- [ ] 1.8 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check --manifest-path src-tauri/Cargo.toml`.

## 2. Ядро: сессия эфира (Rust + STREAM_WIN)

- [ ] 2.1 `stream/session.rs`: одна сессия на программу, фазы `preparing → ready → live → stopping → ended | error`,
  состояние в `tauri::State`, broadcast `stream-status` раз в секунду и на смене фазы. Команды `stream_run(input) →
  StreamRunResult`, `stream_stop(task_id, reason)`, `stream_status() → Option<StreamStatus>` + регенерация
  `src/bindings.ts`. Тесты: переходы фаз, `stop` в каждой фазе, второй `stream_run` при живой сессии — отказ.
  Проверка: `cargo test stream::session`.
- [ ] 2.2 Окно по Д4 из сессии: создание при `preparing`, закрытие на любом конце; команды
  `stream_window_config() → StreamWindowConfig`, `stream_window_state(state, message)` + регенерация
  `src/bindings.ts`; `error`/`unhandledrejection` в STREAM_WIN → ошибка сессии; режим окна для Windows — из итогов
  1.7. Проверка: тестовая сцена прототипа идёт через `stream_window_config`; брошенная в окне ошибка завершает
  сессию с её текстом.
- [ ] 2.3 Такт и пропуски по Д3 в сессии: такт `n` только после пакета `n−1`, `audioFrom` в каждом `Tick`, счётчик
  потерь. Тест на поддельных часах: задержанный пакет даёт пропуск такта, звук выдан без дыр, время потока не
  отстаёт. Проверка: `cargo test stream::tick`.
- [ ] 2.4 `stream/ffmpeg.rs`: путь через `resolve_program_path`, аргументы по Д2/Д10 (битрейт звука, адрес), разбор
  `-progress pipe:2`, переподключение 2/4/8/16/30 с с опорным кадром после него, 5 неудач → ошибка «площадка
  недоступна», предупреждение `speed < 0,97` 30 с. Тесты: сборщик аргументов, разбор прогресса, последовательность
  пауз, строка для журнала без ключа. Проверка: `cargo test stream::ffmpeg`; на локальном приёмнике убить приёмник на
  5 с — эфир продолжился, `reconnects = 1`.
- [ ] 2.5 `stream/power.rs` по Д12: зависимости `objc2-foundation` (функция `NSProcessInfo`) для macOS и
  `Win32_System_Power` у `windows`; запрет сна от начала `preparing` до конца сессии на любом исходе. Проверка:
  `cargo check`; `pmset -g assertions` во время сессии показывает утверждение программы, после — нет.
- [ ] 2.6 Документация: `ARCHITECTURE.md` — пятый realm STREAM_WIN (без интерфейса) и раздел «Эфир» (сессия, такт,
  путь кадра, кто чем владеет); корневой `CLAUDE.md` — «Четыре окна» → пятый realm, только Rust ↔ окно. Проверка:
  разделы есть, имена модулей совпадают с кодом.
- [ ] 2.7 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 3. Ветка `stream` у воркера

- [ ] 3.1 Договор `kit/plugin/contract.ts` (главная копия), раздел «Сцена эфира»: `StreamSceneV1`, `SceneLayerV1`
  со свойствами слоёв по таблице `add-stream-tool` Д14, имена те же (`video.volume` = 1,0 по умолчанию; `audio = {
  src, volume, onlyWhenNoVideoAudio }`; `text.font = { ref?, family }` и `text.size`, без `weight`; ссылка на файл —
  `LayerFileRef` из `add-chart-plugin`), `SceneCards`, `StreamTaskPayloadV1` (`stream`, `scene`, `sceneRevision`,
  `cards`, `output`, `report`) и пределы v1
  (Д7); `STREAM_SCENE_LINE`. Копия примера сайта — `scripts/plugin-cases/fixtures/stream-scene.example.json`.
  Проверка: обе `tsc`; копия договора и примера на сайте — вместе с `add-stream-tool` (Workflow follow-up).
- [ ] 3.2 `src/PROCESSING/remoteWorker/streamTask.ts` — чистый разбор нагрузки по Д7 (без IPC); случай
  `scripts/plugin-cases/stream-task.mjs`: копия примера сайта разбирается без ошибок; сцена версии 2; скрытый
  `camera` пропущен, видимый — ошибка; 60 к/с и 1280×720 — ошибка; 51 слой; сцена > 64 КБ; `output.audio.sampleRate`
  48000 — ошибка; битрейт вне 1500–9000; умолчания `report`; лишний ключ эфира в нагрузке игнорируется. Проверка:
  `npm run plugins:check`.
- [ ] 3.3 `taskKindOf` → `stream`; `runStreamTask.ts` по Д8 (метка `stream` из `machine_passport_get`, `holdTaskSet`,
  `plugin_resolve` для `streamScene` линии `STREAM_SCENE_LINE` и слоёв `plugin`, `commands.streamRun`,
  `releaseTaskSet`); `TaskOutcome` —
  `'reported'`, `runner.ts` его учитывает; `stopWorkerNow` при эфире — `streamStop(taskId, 'local')` вместо `release`.
  Проверка: `npx tsc --noEmit`; mock-очередь (`WORKER_MOCK`) с задачей `stream` на машине без метки — задача
  возвращена с причиной «у машины нет метки stream».
- [ ] 3.4 Паспорт (Д11): метка `stream` — только при пройденной проверке кодирования и платформе из
  `STREAM_RUNNER_PLATFORMS` (`src-tauri/src/passport/`; Windows — по итогу 1.7); строка паспорта в `ARCHITECTURE.md`
  дополнена. Тест: при `stream.ok = true` на платформе вне списка метки нет, а `stream.ok` в паспорте виден.
  Проверка: `cargo test passport`.
- [ ] 3.5 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 4. Плагин «Сцена» (`streamScene`)

Предпосылка группы — `add-chart-plugin`, группы 1–3 (договор слоя, сборка `layer.js`, слой-плагин в программе):
правило «плагин = нода и/или слой» вводится там, здесь оно только расширяется сценой.

- [ ] 4.1 Договор и сборщик — третий вид плагина (Д6): `PLUGIN_FILES.scene = 'scene.js'`, `files.scene`, `SceneHost`,
  `SceneInstance`, `SceneAudioSource`; `_packScripts`: `scene.ts` → `scene.js` (ESM без импортов, без React), правило
  состава «`layer.ts` или `scene.ts` или пара `node.ts` + `run.ts`»; зеркало `v2-format.js`; `plugins:check`
  проверяет `scene.js` (экспорт по умолчанию, без импортов и React, без следов программы: `__TAURI__`, `invoke`,
  `convertFileSrc`, `ipc.localhost` — работает в обычной странице браузера, Д6); `plugin_commands.rs` и список нод — сборка со
  сценой не нода, как `layerOnly` (тест рядом, регенерация `src/bindings.ts`, если менялись типы specta).
  Документация — `plugins-dev/CLAUDE.md` (состав сборки). Проверка: `npm run plugins:check`, обе `tsc`,
  `cargo test`.
- [ ] 4.2 `plugins-dev/streamScene/` (`plugin.json`, `scene.ts`): Canvas 2D, порядок слоёв, `opacity`, `visible`,
  `image` с `fit` (`contain` по умолчанию), `video` (следование такту по Д6 с поправкой от 40 мс), `text`
  (`font.family`, `size`, цвет, выравнивание, `outline`, `shadow`); шрифты — `host.loadFonts(font.ref)` для каждой
  ссылки, `ready()` ждёт их; запасной шрифт с предупреждением (Д6). Только веб-API, всё прочее — через `SceneHost`.
  Чистые части (геометрия `fit`, сопоставление слоёв для `apply`, сведение звука, выбор следующего трека, огибающая
  `onlyWhenNoVideoAudio`) — отдельными функциями. Случай `scripts/plugin-cases/streamScene.mjs`:
  - `fit` для трёх режимов;
  - `apply`: изменён текст / добавлен слой / удалён / сменён `canvas` → отказ;
  - сведение двух источников с громкостью;
  - поддельный браузерный хозяин без звука (`audioSink: false`) — кадры рисуются, `audio()` не зовётся, источники не
    запрашиваются;
  - шрифт: нужное имя среди загруженных — без предупреждения, нет имени — предупреждение и запасной.

  Проверка: `npm run plug:build streamScene`, `npm run plugins:check`.
- [ ] 4.3 Звук сцены (Д5): `audio(fromSample, count)` сводит собственный звук видимых видеослоёв (время по модулю
  длины ролика) и видимые звуковые слои, каждый со своим `volume`. Фоновая музыка из `props.src` всегда случайна и
  непрерывна: следующий трек — случайный, не тот же подряд, зерно — `id` слоя. `onlyWhenNoVideoAudio` — плавно к 0
  за ~0,5 с, пока виден видеослой с дорожкой и `volume > 0`, время трека идёт дальше. Блоки — ровно по запросу, время —
  от номера сэмпла. В случае 4.2:
  - склейка подряд идущих блоков совпадает с одним длинным блоком;
  - стык двух треков без тишины; 100 смен трека без повтора подряд, одно зерно — один порядок;
  - видео с дорожкой глушит музыку с `onlyWhenNoVideoAudio`, видео без дорожки и видео с `volume: 0` — нет;
  - огибающая без щелчка (нет скачка больше шага ~0,5 с).

  Проверка: `npm run plugins:check`.
- [ ] 4.4 Слои плагинов по договору `add-chart-plugin` Р1: `host.layer(id, line)` → `create(props, env)` →
  `draw(ctx, frame)` в свой `OffscreenCanvas`, `update(props)` при `apply` (нет — пересоздание), `dispose`; `env`
  машины — `host: 'machine'`, `live: true`, `fetch` через Rust, `fileUrl`, `log`, `signal`; `props.style` из
  `cards[styleCardId].values.style`; пропуск слоя при ошибке, журнал не чаще раза в минуту на слой. Проверка: в случае
  4.2 — подставной слой, бросающий ошибку, не мешает остальным; подставной слой получает `props.style` из карточки и
  при `apply` с другим стилем — `update`, а не `create`; со сборкой `chart` из `add-chart-plugin` — график рисуется в
  STREAM_WIN.
- [ ] 4.5 Хозяин сцены в STREAM_WIN: `loadPluginSceneBuild` и `loadPluginLayerBuild` в `src/PluginAPI/loader.ts`
  (через `resolvePluginBuild(id, line, pluginSet)`); `media` — локальный путь из карты `stream_window_config` через
  `toFileUrl`; `audio` — чтение PCM-файлов треков и дорожек видео блоками через `asset`-протокол с `Range` и запасом
  ~2 с, `audioSink: true`; `loadFonts` — каждый файл поля как `FontFace` (семейство = имя файла без расширения) по
  asset-адресу, `document.fonts.add`; `fetch` — через Rust; `log` → `sendLog`. Окно говорит «готова» только после
  `scene.ready()`. Тестовая сцена прототипа остаётся вариантом `scene: 'proto'`. Проверка: `npx tsc --noEmit`; сцена
  из видео со своим звуком, текста шрифтом из карточки и музыки с `onlyWhenNoVideoAudio` идёт на локальный приёмник
  через `streamScene`. В `proto.flv` слышен звук видео, музыка вступает, когда видео скрыто, а текст с первого кадра
  нарисован шрифтом карточки.
- [ ] 4.6 Выпуск: `streamScene` проходит dry-run выпуска (`release-plugins.mjs --dry-run --ephemeral-key
  --offline-state --plugins streamScene`), в `SYSTEM_PLUGIN_IDS` не попадает. Проверка: dry-run зелёный.
- [ ] 4.7 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 5. Файлы эфира

- [ ] 5.1 Удержание файлов задачей (Д9): `hold_task_files` / `release_task_files` в `StorageService`, решение
  `KeepHeld` в `run_eviction` и счётчик в `EvictionReport`. Тесты в `storage/service/tests.rs`: удержанный файл не
  вытесняется под давлением; после снятия — вытесняется по TTL; ручной `pinned` после снятия удержания цел.
  Проверка: `cargo test storage`.
- [ ] 5.2 `storage/library_cache.rs`: скачивание по ссылке в `.part` → переименование, ключ кэша — `version` из ответа
  `files` (файл той же версии не перекачивается), уборка в раунде демона тем же `evict::decide` с удержанием. Тесты:
  на `mock_server` — скачивание и повтор без перекачки; новая `version` — перекачка; уборка — удержанный остаётся,
  просроченный уходит. Проверка: `cargo test storage`.
- [ ] 5.3 Действие очереди `files { taskId, refs? }` (Д9, `add-stream-tool` Д10) — `queue_files` в `client.rs` + ответ
  в `storage/mock.rs`; тест тела запроса и разбора ответа: несколько `items` у одного поля карточки, `error` у
  ссылки, `expiresAt`. Проверка: `cargo test storage`.
- [ ] 5.4 Подготовка в сессии: `files` → размеры и ссылки; файлы папки команды через `StorageService` (догнать
  каталог, путь в зеркале, строгая гидрация; не нашлось — по `url` в кэш), «Библиотека» (включая все треки музыки и
  все файлы карточек шрифтов) — в кэш, проверка места по `sizeBytes` до скачивания (иначе возврат «не хватает
  места»). Звук в PCM (Д5): треки и звуковые дорожки видео; есть ли дорожка — `ffprobe_get_info`, нет — у слоя нет
  источника. Ход в `metrics.prepare`, удержание и его снятие на любом исходе. Тесты: расчёт места; `error` у ссылки →
  ошибка задачи с именем; видео без дорожки не даёт PCM-файла; снятие удержания после ошибки подготовки. Проверка:
  `cargo test stream::`; на локальной копии сайта задача с файлом проекта, музыкой и шрифтом из карточек доходит до
  `ready`.
- [ ] 5.5 Документация: `ARCHITECTURE.md`, раздел «Онлайн-хранилище» — удержание по задаче и кэш «Библиотеки»
  (строки в таблицах модулей и в «Где живёт состояние»: `<app_data>/library-cache/`). Проверка: разделы есть.
- [ ] 5.6 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 6. Управление и статус

- [ ] 6.1 `client.rs`: `queue_progress` возвращает `QueueProgressReply` (`commands`, `snapshotUrl`; терпимый разбор,
  `{ ok: true }` = команд нет), `queue_stream_progress` — шаги `prepare` / `live`, `metrics` (≤ 2 КБ) и `ack` (Д10);
  IPC `storage_queue_progress` отдаёт `()` как раньше. Тесты: старый ответ; ответ со `stop`, `apply` (`revision`,
  `scene`, `cards`) и `snapshotUrl`; неизвестный `type`; 409 и 404 различаются; `metrics` больше 2 КБ не уходит.
  Проверка: `cargo test storage`; `git diff src/bindings.ts` после регенерации не трогает `storageQueueProgress`.
- [ ] 6.2 `stream/reporter.rs`: шаг `prepare` не реже `report.prepareProgressSec` (30 с), шаг `live` каждые
  `report.progressSec` (5 с), смена фазы — сразу; 409/404 → завершение; нет дошедших отчётов дольше аренды (2 мин) →
  завершение «нет связи с сайтом»; команда с тем же `id` исполняется один раз и подтверждается в `ack`. Тесты на
  поддельных часах и mock-поставщике. Проверка: `cargo test stream::reporter`.
- [ ] 6.3 Команды: `stop` → `stopping` → `live: done` → `done` ≤ 10 с; `apply` → `files` с новыми `refs` и докачка →
  `Apply(scene, cards)` в Channel → `ack` и `metrics.sceneRevision = revision`; смена `canvas` → отказ «меняется
  только перезапуском эфира». Проверка: на mock-бэкенде `apply` со сменой текста меняет кадр без перезапуска ffmpeg
  (pid тот же), ревизия в `metrics` новая; `stop` даёт `done`.
- [ ] 6.4 Ключ эфира: действие `secrets { taskId }` (`queue_secrets`, ответ `{ secrets: { url, key } }`, пустой `key` —
  адрес как есть) после `ready`, только в памяти, `redact_rtmp` для журнала, окна логов и отчётов; стирание в конце.
  Тест: в строках журнала и телах всех отчётов сессии ключа нет. Проверка: `cargo test stream::`.
- [ ] 6.5 Снимки (Д10): последний `snapshotUrl` из ответов шага `live`; раз в `report.snapshotSec` (10 с) `Snapshot`
  в Channel → JPEG шириной 640 px ≤ 150 КБ → `stream_push(kind: 'jpeg')` → `PUT` по `snapshotUrl`
  (`image/jpeg`) → `metrics.snapshotAt`; нет адреса — снимка нет; отказ PUT — ждать адрес следующего ответа. Тест на
  mock: за минуту ≥ 5 PUT; ответы без `snapshotUrl` — ни одного PUT; эфир при отказе PUT идёт. Проверка:
  `cargo test stream::`.
- [ ] 6.6 `storage/mock.rs` (mock-бэкенд хранилища): `progress` с командами из файла-сценария и `snapshotUrl` на
  локальный приёмник PUT, `secrets`, `files` — для прогонов без сайта. Проверка: `cargo test storage::mock`.
- [ ] 6.7 MAIN_WIN: фаза `streaming` в `useWorker_store`; `WorkerStatusLine` — «Эфир: 01:23:45 · 30 к/с · 6,0 Мбит/с
  · потеряно 12», предупреждение и переподключение; данные — `stream-status` и `stream_status()` при монтировании
  (без общего стора). Проверка: `npx tsc --noEmit`; в `npm run tauri:dev` на mock-бэкенде строка обновляется при
  свёрнутом и развёрнутом окне.
- [ ] 6.8 Документация: `ARCHITECTURE.md` — договор очереди эфира (шаги `prepare` / `live`, `metrics`, `ack`,
  `commands` и `snapshotUrl` в ответе, действия `files` и `secrets`, аренда 2 мин) рядом с описанием `passport`.
  Проверка: формат совпадает с Д10.
- [ ] 6.9 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 7. Защита эфира и доводка

- [ ] 7.1 Закрытие и выход по Д13: `prevent_close` у `main`, `.build()` + `.run(...)` с `RunEvent::ExitRequested`,
  broadcast `stream-exit-blocked`, диалог MAIN_WIN на `kit/ui`, команда `stream_confirm_exit()` + регенерация
  `src/bindings.ts`. Проверка: `npm run tauri:dev` на mock-бэкенде — закрыть окно → вопрос; «Нет» — окно и эфир на
  месте; «Закрыть» — отчёт `failed` «программу закрыли», выход; без эфира окно закрывается как раньше.
- [ ] 7.2 Удалить временные `stream_proto_start` / `stream_proto_stop` и их кнопку + регенерация `src/bindings.ts`;
  тестовая сцена остаётся для dev-прогонов `stream_run` на mock-бэкенде. Проверка: `cargo test` (страж
  `сырые_invoke_из_ts_существуют_в_рантайме` зелёный), `npx tsc --noEmit`.
- [ ] 7.3 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 8. Сквозная проверка

- [ ] 8.1 С локальной копией сайта (`add-stream-tool`): задача эфира со сценой из видео, картинки, текста, музыки и
  слоя `chart` → `preparing` с ходом скачивания → `ready` со снимком → `live` на локальный приёмник; страница эфира
  показывает фазу, счётчики и снимки; `apply` со сменой текста; `stop` → `done`. Результат записан в задаче.
- [ ] 8.2 YouTube, тестовый ключ, 30 минут с сайта при свёрнутом главном окне; остановка с сайта. Результат записан.
- [ ] 8.3 Отказы: сеть пропала на 10 с (переподключение, аренда цела); сайт недоступен дольше 2 минут (эфир завершён
  «нет связи с сайтом»); сайт ответил 409 (эфир завершён); аварийная остановка на машине (`failed`, не в очередь);
  машина без метки (`released`); набор без `streamScene` (`released`). Результат записан.
- [ ] 8.4 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`,
  `cargo test --manifest-path src-tauri/Cargo.toml`, `npm run plugins:check`.

## Workflow follow-up

- Копия `kit/plugin/contract.ts` на сайт (`innovation-hub/lib/plugins/contract.ts`) — вместе с `add-stream-tool`;
  сверка `cmp` и `plugins:check` сайта; копия примера `docs/stream-scene.example.json` сайта — в
  `scripts/plugin-cases/fixtures/` при каждой его правке.
- Сайт вписывает `STREAM_TASK_MIN_APP` = версия программы с этим изменением.
- Сборка `streamScene` — в каталог CI плагинов (черновик), админ переводит в `test`, затем в `current`.
- Архивация (`/opsx:archive`) — после выката обоих изменений.
