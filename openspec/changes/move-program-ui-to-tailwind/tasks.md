# Tasks

Проверка во всех группах: `npx tsc --noEmit` и `npx tsc --noEmit -p plugins-dev/tsconfig.json` без ошибок. Вид — глазами
владельца в `npm run tauri:dev`.

## 1. Основа

- [x] 1.1 `src/ui-theme.css` — общая тема всех окон: Tailwind, переменные, `* { border-color }`, шрифт.
  Подключить в четырёх входах. `node-win.css` — только правило нод. `tailwind.config.cjs`: content — весь `src/`.
  Проверка: `vite build` собирается, стили Tailwind есть во всех окнах.
- [x] 1.2 `src/Utils/uiScale.ts` — чтение и запись `localStorage['ui-scale']`, применение к `<html>`, подписка на
  `storage`; вызов во всех входах. Проверка: `tsc`.
- [x] 1.3 Общие компоненты: `src/NODE_WIN/shared/*` → `src/components/*` поверх MUI-оригиналов, `MyPopoverColor` и
  `myDivider` → `src/components/`; импорты NODE_WIN и главного окна переключены; `src/NODE_WIN/shared/` удалён.
  Проверка: `tsc`.
- [x] 1.4 `ui:check` — проверка MUI по всей программе (`node-win:check` — псевдоним). Проверка: скрипт называет
  оставшиеся файлы с MUI.

## 2. Главное окно

- [x] 2.1 Каркас и файловый менеджер: `AppMain`, `MainTopPanel`, строки статуса, `FileExplorerColumn/*`. Проверка: колонки,
  контекстное меню, выбор и перетаскивание файлов.
- [x] 2.2 Колонки папок и проектов, поиск проектов: `MainFolderColumn/*`, `ProjectFolderColumn/*`, `ProjectSearch/*`.
  Проверка: списки, статистика проекта, поиск.
- [x] 2.3 Хранилище: `Storage/*`, `options/tabs/TabStorage`, `options/SettingsSyncRow`. Проверка: статус синхронизации,
  онлайн-папки, выбор при конфликте.
- [x] 2.4 Настройки и плагины: `options/*` (вкладки, плагины, обновления, зависимости). Проверка: все вкладки,
  установка плагина, проверка обновлений.
- [x] 2.5 Обёртки `Universal/*` на kit/ui с теми же props; MUI-копии полей с метками удалены, `MyAutocomplete` — на общих.
  Проверка: поля с метками в настройках.
- [x] 2.6 Раздел «Вид» в настройках: ползунки шрифта, скруглений, отступов и «Сбросить» через `uiScale`. Проверка: все
  окна меняются сразу, значения переживают перезапуск.

## 3. Окна логов и превью

- [x] 3.1 Окно логов (`LOG_WIN/*`) на kit/ui. Проверка: живой журнал, архив, группы, шаги.
- [x] 3.2 Окно превью — hex-цвета в токены. Проверка: превью видео и звука.

## 4. Уборка

- [x] 4.1 `text-[Npx]` → `rem` по `src/` (скрипт): 209 мест в 58 файлах. Проверка: поиск `text-\[\d+px\]` пуст, `tsc`.
- [x] 4.2 Удалить `src/theme/`, `@mui/material`, `@emotion/react`, `@emotion/styled` из зависимостей (одна установка).
  Проверка: `ui:check` чистый, `vite build` проходит.
- [x] 4.3 `ARCHITECTURE.md`, `CLAUDE.md`: интерфейс программы на kit/ui, настройка вида. Проверка: упоминаний MUI как
  текущей библиотеки нет.
- [ ] 4.4 Сверка владельцем вместе с NODE_WIN (`move-node-win-to-tailwind`, 8.4).

## Найдено при сверке

Ошибки поведения, найденные при переписывании (не чинили — «вид, а не поведение»):

- **Потеря главных папок** — `MainFolderColumn.handleDragEnd`: при сортировке А–Я / Я–А и непустом фильтре перетаскивание
  записывает в `mainFolderArr` только отфильтрованные папки, остальные пропадают из стора. Чинить первым.
- `CurentProjectFolder.handleDragEnd`: Shift читается из события начала перетаскивания, а не отпускания.
- «on/off all» в обеих колонках: `onOffVal` локальный, всегда стартует с `true` — первое нажатие всегда выключает.
- Мёртвый код: `MainFolderColumn` — `handleFolderClick`, `activeFolderId`, `scrollToFolderId`; `FolderItem` — props
  `onClick`, `onRemove`, `onRestart`.

- `StorageInfoModal` нигде не подключён (мёртвый код); в `toggle` загрузка зовётся внутри функции-обновления
  `setExpanded` — в StrictMode дважды.
- «Локальные копии»: ошибка удаления копии заменяет всю вкладку текстом ошибки и не сбрасывается успешной `load()`.
- Модалка синхронизации: строка-уведомление не сбрасывается между вкладками и открытиями.
- `pickMirror`: исключение `unwrap` не перехватывается.
- Предел зеркала (`TabStorage`): раньше принимал `1.5` и `-1`, а в Rust поле `u32` — сохранение молча не проходило.
  Теперь `NumberInput`, только целые от 0 (это уже исправлено переездом).

- `LogApp.onItemEnd`: блок с `window.templates.getErrors()` мёртвый (функция всегда отдаёт `[]`); если оживить —
  ошибки будут копиться без отсечения повторов.
- `ItemAccordion` в `React.memo` не работает (`ProjectGroup` каждый раз даёт новую стрелку `onToggle`). Чинить
  осторожно: `LogApp` меняет группы на месте, рабочий `memo` перестанет показывать новые логи.

- **Настройки TG-сервера теряются при закрытии окна настроек** — `TgServerSection.save` пишет через
  `commands.appSettingsPatch` мимо `appSettings_client`, а `commitAndClose` перезаписывает файл черновиком со старым
  `tgServer`. Чинить вместе с потерей главных папок. Там же: IPC внутри функции `setState` (в StrictMode дважды) и
  запись на каждую клавишу.
- `DepsDownloadPanel` подписывается через `listen` из `@tauri-apps/api/event` в обход `src/Utils/tauri-api.ts`
  (CLAUDE.md запрещает).
- `TabMain`: мёртвая логика без интерфейса (`newTypeName`, `addNewType`, `deleteType`, `mergedTypes`, `execPaths`,
  `rescanColorTypes`), а `programPathsGet` всё равно зовётся при каждом открытии вкладки.
- `FileFolderContextMenu` вешает слушатели на `document` в каждой строке колонки (сотни); `ColumnFolderView` — вероятно
  мёртвая ветка HTML5 `onDrop` с `console.log` на каждом событии.
- Имя в `CustomSettinsElement` (`EditableName`, как и прежний `MyTypography`) не обновляется, если поменялось извне.

**Изменение из-за переезда — поправлено:** флажок Radix — кнопка, а не `<input>`; в Windows щелчок оставлял на нём
фокус, и Enter в колонке проектов открыл бы переименование. `useKeyboardShortcut` теперь молчит при фокусе на флажке и в
меню и списках Radix (`role` menu/listbox), вместо мёртвых классов MUI.
