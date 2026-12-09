# Design

## Context

Что есть и зачем — proposal.md. Ограничения подхода:

- Граф окна нод — React Flow: у ноды `type` (id плагина у v2 — то же, что `pluginId`), `data.properties[]` с `controlType` и `controlProps.value`, `data.pluginVersion` — линия. Граф «Плейграунда» — `{nodes:[{id,type,line,position,width,params,locks,disabled,title}], edges:[{id,source,sourceHandle,target,targetHandle}]}` (`innovation-hub/lib/playground/types.ts:353-391`), нода плагина — `plugin:<id>`.
- Описание ноды v2 (`node.json`) — одно для сайта и программы; id портов и полей совпадают. Отличаются только копии повторяемых входов: программа — `<порт>#n` (`repeatAddId`, `src/Utils/pluginNodeV2.ts:123`), сайт — `repeatHandle(порт, n)` (`innovation-hub/lib/plugins/node-manifest.ts:144`).
- Окно нод одно (`nodeWin`) и открывается на путь папки (`open_node_window` шлёт `update-data`, `window_commands.rs:301-325`); межоконное — только событиями Tauri.
- Токен программы живёт в Rust (`StorageClient`), renderer его не видит.

## Goals / Non-Goals

**Goals:** один формат пресета в библиотеке (граф «Плейграунда»); преобразование без потерь для нод плагинов v2; черновик без синхронизации; токен не выходит из Rust.
**Non-Goals:** перенос нод не v2; синхронизация черновиков; окно нод в формате «Плейграунда».

## Decisions

### Д1. Окно «Пресеты» — две вкладки и «Черновики»

`PresetsModal.tsx` получает вкладки «На этом компьютере» (как сейчас, `<userData>/pressets`), «Библиотека», «Черновики». Вкладка «Библиотека»: выбор библиотеки (если их несколько, `localStorage`), дерево папок (рекурсивный список с раскрытием — программные `kit/ui`, без нового общего компонента: дерево только здесь), пресеты папки: название, описание, теги по нодам, превью по ссылке сайта, «публичный» (только показ), действия «Применить», «Добавить», «Открыть черновиком». Сохранение — кнопка «В библиотеку» рядом с прежним «Сохранить» (весь граф / выделенное, как сейчас `:255-280`).

### Д2. Преобразование — чистый модуль `src/Utils/playgroundGraph.ts`

`toPlaygroundGraph(flow, descriptions)` и `fromPlaygroundGraph(graph, descriptions)`; `descriptions` — описания установленных сборок по `id@line` (их уже читает окно нод через resolver). Модуль без сторов и IPC — его гоняет проверка вне программы.

Программа → сайт:
- переносится нода, если для `type@data.pluginVersion` есть описание v2; `type: plugin:<id>`, `line`, `position`, `width`, `disabled`, своё название;
- `params` — значения полей по id без связей: тот же разбор, что `raw` в `callArgsV2` (`src/PROCESSING/runPluginV2.ts:263-334`), выносится в общую функцию `fieldValuesOf(node, description)`, чтобы запуск и экспорт читали одинаково;
- рёбра — только если обе ноды перенесены; `<порт>#n` → `repeatHandle(порт, n)`; именованные «+»-входы (`customInputs`) — по их id;
- остальное — в отчёт: `{ nodeId, title, reason: 'not-v2' | 'no-build' }`.

Сайт → программа:
- `plugin:<id>` с установленной сборкой линии → `uiNodeFromDescription` (`pluginNodeV2.ts:496`) + `applyParams(properties, params)` (`upgradeNode.ts:102`); id ноды сохраняется;
- рёбра — обратная замена копий входов; `locks` (открытые параметры «Плейграунда») не имеют смысла в программе — сохраняются в `data.playgroundLocks` и возвращаются при записи, чтобы круг не терял их;
- «Старт», «Сохранить», «Текст», «Файл», «Карточка», ноды сервисов, плагины без сборки — в отчёт.

Проверка «круг без потерь» — фикстуры в `scripts/plugin-cases/` или отдельный `scripts/playground-graph-check.mjs`, подключаемый в `plugins:check`.

### Д3. Черновик

`<app_data>/scenario-drafts/<uuid>/options/options.json` + `options/preset-source.json` (`{ scope, presetId, version, name }` или пусто для нового). Перед созданием — проверка, что путь не под корнями зеркала (`under_any`, `src-tauri/src/storage/paths.rs:100`); в данных программы это так по построению, проверка — защита от смены корня зеркала. Создание — существующими командами (`getUserDataPath`, `testAndCreateFolder`, `writeFileAtomic`), новой IPC не нужно. Открытие — `open_node_window` с путём черновика; окно нод показывает в заголовке «Черновик: <имя>». `saveFlow` пишет граф как в проект; `ensureProjectFolders` создаёт IN/OUT внутри черновика — это нормально. Список черновиков — чтение `scenario-drafts/*/options/preset-source.json`. Удаление — `deleteItem` папки.

### Д4. Клиент API — Rust, токен не выходит

`StorageClient`: `presets_scopes`, `presets_list(scope)`, `presets_get(id)`, `presets_create(body)`, `presets_version(id, body)`, `presets_patch(id, body)` по `/api/storage/v1/presets/**` (сайт `add-preset-library`, design Д8). IPC-команды `storage_presets_*` в `src-tauri/src/commands/storage_commands.rs` (или отдельный `preset_commands.rs`), регистрация в `lib.rs`, `cargo test export_bindings` → `src/bindings.ts`. Ответы — как есть JSON (`serde_json::Value`), разбор типов — в TS (`src/Utils/presetApi.ts`), чтобы договор жил в одном месте с преобразованием.

### Д5. Учётки

В пресете сайта учётки — карта «сервис → учётка сайта или команды» (`assertPresetAccounts`, `innovation-hub/lib/playground/accounts.ts`), а не метки сейфа программы (уточнено при реализации 2026-12-09: метку локальной учётки сайт не знает). Поэтому:
- новая версия пресета несёт учётки, которые у пресета уже есть (`presetGet` перед записью);
- новый пресет из программы — без учёток (`{}`), учётку выбирают в «Плейграунде»;
- отказ `invalid-account` окно показывает словами (`presetProblemText`).
При чтении учётки пресета программе не нужны: поля `services:<слаг>` нод несут свои метки, ключ по метке выдаёт сайт (`add-plugin-service-calls`).

### Д6. Формат файла

`src/Utils/presetFile.ts` — копия разбора и записи `yuver-preset` v1 сайта (`innovation-hub/lib/playground/preset-file.ts`, сайт design Д6), договор: правка — в обоих местах. Экспорт из программы: граф окна нод → `toPlaygroundGraph` → файл, без учёток и путей машины (поля `path`/`saveTo` с абсолютными путями очищаются). Импорт: файл → `fromPlaygroundGraph` → «Применить»/«Добавить» или «Открыть черновиком».

## Risks / Trade-offs

- [Граф, собранный на машине, почти весь из нод не v2] → отчёт до сохранения (спека «Преобразование графа и отчёт»); перевод оставшихся плагинов на v2 идёт своим ходом (`move-plugins-to-v2`).
- [На машине не установлена нужная линия] → нода в отчёте; плагины ставятся из набора сайта (`use-plugin-catalog`), после проверки набора — открыть пресет снова.
- [Черновики копятся] → список с удалением; автоуборка — «Потом».
- [Абсолютные пути машины в полях `path`/`saveTo`] → при записи в библиотеку и в файл очищаются, отчёт называет поле.

## Migration Plan

Миграций данных нет. Выпуск — вместе с сайтовой частью (машинный API должен быть на сайте); без него вкладка «Библиотека» показывает «сайт не поддерживает пресеты» (ответ 404 на `/presets/scopes`).
