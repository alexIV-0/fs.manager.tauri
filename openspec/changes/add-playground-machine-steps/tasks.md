# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-playground-machine-steps`. Формат нагрузки — design Д2
там; до выпуска этой версии сайт держит машинные ноды под выключателем.

## 1. Общая обвязка задачи

- [x] 1.1 Вынести из `runTask.ts` в функции каталога `remoteWorker/` без изменения поведения: каталог проекта и путь в зеркале с повтором раскладки, продление аренды по шагу, ожидание заливки, логические пути. Проверка: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`; живой прогон задачи конвейера в режиме воркера даёт прежний результат.
  - Сделано (2026-12-08): `remoteWorker/taskFrame.ts` — каталог проекта, путь в зеркале с повтором раскладки, продление аренды, ожидание заливки, логические пути, удержание набора; `runTask.ts` на них без изменения поведения. Проверено: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`. Не проверено: живой прогон задачи конвейера в режиме воркера — вместе с 3.2.
- [x] 1.2 Ядро `runPluginContract` в `runPluginV2.ts` (design Д3); `runPluginV2` зовёт его. Проверка: `npm run plugins:check` (случаи v2 без изменений), `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 2. Ветка «Плейграунда»

- [x] 2.1 Разбор нагрузки `kind: "playground"` (типы шага и входов по design Д2 сайта), ветвление в `runTask`, неизвестный вид — ошибка. Проверка: проверочный сценарий на подставной нагрузке — задача без `kind` идёт старым путём, `kind: "x"` — ошибка «неизвестный вид задачи»; `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.
- [x] 2.2 Проверка набора: каждая пара «плагин + линия» через `pluginResolve` с номером набора задачи, годится только `pinned`/`current` (design Д2). Проверка: сценарий — линия есть → шаг идёт; линии нет → ошибка «в наборе N нет …» без запуска шагов; `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.
- [x] 2.3 `runPlaygroundTask.ts`: входы (`file` → зеркало + `ensureLocalStrict`, `text`, `step`), шаги по порядку через `runPluginContract`, пулы полосы `worker`, папка выхода (`upload` → папка запуска в зеркале, иначе временная папка задачи), текстовые выходы файлами, проект «Плейграунд» в охват синхронизации. Проверка: сценарий с двумя шагами `fileInfo` → `txt2string` на локальных файлах даёт `outFilesByNode` только по шагу с `upload`; `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.
  - Сделано (2026-12-08): `runPlaygroundTask.ts` + чистый `playgroundTask.ts`; файл выхода шага с `upload` — прямо в папку запуска (`MachineStep.outputDir`), выход вне неё — копией, текст — файлом `<nodeId>.txt`/`.json`. Проект — в колонки и охват (`showTaskInColumns`, как у конвейера). Проверено случаем `scripts/plugin-cases/playground-task.mjs` на настоящих сборках с подменённым ctx; живого зеркала и пулов — нет (3.1).
- [x] 2.4 Отчёты шагов по `nodeId` и ход `ctx.progress`, ошибка шага останавливает цепочку, поле `services:<слаг>` — ошибка до запуска. Проверка: сценарий — упавший первый шаг, второй не запускается, текст ошибки плагина в сдаче; `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 3. Живая проверка с сайтом

- [ ] 3.1 Машина в режиме воркера с локальным сайтом (:3000, `playgroundMachineSteps` включён): «Старт (видео) → keyingFFmpeg → overlayAndOffset → Сохранить» отладкой и боевым запуском. Проверка: в отладке на сайте миниатюры у обеих нод, в боевом — только итог; удержание набора снимается после сдачи (Настройки → Plugins: пометки «держит задача» нет).
- [ ] 3.2 Задача конвейера на той же машине после изменений. Проверка: обработка проекта с `IN` идёт как раньше.
- [ ] 3.3 Версия программы с этим изменением сообщена для `PLAYGROUND_TASK_MIN_APP` сайта (задача 5.1 там).

## Workflow follow-up

- Архивировать перед влитием в `main`, когда все задачи выполнены; спека `remote-worker` уходит в `openspec/specs/`.
