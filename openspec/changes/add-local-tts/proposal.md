# Proposal: локальная озвучка (llama.cpp + Qwen3-TTS)

## Why

Первый шаг контент-завода (`innovation-hub/openspec/changes/add-content-factory`, `TECH_PIPELINE.md` §2.2)
на локальной машине: озвучка сценария без внешних сервисов. Решения владельца:

- Движок `llama.cpp` (`llama-tts`) и модели Qwen3-TTS программа скачивает и ставит сама — пользователь руками
  ничего не устанавливает. На Windows тоже (`.exe`, zip).
- Модели — отдельная папка на вид, как у whisper: поле в «Путях», список и загрузка в аккордеоне под полем.
  Папка — источник правды: имена моделей могут быть любыми, установленная модель — полная пара «основная модель +
  mmproj». В настройках всегда виден каталог из трёх известных для скачивания моделей (у скачанных — зелёный
  значок), плюс найденные в папке произвольные модели; неполные пары помечены. Список моделей в ноде плагина
  строится из реальных полных пар папки (машинный словарь `ttsModels`, как `whisperModels`).
- Озвучка проверена шагом 0 (`~/bench-tts/RESULTS.md`): Qwen3-TTS Base Q8_0 + mmproj Q8_0 через `llama-tts`,
  офлайн, разборчиво, ~1,9× медленнее реального времени на Intel iMac.
- Метка паспорта `tts` — движок рабочий и в папке есть хотя бы одна полная пара. Ноды озвучки доступны только там,
  где модель установлена; на сайте — если модель есть хотя бы на одной машине команды (даже выключенной),
  сохранённая нода без модели остаётся с пометкой «модель не установлена».
- Плагин v2 «Озвучка сценария» — один для программы и сайта, `needs: ["tts"]`.

Сторона сайта — `innovation-hub/openspec/changes/add-tts-nodes` (приём метки `tts`, доступность машинных нод по
модели, пометка «модель не установлена»). Паспорт и метки — из `add-machine-passport`.

## Что уже есть

- **Паспорт машины и метки** (`add-machine-passport`): поиск программ, `LABELS` в `src-tauri/src/passport/mod.rs`,
  отправка на сайт действием `passport`. Договор меток — `kit/plugin/contract.ts` (`MACHINE_LABELS`), копия на сайте
  `innovation-hub/lib/plugins/contract.ts`.
- **Загрузка зависимостей программой** (`src-tauri/src/commands/deps_commands.rs`, вкладка «Пути» →
  `DepsDownloadPanel.tsx`): ffmpeg и модели whisper — скачивание с прогрессом (`download_to`, событие
  `deps-progress`), подключённая папка вида `whisper` (`folderPath_store`, `pathPattern_store.ts`), авто-подключение
  скачанных моделей при запуске (`machinePassport.ts` → `connectDownloadedWhisperModels`), отметка в паспорте
  (`apps.whisper.models`).
- **Плагины v2**: `defineNode`, `defineRun`, `MachineContext` (`kit/plugin/define.ts`, `src/PluginAPI/machineContext.ts`),
  образец машинного плагина — `plugins-dev/transcribeVA/` (`hosts: ['machine']`, `needs: ['whisper']`), сборка
  `npm run plug:build <id>`, проверка `npm run plugins:check`. В машинном контексте есть `ctx.description.folderPath`
  (папки проекта, включая `tts`), `ctx.machine.exec` (с `cwd` и `env`), `ctx.machine.invoke`, `ctx.output`, `ctx.tmp`,
  `ctx.ffmpeg`.
- **Уже реализовано по этому изменению (2026-12-23, до оформления OpenSpec)** — задачи 1–3 в `tasks.md`:
  Rust-команды движка и моделей Qwen3-TTS, метка `tts` в паспорте и договоре, вкладка «Пути» (папка, загрузка
  движка и моделей, аккордеон), строка паспорта «Озвучка (TTS)». Сборка и проверки Rust/TS проходили; `bindings.ts`
  перегенерирован.
- Не сделано: плагин «Озвучка сценария» (задачи 4–5) и переход на вариант 1 «папка — источник правды» (задачи 6):
  сканирование папки с произвольными именами, словарь `ttsModels` в договоре, список из папки в плагине.

## What Changes (минимальная версия)

1. **Движок `llama.cpp`** — фиксированный релиз `b13171`: выбор ассета по ОС/арх (macOS x64/arm64, Linux
   ubuntu x64/arm64 — `.tar.gz`; Windows x64/arm64 CPU — `.zip`), распаковка в `app_data/bin/llama-b13171`,
   исполняемые биты, снятие карантина macOS. Команды `deps_tts_engine_status`, `deps_download_tts_engine`.
2. **Модели Qwen3-TTS** — каталог из трёх известных для скачивания пар: Q8_0 (рекомендуемая), Q4_K_M, bf16;
   основная модель и подходящий `mmproj` качаются парой в папку вида `tts` (по умолчанию `app_data/tts-models`, в
   «Путях» можно подключить свою, как у whisper). Источник правды — файлы папки: любые непустые `.gguf` (кроме
   `mmproj*`) считаются основными моделями, `mmproj` подбирается по каталогу/имени/варианту или единственный в
   папке; `.part` не считается. Команды `deps_tts_models_dir`, `deps_list_tts_models` (каталог + найденное в
   папке, флаги `known`/`partial`), `deps_tts_installed_models` (пары для словаря и плагина),
   `deps_download_tts_model` (только известные пары), `deps_delete_tts_model` (любое имя; общий mmproj не уносится,
   пока им пользуется другая модель); прогресс — по имени файла; источник HF и зеркало `hf-mirror.com`.
3. **Метка `tts` в паспорте** — движок отвечает на `--version` и в папке моделей есть хотя бы одна полная пара
   «основная + mmproj» (с любыми именами); иначе `reason` объясняет, чего нет, `models` — число полных пар.
   `MACHINE_LABELS` в договоре дополнен `tts` (6 меток), в `OptionsSource` добавлен машинный словарь `ttsModels`;
   зеркало `v2-format.js` и копия договора на сайте — синхронно.
4. **Вкладка «Пути» (`TabPaths.tsx`, `DepsDownloadPanel.tsx`)** — секция «Озвучка (TTS)» после whisper: поле папки
   моделей (`tts`), аккордеон под ним: движок (статус, «Скачать»), модели (три известные всегда с зелёным значком
   у полных пар и пометкой «неполная пара» с «Скачать»/«Удалить», плюс найденные в папке произвольные с пометкой
   «в папке»; «Скачать всё» только по известным), авто-подключение папки моделей после первой скачанной модели.
   В блоке «Эта машина» — строка «Озвучка (TTS): моделей N».
5. **Плагин v2 «Озвучка сценария»** — `plugins-dev/voiceScenario/`:
   - `hosts: ['machine']`, `needs: ['tts']`, поля: модель (`select` с `optionsFrom: 'ttsModels'` — полные пары из
     папки, по умолчанию имя рекомендуемой Q8_0), язык (`ru`/`en`), текст речевого образца (необязательно),
     «Куда сохранить»; в программе поле — `ddm` с `#ttsModels`, проверка флоу предупреждает, если модели нет;
   - входы: файл сценария JSON (`scripts/NN.json` как есть: `scenes[]`, реплика `vo_clean`) и аудиофайл речевого
     образца; выход — список WAV-файлов по сценам (24 кГц, по файлу на непустую реплику `vo_clean`);
   - запуск `llama-tts` из папки движка (`cwd` + `DYLD_LIBRARY_PATH`/`LD_LIBRARY_PATH` на macOS/Linux):
     `-m <модель> -mm <mmproj> --tts-lang <язык> --tts-speaker-file <образец> [-pSpeak text] -p <текст> -o <wav>`;
   - понятные ошибки, если движок или выбранная пара моделей не установлены / папка `tts` не подключена / файл
     сценария не по формату.
6. **Сборка и проверки** — `npm run plug:build voiceScenario` собирает `distr-plugins/voiceScenario@<линия>/`;
   `npm run plugins:check` проверяет зеркало договора, схему `plugin.json`/`node.json`, случаи плагина. Новая
   сборка уходит в каталог сайта.

## Что уже реализовано (2026-12-23 и 2026-12-24)

Rust и интерфейс программы (движок, модели, метка `tts`, вкладка «Пути», договор) — до оформления OpenSpec;
отмечено выполненными задачами 1–3. Плагин и сборка — по этому изменению; 2026-12-24 выполнен переход на вариант 1
«папка — источник правды» и словарь `ttsModels` (задача 6).

## Что НЕ входит

- Сайт: приём метки `tts`, доступность машинных нод по установленной модели, пометка «модель не установлена» —
  `innovation-hub/openspec/changes/add-tts-nodes`.
- Рендер видео HyperFrames и облако/Chromium, обложки 3:4, контроль речи через Whisper, `loudnorm`, пословные
  тайминги и сборка `voice/NN.wav` из частей — отдельные изменения контент-завода.
- Метка `render` и установка HyperFrames программой — пока нет надёжной проверки.
- Автоматический выбор и переключение модели внутри одной ноды, смешивание голосов, `--tts-voice` пресеты.
- Ручная установка движка/моделей мимо программы, другие движки (Ollama, mlx, облачный TTS).
- Автозагрузка всех моделей сразу по «Скачать всё» в фоне после закрытия вкладки — кнопка только запускает очередь
  загрузок открытого аккордеона.

## Потом

- Контроль качества озвучки (Whisper + сравнение текста, автопереозвучка) и сборка `voice/NN.wav` с `loudnorm`
  и таймингами — следующим изменением контент-завода (сайт + программа).
- Установка HyperFrames/Chromium программой и метка `render`.
- Потоковый прогресс синтеза и отмена посреди длинной сцены (сейчас — отмена между сценами: `ctx.signal`).

## Варианты, которые рассматривали

1. **`llama.cpp` + GGUF Qwen3-TTS, скачивает программа (выбран, шаг 0).** Плюсы: один бинарник без Python, работает
   офлайн на Intel и Apple Silicon, Windows x64/arm64. Минусы: медленнее реального времени на слабых машинах,
   mmproj без reference encoder (клонирование по embedding).
2. **`mlx_audio` Qwen3-TTS на Python (как в `TECH_PIPELINE.md`).** Плюсы: родной для Apple Silicon, быстрее.
   Минусы: только macOS/Apple Silicon, Python-окружение и зависимости, Windows не поддерживается.
3. **Облачный TTS.** Плюсы: качество и скорость, не грузит машину. Минусы: противоречит «локально всё возможное»,
   нужны ключи и оплата за символы.

## Затронутые окна и пласты

- **Окна:** MAIN_WIN — вкладка «Пути» (`TabPaths.tsx`, `DepsDownloadPanel.tsx`) и блок «Эта машина» в
  `MachinePassportSection.tsx`; NODE_WIN — нода плагина через переходник `pluginNodeV2.ts` (без правок под
  конкретный плагин); LOG_WIN и PREVIEW_WIN не меняются.
- **Rust:** `src-tauri/src/commands/deps_commands.rs` (движок и модели, команды), `src-tauri/src/passport/{mod.rs,
  apps.rs}` (метка `tts`, `detect_tts`), `src-tauri/src/lib.rs` (регистрация команд), `src-tauri/Cargo.toml` +
  `Cargo.lock` (`flate2`, `tar`), регенерация `src/bindings.ts`.
- **Договор и плагины:** `kit/plugin/contract.ts` (`MACHINE_LABELS` + `tts`, `OptionsSource` + `ttsModels`),
  `plugins-dev/_packScripts/v2-format.js` (зеркало), `src/Utils/pluginNodeV2.ts`,
  `src/NODE_WIN/hooks/useResolveOptions.ts`, `src/NODE_WIN/utils/flowServiceCheck.ts`,
  `src/MAIN_WIN/options/PluginBuilderWin/types.ts`, новый плагин `plugins-dev/voiceScenario/`, сборка
  `distr-plugins/voiceScenario@0.1/`.
- **Сайт:** копия договора `innovation-hub/lib/plugins/contract.ts` обновлена синхронно (`ttsModels`),
  `innovation-hub/lib/plugins/node-manifest.ts` (`MACHINE_OPTIONS_FROM` + `ttsModels`); остальное — в
  `add-tts-nodes`, включая новую сборку плагина в каталоге.

## Capabilities

### New Capabilities

- `local-tts`: движок `llama.cpp` и модели Qwen3-TTS, метка `tts` в паспорте, вкладка «Пути» и плагин
  «Озвучка сценария».

### Modified Capabilities

Нет (паспорт и метки в `add-machine-passport` ещё не архивированы; после архивации метка `tts` добавляется в его
спеку `machine-passport`).

## Impact

- Программа: `deps_commands.rs`, `passport/`, `lib.rs`, `bindings.ts`, `pathPattern_store.ts`, `machinePassport.ts`,
  `MachinePassportSection.tsx`, `DepsDownloadPanel.tsx`, `TabPaths.tsx`, `contract.ts`, `v2-format.js`.
- Плагины: новый `voiceScenario` v2; существующие плагины v1 не меняются.
- Договор с сайтом: `MACHINE_LABELS` + `tts`; копия на сайте обновлена. Парное изменение сайта —
  `innovation-hub/openspec/changes/add-tts-nodes`.
- Чужой код и БД программа не затрагивает; миграций нет.
