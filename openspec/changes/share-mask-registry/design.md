# Design: реестр масок — общий с сайтом

## Context

Зачем — см. proposal.md. Важное для решения:

- `MASKS` (`kit/utils/masks.ts`) читают `NODE_WIN` (подсказки), `MAIN_WIN` (тултип `PluginBuilder`),
  `scripts/gen-masks-doc.mjs` (таблица `ui.md`, только `desc`) и `formatNameByPattern` (через `RESOLVERS`).
- `formatNameByPattern` бандлится в каждый плагин своей копией; значения времени едут в `description`
  (`stampedAt`, `tzOffsetMin`, `tz`), а не через модульные переменные.
- Сайт будет держать побайтные копии `masks.ts`, `formatNameByPattern.ts`, `timeStamp.ts`, `fileName.ts`,
  `path.ts` (изменение сайта `names-by-mask`, D8) — импорты в них относительные, набор переносится как есть.
  Тестраннера у фронта программы нет; проверка — `tsc` и `masks:docs`.

## Goals / Non-Goals

**Goals:** английские подписи в реестре; движок над переданным списком масок; тип маски с контекстом
вызывающего; программа и плагины ведут себя как раньше.

**Non-Goals:** новые маски, смена подстановки и подписей, английский интерфейс программы, Rust.

## Decisions

### D1. Английские подписи — полем маски

`MaskDef` получает `en: { desc: string; short: string }` (обязательное). `maskHintOf(token, lang: 'ru' | 'en'
= 'ru')`: для `ru` — прежние `short`/`desc`, для `en` — из `en`. Карта подсказок строится по обоим языкам один раз.
`gen-masks-doc.mjs --check` дополнительно сообщает о маске без `en` (таблица `ui.md` по-прежнему по-русски).

*Альтернатива:* английские подписи таблицей на сайте. Отказ: подписи одной маски снова в двух местах.

### D2. Тип маски по контексту

`MaskDef<A = ReplacerArgs>` — `resolve?: (args: A) => unknown`. `MASKS: MaskDef[]` (с умолчанием) не меняется
для существующих читателей. Сайт описывает свои маски как `MaskDef<SiteArgs>`, где `SiteArgs` расширяет
`ReplacerArgs` (общие маски получают тот же объект).

### D3. Движок над списком масок

В `formatNameByPattern.ts`:

```ts
type UnknownMode = 'keep' | 'empty' | 'error'
applyMasks<A extends ReplacerArgs>(text: string, defs: readonly MaskDef<A>[], args: A,
  options?: { strict?: boolean; unknown?: UnknownMode; aliases?: Record<string, string>; randomDefault?: number }): string
findUnknownTokensIn(text, defs, aliases?): string[]
```

Алгоритм переносится без изменений: проверка нераскрытых до подстановки → алиасы (длинные раньше) →
`$random(N)` (по умолчанию `randomDefault`, 10) → маски из `defs` (длинные ключи раньше, совпадение по
префиксу, как сейчас). `unknown`: `keep` — как сейчас без `strict` (предупреждение в консоль, текст
остаётся), `empty` — незнакомый `$токен` убирается, `error` — бросает, как сейчас `strict`. `strict: true`
по-прежнему значит `error`.

Уточнено при реализации: `$random` подставляется и считается известным, только если маска `random` есть
в переданном списке (у `MASKS` — есть, поведение программы то же); ключ, встретившийся в списке дважды,
берётся первым — своя маска перекрывает общую, только если стоит раньше.

`formatNameByPattern({ string, description, file, strict })` = `applyMasks(string, MASKS, { description, file },
{ strict, aliases: description?.pathAliases })`; `findUnknownTokens` — обёртка над `findUnknownTokensIn`
с `MASKS`. `RESOLVERS` и прочие экспорты остаются для существующих читателей.

*Альтернатива:* сайт вызывает `formatNameByPattern` после своей подстановки. Отказ: проверка нераскрытых
ругалась бы на маски сайта, а длинные маски сайта и общие не сортировались бы вместе.

### D4. Шапка реестра и таблица дублей

В шапке `kit/utils/masks.ts` к списку «отсюда выводится» добавляется «копия на сайте (`innovation-hub/lib/kit/
utils/`, проверка `plugins:check` сайта)». В `CLAUDE.md`, таблица «Дублированные источники истины», —
строка «`kit/utils/masks.ts`, `formatNameByPattern.ts`, `timeStamp.ts`, `fileName.ts`, `path.ts` → копия на
сайте → `npm run plugins:check` в `innovation-hub`».

## Risks / Trade-offs

- [Перенос алгоритма меняет имена] → тела функций переносятся без правок логики; сверка на наборе строк из
  реальных пайплайнов до и после (временный скрипт через esbuild, как `gen-masks-doc`), результат — в tasks.
- [Плагины со старой копией] → поведение то же, пересборка не нужна.
- [Сайт копирует незавершённую правку] → копировать только после выката этого изменения в ветку программы.

## Migration Plan

Без миграций. Порядок: это изменение в ветке программы → копия на сайте (`names-by-mask` 2.1). Откат — прежние
файлы; копия на сайте откатывается вместе.
