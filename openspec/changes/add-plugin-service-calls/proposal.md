# Внешние сервисы плагинами на машине: вызов через хозяина, ключ только под задачу

## Why

Решения владельца 2026-12-08: внешние сервисы — плагинами, общими для сайта и программы. Тогда цепочку «ffmpeg → HeyGen → ffmpeg» можно отдать одной машине, и она сама вызовет сервис. Ключ подставляет хозяин по метке учётки, код плагина его не видит. Ключ, выданный сайтом, живёт на машине только на время работы и стирается после задачи. Сейчас машинный плагин получает ключ в руки, а копия ключа с сайта живёт до перезапуска программы.

Связанные изменения:
- сайт — `innovation-hub/openspec/changes/add-plugin-service-calls`: договор, мост песочницы, выдача ключей, учёт, ключи сайта в «Плейграунде»;
- общий план плагинов — `add-plugin-catalog` (здесь); договор v2 — `add-portable-plugins`;
- план 1 `add-playground-machine-steps` (сайт и программа) — вместе с этим изменением даёт цепочку целиком на машине.

## Что уже есть

- **Учётка по метке.** Поле `optionsFrom: 'services:<слаг>'` (`kit/plugin/contract.ts`), выбор в NODE_WIN — `ServiceAccountDDM` (тянет учётки с сайта: `src/NODE_WIN/nodes/properties/ServiceAccountDDM.tsx:119`). Пример — `plugins-dev/AIcomfyUI_v2/node.ts:15`.
- **Ключ сейчас приходит плагину в руки.** `ctx.machine.vault.getSecretValue` (`kit/context.ts:119-124`, IPC `vault_get_secret` — `src-tauri/src/commands/vault_commands.rs:561-604`), запрос — `ctx.machine.http.fetch` (`kit/context.ts:87-91`). Так работает `plugins-dev/AIcomfyUI_v2/run.ts:24-26`; VK — через `accounts.getToken` (`plugins-dev/autoPostVK/run.ts:131`).
- **Сейф.** Учётки, заведённые руками, лежат в связке ОС. Ключи с сайта — только в памяти процесса, со сроком жизни (`vault_commands.rs:9-36`, `:318-352`). Адрес копии — `(слаг, метка)` (`:355`): две задачи разных владельцев с одинаковой меткой `main` делят одну ячейку памяти. Явного стирания после задачи нет.
- **Гейт перед задачей** просит у сайта ключи только нужных сервисов и с `taskId` (`src/PROCESSING/utils/vendorAccountsGate.ts:164`, IPC `vault_sync_from_site` — `vault_commands.rs:644`). Слаги узнаёт из `ui.json` v1 (`vendorAccountsGate.ts:98-112`) — поля плагинов v2 он не читает.
- **Учёт.** `vault_report_usage` — единицы по сервису, без номеров работ.
- **Исполнение v2.** `ctx` машины собирает `src/PluginAPI/machineContext.ts`, шаг выполняет `src/PROCESSING/runPluginV2.ts` (`run` — `:368`). Задача с сайта и продление аренды — `src/PROCESSING/remoteWorker/runTask.ts`.

## What Changes

**Минимальная версия:**
- **Договор** — та же правка, что на сайте, побайтной копией `kit/plugin/contract.ts`:
  - `ctx.services` (`request`, `download`, `billing`, `callbackUrl`);
  - ответ `run` «в работе» и экспорт `poll` в `run.js`.
- **Ключ подставляет Rust.** Новая команда `vault_service_request` берёт ключ из сейфа, проверяет адрес по разрешённым источникам сервиса (каталог сайта отдаёт их вместе с учётками), подставляет ключ по схеме авторизации и делает запрос через reqwest. В renderer и в плагин ключ не попадает. `ctx.services.request` машины ходит только через неё; `bodyFile` читает файл в Rust.
- **Ключ — только под задачу:**
  - копии с сайта привязаны к задаче и владельцу учётки, а не только к паре «слаг + метка»;
  - после задачи (готово, ошибка, возврат в очередь) копии этой задачи стираются;
  - без задачи (отладка, Play в окне нод) действует срок жизни копии, как сейчас.
- **Гейт учёток понимает плагины v2:** слаг — из `node.json` (поля `optionsFrom: 'services:<слаг>'`), а не только из `ui.json` v1.
- **Опрос на машине.** `runPluginV2` ведёт цикл: `run` вернул `pending` → пауза `afterSec` (по умолчанию 15 с) → `poll`, пока не придут выходы или ошибка. Цикл слушает «Стоп» (`signal`), а для задачи с сайта продлевает аренду, как длинный шаг AE.
- **Учёт.** `ctx.services.billing` копит номера работ шага. После шага они уходят на сайт отчётом о расходе по задаче (`jobs` — поле парного изменения). Без задачи — с `runId` локального прогона.
- **Плагин `heygenLipsync`** (`plugins-dev/heygenLipsync`, `hosts: ['site', 'machine']`):
  - поля: учётка, режим, длина;
  - входы: видео, аудио; выходы: видео, субтитры;
  - файлы уходят ассетами HeyGen, длины сверяются до отправки, есть `poll`;
  - `minApp` — версия программы с `ctx.services`.

  Проверка плагина сверяет тела запросов с нодой сайта.
- **Выбор команды при токене главного сайта.** В «Настройки → Ключи» у токена админа — выбор команды, ключи которой показывать и брать для отладки. Ключи сайта видны всегда.

**Потом:**
- Перевод `AIcomfyUI_v2`, VK, YouTube, Telegram на `ctx.services`, после чего — запрет `vault.getSecretValue` для плагинов v2.
- Остальные ноды HeyGen плагинами (аватар по фото, «Голос», HeyGen Voice). Нужны память «картинка → аватар» у хозяина (`ctx.services.memo`) и выбор голоса в окне плагина через хозяина.

## Не входит

- **Как цепочка с сайта попадает на машину** — очередь, формат задачи, файлы через зеркало (план 1 `add-playground-machine-steps`).
- **Пресеты** (план 3 `add-preset-library`).
- **Изменения окон LOG_WIN и PREVIEW_WIN.**
- **Новые сервисы в каталоге,** кроме схемы авторизации HeyGen (её заводит сайт).

## Варианты

Общие для обеих сторон — в proposal сайта («Варианты» 1–3; рекомендации: общий `ctx.services`, ключи сайта людям пока не выдаются, точка опроса). Свой вопрос программы — где подставляется ключ:
- А) **В Rust** (`vault_service_request`). + Ключ не выходит из Rust-процесса, renderer его не видит; запрос идёт через reqwest, как `http.fetch`. − Новая IPC и разбор схем авторизации в Rust.
- Б) **В JS-хозяине** (`machineContext` получает ключ через `vault_get_secret` и сам кладёт его в заголовок `http.fetch`). + Меньше кода. − Ключ в памяти renderer, где живут плагины с полным доверием: плагин v1 рядом может его прочитать.
- **Решено владельцем 2026-12-08: А.**

## Что задевает

- **Окна:**
  - NODE_WIN — исполнение v2, гейт, `ServiceAccountDDM` для полей v2;
  - MAIN_WIN — «Настройки → Ключи», выбор команды.
- **Rust:**
  - `src-tauri/src/commands/vault_commands.rs` — запрос с ключом, копии под задачу, стирание, команда на выбор;
  - `src-tauri/src/storage/*` — `vault_keys` с `teamId`, отчёт с `jobs`;
  - `src-tauri/src/lib.rs` — регистрация команд;
  - `src/bindings.ts` — регенерация.
- **Плагины:** новый `heygenLipsync`. Договор `kit/plugin/contract.ts`, `kit/plugin/define.ts` (`defineRun` с `pending`, `definePoll`), сборщик (`poll` в `run.js`).
- **Договор с сайтом** меняется — парное изменение `innovation-hub/openspec/changes/add-plugin-service-calls`.

## Capabilities

### New Capabilities
- `plugin-services`: вызов внешнего сервиса плагином на машине — ключ подставляет Rust по метке, только разрешённые адреса; ключ под задачу стирается после неё; опрос долгой работы; номера работ в отчёт сайту; плагин HeyGen-липсинк.

### Modified Capabilities
<!-- Основных спек в программе пока нет (openspec/specs/ пуст); требования договора v2 живут в незаархивированных изменениях `add-portable-plugins` (plugin-hosts) — здесь не правятся. -->

## Impact

- **Код:**
  - `kit/plugin/contract.ts`, `kit/plugin/define.ts`, `plugins-dev/_packScripts/build-plugin-v2.js` (экспорт `poll` в `run.js`);
  - `src/PluginAPI/machineContext.ts`, `src/PROCESSING/runPluginV2.ts`, `src/PROCESSING/utils/vendorAccountsGate.ts`, `src/PROCESSING/remoteWorker/runTask.ts` (стирание по концу задачи);
  - `src/MAIN_WIN/options/tabs/TabKeys.tsx`;
  - `src-tauri/src/commands/vault_commands.rs`, `src-tauri/src/storage/*`.
- **Плагин:** `plugins-dev/heygenLipsync`, случай `scripts/plugin-cases/heygenLipsync.mjs`.
- **Раздача:** через каталог сайта (`npm run plugins:publish`). Старые программы сборку с новым `minApp` не берут.
