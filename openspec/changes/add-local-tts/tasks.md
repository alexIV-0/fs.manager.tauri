# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-tts-nodes`. Порядок выката — design, Migration /
Rollout. Решения владельца — proposal, «Why».

## 1. Rust: движок llama.cpp и модели Qwen3-TTS

- [x] 1.1 `src-tauri/src/commands/deps_commands.rs`: `LLAMA_TAG = "b13171"`, выбор ассета по ОС/арх (macOS/Linux —
  `.tar.gz`, Windows — `-win-cpu-x64/arm64.zip`), распаковка tar.gz (`flate2` + `tar`) и zip с проверкой размера,
  symlink'ами и подъёмом корневой папки, исполняемые биты, снятие карантина; `llama_tts_dir`/`llama_tts_bin`/
  `llama_tts_version` (cwd + `DYLD_LIBRARY_PATH`/`LD_LIBRARY_PATH`); команды `deps_tts_engine_status`,
  `deps_download_tts_engine` (прогресс `"tts-engine"`).
  Проверка: `cargo check`, `cargo test` (юнит-тесты распаковки/версии не падают).
- [x] 1.2 `TTS_MODEL_SPECS` (3 пары: Q8_0 recommended, Q4_K_M, bf16), `target_tts_models_dir`, `count_tts_pairs`
  (любые полные пары папки), команды `deps_tts_models_dir`, `deps_list_tts_models` (каталог + найденное в папке,
  `known`/`partial`), `deps_tts_installed_models`, `deps_download_tts_model` (только известные пары, `.part`,
  HF + `hf-mirror.com`, пропуск готовых, прогресс по `filename`), `deps_delete_tts_model` (любое имя, общий mmproj
  сохраняется, пока им пользуется другая модель). Проверка: `cargo check`; юнит-тесты `пара_tts_считается_по_двум_непустым_файлам`,
  `произвольные_имена_tts_считаются_парами`, `имя_модели_tts_не_пускает_traversal` проходят.
- [x] 1.3 Все TTS-команды (включая `deps_tts_installed_models`) зарегистрированы в `src-tauri/src/lib.rs`;
  `src/bindings.ts` перегенерирован (`cargo test --manifest-path src-tauri/Cargo.toml export_bindings`).
  Проверка: `npx tsc --noEmit`.

## 2. Паспорт и договор

- [x] 2.1 `src-tauri/src/passport/apps.rs::detect_tts(app, dir)`: движок отвечает на `--version` и в папке есть
  хотя бы одна полная пара; `ok`/`reason`/`version`/`path`/`models`. `passport/mod.rs`: `Apps.tts`,
  `RefreshInput.ttsDir`, `LABELS` с `tts`, `site_payload`; юнит-тесты меток и пары.
  Проверка: `cargo check`, `cargo test`.
- [x] 2.2 `kit/plugin/contract.ts`: `MACHINE_LABELS` + `tts`, `OptionsSource` + `ttsModels`; зеркало
  `plugins-dev/_packScripts/v2-format.js` (`OPTIONS_FROM`); копия `innovation-hub/lib/plugins/contract.ts` —
  синхронно; на сайте `MACHINE_OPTIONS_FROM` принимает `ttsModels`. Проверка: `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `npm run plugins:check` (расхождение зеркала — 0; известное
  падение `chartMarket (j4)` не связано с правками), `npm run plugins:check` на сайте.

## 3. Окно настроек и блок паспорта (MAIN_WIN)

- [x] 3.1 `pathPattern_store.ts`: `folderPathDefault` включает `tts`; `ensureTtsFolder` удалён.
  `machinePassport.ts`: `ttsDir` в `refreshInput`, отслеживание смены `whisperDir`/`ttsDir`, `connectDownloadedTtsModels`
  (пустую настройку заполняет папкой скачанных моделей, заданную не трогает). `MachinePassportSection.tsx`: строка
  «Озвучка (TTS): моделей N». Проверка: `npx tsc --noEmit`.
- [x] 3.2 `DepsDownloadPanel.tsx` + `TabPaths.tsx`: секции «Озвучка (TTS)» после whisper — поле папки `tts`,
  аккордеон под полем: движок (`TtsEngineSection`), модели (`TtsModelsSection`: три известные всегда с зелёным
  значком у полных пар и «неполная пара», произвольные из папки с «в папке», «Скачать»/«Удалить» с подтверждением,
  «Скачать всё» только по известным), прогресс/остановка/восстановление по `filename`, авто-подключение папки
  после первой модели. Новых компонентов интерфейса нет (design Р4). Проверка: `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 4. Плагин v2 «Озвучка сценария» (осталось)

- [x] 4.1 `plugins-dev/voiceScenario/plugin.json`: `apiVersion: 2`, `id: "voiceScenario"`, `version: "0.1"`,
  `needs: ["tts"]`, `colorType: "ai"`, описание ru/en.
  Проверка: `npm run plugins:check` (схема `plugin.json` и метка `needs`).
- [x] 4.2 `plugins-dev/voiceScenario/node.ts` (design Р6): `hosts: ['machine']`, входы `script` (`json`, required) и
  `speaker` (`audio`, required), выход `audio` (`audio`, `list`), поля `model` (`select`, `optionsFrom: 'ttsModels'`,
  по умолчанию имя рекомендуемой Q8_0), `language` (`ru`/`en`, по умолчанию `ru`), `speakerText` (`textarea`),
  `targetPath` (`saveTo`, `input: true`). Проверка: `npx tsc --noEmit -p plugins-dev/tsconfig.json`.
- [x] 4.3 `plugins-dev/voiceScenario/run.ts`: разрешение движка (`deps_tts_engine_status`), папки моделей
  (`ctx.description.folderPath.tts[0]`, иначе `deps_tts_models_dir`) и выбранной пары через
  `deps_tts_installed_models` (любое имя файла, mmproj подбирает Rust); разбор сценария (`scenes[].vo_clean`,
  пустые пропускаются, ошибки текстом); запуск `llama-tts` через `ctx.machine.exec` (`cwd` = папка движка,
  `DYLD_LIBRARY_PATH`/`LD_LIBRARY_PATH`, `-m/-mm/--tts-lang/--tts-speaker-file/[-tts-speaker-text]/-p/-o`), временный
  WAV в `ctx.tmp`, результат — через `ctx.output`; `ctx.signal.throwIfAborted()` между сценами.
  Проверка: `npx tsc --noEmit -p plugins-dev/tsconfig.json`; `npm run plug:build voiceScenario` собирает
  `distr-plugins/voiceScenario@0.1/`; `npm run plugins:check` — случай `voiceScenario` проходит.
- [x] 4.4 Случай проверки `scripts/plugin-cases/voiceScenario.mjs`: сборка/схема, `optionsFrom: 'ttsModels'` →
  `ddm ['#ttsModels']`, разбор сценария, ошибка при отсутствии пары/движка, выбор файлов пары по имени модели
  (включая произвольное имя), fallback папки. Проверка: `npm run plugins:check`.

## 5. Сборка, живая проверка и итог

- [x] 5.1 `npm run plug:build voiceScenario`; сборка `distr-plugins/voiceScenario@0.1/` содержит `plugin.json`
  (`needs: ["tts"]`), `node.json`, `run.js` без импортов. Проверка: `npm run plugins:check`; обе `tsc`.
- [x] 5.2 Живой прогон плагина на этой машине: скопировать `~/bench-tts/llama/llama-b13171` в `app_data/bin`
  (или скачать движок через вкладку) и Q8_0-пару в папку `tts`, запустить на тестовом `NN.json` с речевым
  образцом — получить WAV по сценам, распознать Whisper'ом хотя бы первую. Проверка: результат описан в задаче.
  Результат (2026-12-24): движок `llama-b13171` и пара Q8_0 — в `app_data/bin` и `app_data/tts-models`, сценарий из
  4 сцен (1 пустая `vo_clean`, 1 без `vo_clean`) → 2 WAV (`scene-01`, `scene-03`), 2 запуска `llama-tts` ~7 с на
  реплику 3,2 с, «Озвучено сцен: 2»; `whisper-cli` (`large-v3-turbo`, ru) распознал обе реплики слово в слово.
- [x] 5.3 Итоговые проверки: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`,
  `cargo test`, `npm run plugins:check` (озирая известное падение `chartMarket (j4)` — не трогать без отдельного
  разбирательства). В `design.md` добавить замер/расхождение, если найдутся.

## 6. Вариант 1: папка — источник правды, словарь `ttsModels` (2026-12-24)

- [x] 6.1 Rust `deps_commands.rs`: `scan_tts_pairs`/`match_mmproj` (произвольные имена, `mmproj-<имя>`, единственный
  mmproj, совпадение варианта; `.part` и пустые не считаются), `count_tts_pairs` по любым полным парам,
  `deps_list_tts_models` (каталог всегда + произвольные из папки, `known`/`partial`), `deps_tts_installed_models`,
  `deps_delete_tts_model` (любое имя, общий mmproj сохраняется, пока нужен другой модели), юнит-тесты. Проверка:
  `cargo check`, `cargo test`, `cargo test export_bindings`, `npx tsc --noEmit`.
- [x] 6.2 Договор: `ttsModels` в `kit/plugin/contract.ts` ↔ `innovation-hub/lib/plugins/contract.ts` (синхронно),
  `OPTIONS_FROM` в `v2-format.js`, `MACHINE_OPTIONS_FROM` на сайте; программа: `isDdmSource` → `#ttsModels`,
  `useResolveOptions` (`ttsModels` по папке `tts` через `deps_tts_installed_models`, только полные пары),
  `PluginBuilderWin/types.ts`, `flowServiceCheck.ts` (`ttsIssues`, `tts-missing`); `plugins-check.mjs` DDM-случай
  дополнен `ttsModels`. Проверка: обе `tsc`, `npm run plugins:check` (программа и сайт).
- [x] 6.3 `TtsModelsSection`: зелёный значок у полных пар, «неполная пара» / «в папке», «Скачать»/«Удалить»,
  «Скачать всё» и счётчик только по известным, отмена/восстановление сохранены. Проверка: `npx tsc --noEmit`.
- [x] 6.4 `voiceScenario`: `models.ts` без фиксированного списка пар, `node.ts` — `optionsFrom: 'ttsModels'`,
  `run.ts` — выбор пары через `deps_tts_installed_models`; случай `voiceScenario.mjs` обновлён (произвольное имя,
  ошибки «не установлена»/«неполностью»); пересборка `npm run plug:build voiceScenario`. Проверка:
  `npm run plugins:check` — случай `voiceScenario` проходит (кроме известного `chartMarket (j4)`).
- [x] 6.5 Спеки и планы (`specs/local-tts/spec.md`, `design.md`, `proposal.md`, `tasks.md`; на сайте
  `add-tts-nodes`) приведены к варианту 1; `openspec validate add-local-tts` (и `add-tts-nodes`).

## Workflow follow-up

- Архивация (`/opsx:archive`) — после выката обоих изменений; дельту `local-tts` перенести в `openspec/specs/`.
- Новую сборку `voiceScenario@0.1` добавить в каталог сайта (CI плагинов / `plugins.yml`).
- Сайт: `add-tts-nodes` — приём `tts` и доступность ноды по модели; после выката проверить, что нода
  «Озвучка сценария» видна при установленной модели и помечена «модель не установлена» без неё.
- Живая проверка новой сборки программы: `fix-deps-downloads` 2.3 (остановка/восстановление загрузок, монотонный
  прогресс пары TTS) и `add-tts-nodes` 3.2 (метка `tts` на сайте).
