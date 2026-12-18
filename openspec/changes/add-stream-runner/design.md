# Design: исполнитель эфира на машине

## Context

Зачем и решения владельца — proposal.md. Требования — `specs/stream-task-runner`, `specs/stream-output`,
`specs/stream-scene`. Что важно для решений:

- Воркер живёт в realm'е MAIN_WIN (`remoteWorker/runner.ts`, `useWorker_store`); очередь — системный плагин
  `remoteWorker` поверх Rust `storage/client.rs`. Свёрнутое окно WKWebView крутит таймеры раз в секунду (опыт
  2026-12-15), поэтому всё, что должно идти ровно, живёт в Rust.
- Tauri 2.11: по умолчанию скрытый или свёрнутый webview притормаживается, а примерно через 5 минут может быть
  выгружен. `WebviewWindowBuilder::background_throttling(Disabled)` работает на macOS 14+; на Windows не
  поддерживается (там — флаги WebView2 или «видимое, но за экраном» окно, решает прототип).
- tauri-specta: `tauri::ipc::Request` (сырое тело запроса) не является аргументом specta — такую команду нельзя
  положить в единственный список `collect_commands!` (страж `список_команд_ровно_один`). `tauri::ipc::Channel`
  specta понимает.
- Сайт сейчас отвечает на `progress` `{ ok: true }`, 409 — «задачу держит другая машина / аренда протухла», 404 — «нет
  задачи». Схемы очереди сайта (zod) лишние поля отбрасывают — старый сайт `metrics` и `ack` в отчёте просто не
  увидит. Договор очереди для эфира — `innovation-hub/openspec/changes/add-stream-tool/design.md`, Д3–Д12: аренда
  задачи `stream` — 2 минуты, `max_attempts = 1`, старые программы отсекает `STREAM_TASK_MIN_APP`.
- Файлы «Библиотеки» лежат в R2 под `library/<команда|_site>/…`, вне каталогов проектов: зеркало их не знает.
  Значение файлового поля карточки — список id `library_files`.
- Ручной флаг «оставить оффлайн» (`local_state.pinned`, `storage_set_pinned`) — выбор человека, хранится в индексе.
- three.js в репозитории нет (`package.json`).

## Goals / Non-Goals

**Goals:**
- Эфир идёт часами при свёрнутом главном окне, погашенном экране и без человека у машины.
- Такт и все отчёты — в Rust; webview только рисует и кодирует.
- Сцена и слои — плагины каталога: тот же код у превью сайта и у машины, правка без выпуска программы.
- Задел под локальный эфир из программы и офлайн-рендер: сессия не знает, откуда пришла задача.

**Non-Goals:**
- Свой RTMP-клиент (отправляет ffmpeg), своё кодирование видео в Rust.
- Песочница для `scene.js` и `layer.js` — модель доверия к плагинам прежняя (полное доверие).

## Расхождения с планом, найденные при реализации (2026-12-18, задачи 1.1–1.2)

- **Д3, ворота такта.** «Такт `n` — только если пришёл пакет `n−1`» буквально заклинивает после первого пропущенного
  такта: у пропущенного такта пакета не будет никогда. Сделано: такт уходит, если пришёл пакет последнего
  **отправленного** такта; пакет, не пришедший за 500 мс, считается пропавшим (счётчик `stale`), ворота открываются.
  `stream/tick.rs`, `TickGate`, тест `ворота_пропускают_такт_без_дыры_в_звуке`.
- **Д2, опорный кадр решает Rust**, а не окно: `Tick.keyFrame` ставится по номеру такта (раз в `fps × keyframeSec`
  тактов от последнего отправленного опорного), поэтому пропуски не растягивают интервал; тем же флагом пойдёт
  опорный кадр после переподключения (Д10).
- **Д14, команды окна.** `stream_window_attach(channel)` сразу возвращает настройки (`StreamWindowConfig`) — один
  вызов, нет гонки «настройки раньше канала»; отдельная `stream_window_config()` из 2.2, похоже, не нужна.
  `stream_window_state(state, message)` добавлена уже в 1.1: без неё окну нечем сказать `ready` и `error`; плюс
  состояние `info` — строка в журнал прогона. Итого в `bindings.ts` пять команд эфира, а не четыре.
- **tauri-specta rc.21:** служебный тип `TAURI_CHANNEL` убирается из экспорта только внутри `.events()`. Событий через
  specta у нас нет, и первая команда с `Channel` давала в `bindings.ts` `type TAURI_CHANNEL = null` рядом с импортом
  того же имени — `tsc` падал. В `specta_builder` добавлен пустой `.events(collect_events![])` с пояснением.
- **App Nap (Д12) — уже в прототипе.** При свёрнутом главном и скрытом окне эфира macOS вправе «усыпить» программу
  (слияние таймеров, низкий приоритет): такт из Rust начал бы опаздывать, и 1.4 мерил бы не тот режим, что будет у
  эфира. Поэтому macOS-часть `stream/power.rs` (`NSProcessInfo.beginActivity(UserInitiated | LatencyCritical)`)
  сделана сейчас и в прототипе включена; `noActivity` (ключ скрипта `--no-activity`) её выключает — проверить, нужна
  ли она. Задача 2.5 (Windows, подключение к сессии, проверка `pmset -g assertions`) остаётся. `objc2` и
  `objc2-foundation` — уже в дереве через wry с теми же функциями, новых сборок нет.
- **Тест рассинхрона.** Щелчки разведены по каналам: общий — в левом, видеослоя — в правом (3 кГц, 10 мс, 0,8 шкалы
  поверх тона 0,1), анализ не путает, чей щелчок. Общая вспышка — весь кадр белый раз в 10 с потока; белый кадр
  ролика — на 5 и 15 с ролика. Пятна замера — `LAYOUT` в `src/STREAM_WIN/protoScene.ts` (копия в
  `scripts/stream-proto/analyze.mjs`).
- **Дорожка ролика в прототипе читается целиком** (3,5 МБ PCM на 20 с). Блоки через `Range` с запасом ~2 с — 4.5.
- **`speed` ffmpeg накопительный** (out_time / время с запуска ffmpeg): стартовая проба входа надолго держит его ниже
  1. Критерий 1.5 «speed ≥ 0,98 после первых 10 с» скрипт проверяет по мгновенной скорости (прирост `out_time` за
  10 с), накопительную показывает рядом.
- **three.js** — `three` и `@types/three` 0.187 одной `npm install` (обе попали в `dependencies`); npm заодно
  дописал их в `yarn.lock`, которым ставит зависимости выпуск (`release.yml`).

## Decisions

### Д1. Кто чем владеет

```
MAIN_WIN (realm)                        Rust: stream::Session                          STREAM_WIN (realm, скрыт)
runner.ts ─ taskKindOf=stream           ├ files: зеркало, кэш «Библиотеки», удержание
 └ runStreamTask.ts ─ stream_run ─────► ├ window: создать/закрыть STREAM_WIN
      разбор, метка, набор плагинов     ├ tick: поток с дедлайнами ── Channel: Tick/Apply/Snapshot/Stop ──► scene.js
                                        ├ ffmpeg: FLV в stdin → RTMP(S)   ◄── stream_push: пакеты H.264, PCM, JPEG ── + layer.js
 WorkerStatusLine ◄── stream-status ─── ├ reporter: progress prepare/live, команды, ack, снимок, secrets
 (broadcast-событие)                    └ power: запрет сна
```

- **TS до сессии** (MAIN_WIN): разбор нагрузки, проверка метки, удержание набора плагинов — то, что уже умеет
  воркер, и что заканчивается возвратом задачи (`release`) или ошибкой без эфира.
- **Сессия** (Rust) владеет задачей от `stream_run` до финального отчёта: сама шлёт `progress`, `done` и `failed`,
  а при местной беде до эфира (нет места на диске) — `release` (причина — в последнем `progress`: `release` сайта
  принимает только свои коды причин). Отчёты не зависят от таймеров MAIN_WIN, а гибель realm'а MAIN_WIN не рвёт эфир.
- **STREAM_WIN** говорит только с Rust (IPC и Channel). С MAIN_WIN — никак: состояние эфира Rust рассылает
  broadcast-событием `stream-status`. Общего стора нет.
- Сессия принимает «работу эфира» (сцена, настройки, файлы, куда отчитываться) — источник «очередь сайта» сейчас
  единственный, «локальный эфир» добавится вторым источником (Потом) без переделки сессии.

### Д2. Передача кадров в ffmpeg — вариант А, транспорт и муксер выбирает прототип

Вариант А (proposal, В1): `VideoEncoder` в STREAM_WIN с настройками `codec: 'avc1.640028'`, `bitrate`,
`bitrateMode: 'constant'`, `framerate: 30`, `latencyMode: 'realtime'`, `hardwareAcceleration: 'prefer-hardware'`,
`avc: { format: 'avc' }`; опорный кадр — каждые `fps × keyframeSec` кадров (`encode(frame, { keyFrame })`). Первый
пакет несёт `decoderConfig.description` (avcC).

Транспорт пакетов webview → Rust (~0,8 МБ/с видео + ~0,2 МБ/с звука):

| | как | за | против |
|---|---|---|---|
| **т1** (начать с него) | команда `stream_push` в общем списке, тело — base64 | типы specta, страж сырых invoke не нужен | +33 % объёма, кодирование строки |
| т2 | свой протокол `stream://` (как `plugin://`), `fetch` POST с бинарным телом | без base64 | мимо `bindings.ts`, свой обработчик |
| т3 | команда с `tauri::ipc::Request` | без base64 | вне `collect_commands!` — запрещено правилом «список один» |

Прототип меряет т1; если сериализация берёт больше 5 % одного ядра — т2.

Муксер в ffmpeg:
- **м1 (рекомендуется):** Rust пишет FLV в stdin ffmpeg: заголовок AVC из avcC, видео-теги с метками времени такта
  (мс), звук — PCM s16le 44,1 кГц стерео (FLV не умеет флаг 48 кГц; 1470 сэмплов на кадр при 30 к/с). ffmpeg:
  `-f flv -i pipe:0 -c:v copy -c:a aac -b:a 128k -ar 44100 -f flv <адрес>` (AAC 128 кбит/с, 44,1 кГц — так же
  ставит и сайт в `output.audio`). Метки времени явные — пропуск такта = дольше стоит предыдущий кадр, звук и
  картинка не расходятся. Один канал, одинаково на macOS и Windows.
- м2 (запасной): `-f h264 -framerate 30 -i pipe:0` + PCM вторым входом по `tcp://127.0.0.1:<порт>?listen=1`. Требует
  строго постоянной частоты (опоздание → повтор кодирования кадра) и аккуратного порядка открытия входов.

Почему не Б и не В — proposal, В1.

### Д3. Такт из Rust и опоздание кадра

- Отдельный поток Rust с абсолютными дедлайнами `start + n × (1000/fps)` (сон до дедлайна − 2 мс, затем
  доуточнение); дрейф не копится.
- Такт `n` уходит в STREAM_WIN через `Channel` (окно отдаёт его командой `stream_window_attach`), только если пакет
  кадра `n−1` уже пришёл. Иначе такт `n` пропускается и засчитывается потерянным; следующий уйдёт по дедлайну.
- Звук не привязан к доставке кадров: каждый `Tick` несёт `audioFrom` — номер первого ещё не выданного сэмпла, и
  сцена отдаёт звук до конца текущего такта. Пропущенный такт не даёт дыры в звуке.
- Время кадра для сцены — `n / fps`.

### Д4. Окно STREAM_WIN

- Создаёт Rust (`stream/window.rs`): метка `streamWin`, `streamWin.html` → `src/mainStream.ts` → `src/STREAM_WIN/`;
  `visible(false)`, размер = `canvas`, без меню, `skip_taskbar`, `focused(false)`,
  `background_throttling(Disabled)`. Одно окно на сессию, закрывается с ней.
- Без React: окно ничего не показывает. `error` / `unhandledrejection` → `stream_window_state(error)` → сессия
  завершается ошибкой. Права — `capabilities/default.json` (`"*"`), в `main.json` ничего не добавляем.
- Windows — по итогам прототипа: скрытое окно; если WebView2 перестаёт рисовать — видимое окно за пределами экрана
  без панели задач или `additional_browser_args` (`--disable-backgrounding-occluded-windows
  --disable-renderer-backgrounding --disable-background-timer-throttling`; требует своей `data_directory`).
- В `vite.config.ts` — новая точка входа `streamWin`.

### Д5. Звук

- Сцена сводит звук сама (`stream-scene`): `audio(fromSample, count)` → Float32 стерео 44,1 кГц. STREAM_WIN
  переводит в s16le и шлёт вместе с пакетом кадра. Звук зовётся, только если у хозяина есть приёмник: в эфире —
  всегда; в превью сайта — когда человек включил звук (хозяин кладёт блоки в WebAudio) или никогда.
- **Источники** — у каждого своя громкость (`props.volume` слоя, по умолчанию 1,0; 0 — тишина):
  - собственный звук видимого видеослоя. Время — время такта по модулю длины ролика, то же, к которому сцена
    подтягивает кадр `<video>` (Д6). Нет звуковой дорожки — источника нет, и такой слой не глушит музыку;
  - звуковой слой — `props.src = { kind: "library-card", cardId, field }`: все файлы поля карточки — треки.
- **Фоновая музыка** (`stream-scene`, «Фоновая музыка из карточки»), всегда случайно и непрерывно, флагов `loop` и
  `shuffle` нет:
  - следующий трек выбирается случайно в момент, когда текущий кончается, и не повторяет текущий;
  - генератор случайных чисел с зерном из `id` слоя: превью, эфир и будущий офлайн-рендер повторяются;
  - стык без паузы — сэмпл следующего трека идёт сразу за последним сэмплом предыдущего;
  - `props.onlyWhenNoVideoAudio` («играть, только если у видео нет звука», по умолчанию `false`) — коэффициент слоя
    плавно идёт к 0 за ~0,5 с, пока виден видеослой с дорожкой и громкостью > 0, и плавно возвращается. Время трека
    при этом идёт дальше: музыка возвращается с того же места, где была бы.
- **Сводка**: сумма источников с громкостями; превышение 1,0 срезается мягким ограничителем. Имена свойств
  (`volume`, `src`, `onlyWhenNoVideoAudio`) — в таблице договора (`kit/plugin/contract.ts`, копия сайта сверяется) и
  совпадают с `add-stream-tool` Д14.
- **Где берутся сэмплы на машине:** при подготовке Rust раскладывает в PCM s16le 44,1 кГц стерео (ffmpeg, папка
  сессии):
  - каждый трек звуковых слоёв;
  - звуковую дорожку каждого видеофайла — есть ли она, знает `ffprobe_get_info`.

  Хозяин сцены читает блоки с запасом ~2 с через `asset`-протокол с `Range`, поэтому память не растёт с длиной файла.
  На сайте хозяин отдаёт те же блоки из `decodeAudioData` по подписанной ссылке.

### Д6. Плагин «Сцена» — `plugins-dev/streamScene/`

- Плагин каталога v2 без ноды: `plugin.json` (`hosts: ['machine', 'site']`), `scene.ts` → `scene.js` (ESM без
  импортов, без React). В `SYSTEM_PLUGIN_IDS` не входит, выпускается обычным CI плагинов; в наборы его кладёт сайт
  (`add-stream-tool`). Линию берёт программа: константа `STREAM_SCENE_LINE` для версии сцены 1 (`'0.1'`), сборка —
  из набора задачи (Д8). Новая линия «Сцены» = новая версия формата сцены.
- **Формат сцены v1** — типы в `kit/plugin/contract.ts`, раздел «Сцена эфира» (главная копия — программа); копию
  сайта сверяет `plugins:check`, как весь договор. Для людей — `docs/STREAM_SCENE.md` и
  `docs/stream-scene.example.json` сайта; пример проверяют обе стороны (программа — случаем `stream-task.mjs` на копии
  примера). Свойства слоёв — таблица `add-stream-tool` Д14 (обновлённая по решениям владельца 2026-12-17), имена
  совпадают: `image.fit`; `video.volume` (по умолчанию 1,0); `audio = { src, volume, onlyWhenNoVideoAudio }`;
  `text.font = { ref?, family }`, `text.size`, `color`, `align`, `outline`, `shadow` (без `weight`); `plugin.plugin` +
  свойства плагина. `FileRef` — общий с `LayerFileRef`.
- **Браузер и программа — один `scene.js`** (решение владельца: превью сайта рисует он же). Внутри — только
  стандартные веб-API: Canvas 2D, `OffscreenCanvas`, `<video>`, `createImageBitmap`, `FontFace`, `fetch` не
  напрямую, а через хозяина. Запрещены: `window.__TAURI__`, `invoke`, `convertFileSrc`, пути диска, `src/`. Сборщик
  уже не пускает импорты; `plugins:check` дополнительно ищет в `scene.js` следы Tauri (задача 4.1). Всё, что зависит
  от места, даёт `SceneHost`: адрес файла, сеть, загрузку шрифта, источники звука, наличие приёмника звука, слои
  плагинов, журнал. Хозяев два: STREAM_WIN (программа, такт из Rust) и превью редактора сайта (`add-stream-tool`:
  адрес сборки — `GET /api/plugins/scene`, загрузчик `lib/plugins/scene-loader.ts`; сайт даёт адреса файлов,
  загрузку шрифтов `FontFace` и модули слоёв плагинов; такт — `requestAnimationFrame`, `n` — от прошедшего времени;
  рамки и ручки выделения сайт рисует поверх холста сам, сцена их не знает; звук превью — только после клика
  человека, до него `audioSink: false`).
- **Виды плагина.** Правило «плагин = нода и/или слой» вводит `add-chart-plugin` (группы 1–3 — предпосылка этой
  группы): `layer.ts` или пара `node.ts` + `run.ts`, сборка без ноды — признак `layerOnly`, не нода в NODE_WIN. Здесь
  оно расширяется третьим видом тем же способом: `scene.ts` → `scene.js`, `PLUGIN_FILES.scene`, `files.scene`, сборка
  без ноды со сценой — тоже не нода.
- Интерфейсы «Сцены» (тот же раздел договора):

```ts
interface SceneHost {
  fps: number;
  /** Нужен ли звук: эфир — да; превью — пока человек его не включил, нет (audio() тогда не зовётся). */
  audioSink: boolean;
  media(ref: LayerFileRef): Promise<{ url: string }[] | null>;      // картинка, видео; у карточки — все файлы поля
  audio(ref: LayerFileRef): Promise<SceneAudioSource[] | null>;     // треки или дорожка видео (Д5); нет дорожки — []
  loadFonts(ref: LayerFileRef): Promise<string[]>;                  // все файлы поля → FontFace; имена семейств
  fetch: LayerEnv['fetch'];                                         // сеть хозяина (у программы — через Rust)
  layer(id: string, line: string): Promise<LayerModule>;            // layer.js из набора задачи
  layerEnv(): LayerEnv;                                             // env для create() слоёв плагинов
  log(level: LogLevel, text: string): void;
}
type SceneCards = Record<string, { title?: string; values: Record<string, string> }>;
interface SceneInstance {
  /** Шрифты, первые кадры видео, слои плагинов загружены — можно говорить «готова». */
  ready(): Promise<{ warnings: string[] }>;
  renderFrame(n: number, nowMs: number): Promise<{ layerErrors: string[] }>;  // рисует в свой canvas
  audio(fromSample: number, count: number): Promise<Float32Array>;            // стерео 44,1 кГц, перемежённый
  apply(scene: StreamSceneV1, cards: SceneCards): Promise<{ ok: true } | { ok: false; reason: string }>;
  dispose(): void;
}
export default function createScene(init: { canvas: HTMLCanvasElement | OffscreenCanvas; scene: StreamSceneV1; cards: SceneCards; host: SceneHost }): Promise<SceneInstance>;
```

- **Слои плагинов** — договор `add-chart-plugin` Р1: `LayerModule.create(props, env) → Promise<{ draw(ctx, frame),
  duration?, update?(props), dispose? }>`. Каждый слой плагина рисует в свой `OffscreenCanvas` размером с рамку:
  `draw(ctx, { t: n / fps, now: nowMs, width, height, pixelRatio: 1 })`; сцена переносит его в кадр. `env` на машине:
  `host: 'machine'`, `live: true`, `fetch` через Rust (`http_fetch`, без CORS), `fileUrl` — по карте ссылок сессии,
  `log`, `signal` сессии.
- **Стиль графика из карточек.** Если у слоя плагина есть `props.styleCardId`, сцена кладёт
  `cards[styleCardId].values.style` в `props.style` как есть; нормализует его плагин (`normalizeStyle`). Нет карточки —
  `props.style` не ставится, плагин берёт стиль по умолчанию.
- Сборка кадра — Canvas 2D (proposal, В4а):
  - `video` — элемент `<video muted loop>`, сам играет только картинку (звук идёт через `audio()`, Д5), сцена держит
    его у времени такта: поправка `playbackRate` ±2 % при расхождении > 40 мс, при расхождении > 0,5 с — перемотка.
    Так звук видео и его кадры не расходятся больше чем на ~1 кадр;
  - `image` — `createImageBitmap`, `fit`: `contain | cover | fill`;
  - `text` — `fillText` / `strokeText`, тень.
- **Шрифты** (как у сайта, `add-stream-tool` Д14). В `createScene` / `apply` сцена для каждого текста с
  `props.font.ref` зовёт `host.loadFonts(ref)` один раз на ссылку. Хозяин регистрирует **каждый** файл поля карточки
  шрифтов (`.ttf` / `.otf` / `.woff2`) как `FontFace` с семейством = имя файла без расширения, ждёт `load()`, добавляет
  в `document.fonts` и возвращает имена; `props.font.family` выбирает одно из них. Машина: файлы уже скачаны при
  подготовке (через `files`, Д9), `FontFace` строится по asset-адресу файла. `ready()` ждёт все шрифты, поэтому эфир
  не начинается с запасным шрифтом. Нет `ref`, нужного имени среди загруженных нет или файл не читается как шрифт —
  текст рисуется семейством `family` из системных шрифтов и шрифтов программы, `ready()` возвращает предупреждение
  (в журнал и в `metrics.warning`). Превью сайта: тот же `loadFonts` по подписанным ссылкам. Размер — `props.size`.
- `apply(scene, cards)` сопоставляет слои по `id`: неизменённые не трогает, новые грузит до переключения, удалённые
  освобождает (`dispose`), у слоя плагина с новыми `props` (включая новый стиль) зовёт `update`, без него —
  пересоздаёт; смена `canvas` — отказ.
- Ошибка слоя плагина: слой пропускается в этом кадре, в журнал — не чаще раза в минуту на слой.
- Загрузка в STREAM_WIN: `resolvePluginBuild(id, line, pluginSet)` (есть) + новые `loadPluginSceneBuild` и
  `loadPluginLayerBuild` в `src/PluginAPI/loader.ts` (общее ядро `importPluginModule`).

### Д7. Нагрузка задачи `stream` (договор с `add-stream-tool`)

Нагрузку задаёт сайт (`add-stream-tool` Д3); ни ключа, ни ссылок в ней нет:

```jsonc
{
  "schemaVersion": 1, "kind": "stream",
  "stream": { "id": "…", "runId": "…", "teamId": "…", "title": "Котировки" },
  "scene": { "version": 1, "canvas": { "width": 1920, "height": 1080, "fps": 30 }, "layers": [ /* … */ ] },
  "sceneRevision": 7,
  "cards": { "<cardId>": { "title": "…", "values": { "style": "{…}" } } },
  "output": {
    "platform": "youtube",
    "video": { "width": 1920, "height": 1080, "fps": 30, "kbps": 6000, "keyframeSec": 2, "codec": "h264" },
    "audio": { "codec": "aac", "kbps": 128, "sampleRate": 44100, "channels": 2 }
  },
  "report": { "progressSec": 5, "prepareProgressSec": 30, "snapshotSec": 10, "snapshotWidth": 640 }
}
```

- Чистый разбор — `src/PROCESSING/remoteWorker/streamTask.ts` (без IPC, как `playgroundTask.ts`), случай
  `scripts/plugin-cases/stream-task.mjs` в `plugins:check` (там же — проверка копии примера сайта).
- Пределы v1 (как у сайта): `canvas` только 1920×1080@30, `output.video` — тот же кадр; слоёв ≤ 50; сцена ≤ 64 КБ;
  видеобитрейт 1500–9000 кбит/с; звук — всегда AAC 44,1 кГц стерео (другое `sampleRate` — ошибка). `report` —
  с умолчаниями 5 / 30 / 10 / 640. Ссылки на файлы программа собирает из сцены сама (`src` картинок, видео и
  `src` звуковых слоёв, `font.ref` текстов); карточки для `styleCardId` —
  из `cards`. Скрытый `camera` пропускается, видимый — ошибка. Ключа в нагрузке нет и не ищется.

### Д8. Ветка воркера (TS, MAIN_WIN)

- `taskKindOf` → `stream`. `runStreamTask.ts`: разбор → метка `stream` в паспорте (`machine_passport_get`; нет →
  `released` с причиной) → `holdTaskSet` → `plugin_resolve` для `streamScene` линии `STREAM_SCENE_LINE` и каждого
  слоя `plugin` (нет → `released`) → `commands.streamRun(...)` → `finally releaseTaskSet`.
- `TaskOutcome.status` получает `'reported'`: сессия уже отправила `done`/`failed`, `runner.ts` только обновляет
  счётчики.
- `stopWorkerNow` при задаче эфира зовёт `streamStop(taskId, 'local')` вместо `release`: эфир после начала в очередь
  не возвращается (spec «не перезапускается сам»). Мягкая остановка — «после конца эфира».
- `useWorker_store`: фаза `streaming`; `WorkerStatusLine` слушает `stream-status`, начальное состояние —
  `stream_status()`.

### Д9. Файлы эфира (proposal, В2а)

- **Ссылки и размеры**: в начале подготовки — действие очереди `files { taskId }` (`add-stream-tool` Д10; у `rc_` на
  `/api/v1` — `taskFiles`) → `{ expiresAt, files: [{ ref, items: [{ name, sizeBytes, mime, version, url }] } | { ref,
  error }] }`, ссылки живут 6 часов. После `apply` — то же с `refs` (только новые ссылки сцены). `error` у ссылки →
  ошибка задачи с именем.
- **Папка команды** (`project-file`): сессия зовёт методы `StorageService` напрямую — `catch_up(projectId)` по каждому
  проекту, путь в зеркале по `fileId`, строгая гидрация (как `ensureLocalStrict`). Зеркало файл не нашло (проект вне
  охвата токена) — качаем по `url` из ответа `files` в кэш, как файл «Библиотеки».
- **«Библиотека»** (`library-card`): все `items` поля карточки скачиваются в `<app_data>/library-cache/<hash(version)>
  <ext>` через `.part` и переименование; ключ кэша — `version` (ETag объекта), поэтому лежащий файл той же версии не
  перекачивается и между эфирами. Модуль — `storage/library_cache.rs`.
- **Место**: сумма `sizeBytes` из ответа `files` того, чего нет на диске, + 10 % против свободного места → иначе
  `released` «не хватает места» до скачивания.
- **Удержание**: в `StorageService` — в памяти `task_id → набор id` (`hold_task_files` / `release_task_files`).
  `run_eviction` не трогает удержанное (новое решение `KeepHeld`, отдельный счётчик в отчёте). Кэш «Библиотеки»
  чистится в том же раунде демона тем же `evict::decide` (TTL из `EvictionPolicy`, время доступа — mtime файла,
  удержанное — не трогается). После задачи удержание снимается — дальше обычные правила. Перезапуск программы
  удержание теряет — это и есть «вернуться к обычному режиму».
- **Шрифты и треки** — обычные ссылки сцены: скачиваются через `files` в кэш, удерживаются до конца задачи, после
  неё вытесняются как всё (решение владельца по шрифтам). Карта ссылка → путь уходит в `stream_window_config`, по
  ней хозяин STREAM_WIN регистрирует шрифты (Д6).
- **Звук**: после скачивания — раскладка в PCM треков и звуковых дорожек видео (Д5).
- Ход скачивания — в `metrics.prepare` отчётов шага `prepare` (Д10).

### Д10. Отчёты, команды, ключ, снимки (Rust, `stream/reporter.rs`; сайт — `add-stream-tool` Д7–Д9, Д11)

- **Шаги.** `prepare` — от начала подготовки до `ready` (`running`, затем `done`); `live` — от начала отправки на
  площадку (`running`; по `started_at` этой строки сайт пишет «в эфире с»), в конце — `done` по `stop` или `error`.
  Ошибка подготовки — `error` у `prepare`.
- **Тело.** `{ taskId, stepId: "prepare" | "live", status, message, metrics: { phase, fps, bitrateKbps, droppedFrames,
  uptimeSec, reconnects, warning?, prepare?: { doneFiles, totalFiles, doneBytes, totalBytes }, snapshotAt,
  sceneRevision }, ack: [{ id, ok, message? }] }`. `metrics` — плоский объект ≤ 2 КБ; `phase` — `preparing / ready /
  live / stopping / error`; `sceneRevision` — что сейчас в эфире.
- **Частота.** В эфире — каждые `report.progressSec` (5 с), при подготовке — не реже `report.prepareProgressSec`
  (30 с), при смене фазы — сразу.
- **Ответ.** `{ ok: true, commands: [{ id, type: "stop" } | { id, type: "apply", revision, scene, cards }],
  snapshotUrl? }`. Разбор терпимый (`#[serde(default)]`): `{ ok: true }` = команд нет; неизвестный `type` → в `ack`
  `{ ok: false, message: "неизвестная команда" }`. Исполненный `id` повторно не исполняется, но подтверждается снова.
- `storage/client.rs`: `queue_progress` возвращает разобранный ответ (`QueueProgressReply`); IPC
  `storage_queue_progress` по-прежнему отдаёт `()` — `bindings.ts` и плагин `remoteWorker` не меняются. Новые:
  `queue_stream_progress`, `queue_files`, `queue_secrets`.
- **Аренда** задачи эфира — 2 минуты (сайт, `add-stream-tool` Д4). 409 / 404 на отчёт → эфир завершается («задачу
  держит не эта машина»), больше отчётов нет. Сетевые сбои — эфир идёт; дошедших отчётов нет дольше срока аренды (из
  `leaseExpiresAt` при `claim`, иначе 2 мин) → завершение «нет связи с сайтом».
- `stop` → фаза `stopping`: такт останавливается, кодировщик дописывает, stdin ffmpeg закрывается, ожидание выхода
  ≤ 10 с → `live: done` → `done` (без файлов). Любая другая концовка после начала эфира → `failed` с причиной (после
  шага `live` сайт и `release` превращает в `failed`, `add-stream-tool` Д5).
- `apply`: `revision`, `scene`, `cards` → новые ссылки через `files` с `refs` и скачивание (Д9) → `Apply` в Channel →
  `ack` и `metrics.sceneRevision = revision`. Изменение `canvas` → отказ «меняется только перезапуском эфира».
- **Ключ**: действие `secrets { taskId }` (`add-stream-tool` Д11; у `rc_` — `taskSecrets`) → `{ secrets: { url, key }
  }` сразу после `ready`, перед запуском ffmpeg; адрес отправки — `url/key`, при пустом `key` — `url`. Хранится только
  в памяти сессии и в аргументах процесса ffmpeg; в журнал, окно логов, отчёты — адрес с «…» вместо ключа (тот же
  приём, что `without_url`). Конец задачи — значение стирается.
- **Снимок** (`add-stream-tool` Д9): действия очереди нет. Ответ на отчёт шага `live` несёт `snapshotUrl` — подписанный
  PUT (`image/jpeg`, живёт 2 минуты); сессия держит последний. Раз в `report.snapshotSec` (10 с) Rust шлёт
  `Snapshot` в Channel; STREAM_WIN уменьшает кадр до ширины `report.snapshotWidth` (640 px), JPEG качества ~0,7
  (≤ 150 КБ) → `stream_push(kind: 'jpeg')` → Rust делает `PUT` по `snapshotUrl` (`Content-Type: image/jpeg`, без
  токена) → `metrics.snapshotAt`. Нет адреса — снимка нет; отказ PUT (адрес протух) — ждём адрес следующего ответа.
- **Счётчики**: свои (такты, пришедшие кадры, пропуски) + `-progress pipe:2` ffmpeg (`bitrate`, `speed`,
  `total_size`). `speed < 0,97` дольше 30 с → `warning: "исходящий канал не успевает"`.
- **Переподключение**: ffmpeg вышел с ошибкой в фазе `live` → такт продолжается (кадры копятся не дольше 2 с, потом
  отбрасываются), новый ffmpeg через 2, 4, 8, 16, 30 с; поток после переподключения начинается с опорного кадра
  (принудительный `keyFrame`). 5 неудач подряд → `failed` «площадка недоступна».

### Д11. Метка `stream` и старые программы

- **Старые программы** (паспорт с меткой `stream`, но без исполнителя — выпуск `add-machine-passport`) задачу не
  получают: сайт ставит задаче `min_app_version = STREAM_TASK_MIN_APP` — версию программы с этим изменением
  (существующий механизм, как `PLAYGROUND_TASK_MIN_APP`). Нового поля в паспорте нет.
- **Платформы без исполнителя.** `passport/` ставит метку `stream` только при пройденной проверке кодирования **и**
  платформе из `STREAM_RUNNER_PLATFORMS` (macOS; Windows — если прототип скажет «идём», задача 1.7). Метка
  считается при сборке паспорта, а не хранится в кеше проверки, поэтому `STREAM_CHECK_VERSION` не растёт. Итог
  проверки кодирования в паспорте остаётся виден (`stream.ok`), просто без метки.

### Д12. Запрет сна (`stream/power.rs`)

- macOS: `NSProcessInfo.beginActivityWithOptions(NSActivityUserInitiated | NSActivityLatencyCritical, "Идёт эфир")` —
  запрещает сон по простою и App Nap процесса; снятие — `endActivity`. Зависимость — `objc2-foundation` (уже в
  дереве через tauri, становится прямой с функцией `NSProcessInfo`).
- Windows: `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` в потоке, живущем всю сессию (состояние
  привязано к потоку); снятие — `ES_CONTINUOUS`. Функция `Win32_System_Power` у крейта `windows`.
- Экран гаснуть может. Если прототип покажет, что при погашенном экране кадры встают, — добавить
  `NSActivityIdleDisplaySleepDisabled` / `ES_DISPLAY_REQUIRED`.
- Альтернативы: `caffeinate -i -w <pid>` — не спасает от App Nap; крейт `keepawake` — новая зависимость ради двух
  вызовов.

### Д13. Закрытие окна и выход во время эфира (proposal, В3а)

- `lib.rs`: обработчик `CloseRequested` у `main` при активной сессии — `api.prevent_close()` и broadcast
  `stream-exit-blocked`. Запуск переходит на `.build()` + `.run(|app, event|)`: `RunEvent::ExitRequested` без кода
  (Cmd+Q, меню) при активной сессии — `prevent_exit()` и то же событие.
- MAIN_WIN показывает диалог (`kit/ui`): «Идёт эфир. Закрыть программу и прервать эфир?». «Закрыть» →
  `stream_confirm_exit()`: сессия завершается с причиной «программу закрыли» (`failed`), флаг «выход подтверждён»,
  `app.exit(0)`.
- Выключение системы не перехватываем: ffmpeg умрёт, сайт поставит «прервано» по протуханию аренды.
- Обновление программы во время эфира проходит через тот же запрет выхода.

### Д14. IPC-команды (все — в `commands/stream_commands.rs`, общий список `collect_commands!`)

| команда | кто зовёт | что |
|---|---|---|
| `stream_run(input) → StreamRunResult` | MAIN_WIN | вся сессия, возвращается по её концу |
| `stream_stop(task_id, reason)` | MAIN_WIN | `local` — аварийная остановка воркера |
| `stream_status() → Option<StreamStatus>` | MAIN_WIN | начальное состояние строки воркера |
| `stream_confirm_exit()` | MAIN_WIN | Д13 |
| `stream_window_config() → StreamWindowConfig` | STREAM_WIN | сцена, `cards`, `pluginSet`, линия «Сцены», карта ссылка → путь, `output`, `report` |
| `stream_window_attach(channel)` | STREAM_WIN | Channel для `Tick` / `Apply` / `Snapshot` / `Stop` |
| `stream_window_state(state, message)` | STREAM_WIN | `ready` / `applied` / `error` |
| `stream_push(kind, payload_b64, meta)` | STREAM_WIN | пакет видео, блок PCM, JPEG (транспорт т1, Д2) |

Каждая — с регенерацией `src/bindings.ts` (`cargo test export_bindings`). События: `stream-status`,
`stream-exit-blocked` (broadcast, без `emit_to`).

### Д15. Прототип (группа задач 1)

- Код прототипа — сразу в своих местах (`src-tauri/src/stream/`, `STREAM_WIN`), чтобы не выбрасывать: окно, такт,
  Channel, `stream_push`, FLV-писатель, запуск ffmpeg, счётчики. Вход — временные команды `stream_proto_start({ url,
  minutes, scene })` / `stream_proto_stop` и кнопка в dev-режиме; удаляются, когда `stream_run` покрывает путь
  (задача 7.2).
- Тестовая сцена в STREAM_WIN — three.js (вращающиеся объекты, видео 1080p текстурой, текст с часами и номером кадра)
  + тон 1 кГц со щелчком раз в 10 с и вспышкой кадра в тот же такт (для замера рассинхрона). Тестовое видео несёт
  свой щелчок и вспышку в дорожке — так меряется и рассинхрон звука видеослоя с его кадрами (Д5, Д6). three.js — одна
  установка зависимости (правило CLAUDE.md: один install или ручная инструкция).
- **Порядок** (решение владельца: ключ YouTube и машину с Windows он подготовит позже). Всё, что не требует их, —
  первым, на локальный приёмник `ffmpeg -listen 1 -i rtmp://127.0.0.1:1935/live/test -c copy proto.flv`: 10 минут,
  затем 2 часа на macOS со всеми состояниями окна и экрана. По ним — решение «идём» для macOS, после него начинаются
  группы 2–8. Прогон 2 часа на YouTube и Windows — отдельными задачами, когда будут ключ и машина; они могут поменять
  только итог для YouTube-здоровья потока и для Windows.
- Критерии «идём / не идём» — tasks, группа 1. Итог записывается сюда, раздел «Итоги прототипа».

## Почему не подходят существующие

- **Окно эфира (STREAM_WIN):** MAIN_WIN — интерфейс человека, свёрнутым притормаживается, закрытие = выход;
  NODE_WIN — редактор графа и realm локальной обработки, тяжёлый и закрываемый; PREVIEW_WIN — видимые окна человека с
  React и своим реестром `preview-*`. Нужен realm, который никто не видит и не закрывает, с одной задачей.
  Отрисовка без webview (Rust) не исполнит `scene.js` — а он обязан совпадать с превью сайта.
- **Сессия в Rust вместо `processItem` / `runPlaygroundTask`:** те гоняют шаги, которые заканчиваются; эфир — долгий
  процесс с командами, тактом и переподключением. `ctx.ffmpeg.run` плагина v2 ждёт конца процесса и не даёт писать в
  stdin (это записано в `IDEAS.md` сайта как препятствие).
- **ffmpeg эфира вместо `ffmpeg_exec_with_progress`:** тот — разовый «файл → файл» по аргументам, гаснет по флагу
  полосы обработки; здесь — процесс со stdin на часы, свой перезапуск. Общий — путь к ffmpeg (`resolve_program_path`)
  и разбор прогресса.
- **Отчёты из Rust вместо `startLeaseRenewal` (TS):** тот продлевает аренду по шагу раз в 5 минут и живёт на таймерах
  MAIN_WIN; эфиру нужны счётчики и команды каждые 10 с независимо от окна.
- **Удержание вместо флага `pinned`:** флаг — выбор человека, лежит в индексе; снять его после эфира — значит стереть
  этот выбор, а не снимать — оставить мусор навсегда. Удержание по задаче — как `pluginHoldSet` у наборов.
- **Кэш «Библиотеки» вместо зеркала и `ctx.tmp`:** зеркало раскладывает только каталоги проектов, файлов
  `library/<команда>/…` в нём нет; `ctx.tmp` убирается после шага. Вытеснение кэша — тот же `evict::decide`.
- **«Сцена» плагином каталога вместо системного плагина в бандле или кода в `src/`:** бандл обновляется только
  выпуском программы, код в `src/` сайт не загрузит.
- **Запрет сна:** в программе его нет нигде.

## Risks / Trade-offs

- [WebView2 на Windows притормаживает или выгружает скрытое окно; `background_throttling` там не работает] →
  Прототип на Windows: скрытое окно → окно за экраном → флаги WebView2 со своей папкой данных. Не вышло — Windows
  не входит в `STREAM_RUNNER_PLATFORMS`, метки `stream` там нет, v1 только macOS.
- [Аренда 2 минуты: сбой сети дольше неё гасит эфир, хотя RTMP мог бы идти] → Так задумано сайтом (два эфира
  одновременно хуже); значение подбирается после прототипа (`add-stream-tool`, Open Questions).
- [`VideoEncoder` в WebView2 недоступен или программный] → Тот же исход: Windows ждёт решения; macOS идёт.
- [Погашенный или заблокированный экран останавливает отрисовку GPU] → Проверка в прототипе; запасной ход — не
  гасить экран (`ES_DISPLAY_REQUIRED`, `NSActivityIdleDisplaySleepDisabled`).
- [`<video>` в скрытом окне ставится на паузу или уходит от времени такта; со своим звуком видео это слышно как
  рассинхрон] → Проверка в прототипе: тестовое видео со щелчком и вспышкой в своей дорожке (задача 1.2). Поправка
  скорости от 40 мс и перемотка от 0,5 с (Д6). Если видео встаёт совсем или не держится в пределах кадра —
  видеослой через WebCodecs `VideoDecoder` (было «Потом», станет v1).
- [Ключ виден в списке процессов (`ps`) — он в аргументах ffmpeg] → Принято владельцем 2026-12-17. Убрать ключ из
  аргументов (локальный ретранслятор) — если понадобится.
- [Эфир берёт любая свободная машина, включая наши (решение владельца)] → Ограничений нет; занятость наших машин
  видна в очереди админки сайта.
- [Локальная обработка на той же машине отнимает CPU/GPU у эфира] → Разрешено владельцем; предупреждение `speed` и
  счётчик потерь в строке воркера и в `metrics.warning`; запрет — «Потом».
- [`scene.js` случайно использует возможность программы и ломает превью сайта] → `plugins:check` ищет следы Tauri в
  `scene.js`; случай проверки грузит сцену с поддельным браузерным хозяином (задачи 4.1, 4.5).
- [Сайт не узнал о конце эфира (программу убили)] → Аренда протухает, сайт ставит «прервано» (решение владельца).
- [Утечка памяти в webview за часы] → Критерий прототипа ≤ 200 МБ за 2 ч; `VideoFrame.close()` после `encode`,
  `ImageBitmap.close()` при `apply`.
- [Набор плагинов сайта без `streamScene`] → Задача возвращается с причиной до эфира; сайт кладёт сцену в наборы
  (`add-stream-tool`).

## Migration Plan

1. Прототип (группа 1) — в dev-сборке, ничего не выпускается. Итог — сюда.
2. Предпосылка — `add-chart-plugin`, группы 1–3 (договор слоя, сборка, слой-плагин в программе).
3. Договор: сцена v1 и `scene.js` в `kit/plugin/contract.ts`, копия на сайт (`add-stream-tool`); сборщик.
4. Программа с исполнителем; метка `stream` — только на платформах `STREAM_RUNNER_PLATFORMS`. Старый сайт задач
   `stream` не создаёт — ничего не меняется.
5. `streamScene` — в каталог CI плагинов; админ кладёт в набор `test`, затем `current`.
6. Сайт вписывает `STREAM_TASK_MIN_APP` = версия программы из шага 4 и включает `tool.stream`
   (`add-stream-tool`, Migration Plan).

Откат: прежняя версия программы ниже `STREAM_TASK_MIN_APP` — задач эфира не получает. Кэш `library-cache/` старая
версия не читает (папку можно удалить руками).

## Итоги прототипа

Заполняется по группе 1: выбранные транспорт и муксер, режим окна на macOS и Windows, замеры (CPU, потери, канал,
память, рассинхрон), решение «идём / не идём».

**Состояние на 2026-12-18:** код 1.1–1.2 готов, прогоны 1.3–1.4 ещё не делались — их запускает владелец (ниже).
Окно эфира вживую не запускалось. Без окна проверено: FLV-писатель против ffmpeg программы (`#[ignore]`-тест
`живой_flv_через_ffmpeg`: H.264 1080p30 copy + AAC 44,1 кГц, разбор `-progress`), рецепт тестового ролика (тест
`живой_тестовый_ролик`: 20,000 с, белые кадры 150 и 450, щелчки ровно в 5 и 15 с и только справа), RTMP-петля,
приёмник, `nettop` и анализ (`run.mjs --self-test`: заложенные 0 и +40 мс измерены как 0 и +40 — базового сдвига
AAC в такой цепочке нет).

### Что построено

- Rust `src-tauri/src/stream/`: `tick` (такт, ворота), `flv` (м1), `ffmpeg` (процесс эфира, очередь в stdin,
  `-progress`, адрес без ключа), `window` (STREAM_WIN по Д4, pid WebContent), `power` (macOS), `proto` (сессия
  прототипа, тестовый ролик, счётчики, «почтовый ящик»); команды — `commands/stream_commands.rs`.
- STREAM_WIN: `streamWin.html` → `src/mainStream.ts` → `src/STREAM_WIN/` (`index.ts` — подключение и такт,
  `protoScene.ts` — сцена three.js и звук, `encoder.ts` — `VideoEncoder`, `push.ts` — транспорт т1,
  `videoFollow.ts` — `<video>` за тактом по Д6, `report.ts` — `ready` / `error` / `info`).
- Вход: кнопка с антенной в верхней панели главного окна (только dev; 10 минут на локальный приёмник, повторное
  нажатие — стоп) и папка `<app_data>/stream-proto/inbox/` (только debug-сборка) — через неё запускает скрипт.
- Скрипт замера: `scripts/stream-proto/run.mjs` + `analyze.mjs`.

**Путь кадра.** Поток такта Rust (абсолютные дедлайны) → `TickGate` → `Channel` → STREAM_WIN: звук
`[audioFrom, +audioCount)` → s16le → `stream_push('audio')`; three.js рисует такт `n` на холст WebGL 1920×1080 →
`new VideoFrame(canvas, { timestamp: n·10⁶/30 })` → `VideoEncoder` (`avc1.640028`, CBR, realtime, prefer-hardware,
AVCC; при отказе — запасные настройки, принятые уходят в `ready`) → пакет → base64 → `stream_push('video', { n,
key, avccB64 })` → Rust `FlvMuxer` (заголовок и `onMetaData`, заголовок AVC из avcC, кадры по времени такта, PCM
`0x3F` по номеру сэмпла; дыра в звуке — тишиной, наложение — отрезается) → очередь 240 пакетов → поток записи →
stdin `ffmpeg -f flv -i pipe:0 -map 0:v:0 -map 0:a:0 -c:v copy -c:a aac -b:a 128k -ar 44100 -ac 2 -f flv
-flvflags no_duration_filesize <адрес>` (`-progress pipe:2`).

### Как запустить 1.3 (10 минут на локальный приёмник)

1. Программа в dev-режиме с этим кодом: `npm run tauri:dev` (если уже открыта — перезапустить: Rust-часть новая).
2. Во втором терминале из корня репозитория: `node scripts/stream-proto/run.mjs`.
3. Скрипт поднимет приёмник, запустит прототип и скажет «фаза свёрнуто» (плюс уведомление macOS) — свернуть главное
   окно программы. Окно эфира на экране не появится вовсе (оно скрытое). Раз в 30 с скрипт печатает строку: время
   эфира, такты, `speed`, CPU программы / WebContent окна эфира / ffmpeg, память, размер записи.
4. Через 10 минут эфир остановится сам; скрипт дождётся приёмника, сделает анализ (~1 мин) и напечатает итог по
   критериям 1.5, подробно — `results.md` в папке прогона. Всего ~12–13 минут. Раньше — Ctrl+C: эфир
   остановится, анализ всё равно будет.

Папка прогона — `<app_data>/stream-proto/runs/<дата-время>-10m/` (`<app_data>` =
`~/Library/Application Support/com.fsmanager.tauri.alexiv`): `proto.flv` (~0,5 ГБ за 10 мин), `session.json`
(pid'ы), `stats.jsonl` (счётчики программы раз в секунду), `events.log`, `samples.jsonl` (CPU, память, трафик раз в
5 с), `assertions.txt` (`pmset -g assertions`), `results.md` / `results.json`. Тестовый ролик собирается при первом
запуске (~5 с) в `<app_data>/stream-proto/assets/clip-v1.mp4` и `.pcm` — рецепт в `clip_args` / `pcm_args`
(`stream/proto.rs`), в git его нет.

Т1 или т2: в `results.md` — «Транспорт пакетов (т1)»: доля ядра на base64 в окне + разбор в Rust (критерий ≤ 5 %) и
среднее время вызова туда-обратно. М1 или м2: м1 работает, если `proto.flv` — H.264 1080p30 + AAC 44,1 кГц без дыр.

### Как запустить 1.4 (2 часа)

`node scripts/stream-proto/run.mjs --minutes 120 --say` — то же, плюс подсказки фаз голосом и уведомлением:
0–10 мин главное окно свёрнуто; 10–20 — развёрнуто и перекрыто другим окном; 20–30 — экран погашен
(`--auto-display` гасит сам: `pmset displaysleepnow`); 30–40 — экран заблокирован (Ctrl+Cmd+Q); 40–120 — снова
свёрнуто, ничего не трогать. Запись ~5,6 ГБ — место скрипт проверяет до старта. Сон держат `caffeinate -i` скрипта и
запрет сна прототипа. В `results.md` — потери по фазам.

Прочие ключи: `--no-activity` (без запрета App Nap), `--kbps N`, `--url rtmps://…/ключ` (1.6: без приёмника и
анализа записи, только счётчики и CPU), `--analyze <папка>` (повторить анализ), `--self-test` (проверка скрипта без
программы, ~1 мин), `--help`. На Windows (1.7) скрипт пока не снимает CPU и память (`ps`/`nettop` — macOS).

## Open Questions

Не меняют подход и разбиение задач; договор очереди и слоя сведён с `add-stream-tool` (Д3–Д12) и `add-chart-plugin`
(Р1):

- Аренда 2 минуты, отчёт 5 с, снимок 10 с и 640 px — подбираются после прототипа вместе с сайтом.

Закрыто решениями владельца 2026-12-17: шрифты — `props.font.ref` на карточку шрифтов через `files` (Д6, Д9); звук
видеослоёв — в v1 (Д5).
