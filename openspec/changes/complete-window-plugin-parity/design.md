# Design: полный паритет оконных плагинов v2

## Context

См. `proposal.md`. Пять новых линий уже работают на моках, поэтому изменение не должно ломать их снова: сначала дополняется договор и хозяин, затем ноды и окна переводятся на новые возможности. Копия договора сайта остаётся побайтовой.

Внутренний `WindowHost` NODE_WIN шире переносимого договора и содержит React-хуки. Передавать его целиком нельзя: сайт не должен получить произвольный `fs`, а сборка окна не может зависеть от хука хозяина.

## Goals / Non-Goals

**Goals:**
- точная совместимость связей и путей 0.1;
- узкий, проверяемый API для всех возможностей старых шести окон;
- один ASS-движок и один ffmpeg-граф у превью и рендера;
- безопасный fallback сайта без импорта `server-only` кода в браузер.

**Non-Goals:**
- не выдавать окну общий `read/write/remove` для любого пути;
- не делать машинные ноды исполняемыми сайтом;
- не менять существующие алгоритмы обработки ради «улучшения» во время переноса.

## Decisions

### 1. Типы совместимости — явные, а не расширение `file`

`PortType` дополняется `'title' | 'folder' | 'all'`.

| v2 | программа | сайт |
|---|---|---|
| `title` | `title` | текстовый файл/строка, если нода допускает site |
| `folder` | `folders` | машинная возможность; у site-ноды — отказ описания |
| `all` | `all` | машинная возможность; у site-ноды — отказ описания |

`checkFolder`: вход `all`, выход `all`. Переходник NODE_WIN для выхода `all` от входа-link ставит прежний `outputType: 'accepted'`, поэтому выход наследует фактический тип входа. Это точнее и безопаснее, чем разрешать `folders` всем `path`-портам.

`addTitle`: вход титров `['text', 'title']`, что повторяет `['text', 'title']` 0.1 с учётом прежнего `text → string` в программе.

`NodeField.required?: boolean` переходит в прежнее `required` свойства NODE_WIN. Сайт сохраняет ключ в описании; у machine-only нод он не меняет серверное исполнение.

**Альтернатива:** оставить `path` и добавить исключение совместимости только для `checkFolder`. Отклонена: скрытое правило для одного id разошлось бы с декларацией ноды и не помогло бы `addTitle`.

### 2. Source-prefix — отдельный режим, а не смена общего умолчания

`ctx.output` получает `prefix?: 'source'`. Без ключа алгоритм не меняется.

Для `prefix: 'source'` машина повторяет именно `splitFile` 0.1:
1. части пути — из `saveTo`, пусто — `$clearName (split $random(3))` через обычный `suffix`;
2. связь есть — `full = [...links, ...parts]`;
3. связи нет — `from` обязателен, `full = [dirname(from), ...parts]`;
4. префикс ставится ДО нормализации, включая абсолютные и `./`/`../` части; специальные правила обычного `ctx.output` и дописывание fallback к последней папке здесь не применяются;
5. далее тот же strict-движок масок, замена расширения и создание папки.

Так совпадают и пустой путь, и необычные прежние случаи `/abs/dir`, `./sub`. Сайт игнорирует `prefix`, поскольку у него нет исходной локальной папки: результат остаётся в `tmp`.

**Альтернативы:** `$fileDir` в масках либо смена умолчания всех нод. Первая не выражает префикс до нормализации, вторая меняет уже проверенные 38 плагинов.

### 3. Переносимый host — узкие сервисы, без общего fs

`PluginWindowHost` сохраняет `frame/inputUrl/probe/fonts` и получает:

```ts
type WindowMedia = { path: string; name: string; url: string | null };
type WindowFont = { family: string; name: string; path?: string };
type WindowHardware = { encoders: { id: string; codec: string; backend: string; quality_mode?: string }[] };

media: {
  pick(opts: { multiple?: boolean; directory?: boolean; extensions?: string[] }): Promise<WindowMedia[]>;
  resolve(path: string): Promise<WindowMedia | null>; // проектный/абсолютный путь + ensureLocal
  url(path: string): Promise<string | null>;
  audio(opts: { path: string; start: number; duration: number; filter?: string }): Promise<string | null>;
};
fileKinds(): Promise<Record<string, string[]>>;
hardware(): Promise<WindowHardware | null>;
fontFiles: {
  load(path: string): Promise<{ family: string; url: string } | null>;
  ensureInProject(name: string): Promise<WindowFont | null>;
  stashInProject(names: string[]): Promise<boolean>;
};
temp: {
  writeText(name: string, content: string): Promise<string | null>;
  remove(path: string): Promise<void>;
};
presets: {
  list(kind: string): Promise<unknown[]>;
  read(kind: string, id: string): Promise<string | null>;
  write(kind: string, id: string, content: string): Promise<boolean>;
  remove(kind: string, id: string): Promise<boolean>;
};
```

`fonts()` расширяется до `WindowFont[]`: старые окна, использующие только `family`, продолжают работать. `presets.list` читает прежний индекс; запись атомарна. `kind` и `id` проверяются хозяином, traversal и произвольный суффикс пути не допускаются. `temp` разрешает только файлы, созданные этим экземпляром окна; повторный `remove` безопасен, закрытие окна очищает остатки.

**Почему не общий `files`:** даже машинный плагин — полное доверие при исполнении, но окно исполняется и в браузере. Один общий файловый API неизбежно дал бы сайту ложный и опасный контракт.

### 4. Адаптер машины поверх существующего nodeWinHost

`PluginWindowProperty` получает `projectPath` и словари через существующие React-хуки внутри компонента, затем собирает новый host:

- `media` → `files.pick/check/ensureLocal/url` и `preview.renderAudio`;
- `fileKinds` → `typeOfFile_store` через уже существующий `nodeWinHost.useFileTypes` в компоненте;
- `hardware` → прежнее состояние пробы железа, без второй пробы;
- `fontFiles` → `nodeWinHost.fonts` и `projectPath`;
- `temp` → `files.tmpDir`, атомарная запись и удаление только собственных файлов;
- `presets` → `files.presetsDir`, `check/read/writeAtomic/remove` и прежний `index.json`.

Новых Rust-команд для этого не нужно. Если `media.pick` или пресеты выявят пробел в существующих типах, сначала используется уже зарегистрированная команда; новая IPC — только отдельной задачей с `export_bindings`.

### 5. Таймлайн и состояния ячеек живут в сборке окна

React-хук `nodeWinHost.usePreview` не входит в договор. Общий чистый планировщик `kit/plugin/previewQueue.ts` и небольшой React-адаптер окна запрашивают кадры через `host.frame`: состояния `idle/loading/ready/error`, отмена устаревшего запроса и кеш по ключу графа/времени.

Так сохраняются прежние render-bar и точные кадры, а сайт может показать те же состояния с `frame → null`, не имитируя готовность.

### 6. ASS — один модуль в kit

`src/Utils/titleAss/*` переезжает в `kit/media/titleAss/`; прежний `index.ts` реэкспортирует его для 0.1 и остальной программы. `escapeFilterPath` остаётся в `kit/media/ffmpegFilter.ts`.

`addTitle@0.2`:
- `node.ts`: прежние входы и `targetPath`, `titleSettings` как объект окна, `upgrade` из JSON 0.1;
- `run.ts`: машина, `ctx.machine.fonts`, `ctx.machine.hwCaps`, `ctx.tmp` + `ctx.files` для ASS, `ctx.output` для результата;
- `graph.ts`: общий ASS-фильтр и команда кодирования;
- `window.tsx` и локальные помощники: прежние TitleEdit-панели, canvas, точный ASS-кадр, шрифты и пресеты через новые сервисы.

Пустые настройки сохраняют прежнюю ошибку; окно показывает умолчание только как редактируемый черновик до `onChange`.

### 7. Пять готовых окон дорабатываются без смены линии

Линия 0.2 ещё не выпущена, поэтому восстановление функций идёт в той же 0.2:

- `keyingFFmpeg`: ручной файл, приближённый canvas во время воспроизведения, render-bar и точный кадр;
- `convertFile_v2`: ручной файл, выбор LUT, project fileKinds, audio-region/waveform, render-bar и hardware;
- `ffSwitch`: ручные FG/BG, video URL, render-bar и hardware;
- `splitFile`: hardware-зависимые контролы; source-prefix в `run`;
- `checkFolder`: живой fileKinds, обязательное поле, совместимые порты.

Старые `*Edit` и сборки 0.1 остаются до отдельного удаления после выпуска.

### 8. Сайт — безопасные реализации и явное unavailable

Браузерный host сайта:
- `fileKinds` берёт существующий клиентский словарь сайта;
- `fonts()` возвращает прежнюю витрину в расширенной форме;
- `media.pick` МОЖЕТ использовать локальный `<input type=file>` и object URL, но не даёт серверного пути;
- системный `resolve`, `audio`, `hardware`, проектные `fontFiles`, `temp` и запись пресетов возвращают `null/false/[]`;
- `frame` остаётся `null` до отдельного этапа.

Новые пять полей не получают `site: true` задним числом: это отдельное продуктовое решение. Проверки сайта гарантируют, что добавленные методы не падают и не открывают файловую систему.

## Почему не подходят существующие компоненты

Новых UI-примитивов нет: используются `kit/ui`, прежние панели TitleEdit/ConvertEdit/KeyingEdit/VideoAdjustEdit и общий `Dialog`. Добавляется только адаптер host и чистый планировщик превью: нынешний `usePreviewCache` зависит от состояния NODE_WIN, а прямой `nodeWinHost` содержит недопустимые для браузера возможности.

## Risks / Trade-offs

- [API окна станет большим] → Каждая группа узкая и независимая; произвольный fs не добавляется, сайт явно возвращает unavailable.
- [Временные ASS останутся после сбоя] → `finally` у рендера и очистка собственных temp-путей при закрытии окна.
- [Перенос полных окон повторит регрессии v1] → Старые компоненты и алгоритмы остаются образцом; parity-cases и ручной список по каждой паре, без редизайна.
- [Новые типы сайт истолкует как исполняемые] → `folder/all` запрещены у site-нод; machine-only описания принимаются, но не попадают в меню.
- [Source-prefix снова изменит другие ноды] → Режим opt-in только у `splitFile`; прежние случаи `ctx.output` запускаются полностью.

## Migration Plan

1. Договор, копия сайта, типы портов/required и source-prefix с тестами.
2. Адаптеры host машины и сайта, temp/presets/безопасные fallback.
3. `checkFolder` и `splitFile`; сверка связей и путей с 0.1.
4. Перенос titleAss и `addTitle`; затем полные окна остальных пяти.
5. Сборка всех 44 пользовательских v2-плагинов, проверки программы/сайта, production browser smoke.
6. Ручная приёмка владельца; только после неё — закрытие 11.1/11.4/11.5 в `move-plugins-to-v2`.

Откат: старые линии 0.1 и старые окна не удаляются. До выпуска можно отключить новые линии; после выпуска — прежний набор каталога.
