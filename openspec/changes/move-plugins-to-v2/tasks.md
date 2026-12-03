# Tasks

Проверка во всех группах:
- `npx tsc --noEmit` и `npx tsc --noEmit -p plugins-dev/tsconfig.json` без ошибок;
- `npm run plugins:check` после `npm run plug:build <id>`;
- `cargo check --manifest-path src-tauri/Cargo.toml` — только если трогали Rust.

## 1. Договор и основа

- [x] 1.1 `kit/plugin/contract.ts`:
  - виды `tags`, `timecode`, `range`, `saveTo`, `path`;
  - свойства `optionsFrom`, `free`, `format`, `pick`;
  - вход `repeat`;
  - значения-списки;
  - в `SiteContext` — `progress`, `fileKinds`, `files`, `output`.

  Копия — в `innovation-hub/lib/plugins/contract.ts`. Проверка: `cmp` двух копий.
- [x] 1.2 Зеркало договора в `_packScripts/v2-format.js`: виды полей и ключи. Проверка: `plugins:check` (раздел 1).
- [x] 1.3 Чистые функции в `kit/`, на старом месте — переэкспорт:
  - `getRandomInt` → `kit/utils/random.ts`;
  - `convertTimecodeToSeconds` → `kit/utils/timecode.ts`;
  - `audioEnvelope` → `kit/media/audioEnvelope.ts`.

  Проверка: `tsc`.
- [x] 1.4 Проверки плагинов — по файлу на плагин: `scripts/plugin-cases/<id>.mjs` и помощники `_harness.mjs`
  (`loadV1`, `loadV2`, `siteCtx`). Случай `fileInfo` перенесён туда. Проверка: `plugins:check` — 151, без ошибок.

## 2. Хозяин в программе

- [x] 2.1 `src/Utils/pluginNodeV2.ts` — новые виды в прежние свойства NODE_WIN, по таблице design, решение 1.
  Вход с `repeat` — вход и «+». Проверка: `tsc`; случаи переходника в `plugins:check`.
- [x] 2.2 `src/PROCESSING/runPluginV2.ts`:
  - значения-списки (`tags`, `saveTo`, `range`) — как есть;
  - `timecode` — числом;
  - повторяемые входы — `inputs[id]` и `inputs['<id>#n']`;
  - `saveTo` со связью — путь со входа уходит в `output`.

  Проверка: случаи в `plugins:check`.
- [x] 2.3 `src/PluginAPI/machineContext.ts`:
  - `output` — через `createPathForFileByPattern`, по design, решение 2;
  - `files` — поверх `fs` программы;
  - `progress` — в строку статуса с `infoText`;
  - `fileKinds` — из `description.typeOfFile`.

  `description` доходит до `runPluginV2` из `processItem`. Проверка: `tsc`; случай `fileInfo` и новые случаи
  `output` в `plugins:check`.
- [x] 2.4 `v2-format.js`, проверка описания:
  - `path` — только у нод без `site`;
  - `range` — значение-пара;
  - `tags` и `saveTo` — список строк;
  - `optionsFrom` — только у `select` и `tags`;
  - `repeat` — не у выхода.

  Проверка: `plugins:check` падает на испорченном описании.

## 3. Перевод нод в графе

- [x] 3.1 Нода старой линии показывает «Устаревшая версия — Обновить». Кнопка:
  - прогоняет `upgrade` новой линии;
  - меняет тип и данные ноды;
  - переносит связи по `id`, а связь без места снимает с сообщением.

  Новые ноды в списке — только последней линии плагина. Это задача 8.2 `add-portable-plugins`, отметить и там.
  Проверка: `tsc`; руками — `fileInfo` 0.1 → 0.2 (группа 8).

## 4. Волна 1 — логика

- [x] 4.1 `timecode`, `timecodeOperation`, `txt2string`, `sortByType`, `elementFromArray`, `mergeToArray`.
  Каждому:
  - новая линия, `node.ts`, `run.ts`, `upgrade`;
  - `hosts` по правилу из proposal;
  - случай в `scripts/plugin-cases/`.

  Проверка: `plug:build`, `plugins:check`, `tsc -p plugins-dev`.

## 5. Волна 2 — ffmpeg без окон

- [x] 5.1 `getPicFromFileByTime`, `music2signal`, `speech2signal`, `merge2files`. Проверка — как 4.1. Аргументы
  ffmpeg v1 и v2 совпадают.
- [x] 5.2 `join`, `retimeVA`, `maskFFmpeg`. Проверка — как 5.1.

## 6. Волна 3 — файлы на машине

- [x] 6.1 `copyFile`, `createPath`, `getFileFromFolder`, `selectFile` (`hosts: ['machine']`). Проверка — как 4.1.

## 7. Инструкция

- [x] 7.1 `plugins-dev/CLAUDE.md`: v2 — основной путь, v1 — раздел «Старый формат».

  Что описать:
  - договор, виды полей, `ctx`;
  - где выполняется плагин;
  - линии и `upgrade`;
  - случай проверки;
  - запреты.

  Проверка: команды из текста выполняются.
- [x] 7.2 `plugins-dev/_template/` — заготовка v2: `plugin.json`, `node.ts`, `run.ts`, случай проверки. Описания v1
  (`plugin.md`, `ui.md`) помечены как старый формат. Проверка: копия заготовки под новым именем собирается и
  проходит `plugins:check`.
- [x] 7.3 Навык `.claude/skills/new-plugin` — на v2: вводные, аналог среди переведённых плагинов, мины, сборка,
  проверка. Проверка: по навыку получается то же, что в 7.2.

## 8. Сверка

- [x] 8.1 Все проверки группы «Проверка» и проверки сайта (`add-site-plugins`). Проверка: всё зелёное.
  Сделано 2026-12-03: `tsc` приложения и плагинов — 0, `ui:check`, `masks:docs`, `plugins:check` — 6597 без
  ошибок; сайт: `tsc`, `plugins:check`, `playground:check`, `i18n:check` — зелёные, `color:check` — прежние 72. Rust
  в этом изменении не трогали — `cargo check` не гоняли.
- [ ] 8.2 Руками в `npm run tauri:dev`:
  - переведённые ноды появляются, свойства на месте;
  - старый граф открывается и исполняется;
  - «Обновить» переводит ноду;
  - запуск даёт то же, что старая линия.

## 9. Волна 5 — договор для машинных плагинов

Владелец 2026-12-03: «давай» — волна 5 (машинные) вместе с окнами (`add-portable-plugins`, этап 2).

- [x] 9.1 Словари программы в `optionsFrom` (`OptionsSource`): `folders`, `whisperModels`, `tgAccounts`, `tgChannels`,
  `vkAccounts`, `vkGroups`, `youtubeAccounts`, `services:<слаг>`; у сайта — только `fileKinds` (`SITE_OPTIONS_SOURCES`).
  Переходник: учётки, сервисы, модели, сообщества VK — `ddm` с токеном (`#tgAccounts`…), их рисуют прежние выпадашки;
  каналы и папки — `autocomplete`. Проверка формата: машинный словарь у ноды с `site` — ошибка. Сайт: машинный словарь у
  машинной ноды — не ошибка. Проверка: `plugins:check` обеих сторон, `tsc`. Сделано 2026-12-03: 6601 проверка без ошибок.
- [x] 9.2 Входы, которые добавляет человек, с его именами (`addLink` с подписями у `AEprocess`, `promptUpdater`,
  `jsCode`; `addPathLink` у `AIcomfyUI*`): договор, переходник, исполнение, сайт — тип и отказ, если не умеет.
  Проверка: `plugins:check` — переходник и раскладка входов по именам. Сделано 2026-12-03: `customInputs` с видами
  link/text/number/range/checkbox/timecode/timeRange/jsonPath; «Обновить» переносит свойства, имена и связи. Связь —
  `inputs[имя]`, литерал — `params[имя]`; сайт принимает машинное описание и отклоняет его у `site`.
- [x] 9.3 Тип выхода из значения поля (`AEprocess`, `jsCode`; заодно `getFileFromFolder`, `selectFile` — «Найдено по
  ходу»). Проверка: `plugins:check` — тип выхода в NODE_WIN меняется со значением поля. Сделано: `typeFrom` — выбор /
  `customInputs`, `{ by: 'extension' }` (в том числе `select` у `convertFile_v1` и `mohoRender`), `{ map }` у галочки.
- [x] 9.4 Машинные данные шага: `ctx.description`, `ctx.isTerminal`; `ctx.output.vars` — локальные маски плагина через
  временные `pathAliases` без ослабления strict; `fromList` для `$index`; `NodeDescription.isFinal` — умолчание только
  для новой ноды (у `saveFileOnGD` true, старый граф не переписывается). Проверка: случаи хозяина и плагинов.

## 10. Волна 5 — машинные плагины (`hosts: ['machine']`)

Как волны 1–3: новая линия, `upgrade` с прошлой, случай `scripts/plugin-cases/<id>.mjs` со сверкой против старой
сборки на подделанных возможностях программы, отличия — в начале `run.ts`. У `AI*` прошлая линия — 0.2, новая — 0.3.

- [x] 10.1 Без новых полей: `mohoProject`, `mohoRender`, `convertFile_v1`, `saveFileOnGD`, `JSONnormalizeTranscribe`.
  Сделано: 61 пара со старыми сборками; `saveFileOnGD` использует `masks.format(strict)` вместо `ctx.output`, потому что
  его префикс OUT на GD и замещение префикса связью общий `ctx.output` пока не выражает.
- [x] 10.2 Нейросети без новых полей: `AIparser`, `AIrevoicer`, `AIstyledVid`, `AItranslateVA`.
  Сделано: 47 пар; у `AItranslateVA` `$ISO` / `$language` через `ctx.output.vars` восстановлены (в сборке 0.2 strict их
  уже отклонял).
- [x] 10.3 Со словарями программы (9.1): `transcribeVA`, `autoPostTG`, `autoPostVK`, `autoPostYT`, `tgSend`.
  Сделано: 112 пар; `transcribeVA` собран с 11 файлами whisper/VAD через машинный `copyAssets` (`add-portable-plugins`
  7.3), размеры ключевых бинарников совпали с исходниками.
- [x] 10.4 С входами по именам (9.2, 9.3): `AEprocess`, `promptUpdater`, `jsCode`, `AIcomfyUI`, `AIcomfyUI_v2`.
  Сделано: 31 сценарий, включая перенос пользовательских свойств и связей; `vendorAccountsGate`, cost/costUnit сохранены.
- [x] 10.5 Автоматическая сверка: обе копии договора совпадают; `tsc` приложения/плагинов, `ui:check`, `masks:docs`,
  `plugins:check` — зелёные (7335 проверок); сайт — `tsc`, `plugins:check`, `playground:check`, `i18n:check`,
  `dialog:check`, `production:check`; `color:check` — прежние 72. Настоящие AE/Moho/whisper/нейросети/соцсети/GPU не
  вызывались.
- [ ] 10.6 Руками в `tauri:dev` — по одному запуску из каждой группы и «Обновить» на старом графе:
  AE/custom inputs, ComfyUI с учёткой, Moho, whisper JSONfull + SRT + VAD, TG/VK/YT, Drive с финальной/нефинальной
  нодой, AItranslateVA с двумя языками и масками языка.

Итог волны 2026-12-03: 38 из 47 пользовательских плагинов на v2. Остались девять: шесть с окнами (`addTitle`,
`convertFile_v2`, `keyingFFmpeg`, `ffSwitch`, `splitFile`, `checkFolder`) и особые `loop`, `finder`, `autoTGcollect`.
Системные `remoteWorker`, `updater` по решению владельца 2026-12-03 остаются как есть: их основная логика уже в
программе, а плагины — адаптеры и переключатели; перенос в ядро и перевод на v2 не нужны. `overlayAndOffset` переведён
в `add-portable-plugins` 9.1.

## Найдено по ходу

Записано при 3.1 (кнопка «Обновить»); ручная проверка в `tauri:dev` — в 8.2.

- **Где что.** Пометка и кнопка — `NODE_WIN/nodes/components/NodeOutdatedLine.tsx` (строка под шапкой). Перевод —
  `hooks/useUpgradeNode.ts`, чистая часть — `utils/upgradeNode.ts`, сравнение линий — `utils/pluginLines.ts`,
  `node.js` грузит `loadPluginUpgrade` в `PluginAPI/loader.ts`. Списки (сайдбар, Tab, перетаскивание) берут
  `getAddableNodeDefinitions` / `findAddableDefinition` из `definitions`: все линии остаются в определениях (типы нод,
  сверка графа), а новые ноды ставятся только из последней.
- **Цепочка `upgrade`.** Через линию (0.1 → 0.3) настройки проходят `upgrade` каждой установленной линии по порядку,
  каждая получает `fromLine` прошлой. Линия без `node.js` (v1 или v2 без `files.upgrade`) пропускает их как есть.
- **Выход ноды.** У NODE_WIN выход один, а id свойства-источника выхода у линий разный (`fileInfo`: `getInfo` →
  `extract`). Связь с выхода переходит на выход новой ноды, а не снимается. Входящая связь снимается и тогда, когда
  новый вход не принимает тип источника (каскад тип не сверяет — связь осталась бы «валидной»).
- **Нода остаётся той же** (тот же id): связи, родитель-Loop, ссылки на ноду не перестраиваются. Сохраняются позиция,
  ширина, комментарий, выключенность, флаг финальности (и его отсутствие у старых графов), своё имя ноды.
- **Не переносятся:**
  - ~~копии входа «+»~~ — переносятся с волной 1: встают перед `<порт>__add` с тем же id и подписью, связи на них
    переходят (`carryLinkCopies` в `utils/upgradeNode.ts`); копии не-Link не переходят;
  - правки подписей и подсказок свойств и галочка «на сайт» — у v2 они из `node.json` (`add-portable-plugins`,
    решение 5).
- **Снятая линия.** Если сборки старой линии нет вовсе, её тип не зарегистрирован, и нода рисуется без `GenericNode` —
  кнопки нет. Перевод «при первом открытии или запуске» (`add-plugin-catalog`, решение 3а) — отдельная задача.
- **Подписи по-русски** («Устаревшая версия 0.1», «Обновить до 0.2») — как служебные строки программы в нодах
  («Показать на сайте», «Комментарий…»); словаря у NODE_WIN нет.

Записано при группе 7 (инструкция).

- **Заготовка** — `plugins-dev/_template/`: `plugin.json`, `node.ts`, `run.ts` («Кадр из видео»: `timecode`, `select`,
  `saveTo`, `ctx.output`, `progress`) и `case.mjs` → `scripts/plugin-cases/<id>.mjs` (`id` — из имени файла, линия — из
  `plugin.json`). Образцы файлов v1 — `_template/v1/`; `plugin.md` и `ui.md` остались на месте с пометкой «старый
  формат»: на `ui.md` ссылаются `masks:docs`, `src/Utils/masks.ts` и карта. Типы заготовки проверяет
  `tsc -p plugins-dev`, сборщик папки с `_` пропускает.
- **Проверка 7.2.** Копия под именем `zzTemplateCheck` (и случай `scripts/plugin-cases/zzTemplateCheck.mjs` без
  правок) собирается, `tsc -p plugins-dev` чистый, `plugins:check` — без ошибок, случай добавляет 15 проверок: сайт
  (`siteCtx`) и машина целиком (`machineRun`: путь по умолчанию, путь со связи, строка статуса). Временные файлы
  убраны.

Записано при группе 2 (хозяин в программе).

- **Повторяемый вход в ноде.** Вход — `link` с id порта, под ним «+» — `addLink` с id `<порт>__add`
  (`repeatAddId` в `pluginNodeV2.ts`), только Link. Копия — свойство, которое добавляет «+»: `dynLink_…`, подпись
  «New Link N», `isDynamic`, вставляется прямо перед «+». В `execObj` и `import` копия лежит **по подписи**, как у v1.
  Чья копия, исполнение (`repeatCopies` в `runPluginV2.ts`) узнаёт по месту: ключи между ключом входа и ключом его «+»
  (свойства идут по порядку). Кнопке «Обновить» (3.1) переносить копии — вставлять их перед новым «+».
- **Порядок ключей теряется** у задачи воркера (`payload` проходит `serde_json` без `preserve_order` — ключи
  сортируются). Тогда подключённые копии отходят первому повторяемому входу в порядке `import` (подписи «New Link 1…9»
  сортируются верно), неподключённые не нумеруются. Два повторяемых входа у одной ноды воркер не разведёт.
- **Типы копий «+».** С волной 1 копия повторяемого входа v2 принимает типы порта (`utils/repeatCopy.ts`, общий для
  «+» и «Обновить»); у нод v1 по-прежнему `['all']`.
- **`kit/plugin/fields.ts`:** `viewParams` заменял умолчанием значение выбора не из `options` — у выбора со
  словарём (`optionsFrom`) или своим вводом (`free`) это ломало бы «video» и вписанное. Теперь такой выбор не
  заменяется (`closedChoice`). Сайту правка не нужна: словарь он превращает в обычные варианты; `select` с `free` у
  сайта пока закрытый список — `add-site-plugins` 5.5.
- **`ctx.output` на машине** повторяет `copyFile` v1 — самый полный из вариантов v1: абсолютная первая часть — путь
  как есть, `./` `../` — от папки проекта, последняя часть-папка — дописывается запасное имя; иначе перед частями —
  связь или рабочая папка `$localFolder/$mainFolderName/$projectName/$findTime`. У `join` и других абсолютная папка
  уезжала бы внутрь рабочей — это их ошибка, v2 её не повторяет. Расширение снимается ровно то, что дописал движок
  (от `from`), а не «всё после точки». Сверка с бандлом `copyFile` 0.1 на 8 масках — `plugin-cases/machine-host.mjs`.
- **Поле `path`:** относительный путь из `pathNavigator` исполнение разворачивает от `projectPathGD` (как делали
  `selectFile`, `AEprocess`, `AIcomfyUI`) — плагину приходит полный путь. Связь — как есть.
- **`range` со связью** NODE_WIN не подключит: `ValueRange` не рисует вход (у v1 `countRange` / `splitBy` так же).
  Проверка описания предупреждает. Исполнение связь разбирает (`[a, b]`, «[a,b]», два значения).
- **`tags` в условии показа:** NODE_WIN (`GenericProperty`) берёт первый элемент списка, `kit/plugin/fields.ts` —
  список целиком. Условия по меткам не согласованы; пока ни одно описание так не делает.
- **Помощники случаев** — `machineHost`, `machineRun`, `machineDescription`, `maskRandom` в `_harness.mjs` (описание —
  в шапке). Случай хозяина — `scripts/plugin-cases/machine-host.mjs`. `plugins:check` — 222 проверки.


Записано при волнах 1–2 и сверке.

- **Договор дополнен по ходу** (обе копии): тип порта `timecode` (на сайте — текст; выходы `timecode` и
  `timecodeOperation` снова подключаются к полям таймкода, в том числе у нод v1); `ffmpeg.run(args, { durationSec,
  text })` — проценты в строке статуса, как `duration` у v1.
- **Переходник: выход по входу.** Выход нескольких типов или `file`, источник которого — вход-файл (не папка, путь,
  текст), получает `outputType: 'accepted'` — тип по входу, как у v1 (`join`, `retimeVA`, `sortByType`,
  `elementFromArray`, `mergeToArray`, `merge2files`).
- **Путь результата у `join`, `retimeVA`, `maskFFmpeg`, `getPicFromFileByTime`, `merge2files`.** Абсолютная или
  от проекта первая часть «Куда сохранить» теперь берётся как есть; у 0.1 она уезжала внутрь рабочей папки
  (`<рабочая>/abs/dir.mp4`). Исправление ошибки v1, но у кого-то путь сменится — назвать владельцу.
- **Поле со связью принимает только `string`.** Поэтому у `txt2string`, `elementFromArray`, `getPicFromFileByTime`
  свойство «значение + вход» v1 разделено: вход с прежним id и отдельное поле (переводит `upgrade`). В ноде — две
  строки вместо одной.
- **Тип выхода не зависит от поля** (у v1 — `typeByExtension`, `outputTypeMap`): задевает `merge2files` и
  `*2signal` (выход `json` в программе — `string`; у 0.1 с «Save to file» — текстовый файл).
- **`MediaInfo` без частоты звука:** `*2signal` 0.2 делает короткий проход `framecrc` ради `#sample_rate`.
  Предложение — `MediaInfo.sampleRate?` в договоре, тогда проход не нужен.
- **`ctx.output` всегда с `$random` в запасном имени:** сигнальные JSON больше не перезаписываются при повторном
  запуске (у 0.1 перезаписывались).
- **`getPicFromFileByTime` — только машина**, пока разбор сцен `parseSceneTimestamps` живёт в
  `src/PluginAPI/host.ts`. Перенос в `kit/media/` откроет ноде сайт.
- **`merge2files` — машина и сайт**, хотя в двух режимах («картинка → стоп-кадр», «подогнать скорость») он
  перекодирует видео, а спека велит перекодирующим — только машину. Основной режим — без перекодирования. Решает
  владелец: оставить или `['machine']`.
- **`merge2files` 0.1:** «Duration Mode» не работал (опечатка `dyrationMode`); 0.2 работает, `upgrade` ставит
  `video`, чтобы обновлённая нода давала прежний результат.
- **Входы без подсказки:** у `NodePort` нет `hint` — подсказки v1 у входов пропали (`maskFFmpeg`).
- **Маска-источник** (`createPath.pathMask`, `getFileFromFolder.folderMask`) — не путь результата, поэтому не
  `saveTo`: сейчас `tags` + `free` со служебными словами NODE_WIN в `options` (`#pathPattern`, `#folders`,
  `Custom Folder...`, `#historyValue`) — натяжка. Маски раскрывает `ctx.machine.masks.format` (новый сервис
  `PluginContext.masks`, есть и у v1). Правильнее — вид поля или `optionsFrom: 'pathMasks'` в договоре.
- **~~Тип выхода по полю~~ (`getFileFromFolder`, `selectFile`)** — закрыто волной 5 через `NodePort.typeFrom`; их
  линия 0.2 пересобрана без смены номера. У `convertFile_v1` и `mohoRender` тип снова определяется расширением выбора.
  Остались особые случаи `merge2files` и `*2signal` (см. выше).
- **Нет типа порта «папка»** (`folders`): цепочки v1 «getFileFromFolder(folders) → copyFile» не подключаются, кнопка
  «Обновить» такие связи снимает.
- **`getFileFromFolder` 0.1:** абсолютная папка без связи (`Custom Folder...`, алиас `$footage`) получала спереди
  `$projectPathGD` и не находилась; 0.2 берёт её как есть. Ветка `searchInFolder` в 0.1 была мёртвой (свойства нет ни в
  одном `ui.json`) и не перенесена.
- **`kit/utils/filePath.ts`** — копия `join`/`normalize`/`isAbsolute` полифила `src/PluginAPI/path.ts` (полифил
  должен оставаться без импортов); совпадение сверяет случай `createPath`.
- **`escapeFilterPath`** переехал в `kit/media/ffmpegFilter.ts` и исправлен (апостроф, `, ; [ ]`) — задевает превью
  титров и `addTitle` после пересборки.

## Workflow follow-up

- Архивировать в своей ветке перед pull request, когда все задачи выполнены.
