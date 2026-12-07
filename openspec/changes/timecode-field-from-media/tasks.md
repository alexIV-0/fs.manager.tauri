# Tasks

Проверка: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `npm run plugins:check`. `cargo check`
не нужен: Rust не меняется.

## 1. Договор и программа

- [x] 1.1 `kit/plugin/contract.ts`: смысл связи у `timecode`; копия `innovation-hub/lib/plugins/contract.ts` побайтно
  (`cmp`).
- [x] 1.2 `src/Utils/pluginNodeV2.ts`: `fieldAcceptedTypes('timecode')` → `timecode`, `string`, `video`, `audio`.
- [x] 1.3 `src/PROCESSING/runPluginV2.ts`: `callArgsV2` отдаёт `mediaLinks`, `runPluginV2` подставляет
  `getInfo().durationInSeconds`; не узнали — ошибка шага.
- [x] 1.4 Проверки: ожидания типов входа в `scripts/plugins-check.mjs` и `scripts/plugin-cases/AIstyledVid.mjs`
  обновлены; случай `cutSegment` проверяет на машине связь-аудио (6,75 → `-t 6.75`), таймкод связью без `getInfo`
  и ошибку при длительности 0. `tsc` приложения и плагинов, `plugins:check` (8003) проходят.

## 2. Проверка у владельца

- [ ] 2.1 NODE_WIN: в поле «Длина» ноды «Вырезать сегмент» подключается выход видео или звука; тестовый запуск
  режет кусок длиной в этот файл.
