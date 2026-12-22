# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-paper-trading` (слой в редакторе, настройки эфира, счёт
между запусками, набор «Как в Den»). Образец и числа — `innovation-hub/docs/STREAM_REFERENCE_DEN.md` §5–§8.
Предпосылки: `add-stream-runner` (группы 2–6: окно эфира, разбор нагрузки, отчёты), `add-scene-widgets` (группы 1–8:
`signals`, `market/`, `kit/text/`, сцена v2, плашки), `add-stream-reactions` (группы 2–10: исполнитель правил, события
графика, баннеры, персонаж), `add-chart-3d` (группы 2–4: договор, объект `chart` в 3D). Начинать после
`add-stream-reactions` группы 10; файлы `kit/plugin/contract.ts` и `plugins-dev/streamScene/` не трогать до конца
`add-stream-runner` группы 4 и правок соседних изменений в них. Решения — design Д1–Д16. Новых IPC-команд нет; если для
метрик сцены меняется тип сообщения Channel — регенерация `src/bindings.ts` (`src-tauri/CLAUDE.md`).

## 1. Договор и свойства слоя

- [ ] 1.1 `kit/plugin/contract.ts` (после `add-scene-widgets` 1.1, `add-chart-3d` 2.1, `add-stream-reactions` 2.1):
  `PaperCarry`, `PaperStopMode`, `PaperUnits`, `ScenePaperPropsV1`, `PaperStateV1`, `ScenePaperLayerV2`, слой `paper` в
  `SceneLayerV2`, `STREAM_SCENE_LIMITS_V2.paperLayers` (1) и `maxPaperSettingsBytes` (4096), `LayerOverlayV1`,
  `LayerFrame.overlays`, `SceneBuiltinSource`, `SceneInstance.paperState`, `PaperReport` (design Д1). Копия сайта —
  сайт 1.1. Проверка: обе `tsc`.
- [ ] 1.2 `plugins-dev/streamScene/paper/props.ts`: `defaultPaperProps` (числа образца), `normalizePaperProps` (неверное —
  умолчание и предупреждение, чужие ключи отброшены, размер настроек ≤ 4 КБ). Проверка: случай
  `scripts/plugin-cases/streamScene-paper.mjs` — пустые свойства → все умолчания образца (10 000, 5 %, 2, 15 минут, 5 и 2
  свечи, зерно 1, разбросы 0); процент 150 → 5 с предупреждением; отрицательное зерно → 1; JSON настроек 5 КБ — ошибка.
- [ ] 1.3 Пример сцены v2 `scripts/plugin-cases/fixtures/stream-scene-v2.example.json` (из `add-scene-widgets` 1.2, тот
  же, что у сайта) дополнить слоем `paper` у графика и плашкой счёта. Проверка: пример проходит разбор 8.1.
- [ ] 1.4 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 2. Значения графика для сделок

- [ ] 2.1 `plugins-dev/chart` (`signals.ts`, `catalog.ts`, `live.ts`, `timeline.ts` — из `add-scene-widgets`): в
  `signals(frame).values` и `signalCatalog` — `candleOpenTime`, `liveHigh`, `liveLow`, `swingHigh`, `swingLow`, `point`,
  `intervalMs`, `quoteAsset` (design Д5); живой режим — из ленты, ролик — по пути формирования свечи. Проверка: случай
  `chart-market.mjs` — на записанной ленте сделок `liveHigh` не меньше каждой цены сделки такта; `swingLow` равен
  минимуму низов последних 8 закрытых свечей; ролик — кадры `t = 12, 3, 12` дают те же значения на 12; `point` без шага
  и без поля «Пункт» при пяти знаках цены — 0,0001; каждое новое id есть в каталоге с подписями ru и en.
- [ ] 2.2 Проверка группы: `npm run plug:build chart`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 3. Наложения на графике

- [ ] 3.1 `plugins-dev/chart/render/overlays.ts`, 2D (design Д11): зоны под свечами, линии, подписи правым краем левее
  начала, `tag` на ярлыке цены вместо отсчёта, диапазон цен с ценами наложений; незнакомый вид — пропуск; `elements()` не
  меняется; без наложений — кадр как раньше. Проверка: случай — кадр с наложениями сделки на поддельном контексте:
  прямоугольники зон и линии от слота свечи входа (− 0,5) до живой (+ 1,2, минимум 1,5 слота); `tag` заменяет отсчёт; тот
  же кадр дважды и вразнобой — запись вызовов совпадает; без наложений — запись вызовов побайтно прежняя; цель выше окна
  свечей — диапазон расширился, подпись внутри рамки.
- [ ] 3.2 3D (design Д12): `ChartObjectModel.overlays` → плоскости и тонкие боксы за телами свечей в `objects/chart.ts`
  (`kit/world3d/engine`), масштаб объекта с ценами наложений, подписи и ярлык через `project()` в `render/labels.ts`.
  Проверка: случай модели кадра — положения зон для одного `t` дважды одинаковы, кадры в обратном порядке — те же; стенд —
  снимок 3D с открытой сделкой (зоны за свечами, три подписи, прибыль на ярлыке).
- [ ] 3.3 Проверка группы: `npm run plug:build chart`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 4. Двигатель демо-торговли

- [ ] 4.1 `plugins-dev/streamScene/paper/rng.ts` (design Д6): `paperRandom(seed, purpose, k)` на `seedOf` и
  `seededRandom` из `random.ts`. Проверка: случай — то же зерно и `k` → то же число; другое зерно или `k` → другое; 10 000
  чисел — среднее 0,5 ± 0,01.
- [ ] 4.2 `paper/engine.ts` — вход (design Д4): готовность, разогрев, условия, пределы частоты, цена входа со спредом,
  стоп `swing` / `atr` / `points`, ставка процентом или суммой, размер, цель, причины, фильтр по тренду, накал против без
  тренда, разворот, жребий и разбросы входа. Проверка: случай на записанных свечах BTCUSDT 1m и поддельных событиях —
  `breakout` по тренду открывает лонг с числами формул (стоп за минимумом 8 свечей минус 0,2 ATR, в пределах 1–2 ATR);
  `breakdown` по тренду — без входа; смена тренда против шорта закрывает его (`flip`) и открывает лонг в один шаг; в
  разогреве входов нет; вероятность входа 0 — входов нет; 0,5 — входы по жребию, повтор — тот же набор.
- [ ] 4.3 `paper/engine.ts` — ведение и выход (design Д7): стоп и цель по своим ценам, максимум и минимум живой свечи
  между замерами (стоп первым), перенос в безубыток, выход по времени, паузы в свечах, шок `slip` и `halfway`,
  напряжение, `paperWinning`, победы и поражения, порог ±1, событие `paperClose`. Проверка: случай — задетый между тактами
  стоп закрывает сделку по цене стопа; задеты и стоп, и цель — стоп; +1R — стоп перенесён, `paperBreakeven`; удержание
  истекло — `timeout`; после стопа 5 свечей без входов, после прибыли — 2; полпути за 8 с — `paperShock halfway` не чаще
  раза в 20 с; `tense2` и `tense1` по порогам 0,55 и 0,2; `r ≥ 0,7` — одно `paperWinning` на сделку.
- [ ] 4.4 `paper/engine.ts` — состояние, слив, сброс, пауза, новые настройки (design Д8, Д13, Д16): `state` на начало
  запуска, счётчики решений с `trades`, `reset`, `blown`, `paperBlown`, `pause()` / `resume()` с закрытием `news`, `apply`
  без сброса позиции, смена `source` — позиция сбрасывается. Проверка: случай — `state` с балансом 9525 → первый ответ с
  ним; `reset: 1` → стартовая сумма и одно `paperReset`; после закрытия баланс 1900 при пороге 2000 → `blown`,
  `paperBlown`, входов нет; `pause()` с позицией → закрытие с `news`, входов нет до `resume()`; новые настройки — позиция и
  баланс сохранены; смена `source` — позиция сброшена без события.
- [ ] 4.5 Честность и повторяемость (design Д8): в `paper/` нет `Math.random`, часов страницы и DOM. Проверка: случай —
  ряд из 600 точек сетки дважды и вразнобой — одни и те же сделки; разброс ставки 0,3 против 0 — те же цены входа, стопа,
  цели и выхода, ставки в пределах ±30 % от заданной; страж случая ищет в `paper/engine.ts` и `paper/rng.ts` следы
  `Math.random`, `Date.now`, `performance.now`.
- [ ] 4.6 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`.

## 5. «Сцена»: слой `paper` как источник

- [ ] 5.1 `scene.ts`: разбор v2 со слоем `paper` (строгий разбор — `add-scene-widgets` 6.1): не больше одного, `source`
  существует; слой создан всегда и ничего не рисует; `apply` — по design Д8. Проверка: случай `streamScene.mjs` — v2 со
  слоем `paper` создаётся, у слоя нет вызовов рисования; два слоя — отказ с причиной; `source` на `nope` — отказ; старая
  сборка `0.2` (запись вызовов без слоя `paper`) — отказ «сборка «Сцены» не знает слой «paper»».
- [ ] 5.2 Порядок такта (design Д3): опрос источников — графики, затем `paper`, один вызов `signals` на слой за такт;
  ответ `paper` — в источники такта; наложения — в кадр слоя-источника до `draw`. Проверка: случай — подставной слой-график
  получает один вызов за такт при демо-счёте, плашке и правиле; подставной слой получает `frame.overlays` (две зоны, три
  линии, `tag`) при открытой позиции и пусто без неё; событие `paperOpen` видно подставному исполнителю правил в тот же такт.
- [ ] 5.3 `paper/runtime.ts`: источник `LayerSignals` (значения, состояния, события по `seq`), экспорт `builtinSources`
  с каталогом design Д2, `SceneInstance.signals()` отдаёт и его, `SceneInstance.paperState()`. Проверка: случай — каждое
  id значений и состояний ответа есть в каталоге; события не повторяются по `seq`; `paperState()` — числа полей design Д9;
  слоя нет — `null`.
- [ ] 5.4 Прыжок назад в прогоне (design Д8): в офлайн-режиме «Сцена» сбрасывает двигатель и прогоняет ряд по точкам
  сетки с начала периода без рисования. Проверка: случай — после прыжка с `t = 120` на `t = 30` сделки на 30…60 с те же,
  что при первом проходе.
- [ ] 5.5 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 6. Плашка «Счёт демо-торговли»

- [ ] 6.1 `badge/kinds.ts` и `badge/runtime.ts` (`add-scene-widgets` 7.1–7.2): вид `paper` (design Д10) — размер 320 × 120,
  подписи EN / RU, ключ цвета `accent` в `SceneBadgeColorsV2`, строки с подстановками, заголовок всегда, прочерки без
  источника. Проверка: случай — кадры на поддельный контекст: без позиции, лонг с убытком, `blown`, `paused`, без
  источника, EN и RU; в записи вызовов каждого кадра есть заголовок вида («PAPER TRADING» / «ДЕМО-СЧЁТ»), символов эмодзи
  нет; пустой `labels.title` — надпись по умолчанию языка.
- [ ] 6.2 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`.

## 7. После слива — только срочные баннеры

- [ ] 7.1 Очередь баннеров (`add-stream-reactions` 5.1): 20 с такта после `paperBlown` — только срочные, обычные из
  очереди убираются (design Д13). Проверка: случай — `paperBlown` на `t = 100`: обычный баннер на `t = 105` отвергнут, на
  `t = 121` принят; стоявшие в очереди обычные удалены, срочные остались.
- [ ] 7.2 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`.

## 8. Машина: разбор и отчёт

- [ ] 8.1 `streamTask.ts` (`add-stream-runner` 3.2; v2 — `add-scene-widgets` 8.1): слой `paper` — пределы, `source`,
  `state` (design Д14). Проверка: случай `stream-task.mjs` на примере 1.3 — принят, ссылок на файлы не прибавилось;
  `source` на `nope` — ошибка; два слоя — ошибка; `state` со строковым полем — ошибка.
- [ ] 8.2 `metrics.paper` (design Д9): `paperState()` сцены → STREAM_WIN → отчёт `live` тем же путём, что
  `metrics.reaction` (`add-stream-reactions` 9.5; нет её — здесь общий канал «метрики сцены → отчёт»). Проверка:
  mock-очередь (`storage/mock.rs`) — после начала эфира отчёт `live` несёт `paper` с полями design Д9; сцена без слоя —
  ключа нет; `cargo test`, `npx tsc --noEmit` (если менялся тип сообщения Channel — регенерация `src/bindings.ts`).
- [ ] 8.3 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`, `cargo test`.

## 9. Документация, стенд, сквозная проверка, выпуск

- [ ] 9.1 `plugins-dev/CLAUDE.md` — слой `paper`, наложения в кадре, `builtinSources`; `ARCHITECTURE.md` — демо-торговля:
  двигатель, источник данных, отчёт о счёте. Проверка: ссылки из design ведут на разделы.
- [ ] 9.2 Стенд: headless Chrome с браузерным хозяином (как `add-scene-widgets` 7.4) — сцена примера 1.3 с живым BTCUSDT
  1m 10 минут и с записанной историей (большой риск, чтобы дойти до слива): снимки входа, позиции (зоны, подписи, прибыль
  на ярлыке), итога и слива — в 2D и в 3D. Проверка: снимки и результат записаны в этой задаче.
- [ ] 9.3 Сквозная проверка с локальной копией сайта (сайт `add-paper-trading` 7.2): «Как в Den» с демо-счётом → эфир на
  локальный приёмник 15 минут: баннеры входа и итогов, зоны на снимке, карточка, `metrics.paper` на странице →
  «Остановить» и запустить снова — счёт продолжился. Проверка: шаги и результат записаны в этой задаче.
- [ ] 9.4 `streamScene@0.2` и `chart@0.2` проходят dry-run выпуска (`release-plugins.mjs --dry-run --ephemeral-key
  --offline-state --plugins streamScene,chart`); `minApp` сверен с тегами выпусков. Проверка: dry-run зелёный.
- [ ] 9.5 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`, `cargo test`.

## Workflow follow-up

- Сайт вписывает `PAPER_TRADING_TASK_MIN_APP` = выпуск программы с группой 8.
- Архивировать после `add-stream-runner`, `add-chart-plugin`, `add-scene-widgets`, `add-stream-reactions`, `add-chart-3d`.
