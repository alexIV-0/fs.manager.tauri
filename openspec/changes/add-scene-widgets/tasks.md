# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-scene-widgets` (редактор плашек, источник, подстановки в
тексте, проверка запуска). Образец и формулы — `innovation-hub/docs/STREAM_REFERENCE_DEN.md` §4. Предпосылки:
`add-stream-runner` группа 4 (сделана) и правка преобразования слоя (`rotation`, `skewX`, `skewY` — идёт сейчас; файлы
`kit/plugin/contract.ts` и `plugins-dev/streamScene/` не трогать, пока она не закончена), разбор нагрузки — после
`add-stream-runner` 3.2. Идёт раньше `add-stream-reactions` и `add-chart-3d` (от 3D не зависит). Решения — design
Д1–Д16. Новых IPC-команд нет.

## 1. Договор

- [ ] 1.1 `kit/plugin/contract.ts`: `SignalValue`, `LayerSignalEvent`, `LayerSignals` (`ready`, `values`, `states`,
  `changes`, `events`), `LayerInstance.signals`, `SignalFormat`, `SignalDescriptor` (design Д1, Д2);
  `STREAM_SCENE_LINES`, `STREAM_SCENE_LIMITS_V2`, `StreamSceneV2`, `SceneLayerV2`, `SceneTextPropsV2.bind`,
  `SCENE_BADGE_KINDS`, `SceneBadgeKind`, `SceneBadgePropsV2`, `SceneBadgeColorsV2`, `SceneBadgeLayerV2`,
  `SceneBadgeKindInfo`, `StreamScene`; `SceneInit.scene`, `SceneInstance.apply` и `StreamTaskPayloadV1.scene` —
  `StreamScene`; `SceneInstance.signals` (Д3, Д10, Д13). Копия сайта — сайт 1.1. Проверка: обе `tsc`.
- [ ] 1.2 Пример сцены v2 `scripts/plugin-cases/fixtures/stream-scene-v2.example.json` (тот же, что
  `innovation-hub/docs/stream-scene-v2.example.json`): скрытый график-источник, видимый график, 8 плашек, текст
  «BTC {price} · RSI {rsi}». Проверка: пример проходит схему случая `stream-task.mjs` (после 6.1).
- [ ] 1.3 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 2. Общий модуль `kit/text/`

- [ ] 2.1 `kit/text/format.ts` (из `plugins-dev/chart/render/format.ts`: `formatNumber`, `formatChange`, `decimalsOf`,
  `significantDecimals`, части даты) и `kit/text/template.ts` (из `texts.ts`: `fillTemplate` — пустой текст уходит с
  разделителем); график берёт их оттуда, поведение прежнее. Проверка: случаи графика в `plugins:check` (заголовок,
  подпись, шкала) без изменений; `npm run plug:build chart`.
- [ ] 2.2 Подстановки сцены поверх `template.ts` (design Д12): `{имя}`, `{слой.имя}` (id с `~`), `{имя:N}`,
  `{имя:raw}`, `{{` / `}}`; форматы `price` (знаков `priceDigits`), `signedPrice`, `percent`, `signedPercent`,
  `integer`, `number`, `duration`, `time`, `text`, `boolean`, состояние — подписью каталога; EN / RU; `null` — «—»;
  незнакомое имя — как написано, с предупреждением. Проверка: случай `scripts/plugin-cases/scene-template.mjs` —
  «+0.52%» и «+0,52 %», «87,123.45» и «87 123,45», `{countdown}` 42 → «0:42», 3725 → «1:02:05», `{trend}` → «bull» /
  подпись каталога, `{rsi:1}`, `{{x}}`, `{chart2.price}`, неизвестное имя.
- [ ] 2.3 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 3. Расчёт в графике — `market/`

- [ ] 3.1 `market/indicators.ts`: EMA, SMA, RSI и ATR по Уайлдеру, полосы Боллинджера, средний размах (design Д4).
  Проверка: случай `scripts/plugin-cases/chart-market.mjs` на записанных свечах BTCUSDT 1m — числа совпадают с эталоном
  фикстуры до 1e-9.
- [ ] 3.2 `market/states.ts`, `market/market.ts`: тренд по закрытым, накал (70 / 65, 30 / 35), «погода» (0,7 / 0,8,
  1,45 / 1,25), сжатие (55 % / 80 %), готовность (≥ 25), `null` до заполнения окна; сетка `evalMs` по времени кадра,
  `changes` (design Д4, Д6). Проверка: RSI 71 → 67 → 64 даёт `hot`, `hot`, `normal`; «погода» 1,5 → 1,3 → 1,2 — `storm`,
  `storm`, `active`; < 25 свечей — `ready: false`; ролик — кадры `t = 12, 3, 12` дают одно и то же на `t = 12`.
- [ ] 3.3 Группа «Индикаторы» в `style.ts` (периоды и пороги Д5 с числами §4, `minCandles`, `evalMs`); `normalizeStyle`
  даёт умолчания стилю без группы; встроенные пресеты — те же умолчания. Проверка: стиль `0.1` без группы — прежний
  кадр (запись вызовов совпадает) и умолчания в `marketAt`.
- [ ] 3.4 Разгон индикаторов в ролике: 120 свечей до `from` отдельной загрузкой, не видны, отдельно от `lead`
  (design Д6). Проверка: ролик с `from` — RSI и тренд на первом кадре не `null`; загрузка разгона упала — ролик
  рисуется, значения `null`.
- [ ] 3.5 Проверка группы: `npm run plug:build chart`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 4. Цена, 24 часа, часы источника, поток

- [ ] 4.1 `ticker24h` у Binance, Bybit, OKX, Coinbase; Мосбиржа — закрытие прошлого дня (`changeBasis: 'day'`); опрос раз
  в 60 с только пока зовут `signals`; ролик — часовые свечи `[from − 24 ч, to]` (design Д7). Проверка: случаи на
  записанных ответах (`_chart-fixtures.json`); слой без вызова `signals` не шлёт `ticker24h`; ролик — `change24` на
  заданном `t` равен эталону.
- [ ] 4.2 `live.ts`: время последних 50 сделок (цены не храним); смещение часов источника — медиана; `time`,
  `countdown`; без сделок — по времени обновления свечи; ролик — `(1 − доля) × интервал`. Проверка: поддельная лента
  со сдвигом часов на 3 с — отсчёт по часам источника; ролик — отсчёт функция `t`.
- [ ] 4.3 `tick`, `feed` (`loading` / `live` / `stale` / `closed` / `error`), `marketOpen` (design Д7, Д8). Проверка:
  лента без обновлений 31 с — `stale`; Мосбиржа вне торгов — `closed`; ролик без свечи в момент `t` — `closed`.
- [ ] 4.4 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 5. `signals` и каталог графика

- [ ] 5.1 `signals.ts`: `signals(frame)` → `LayerSignals` из `MarketState` кадра (значения, состояния, `changes`,
  `events: []`), и у слоя, которому ни разу не звали `draw`; `drawLastPrice` берёт цену из того же `MarketState`
  (design Д1, Д4). Проверка: случай — на одном кадре `values.price` равен числу на ярлыке последней цены (запись вызовов
  `fillText`); слой без `draw` отдаёт те же значения; тот же кадр дважды — тот же ответ.
- [ ] 5.2 `catalog.ts`: экспорт `signalCatalog` — все значения и состояния таблицы Д4 с подписями ru / en, форматами и
  подписями состояний. Проверка: случай — каждое id из `signals().values` и `states` есть в каталоге; подписи ru и en
  непустые.
- [ ] 5.3 Проверка группы: `npm run plug:build chart`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 6. «Сцена» `0.2`: формат v2, источники, текст с подстановками

- [ ] 6.1 `plugin.json` — `version: "0.2"`; разбор v2: слой `badge`, `text.bind`, пределы v2, строгий отказ на
  незнакомый тип, вид или ключ верхнего уровня; v1 — как в `0.1` (design Д13). Проверка: случай `streamScene.mjs` —
  v1-сцена рисуется побайтно как в `0.1` (запись вызовов); v2 со слоем `foo` — отказ с причиной; `apply` v1 → v2 —
  отказ «меняется только перезапуском эфира».
- [ ] 6.2 Опрос источников (design Д3): до рисования собрать `source`, `bind.source`, `{слой.имя}`; `signals(frame)` раз
  за такт, и у скрытых; ошибка — пустые данные и журнал раз в минуту; `SceneInstance.signals()`. Проверка: подставной
  слой-источник получает ровно один вызов за такт при двух плашках и тексте; скрытый источник опрашивается; без
  ссылок — не опрашивается.
- [ ] 6.3 Текст с `bind` (design Д12): подстановка каждый такт, язык `bind.lang`, без `bind` — как есть. Проверка:
  «BTC {price}» на поддельных данных — «BTC 87,123.45», `lang: 'ru'` — «BTC 87 123,45»; текст «{price}» без `bind` —
  как написан.
- [ ] 6.4 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 7. Плашки

- [ ] 7.1 `badge/kinds.ts`: 8 видов таблицы design Д10 — раскладка, расчётный размер, подписи EN / RU, нужные цвета;
  экспорт `badgeKinds` из `scene.js`. Проверка: случай — у каждого вида есть подписи обоих языков, размер, список
  цветов; ключи подписей уникальны.
- [ ] 7.2 `badge/icons.ts` (`Path2D`: бык, медведь, пламя, снежинка, солнце, солнце за облаком, туча с молнией, точка) и
  `badge/runtime.ts`: вписывание в рамку без искажения, `align`, ужатие длинного текста, подложка, шрифты `font` и
  `numberFont` через `host.loadFonts`, прочерки без данных, прозрачность 0,6 при `stale` / `closed`, CLOSED и
  CONNECTING у `live`, часы `{clock}` / `{zone}` (design Д10, Д11). Проверка: кадр на поддельный контекст для каждого
  вида в каждом состоянии и без источника; в записи вызовов нет символов эмодзи.
- [ ] 7.3 `badge/anim.ts`: смена состояния за 0,7 с от `changes[…].at`, цена 0,3 с, бегунок 0,3 с, пульс у краёв RSI и
  в шторм, мигание точки LIVE; `animate: false` — сразу (design Д11). Проверка: смена тренда на `t = 10` — кадр
  `t = 10,35` промежуточный, `t = 10,8` конечный; кадр `t = 10,35` дважды и вразнобой с другими — одинаков.
- [ ] 7.4 Стенд: headless Chrome с браузерным хозяином (как 4.2 `add-stream-runner`) — сцена примера 1.2 с живым
  BTCUSDT 1m 2 минуты; числа плашек совпадают с ярлыком цены графика в тех же кадрах. Проверка: снимки кадров и запись
  в этой задаче.
- [ ] 7.5 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 8. Машина

- [ ] 8.1 `streamTask.ts` (после `add-stream-runner` 3.2): v2 — пределы v2, строгий список, `source` и `bind.source`
  ссылаются на существующий слой, ссылки — и `font.ref`, `numberFont.ref` плашек (design Д14). Проверка: случай
  `stream-task.mjs` на примере 1.2 — список ссылок полный; плашка с источником `nope` — ошибка разбора.
- [ ] 8.2 `runStreamTask.ts`: линия «Сцены» по `STREAM_SCENE_LINES[scene.version]`; нет в наборе — `released` с
  причиной. Проверка: mock-очередь (`storage/mock.rs`) — сцена v2 на наборе без `streamScene@0.2` возвращена с причиной
  «в наборе нет «Сцены» 0.2»; v1 — на `0.1`, как раньше.
- [ ] 8.3 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 9. Документация, сквозная проверка, выпуск

- [ ] 9.1 `plugins-dev/CLAUDE.md` — `signals`, `signalCatalog`, `kit/text/`; `ARCHITECTURE.md` — сцена v2, линия по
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
