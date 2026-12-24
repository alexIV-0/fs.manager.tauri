# Design: локальная озвучка (llama.cpp + Qwen3-TTS)

## Context

- Паспорт машины (`add-machine-passport`) собирает `apps.*`, метки по `LABELS` и отправляет на сайт. Фронт
  передаёт Rust папки из настроек (`RefreshInput`), потому что они живут в localStorage окна.
- Загрузка зависимостей (`deps_commands.rs`, `DepsDownloadPanel.tsx`) уже умеет скачивать файлы с прогрессом
  (`download_to` → `.part` + событие `deps-progress`), распаковывать zip (ffmpeg) и подключать папку моделей
  whisper к рабочему пути (`folderPath_store` / `pathPattern_store`).
- Шаг 0 (`~/bench-tts/RESULTS.md`) подтвердил: `llama-tts` из `llama.cpp` b13171 + `Qwen3-TTS-12Hz-1.7B-Base-Q8_0`
  и `mmproj-...-Q8_0` работают офлайн; на macOS бинарник ищет dylib относительно себя (`@rpath`) — нужен
  `DYLD_LIBRARY_PATH` на папку движка. На этой машине сборка только x64; для Apple Silicon и Windows есть свои
  ассеты того же тега.
- Плагины v2 — один исходник для машины и сайта; машинный контекст даёт `ctx.description.folderPath`, `ctx.machine.exec`
  (с `cwd`/`env`), `ctx.machine.invoke`, `ctx.output`, `ctx.tmp`, `ctx.ffmpeg`, `ctx.signal`.
- `MACHINE_LABELS` и словари `OptionsSource` — общий закрытый договор; `v2-format.js` держит зеркало для
  упаковщика, сайт — копию `contract.ts`.
- Решение владельца (2026-12-24, вариант 1): источник правды об установленных моделях TTS — реальные файлы папки
  `tts`, имена любые; настройки показывают каталог известных моделей (зелёный значок у скачанных) и найденное в
  папке; плагин строит выпадающий список из пары файлов в папке через машинный словарь `ttsModels` (как
  `whisperModels` у `transcribeVA`).

## Goals / Non-Goals

**Goals:**
- Ноль ручных установок: движок и модели ставит программа, на macOS/Linux/Windows.
- Метка `tts` означает «озвучка реально может запуститься»: движок рабочий и есть хотя бы одна полная пара.
- Один плагин «Озвучка сценария» для обеих сторон; на сайте доступность по метке/модели решает его изменение.
- Ошибки плагина читаемые: что не установлено и куда идти (Настройки → Пути → Озвучка (TTS)).

**Non-Goals:**
- Не делаем контроль речи, мастеринг и сборку полного `voice/NN.wav` — это следующие изменения.
- Не качаем модели в фоне при запуске и не держим очередь загрузок после закрытия вкладки.
- Не скачиваем произвольные модели по ссылке: каталог загрузок — три известные пары; произвольные файлы только
  подхватываются из папки и удаляются ею же.
- Не храним имена моделей в паспорте и на сайте: там только метка `tts` и число полных пар.

## Decisions

### Р1. Движок `llama.cpp`

`src-tauri/src/commands/deps_commands.rs`:
- `LLAMA_TAG = "b13171"`; ассет по паре ОС/арх (`llama_asset`): macOS/Linux — `.tar.gz` (x64/arm64), Windows —
  `llama-b13171-bin-win-cpu-x64.zip` / `arm64.zip`. URL — релиз GitHub `ggml-org/llama.cpp`.
- Установка в `app_data/bin/llama-b13171` (`llama_tts_dir`), бинарник `llama-tts` / `llama-tts.exe`
  (`llama_tts_bin`). Распаковка tar.gz (`flate2` + `tar`) и zip во временную `stage` с проверкой размера каждого файла
  (`MAX_FILE`), сохранением symlink'ов, подъёмом единственной корневой папки архива; подмена установки только после
  успешной распаковки; исполняемые биты (`make_tree_executable`), на macOS — снятие карантина (`xattr`).
- `llama_tts_version(bin)` запускает `llama-tts --version` с `current_dir` = папка движка и
  `DYLD_LIBRARY_PATH`/`LD_LIBRARY_PATH` (macOS/Linux); строка версии — из stdout.
- Команды: `deps_tts_engine_status` → `TtsEngineStatus { installed, version, path }` (path — путь к бинарнику),
  `deps_download_tts_engine` (прогресс `id: "tts-engine"`). Зарегистрированы в `lib.rs`, типы — в `bindings.ts`
  (`cargo test export_bindings`).

### Р2. Модели Qwen3-TTS: каталог загрузок и сканирование папки

- Каталог загрузок `TTS_MODEL_SPECS` — три известные пары (`name`, `filename`, `mmproj_filename`, `main_bytes`,
  `mmproj_bytes`, `recommended`):
  - `Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf` + `mmproj-Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf` (рекомендуемая);
  - `Qwen3-TTS-12Hz-1.7B-Base-Q4_K_M.gguf` + `mmproj-Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf`;
  - `Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf` + `mmproj-Qwen3-TTS-12Hz-1.7B-Base-bf16.gguf`.
- Папка: `target_tts_models_dir(app, dir)` — переданная непустая папка (из «Путей»), иначе `app_data/tts-models`;
  папка создаётся. По умолчанию подключается в настройку `tts` после первой скачанной модели
  (`connectDownloadedTtsModels`), заданную вручную не переключает (как с whisper).
- **Сканирование папки — источник правды** (`scan_tts_pairs(dir)` → `InstalledTtsPair { filename,
  mmproj_filename: Option<String>, main_bytes, mmproj_bytes }`):
  - берутся непустые `.gguf`-файлы; `.part` и пустые не считаются; `mmproj*` — отдельный список;
  - основная модель — любой `.gguf`, имя которого (без учёта регистра) не начинается с `mmproj`;
  - mmproj подбирается по порядку: известная пара каталога; `mmproj-<имя модели>` (без учёта регистра);
    единственный `mmproj` в папке; единственный `mmproj`, у которого ядро совпадает с последним токеном имени
    модели (вариант `Q8_0`/`bf16`/`Q4_K_M`); иначе `None` — неполная пара; `mmproj` без основной модели моделью
    не считается.
- `count_tts_pairs(dir)` считает любые полные пары (у `mmproj_filename` есть значение) — для паспорта.
- `deps_list_tts_models(dir)` → `TtsModel[]`: всегда три известные спецификации каталога (`known: true`,
  `downloaded` — полная пара в папке, `partial` — основная есть, mmproj нет, `mmproj_filename` — реально
  подобранный или из каталога) и дополнительно произвольные основные модели из папки (`known: false`,
  `downloaded` — полная пара, `partial` — без mmproj; `name` = имя файла). У известных `partial` даёт кнопку
  «Скачать» с пометкой «неполная пара», у скачанных — зелёный `CheckCircle2`.
- `deps_tts_installed_models(dir)` → `TtsInstalledModel[] { filename, mmproj_filename }` — все основные модели
  папки с подобранным mmproj (включая неполные с `null`); используется словарём `ttsModels` и плагином.
- `deps_download_tts_model(filename, dir)`: имя только из `TTS_MODEL_SPECS` (URL не склеивается из произвольной
  строки); каждый файл пары — `download_to_with_progress` (`.part`, прогресс `id: filename` от общего размера
  пары), источники по очереди: `huggingface.co` и `hf-mirror.com`; уже существующий ненулевой файл пропускается.
  Страж `begin_download` запрещает дубль, отмена — из `fix-deps-downloads`.
- `deps_delete_tts_model(filename, dir)`: имя проверяется `check_tts_model_filename` (`.gguf`, без `/`, `\`,
  `..`); удалять `mmproj` отдельно нельзя; удаляется основной файл и его `.part`, парный `mmproj` и его `.part` —
  только если после удаления его не использует другая оставшаяся полная пара (общий mmproj Q8_0 у Q8_0/Q4_K_M
  сохраняется). `deps_tts_models_dir()` отдаёт папку по умолчанию.
- Проверки Rust: юнит-тесты `scan_tts_pairs`/`count_tts_pairs` (фиксированная пара, произвольные имена,
  единственный mmproj, неоднозначность, `.part`), `check_tts_model_filename` (traversal, `.bin`, `.part`).

### Р3. Метка `tts` в паспорте

- `passport/apps.rs::detect_tts(app, dir)`:
  - движок: файл есть и `llama-tts --version` прошёл (строка версии);
  - модели: `count_tts_pairs` по папке (`target_tts_models_dir` с `RefreshInput.ttsDir`);
  - `ok` — только если есть и версия, и хотя бы одна полная пара; иначе `reason` перечисляет причины
    («движок llama.cpp (llama-tts) не установлен», «в папке моделей TTS нет ни одной полной пары «модель + mmproj»»);
  - `AppInfo { ok, version, reason, path, source, models: Some(число пар) }`.
- `passport/mod.rs`: `Apps.tts`, `RefreshInput.ttsDir`, `LABELS = ["ffmpeg","ae","moho","whisper","tts","stream"]`,
  `site_payload` включает `tts`; метка `tts` — при `ok`.
- Сайт: `PASSPORT_APPS` и схема `apps` уже принимают `tts` (сделано синхронно; см. `add-tts-nodes`).

### Р4. Интерфейс: «Пути» и блок «Эта машина»

- `TabPaths.tsx`: после секции моделей whisper — `TtsEngineSection` (движок: статус/версия, «Скачать»/«Переустановить»)
  и `TtsModelsSection` (поле папки `tts` с выбором папки, аккордеон моделей под полем: три известные пары
  каталога всегда + найденные в папке произвольные модели с пометкой «в папке» и «неполная пара»; зелёный значок
  у полной пары; «Скачать» у известных недоскачанных, «Удалить» с подтверждением у скачанных, неполных и
  найденных в папке; «Скачать всё» — очередь только известных пар; прогресс/остановка/восстановление по имени файла из
  `fix-deps-downloads`).
- `pathPattern_store.ts`: `folderPathDefault` включает `tts`; `ensureTtsFolder` убран — папку подключает
  авто-подключение после первой скачанной модели и ручной выбор в поле.
- `machinePassport.ts`: `refreshInput` передаёт `ttsDir`; следит за сменой `whisperDir`/`ttsDir`;
  `connectDownloadedTtsModels()` подключает скачанные модели при запуске, если настройка пуста.
- `MachinePassportSection.tsx`: строка «Озвучка (TTS)» с `моделей: N` (`LABEL_TITLE.tts`).
- **Почему не подходят существующие (новых компонентов нет).** Секции встроены в существующие
  `DepsDownloadPanel.tsx` и `TabPaths.tsx` по образцу `WhisperModelsSection` / ffmpeg; примитивы — уже
  используемые в окне (`Accordion`-паттерн панели, кнопки, поле пути). Отдельный компонент не заводился.

### Р5. Договор с сайтом и плагинами

- В `kit/plugin/contract.ts` `MACHINE_LABELS` дополнен `tts` (6 меток), в `OptionsSource` добавлен машинный
  словарь `ttsModels` (только для нод без `site`, в `SITE_OPTIONS_SOURCES`/`SITE_OPTIONS_PREFIXES` не входит);
  зеркало `plugins-dev/_packScripts/v2-format.js` (`OPTIONS_FROM`) и копия
  `innovation-hub/lib/plugins/contract.ts` обновлены синхронно.
- Сайт: `MACHINE_OPTIONS_FROM` в `innovation-hub/lib/plugins/node-manifest.ts` принимает `ttsModels`, поэтому
  `voiceScenario` (`hosts: ['machine']`, без `site`) проходит `machinePlaygroundProblem`.
- Программа: `src/Utils/pluginNodeV2.ts` (`isDdmSource`) превращает `optionsFrom: 'ttsModels'` в `ddm` с токеном
  `#ttsModels`; `src/NODE_WIN/hooks/useResolveOptions.ts` строит варианты по папке `tts` из настроек (иначе
  `deps_tts_models_dir`) через `deps_tts_installed_models`, оставляя только полные пары; `PluginBuilderWin/types.ts`
  знает `#ttsModels`; `flowServiceCheck.ts` (`collectServiceRefs` → `ttsIssues`, код `tts-missing`) даёт
  предупреждение, если выбранного файла нет среди полных пар папки.
- `plugins:check` сверяет зеркало; `needs` плагина проверяется по `MACHINE_LABELS`; `npm run plugins:check` на
  сайте сверяет копию договора с программой.

### Р6. Плагин «Озвучка сценария» (`voiceScenario` 0.1)

Файлы: `plugins-dev/voiceScenario/{plugin.json,node.ts,run.ts}` + случай `scripts/plugin-cases/voiceScenario.mjs`.

`plugin.json`: `id: "voiceScenario"`, `version: "0.1"`, `apiVersion: 2`, `colorType: "ai"`, `needs: ["tts"]`,
`copyAssets` не нужен.

`node.ts`:
- `hosts: ['machine']` (использует движок и папки машины).
- Входы: `script` (`json`, обязательный — файл сценария `NN.json`), `speaker` (`audio`, обязательный — речевой
  образец, WAV).
- Выход: `audio` (`audio`, `list: true`) — WAV-файлы по сценам.
- Поля:
  - `model` — `select` с `optionsFrom: 'ttsModels'` (варианты строит программа из полных пар папки `tts`, имена
    любые), умолчание — `DEFAULT_TTS_MODEL` (имя рекомендуемой Q8_0);
  - `language` — `select` `ru` / `en`, умолчание `ru`;
  - `speakerText` — `textarea`, текст речевого образца (пусто — без `--tts-speaker-text`);
  - `targetPath` — `saveTo`, `input: true` («Куда сохранить»).

`run.ts`:
1. Движок: `ctx.machine.invoke('deps_tts_engine_status')`; не установлен — ошибка «движок llama.cpp (llama-tts) не
   установлен — Настройки → Пути → Озвучка (TTS)». Папка движка = `dirname(status.path)`.
2. Папка моделей: `ctx.description?.folderPath?.tts?.[0]`, иначе `ctx.machine.invoke('deps_tts_models_dir')`.
   `ctx.machine.invoke('deps_tts_installed_models', { dir: modelsDir })` — поиск выбранного `model` среди
   реальных основных моделей папки и подбор mmproj; нет модели — ошибка с именем, папкой и списком установленных;
   есть без mmproj — ошибка «установлена неполностью»; дополнительно проверяется существование файлов (как
   раньше).
3. Сценарий: `ctx.files.readText(inputs.script[0])`, `JSON.parse`; ожидается объект с массивом `scenes[]`,
   у сцен — строки `vo_clean`; пустые пропускаются. Не JSON/не формат/нет ни одной реплики — ошибка текстом на ноде.
4. Для каждой сцены (`ctx.signal.throwIfAborted()` между сценами):
   - `ctx.progress(\`сцена ${i}/${n}\`)`;
   - `llama-tts` через `ctx.machine.exec(bin, args, { cwd: engineDir, env: [[DYLD_LIBRARY_PATH/LD_LIBRARY_PATH, engineDir]] })`:
     `-m <model> -mm <mmproj> --tts-lang <язык> --tts-speaker-file <speaker> [-tts-speaker-text <текст>] -p <vo_clean> -o <tmp.wav>`
     (временный файл — в `ctx.tmp.file(...)`, ASCII-имя);
   - результат копируется в путь `ctx.output({ ext: '.wav', from: scriptPath, suffix: \`scene-${NN}\`, fromList: [...] })`
     (уникальные имена по сцене; на сайте/в «Плейграунде» хозяин сам нумерует результаты).
5. Возврат `{ audio: [пути WAV] }`. Ошибка `llama-tts` на сцене — понятная ошибка с номером сцены и хвостом stderr.

### Р7. Проверки

- Программа: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check` (в каждой группе
  задач), `cargo test` (юнит-тесты TTS), `npm run plugins:check` (зеркало + сборка + случаи; известное падение
  `chartMarket (j4)` — отдельная не связанная с правками проблема, см. задачи).
- Плагин: `npm run plug:build voiceScenario`, `npm run plugins:check`; случай `voiceScenario` проверяет
  `optionsFrom: 'ttsModels'` и `ddm ['#ttsModels']`, пары Q8_0/Q4_K_M/bf16, произвольное имя пары, fallback
  папки, отмену и ошибки; живой прогон — на этой машине с уже скачанными движком и Q8_0 (`~/bench-tts`), затем
  из программы после загрузки через «Пути».

## Risks / Trade-offs

- [Долгая загрузка моделей (1.5–4 ГБ)] → прогресс по файлу, `.part`, источник HF + зеркало; кнопка удаления
  чистит и `.part`.
- [Сборки llama.cpp под Windows arm64 нет у тега] → если ассет недоступен, команда возвращает «нет сборки под эту
  ОС/арх»; пользователь видит причину в секции движка.
- [`llama-tts` на минусе Intel медленнее реального времени (~1,9×)] → не блокер для локального контент-завода;
  прогресс по сценам, отмена работает между сценами.
- [mmproj без reference encoder: клонирование по embedding] → `--tts-speaker-text` передаётся, если задан;
  предупреждение модели не считаем ошибкой.
- [Плагин не проверен живым синтезом в CI] → ручной прогон на этой машине в задачах; юнит-тесты проверяют
  разбор сценария и выбор файлов пары.
- [Произвольные файлы в папке и неоднозначный mmproj] → при нескольких mmproj без совпадения имени/варианта
  модель считается неполной и в словарь не попадает; пользователь видит «неполная пара» в настройках и может
  переименовать пару как `mmproj-<имя>.gguf` или оставить один mmproj.
- [Удаление общего mmproj] → mmproj удаляется только когда его не использует оставшаяся полная пара.

## Migration / Rollout

- БД и миграций нет. Договор меток — обновить копию на сайте вместе с программой; старый сайт неизвестную метку
  отбрасывает (схема паспорта), новая программа работает без ошибок.
- Новая сборка `voiceScenario@0.1` кладётся в `distr-plugins/` и уходит в каталог сайта; порядок — после
  `add-tts-nodes`, чтобы сайт знал метку `tts`.
- Пользователь: открыть «Пути» → «Озвучка (TTS)» → скачать движок и модель Q8_0 (или «Скачать всё») → метка `tts`
  появится в «Эта машина» и в админке сайта. Уже лежащие в папке TTS пары с любыми именами подхватываются без
  переименования (нужен только подходящий mmproj).
