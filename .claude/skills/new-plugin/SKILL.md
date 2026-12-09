---
name: new-plugin
description: Создать новый плагин-ноду в plugins-dev в формате v2 — один плагин для машины и сайта (заготовка plugin.json + node.ts + run.ts + случай проверки, сборка, проверка) — или перевести плагин v1 на v2. Использовать при запросах «новый плагин», «новая нода», «добавь плагин <имя>», «перевести плагин на v2», а также при существенной переделке описания ноды существующего плагина.
---

# Новый плагин (формат v2)

Плагин v2 состоит из двух частей:
- описание ноды — данные: `node.ts` → `node.json`;
- одна функция исполнения: `run.ts` → `run.js`. Её выполняют и программа, и сервер сайта.

Обычно React-компонент не нужен: ноду в NODE_WIN строит переходник из описания, на сайте — «Плейграунд». Если у поля
`kind: 'window'` есть своё окно, добавляются `window.tsx` (`WindowProps`, только `kit/ui` + `host`) и при необходимости
чистый `graph.ts`; сборщик сам даёт `window.js` + `window.css`. Образец — `overlayAndOffset` 0.2. В остальных случаях
твоя работа — четыре файла, сборка и проверка.

Новый плагин в формате v1 не писать. Правка плагина v1 без перевода — `plugins-dev/CLAUDE.md`, «Старый формат (v1)».

## 1. Собрать вводные

Спросить у пользователя, чего не хватает (не угадывать):

- `id` (имя папки, camelCase) и человекочитаемое `name`. `id` уникален среди плагинов: это и тип ноды.
- Что делает:
  - входы — типы `image | video | audio | text | json | file | path`;
  - выход — один, его тип;
  - поля и их умолчания.
- Есть ли файл-результат. Тогда — поле «Куда сохранить» (`saveTo`) и `ctx.output`.
- Где выполняется — от этого зависит, увидит ли ноду сайт. Сомнение — спросить.
  - Перекодирует видео или нужна машина (сцены, AE, Moho, аккаунты, папки проекта, выбор пути) → `['machine']`.
  - Кадр, звук, сведения о файле, текст, логика → `['machine', 'site']`.
- Перевод v1 → v2: какой плагин и его текущая линия. Поведение должно совпасть с v1.

Нужен вид поля или возможность `ctx`, которых нет в договоре, — остановиться и сказать пользователю. Это изменение
договора с обеих сторон (программа и сайт) — отдельным изменением OpenSpec.

## 2. Прочитать формат и аналог

Не восстанавливать формат по памяти:

- `plugins-dev/CLAUDE.md`, раздел «Формат v2»: состав, таблица видов полей, `ctx`, `hosts`, линии, мины, проверка.
- `kit/plugin/contract.ts` — договор, источник правды: `FieldKind`, `NodeField`, `NodePort`, `SiteContext`; для окна —
  `WindowProps`, `PluginWindowHost`, `FrameSpec`.
- `kit/plugin/define.ts` — `defineNode`, `defineRun`, `MachineContext`.
- `plugins-dev/_template/` — заготовка: рабочий плагин «Кадр из видео» и случай проверки `case.mjs`.

Затем — **ближайший переведённый плагин**. Волны перевода идут параллельно, список растёт — смотри, какие уже есть:
`ls plugins-dev/*/node.ts`, случаи — `ls scripts/plugin-cases/`.

| задача | аналог |
|---|---|
| сведения о файле, текст из имени, `upgrade` с v1 | пилот `fileInfo` |
| ffmpeg с файлом-результатом | `_template`; волна 2 (`getPicFromFileByTime`, `merge2files`, `join`, `maskFFmpeg`), если уже с `node.ts` |
| окно настроек + общий ffmpeg-граф | `overlayAndOffset` 0.2 (`window.tsx`, `settings.ts`, `graph.ts`) |
| логика над списками и текстом | волна 1 (`sortByType`, `elementFromArray`, `mergeToArray`, `timecode`), если уже с `node.ts` |
| файлы на машине | волна 3 (`copyFile`, `createPath`, `selectFile`), если уже с `node.ts` |
| именованные «+»-входы, тип выхода из поля | `AEprocess`, `promptUpdater`, `jsCode`, `AIcomfyUI*` (`customInputs`, `typeFrom`) |

Для перевода ещё:
- старый код плагина: `plugins-dev/<id>/<main>.ts`, `ui.json`;
- `plugins-dev/_template/ui.md` — что значат его `controlType`;
- `openspec/changes/move-plugins-to-v2/design.md` — таблица видов, `ctx.output`, модули программы.

## 3. Создать

### Новый плагин

```bash
mkdir plugins-dev/<id>
cp plugins-dev/_template/{plugin.json,node.ts,run.ts} plugins-dev/<id>/
cp plugins-dev/_template/case.mjs scripts/plugin-cases/<id>.mjs
```

- `plugin.json`: `id` = имя папки, `name`, `version: "0.1"`, `description`.
- `node.ts`: `hosts`, `title`, `inputs`, `outputs`, `fields`. Пример `upgrade` в конце убрать — на первой линии он не
  нужен.
- `run.ts`: своё исполнение.
- `scripts/plugin-cases/<id>.mjs`: свои входы и ожидания. `id` случай берёт из имени файла.

### Перевод v1 → v2 — новая линия рядом со старой

1. **Сборка старой линии на месте.** Проверить `ls distr-plugins/<id>@<старая линия>/`. Нет — `npm run plug:build <id>`
   **до** правок. По ней работают старые графы и сверяет случай.
2. **`plugin.json` → v2, следующая линия** (`0.1` → `0.2`).
   - `apiVersion: 2`.
   - Убрать `type`, `main`, `ui`, `external`. `cost` и `costUnit` оставить.
   - `<main>.ts` и `ui.json` удалить: исходник старой линии остаётся в истории git.
3. **`node.ts` по `ui.json`.** `id` свойств сохранить: по ним идут связи графа. Свойства → виды:

   | `ui.json` v1 | `node.ts` v2 |
   |---|---|
   | `link` + `isInput` | порт `inputs`, или поле с `input: true`, если у свойства есть и значение |
   | `ddm` | `select` |
   | `checkbox` | `checkbox` |
   | `slider` | `slider`, или `number` без границ |
   | `textedit` | `text`, `textarea`; для кода — `language`, `runnable` |
   | `autocomplete` с `#filePattern` / `#pathPattern` / `Custom Folder...` | `saveTo` (со связью — `input: true`) |
   | `autocomplete` с `multiSelect` | `tags` (`#typeOfFile` → `optionsFrom: 'fileKinds'`) |
   | `timecode` | `timecode` |
   | `valueRange` | `range` |
   | `pathNavigator` | `path` — тогда нода без `site` |
   | `data.isFinal` | `isFinal` в описании — только умолчание новой ноды; флаг старого графа upgrade сохраняет |
   | «+» с `editLabel` — копии одного входа | порт с `repeat` |
   | `addLink` — независимые Link/TextEdit/Slider/Range/Checkbox/Timecode | `customInputs` с `kinds`; имена → `inputs`/`params` |
   | `addPathLink` + `jsonNavigator` | `customInputs` с `kinds: ['jsonPath']` и `sourceField` |
   | выход от `outputTypeMap` / `typeByExtension` / значения выбора | `typeFrom` у выхода (`map`, `by: 'extension'` или имя поля) |

   `upgrade(params, fromLine)` — старые имена и значения → новые, незнакомое → умолчание.
4. **`run.ts` из `<main>Func`:**

   | v1 | v2 |
   |---|---|
   | `_item.<id>` | `params.<id>` |
   | `_item.import.<port>` | `inputs.<port>` |
   | `createPathForFileByPattern` + `targetPath` + запасное имя `'$clearName (mask $random(3))'` | `ctx.output({ ext, from, suffix: 'mask' })` |
   | `sendToMW('statusbar', …)`, `text` у `ffmpeg.run` | `ctx.progress(text)` |
   | `ffmpeg.getInfo(p)` | `ctx.ffmpeg.probe(p)`: `width`/`height` с поворотом (= `displayWidth`/`displayHeight`), `durationSec` |
   | `ffmpeg.run({ command })` | `ctx.ffmpeg.run(command)` |
   | `path.basename`, `path.extname` | `baseName`, `extName` из `kit/utils/fileName` |
   | `getFileTypeByExt`, `_description.typeOfFile` | `fileKindByExt(p, ctx.fileKinds)` |
   | `fs.read`, `fs.write` текста | `ctx.files.readText`, `writeText` |
   | сцены, `exec`, `ae`, аккаунты | `ctx.machine.*`, нода только `['machine']` |
   | `_description` | `ctx.description` (только машина) |
   | `_item.isTerminal` | `ctx.isTerminal` |
   | `$ISO` / `$language` в пути результата | `ctx.output({ …, vars: { ISO, language } })`; список для `$index` — `fromList` |

   Отличия от v1, если остались, — в шапку `run.ts`.
5. **Случай** `scripts/plugin-cases/<id>.mjs` из заготовки. Добавить (набросок — в конце `case.mjs`):
   - `upgrade` со старой линии;
   - сверку с бандлом v1 на тех же входах: `harness.loadV1` + один подменённый ctx программы `harness.machineHost`
     для v1 и `harness.machineRun` для v2. Аргументы ffmpeg и выходы совпадают с точностью до `harness.maskRandom`.
     Образцы — `fileInfo.mjs`, `machine-host.mjs` (`ctx.output` против `copyFile` v1).

## 4. Мины — проверить каждую перед сборкой

- **Импорт — только `kit/` и свой код** (`../../kit/…`). `src/`, `@/`, `path`, `fs`, `node:*` — сборка падает.
  Нужна чистая функция из `src/` — перенести в `kit/`, на старом месте оставить переэкспорт и прогнать
  `npx tsc --noEmit`.
- **Маски не разбирать.** Путь результата — `ctx.output`; поле `saveTo` в `run` не читать. Писать только в
  `ctx.output` и `ctx.tmp`.
- **`hosts` по правилу.** `ctx.machine` или поле `path` → только `['machine']`.
- **`defineRun<typeof node>` с `import type node from './node'`.** Без параметра `ctx` = `SiteContext`.
- **`node.ts` — только данные.** Экспорт — `default` и `upgrade`; `id` и линию не писать.
- **`id`.** Плагина — уникален: это тип ноды. Входы и поля между собой не повторяются. При переводе `id` сохранять.
- **Значения `params` сужать.** `timecode` — число, `tags` и `saveTo` — список, выбор — строка; держать умолчание.
  Скрытое условием поле не приходит.
- **`inputs.<port>`** — `string[]` или нет ключа: `inputs.x ?? []`.
- **Выход в программе один** — первый. Ключ результата = `id` выхода.
- **stdout ffmpeg не получить.** Писать в `ctx.tmp.file(…)` и читать `ctx.files.readText`.
- **Линии.** Сборку старой линии не удалять. Линию поднимать только при смене формата настроек и при переводе с v1.

## 5. Собрать и проверить

```bash
npm run plug:build <id>                          # аргумент = имя папки
npx tsc --noEmit -p plugins-dev/tsconfig.json    # проверка типов ПЛАГИНОВ
npm run plugins:check                            # формат сборки и случай scripts/plugin-cases/<id>.mjs
npx tsc --noEmit                                 # если трогал kit/ или src/
```

- Появилась `distr-plugins/<id>@<линия>/`: `plugin.json`, `node.json`, `run.js`, с `upgrade` — ещё `node.js`, с окном —
  `window.js` + `window.css`, с графом — `graph.js`. Только её грузит программа. `distr-plugins` в `.gitignore`, коммитить
  нечего.
- `plugins:check` без ошибок, число проверок выросло на проверки случая.
- При переводе — сборка старой линии на месте.

## 6. Что делает пользователь руками — назвать ему

1. Перезапустить окно нод (NODE_WIN): список нод читается на старте окна через Rust `plugin_manager_get_all_ui_nodes`.
2. Нода не появилась — проверить, включён ли плагин в настройках (состояния — в localStorage `plugins-data`).
3. Тестовый запуск ноды на файле.
4. Для перевода:
   - старый граф открывается, нода на старой линии работает;
   - кнопка «Обновить» у ноды переводит её на новую линию;
   - результат тот же.
5. Нода с `site` — проверить в «Плейграунде» сайта.

## 7. Не путать с доставкой

Сборка в `distr-plugins/` — только для dev. У пользователя плагины лежат в `app_data/plugins` и ставятся отдельно:
`npm run plug:pack <id>@<линия>` → `release/plugins/<id>@<линия>.fsmplug`. Релиз приложения плагины **не несёт** — см.
`plugins-dev/CLAUDE.md`.
