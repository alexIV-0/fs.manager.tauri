# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-scene-widgets` (редактор плашек, источник, подстановки в
тексте, проверка запуска). Образец и формулы — `innovation-hub/docs/STREAM_REFERENCE_DEN.md` §4. Предпосылки:
`add-stream-runner` группа 4 (сделана) и правка преобразования слоя (`rotation`, `skewX`, `skewY` — идёт сейчас; файлы
`kit/plugin/contract.ts` и `plugins-dev/streamScene/` не трогать, пока она не закончена), разбор нагрузки — после
`add-stream-runner` 3.2. Идёт раньше `add-stream-reactions` и `add-chart-3d` (от 3D не зависит). Решения — design
Д1–Д16. Новых IPC-команд нет.

## 1. Договор

- [x] 1.1 `kit/plugin/contract.ts`: `SignalValue`, `LayerSignalEvent`, `LayerSignals` (`ready`, `values`, `states`,
  `changes`, `events`), `LayerInstance.signals`, `SignalFormat`, `SignalDescriptor` (design Д1, Д2);
  `STREAM_SCENE_LINES`, `STREAM_SCENE_LIMITS_V2`, `StreamSceneV2`, `SceneLayerV2`, `SceneTextPropsV2.bind`,
  `SCENE_BADGE_KINDS`, `SceneBadgeKind`, `SceneBadgePropsV2`, `SceneBadgeColorsV2`, `SceneBadgeLayerV2`,
  `SceneBadgeKindInfo`, `StreamScene`; `SceneInit.scene`, `SceneInstance.apply` и `StreamTaskPayloadV1.scene` —
  `StreamScene`; `SceneInstance.signals` (Д3, Д10, Д13). Копия сайта — сайт 1.1. Проверка: обе `tsc`.
- [x] 1.2 Пример сцены v2 `scripts/plugin-cases/fixtures/stream-scene-v2.example.json` (тот же, что
  `innovation-hub/docs/stream-scene-v2.example.json`): скрытый график-источник, видимый график, 8 плашек, текст
  «BTC {price} · RSI {rsi}». Проверка: пример проходит схему случая `stream-task.mjs` (после 6.1).
- [x] 1.3 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 2. Общий модуль `kit/text/`

- [x] 2.1 `kit/text/format.ts` (из `plugins-dev/chart/render/format.ts`: `formatNumber`, `formatChange`, `decimalsOf`,
  `significantDecimals`, части даты) и `kit/text/template.ts` (из `texts.ts`: `fillTemplate` — пустой текст уходит с
  разделителем); график берёт их оттуда, поведение прежнее. Проверка: случаи графика в `plugins:check` (заголовок,
  подпись, шкала) без изменений; `npm run plug:build chart`.
  > 2026-12-22 (этап 6): график переведён на `kit/text/` — `plugins-dev/chart/render/format.ts` и `texts.ts` стали
  > переэкспортами (`fillTemplate` в `kit/text/template.ts` обобщён по ключам объекта значений; `templateVars`
  > осталась в графике). Случаи графика — `chart.mjs` 435, `chartTitle.mjs` 41 — без изменений ожиданий;
  > RU-разряды — обычный пробел U+0020, как было у графика (в design Д12 написано U+00A0 — решение владельца).

- [x] 2.2 Подстановки сцены поверх `template.ts` (design Д12): `{имя}`, `{слой.имя}` (id с `~`), `{имя:N}`,
  `{имя:raw}`, `{{` / `}}`; форматы `price` (знаков `priceDigits`), `signedPrice`, `percent`, `signedPercent`,
  `integer`, `number`, `duration`, `time`, `text`, `boolean`, состояние — подписью каталога; EN / RU; `null` — «—»;
  незнакомое имя — как написано, с предупреждением. Проверка: случай `scripts/plugin-cases/scene-template.mjs` —
  «+0.52%» и «+0,52 %», «87,123.45» и «87 123,45», `{countdown}` 42 → «0:42», 3725 → «1:02:05», `{trend}` → «bull» /
  подпись каталога, `{rsi:1}`, `{{x}}`, `{chart2.price}`, неизвестное имя.
- [x] 2.3 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 3. Расчёт в графике — `market/`

- [x] 3.1 `market/indicators.ts`: EMA, SMA, RSI и ATR по Уайлдеру, полосы Боллинджера, средний размах (design Д4).
  Проверка: случай `scripts/plugin-cases/chart-market.mjs` на записанных свечах BTCUSDT 1m — числа совпадают с эталоном
  фикстуры до 1e-9.
- [x] 3.2 `market/states.ts`, `market/market.ts`: тренд по закрытым, накал (70 / 65, 30 / 35), «погода» (0,7 / 0,8,
  1,45 / 1,25), сжатие (55 % / 80 %), готовность (≥ 25), `null` до заполнения окна; сетка `evalMs` по времени кадра,
  `changes` (design Д4, Д6). Проверка: RSI 71 → 67 → 64 даёт `hot`, `hot`, `normal`; «погода» 1,5 → 1,3 → 1,2 — `storm`,
  `storm`, `active`; < 25 свечей — `ready: false`; ролик — кадры `t = 12, 3, 12` дают одно и то же на `t = 12`.
- [x] 3.3 Группа «Индикаторы» в `style.ts` (периоды и пороги Д5 с числами §4, `minCandles`, `evalMs`); `normalizeStyle`
  даёт умолчания стилю без группы; встроенные пресеты — те же умолчания. Проверка: стиль `0.1` без группы — прежний
  кадр (запись вызовов совпадает) и умолчания в `marketAt`.
- [x] 3.4 Разгон индикаторов в ролике: 120 свечей до `from` отдельной загрузкой, не видны, отдельно от `lead`
  (design Д6). Проверка: ролик с `from` — RSI и тренд на первом кадре не `null`; загрузка разгона упала — ролик
  рисуется, значения `null`.
- [ ] 3.5 Проверка группы: `npm run plug:build chart`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

> Заметка (2026-12-22, `add-chart-title-layout`, только сведения — задачи не меняются): часть групп 3–4 уже лежит в
> плагине — заголовок графика «столбиком» считает изменение за 24 ч и направление тика тем кодом, которого ждёт этот
> план: `plugins-dev/chart/market/change24.ts` — чистый расчёт (`open24hAt`, `previousDayClose` — база `day` по
> Москве, `changeFrom`, `change24At`) и формат чисел (`signedChange`, `signedPercent`); `market/tick.ts` —
> `tickDirection`, `tickUpAt` (ролик: `t` против `t − 1/60 с`); `live.ts` — `LiveFeed.tickUp`; `change24-feed.ts` —
> данные (`ticker24h` у Binance, Bybit, OKX, Coinbase, опрос раз в 60 с; без тикера — часовые свечи; ролик — часовые
> свечи `[from − 25 ч, to]`; источники без круглосуточных торгов — ещё 4 дня); загрузка — только когда стиль
> показывает строку (`needsChange24`; читатель — заголовок столбика, не `signals`). `market/market.ts` берёт эти
> функции, а не пишет свои: плашка `change` покажет то же число, что заголовок. Случай — `scripts/plugin-cases/chartTitle.mjs`.

## 4. Цена, 24 часа, часы источника, поток

- [x] 4.1 `ticker24h` у Binance, Bybit, OKX, Coinbase; Мосбиржа — закрытие прошлого дня (`changeBasis: 'day'`); опрос раз
  в 60 с только пока зовут `signals`; ролик — часовые свечи `[from − 24 ч, to]` (design Д7). Проверка: случаи на
  записанных ответах (`_chart-fixtures.json`); слой без вызова `signals` не шлёт `ticker24h`; ролик — `change24` на
  заданном `t` равен эталону.
- [x] 4.2 `live.ts`: время последних 50 сделок (цены не храним); смещение часов источника — медиана; `time`,
  `countdown`; без сделок — по времени обновления свечи; ролик — `(1 − доля) × интервал`. Проверка: поддельная лента
  со сдвигом часов на 3 с — отсчёт по часам источника; ролик — отсчёт функция `t`.
- [x] 4.3 `tick`, `feed` (`loading` / `live` / `stale` / `closed` / `error`), `marketOpen` (design Д7, Д8). Проверка:
  лента без обновлений 31 с — `stale`; Мосбиржа вне торгов — `closed`; ролик без свечи в момент `t` — `closed`.
- [ ] 4.4 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 5. `signals` и каталог графика

- [x] 5.1 `signals.ts`: `signals(frame)` → `LayerSignals` из `MarketState` кадра (значения, состояния, `changes`,
  `events: []`), и у слоя, которому ни разу не звали `draw`; `drawLastPrice` берёт цену из того же `MarketState`
  (design Д1, Д4). Проверка: случай — на одном кадре `values.price` равен числу на ярлыке последней цены (запись вызовов
  `fillText`); слой без `draw` отдаёт те же значения; тот же кадр дважды — тот же ответ.
- [x] 5.2 `catalog.ts`: экспорт `signalCatalog` — все значения и состояния таблицы Д4 с подписями ru / en, форматами и
  подписями состояний. Проверка: случай — каждое id из `signals().values` и `states` есть в каталоге; подписи ru и en
  непустые.
- [ ] 5.3 Проверка группы: `npm run plug:build chart`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

> Заметка (2026-12-22, этап 4A — группы 3 и 5 сделаны в `chart@0.2`, код не закоммичен): `market/indicators.ts`,
> `market/states.ts`, `market/market.ts`, `signals.ts`, `catalog.ts` — в плагине; группа «Индикаторы» (`indicators`) в
> `style.ts`; разгон ролика — 120 свечей до `from` (`loadWarmup`, в 3D без вызовов `signals` не грузится); у контракта
> — `LayerInstance.signals`, `SignalValue`, `LayerSignals`, `SignalFormat`, `SignalDescriptor` (1.1 — только эта часть;
> `STREAM_SCENE_*` и `Scene*V2` за другим изменением). Проверки — `scripts/plugin-cases/chart-market.mjs` (модули против
> наивных расчётов, нарисованная линия = данным кадра, детерминизм, живой режим, без данных, разгон, каталог) и
> `world3d.mjs` (поля линий скрыты в 3D). Группы 3.5, 4.4, 5.3: `plug:build chart`, `plugins:check`, обе `tsc` — зелёные,
> `cargo check` не запускался (Rust не менялся). «Den 3D» — линии включены, как у образца (add-chart-3d 6.1).

## 6. «Сцена» `0.2`: формат v2, источники, текст с подстановками

- [x] 6.1 `plugin.json` — `version: "0.2"`; разбор v2: слой `badge`, `text.bind`, пределы v2, строгий отказ на
  незнакомый тип, вид или ключ верхнего уровня; v1 — как в `0.1` (design Д13). Проверка: случай `streamScene.mjs` —
  v1-сцена рисуется побайтно как в `0.1` (запись вызовов); v2 со слоем `foo` — отказ с причиной; `apply` v1 → v2 —
  отказ «меняется только перезапуском эфира».
- [x] 6.2 Опрос источников (design Д3): до рисования собрать `source`, `bind.source`, `{слой.имя}`; `signals(frame)` раз
  за такт, и у скрытых; ошибка — пустые данные и журнал раз в минуту; `SceneInstance.signals()`. Проверка: подставной
  слой-источник получает ровно один вызов за такт при двух плашках и тексте; скрытый источник опрашивается; без
  ссылок — не опрашивается.
- [x] 6.3 Текст с `bind` (design Д12): подстановка каждый такт, язык `bind.lang`, без `bind` — как есть. Проверка:
  «BTC {price}» на поддельных данных — «BTC 87,123.45», `lang: 'ru'` — «BTC 87 123,45»; текст «{price}» без `bind` —
  как написан.
- [x] 6.4 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.
  > 2026-12-22 (5b): сборка `streamScene@0.2` клались в общий `distr-plugins` в 16:12, когда 6.4 и 7.5 зелёные
  > (sha256 `scene.js` 20de547ee16d1c130f6b1950a40240bdf2f4062250b11eb8e2e91517244fe2a7, `plugin.json`
  > faab0b26c89c2863b6468f245033a108b60e1e9fd457289ba3f6443a6d7b63d6); до того — частная сборка из снимка дерева.
  > `streamScene@0.1` осталась (сцены v1 едут на своей линии).

> Заметка (2026-12-22, этап 5a — группы 1, 2, 6 сделаны, код не закоммичен): договор расширен (`STREAM_SCENE_LINES`,
> `STREAM_SCENE_LIMITS_V2`, `StreamSceneV2` с `fonts?` как у v1, `SceneLayerV2`, `SceneTextPropsV2.bind`, типы плашки,
> `SceneBadgeKindInfo`, `StreamScene`; `SceneInit.scene`, `apply`, задача — `StreamScene`; `SceneInstance.signals?`
> необязательный — у линии 0.1 метода нет), копия на сайт байт в байт (`cmp`), сайт `plugins:check` и `tsc` зелёные.
> `streamScene` 0.2: строгий разбор v2 (`SCENE_KEYS_V2` = version, canvas, layers, fonts; незнакомый тип слоя / вид
> плашки / ключ — отказ «обновите набор плагинов»; смена версии в `apply` — отказ «только перезапуском эфира»), слой
> `badge` принят (рисование — заглушка до группы 7), опрос источников до рисования такта, текст с `bind`
> (`plugins-dev/streamScene/bind.ts`: грамматика Д12 поверх `kit/text/template.ts`), предупреждения подстановок — в
> `ready()` по слоям. Пример сцены v2 — `scripts/plugin-cases/fixtures/stream-scene-v2.example.json` = 
> `innovation-hub/docs/stream-scene-v2.example.json` (проверен «Сценой» 0.2: принимается, в пределах v2, скрытый
> источник опрашивается раз за такт; случая `stream-task.mjs` ещё нет — группа 8). Случаи: `scene-template.mjs` — 15,
> `streamScene.mjs` — 99 (0.1) + 14 (0.2: v1 побайтно как 0.1, строгий разбор, опрос, текст). Сборка `streamScene@0.2`
> для проверок собиралась частно (снимок рабочего дерева); в общий `distr-plugins` кладётся в конце 5b, когда зелёное.
> Решения без владельца: `boolean` — yes/no, да/нет; `{имя:N}` сильнее формата каталога; имя есть в каталоге, данных
> ещё нет — «—» (у состояния — подпись none), без предупреждения; `raw` у `null` — тоже «—»; `signals()` отдаёт копию;
> при потере источника журнал — «источник «…» не отдал данные: …» не чаще раза в минуту.

## 7. Плашки

- [x] 7.1 `badge/kinds.ts`: 8 видов таблицы design Д10 — раскладка, расчётный размер, подписи EN / RU, нужные цвета;
  экспорт `badgeKinds` из `scene.js`. Проверка: случай — у каждого вида есть подписи обоих языков, размер, список
  цветов; ключи подписей уникальны.
- [x] 7.2 `badge/icons.ts` (`Path2D`: бык, медведь, пламя, снежинка, солнце, солнце за облаком, туча с молнией, точка) и
  `badge/runtime.ts`: вписывание в рамку без искажения, `align`, ужатие длинного текста, подложка, шрифты `font` и
  `numberFont` через `host.loadFonts`, прочерки без данных, прозрачность 0,6 при `stale` / `closed`, CLOSED и
  CONNECTING у `live`, часы `{clock}` / `{zone}` (design Д10, Д11). Проверка: кадр на поддельный контекст для каждого
  вида в каждом состоянии и без источника; в записи вызовов нет символов эмодзи.
- [x] 7.3 `badge/anim.ts`: смена состояния за 0,7 с от `changes[…].at`, цена 0,3 с, бегунок 0,3 с, пульс у краёв RSI и
  в шторм, мигание точки LIVE; `animate: false` — сразу (design Д11). Проверка: смена тренда на `t = 10` — кадр
  `t = 10,35` промежуточный, `t = 10,8` конечный; кадр `t = 10,35` дважды и вразнобой с другими — одинаков.
- [x] 7.4 Стенд: headless Chrome с браузерным хозяином (как 4.2 `add-stream-runner`) — сцена примера 1.2 с живым
  BTCUSDT 1m 2 минуты; числа плашек совпадают с ярлыком цены графика в тех же кадрах. Проверка: снимки кадров и запись
  в этой задаче.
  > 2026-12-22: `scripts/scene-badge-stand/` (`run.mjs`, `page.html`; хозяин — браузер: fetch и WebSocket до Binance,
  > шрифты без файлов — запасные). Записи — `scripts/scene-badge-stand/results/` (кадр раз в секунду: тексты плашек,
  > тексты ярлыка, время кадра, данные источников). Chrome без окна, AMD Radeon Pro 5700 XT (Metal), 30 кадров/с:
  > - пример как есть (плашки читают **скрытый** источник, видимый график — второй слой со своей лентой), 120 с,
  >   3562 кадра: цена плашки = цена ярлыка в 3306 кадрах (92,8 %); 256 кадров (7,2 %) расходятся — две ленты одного
  >   инструмента приносят одну сделку в разные моменты: разница цены медиана 1,09, максимум 7,62, дольше всего
  >   36 кадров (1,2 с);
  > - `--source chart` (плашки читают **видимый** график — тот же слой, что рисует ярлык), 120 с, 3565 кадров:
  >   совпало 3565 (100 %);
  > - кадр сцены (11 слоёв: два графика, 8 плашек, текст): среднее 1,1 мс, медиана 1,0, 95 % 1,6, максимум 36
  >   (первый кадр); ошибок слоёв 0; `ready()` ~0,9 с; через минуту приходит изменение за 24 ч («24h +173.87 (+0.39%)»).
  > Вывод для владельца: «числа одни по построению» верно, когда плашки и ярлык читают один слой графика; скрытый
  > источник — для сцен без видимого графика. Общий поток на несколько слоёв одного инструмента — «Потом» (proposal).
- [x] 7.5 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

> Заметка (2026-12-22, `add-paper-trading`, только сведения — задачи не меняются): вид плашки `paper` и ключ `accent`
> (7.1), восемь значений графика для сделок (5.2, `catalog.ts`) добавляет `add-paper-trading`.

> Заметка (2026-12-22, этап 5b — группа 7 и 9.1 сделаны, код не закоммичен): база слоёв вынесена из `scene.ts` в
> `plugins-dev/streamScene/runtime.ts` (иначе круговой импорт с `badge/runtime.ts`); `badge/kinds.ts` — каталог
> `badgeKinds` (именованный экспорт `scene.js`), `badge/icons.ts` (бык и медведь — контуры SVG Repo CC0 из образца,
> остальные — свои; `Path2D` из строки пути), `badge/anim.ts`, `badge/draw.ts` (чистое рисование), `badge/runtime.ts`.
> Случай `scripts/plugin-cases/scene-badge.mjs` — 23 проверки (каталог; каждый вид × состояние × язык × источник /
> без / stale / closed — без эмодзи; вписывание, align, ужатие, подложка; смены и детерминизм), в `streamScene.mjs` —
> плашки в сцене (шрифты у хозяина с пометкой «(цифры)», скрытая не рисуется, stale — 0,6). Решения без владельца —
> в design, «Заметки реализации (этап 5b)». Этап 6 (2026-12-22): график пишет `changes.trend` / `changes.tick` /
> `changes.rsi` с временем точки (`market.ts` — `stepValues` в свёртке ролика; живой режим — тик каждой сделкой
> с временем кадра, тренд и RSI по сетке `now`); проверка — `chart-market.mjs` (i), в том числе цепочка до настоящей
> плашки «Сцены» (переворот тренда на t = 10 → кадр +0,35 с перекрёстно по 0,5, +0,8 с — только бык).

## 8. Машина

- [ ] 8.1 `streamTask.ts` (после `add-stream-runner` 3.2): v2 — пределы v2, строгий список, `source` и `bind.source`
  ссылаются на существующий слой, ссылки — и `font.ref`, `numberFont.ref` плашек (design Д14). Проверка: случай
  `stream-task.mjs` на примере 1.2 — список ссылок полный; плашка с источником `nope` — ошибка разбора.
- [ ] 8.2 `runStreamTask.ts`: линия «Сцены» по `STREAM_SCENE_LINES[scene.version]`; нет в наборе — `released` с
  причиной. Проверка: mock-очередь (`storage/mock.rs`) — сцена v2 на наборе без `streamScene@0.2` возвращена с причиной
  «в наборе нет «Сцены» 0.2»; v1 — на `0.1`, как раньше.
- [ ] 8.3 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 9. Документация, сквозная проверка, выпуск

- [x] 9.1 `plugins-dev/CLAUDE.md` — `signals`, `signalCatalog`, `kit/text/`; `ARCHITECTURE.md` — сцена v2, линия по
  версии, плашки. Проверка: ссылки из design ведут на разделы.
- [ ] 9.2 С локальной копией сайта (`add-scene-widgets` сайта): сцена с плашками «Как в Den» и скрытым графиком-источником
  → «Стрим» → эфир на локальный приёмник 10 минут: плашки в `proto.flv` совпадают с превью сайта, смена тренда плавная,
  отсчёт идёт. Проверка: шаги и результат записаны в этой задаче.
- [ ] 9.3 `streamScene@0.2` и `chart@0.1` проходят dry-run выпуска (`release-plugins.mjs --dry-run --ephemeral-key
  --offline-state --plugins streamScene,chart`); `minApp` у `streamScene@0.2` — выпуск программы с группой 8. Проверка:
  dry-run зелёный.
- [ ] 9.4 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`,
  `cargo test`.

## Workflow follow-up

- Сайт вписывает `SCENE_V2_TASK_MIN_APP` = выпуск программы с группой 8.
- `add-stream-reactions` наполняет `events` того же `signals` и дополняет v2 правилами; `add-chart-3d` рисует линии из
  того же `market/`.
- Архивировать после `add-stream-runner` и `add-chart-plugin` (дельты опираются на их способности).
