# Задачи: многоголосая «Озвучка сценария»

Парное изменение сайта — `innovation-hub/openspec/changes/add-content-factory` (формат сценария
v2, `speakers[]`, `scene.speaker`). Договор с сайтом не меняется.

## 1. Схема ноды и манифест

- [ ] 1.1 `plugins-dev/voiceScenario/plugin.json`: `version: "0.2"`, описание ru/en дополнить
  диалогом/образцами; `needs: ["tts"]`, `apiVersion: 2` без изменений. Проверка:
  `npm run plugins:check` (схема `plugin.json`).
- [ ] 1.2 `plugins-dev/voiceScenario/node.ts`: вход `speaker` → `required: false` (запасной образец,
  подсказка); новый вход `speakers` (`type: 'audio'`, `list: true`, `required: false`, подсказка
  «имя файла = id говорящего»); выходы и поля (`model`, `language`, `speakerText`, `targetPath`)
  без изменений; подсказка `speakerText` — запасной для говорящего без `sampleText`/одного
  `speaker`. Проверка: `npx tsc --noEmit -p plugins-dev/tsconfig.json`.

## 2. Исполнение

- [ ] 2.1 `plugins-dev/voiceScenario/run.ts`: разбор сценария v1/v2 — `speakers[]` (`id`, `name`,
  `voice.sample`, `voice.sampleText`), `scenes[].speaker`, `scenes[].id`; выбор говорящего сцены
  (единственный/обязательный при нескольких, ошибка на неизвестного/отсутствующего `speaker`);
  сопоставление образцов из входа `speakers` по имени файла/id/`voice.sample`, запасной `speaker`
  для v1 и одного говорящего; ошибки «нет образца для говорящего …», «подходят несколько файлов».
  Проверка: `npx tsc --noEmit -p plugins-dev/tsconfig.json`.
- [ ] 2.2 Запуск `llama-tts`: на каждую непустую реплику — образец и `sampleText` её говорящего
  (`--tts-speaker-file`, `--tts-speaker-text`), язык/модель/пара как раньше; суффикс имени для v2
  `scene-<NN>-<speakerId>`, для v1 — прежний `scene-<NN>`; пустые `vo_clean` пропускаются,
  отмена `ctx.signal` между сценами сохраняется. Проверка:
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`.

## 3. Случай проверки и сборка

- [ ] 3.1 `scripts/plugin-cases/voiceScenario.mjs`: перевести на линию `0.2` (манифест, входы:
  `script`, `speaker` необязательный, `speakers` список); сохранить старые проверки v1; добавить
  диалог двух говорящих (аргументы и имена файлов), `sampleText` говорящего против поля
  `speakerText`, ошибки «неизвестный говорящий», «нет образца», «несколько говорящих без
  `speaker`», «нет ни одного голосового входа», произвольную модель и fallback папки. Проверка:
  `npm run plugins:check` (случай `voiceScenario`; известное `chartMarket (j4)` не связано).
- [ ] 3.2 Сборка: `npm run plug:build voiceScenario` → `distr-plugins/voiceScenario@0.2/`
  (`plugin.json`, `node.json`, `run.js` без импортов). Проверка: `npm run plugins:check`.

## 4. Итоговые проверки

- [ ] 4.1 `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`,
  `npm run plugins:check`; если понадобились правки Rust — `cargo test` и перегенерация
  `bindings.ts` (по плану Rust не меняется).
- [ ] 4.2 Записать результат в `tasks.md`; после выката `add-local-tts` и этого изменения
  архивировать оба, дельту `voice-scenario-speakers` перенести в `openspec/specs/`.

## Потом (не входит)

- Пресеты голосов (`--tts-voice`) и `voice.kind: "preset"`.
- Пакетный выбор образцов из папки `voices/` рядом со сценарием.
- Машинный TTS-обработчик для сайтовой «Озвучки»/этапа материалов.
- Прогресс/отмена внутри длинной сцены, сборка `voice/NN.wav`, `loudnorm`, Whisper-контроль.
