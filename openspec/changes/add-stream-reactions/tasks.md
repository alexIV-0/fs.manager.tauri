# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-stream-reactions`. Образец и числа —
`innovation-hub/docs/STREAM_REFERENCE_DEN.md`. Предпосылки: `add-stream-runner` (группы 2–6; файлы
`plugins-dev/streamScene/` и `kit/plugin/contract.ts` не трогать до конца её группы 4), `add-scene-widgets` (группы 1,
3–6 — `signals`, `market/`, сцена v2, «Сцена» `0.2`, текст с подстановками), `add-chart-3d` (группы 2, 8 — договор
`act`, эффекты). Начинать после `add-stream-tool` группы 8; группа 1 — сразу, она ни от чего не зависит.
Решения — design Д1–Д14. Новых IPC-команд нет; если меняется тип `stream_window_state` — регенерация `src/bindings.ts`
(`cargo test --manifest-path src-tauri/Cargo.toml export_bindings`).

## 1. Прозрачность клипов — проверка первым

- [ ] 1.1 Тестовые ролики: VP9 WebM с прозрачностью 1200×720 24 к/с (как клипы образца) и 64×64 (половина прозрачна);
  рецепт — в `scripts/stream-proto/` рядом с `clip_args`. Проверка: `ffprobe` видит `alpha_mode=1`.
- [ ] 1.2 Окно эфира (WKWebView, macOS): `<video>` VP9 с прозрачностью рисуется `drawImage` поверх пурпурного холста —
  прозрачна ли половина кадра; то же для HEVC с прозрачностью (`hevc_videotoolbox -alpha_quality 0.75 -tag:v hvc1`,
  декодер `libvpx-vp9` до `-i`) и для упакованной прозрачности (H.264, цвет | маска, сборка шейдером). Проверка: итоги
  (видно / не видно, время декодирования кадра, размер файлов) — в design «Итоги проверки прозрачности».
- [ ] 1.3 Перевод на машинах: `libvpx-vp9` как декодер и `hevc_videotoolbox` с прозрачностью на наших Mac mini (у одной
  машины `hevc_videotoolbox` отказывал — `HWACCEL_PLAN.md`); время перевода 10-секундного клипа. Проверка: числа и
  список машин — в design.
- [ ] 1.4 WebView2 (Windows, когда будет машина — как `add-stream-runner` 1.7) и браузеры сайта (Chrome, Safari,
  Firefox): VP9 с прозрачностью. Проверка: таблица в design.
- [ ] 1.5 Решение: нужен ли перевод на macOS, вариант А или Б (design Д12, proposal В3) — в design, решение владельца
  рядом. Проверка: запись в design.
- [ ] 1.6 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 2. Договор: сигналы, сцена v2, разбор файлов, витрина

> 2026-12-22 (этап 8): 2.1 сделан — договор расширен точечными правками, копия на сайт байт в байт (`cmp`); обе
> `tsc` программы зелёные, сайт `plugins:check` OK; `npm run typecheck` сайта красный только в
> `components/account/tools/scene/scene-ui.tsx` (6 ошибок: нет `banner` / `character` в картах иконок и подписей
> сайт-агента — его файл, работа идёт). 2.2 — внутри 4.2 (пример с реакциями кладётся вместе со строгим разбором
> группы 4.2; до него сборка `0.2` обязана отказывать сцене с `reactions` / `character` / `banner` — проверено в
> `streamScene.mjs`, 116). 2.3: `plugins:check` 8191, обе `tsc`, `cargo check` — зелёные.

- [x] 2.1 `kit/plugin/contract.ts` (после `add-scene-widgets` группы 1 и `add-chart-3d` группы 2; `LayerSignals`,
  `signals`, `SignalDescriptor`, `StreamSceneV2`, `STREAM_SCENE_LINES`, `text.bind` уже есть): `StreamSceneV2.reactions`,
  слои `character` (`SceneCharacterPropsV2`, `CharacterPlayerSettings` с умолчаниями §6) и `banner` в `SceneLayerV2`,
  звуковой слой `crossfadeSec` / `useTails` / `duckForCharacter`; `SceneReactionsV1`, `SceneRuleV1`, `SceneConditionV1`,
  `SceneSignalRef`, `SceneActionV1`, `SceneTargetV1`; пределы правил в `STREAM_SCENE_LIMITS_V2`; `SceneMediaInfo` и
  `SceneMediaItem.media`; `SceneInstance.trigger`, `journal`; `SceneInit.replay` (design Д1–Д4, Д7, Д10, Д13). Копия
  сайта — сайт 2.1. Проверка: обе `tsc`.
- [x] 2.2 (перенесено в 4.2 — пример с реакциями вместе со строгим разбором; см. заметку выше) Пример сцены v2 (`scripts/plugin-cases/fixtures/stream-scene-v2.example.json` из `add-scene-widgets` 1.2, тот
  же, что у сайта в `docs/stream-scene-v2.example.json`) дополнить: персонаж, баннер, музыка, 6 правил. Проверка: пример проходит разбор
  3.2 `add-stream-runner` (`streamTask.ts` — v2 принимается, пределы v2: 101 правило, 9 действий, 3 персонажа, 129 КБ —
  ошибки).
  > 2026-12-22 (этап 9a): сделано. В обеих копиях (fixture и `docs/` сайта; `cmp` — одинаково, 17 936 байт): музыка
  > (слой `music`, аудио), персонаж (`den`, 18 состояний шаблона, карточка `den-classic`), баннер (`banner`, по центру
  > сверху, Anton 118 / 34, шрифт `site-font` Anton в `fonts`), `reactions`: настройки «Как в Den» (8 / 0 / 0,55 / 5 /
  > 3,3 / 0,65 / пояс 3 / en) и 6 правил: `den-candle-close` (candleClose → звук `candle_close` 0,33), `den-big-candle-up`
  > (bigCandle, отбор dir up → баннер «MONSTER GREEN CANDLE» / «{value} in a candle», звук, вспышка, волна, частицы,
  > толчок 0,5, персонаж «думает»), `den-pump-up` и `den-pump-down` (pumpUp / pumpDown, пауза 60 с → «BULL RUN!» /
  > «SELL-OFF!» / «{value} in 20 seconds», звук, эффекты с направлением, толчок 1, «думает»), `den-market-closed`
  > (`while`, `marketOpen` равно false → персонаж `sleepy`), `den-quiet` (`while`, `scene.quietSec` ≥ 90 → `bored`).
  > Источник правил — скрытый `chart-source`, эффекты — на видимый `chart`. Схема сайта (`parseScene`) принимает пример
  > без правок. Разбор 3.2 `add-stream-runner` (`streamTask.ts`) ещё не написан — сверка с ним остаётся задаче 3.2.
- [x] 2.3 Проверка группы (по 2.1; 2.2 — с группой 4.2): `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 3. События графика

- [ ] 3.1 `plugins-dev/chart/market/events.ts` (design Д1; `signals`, значения и состояния — `add-scene-widgets`):
  события по фронту на сетке `evalMs` с `seq` и данными (`candleClose`, `bigCandle`, `streak`, `trendChange`, `pumpUp` /
  `pumpDown`, `newHigh` / `newLow`, `breakout` / `breakdown`, `squeezeOn` / `squeezeOff`, `heatOn` / `heatOff`,
  `weatherChange`), «Пункт», параметры в разделе «Индикаторы» пресета; буфер цен сделок (`priceAgo`, 60 с; OKX и
  Мосбиржа — по обновлениям свечи; ролик — по пути формирования свечи); `events` в `signals()`, записи `event` в
  `signalCatalog` с подписями ru / en. Проверка: случай `chart-market.mjs` — каждое событие случается на подобранном
  отрезке ровно один раз; `seq` растёт; рывок по записанной ленте сделок Binance; слой без `draw` отдаёт те же события;
  ролик — один `t` дважды даёт те же события.
  > 2026-12-22 (этап 9a): сделано. `market/events.ts`: чистый шаг `stepEvents(frame, params, memo, at)` — события точки
  > сетки из памяти предыдущей (`EventMemo`: какая свеча была живой, где цена относительно окна и полосы, рывки,
  > состояния); в ролике — внутри `foldStates` (память и кольцо до 32 — в `FoldMemo`), в живом — в шаге состояний
  > (`layer.ts`, `liveEvents`); источник не готов (мало свечей, рынок закрыт, цены нет) — памяти нет, первая готовая
  > точка — без событий. Данные: `candleClose {time, dir}`, `bigCandle {dir, value, points}`, `streak {dir, count}`,
  > `trendChange {dir}`, `pumpUp` / `pumpDown {value, points, window}`, `newHigh` / `newLow {window}` (минуты),
  > `heatOn` / `heatOff {state}`, `weatherChange {state, from}`; `value` — движение ценой со знаком (как `mv` образца),
  > `points` — в пунктах (пункта нет — поля нет). Поля «Индикаторы»: «Пункт» (0 — шаг цены инструмента) и параметры
  > §4 (крупная свеча 2,6 / 20 / 1,5; серия от 4 шагом 2; рывок 20 с / 0,9 / 1,5 / 15 с) — при снятых «порогах как у Den».
  > Буфер цен: кольцо 60 с у ленты (`LiveFeed.priceAgo(ms, now)`, `priceHistoryMs`), запись на каждое обновление
  > (Binance — сделки, OKX и Мосбиржа — обновления свечи); ролик — по пути формирования. Каталог: 15 записей `event`
  > с полями данных (`SIGNAL_EVENT_IDS`); логические значения `newHigh` / `newLow` (add-scene-widgets) переименованы
  > `atWindowHigh` / `atWindowLow` — id заняли события. Случай `chart-market.mjs`: 46 → 55 ((j1) чистый шаг — каждое
  > событие ровно один раз, seq, фронты, пороги, без пункта; (j3) слой-ролик: закрытия на первой точке сетки после
  > закрытия, крупная свеча и серия, рывок / максимум / тоннель, события состояний — в тех же точках, что `changes`;
  > тот же `t` дважды, вразнобой, после draw и без draw — те же события; кольцо 32; (j4) живой режим по записанной
  > ленте сделок: pumpUp один раз на 15-й секунде, движение ≈ +100 $; (j5) каталог).
- [ ] 3.2 Проверка группы: `npm run plug:build chart`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 4. Исполнитель правил

- [ ] 4.1 `plugins-dev/streamScene/reactions/engine.ts` (чистый, design Д3): `once` / `while`, события с отбором
  `match`, состояния, числа с гистерезисом, `and`, выдержка, пауза правила, общая пауза, срочность, приоритет, разогрев,
  неготовый источник, встроенные сигналы сцены (`liveSec`, `quietSec`, `clockMin`, `weekday`). Проверка: случай
  `scripts/plugin-cases/streamScene-reactions.mjs` — каждый сценарий спеки `stream-reactions` («Правило…», «Паузы…»)
  на поддельных сигналах; один и тот же ряд сигналов дважды — одинаковые срабатывания.
- [ ] 4.2 «Сцена» v2: разбор `reactions` (v2 и строгий разбор — `add-scene-widgets`), источники правил — в общий опрос
  `signals()` (`add-scene-widgets` 6.2), шаг исполнителя до рисования, наложения (видимость слоя и элемента через `act`, текст, пресет через `update`) с `sec` и снятием при
  выходе `while`; `apply` сбрасывает наложения изменённых слоёв; новые события — только с `seq` больше виденного
  (design Д1, Д4). Проверка: в случае — правило скрывает слой на 10 с; `while` меняет пресет и возвращает; `apply` с
  тем же слоем наложение держит; пересозданный слой не объявляет старые события.
  > 2026-12-22 (этап 9a): сделано — 4.1–4.4 и 2.2. `plugins-dev/streamScene/reactions/`: `engine.ts` (чистый шаг
  > `stepReactions({ reactions, state, signals, t, nowMs, shownBlocks })` → `{ state, fired, active }`; память —
  > `EngineState`: по правилу фронт / выдержка / пауза / активность / гистерезис чисел, по слою виденный `seq`, время
  > старта, последняя общая пауза и последний баннер), `parse.ts` (строгий разбор `reactions`, свойств персонажа и
  > баннера; числа не строже сайта — вышедшее за пределы на границу), `text.ts` (`fillActionText`, `sceneBindOf`);
  > `bind.ts` — `{scene.clock}` / `{scene.liveSec}` / `{scene.quietSec}`; `diff.ts` — `reactions` в ключах v2, отказ
  > по негодным правилам, персонажу без карточки и лишним слоям. «Сцена» (`scene.ts`): источники правил и событий
  > персонажа — в общий опрос (вызов `signals` по-прежнему один на слой за такт); шаг исполнителя до рисования;
  > наложения (`Override`: видимость слоя / элемента, текст, пресет) с `sec`, снятием при выходе `while` и по
  > приоритету на одну цель (`winners`); видимость элемента и эффекты — командой `instance.act` (`byEvent` →
  > направление из данных события); пресет — `update({ style })` без пересоздания; неизвестная цель — пропуск с
  > предупреждением раз в минуту; `apply` снимает наложения изменённых / удалённых слоёв, пересозданный слой —
  > `resetSource`; `journal()` — записи `{ t, ruleId, data, actions }` до 2000 (часть 10.1). Слои «Персонаж» и
  > «Баннер» — заглушки до 9b (принимаются, не рисуются). Случай `streamScene-reactions.mjs` — 34: (a) сценарии
  > спеки и правила Д3 на поддельных сигналах, тот же ряд дважды — те же срабатывания, входная память не меняется;
  > (b) разбор: всё, что допускает сайт, принятым как есть, пределы и негодное строение — 14 причин отказа;
  > (c) тексты действий и подстановки сцены («03:00:00» на такте полуночи UTC при поясе 3); (d) собранная «Сцена»
  > 0.2: плашка скрыта с такта события на 10 с (такты 2…301, затем снова), `while` меняет пресет через `update` и
  > возвращает (create один), `apply` с тем же слоем держит наложение / изменённый снимает, пересозданный источник
  > не объявляет старые события, эффект → `act` с направлением события, элемент через `act` (вход / выход), неизвестная
  > цель — одно предупреждение за минуту, текст с `{scene.clock}` и действие «текст» с подстановками, опрос раз за
  > такт. `streamScene.mjs` — 116 (пример с 14 слоями и 6 правилами принимается; отказы по негодным правилам).
- [ ] 4.3 Действие «эффект» → `act` слоя (`dir: 'byEvent'` из данных); неизвестная цель — пропуск с предупреждением раз в
  минуту. Проверка: подставной слой получает `act` с направлением события.
- [ ] 4.4 Встроенные подстановки сцены (design Д9; сам текст с подстановками — `add-scene-widgets` 6.3): `{scene.clock}`
  по `reactions.utcOffset`, `{scene.liveSec}`, `{scene.quietSec}` в тексте с `bind` и в баннерах. Проверка: случай —
  «{scene.clock}» при `utcOffset` 3 на такте полуночи UTC — «03:00:00».
- [ ] 4.5 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 5. Баннеры

- [ ] 5.1 Слой `banner` и очередь сцены (design Д5): до 5, 3,3 с, 0,65 с, срочные первыми и обрывают обычный, появление
  сдвигом и масштабом, свечение цветом события, подпись заглавными, подстановки; шрифт — `SceneFontV1` (как у текста).
  Без слоя — предупреждение в `ready()`. Проверка: случай — сценарии «Очередь баннеров» спеки; кадр на поддельный
  контекст в 0,1 / 1 / 3,3 / 3,6 с показа.
- [ ] 5.2 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

> Заметка (2026-12-22, `add-paper-trading`, только сведения — задачи не меняются): «20 с после слива — только срочные»
> (поверх 5.1) и события демо-счёта как источник правил (3.1, 4.1) добавляет `add-paper-trading`; `metrics.paper`
> идёт тем же путём, что 9.5 (`metrics.reaction`).

## 6. Звуки событий и приглушение

- [ ] 6.1 Действие `sound` (design Д6): случайный файл поля без повтора подряд (зерно — id правила + номер), громкость
  `volume × sfxVolume × gainDb`, источник с начала такта, до 8 сразу; хозяин даёт PCM через `audio(ref)`. Проверка:
  случай — два срабатывания подряд берут разные файлы; 9-й звук не начинается; склейка блоков звука совпадает с одним
  длинным блоком.
- [ ] 6.2 Действие `duck` и `duckForCharacter` звукового слоя: до уровня за 0,15 с, возврат за 0,5 с, глубочайшее из
  нескольких. Проверка: огибающая без скачка больше шага (как 4.3 `add-stream-runner`).
- [ ] 6.3 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 7. Слой «Персонаж»

- [ ] 7.1 `plugins-dev/streamScene/character/player.ts` (чистый, design Д8): все правила таблицы Д8 с умолчаниями §6 —
  выбор из «давно не игравшей» половины, запасная цепочка, срочные и спокойные, `minPlayedSec`, слот ожидания 15 / 8 с,
  заряд 1,6 с и склейка 0,12 с, доля скуки при длительном `bored`, редкие, «смотрит в камеру» не чаще 120 с, перерыв
  «ушёл → нет → вернулся (удивлённым)». Проверка: случай `streamScene-character.mjs` — сценарии «Персонаж» спеки; час
  симуляции с одним зерном — тот же список клипов; ни один клип не повторяет текущий; «смотрит в камеру» — не чаще
  120 с.
- [ ] 7.2 Тип слоя `character` в «Сцене»: пул из 4 `<video muted>`, кадр за тактом (`followAction`), офлайн — перемотка в
  `prepare`, `fit: contain`, растушёвка по состояниям, звук клипа источником с `gainDb`, приглушение музыки, упакованная
  прозрачность (если у файла `media.packedAlpha` — сборка шейдером WebGL на холсте слоя). Проверка: стенд окна эфира —
  персонаж из 18 состояний 30 минут на локальный приёмник: склеек не видно, звук клипов с ними в такт, потерь кадров не
  больше, чем без персонажа.
- [ ] 7.3 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 8. Музыка

- [ ] 8.1 Звуковой слой v2 (design Д11): `gainDb` трека, `crossfadeSec` (равная мощность), `useTails` по `media.tailSec`;
  v1 и `crossfadeSec: 0` — как раньше. Проверка: случай — стык с хвостом начинается до тишины; громкость двух треков с
  разным `gainDb` одинакова; v1-сцена звучит побайтно как в `0.1`.
- [ ] 8.2 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 9. Машина: ссылки v2, линия «Сцены», перевод клипов, отчёт

- [ ] 9.1 `streamTask.ts` и Rust-сбор ссылок (design Д14): поля состояний персонажа, `src` звуков действий, карточки
  пресетов из действий `style`; линия «Сцены» по `STREAM_SCENE_LINES`, нет в наборе — `released` с причиной. Проверка:
  `npm run plugins:check` (случай `stream-task.mjs` на примере v2 — список ссылок полный); mock-очередь — сцена v2 на
  наборе без `streamScene@0.2` возвращена с причиной.
- [ ] 9.2 `storage/types.rs`, `client.rs`: поле `media` у файлов ответа `files` (терпимо, `#[serde(default)]`); карта
  ссылка → файлы окна несёт `media` (design Д10). Проверка: `cargo test` (разбор ответа с `media` и без);
  `cargo check`.
- [ ] 9.3 Проверка прозрачности окна эфира (design Д12): встроенный ролик 64×64 при первом эфире на версию программы,
  итог в настройках и в журнале; `stream_window_state('alpha', …)` (регенерация `src/bindings.ts`, если тип изменился).
  Проверка: на macOS итог совпадает с 1.2; `npx tsc --noEmit`.
- [ ] 9.4 `stream/alpha.rs`: перевод при подготовке (А, затем Б по итогу 1.5), проба декодера `libvpx-vp9` и
  прозрачности `hevc_videotoolbox` с кешем по версии ffmpeg, кэш переводов `library-cache/converted/` с удержанием
  задачей и общим вытеснением, ход в `metrics.prepare` (`phase: 'convert'`), строка воркера «Перевожу клипы N из M»; нет
  способа — предупреждение. Проверка: `cargo test` (выбор способа по пробе, ключ кэша); на машине — 51 клип образца
  переводятся один раз, второй эфир — без перевода.
- [ ] 9.5 `metrics.reaction` (имя и время последнего правила, ≤ 200 знаков) и `metrics.reactions` (число за эфир) — из
  `journal()` сцены в отчёт `live`. Проверка: mock-очередь — отчёт несёт поля после срабатывания.
- [ ] 9.6 Документация: `ARCHITECTURE.md` — формат v2 и выбор линии «Сцены», перевод клипов, кэш переводов. Проверка:
  ссылки из design ведут на разделы.
- [ ] 9.7 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 10. Витрина и прогон на истории

- [ ] 10.1 `trigger(ruleId, data?)` и `journal()` (design Д13): витрина без условий, пауз и разогрева, баннер срочный,
  подставные данные; журнал до 2000 записей. Проверка: случай — `trigger` даёт баннер, звук и `act` сразу; журнал
  содержит запись.
- [ ] 10.2 `SceneInit.replay`: слои графика — `mode: 'interval'` за период со скоростью, правила и плеер по времени
  такта, офлайн-режим. Проверка: случай на записанных свечах — прогон 6 часов ×30 даёт журнал; повтор — тот же журнал.
- [ ] 10.3 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 11. Сквозная проверка и выпуск

- [ ] 11.1 С локальной копией сайта (`add-stream-reactions` сайта): сцена «Как в Den» из «Сцены» (график «Den 3D», персонаж из
  карточки «Персонажи», музыка, «Звуки событий», баннер) → эфир на локальный приёмник 30 минут: баннеры, звуки,
  эффекты, реакции персонажа видны и слышны в `proto.flv`; `metrics.reaction` в «Стриме». Проверка: шаги и
  результат записаны в этой задаче.
- [ ] 11.2 `streamScene@0.2` и `chart@0.2` проходят dry-run выпуска (`release-plugins.mjs --dry-run --ephemeral-key
  --offline-state --plugins streamScene,chart`). Проверка: dry-run зелёный.
- [ ] 11.3 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`,
  `cargo test`.

## Workflow follow-up

- Сайт вписывает `REACTIONS_TASK_MIN_APP` = выпуск программы с группой 9.
- Архивировать после `add-stream-runner`, `add-chart-plugin` и `add-chart-3d` (дельты опираются на них).
