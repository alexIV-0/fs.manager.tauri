# Design: NODE_WIN на Tailwind

## Context

Зачем — proposal.md. Ограничения:

- **NODE_WIN — свой вход и свой JS-realm.** CSS, подключённый в `src/mainNode.tsx`, попадает только в это окно. Поэтому
  в NODE_WIN можно включить полный сброс стилей Tailwind (preflight), не задевая MAIN_WIN на MUI.
- **React Flow 12** со своим CSS остаётся. Правила `src/NODE_WIN/CLAUDE.md` (controlled flow, `afterFlowCommit`,
  `useUpdateNodeInternals`, без теней и анимаций в нодах) действуют и после переезда.
- **Цвета групп нод и типов данных** приходят из словарей (`colorTypes_store`) и задаются инлайн-стилем. Tailwind их не
  заменяет.
- **Сборка — Vite 6.** Tailwind 3.4 подключается через PostCSS, как на сайте.
- **Установка зависимостей в программе медленная и хрупкая** (`CLAUDE.md`: не гонять `npm install` повторно). CI
  ставит через `yarn --frozen-lockfile`, поэтому зависимости добавляются один раз и `yarn.lock` обновляется вместе с
  `package.json`.

## Goals / Non-Goals

**Goals:**
- В NODE_WIN нет MUI и emotion. Один набор элементов — `kit/ui`, тот же, что у окон плагинов.
- Поведение редактора не меняется: тот же граф, те же правки, тот же Undo/Redo, тот же каскад.
- Вид — как у элементов сайта, чтобы окно плагина выглядело одинаково в NODE_WIN и на сайте.

**Non-Goals:**
- Переделывать окна по смыслу или менять раскладку.
- Трогать MAIN_WIN, LOG_WIN, PREVIEW_WIN.

## Decisions

### 1. Одним заходом, в ветке

Переписывание идёт в своей ветке от текущей рабочей. Старый NODE_WIN работает у пользователей, пока ветка не влита.
Программа вообще не выпускается, пока не готовы все четыре части: NODE_WIN, формат v2, каталог, плагины на сайте — один
выпуск 0.4 (решение владельца 2026-12-03). `main` программы — релизная, каждый push в неё собирает выпуск, поэтому
вся работа держится в рабочей ветке до выпуска 0.4.
Новые возможности в NODE_WIN на это время не делаются. Срочные исправления делаются в обеих ветках. Решение владельца
2026-12-03.

Вливание — когда переписано всё и пройден список проверки (Migration Plan). Отката «наполовину» нет: либо старый
NODE_WIN, либо новый.

Альтернативы — переезд частями в одном окне и новое окно рядом со старым. Отвергнуты владельцем: ждать полного
переписывания проще, чем жить с двумя библиотеками.

### 2. `kit/ui` — копия элементов сайта

```
kit/ui/
  button, input, textarea, number-input, select, dialog, popover, tooltip,
  dropdown-menu, context-menu, tabs, switch, checkbox, slider, toggle-group,
  separator, scroll-area, label, badge, command (поиск-выбор), collapsible, accordion
  cn.ts (clsx + tailwind-merge)
kit/tailwind-preset.cjs   цвета через CSS-переменные, радиусы, шрифт — как tailwind.config сайта
```

- **Исходник — `innovation-hub/components/ui`,** файлы копируются и правятся только там, где сайт завязан на своё
  (`next/*`, словарь). Пакета нет: репозитории раздельные (`add-plugin-catalog`, решение 1).
- **Поля с метками** (`ChipAutocompleteProperty`, `AutocompletePath`) — свои компоненты NODE_WIN на `Popper` и `Chip`,
  MUI `Autocomplete` не используется. Отдельный элемент `chips-input` не нужен: обвязка переводится на `popover` и
  `badge`.
- **Числовые поля — `number-input`** по правилу сайта: без стрелок браузера, только цифры.

| MUI | `kit/ui` / Tailwind |
|---|---|
| `Box`, `Stack`, `Paper`, `Divider` | `div` с классами (`flex`, `gap-*`, `bg-card`, `border`), `separator` |
| `Typography` | классы текста (`text-sm`, `text-muted-foreground`) |
| `Button`, `IconButton` | `button` (варианты `ghost`, `icon`) |
| `TextField`, `InputBase`, `OutlinedInput` | `input`, `textarea`, `number-input` |
| `Select` + `MenuItem` | `select` |
| `Menu` | `dropdown-menu` |
| `Dialog*`, `Modal` | `dialog` |
| `Popover`, `Popper` + `ClickAwayListener` | `popover` |
| `Tooltip` | `tooltip` |
| `Checkbox`, `Switch`, `FormControlLabel` | `checkbox`, `switch`, `label` |
| `Slider` | `slider` |
| `Tabs`, `Tab` | `tabs` |
| `ToggleButtonGroup` | `toggle-group` |
| `Chip` | `badge` |
| `List`, `ListItemButton` | `div` / `button` с классами |
| `Collapse`, `Zoom` | `collapsible` / без анимации |

### 3. Тема

```
:root (node-win.css)
  --background --foreground --card --popover --primary --secondary --muted --accent
  --destructive --border --input --ring --radius
```

- Значения — как у сайта в тёмном скине «yuver» (`innovation-hub/app/globals.css`), один в один: окно плагина должно
  выглядеть одинаково в двух местах. Шрифт — программы (Montserrat) через `--font-body`; на сайте окно возьмёт шрифт сайта.
- Цвета групп нод и типов (`colorTypes_store`) — инлайн-стилем, как сейчас.
- `skinSite.css` удаляется. Нужные из него правила (скругления, чипы, подписи, комментарий снизу) становятся обычными
  классами компонентов.

### 4. Что переписывается и что нет

| Часть | Что делаем |
|---|---|
| `hooks/`, `utils/`, `definitions/`, логика внутри компонентов | без изменений; правка — только если она завязана на MUI (например, `sx` в вычислениях) |
| `nodes/` — ноды, свойства, `GenericProperty` | вид на `kit/ui` и классы; разводка по `controlType` та же |
| `nodes/properties/*Edit` — окна настроек | вид на `kit/ui`; холсты (`OverlayCanvas` и др.) остаются своими, меняется только обвязка |
| `layout/` — панели, диалоги | вид на `kit/ui` |
| общие компоненты из MAIN_WIN (`NumInput`, `RichTextEditor`, `Markdown*`, `ProjectDescriptionModal`, `MyPopoverColor`, `myDivider`) | Tailwind-версии в `src/NODE_WIN/shared/`; логика редакторов (tiptap) — общая, меняется только обвязка. В MAIN_WIN остаются версии на MUI |

**Окна `*Edit` при переписывании сразу отвязываются от программы.** Всё, что окно берёт у программы (кадр превью
`previewRenderFrame`, шрифты, сведения о файле), оно получает через один объект `host` с формой договора окна из
`add-portable-plugins` (`renderFrame`, `listFonts`, `probe`). Прямых `commands.*` и сторов внутри окна нет. Тогда
перенос окна в плагин потом — это перенос файла, а не второе переписывание.

**Правило для нод:** без `shadow-*`, `transition-*`, `animate-*` внутри `.react-flow__node`. Проверка
`node-win:check` ищет эти классы в `src/NODE_WIN/nodes/` и падает. Правило уже есть в `CLAUDE.md`, теперь его
держит скрипт.

### 5. Билдер в MAIN_WIN

```
MAIN_WIN: кнопка «Билдер плагинов» (dev)
  -> модалка в том же окне
  вкладки: plugin.json | поля (ui.json) | код
  превью ноды — настоящий GenericNode NODE_WIN по редактируемому ui.json
```

- Копии `NodeHeader`, `NodePreview`, `NodeResize` из билдера удаляются: превью рисуют компоненты NODE_WIN, поэтому в
  билдере нода выглядит ровно как в редакторе. Само окно NODE_WIN для этого не открывается.
- Чтение, запись и сборка плагинов — те же команды, что сейчас (`commands.*`). Меняется только интерфейс.
- Решение владельца 2026-12-03: раз вся программа переходит на Tailwind, место билдера менять не нужно. Режим
  `builder` и параметр `open_node_window` убраны; `PluginBuilderWin` остаётся в MAIN_WIN.
- Формат v2 (`node.ts`) билдер учит в `add-portable-plugins`. Здесь — перенос как есть.

### 6. Стили и сборка

- `src/NODE_WIN/node-win.css`: `@tailwind base; components; utilities` + переменные темы. Подключается в
  `src/mainNode.tsx` вместо `@/index.css` (то, что из `index.css` нужно NODE_WIN, переносится сюда).
- `tailwind.config.cjs`:
  - `content`: `src/NODE_WIN/**`, `kit/ui/**`;
  - preset: `kit/tailwind-preset.cjs`.
- PostCSS — `postcss.config.cjs` с `tailwindcss` и `autoprefixer`. Vite подхватит его сам. На файлы MAIN_WIN Tailwind
  не смотрит, поэтому их CSS не меняется.

## Почему не подходят существующие компоненты

- **MUI** — та библиотека, от которой уходим в этом окне.
- **`innovation-hub/components/ui`** нельзя импортировать: другой репозиторий и Next.js. Берётся копией в `kit/ui`.

## Risks / Trade-offs

- [За время переписывания основная ветка программы уходит вперёд] → NODE_WIN заморожен, срочные правки повторяются в
  ветке. Ветку регулярно подтягивать к основной.
- [Поведение незаметно меняется при переписывании] → Логика не трогается. Список проверки по каждой ноде и окну, плюс
  снимки старого и нового окна рядом.
- [Мерцание полотна возвращается из-за классов Tailwind в нодах] → `node-win:check` и правило в `CLAUDE.md`.
- [Холсты окон (`OverlayCanvas` и др.) завязаны на `sx` и размеры MUI] → Переносятся отдельной задачей каждый, с
  проверкой перетаскивания и превью.
- [`kit/ui` расходится с `components/ui` сайта] → Сверка глазами на пилоте окна плагина. Сверка-скрипт — «Потом».
- [Установка зависимостей ломает `node_modules`] → Одна установка через `yarn` с обновлением `yarn.lock`, без
  повторов. Если сорвётся — ручная инструкция, по `CLAUDE.md`.

## Migration Plan

1. Tailwind, PostCSS, `kit/ui`, `kit/tailwind-preset.cjs`, `node-win.css`. Пустой экран NODE_WIN на новой теме.
2. Каркас: `index.tsx`, `layout/` (верхняя и боковая панели, диалоги).
3. Ноды: `NodeShell`, `NodeHeader`, хендлы, `GenericProperty` и простые свойства.
4. Сложные свойства и окна `*Edit`, холсты.
5. Общие компоненты в `src/NODE_WIN/shared/`.
6. Билдер на Tailwind в прежней модалке MAIN_WIN, без режима билдера в NODE_WIN.
7. Удаление MUI и emotion из NODE_WIN, `node-win:check`, правки `audit-verify.mjs`.
8. Список проверки: открыть реальные графы (`options.json` нескольких проектов), каждая нода и каждое окно, Undo/Redo,
   каскад на «ромбе», тестовый запуск ноды, превью окон, сохранение. Потом вливание.

Откат: не вливать ветку; после вливания — выпуск предыдущей версии через updater.

## Open Questions

- Точные значения цветов темы. Подбираются на шаге 1 по тёмной теме программы и сайта; на устройство не влияет.
