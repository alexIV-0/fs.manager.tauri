# План работ по техдолгу (аудит кодовой базы 2026-09-14)

> Статус: **план работ, выполняется по мере возможности**. Заведён 2026-09-14 по результатам
> полного аудита. Отмечать выполненное чек-боксами; когда всё закрыто — переименовать в
> `+TECH_DEBT_AUDIT_PLAN.md` и поправить строку в `README.md`.

> Методология аудита: 5 параллельных исследовательских агентов (фронт `src/`, Rust `src-tauri/`,
> плагины `plugins-dev/`, сверка документации с кодом, скептический кросс-зонный разбор) +
> churn-анализ всей git-истории (160 коммитов) + ручная перепроверка спорных находок.
> Анализ выполнен моделью другого семейства (Kimi K3), не той, что писала код, — намеренно,
> чтобы избежать самоподтверждения. Каждая находка ниже имеет вид «файл:строка + почему это
> проблема». Если находка кажется спорной — сначала проверить по коду, потом править план.

> **Сверка 2026-09-15 (`npm run audit:check`).** Числа аудита прогнаны через
> `scripts/audit-verify.mjs` — он измеряет каждое проверяемое утверждение этого документа и
> печатает «заявлено / факт / вердикт». Расхождения ниже уже исправлены по факту замера.
> **Перед началом любого WS — прогнать скрипт:** числа протухают, а удалять по протухшему
> списку опасно (одна находка первого аудита, `joinPath.ts`, была ложной и уронила бы сборку).
> Строки без команды проверки — гипотезы, а не факты.

---

## 1. Общий вердикт

Проект технически **выше среднего** для кода, написанного серией независимых LLM-сессий, —
с двумя системными провалами (ниже, P0). Объёмы на дату аудита: ~81 тыс. строк фронта
(`src/`, из них 3 996 — автогенерация `bindings.ts`), ~33,5 тыс. Rust, ~8 тыс. плагинов
(`plugins-dev/`, 44 плагина).

**Что сделано хорошо — не трогать при чистках:**

- IPC-шов: один список команд (`collect_commands!` в `lib.rs`) даёт и типы, и рантайм;
  стражи `список_команд_ровно_один` (`lib.rs:608`) и `сырые_invoke_из_ts_существуют_в_рантайме`
  (`lib.rs:649`). Эталон того, как закрывать дыры, которые типы не закрывают.
- Rust-тесты (~350): сосредоточены в storage, где и должны быть.
- Осознанные швы: `src/Utils/storageSeam.ts`, `src/PluginAPI/host.ts`,
  `GenericProperty`/`controlType`, `src/Utils/tauri-api.ts` (window-scoped listen).
- Содержательные комментарии «почему так» (realm'ы окон, полосы прогонов, метка прогона
  для масок). Это актив, не мусор.
- Зависимости почти чистые: мёртвая только `react-icons` (npm) и `pathdiff` (cargo).

**Подпись «многосессионного LLM-кода», которую лечит этот план:** каждая сессия писала
хелпер заново, не найдя вчерашний (5× `humanSize`, 6× `mainFolderFromPath`, 26× блок путей
в плагинах); опечатки в публичных именах никто не правит (`getDesription.ts`); мёртвый код
не удаляется, а **документируется** («орфаны фазы A», «⛔ ОТКЛЮЧЕНО, не удалять»); всего
**0** TODO на 465 файлов фронта (сверка 2026-09-15) — незавершённое не помечено, а не отсутствует.

## 2. Объективные метрики и урок прошлых чисток

Churn (вся история = 6 месяцев, слоёв «выдержанного» кода нет):

| Сигнал | Топ | Чтение |
|---|---|---|
| Чаще всего меняется | `lib.rs` (37), `package.json` (30), `tauri-api.ts` (25), `processItem.ts` (18) | `lib.rs` растёт быстрее выделенных модулей — god-file в зародыше |
| Чаще всего чинится | `ProjectSearchModal.tsx` — **10 фиксов на 21 касание**, `ProjectListItem.tsx` — 7 из 12 | Модель данных поиска не устоялась → переписать, не чинить (WS-J) |

Прошлые чистки (запрошенное сравнение): `b97b9ff` «remove electron code» (2026-05-22,
−7 800 строк `tsUtilit/`), `c8cb876` (−19 724 строки генерированных схем из git), серия
specta (удаление `camelcase_wrappers.rs`, построенного за 12 коммитов), `118a0e0`
«remove dead code» (2026-06-08, один мёртвый handshake). **Все они сносили старый
заменённый мир и сработали необратимо.** Текущий долг другого класса — внутриживое
дублирование новой эры, и оно растёт быстрее кода:

| Метрика | 2026-06-08 | 2026-09-14 |
|---|---|---|
| Файлов в `src/` | 338 | 465 (+38%) |
| `console.*` | 210 | 286 (+36%) |
| Файлов со своей реализацией humanSize-семейства | **2** | **8 (×4)** |

Вывод: разовая чистка этот класс не остановит — нужны консолидация + правила §6.

## 3. P0 — чинить в первую очередь

### P0-1. Второй движок масок в Rust разъехался и молча портит пути

Единственный дубль истины в проекте **без сторожа**: `apply_vars`
(`src-tauri/src/commands/db_analytics.rs:157-182`, плоская цепочка из 14 `String::replace`)
против `src/Utils/masks.ts:77` (`MASKS`, 21 маска). Конкретные расхождения на дату аудита:

- `$curItemName` (легальная маска) → Rust заменяет префикс `$curItem` и оставляет хвост
  `Name` в имени файла. Ловушка «замена по подстроке без границ токена».
- `$clearName` значит разное: Rust = «до последней точки», TS = «без эмодзи/скобок»
  (`getIDandNameFile`). Для `🔥 клип (v2).mp4` результаты разойдутся полностью.
- 8 масок (`$id`, `$mainFolderPath`, `$index`, `$loopIndex`, `$fileName`, `$clearFileName`,
  `$random(N)`, `$curItemName`) Rust не знает — они **уезжают в путь литералами**, молча.
- `$localFolder` заглушен пустой строкой → путь отличается на уровень вложенности.

**Радиус поражения (сверка 2026-09-15) — уже, чем читается выше.** `apply_vars` зовётся
из одного места (`resolve_path`), а тот — из двух прод-точек, обе про **пути архива
статистики** (`db_analytics.rs:543` и `:600`). Пути медиафайлов считает TS
(`formatNameByPattern`) — они не затронуты. Встроенный архив — константа
`["$projectPathGD","options","_stats","$YYYY.$MM"]`, все четыре маски Rust знает и печатает
верно. Разъехавшиеся маски стреляют **только** если человек вписал `$fileName`/`$clearName`/
`$curItemName` в *дополнительный* архив в настройках. Это реальный баг, но цена — кривой путь
статистики, а не файлы пользователя; по-хорошему это **P1**, а не P0.

Смягчающее: дубль не безнадзорный — он описан в `src-tauri/CLAUDE.md` и в шапке `masks.ts`,
а `npm run masks:docs` предупреждает о расхождении. Для временны́х масок та же проблема уже
правильно вылечена (момент + смещение едут в `DbItemRecord`, тесты есть). См. WS-A.

### P0-2. NODE_WIN воюет с React Flow вместо того, чтобы жить в нём

Теневой слой согласования состояния поверх фреймворка:

- **7** точек `setTimeout(…,0)` после мутаций нод (сверка 2026-09-15; аудит насчитал 6, пропустив
  `LinkProperty.tsx`): `PathNavigator.tsx:131,150,169` (три в одном файле!),
  `AddNewPropertyButtom.tsx:96`, `AddPathPropertyButton.tsx:58`, `CustomEdge.tsx:93`,
  `LinkProperty.tsx`.
- 5 точек гашения мерцания: `SpyNode.tsx:96-98`, `nodes/index.css:31,39`,
  `ValueRange.tsx:230`, `StorageBadge.tsx:179`, функция-защита в `useColumnView_store.ts:65`.
- `present`-ref в `useUndoRedo.ts:64-67` — признание «стор RF нельзя читать синхронно»,
  теневая копия истины с фолбэком в трёх местах.
- `useCascadeValidation.ts` — 620 строк.

Причина («нет явного момента, когда граф консистентен») не устранена ни разу — каждая
сессия добавляет следующий обход. Единственная находка, требующая архитектурного решения.
См. WS-I.

### P0-3. Ошибки теряются там, где цена ошибки — файлы пользователя

- **143** вызова `commands.*` без `unwrap()` (из 376 всего; аудит занизил до «~80») → ошибка
  Rust превращается в объект `{status:'error'}`, который никто не читает.
- 9 пустых `catch {}` в `src/PROCESSING/` (всего 25 по `src/`).
- Весь IPC на `Result<T, String>` (~250 команд): единственный структурированный
  `StorageError` (`storage/types.rs:663`) схлопывается в строку на границе
  (`storage_commands.rs:320,469,1181`); фронт не отличает «не подключено» от «сеть
  отвалилась» иначе как разбором русского текста.
- **37** `.lock().unwrap()` в прод-части `storage/service.rs` (:724,:732,:746,:754,…) — одна
  паника под замком = каскад паник хранилища. Лечение механическое:
  `.unwrap_or_else(|e| e.into_inner())`.

См. WS-F.

### P0-4. Внешние границы без единого теста

Ломается не свой код, а чужой формат — и он не покрыт: `deps_commands.rs` (932 строки,
скачивание+распаковка ffmpeg/whisper из сети), `ffmpeg_commands.rs` (469, парсинг
ffprobe/прогресса), `exec_commands.rs` (440), `tg_commands.rs` (551), `vk_auth_commands.rs`
(279), `youtube_auth_commands.rs` (306, PKCE), `window_state.rs` (245 — чистая функция,
тестируется легко), `storage/daemon.rs` (429). См. WS-G.

## 4. P1 — дублирование (консолидация)

| # | Что | Масштаб | Куда свести | WS |
|---|---|---|---|---|
| 1 | Блок построения выходного пути в плагинах | **26 побуквенных копий** (~260 строк); поведение при битом JSON/0 входов уже разошлось (`convertFile_v2` берёт дефолты, `keyingFFmpeg` возвращает пусто) | хелпер в `ctx` (рабочее имя `ctx.node.forEachInput`) | E |
| 2 | Форматирование размеров | 5× `humanSize` (`syncText.ts:12` заявлен «единой точкой», `StorageInfoModal.tsx:27` — побайтово тот же алгоритм, +`LOG_WIN/utils.ts:28`, `MarkdownEditor.tsx:64`, `ProjectFolderItem.tsx:256`, `TabStorage.tsx:154`) | один `Utils/format.ts` | C |
| 3 | Секунды→строка/таймкод | ≥10 реализаций; дублирующие пары `convertSecondsToTimecode.ts`↔`numericFormat.ts:115`, `convertTimecodeToSeconds.ts`↔`numericFormat.ts:122`; два одинаковых тела в `LOG_WIN/utils.ts:36` и `:76` | туда же | C |
| 4 | `mainFolderFromPath` / `fileBasename` / `isAbsolutePath` | 6 / 4 / 3 копии (`isAbsolutePath` в `usePathStore.ts:12` уже с другой сигнатурой — поведение разошлось) | по одной реализации | C |
| 5 | Пять preview-канвасов редакторов | **3 345 строк** (`ConvertPreview` 818, `KeyingPreview` 614, `VideoAdjustPreview` 659, `OverlayCanvas` 825, `TitleCanvas` 429), общий скелет зум/пан/fitToView/RAF | общий `PreviewViewport`; прецедент — `usePreviewCache` уже вынесен и работает | C |
| 6 | Property-обёртки нод | 5×~100 строк, различия — иконка/лейбл/summary/модалка (`KeyingProperty`, `ConvertProperty`, `TitleSettingsProperty`, `OverlaySettingsProperty`, `VideoAdjustmentProperty`) | один `<ModalLauncherProperty>` | C |
| 7 | Account-DDM | 4 обёртки над `SimpleDDM` (~930 строк: Tg 164, Vk 260, YT 187, Service 321) | параметризованный компонент | C |
| 8 | Ручные `saveToLocalStorage` | хелпер `createPersistentStore` используют **3 стора из 26**; ручных вызовов **50** (аудит насчитал 22 — занизил вдвое) | миграция сторов | D |
| 9 | `read_json`/`write_json` в Rust | **2 пары** (`settings_commands.rs:158/187`, `db_analytics.rs:210/223`) — аудит заявлял 4, в `account_commands`/`vault_commands` таких функций нет; при битом файле settings сохраняет `.corrupt`, а db_analytics **молча обнуляет** | общий `json_store` | F |
| 10 | Клоны плагинов | `AIcomfyUI`/`AIcomfyUI_v2` — 75% общего кода; 3 загрузчика (`autoPostVK/_publisher`, `autoPostTG/_publisher`, `tgSend/_send`); 2× `_videoCheck.ts`; мёртвый `convertFile_v1` + `_template/convertFile-old/` | слияния, общий uploader | E |
| 11 | Движок масок в бандлах плагинов | **32 из 47 бандлов** несут копию `masks.ts` (аудит заявлял 40) → грабля «поправил маски → `plug:build:all`» | резолверы в `ctx.paths`, одна живая копия в ядре | E |
| 12 | Мелочь: id через `Math.random().toString(36)` | ~~6~~ **5** мест при установленном `nanoid` (17 файлов) | ✅ заменено 2026-09-15 | B |
| 13 | `toFileUrl.ts`↔`mediaUtils.ts:8` | два имени одной строки; все 11 потребителей используют `mediaUtils` | удалить `toFileUrl.ts` | B |

Итого: в плагинах ~17–20% кода — механический дубликат (~1 400–1 500 строк из ~8 000);
на фронте консолидация C уберёт ориентировочно 3–4 тыс. строк.

## 5. P2 — уборка и гигиена

Мёртвый код (проверено grep'ом на 0 импортов — удалять, **не документировать**):

- `src/PROCESSING/autoPost/logWin.ts`, `src/PROCESSING/autoPost/adapters/vk.ts`
  (каталог `adapters/` под один мёртвый файл)
- `src/Store/MainWin/pathPatternDomainRegistry.ts` — реестр с **нулём** работающих
  обработчиков (все тела закомментированы; единственный импортёр — `pathPattern_store.ts:5`,
  который честно зовёт пустоту через диспетчер)
- `src/Utils/toFileUrl.ts` (0 импортов; все потребители берут `mediaUtils.ts`)
- ⛔ **`src/Utils/joinPath.ts` — НЕ УДАЛЯТЬ.** Первый аудит объявил его мёртвым ошибочно;
  у него **35 импортёров** (`findAllFilesForProcess`, `findFilesForSingleFolder`, `tgCollect`, …).
  Удаление по исходному списку уронило бы сборку. Проверка — `npm run audit:check`, строка X4.
- `plugins-dev/convertFile_v1/`, `plugins-dev/_template/convertFile-old/`
- `src/Utils/dragOut.ts:132-136` — `isDraggingOut()` = функция-константа `false` с
  комментарием «не удалять» без условия возврата; либо удалить вместе с вызовом в
  `ColumnFoldersViewProps.tsx:15`, либо написать условие
- `src/Utils/loadPluginUIs.ts` — поштучная загрузка UI, дублирует батч
  `plugin_store.loadUINodes` (`plugin_store.ts:545`), ещё и логирует в консоль
- зависимости: `react-icons` (0 импортов), `pathdiff` (0 вхождений); `devtools` убрать из
  безусловных фич `tauri` в `Cargo.toml:16` (сейчас уезжает в релиз)

Опечатки в публичных именах (переименование файла + импорты):

- `src/PROCESSING/utils/getDesription.ts` → `getDescription.ts` (экспорт внутри уже
  назван правильно — опечатку «заметили наполовину»)
- `src/PROCESSING/utils/finalyWating.ts` → `finallyWaiting.ts`
- `src/PROCESSING/utils/deleteIteWithTrimColumn.ts` → `deleteItem…`
- `src/NODE_WIN/nodes/properties/AddNewPropertyButtom.tsx` → `…Button.tsx`
- Заодно развести `waitingSome.ts` и `finallyWaiting.ts` — два файла про ожидание в разных
  каталогах с нечитаемой разницей

Гигиена:

- ~100 `console.log` в `src/` (Store 35, PROCESSING 22, NODE_WIN 16) — вычистить или
  перевести на канал логов
- `src/bindings.ts` (3 996 строк автогена) в git — засоряет churn и диффы; рассмотреть
  вынос в `.gitignore` с обязательной регенерацией на пост-чекауте (риск: сборка на чистой
  машине должна делать `cargo test export_bindings` до `tsc` — продумать порядок в CI)
- Комментарии-археология («бывш. Electron-эра», «раньше здесь был…», «рассматривали /tmp»):
  историю решений — в git/планы, в коде оставлять «почему так сейчас». Шапка
  `tauri-api.ts` («тонкий шим» на 525 строк) и `storageSeam.ts` (обещает 3 функции,
  экспортирует 12) — переписать под текущее содержимое

## 6. Правила «чтобы не отрастало»

Урок прошлых чисток (§2): снос старого мира необратим, а внутриживое дублирование отрастает
за два месяца (humanSize: ×4 при росте кода ×1,4). Поэтому к консолидации — правила:

1. Новая функция форматирования/путей — только в `Utils/format.ts` / `Utils/path.ts`.
   Перед написанием хелпера — `grep` по `src/Utils/`.
2. Мёртвый код **удаляется**, а не комментируется и не «документируется как орфан».
   История — в git.
3. Правка `masks.ts` → страж (WS-A) сам скажет, что делать дальше.
4. Новые IPC-вызовы — только через `commands.*` + `unwrap()`; сырой `invoke` — только в
   шиме плагинов.
5. Новый редактор превью — на общем `PreviewViewport` (после WS-C5), а не копией соседнего.
6. При чистке держать формат коммита `118a0e0`: маленький, верифицируемый, со списком
   «что удалено и почему», `tsc` + `cargo check` + `cargo test` зелёные.

---

# Потоки работ (workstreams)

Порядок выбран по отношению цена/риск: сначала дешёвое и безрисковое, архитектурное — в конец.

## WS-A. Страж масок и починка `apply_vars` (P0-1)

- [ ] Тест-сверка: прочитать `src/Utils/masks.ts` (`include_str!` относительно
  `CARGO_MANIFEST_DIR`), вытащить все ключи `key:` и требовать: каждый ключ либо
  обрабатывается в `apply_vars`, либо стоит в явном allowlist «сознательно не поддержано»
  (с комментарием почему). Приём — точная копия `сырые_invoke_из_ts_существуют_в_рантайме`
  (`lib.rs:649`).
- [ ] Заменить цепочку `String::replace` на один проход по токенам с границами
  (regex `\$([A-Za-z]+)` + таблица) — убирает класс «префикс токена» (`$curItemName`).
- [ ] Неизвестная маска → предупреждение в лог вместо молчаливой протечки в путь.
- [ ] Выровнять семантику `$clearName` с TS (или явно зафиксировать различие в обоих
  файлах ссылкой друг на друга).
- [ ] Радикальный вариант (оценить при работе): не разворачивать маски в Rust вообще —
  renderer уже знает все значения и может прислать готовый путь в `DbItemRecord`.
- Проверка: `cargo test --manifest-path src-tauri/Cargo.toml` + ручной прогон статистики
  с путём, содержащим `$curItemName`, `$clearName`, `$random(3)`.

## WS-B. Вечер уборки (P2)

- [x] **Сначала** `npm run audit:check` — блок «заявлено мёртвым» должен показать `DEAD`
  у каждого кандидата. Всё, что `ALIVE`, из списка вычеркнуть (так спасся `joinPath.ts`).
- [x] Удалить мёртвое (2026-09-15): `autoPost/logWin.ts`, `autoPost/adapters/` (каталог),
  `Utils/toFileUrl.ts`, `Utils/loadPluginUIs.ts`, `Store/MainWin/pathPatternDomainRegistry.ts`
  (вместе с импортом и шестью вызовами диспетчера в `pathPattern_store.ts`; тип
  `PatternDomain` переехал в стор — он живой, на `domain === 'nodeType'` висит подписка
  на события плагинов), `react-icons` (npm), `pathdiff` (cargo). −361 строка.
  Гейты зелёные: оба `tsc`, `cargo check`, `cargo test` (318 passed).
  ⚠️ `plugins-dev/convertFile_v1/` и `_template/convertFile-old/` **не тронуты**: в
  `distr-plugins/` лежит собранный бандл `convertFile_v1@0.1`, он может стоять в живых
  флоу — сносить исходник вместе с бандлом отдельным решением.
  ⚠️ `react-icons` снят из `package.json`, но `node_modules` не чистился (правило «не гонять
  повторные install») — уедет на ближайшей естественной установке.
  ⚠️ Метрики §2 (465 файлов, 286 `console.*`, 698 `any`) — снимок ДО этой уборки.
- [x] Переименовать 4 файла-опечатки + поправить импорты (2026-09-15, `git mv`, шесть
  точек импорта; заодно переименованы сама функция `finalyWating` и компонент
  `AddNewPropertyButtom`).
- [ ] Вычистить ~100 `console.log`.
- [x] `Math.random().toString(36)` → `nanoid` (2026-09-15). Мест оказалось **5, а не 6**:
  `LOG_WIN/LogApp.tsx`, `PROCESSING/processItem.ts`, `ConvertEdit/types.ts`,
  `TitleEdit/presetUtils.ts`, `PluginAPI/loader.ts`.
- [ ] `devtools` — под debug-фичу.
- [ ] Переписать шапки `tauri-api.ts`, `storageSeam.ts` под текущее содержимое.
- Проверка: `npx tsc --noEmit`, `npx tsc --noEmit -p plugins-dev/tsconfig.json`,
  `cargo check` + `cargo test`, `npm run plug:build:all` (плагины импортируют `src/`),
  запуск приложения.

## WS-C. Консолидация форматеров и хелперов (P1-2..7)

- [ ] C1. `src/Utils/format.ts`: размеры (байты), длительности, таймкод — единая точка;
  удалить `convertSecondsToTimecode.ts`, `convertTimecodeToSeconds.ts`, дубли в
  `LOG_WIN/utils.ts`, `StorageInfoModal.tsx`, `MarkdownEditor.tsx`, `ProjectFolderItem.tsx`,
  `TabStorage.tsx`. Решить единый вид единиц (сейчас «1.5 MB» в логах и «1,5 МБ» в
  проводнике для одного файла).
- [ ] C2. Пути: `mainFolderFromPath`, `fileBasename`, `isAbsolutePath` — по одной
  реализации; `projectPath.ts:6` переключить на `isAbsolute` из `path.ts:20`.
- [ ] C3. `PreviewViewport` из пяти канвасов (3 345 строк): зум/пан/fitToView/RAF-луп/
  drawImage. Каждая правка поведения превью сейчас требует пяти синхронных правок.
- [ ] C4. `<ModalLauncherProperty>` вместо пяти `*Property.tsx`; параметризованный
  account-DDM вместо четырёх.
- Проверка: `tsc` + визуальный прогон превью всех пяти редакторов (keying/convert/
  ffSwitch/overlay/title) — превью обязано остаться честным (preview==export).

## WS-D. Сторы и дисциплина ошибок на фронте (P0-3 частично, P1-8)

- [ ] Миграция сторов на `createPersistentStore` (начать с `pathPattern_store.ts` —
  16 ручных `saveToLocalStorage`, и `mainFolders_store.ts` — 6).
- [ ] `unwrap()` на все вызовы `commands.*`, возвращающие Result (~80 мест без).
- [ ] Единый `toErrorMessage(e)`; пустые `catch {}` в PROCESSING (9 шт.) — хотя бы
  `console.error` + запись в протокол, там цена молчания — файл пользователя.
- Проверка: `tsc`; сценарий «обработка + отвалившееся хранилище» — ошибка видна, а не тишина.

## WS-E. Плагины: общая база и клоны (P1-1, P1-10, P1-11)

- [ ] E1. `ctx.paths.resolvePattern` / `formatNameByPattern` через `ctx` — убрать движок
  масок из 40 бандлов; грабля «правка масок → plug:build:all» исчезает. Миграция — 26
  однострочных замен импорта.
- [ ] E2. `ctx.node.forEachInput({defaultMask, ext}, fn)` — построение `curPath`,
  `createPathForFileByPattern`, `mkdir`, `info.durationInSeconds`, метка прогресса,
  финальный `Result:`-лог, одинаковое поведение при 0 входов и битом JSON.
  15 ffmpeg-нод ужимаются примерно вдвое.
- [ ] E3. `_template` → настоящая библиотека (`_template/lib/`: `toArr`, `clearName`,
  `parseSettings<T>`, `postingSchedule` из `autoPostTG.ts:22-61` — комментарий там уже
  наметил это как «позже общий `_template/posting/`»). Удалить мёртвый
  `_template/index.js` (Electron-стиль с `onLoad`, прямо запрещён текущим контрактом).
  Поправить `plugins-dev/CLAUDE.md`: `tauri.ts` в `_template` отсутствует.
- [ ] E4. Слияния: `AIcomfyUI` + `_v2` → один плагин; `_videoCheck.ts` VK/TG → общий с
  профилями лимитов; три загрузчика постинга → общий uploader с ретрай-политикой.
- [ ] E5. Разгрузить `transcribeVA.ts` (765 строк, функция `transcribeAudioFunc` — 243):
  whisper-пайплайн в ядро (`src/Utils/whisperTranscript.ts` уже смотрит туда), плагин —
  тонкий гейт. Убрать дубль-комментарий на `:450` и `:452`.
- Проверка: `npx tsc --noEmit -p plugins-dev/tsconfig.json`, `plug:build:all`, прогон
  тестового пайплайна с ffmpeg-нодами и постингом.

## WS-F. Типизированные ошибки IPC и JSON-хранилища Rust (P0-3, P1-9)

- [ ] `StorageError` → `specta::Type`, `Result<T, StorageError>` для storage-команд;
  типы уедут в `bindings.ts` автоматически. Фронт: программное различие
  «не подключено / сеть / права».
- [ ] Общий `json_store::{read, write}` вместо **двух** пар `read_json`/`write_json`;
  поведение при битом файле — везде как в settings (`.corrupt` + лог), не как в
  db_analytics (молчаливое обнуление — см. комментарий `db_analytics.rs:214`).
- [ ] `commands/storage_commands.rs`: перевести ~60 обёрток на существующий
  `with_sync<T>` (`service.rs:1250`); убрать **3** копии литерала «Хранилище не подключено»
  (аудит заявлял 18 — завышено в шесть раз, самостоятельной ценности пункт почти не имеет).
- [ ] `lock().unwrap()` → `unwrap_or_else(|e| e.into_inner())` (**37** мест в прод-части service.rs).
- Проверка: `cargo test`, сценарий с битым JSON статистики — файл не затирается.

## WS-G. Тесты на внешние границы Rust (P0-4)

- [ ] `ffmpeg_commands.rs`: парсинг ffprobe-вывода и строк прогресса (фикстуры из
  реальных файлов, включая поворот/вертикаль).
- [ ] `deps_commands.rs`: распаковка zip (path traversal, битый архив) — есть общий
  `ArchiveLimits`, покрыть его.
- [ ] `window_state.rs`: чистая функция геометрии — «потерянное окно» на отключённом
  мониторе.
- [ ] `exec_commands.rs`: реестр PID, убийство по полосе.
- [ ] `vk/youtube_auth`: парсинг redirect/PKCE-обмен на мок-сервере (по образцу
  `storage/mock_server.rs`).
- Проверка: `cargo test` растёт; CI зелёный.

## WS-H. Декомпозиция `storage/service.rs` (7 006 строк)

- [ ] Разнести по уже существующим швам — пять тематических `impl StorageService`:
  `service/state.rs` (:693), `service/hydrate.rs` (:1395), `service/upload.rs` (:1960),
  `service/cloud_ops.rs` (:2548), `service/detect.rs` (:3812); тесты (~2 700 строк с
  :4239) — в `service/tests*.rs`. Сигнатуры не меняются.
- [ ] Заодно `commands/window_commands.rs` (1 570): лог-окно, node-окно, preview-окно —
  три несвязанные подсистемы в одном файле.
- Проверка: `cargo check` + `cargo test` без изменения поведения.

## WS-I. NODE_WIN ↔ React Flow (P0-2, архитектурное)

Не начинать, пока не закрыты WS-B..D (уборка уменьшит шум). Цель: **явный момент
«граф консистентен»** вместо шести `setTimeout(…,0)`.

- [ ] Инвентаризация: все точки отложенного каскада (`handleNodePropertyChange`,
  `cascadeValidation`) — список, кто и почему ждёт макротаск.
- [ ] Вариант решения: единый after-change хук в `useFlowActions` (единственная точка
  изменений уже есть — onNodesChange/onEdgesChange), который сам планирует каскад;
  вызывающий код не знает про тайминги.
- [ ] `present`-ref в `useUndoRedo` — убрать или зафиксировать инвариант «когда ref
  валиден» (сейчас фолбэк `present.current ?? snapshot()` в трёх местах говорит, что
  автор не уверен).
- [ ] Мерцание: собрать все пять гашений в одно место (один CSS-слой / одна политика
  стилей), чтобы новые компоненты не изобретали шестое.
- Проверка: ручной прогон — мультивыделение, undo/redo зажатым Ctrl+Z, каскад типов
  через spy-ноды, динамическая ширина spy.

## WS-J. Переписать `ProjectSearch/*`

- [ ] 10 фиксов на 21 касание = модель данных не устоялась. Переписать с осознанным
  контрактом: источник плагинов (`typeOfNodes_store`, НЕ `colorTypes` — на этом уже
  горели), навигация на папку, состояния загрузки/ошибки. Учесть накопленные фиксы
  (lazy loading, AND-логика фильтров, цветные чипсы) — они в git-истории 2026-06-18.
- Проверка: сценарии из истории фиксов.

## WS-K. Синхронизация документации

- [ ] `ARCHITECTURE.md`: обновить измеримое (252 команды, ~81/~33,5 тыс. строк, 44
  плагина, storage 19 модулей/16,6 тыс.); добавить отсутствующие модули команд
  (`vault_commands`, `youtube_upload_commands`, `dialog_commands`, `icon_commands`,
  `http_client`); **переписать §20** — сейф уже работает (`vault_commands.rs` 1 037
  строк, `vendorServices.ts`, проверено вживую 2026-09-02); добавить раздел про
  синхронизацию настроек (`settingsSync.ts`); датировать «список пробелов».
- [ ] `ideasAndTest/README.md`: внести `DIALOG_EDITOR_PLAN.md`,
  `DIALOG_FORMAT_CONTRACT.md`, `DIARIZATION_NODE_PLAN.md`; статус
  `VENDOR_KEYS_CONTRACT.md` («наша сторона — не начата» противоречит шапке контракта);
  применить «+» к `SITE_STATS_LINK_PLAN.md` или снять пометку «сделано».
- [ ] `src-tauri/CLAUDE.md`: номера строк поехали все пять — заменить на имена
  символов/тестов (строки протухают, символы нет).
- [ ] Правило на будущее: числа в документах — справочные; статусы планов проверять по
  шапке самого плана (уже записано в README:5 — соблюдать).

---

## Приложение. Полные таблицы находок

### Большие файлы (кандидаты на декомпозицию)

Rust: `storage/service.rs` 7 006 · `storage/index.rs` 2 013 · `fs_commands.rs` 1 572 ·
`window_commands.rs` 1 570 · `storage_commands.rs` 1 190 · `plugin_commands.rs` 1 185 ·
`vault_commands.rs` 1 037 · `state.rs` 948 · `settings_commands.rs` 941 ·
`deps_commands.rs` 932.

Фронт: `ConvertPanel.tsx` 1 563 · `host.ts` 1 360 · `PropertySettingsPanel.tsx` 925 ·
`DocModal.tsx` 881 · `OverlayCanvas.tsx` 825 · `ConvertPreview.tsx` 818 ·
`processItem.ts` 817 · `PresetsModal.tsx` 792 · `storageSeam.ts` 745 ·
`ColumnFoldersViewProps.tsx` 736.

### Типизация фронта

0× `@ts-ignore`/`@ts-expect-error` (компилятор нигде не подавлен), но **965× `any`**
(~700 вне `bindings.ts`). Корень: `src/types/global.d.ts` — 26 `any` в глобале
`window.tauriAPI`, откуда нетипизированность течёт в `processItem.ts` (26),
`useResolveOptions.ts` (26), `TgSourceProperty.tsx` (43). Типы IPC уже есть бесплатно в
`bindings.ts`/`specta.ts` — переключение потребителей на `commands.*` закрывает большую
часть.

### Зависимости

- Мёртвые: `react-icons` (npm), `pathdiff` (cargo) — удалить.
- Живые, хоть и выглядят мёртвыми статическому grep'у: `mermaid`
  (`MermaidBlock.tsx:35`, динамический импорт), `monaco-editor`
  (`TextEditProperty.tsx:116`, динамический импорт). **Не удалять.**
- Установлено, но недоиспользовано: `nanoid` (есть, но 6 мест на `Math.random`).
- Один потребитель у `react-zoom-pan-pinch` (`ImagePreview.tsx:1`) и у связки
  `unified`+`remark-parse`+`remark-rehype`+`hast-util-to-html` (только
  `markdownToHtml.ts`) — не мусор, но знать.
- Три стека разметки одновременно: `react-markdown`, ручной `unified`-пайплайн, TipTap
  (8 пакетов) — три сессии выбрали свой инструмент; сводить не обязательно, но новые
  места — на TipTap (редактор) / react-markdown (просмотр).
- Cargo: два клипборд-плагина (`clipboard-manager` = текст, `clipboard` = файлы) —
  оправдано, но задокументировать разделение в Cargo.toml; `dirs` (3 вызова) — можно
  заменить `tauri::Manager::path()`; жёсткие пины specta RC — осознанный долг.

### Сырые `invoke()` (вне specta)

9 файлов: `tauri-api.ts` (шим — оправдано), `host.ts` (граница плагинов), `loadPluginUIs.ts`
(удаляется в WS-B), `dragOut.ts`, `plugin_store.ts`, `pathPatternDomainRegistry.ts`
(удаляется в WS-B), `CustomSettinsElement.tsx`, `ProjectFolderItem.tsx`. Страж
`сырые_invoke_из_ts_существуют_в_рантайме` следит, чтобы они не размножались.

### Хрупкие места, описанные, но не исправленные (заплаты, задокументированные как баги)

- `storageSeam.ts:24-52`: кэш с TTL=10с вместо синхронизации между окнами; комментарий
  прямо описывает сценарий «шов молча выключился на всю сессию», чинит только MAIN_WIN,
  а NODE_WIN — другой realm. При работе в WS-I/D — учесть.
- `dragOut.ts:132` — см. §5.
- `loader.ts`: при первом параллельном всплеске до N инстансов плагина (дедупликация
  in-flight невозможна, пока стиль неизвестен) — известная оговорка, не баг дня.

### Копипаста плагинов — образцы (для WS-E)

- Путь: `convertFileV2.ts:136-148` ≡ `keyingFFmpeg.ts:188-200` ≡
  `overlayAndOffset.ts:162-180` ≡ `join.ts:331` ≡ `transcribeVA.ts:564` ≡ `retimeVA.ts:59`
  ≡ `aeProcess.ts:22` ≡ … (26 копий; grep: `$localFolder.*$mainFolderName`).
- Гейты входов: `keyingFFmpeg.ts:162-186` ≡ `overlayAndOffset.ts:131-160` (построчно).
- Финальный лог `Result:` — 29 плагинов.
- Мелкие: `toArr` — 4 копии, `clearName` — 2 копии (при живом `src/Utils/clearFileName.ts`).
