# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-scene-composition` (вложение ссылкой и развёртка,
таймлайн, пульт, расписание в интерфейсе). Опирается на `add-stream-runner` (сцена, канал команд; файлы
`plugins-dev/streamScene/` и `kit/plugin/contract.ts` не трогать до конца её группы 4) и `add-stream-reactions`
(формат v2, наложения, правила блоков, действие `block`). Решения — design Д1–Д7. Новых IPC-команд нет; меняется тип
сообщения Channel окна эфира — регенерация `src/bindings.ts` (`cargo test --manifest-path src-tauri/Cargo.toml
export_bindings`), если он в specta.

## 1. Договор и разбор

- [ ] 1.1 `kit/plugin/contract.ts`: `SceneTransitionV1`, `SceneBlockV1`, `blocks` в `StreamSceneV2`, `block` у слоя и
  правила, правило развёрнутых id, пределы развёрнутой сцены в `STREAM_SCENE_LIMITS_V2`, `SceneInstance.showBlock`,
  `blocksState`, команда `switch`, `progressSec` в ответе на отчёт (design Д1, Д5). Копия сайта — сайт 2.1. Проверка:
  обе `tsc`.
- [ ] 1.2 Разбор нагрузки (`streamTask.ts`): развёрнутые id с `~`, уникальность, пределы (201 слой, 257 КБ, третий
  видимый 3D, пятый 3D, второй `banner` в блоке — ошибки), `block` ссылается на существующий блок, `source` плашки
  `left~chart` — на существующий развёрнутый слой; пример сцены с блоками в `scripts/plugin-cases/fixtures/` (тот же,
  что у сайта). Проверка: `npm run plugins:check`.
- [ ] 1.3 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 2. Блоки, переходы, время блока, окна в «Сцене»

- [ ] 2.1 `plugins-dev/streamScene/blocks.ts` (чистый, design Д2–Д4, Д6): огибающие блоков, группы, переходы `cut` /
  `fade` / `dipToBlack`, «через чёрный» при 3D сверх предела, окна, время блока. Проверка: случай
  `scripts/plugin-cases/streamScene-blocks.mjs` — сценарии спеки «Переходы», «Время блока», «Окна времени»; один ряд
  запросов дважды — одинаковые огибающие.
- [ ] 2.2 «Сцена»: прозрачность и звук слоёв × огибающая их блоков (звук — равной мощностью), `idle` при `g = 0`,
  смещение времени слоёв блока (`followAction`, плеер персонажа), подготовка перед показом (≤ 0,5 с в эфире, полностью
  в офлайне), прогрев скрытых 3D, правила блока молчат, пока он не показан. Проверка: случай — скрытый блок не звучит и
  его правило не срабатывает; стенд окна эфира — плавный переход двух блоков с музыкой без провала громкости и без
  потерь кадров сверх обычного.
- [ ] 2.3 Проверка группы: `npm run plug:build streamScene`, `npm run plugins:check`, `npx tsc --noEmit`,
  `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 3. Переключение в эфире

- [ ] 3.1 `showBlock` и `blocksState` (design Д5): группа, `forSec` и возврат, `manual` отменяет возвраты, наложение
  переживает `apply`. Проверка: случай — сценарии спеки «Показ блока»; `apply` той же сцены с другим текстом держит
  показанный блок.
- [ ] 3.2 Rust: команда `switch` в `client.rs` / `types.rs` (терпимый разбор), сообщение Channel `Switch` в окно, `ack`
  с причиной; `metrics.block`, `metrics.blockSince`; `progressSec` из ответа на 10 минут в `reporter.rs`. Проверка:
  `cargo test` (разбор ответа с `switch` и `progressSec`; частота возвращается через 10 минут); mock-очередь
  (`storage/mock.rs`) — `switch` по сценарию доходит до окна, `ack` в следующем отчёте.
- [ ] 3.3 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`.

## 4. Расписание

- [ ] 4.1 Расписание в `blocks.ts` (design Д7): каждые N минут в :MM по поясу сцены или от начала эфира, на S секунд,
  возврат, два в одну минуту, ручное в окне. Проверка: случай — сценарии спеки «Реклама раз в час», «Ручное в окне
  расписания»; смена часа и пояса.
- [ ] 4.2 Проверка группы: `npm run plugins:check`, `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check`.

## 5. Сквозная проверка и выпуск

- [ ] 5.1 С локальной копией сайта: сцена «Шоу» из блоков «Утро», «Студия», «Реклама» (расписание раз в 5 минут на
  20 с), эфир на локальный приёмник 20 минут: переключение с пульта за ~1 с с плавным переходом, реклама по
  расписанию, `metrics.block` на странице. Проверка: шаги и результат записаны в этой задаче.
- [ ] 5.2 `streamScene@0.2` проходит dry-run выпуска. Проверка: dry-run зелёный.
- [ ] 5.3 Проверка группы: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`,
  `cargo test`.

## Workflow follow-up

- Сайт вписывает `COMPOSITION_TASK_MIN_APP` после выпуска программы.
- Архивировать после `add-stream-runner` и `add-stream-reactions`.
