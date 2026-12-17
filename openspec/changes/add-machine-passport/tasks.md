# Tasks

Парное изменение на сайте — `innovation-hub/openspec/changes/add-machine-capabilities`. Порядок выката — design,
Migration Plan. Решения владельца — proposal, «Решения владельца».

## 1. Договор: метки и поле `needs`

- [x] 1.1 `kit/plugin/contract.ts`: `MACHINE_LABELS`, `MachineLabel`, `COLOR_TYPE_LABEL`, `pluginLabels`,
  `PluginManifestV2.needs?` (design Р9); `COLOR_TYPE_REQUIRES_EXECUTABLE` в `src/types/appSettings.ts` — из
  `COLOR_TYPE_LABEL`. Проверка: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`.
- [x] 1.2 Упаковщик `plugins-dev/_packScripts/v2-format.js`: `needs` в `MANIFEST_KEYS`, проверка «непустой список из
  `MACHINE_LABELS`», понятная ошибка на чужую метку. Проверка: `npm run plugins:check` (зеркало договора), случай с
  `needs: ["blender"]` отклоняется.
- [x] 1.3 `needs: ["whisper"]` в `plugins-dev/transcribeVA/plugin.json`. Проверка: `npm run plugins:check`, собранный
  `plugin.json` в `distr-plugins/` содержит поле; `cargo check` — Rust-код поле пропускает.

## 2. Поиск программ (Rust)

- [x] 2.1 `src-tauri/src/passport/apps.rs`: путь из `programPaths.json` → стандартные места (design Р3), старшая
  версия, версия через `plutil` / PowerShell с таймаутом, пороги AE 26 и Moho 12 (Р5); ffmpeg/ffprobe и модели
  whisper (Р3).
  Проверка: юнит-тесты на выбор старшей версии и сравнение с порогом; `#[ignore]`-тест живого поиска на этой машине
  находит AE 26.3.0; `cargo check`.
- [x] 2.2 Проверка запуска AE `aerender -version` с таймаутом 60 с; ошибка → `reason`, без метки. Проверка:
  `#[ignore]`-тест на этой машине; замерить время и записать в design (риск про тяжёлый `aerender`).
- [x] 2.3 Вписывание найденного пути в пустой `programPaths.json` (Р4), событие для перечитывания
  `programPathPattern_store`. Проверка: юнит-тест — пустой путь заполняется, непустой не меняется; `cargo check`.

## 3. Железо и проверка стрима (Rust)

- [x] 3.1 `passport/hardware.rs` — ОС, процессор, ядра, память, место на диске, видеокарта командами ОС с таймаутом
  (Р6; без `sysinfo` — см. «Расхождения» в design). Проверка: `cargo check`, `#[ignore]`-тест печатает
  железо этой машины.
- [x] 3.2 `passport/stream_check.rs`: команда ffmpeg из Р7, выбор кодировщика по `ffmpeg_hw_probe`, скорость,
  пороги, таймаут, кеш `machine_passport.json` с ключом и `STREAM_CHECK_VERSION`. Проверка: юнит-тест ключа кеша
  (смена любой части → проверка нужна); `#[ignore]`-тест живой проверки на ffmpeg программы печатает скорость;
  `cargo check`.

## 4. Паспорт: сборка, команды, отправка

- [x] 4.1 `passport/mod.rs`: сборка паспорта, состояние, флаг «идёт проверка», событие `machine-passport-changed`;
  запуск `refresh` из MAIN_WIN после загрузки плагинов (см. «Расхождения» в design). Проверка: `cargo check`; программа
  стартует без задержки окна (на глаз, `npm run tauri dev`).
- [x] 4.2 IPC-команды `machine_passport_get`, `machine_passport_refresh`, `machine_passport_stream_check(force)`,
  регистрация в `lib.rs`, регенерация `src/bindings.ts` (`cargo test export_bindings`). Проверка: `cargo check`,
  `npx tsc --noEmit`.
- [x] 4.3 `client.rs` — `queue_passport` через `queue_call("passport", …)`; отправка из `storage_connect` после
  старта демона и по изменению паспорта при подключённом хранилище; путей в теле нет; отказ — строка в журнале.
  Проверка: тест в `storage/service/tests.rs` на тело запроса (нет `path`, есть `labels`); на локальном сайте с
  `add-machine-capabilities` метки видны в списке машин; на сайте без него программа работает, в журнале одна строка.
- [x] 4.4 Описание действия `passport` в `ARCHITECTURE.md` (раздел про связь с сайтом). Проверка: раздел есть,
  формат совпадает с design Р8.

## 5. Окно настроек

- [ ] 5.1 MAIN_WIN: запуск проверки стрима после загрузки плагинов, только в простое воркера и обработки (Р2),
  отложенный запуск по смене состояния. Проверка: `npx tsc --noEmit`; при запущенном воркере с задачей проверка не
  стартует, после её конца стартует.
- [ ] 5.2 Блок «Эта машина» в `TabPaths.tsx` (Р10): метки `@kit/ui/badge`, программы с версиями и источником пути,
  железо, итог проверки стрима, «Перепроверить»; обновление по событию `machine-passport-changed`. Проверка:
  `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `cargo check`; блок виден в `npm run tauri dev`,
  кнопка гоняет проверку заново.

- [ ] 5.3 Скачанные модели whisper при пустой настройке подключаются сами при запуске (`machinePassport.ts`,
  `connectDownloadedWhisperModels`; находка владельца 2026-12-17: настройка в localStorage окна, у dev и собранной
  программы — своя). Заданная вручную папка не трогается. Проверка: `npx tsc --noEmit`; в собранной программе с пустой
  настройкой и скачанными моделями после запуска в «Путях» стоит папка, в паспорте — `whisper`.

- [ ] 5.4 Модели whisper качаются, ищутся и удаляются в подключённой папке «whisper» (можно на другом диске; пустую
  заводим), без неё — в папке программы, которая после первой скачанной модели подключается сама; подключённую папку
  скачивание больше не переключает (решение владельца 2026-12-17). Команды `deps_*_whisper_model(s)` получили
  необязательный `dir`. Проверка: `cargo check`, `npx tsc --noEmit` — проходят; глазами: выбрать пустую папку на
  другом диске → «Скачать» кладёт модель туда, настройка не меняется.

## 6. Сквозная проверка

- [ ] 6.1 На этой машине с локальным сайтом (`add-machine-capabilities`): чистый `machine_passport.json` → запуск →
  метки `ae` и (по итогу) `stream` видны в программе и в «Удалённом доступе» сайта; повторный запуск проверку не
  гоняет; «Перепроверить» гоняет. Проверка: результат записан в задаче, `cargo check` и обе `tsc` чистые.

Сделано по 4.3 (2026-12-17): настоящий паспорт этой машины (`живой_паспорт_для_сайта`) проходит схему сайта
`lib/pipeline/machine-passport.ts` без единого отброшенного поля; приём на сайте `mch_` и `rc_` проверен сайтовой
сквозной проверкой (curl на локальной копии). Через саму программу против локального сайта не гонялось — это 6.1.

Не сделано без запуска программы (5.1, 5.2, 6.1): глазами проверить блок «Эта машина» и запуск проверки стрима в
простое в `npm run tauri:dev`. Не запускалось намеренно: программа подключилась бы к боевому сайту с токеном
владельца, а вторая копия рядом с рабочей делит с ней папку данных.

## Workflow follow-up

- Новые сборки `aeProcess`, `mohoProject`, `mohoRender` — в каталог через CI плагинов (`plugins.yml`).
- После выката — скопировать `kit/plugin/contract.ts` на сайт (`innovation-hub/lib/plugins/contract.ts`, задача 1.1
  сайта).
- Архивация (`/opsx:archive`) — после выката обоих изменений.
