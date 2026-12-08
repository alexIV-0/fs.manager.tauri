# Tasks

Зависит от сайта: `innovation-hub/openspec/changes/add-preset-library` группы 6 (формат файла) и 7 (машинный API).

## 1. Преобразование графа

- [ ] 1.1 Вынести разбор значений полей из `callArgsV2` в `fieldValuesOf(node, description)` (`src/PROCESSING/runPluginV2.ts`), запуск переходит на неё. Проверка: `npm run plugins:check` без новых ошибок, `npx tsc --noEmit`.
- [ ] 1.2 `src/Utils/playgroundGraph.ts`: `toPlaygroundGraph` / `fromPlaygroundGraph` с отчётом непереносимых, заменой копий повторяемых входов, сохранением `locks` (design Д2). Проверка: `scripts/playground-graph-check.mjs` в составе `npm run plugins:check` — круг без потерь на нодах v2 с копиями входов и `customInputs`, смешанный граф даёт отчёт; `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 2. Клиент API пресетов

- [ ] 2.1 Методы `StorageClient` для `/api/storage/v1/presets/**` (`src-tauri/src/storage/client.rs`) и IPC-команды `storage_presets_*`, регистрация в `lib.rs`. Проверка: `cargo check`, юнит-тест разбора ответа на образце JSON в `cargo test`.
- [ ] 2.2 Регенерация `src/bindings.ts` (`cargo test export_bindings`) и `src/Utils/presetApi.ts` (типы ответа). Проверка: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 3. Окно «Пресеты»: вкладка «Библиотека»

- [ ] 3.1 Вкладки «На этом компьютере» / «Библиотека» / «Черновики» в `PresetsModal.tsx`; выбор библиотеки, дерево папок, список пресетов, «Применить», «Добавить» через `fromPlaygroundGraph` с показом отчёта; состояние «нет связи с сайтом». Проверка: `npx tsc --noEmit`, `npm run ui:check`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`; ручной сценарий на dev-сайте с токеном команды.
- [ ] 3.2 «В библиотеку» (весь граф / выделенное): выбор библиотеки, папки, название, описание, «публичный»; новая версия источника черновика; отчёт до отправки; ошибка `invalid-account` с нодами. Проверка: `npx tsc --noEmit`, `npm run ui:check`, `cargo check`; ручное сохранение и появление версии в «Плейграунде» dev-сайта.

## 4. Черновики

- [ ] 4.1 Создание черновика `<app_data>/scenario-drafts/<id>/` с `preset-source.json`, проверка «не под зеркалом», открытие окна нод на нём, «Черновик: <имя>» в заголовке, список и удаление (design Д3). Проверка: `npx tsc --noEmit`, `cargo check`; ручной сценарий: открыть пресет черновиком, Play, сохранить — в облаке (`/api/storage/v1` журнал) ничего не появилось.

## 5. Обмен файлом

- [ ] 5.1 `src/Utils/presetFile.ts` (копия формата `yuver-preset` v1 сайта), импорт/экспорт общего формата в окне «Пресеты» наравне с файлами React Flow; очистка абсолютных путей и учёток при экспорте. Проверка: случаи в `scripts/playground-graph-check.mjs` (файл сайта открывается, файл программы проходит разбор сайта — общие фикстуры), `npx tsc --noEmit`, `cargo check`.
- [ ] 5.2 Описание пресетов библиотеки и черновиков в `ARCHITECTURE.md` (раздел окна нод) и в справке программы, если раздел пресетов там есть. Проверка: ссылки на модули и договор сайта в тексте.

## 6. Интеграция

- [ ] 6.1 Сквозной ручной прогон с dev-сайтом: граф из нод v2 → «В библиотеку» → в «Плейграунде» пресет виден и применяется → правка на сайте новой версией → «Открыть черновиком» в программе → граф совпадает. Проверка: все шаги проходят; `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check` зелёные.

## Workflow follow-up

- Выпуск программы с этим изменением — после выкатки сайтовой части (машинный API).
