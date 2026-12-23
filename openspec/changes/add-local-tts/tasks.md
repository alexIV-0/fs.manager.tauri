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
- [x] 1.2 `TTS_MODEL_SPECS` (3 пары: Q8_0 recommended, Q4_K_M, bf16), `target_tts_models_dir`, `count_tts_pairs`,
  команды `deps_tts_models_dir`, `deps_list_tts_models`, `deps_download_tts_model` (пара, `.part`, HF + `hf-mirror.com`,
  пропуск готовых, прогресс по `filename`), `deps_delete_tts_model` (пара и `.part`).
  Проверка: `cargo check`; юнит-тест `пара_tts_считается_по_двум_непустым_файлам` проходит.
- [x] 1.3 Все 6 TTS-команд зарегистрированы в `src-tauri/src/lib.rs`; `src/bindings.ts` перегенерирован
  (`cargo test --manifest-path src-tauri/Cargo.toml export_bindings`). Проверка: `npx tsc --noEmit`.

## 2. Паспорт и договор

- [x] 2.1 `src-tauri/src/passport/apps.rs::detect_tts(app, dir)`: движок отвечает на `--version` и в папке есть
  хотя бы одна полная пара; `ok`/`reason`/`version`/`path`/`models`. `passport/mod.rs`: `Apps.tts`,
  `RefreshInput.ttsDir`, `LABELS` с `tts`, `site_payload`; юнит-тесты меток и пары.
  Проверка: `cargo check`, `cargo test`.
- [x] 2.2 `kit/plugin/contract.ts`: `MACHINE_LABELS` + `tts`; `plugins-dev/_packScripts/v2-format.js` (зеркало);
  копия `innovation-hub/lib/plugins/contract.ts` (без правок). Проверка: `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `npm run plugins:check` (расхождение зеркала — 0; известное
  падение `chartMarket (j4)` не связано с правками).

## 3. Окно настроек и блок паспорта (MAIN_WIN)

- [x] 3.1 `pathPattern_store.ts`: `folderPathDefault` включает `tts`; `ensureTtsFolder` удалён.
  `machinePassport.ts`: `ttsDir` в `refreshInput`, отслеживание смены `whisperDir`/`ttsDir`, `connectDownloadedTtsModels`
  (пустую настройку заполняет папкой скачанных моделей, заданную не трогает). `MachinePassportSection.tsx`: строка
  «Озвучка (TTS): моделей N». Проверка: `npx tsc --noEmit`.
- [x] 3.2 `DepsDownloadPanel.tsx` + `TabPaths.tsx`: секции «Озвучка (TTS)» после whisper — поле папки `tts`,
  аккордеон под полем: движок (`TtsEngineSection`), модели (`TtsModelsSection`: список, «Скачать», «Удалить» с
  подтверждением, «Скачать всё»), прогресс по `filename`, авто-подключение папки после первой модели. Новых
  компонентов интерфейса нет (design Р4). Проверка: `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 4. Плагин v2 «Озвучка сценария» (осталось)

- [ ] 4.1 `plugins-dev/voiceScenario/plugin.json`: `apiVersion: 2`, `id: "voiceScenario"`, `version: "0.1"`,
  `needs: ["tts"]`, `colorType: "ai"`, описание ru/en.
  Проверка: `npm run plugins:check` (схема `plugin.json` и метка `needs`).
- [ ] 4.2 `plugins-dev/voiceScenario/node.ts` (design Р6): `hosts: ['machine']`, входы `script` (`json`, required) и
  `speaker` (`audio`, required), выход `audio` (`audio`, `list`), поля `model` (фиксированные имена пар, по
  умолчанию Q8_0), `language` (`ru`/`en`, по умолчанию `ru`), `speakerText` (`textarea`), `targetPath` (`saveTo`,
  `input: true`). Проверка: `npx tsc --noEmit -p plugins-dev/tsconfig.json`.
- [ ] 4.3 `plugins-dev/voiceScenario/run.ts`: разрешение движка (`deps_tts_engine_status`) и пары моделей в
  `ctx.description.folderPath.tts[0]` (иначе `deps_tts_models_dir`); разбор сценария (`scenes[].vo_clean`, пустые
  пропускаются, ошибки текстом); запуск `llama-tts` через `ctx.machine.exec` (`cwd` = папка движка,
  `DYLD_LIBRARY_PATH`/`LD_LIBRARY_PATH`, `-m/-mm/--tts-lang/--tts-speaker-file/[-tts-speaker-text]/-p/-o`), временный
  WAV в `ctx.tmp`, результат — через `ctx.output`; `ctx.signal.throwIfAborted()` между сценами.
  Проверка: `npx tsc --noEmit -p plugins-dev/tsconfig.json`; `npm run plug:build voiceScenario` собирает
  `distr-plugins/voiceScenario@0.1/`; `npm run plugins:check` — случай `voiceScenario` проходит.
- [ ] 4.4 Случай проверки `scripts/plugin-cases/voiceScenario.mjs`: сборка/схема, разбор сценария, ошибка при
  отсутствии пары/движка, выбор файлов пары по имени модели. Проверка: `npm run plugins:check`.

## 5. Сборка, живая проверка и итог

- [ ] 5.1 `npm run plug:build voiceScenario`; сборка `distr-plugins/voiceScenario@0.1/` содержит `plugin.json`
  (`needs: ["tts"]`), `node.json`, `run.js` без импортов. Проверка: `npm run plugins:check`; обе `tsc`.
- [ ] 5.2 Живой прогон плагина на этой машине: скопировать `~/bench-tts/llama/llama-b13171` в `app_data/bin`
  (или скачать движок через вкладку) и Q8_0-пару в папку `tts`, запустить на тестовом `NN.json` с речевым
  образцом — получить WAV по сценам, распознать Whisper'ом хотя бы первую. Проверка: результат описан в задаче.
- [ ] 5.3 Итоговые проверки: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`,
  `cargo test`, `npm run plugins:check` (озирая известное падение `chartMarket (j4)` — не трогать без отдельного
  разбирательства). В `design.md` добавить замер/расхождение, если найдутся.

## Workflow follow-up

- Архивация (`/opsx:archive`) — после выката обоих изменений; дельту `local-tts` перенести в `openspec/specs/`.
- Новую сборку `voiceScenario@0.1` добавить в каталог сайта (CI плагинов / `plugins.yml`).
- Сайт: `add-tts-nodes` — приём `tts` и доступность ноды по модели; после выката проверить, что нода
  «Озвучка сценария» видна при установленной модели и помечена «модель не установлена» без неё.
