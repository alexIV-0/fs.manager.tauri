# Tasks

Сторона программы (этап 2А, сделано 2026-12-22): плагин `chart` (`plugins-dev/chart/`, линия `0.2`), его проверки и
заметка в `add-scene-widgets`. Сайт — этап 2Б, `innovation-hub/openspec/changes/add-chart-title-layout` (после
просмотра владельцем этапа 2А). Образец — эфир Den Classic Live (`den_live.html`; числа — design «Context»). Решения —
design Д1–Д8. Договор (`kit/plugin/contract.ts`), `kit/`, Rust и окна — без изменений; новых IPC-команд нет.

## 1. Поля стиля, шаблоны, пресет

- [x] 1.1 `style.ts`: `titleLayout` (`row` / `stack`, умолчание `row`, показывается при включённом заголовке) и поля
  строк столбика с `showIf` «столбиком»: `titleShowPair`; `titleSubShow`, `titleSubText` (`{fullname} · {interval}`),
  `titleSubUpper`, `titleSubFont`, `titleSubSize`, `titleSubColor`; `titlePriceFont`, `titlePriceSize`,
  `titlePriceColorBy` (`tick` / `candle` / `custom`), `titlePriceColor` (только при `custom`); `titleChangeBasis`
  (`24h` / `window`), `titleChangeLabel`, `titleChangeAbs`, `titleChangePct`, `titleChangeFont`, `titleChangeSize`,
  `titleChangeColor` (design Д1). Первой строкой — общие с строкой `titleText`, `titleFont`, `titleSize`, `titleColor`;
  показы — `titleShowPrice`, `titleShowChange` (ярлык «Изменение»). Порядок прежних полей не меняется.
  `needsChange24`, `needsTick`. Проверка: случай `chartTitle.mjs` — состав полей при `row` (прежние девять +
  «Раскладка») и при `stack`; `chart.mjs` 5.1 и 9.4 без правок.
- [x] 1.2 `{fullname}`: `names.ts` — словарь ru / en (валюты, металлы, стейблкоины, главные монеты; незнакомый код —
  код), пара из названия / символа / слитного кода (список валют котировки — общий с `sources/common.ts`), источник без
  пар — название источника; `texts.ts` — переменная в `fillTemplate`, `templateVars`, подсказка полей (design Д3).
  Проверка: случай `chartTitle.mjs` (c) — «BITCOIN · TETHER · 1M», (f) — «ДОЛЛАР США / РУБЛЬ · 1M».
- [x] 1.3 Пресет «Den 3D» — `titleLayout: 'stack'` с числами образца (46 / 15 / 64 / 19 px, Inter Tight и JetBrains
  Mono, #EEF2F6 / #7D8796, цвет по тику, «24h», оба числа), подпись выключена; остальные пресеты — без поля (design
  Д7). Проверка: `chartTitle.mjs` — числа пресета, остальные `row`; `world3d.mjs` 4.1 без правок.
- [x] 1.4 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 2. Рисование заголовка

- [x] 2.1 `render/title.ts`: `drawTitle(ctx, s, L, info)` — обе раскладки, рамка нарисованного (`Rect | null`);
  «в строку» — прежний код без изменений (`drawTitleRow`), «столбиком» — `drawTitleStack`: строки по галочкам,
  отступы образца в долях размера строки (8/15, 18/64, 10/19), высоты 1 и 1,25, выравнивание `titleAlign` каждой
  строки, заглавные, разрядка 0,04 em (`letterSpacing`, где холст умеет), строка изменения «подпись + числа цветом
  знака» (design Д2). `render/labels.ts` — без `drawTitle` (перенесён). Проверка: `chartTitle.mjs` (a) — вызовы
  «в строку» равны эталону сборки 305dee0; (c) — шрифты, цвета, середины строк.
- [x] 2.2 `render/layout.ts`: высота строки заголовка — `titleRowHeight` (в строку — 1,5 размера, столбиком — сумма
  строк с отступами); `render/index.ts` — `ChartModel` с `subtitle`, `change24`, `tickUp`; элементы кадра — прежний
  список id, заголовок — один `title` (design Д2). Проверка: `chartTitle.mjs` — рамка блока 55,68 / 47,52 / 188,5,
  элемент один; `chart.mjs` 9.1–9.3 (элементы) без правок.
- [x] 2.3 3D-вид: `view3d.ts` — `View3dInput` с `subtitle`, `change24`, `tickUp`, тот же `drawTitle` (design Д6).
  Проверка: `chartTitle.mjs` (e) — заголовок 3D-кадра равен плоскому.
- [x] 2.4 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 3. Данные строк: изменение за 24 ч и тик

- [x] 3.1 `market/change24.ts` — чистый расчёт: `open24hAt`, `previousDayClose` (база `day`, торговый день по
  Москве), `changeFrom`, `change24At`, `signedChange` (знак всегда, знаки цены), `signedPercent` (два знака) (design
  Д4; куда положено — заметка в `add-scene-widgets` tasks.md 3 и design.md Д7). Проверка: `chartTitle.mjs` (c), (d),
  (f).
- [x] 3.2 `change24-feed.ts`: ролик — часовые свечи за `[from − 25 ч, to]` (Мосбиржа + 4 дня) одной загрузкой,
  `update` ждёт до первого кадра; живой — тикер источника раз в 60 с или часовые свечи за 26 ч (+ 4 дня) раз в
  10 минут; загрузка только при показанной строке (`needsChange24`); неудача — пустой ряд и журнал один раз; истории
  меньше суток — журнал один раз (design Д4). Проверка: `chartTitle.mjs` (b) — тикер спрошен, истории нет; (c) — одна
  загрузка `[from − 25 ч, to]`; (d) — 500, молодой рынок, «от начала окна»; (a) — ноль запросов.
- [x] 3.3 `ticker24h` у источников: Binance (`ticker/24hr?symbol=`, `openPrice`), Bybit (`market/tickers?symbol=`,
  `prevPrice24h`), OKX (`market/ticker?instId=`, `open24h`), Coinbase (`products/<id>/stats`, `open`); формы ответов
  сверены с живыми ответами 2026-12-22 (`sources/types.ts` — описание). Проверка: `chartTitle.mjs` (f) — три
  источника дают «24h +350.00 (+0.35%)» от записи ответа.
- [x] 3.4 Тик: `market/tick.ts` — `tickDirection`, `tickUpAt` (ролик: `t` против `t − 1/60 с`); `live.ts` —
  `LiveFeed.tickUp` (после каждого обновления, новая свеча — с закрытием прежней, до первого тика `null`) (design
  Д5). Проверка: `chartTitle.mjs` (b) — свеча / вверх / вниз / та же цена; (c) — вверх и вниз в ролике.
- [x] 3.5 `layer.ts`: подзаголовок по шаблону; `prepareTitleData` в `update` (ролик ждёт загрузку, живой — опрос;
  смена инструмента / режима / периода — заново, смена стиля — нет); `titleData` кадра (время цены: ролик — открытие
  последней видимой свечи плюс доля формирования, живой — `frame.now`); расчёт только когда стиль показывает строки;
  `change24.dispose()`; шапка файла. Проверка: `chartTitle.mjs` целиком; `chart.mjs` 5.4 (стиль не открывает второе
  соединение и не перезапрашивает историю) без правок.
- [x] 3.6 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 4. Проверки

- [x] 4.1 Случай `scripts/plugin-cases/chartTitle.mjs` (design Д8): (a) «в строку» — эталон сборки 305dee0 (тот же
  вход, старая и новая сборки — вызовы совпадают); (b) «столбиком», живой — тик вверх / вниз; (c) «столбиком», ролик —
  два кадра, два прогона (второй — кадры в обратном порядке) совпадают; (d) без данных 24 ч — 500, молодой рынок,
  «от начала окна»; (e) 3D-вид; (f) Bybit / OKX / Coinbase и Мосбиржа. Отдельный запуск печатает таблицы строк
  (текст, шрифт, цвет, место). Проверка: `node scripts/plugin-cases/chartTitle.mjs` — 41 сверка, два запуска
  одинаковы.
- [x] 4.2 Проверка изменения: `npm run plug:build chart`, `npm run plugins:check` (7983 сверки: 7929 прежних, 41 новая — этот случай, 13 — параллельная правка случая `streamScene.mjs` другим агентом в этом же дереве;
  прежние без правок), `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.
- [ ] 4.3 Просмотр владельца в программе и на сайте (по новой сборке `chart@0.2`): «Den 3D» в эфире и в «Графиках» —
  блок образца, цвет цены за тиком, изменение за 24 ч; «В строку» — как раньше; звук журнала слоя при недоступной
  истории.

## 5. Сайт — этап 2Б (`innovation-hub/openspec/changes/add-chart-title-layout`)

- [ ] 5.1 Подсказка шаблонов на сайте (`chartsCaptionVars`, ru + en) — с `{fullname}`; подсказка и под текстом
  подзаголовка.
- [ ] 5.2 «Тонкая настройка» полей стиля графика — по решению владельца (design, открытый вопрос 1).
- [ ] 5.3 Проверки сайта и браузер (:3100 — копия, не :3000): щелчок по строкам блока открывает «Заголовок», плашка
  «Есть новая версия графика — обновить» с новым пресетом «Den 3D», ролик с «Столбиком».
