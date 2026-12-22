# Tasks

## 1. Подписи и тип маски

- [x] 1.1 `kit/utils/masks.ts`: `MaskDef<A = ReplacerArgs>`, обязательное `en: { desc, short }` у всех масок,
  `maskHintOf(token, lang = 'ru')` (D1, D2); шапка — про копию на сайте (D4). Проверка: `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`; подсказки в полях путей `NODE_WIN` — прежние русские
  (чтение `ChipAutocompleteProperty`/`useResolveOptions`: язык по умолчанию `ru`).
- [x] 1.2 `scripts/gen-masks-doc.mjs --check` сообщает о маске без `en`; таблица `ui.md` не меняется.
  Проверка: `npm run masks:docs -- --check` зелёный; временно убранное `en` у одной маски — красный.

## 2. Движок

- [x] 2.1 `kit/utils/formatNameByPattern.ts`: `applyMasks` и `findUnknownTokensIn` (D3), `formatNameByPattern` и
  `findUnknownTokens` — обёртки. Проверка: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check --manifest-path src-tauri/Cargo.toml` (Rust не задет — должно быть чисто).
- [x] 2.2 Сверка «было — стало»: временный скрипт (esbuild, как `gen-masks-doc`) прогоняет старую и новую
  `formatNameByPattern` на наборе строк — все маски реестра, алиасы (в том числе значение алиаса с масками),
  `$random()`/`$random(N)` (сравнение длины), префиксы (`$YYYYMM`), незнакомые с `strict` и без, пустой
  `description`. Проверка: расхождений нет; скрипт после сверки удалён, итог записан здесь.
  Итог (2026-12-21): 420 случаев — все токены реестра (с `docTokens`), путь витка с `$random(3)`, алиас со
  значением-маской, `$foo`/`$foobar`/`$foob`, `$random`/`$random()`/`$random(5)`/`$random(0)`, префиксы
  (`$YYYYMM`, `$DDx`, `$mmss`), незнакомая с `strict` и без (и текст предупреждения), пустой и отсутствующий
  `description`, папка с точкой в имени, `$5`/`$$$`, момент на стыке года по Москве; `findUnknownTokens` — те
  же. `nanoid` в сверке заменён предсказуемым (длина видна). Расхождений нет. Новое — своя маска
  (`$symbol_$YYYY` → `BTCUSDT_2027`), `keep`/`empty`/`error`, `randomDefault`, список без `random` — как в спеке.
- [x] 2.3 `CLAUDE.md`, таблица «Дублированные источники истины» — строка про копию на сайте (D4).
  Проверка: строка есть, путь и команда проверки верны.

## Workflow follow-up

- Связанное изменение сайта — `innovation-hub/openspec/changes/names-by-mask` (группа 1 там — это изменение;
  копия на сайте — их задача 2.1, после этого изменения).
