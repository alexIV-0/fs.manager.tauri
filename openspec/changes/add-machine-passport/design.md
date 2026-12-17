# Design: паспорт машины

## Context

Зачем — см. proposal.md. Что важно для решения:

- Пути к программам живут в `programPaths.json` (Rust: `program_paths_get/set`, `settings_commands.rs`; TS:
  `programPathPattern_store`). Плагины получают их через `description.programmPath` (`machineLocals.ts`). Значит,
  метка без пути в настройках бесполезна: плагин пути не увидит.
- Владелец указывает AE путём к `.app` (на этой машине — `/Applications/Adobe After Effects 2026/Adobe After Effects
  2026.app`). Рядом с ним в папке установки лежит `aerender`, версия читается
  `plutil -extract CFBundleShortVersionString raw …/Info.plist` (`26.3.0`).
- Что занято (воркер, локальная обработка), знает только фронт MAIN_WIN (`useWorker_store`, обработка). Rust этого
  не знает.
- Демон хранилища стартует в `storage_connect` и шлёт запросы через `StorageService` / `client.rs`
  (`queue_call` добавляет `machineUuid` и `hostname`).
- Проверка кодировщиков `ffmpeg_hw_probe` уже кеширует результат в `hw_caps.json` по ключу «путь + версия ffmpeg».

## Goals / Non-Goals

**Goals:**
- Запуск программы не замедляется: всё тяжёлое — в фоне.
- Тяжёлая проверка стрима — один раз на сочетание «ffmpeg + видеокарта + версия программы + версия проверки».
- Паспорт собирается в одном месте (Rust), фронт его только показывает и говорит, когда можно гонять проверку.

**Non-Goals:**
- Не проверяем лицензию AE и Moho. Короткий запуск `aerender -version` — максимум.
- Не меряем исходящий канал.

## Decisions

## Расхождения с планом, найденные при реализации (2026-12-17)

- **Р2:** `refresh` запускает MAIN_WIN, а не `setup()`: папка моделей whisper и рабочая папка живут в localStorage
  окна, Rust их не знает. Они приходят аргументами `RefreshInput`. Запуск — после загрузки плагинов.
- **Р3:** `aerender -version` у AE 2026 печатает `aerender version 26.3x87` и выходит с кодом 15. Признак живого
  aerender — напечатанная версия, а не код. Замер: мгновенно.
- **Р6:** крейт `sysinfo` не добавлен: всё командами ОС (macOS — `sysctl`, `sw_vers`, `system_profiler`, `df`;
  Windows — один вызов PowerShell с JSON). Новой зависимости и скачивания крейтов нет.
- **Р8:** паспорт отправляет демон хранилища на такте `ping` (~30 с), если этот вид паспорта ещё не дошёл: так
  одним местом покрыты подключение, изменение и повтор после сбоя сети. `storage_connect` сбрасывает отметку «дошло».
- Команды — в `commands/passport_commands.rs` (правило `src-tauri/CLAUDE.md`: команды по модулям в `commands/`),
  логика — в `src-tauri/src/passport/`.

### Р1. Модуль `src-tauri/src/passport/`

Части:
- `apps.rs` — поиск AE и Moho, версия, проверка запуска;
- `hardware.rs` — железо;
- `stream_check.rs` — проверка стрима;
- `mod.rs` — сборка паспорта, кеш, состояние, событие, отправка.

Состояние — `Mutex<Option<Passport>>` в `tauri::State`.

Команды IPC:
- `machine_passport_get` → текущий паспорт или `null`;
- `machine_passport_refresh` → поиск программ и железо заново, без проверки стрима;
- `machine_passport_stream_check(force)` → проверка стрима, если нужна (или всегда при `force`).

Любое изменение паспорта → событие Tauri `machine-passport-changed` с паспортом. Отправка на сайт — из Rust, если
хранилище подключено.

*Почему не в TS:* поиск по диску, `plutil`/PowerShell, запуск ffmpeg и замер времени — это Rust-сторона. Так же
устроен `ffmpeg_hw_probe`.

### Р2. Кто когда запускает

- **Старт:** `lib.rs` `setup()` после `machine::init` запускает в фоне `refresh`. Результат кладётся в состояние и
  кеш, событие уходит в окна.
- **Проверка стрима:** её запускает MAIN_WIN после загрузки плагинов, если в паспорте `stream.needed = true` и ни
  воркер, ни обработка не заняты. Если заняты — подписка на смену состояния, запуск при первом простое.
- **Защита от параллельного запуска:** перед проверкой стрима Rust сам смотрит, не идёт ли уже проверка (флаг в
  состоянии).

*Альтернатива:* Rust сам решает, когда гонять проверку. Отклонено: о занятости знает только фронт, а тащить это
состояние в Rust ради одной проверки дороже.

### Р3. Поиск программ

Порядок для каждой программы: путь из `programPaths.json` (первый в списке) → стандартные места.

| | macOS | Windows |
|---|---|---|
| AE | `/Applications/Adobe After Effects */Adobe After Effects *.app` | `C:\Program Files\Adobe\Adobe After Effects *\Support Files\AfterFX.exe` |
| Moho | `/Applications/Moho*.app`, `/Applications/Moho*/Moho*.app` | `C:\Program Files\Moho*\Moho.exe` |

Версия:
- macOS — `plutil -extract CFBundleShortVersionString raw <app>/Contents/Info.plist`;
- Windows — `(Get-Item <exe>).VersionInfo.ProductVersion` через PowerShell с таймаутом.

Несколько установок — берётся старшая версия (сравнение по числам через точку). Версия не прочиталась — установка
считается найденной с версией `null`. Порог к ней не применяется: машины настраиваем сами, версия — не главное.

ffmpeg — тот же `resolve_program_path` (`ffmpeg_commands.rs`), что при обработке, для `ffmpeg` и `ffprobe`; оба
должны ответить на `-version` (таймаут 10 с). Путь сюда не вписывается: программа и так скачивает ffmpeg сама.

whisper — первая папка `whisper` из `folderPath` настроек; метка, если в ней есть хотя бы один файл модели
`ggml-*.bin`. `whisper-cli` лежит в самом плагине `transcribeVA` и паспортом не проверяется.

Проверка запуска AE — `aerender -version` из папки установки, таймаут 60 секунд. На macOS `aerender` лежит рядом с
`.app`, на Windows — `aerender.exe` в `Support Files`. Ошибка или таймаут → нет метки `ae`, в паспорте —
`reason`.

Moho запуском не проверяется: у него нет лёгкой команды, а запуск приложения тяжёлый. Если в реализации найдётся
лёгкий вызов CLI (вывод справки или версии без открытия окна) — добавить его так же, как для AE.

### Р4. Вписывание пути в настройки (решение владельца)

Путь в `programPaths.json` пуст, а программа найдена → Rust дописывает путь тем же кодом, что `program_paths_set`, и
шлёт событие, по которому `programPathPattern_store` перечитывается.
- Для AE пишется путь к `.app` (macOS) или `AfterFX.exe` (Windows) — тот же вид, что вписывают руками.
- Непустой путь не трогается.

### Р5. Пороги версий

Пороги — решение владельца (2026-12-17): `MIN_VERSIONS` в `passport/apps.rs` — AE `26`, Moho `12` (сравнивается
старшее число версии). Порог применяется только к прочитанной версии. Менять порог из интерфейса — в «Потом».

### Р6. Железо

Крейт `sysinfo`: имя процессора, физические ядра, память, версия ОС, свободное место на диске с локальной рабочей
папкой (или домашней, если её нет).

Видеокарта:
- macOS — `system_profiler SPDisplaysDataType -json`, поле `sppci_model`;
- Windows — PowerShell `Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name`.

Таймаут 10 секунд. Нет ответа — `gpu: null`.

*Альтернатива:* всё через команды ОС, без крейта. Отклонено: разбор вывода трёх ОС ради процессора и памяти — больше
кода и хрупче, чем один крейт.

### Р7. Проверка стрима

```
ffmpeg -hide_banner -nostats -f lavfi -i testsrc2=size=1920x1080:rate=30 -t 10 \
       -c:v <кодировщик> -b:v 6M -maxrate 6M -bufsize 12M -g 60 -pix_fmt yuv420p -an -f null -
```

- Кодировщик — первый `h264` из `ffmpeg_hw_probe`, иначе `libx264 -preset veryfast`.
- Скорость = 10 / время выполнения. Генерация тестовой картинки тоже тратит процессор — оценка получается с запасом.
- Метка `stream`: скорость ≥ 2.0, ядер ≥ 4, памяти ≥ 8 ГБ.
- Таймаут 60 секунд → «не прошла».
- ffmpeg нет → проверка не идёт, метки нет, причина «ffmpeg не найден».

Кеш — `machine_passport.json` в `app_data_dir`: `{ key, stream: { ok, speed, encoder, checkedAt, reason? } }`. Ключ —
`путь ffmpeg | версия ffmpeg | gpu | версия программы | STREAM_CHECK_VERSION`. `STREAM_CHECK_VERSION = 1`. Когда в
проверку добавится отрисовка сцены (после прототипа), номер растёт, и все машины перепроверяются сами.

### Р8. Формат паспорта и отправка

```jsonc
{
  "schema": 1,
  "labels": ["ffmpeg", "ae", "whisper", "stream"],
  "apps": { "ae": { "version": "26.3.0", "ok": true }, "moho": null,
            "ffmpeg": { "version": "7.1", "ok": true }, "whisper": { "models": 2, "ok": true } },
  "hardware": { "os": "mac", "osVersion": "15.2", "cpu": "Apple M2 Pro", "cores": 12, "ramGb": 32,
                "gpu": "Apple M2 Pro", "diskFreeGb": 210 },
  "stream": { "ok": true, "speed": 3.4, "encoder": "h264_videotoolbox", "checkedAt": "2026-12-17T10:00:00Z" },
  "app": "0.4.1"
}
```

Пути в отправляемый паспорт не попадают — для окна настроек они хранятся отдельно.

`client.rs` — `queue_passport(passport)` через `queue_call("passport", …)`. Отправляется:
- в `storage_connect` после старта демона, если паспорт уже есть;
- при каждом событии `machine-passport-changed`, если хранилище подключено.

Отказ (4xx, «unknown action») — строка в журнале, без повторов до следующего изменения.

### Р9. Что нужно плагину: `colorType` + `needs`

Решение владельца: плагин уже говорит, с чем работает, — своим `colorType`. В программе это давно записано в таблице
`COLOR_TYPE_REQUIRES_EXECUTABLE` (`src/types/appSettings.ts`): `afterEffect`, `moho`, `ffmpeg`, `ffprobe` требуют
исполняемый файл. Таблица переезжает в договор и становится общей с сайтом.

- `kit/plugin/contract.ts`:
  - `export const MACHINE_LABELS = ['ffmpeg', 'ae', 'moho', 'whisper', 'stream'] as const`;
  - `export type MachineLabel = typeof MACHINE_LABELS[number]`;
  - `export const COLOR_TYPE_LABEL: Record<string, MachineLabel> = { afterEffect: 'ae', moho: 'moho', ffmpeg:
    'ffmpeg', ffprobe: 'ffmpeg' }`;
  - `export function pluginLabels(colorType, needs)` — объединение метки по `colorType` и `needs`, без повторов;
  - `PluginManifestV2.needs?: MachineLabel[]` — только то, чего `colorType` не говорит.
- `colorType` плагина v2 — `node.json` (`NodeDescription.colorType`), а если его там нет — `plugin.json`. У Moho он
  только в `node.ts`, у AE — в обоих.
- `src/types/appSettings.ts`: `COLOR_TYPE_REQUIRES_EXECUTABLE` строится из `COLOR_TYPE_LABEL` (ключи те же), чтобы
  таблиц не стало две.
- `needs` сейчас только у `transcribeVA` → `["whisper"]`.
- Упаковщик `plugins-dev/_packScripts/v2-format.js`: `needs` — в `MANIFEST_KEYS`, проверка — непустой список меток
  из `MACHINE_LABELS`; зеркало сверяет `scripts/plugins-check.mjs`.
- Rust `PluginManifest` (`plugin_commands.rs`) поле не читает: машине оно не нужно, а `deny_unknown_fields` там нет,
  так что старые программы его просто пропустят.

### Р10. Блок «Эта машина» во вкладке «Пути»

Блок сверху вкладки `TabPaths.tsx`, над путями к программам.
- Метки — значками `@kit/ui/badge`.
- Программы — строками «After Effects 26.3.0 ✓» / «Moho — не найден».
- Железо — одной строкой.
- Проверка стрима — итог, скорость, кодировщик, дата.
- Кнопка «Перепроверить» вызывает `refresh` и `stream_check(force)`.

Данные — из `machine_passport_get` при открытии и по событию `machine-passport-changed`.

Почему не отдельная вкладка: паспорт — про программы и пути, а вкладок уже семь.

## Risks / Trade-offs

- [`aerender -version` на некоторых версиях поднимает движок AE и идёт десятки секунд] → Таймаут 60 с, проверка в
  фоне. Если на практике окажется слишком тяжёлой — оставить только «файл есть + версия» (как для Moho).
- [Moho ставится в нестандартную папку] → Путь, вписанный руками, имеет приоритет; поиск дополняет, а не заменяет.
- [Проверка стрима нагружает машину на 10–20 секунд] → Только в простое, один раз на сочетание ключа.
- [Проверка только кодирования завышает оценку: сцена тоже ест ресурсы] → Порог 2× даёт запас. После прототипа в
  проверку добавляется отрисовка, и номер версии проверки растёт.
- [`system_profiler` медленный (до нескольких секунд)] → В фоне, с таймаутом. Видеокарта нужна только для ключа кеша
  и показа.
- [Автовписанный путь удивит человека] → Блок «Эта машина» показывает, откуда взят путь (вручную или найден).

## Migration Plan

1. Таблица и поле `needs` в договоре и упаковщике, новая сборка `transcribeVA` — в каталог. Старые программы поле
   пропускают.
2. Программа с паспортом. Если сайт ещё без `add-machine-capabilities` — отправка получает отказ, программа работает
   как раньше.
3. После выката сайта метки начинают влиять на выдачу задач.

Откат: прежняя версия программы. Файл `machine_passport.json` она не читает.

## Open Questions

- Есть ли у Moho лёгкий вызов из командной строки для проверки запуска — выяснить на машине с Moho.
