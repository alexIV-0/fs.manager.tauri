# Tasks

Два этапа. **Этап 1** (группы 1–6) — формат v2 и сквозной пилот `fileInfo` без окна. **Этап 2** (группы 7–9) — окна
внутри плагинов и пилот `overlayAndOffset`.

Проверка во всех группах: `npx tsc --noEmit` и `npx tsc --noEmit -p plugins-dev/tsconfig.json` без новых ошибок в
файлах группы; `cargo check --manifest-path src-tauri/Cargo.toml` — в группах, где трогается Rust. Договор
`kit/plugin/contract.ts` общий с сайтом и в этих задачах не меняется; нужное изменение договора — отдельным пунктом
«Найдено» ниже.

# Этап 1 — формат v2, пилот fileInfo

## 1. kit: помощники автора плагина v2

- [x] 1.1 `kit/plugin/define.ts`: `defineNode` — `id` и `line` можно не писать (их ставит сборщик из `plugin.json`);
  `defineRun` — тип `ctx` по `hosts` ноды (`defineRun<typeof node>(…)` с `import type node from './node'`), без
  `hosts` — самый узкий `SiteContext`. Проверка: `tsc -p plugins-dev` — `ctx.machine` в ноде с `site` не компилируется.
- [x] 1.2 `kit/plugin/fields.ts` — условия показа и значения для исполнения: `conditionHolds`, `fieldVisible`,
  `visibleOptions`, `effectiveParams`, `conditionRefs`. Смысл — как у `innovation-hub/lib/playground/nodes.ts`
  (цепочка скрытых полей, `notIn` у скрытого поля выполнено, выбор вне доступных вариантов — умолчание). Проверка:
  случаи в `plugins:check`.
- [x] 1.3 Чистые функции для v2 в `kit/`: имя и расширение файла (`kit/utils/fileName.ts`, тот же разбор, что у полифила
  `src/PluginAPI/path.ts`), вид файла по расширению (таблица по умолчанию из `pathPattern_store`), таймкод
  (`kit/utils/timecode.ts`; `src/Utils/convertSecondsToTimecode.ts` его переэкспортирует, своей копии не держит).
  Проверка: `tsc` приложения и плагинов; случаи в `plugins:check`.

## 2. Сборщик v2

- [x] 2.1 `plugins-dev/_packScripts/build-plugin.js`: плагин с `"apiVersion": 2` — `node.ts` выполняется при сборке →
  `node.json` (с проверкой по схеме договора); `run.ts` → `run.js` (ESM, `export default`); `upgrade` из `node.ts` →
  `node.js`; `graph.ts` → `graph.js`; `plugin.json` сборки — `PluginManifestV2` с `files`, `hosts`, `platforms` из
  описания. Выход — `distr-plugins/<id>@<линия>/`. Проверка: `npm run plug:build fileInfo`.
- [x] 2.2 Запрет импортов в v2: `node:*`, встроенные модули Node и модули программы (`src/`) — ошибка сборки с именем
  импорта и файла; `kit/` и свой код можно. Проверка: временный плагин с `import path from 'path'` не собирается.
- [x] 2.3 Плагины v1 собираются как раньше. Проверка: `npm run plug:build copyFile` — те же файлы, что до правки.

## 3. Программа: менеджер плагинов (Rust)

- [x] 3.1 `plugin_commands.rs`: допустимые `apiVersion` — 1 и 2 (и при загрузке, и при установке из архива); поля
  `hosts`, `platforms`, `files`, `colorType` в манифесте; у v2 нет `main`/`ui`/`type` — менеджер подставляет `run.js`,
  `node.json`, `["nodeui","processing"]`. Сборка без `machine` в `hosts` или с чужой системой в `platforms` не
  грузится. Проверка: `cargo check`, `cargo test` (новые тесты на разбор манифеста v2 и отказы).
- [x] 3.2 UI-нода v2: `plugin_manager_get_all_ui_nodes` / `plugin_manager_get_plugin_ui` отдают `node.json` как есть в
  `data.node` с пометкой `data.apiVersion: 2`. Перевод в свойства NODE_WIN — в TS (группа 4). Регенерация
  `src/bindings.ts` (`cargo test export_bindings`). Проверка: `cargo check`, `tsc`.

## 4. Программа: нода v2 в NODE_WIN

- [x] 4.1 Переходник `src/Utils/pluginNodeV2.ts` рядом с `loadAllUINodes`: `NodeDescription` → прежняя UI-нода
  (`properties` с `controlType`, `data.output.sourceProperty`, тип выхода, ширина и высота). Вход → `link` с `isInput`;
  выбор → `ddm`; галочка → `checkbox`; число и ползунок → `slider`; текст → `link`; многострочный → `textedit`.
  Проверка: `tsc`; случаи переходника в `plugins:check`.
- [x] 4.2 `GenericProperty`: свойство с `showIf` скрыто, пока условие ложно (значения — из свойств этой же ноды, через
  `kit/plugin/fields.ts`). Свойства без `showIf` рисуются как раньше. Проверка: `tsc`; руками в `tauri:dev` — пункт 6.5.

## 5. Программа: исполнение v2

- [x] 5.1 `src/PluginAPI/loader.ts`: у сборки v2 точка входа — `run.js`; `node.json` читается и кешируется рядом с
  модулем. Проверка: `tsc`.
- [x] 5.2 `src/PluginAPI/machineContext.ts`: `MachineContext` поверх сервисов программы — `ffmpeg.run` и `probe` через
  host-ffmpeg на полосе прогона, `tmp` — папка шага во временной папке системы, `log`, `signal`, `machine` — прежний
  ctx. Проверка: `tsc`.
- [x] 5.3 `processItem`: шаг с плагином v2 — `run({ inputs, params }, ctx)`; `inputs` — порты из `execObj.import`;
  `params` — видимые поля с умолчаниями (`effectiveParams`), связь во вход поля перекрывает значение; `RunOutputs` →
  выход ноды (один выход — его массив). Пустая временная папка шага убирается. Проверка: `tsc`; руками — пункт 6.5.

## 6. Пилот fileInfo 0.2

- [x] 6.1 `plugins-dev/fileInfo` → линия `0.2`, `apiVersion: 2`: `node.ts` (вход «файл», выбор «что извлечь» с
  вариантами 0.1, выход «текст», `hosts: ['machine', 'site']`), `run.ts` только на `SiteContext` (без `path`,
  `getFileTypeByExt` и программы), `upgrade` с 0.1 (`getInfo` → `extract`). Проверка: `tsc -p plugins-dev`.
- [x] 6.2 Собрать `distr-plugins/fileInfo@0.2/`; `distr-plugins/fileInfo@0.1/` не трогать. Проверка:
  `npm run plug:build fileInfo`, обе папки на месте.
- [x] 6.3 `npm run plugins:check` (`scripts/plugins-check.mjs`): все сборки v2 — `node.json` по схеме, `run.js` с
  экспортом по умолчанию и без импортов, `files` совпадают с файлами; `fileInfo` 0.2 против 0.1 на пробных входах с
  подменённым ffprobe; `upgrade` 0.1 → 0.2. Проверка: команда проходит, а на испорченной сборке падает.
- [x] 6.4 Документация: раздел «Формат v2» в `plugins-dev/CLAUDE.md` (состав, сборка, запреты, проверка). Проверка:
  раздел есть, команды в нём выполняются.
- [ ] 6.5 Руками в `npm run tauri:dev` (без Tauri не проверить): нода `fileInfo` 0.2 появляется в списке, вход,
  выбор и выход на месте; тестовый запуск на видео и на имени файла даёт то же, что 0.1; граф с нодой 0.1 открывается
  и исполняется как раньше; граф с 0.2 сохраняется и открывается.

# Этап 2 — окна внутри плагинов, пилот overlayAndOffset

## 7. Окно и ресурсы плагина: сборка

- [x] 7.1 Сборщик: `window.tsx` → `window.js` с `react` и `react/jsx-runtime` из `globalThis.__ffwHost`; `window.css`
  — Tailwind utilities в области `.ffw-window`, без base/preflight, цвета через переменные темы. React подменяется
  виртуальными ESM-модулями, metafile не даёт взять пакет `react` через зависимость. Проверка: `npm run plug:build
  overlayAndOffset`; окно импортируется с `__ffwHost`, в sourcemap нет `node_modules/react`, сборка 0.1 на месте.
- [x] 7.2 `plugins:check`: `window.js` с экспортом по умолчанию, без импортов и копии React; каждый селектор
  `window.css` ограничен `.ffw-window`, `files` соответствует файлам. Приставка `ffw-` к самим классам отклонена:
  `kit/ui` и `tailwind-merge` используют обычные имена, поэтому рабочая изоляция — общий предок. Проверка: секция 2а
  специально собирает бандл с React и распознаёт его; production-окно также импортируется при отсутствующем
  `globalThis.process` (NODE_ENV задаёт сборщик), обращения к `process` в исполняемом коде отклоняются. Настоящий
  `window.js` пилота проверен координатором в Chromium на отдельном статическом стенде без shim: при `typeof process ===
  'undefined'` отрисовались все поля, клик по позиции вызвал `onChange`, ошибок JS нет. Полный прогон — 7335 проверок.
- [x] 7.3 Ресурсы машины: `copyAssets` разрешён только без `site`; файлы/каталоги копируются бинарно в stage с той же
  структурой и подменяют сборку одним rename. Строгие отказы: абсолютные/Windows-пути, `..`, `.`, symlink, выход за
  `pluginDir`, служебные коллизии и пересечения. `plugins:check` проверяет объявленные ресурсы, опасные пути и временный
  бинарник 1 МиБ + 17 байт (побайтово, executable-бит, вложенность); symlink-отказ оставляет прежнюю сборку нетронутой.
  Реальную сборку `transcribeVA` здесь не запускали. Полный прогон — 7170 проверок без ошибок.

## 8. Окно в NODE_WIN и старые линии

- [x] 8.1 Поле вида «окно»: кнопка «Настроить» → `window.js` через `PluginAPI/loader.ts` и `plugin://`, контейнер
  `.ffw-window` наследует переменные темы NODE_WIN; `host` окна — адаптер `nodes/properties/host.tsx` (`frame` по
  `FrameSpec`, `fonts`, `probe`, `inputUrl`). `onChange` идёт через `updateNodeProperty`, поэтому Ctrl+Z работает;
  граф сохраняет человек. Новых методов договора нет. Проверка: `tsc` приложения и `ui:check` зелёные; ручной осмотр
  окна и записи в граф — владельцем в 9.2.
- [x] 8.2 Нода на старой линии показывает «устаревшая версия — обновить»; кнопка прогоняет `upgrade` новой линии и
  переводит ноду, человек сохраняет (`add-plugin-catalog`, решение 3а). Новые ноды — только из последней линии.
  Проверка: руками на `fileInfo` 0.1 → 0.2. Сделано как `move-plugins-to-v2` 3.1 (подробности — в «Найдено по ходу»
  там); ручная проверка в `tauri:dev` — в `move-plugins-to-v2` 8.2.
- [ ] 8.3 Билдер плагинов понимает `plugin.json` v2 и шаблон `node.ts`. Проверка: новый плагин v2 из билдера
  собирается.

## 9. Пилот overlayAndOffset 0.2

- [x] 9.1 `overlayAndOffset` → линия `0.2`: `node.ts`, `run.ts` (`hosts: ['machine']`), `graph.ts`, `window.tsx`,
  `settings.ts`, `upgrade` с 0.1 и случай `scripts/plugin-cases/overlayAndOffset.mjs`. Кодирование перенесено в
  `kit/media/ffmpegCaps.ts` + `hwEncode.ts`, старые `src/Utils` реэкспортируют его; `run` передаёт `ctx.machine.hwCaps`.
  Проверка: изолированный случай — 31 проверка без ошибок, 16 сценариев ffmpeg args/outputs/probe совпали с 0.1;
  NVENC `h264_nvenc p3/cq 22` с поддельными hwCaps и CPU-откат без пробы совпали с 0.1. Общий `plugins:check` — 7170,
  `tsc -p plugins-dev` — без ошибок. Старое окно в `src/NODE_WIN` и `distr-plugins/overlayAndOffset@0.1` не тронуты.
- [ ] 9.2 Окно пилота в NODE_WIN и на сайте (`innovation-hub/add-site-plugins`) выглядит одинаково. Проверка: руками
  в обоих местах.

## Найдено по ходу

Записано при этапе 1; решать отдельно.

- **Словаря видов файлов нет в договоре.** `fileInfo` 0.2 узнаёт видео и картинку по словарю по умолчанию
  (`kit/utils/fileName.ts`), 0.1 — по словарю из настроек машины. Разница видна только при правленом словаре (например,
  `webm` в «video»). Если нужно — поле в `SiteContext` (изменение договора с сайтом).
- **В `PluginManifestV2` нет `cost`, `costUnit`, `resourcePool`** — машине они нужны (цена шага, пул). Сборщик
  переносит их из исходного `plugin.json`, если заданы (`MACHINE_MANIFEST_EXTRAS`); сайт их не читает.
- **Условия у вариантов** (`options[].showIf`) список выбора в NODE_WIN пока не сужают; недоступный вариант исполнение
  меняет на умолчание.
- **Скрытое поле со входом** (`input: true`): связь в него остаётся в графе, когда поле скрыто; в исполнение значение не
  идёт.
- **Временная папка шага на машине** убирается, только если выходы не в ней; уборка папок с выходными файлами —
  вместе с первой нодой v2, которая пишет файлы.
- **Тип ноды v2 = id плагина** (`fileInfo`), у 0.1 — `FileInfo` из `ui.json`. Перевод ноды на новую линию (8.2)
  меняет и тип. С 8.2 перетаскивание из списка ищет по id определения (`type@линия`) и ставит последнюю линию плагина —
  линии с одинаковым типом тоже не путаются.
- **Исходник линии 0.1 — только в истории git.** `distr-plugins/` не в git: на свежей копии репозитория `fileInfo@0.1`
  для разработки собирается из истории; машинам её отдаёт каталог (`add-plugin-catalog`).
- **MAIN_WIN:** облако плагинов в поиске проектов (`ProjectSearchModal`) читает `UI.json` и у v2 берёт группу из `type`
  (`nodeui`). Поправить вместе с переводом главного окна.
- **Билдер плагинов** (`src/MAIN_WIN/options/PluginBuilderWin`) плагин v2 открыть не может — задача 8.3.

Записано при этапе 2 (окна и пилот).

- **Порталы и область CSS.** Все селекторы `window.css` начинаются с `.ffw-window`; элемент, вынесенный Radix Portal
  за пределы этого контейнера, стилей окна не получит. Пилот порталов внутри `window.tsx` не использует. Для будущих
  окон с Select/Popover нужно переносить класс области на портал или пересматривать изоляцию отдельным решением.
- **Входы превью.** NODE_WIN берёт пути из последних результатов подключённых нод (`useProcessingStatus_store`), как
  прежние `*Edit`. До тестового запуска `inputUrl/probe/frame` возвращают null и окно показывает заглушку. Ручной выбор
  FG/BG из старого Overlay не перенесён: общий host имеет только входы, не произвольный системный выбор файла.
- **Пилот 0.2.** Пустые настройки теперь становятся умолчанием и рендерятся; абсолютная/проектная первая часть
  «Куда сохранить» идёт по правилам `ctx.output`. CPU/GPU-кодирование общее с 0.1 через kit и `ctx.machine.hwCaps`.
  Точный кадр в окне, как и старый Overlay, считается с `offsetBG: false`: это флаг ноды вне значения поля окна.
  Полный список отличий — шапка `plugins-dev/overlayAndOffset/run.ts`.
- **Договор.** API не добавлен: хватило `frame`, `inputUrl`, `probe`, `fonts`. Изменён только комментарий о CSS,
  копия сайта синхронизируется побайтово. Предупреждение `v2-format.js` «окно показывается без кнопки» устарело;
  файл принадлежит параллельной задаче договора, здесь не правился.

## Workflow follow-up

- Архивировать изменение в своей ветке перед pull request, когда все задачи выполнены.
