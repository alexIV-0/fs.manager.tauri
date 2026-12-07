# Tasks

Проверка: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `npm run plugins:check`,
`npm run plug:release:test`. `cargo check` не нужен: Rust не меняется.

## 1. Договор

- [x] 1.1 `kit/plugin/contract.ts`: `NodePort.ref`, `SiteContext.files.label`, `NodeField.fromFile`,
  `NodeField.inlineBefore`, `FieldOption.countLabel`; копия `innovation-hub/lib/plugins/contract.ts` побайтно (`cmp`).
- [x] 1.2 `src/PluginAPI/machineContext.ts`: `files.label` → `null`.
- [x] 1.3 `plugins-dev/_packScripts/v2-format.js`: новые ключи разрешены и проверены. `ref` — только у входов;
  `fromFile` — только у `text` с `input`; `inlineBefore` — id существующего поля, не само поле, без цепочек;
  `countLabel` — `{ one, many }` с непустыми подписями. Плюс тесты сборки
  (`_packScripts/plugin-node-format.test.mjs`, идут в `plug:release:test`).

## 2. Плагин `elementFromArray` 0.3

- [x] 2.1 `plugin.json` → `0.3`; сборка `distr-plugins/elementFromArray@0.2` остаётся на месте.
- [x] 2.2 `node.ts`:
  - вход `inputFile` с `ref`;
  - поля `fileType`, `textInFName` (`text`, `input`, `fromFile`), `excludeText`, `ddm` (+ `Shuffle`, `countLabel` у
    `Random`), `count` (`inlineBefore: 'ddm'`, `showIf` по `Random`);
  - `upgrade` с 0.1 и 0.2.
- [x] 2.3 `run.ts`: фильтр по виду (расширение), по тексту (подпись + имя), выбор. Без `ctx.files.kind` и чтения файлов.
- [x] 2.4 `scripts/plugin-cases/elementFromArray.mjs`:
  - все режимы;
  - `count` и `Shuffle`;
  - подпись через `ctx.files.label`;
  - `upgrade` с 0.1 и 0.2;
  - 0.3 не читает файлы.

## 3. Программа (NODE_WIN и исполнение)

- [x] 3.1 `src/Utils/pluginNodeV2.ts`: связь в поле `fromFile` принимает файлы; `inlineBefore` и `countLabel` в
  NODE_WIN.
- [x] 3.2 `src/PROCESSING/runPluginV2.ts`: связь-файл в поле `fromFile` → имя без расширения до `run`.
- [x] 3.3 «Обновить» на старой линии: связь со входа, которого нет в новой линии, переходит на поле со связью с тем же id.
  Перенос связей по id (`transferEdges`) так и работал: хендл поля — его id; закреплено проверкой в случае плагина.
- [x] 3.4 `scripts/plugin-cases/_harness.mjs`: `files.label` в подменённых ctx.

## 4. Проверка у владельца

- [ ] 4.1 NODE_WIN: старый граф с «Выбор из списка» 0.2 → «Обновить» → 0.3; связи на месте; «3 Случайных» отдаёт три.
- [ ] 4.2 «Плейграунд»: то же на сайте; см. `innovation-hub/openspec/changes/plugin-list-by-reference`.
