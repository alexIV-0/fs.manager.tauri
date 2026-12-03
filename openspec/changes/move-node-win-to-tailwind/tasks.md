# Tasks

Проверка во всех группах: `npx tsc --noEmit` и `npx tsc --noEmit -p plugins-dev/tsconfig.json` без новых ошибок.
Rust в этом изменении почти не трогается; `cargo check` — только в группе 8, где добавляется команда. Вид проверяется
глазами в `npm run tauri:dev`: интерфейс NODE_WIN без Tauri не запускается, поэтому эту проверку делает владелец.

## 1. Основа: Tailwind, kit/ui, тема

- [x] 1.1 Добавить зависимости — `tailwindcss@3.4`, `postcss`, `autoprefixer`, `tailwindcss-animate`,
  `class-variance-authority`, `tailwind-merge`, `clsx`, `cmdk`, нужные `@radix-ui/*` (версии как у сайта) — одной
  установкой `npm install`. Проверка: `node_modules/tailwindcss/package.json` — версия 3.4.x, `package-lock.json`
  обновлён.
- [x] 1.2 `postcss.config.cjs`, `tailwind.config.cjs` (content: `src/NODE_WIN/**`, `kit/ui/**`) и
  `kit/tailwind-preset.cjs` (цвета через переменные, радиусы, `tailwindcss-animate`) по образцу
  `innovation-hub/tailwind.config.ts`. Проверка: `npx tailwindcss -c tailwind.config.cjs -i src/NODE_WIN/node-win.css
  --dry-run` (или сборка Vite) без ошибок.
- [x] 1.3 `kit/ui/cn.ts` и элементы — копии `innovation-hub/components/ui` без `next/*` и словаря сайта: `button`,
  `input`, `textarea`, `number-input`, `select`, `dialog`, `popover`, `tooltip`, `dropdown-menu`, `context-menu`,
  `tabs`, `switch`, `checkbox`, `slider`, `toggle-group`, `toggle`, `separator`, `scroll-area`, `label`, `badge`,
  `command`, `collapsible`, `accordion`. Алиас `@kit/*` в `tsconfig.json` и `vite.config.ts`. Проверка: `tsc` проходит,
  ни один файл `kit/ui` не импортирует `next/*` и `@mui/*`.
- [x] 1.4 Проверить, нужен ли отдельный `kit/ui/chips-input`. Итог: не нужен — MUI `Autocomplete` в NODE_WIN не
  используется, поля с метками — свои компоненты (`ChipAutocompleteContainer` на `Popper` и `Chip`); их обвязка
  переводится на `popover` и `badge` в задаче 3.4.
- [x] 1.5 `src/NODE_WIN/node-win.css`: `@tailwind`, переменные темы с именами и значениями сайта (тёмный скин
  «yuver»), шрифт программы через `--font-body`. Подключить в `src/mainNode.tsx` после `@/index.css` (там шрифты
  Montserrat). Проверка: `npx tailwindcss -c tailwind.config.cjs -i src/NODE_WIN/node-win.css` собирается; главное
  окно его не импортирует.
- [x] 1.6 Правила интерфейса NODE_WIN — раздел «kit/ui и Tailwind» в `src/NODE_WIN/CLAUDE.md`: таблица MUI → kit/ui из
  design, переменные темы, «вид, а не поведение», запрет теней и анимаций в нодах, окна `*Edit` — через `host`.
  Проверка: раздел есть, на него ссылается design.
- [x] 1.7 Скрипт `scripts/node-win-check.mjs` и команда `npm run node-win:check`: нет `@mui/*` и `@emotion/*` в
  `src/NODE_WIN/` и `kit/ui/`; нет `shadow-`, `transition-`, `animate-` в `src/NODE_WIN/nodes/`. Проверка: скрипт
  падает на текущем коде (MUI ещё есть) и называет файлы.

## 2. Каркас окна и панели

- [x] 2.1 `index.tsx`: `TooltipProvider` для `kit/ui`, экраны загрузки и ошибки — на Tailwind. `ThemeWrapper` (MUI)
  снимается в 8.1, когда в окне не останется MUI. Проверка: `tsc`.
- [x] 2.2 `layout/TopPanel`, `SaveButton`, `Sidebar`, `SidebarAccordion`, `SidebarList`, `FlowIssuesPanel`. Проверка:
  панели работают — список плагинов, перетаскивание ноды на полотно, сохранение.
- [x] 2.3 `layout/QuickAddModal`, `NodeWarningDialog`, `PresetsModal`, `DocModal`. Проверка: быстрое добавление по
  поиску, пресеты, справка по ноде открываются и работают.
- [x] 2.4 `edges/CustomEdge`. Проверка: связи рисуются, удаление связи работает.

## 3. Ноды и простые свойства

- [x] 3.1 `nodes/components/*` — `NodeShell`, `NodeHeader`, `NodeName`, `NodeResize`, `NodeFinalFlag`, `NodeTestRun`,
  `ProcessingStatusBar`, `CommentRichText`, хендлы. Удалить `nodes/skinSite.css`, нужные правила — классами. Проверка:
  ноды рисуются, цвета шапок из словаря, переименование, размер, флаг «финал», тестовый запуск, комментарий.
- [x] 3.2 `GenericNode`, `PreviewNode`, `SpyNode`. Проверка: три вида нод открываются в реальном графе.
- [x] 3.3 Простые свойства — `Checkbox`, `CustomSlider`, `CustomTextField`, `CustomTooltip`, `EditableTooltip`,
  `TooltipOrDelete`, `PropertyLabelEditor`, `TimeCode`, `ValueRange`, `DDMonly`, `SimpleDDM`, `LinkProperty`,
  `ExposeToSiteToggle`, `PanelSlider`, `PanelUI`. Проверка: значения меняются, каскад срабатывает, Undo/Redo
  проходит.
- [x] 3.4 Добавление свойств — `AddNewPropertyButton`, `AddPathPropertyButton`, `ControlledChip`,
  `ChipAutocompleteContainer`, `ChipAutocompleteProperty`, `AutocompletePath` (обвязка на `popover` и `badge`). Проверка: метки и пути
  добавляются, удаляются, подсказки из масок работают.

## 4. Сложные свойства

- [x] 4.1 `JsonNavigator`, `PathNavigator`, `CollectProperty`, `FolderRequirementsProperty`. Проверка: навигация по
  JSON и путям, схема сбора, требования к папке — на реальном графе.
- [x] 4.2 Аккаунты и каналы — `ServiceAccountDDM`, `TgAccountDDM`, `TgChannelsProperty`, `TgSourceProperty`,
  `VkAccountDDM`, `YoutubeAccountDDM`. Проверка: списки аккаунтов загружаются, выбор сохраняется.
- [x] 4.3 Общие оболочки окон — `ModalShell`, `ModalPropertyHeader`, `GearPopover`, `DefaultSettingsGear`,
  `EncodeSettingsPanel`, `nodes/components/NodeEncodeSettings`. Проверка: окна открываются и закрываются, шестерёнка
  умолчаний, попап настроек кодирования.

## 5. Окна настроек (`*Edit`) — через `host`

- [x] 5.1 Объект `host` окна — `src/NODE_WIN/nodes/properties/host.tsx` (`WindowHost`, `nodeWinHost`,
  `useWindowHost()`). Обёртки над тем, что окна берут сейчас: путь проекта, словари типов и масок, кадр превью
  (`usePreviewCache`), проверка, превью, выбор, чтение и запись файлов, временная папка, шрифты. Список шире
  договора окна в `add-portable-plugins` — договор поправлен по нему. Проверка: `tsc`.
- [x] 5.2 `OverlayEdit/*` и `OverlaySettingsProperty`, холст `OverlayCanvas` — через `host`. Проверка: перетаскивание и
  масштаб слоя, три формата, кадр превью.
- [x] 5.3 `VideoAdjustEdit/*`, `VideoAdjustmentProperty`. Проверка: ползунки, кадр превью.
- [x] 5.4 `KeyingEdit/*`, `KeyingProperty`. Проверка: выбор цвета ключа, кадр превью.
- [x] 5.5 `TextEdit/*`, `TextEditProperty`. Проверка: правка текста, сохранение.
- [x] 5.6 `TitleEdit/*` (панели, секции, пресеты, превью), `TitleSettingsProperty`. Проверка: все секции, пресеты,
  превью титра, шрифты через `host.listFonts`.
- [x] 5.7 `ConvertEdit/*`, `ConvertProperty`. Проверка: все вкладки конвертации, кодеки, кадр превью.
- [x] 5.8 Проверка: в окнах `*Edit` нет прямых `commands.*` и сторов, только `host` (поиск по папкам).

## 6. Общие компоненты из главного окна

- [x] 6.1 Tailwind-версии в `src/NODE_WIN/shared/`: `NumInput`, `MyPopoverColor`, `myDivider`, `MarkdownView`,
  `MarkdownMiniEditor`, `RichTextEditor`, `ProjectDescriptionModal`. Логика редакторов (tiptap) — общая, меняется
  обвязка. Импорты NODE_WIN — на новые версии. Проверка: комментарии нод, описание проекта, выбор цвета работают;
  главное окно по-прежнему на своих MUI-версиях.

## 7. Билдер плагинов на Tailwind в MAIN_WIN

- [x] 7.1 Модалка «Билдер» в MAIN_WIN (dev): вкладки `plugin.json`, поля (`ui.json`), код. Превью ноды — `GenericNode`.
  Проверка: открыть существующий плагин, поменять поле, превью меняется, сохранить, собрать.
- [x] 7.2 Открытие из верхней панели главного окна прежней модалкой, без IPC и без открытия NODE_WIN. Проверка:
  кнопка в dev открывает билдер, в выпускной сборке её нет; `tsc`.
- [x] 7.3 Удалить режим `builder` из NODE_WIN и параметр `builder` из `open_node_window`; `PluginBuilderWin` и
  `PluginBuilderModal` остаются в MAIN_WIN. Решение владельца 2026-12-03: перенос не нужен, поскольку вся программа
  уже на Tailwind. Проверка: `tsc`, `cargo check`, `ui:check`; `bindings.ts` регенерирован.

## 8. Уборка и сверка

- [x] 8.1 Убрать остатки MUI и emotion из NODE_WIN, снять `ThemeWrapper` в `index.tsx`, `node-win:check` проходит.
  Проверка: команда зелёная.
- [x] 8.2 `scripts/audit-verify.mjs`: строки, завязанные на файлы NODE_WIN, сверить с новым кодом. Итог: B1 (каскад
  через `afterFlowCommit`) и E3 (TODO в `src/`) — OK; расхождения M2, M3, M6, M9, A1, B2, C3, C5 были и до переезда
  (сверено с HEAD `6a275a9`: `useCascadeValidation.ts` там уже 661 строка), к NODE_WIN не относятся.
- [x] 8.3 `ARCHITECTURE.md` и `src/NODE_WIN/CLAUDE.md`: NODE_WIN на Tailwind и `kit/ui`, билдер — модалка MAIN_WIN.
  Проверка: упоминаний MUI в описании NODE_WIN нет.
- [ ] 8.4 Сверка на реальных графах (владелец): несколько проектов, каждая нода и окно, Undo/Redo, каскад на «ромбе»,
  тестовый запуск, превью окон, сохранение, мерцание при наведении. Отдельно после возврата билдера: открыть его
  модалкой в MAIN_WIN, изменить превью, закрыть и открыть снова, сохранить и собрать плагин. Список найденного — в этот
  файл, разделом «Найдено при сверке».

## 9. Добавлено по просьбе владельца (2026-12-03)

- [x] 9.1 Вставка маски между метками в поле с метками (`ChipAutocompleteProperty`), как в `PathInput` сайта:
  - между метками узкий промежуток, под мышью он раздвигается с чертой курсора, щелчок ставит туда поле ввода;
  - стрелки ← → в пустом поле водят его между метками, Backspace снимает метку перед ним;
  - уход из поля без набора возвращает поле в конец.

  Только для полей со списком меток (`multiSelect`). Внутри нод анимации выключены, поэтому промежуток раскрывается
  сразу. Проверка: `tsc`; вставка в середину пути на реальной ноде — глазами владельца.

## Найдено при сверке

Ошибки поведения, найденные при переписывании. Их не чинили по ходу (правило «вид, а не поведение»), правятся после.

- `ServiceAccountDDM`: подсказки к пометкам учёток («сайт / локально / истёк») никогда не показывались — у обёртки
  `pointer-events: none`.
- `SimpleDDM`, режим `freeInput`: пункт «Использовать: «…»» записывает в значение буквально `'__free_input__'`, а не
  введённый текст.
- `DDMonly`: `Select` Radix падает на пункте с пустым `value` — тип файла с пустым именем сломает список.
- `SidebarList`: `{...props}` идёт раньше собственного стиля — обводка выбранной ноды из `SidebarAccordion` не
  показывается.
- `MyPopoverColor`: при закрытии таймер сбрасывается без отправки — цвет, выбранный меньше чем за 80 мс до закрытия,
  теряется.
- `TitleCanvas`: у полей W и H `onBlur` применяет и закрывает правку обоих — поле H щелчком или Tab не отредактировать.
- `ConvertPreview`: пустой эффект «Auto-switch to Result view»; `origPreview.requestFrame` не в зависимостях эффектов.
  `ConvertModal`: `handleSelectFile` без `up` в зависимостях.
- `OptionsPickerModal` (билдер): выбор не сбрасывается при повторном открытии и при переходе к другому свойству.
- `ChipAutocompleteProperty`: `useCallback` вызывается после раннего `return null`; в `AutocompletePath` все хуки — после
  раннего `return null` (нарушение правил хуков).
- `AutocompletePath`: в поле `value={chips.join('/')}`, а `onChange` его не меняет — набор текста ничего не делает.
- `AddPathPropertyButton`: `menuAnchor`, `handleOpenMenu`, `handleCloseMenu` — мёртвый код, меню не рисовалось.
- `PathNavigator`: mousedown на документе закрывает выпадашку и при клике внутри неё; работает только потому, что выбор
  папки после `await` открывает её снова.
- Подложки `fixed inset-0` внутри нод (`JsonNavigator`, `PathNavigator`): под трансформом холста `fixed` считается от
  него и покрывает холст лишь примерно.
- `ServiceAccountDDM`: старый `Snackbar` рисовался внутри ноды и из-за `transform` полотна появлялся не внизу окна.
  В новой версии сообщение в портале — это исправилось само.

## Вопросы владельцу

- Справка по нодам из главного окна (`MainTopPanel` → `DocModal`) рисует ноды компонентами NODE_WIN, а в главном окне
  Tailwind нет — справка там выглядит сломанной. Предложено: кнопка открывает справку в окне нод (тем же способом,
  что билдер).

- Числа в шестерёнке слайдера и диапазона (`NumBox`, `TcBox`) остались на `Input` со своей логикой: откат по Esc,
  границы и округление при выходе. Правило «числа — только `NumberInput`» поменяло бы поведение: Esc перестал бы
  откатывать, стрелки начали бы менять шаг. Оставить как есть или перевести?

## Workflow follow-up

- Выпуск — только вместе с `add-portable-plugins` и `use-plugin-catalog`, программа 0.4. До него — ничего в `main`.
- Перед выпуском привести `yarn.lock` (CI ставит через `yarn --frozen-lockfile`) или перевести CI на npm —
  `DEPS_UPDATE_GUIDE.md`.
