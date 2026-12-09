# Tasks

Парное изменение сайта — `innovation-hub/openspec/changes/add-plugin-service-calls`. Договор (группа 1) правится в обоих репозиториях одновременно. Сайт выкатывается раньше программы.

## 1. Договор и сборщик

- [x] 1.1 `kit/plugin/contract.ts`:
  - `SiteContext.services` (`request`, `download`, `billing`, `callbackUrl`);
  - `RunPending`, `PollFn`, `RunFn` с ответом «в работе»;
  - `services:${string}` в `SITE_OPTIONS_SOURCES`.

  Побайтно та же копия, что `innovation-hub/lib/plugins/contract.ts`. Проверка: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`; сверка копии на сайте (`pnpm plugins:check`) зелёная.
- [x] 1.2 `kit/plugin/define.ts` — `defineRun` принимает ответ `pending`, `definePoll` для экспорта `poll`. `plugins-dev/_packScripts/build-plugin-v2.js` сохраняет экспорт `poll` в `run.js`; проверка формата — `poll` только функция. Проверка: `npm run plug:release:test`; `npx tsc --noEmit -p plugins-dev/tsconfig.json`.

## 2. Сейф: запрос с ключом в Rust

- [x] 2.1 `vault_commands.rs`: схема авторизации и разрешённые источники сервиса из ответа сайта хранятся в `vault/accounts.json` рядом с адресом; у ручной учётки — `bearer` и её `base_url`. Проверка: `cargo test` — разбор ответа с `authScheme` и `apiOrigins` и без них.
- [x] 2.2 IPC `vault_service_request`:
  - копия по задаче → без задачи → связка ОС;
  - проверка источника;
  - подстановка ключа по схеме, вырезание заголовков схемы из `headers`;
  - `body_file` потоком;
  - тайм-аут 30 с, тело ответа до 20 МБ.

  Регистрация в `lib.rs`, регенерация `src/bindings.ts`. Проверка: `cargo test` с подставным HTTP-сервером — ключ в нужном заголовке, чужой адрес отклонён, ключа нет в ответе IPC; `cargo check`; `npx tsc --noEmit`.

## 3. Копии ключей под задачу

- [x] 3.1 Адрес копии `task/<taskId>/<слаг>/<метка>` для выдачи под задачу; `known` — версии этой задачи. Проверка: `cargo test` — две задачи с меткой `main` и разными ключами не подменяют друг друга.
- [x] 3.2 IPC `vault_forget_task(task_id)`; `runTask.ts` зовёт её в `finally` (`done`, `error`, `released`). Регенерация `bindings.ts`. Проверка: `cargo test` — после забывания копии нет; `npx tsc --noEmit`, `cargo check`.
- [x] 3.3 `vault_get_secret` и `vault_service_request` принимают `task_id`. Хозяин передаёт номер задачи элемента: `description` задачи с сайта, `machineContext`. Проверка: прогон задачи с подставным сайтом (`npm run plugins:check`, случай воркера) — плагин под задачей получает ключ задачи, после задачи ключа нет.

## 4. Хозяин плагина v2 на машине

- [x] 4.1 `src/PluginAPI/machineContext.ts` — `ctx.services`:
  - `request` → `vault_service_request` (проверка `bodyFile` по входам и tmp);
  - `download` → `http.download` (только `https`, без локальных адресов);
  - `billing` копит записи шага;
  - `callbackUrl = null`.

  Проверка: `npx tsc --noEmit`; случай с подставной IPC в `plugins:check`.
- [x] 4.2 `src/PROCESSING/runPluginV2.ts` — цикл `pending` → пауза → `poll`, «Стоп», предел 2 ч, нет `poll` → ошибка. Проверка: `npm run plugins:check` — подставной плагин дважды «в работе», потом выходы; «Стоп» во время паузы прерывает шаг.
- [x] 4.3 Отчёт номеров работ после шага — `vault_report_usage` с `jobs`; недошедший — в `vault/pending-usage.json`, повтор на пульсе демона. Регенерация `bindings.ts`, если меняется сигнатура. Проверка: `cargo test` — отчёт копится и уходит при появлении сети; `cargo check`; `npx tsc --noEmit`.
- [x] 4.4 Гейт `vendorAccountsGate.ts` читает поля `services:<слаг>` из `node.json` плагинов v2, в том числе в задаче с сайта. Проверка: `npx tsc --noEmit`; задача с нодой HeyGen-липсинк без учётки не берётся, причина называет ноду.

## 5. Плагин `heygenLipsync`

- [x] 5.1 `plugins-dev/heygenLipsync` (`plugin.json`, `node.ts`, `run.ts` с `run` и `poll`) по навыку `new-plugin`:
  - сверка длин;
  - ассеты;
  - `POST /v3/lipsyncs`, опрос, скачивание видео и SRT;
  - `billing` с моделью;
  - `minApp` — версия программы.

  Проверка: `npm run plug:build heygenLipsync`; `npx tsc --noEmit -p plugins-dev/tsconfig.json`.
  - 2026-12-09: `minApp` = `0.4.0` — номер выпуска, в котором выходит `ctx.services` (владелец: выпуск через GitHub
    ещё не собирался, сборка оставляет номер `package.json`). Было `0.4.1` — каталог не отдал бы сборку программе
    0.4.0. Пересобрано в `distr-plugins/heygenLipsync@0.1`.
- [x] 5.2 Случай `scripts/plugin-cases/heygenLipsync.mjs`:
  - подставной `services`;
  - тела запросов совпадают с ожиданиями ноды сайта (`innovation-hub/lib/playground/heygen/adapter.ts`, `heygenLipsync`);
  - ключа нигде нет;
  - ветки готово, ошибка, отказ по длинам.

  Проверка: `npm run plugins:check`.
- [ ] 5.3 Ручная проверка владельцем: тот же ролик на машине (Play в окне нод, учётка команды) и на сайте. Проверка: видео и субтитры одинаковы; на сайте одна строка расхода на работу у каждого запуска.

## 6. Выбор команды для токена главного сайта

- [ ] 6.1 `TabKeys.tsx` — выбор «Команда» у токена с рамкой «вся площадка» (список `teams` из ответа ключей); `vault_sync_from_site` принимает `team_id`. Регенерация `bindings.ts`. Проверка: `npx tsc --noEmit`, `cargo check`; на локальной копии сайта админ видит ключи сайта и ключи выбранной своей команды, чужую команду выбрать нельзя.
  - Осталось: живой UI выбора команды не открывался. Автоматика и серверная часть проверены: tsc ×2, cargo check/test; ответ сайта с ключами сайта/своей команды и 403 на чужую — в `plugin:services:check`.

## Workflow follow-up

- Перевод `AIcomfyUI_v2`, VK, YouTube, Telegram на `ctx.services` и запрет `vault.getSecretValue` для v2 — отдельным изменением.
- Остальные ноды HeyGen плагинами — после приёмки липсинка.
