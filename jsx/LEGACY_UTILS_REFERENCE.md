# Референс: библиотека старого проекта

Инвентаризация `automatingGD.project.alexIV.tsp/src/jsx` — донора наработок для этого проекта.
Это **справочник по чужому коду**, а не описание того, что здесь работает. Что есть здесь —
в [UTILS_MAP.md](UTILS_MAP.md).

Составлено 2026-09-25. Охвачено: `utils/` (41 файл), `myFunction/commonUtilits.ts` (626 строк),
`applySomeToLayer.ts`, `emotionUtilits.ts`, `createInfo.ts`, `identifityWH.ts`, `aeft/aeft-utils.ts`.
Проектные скрипты `myFunction/<проект>/*AeFunc.ts` (~15 тыс. строк) — не библиотека, а аналог
здешнего `jsx/dev/`; не охвачены и переносу не подлежат.

**Ничего в старом проекте не исправлено.** Здесь только описание и предложения.

---

## Чем собирается старый проект

bolt-cep: rollup + `@babel/preset-env` (`vite.es.config.ts`), всё уезжает в один
`dist/cep/jsx/index.js`. `preset-env` работает **без `targets`**, поэтому современный синтаксис
там молча понижается до ES5 — как и здесь, только другим инструментом.

`core-js` не подключён, `jsxPonyfill` из `vite-cep-plugin` подменяет лишь `Object.freeze` и
`Array.isArray`. То есть **методы** ES5 (`Array.prototype.indexOf`, `.map`, `JSON`,
`String.prototype.trim`) не полифилятся там точно так же, как и здесь.

---

## Каталог

Формат: `функция(аргументы)` — что делает. **→** что возвращает. **!** побочные эффекты.

### Время

| Функция | Описание |
|---|---|
| `convertMsToTimeWithFPS(ms, fps)` | мс → секунды со снапом к кадру. **→** `number`, при мусоре `NaN`. Чистая. |
| `convertTimecodeToSec(tc, fps)` | SRT-таймкод `HH:MM:SS,mmm` → секунды. **→** `number`, мусор даёт `0`. |
| `convertTimecodeToTime(time, fps=25)` | универсальный парсер 1–4 секций; число пропускает как есть. **→** `number`. |
| `msToTime(ms)` | мс → строка `HH:MM:SS`. **→** `string`. Чистая. |
| `getIndexInJsonByTime(titles, curTime)` | индекс блока титров до указанного времени. **→** `number \| null`. fps зашит 25. |
| `getTimeFromFileName(name)` | время из маркера `(t-ЧЧ.ММ.СС)` в имени. **→** `number` секунд, `0` если нет. |
| `getFormattedDateTime(str)` | подставляет текущую дату в шаблон `YYYY MM DD HH mm ss`. **→** `string`. |
| `convertTimeToCode(time, fps)` | пересчёт секунд между разными fps. Зависит от **необъявленного глобала** `currentFormatToTime`. |

### Пути и файлы

| Функция | Описание |
|---|---|
| `pathBasename(path, ext?)` | имя файла, опционально без расширения. **→** `string`. |
| `pathDirname(path)` | ⚠️ **сломана** — отдаёт имя родительской папки, не путь. **→** `string \| undefined`. |
| `pathExtname(path)` | расширение с точкой. ⚠️ для имени без точки врёт (`README` → `.README`). |
| `getFileTypeByExt(name)` | тип по расширению: `Images\|Video\|Audio\|Gif\|AI\|PSD\|Text\|Othes`. |
| `typeFileByExtname(name)` | то же, другой enum (знает `Title`, не знает `Gif`/`Text`). Дубль предыдущей. |
| `testFileInFolder(folder, name)` | подобрать незанятое имя в папке. ⚠️ баг в условии цикла. **!** читает диск. |
| `createFolderRecursive(path)` | создать папку с родителями. **→** всегда `undefined`. **!** пишет на диск. |
| `readFileByLine(path)` | непустые строки текстового файла. **→** `string[]`. **!** при ошибке зовёт `alert()`. |
| `getTitleFromFile(path)` | прочитать и распарсить JSON титров. **→** объект \| `null`. |
| `filterTextLines(lines)` | отбросить пустые по смыслу строки. **→** `string[]`. |
| `isValidTextLine(str)` | есть ли в строке что-то кроме пробелов, точек, дефисов. **→** `boolean`. Эталонный ES3. |

### Имена

| Функция | Описание |
|---|---|
| `clearFileName(name)` | снять расширение, эмодзи, сжать пробелы. **→** `string`. |
| `removeFirstNumberAndExtFromName(name)` | убрать ведущий номер и расширение. ⚠️ для имени без точки возвращает `''`. |
| `getIDandNameFile(str)` | вынуть ID из `[…]` + чистое имя. **→** `{id, clearName}`. |
| `addBraccet(name)` | обернуть в одинарные кавычки. **→** `string`. |
| `generateRandomName()` | правдоподобный случайный ник по 15 паттернам. **→** `string`. Чистая, ES3. |

### Рандом

| Функция | Описание |
|---|---|
| `getRandomInt(min, max?)` | целое включительно; один аргумент = верхняя граница. Границы автосвапятся. |
| `getRandomFloat(min, max?)` | то же дробное. |
| `getRandomColor()` | `[r,g,b]` в 0..1 — формат AE. |
| `getRandomColorAdvans(prev, diff)` | цвет, отличный от предыдущего. ⚠️ `undefined` вместо `null` кидает. |
| `getRandomDurationInSec(rand, fps)` | случайная длительность со снапом к кадру. |
| `getRandomDuration(comp, layer)` | 2.3–4.6 с, не больше источника. Эвристика «>1000 = миллисекунды». |
| `randomLocation(format)` | случайная сторона под формат. **→** `'left'\|'right'\|'up'\|'down'`. |
| `duplicateArray(arr)` / `copyArray(arr)` | плоская копия массива. Полные дубли друг друга. |

### Поиск в проекте AE

| Функция | Описание |
|---|---|
| `findItemInProjectWinByComment(arr)` | айтемы проекта по `comment`. **→** `{[comment]: Item[]}`. |
| `findLayerInCompByComment(comp, arr)` | то же по слоям. Логика идентична предыдущей. |
| `findLayersInComp(name, comp)` | слои с точным именем. **→** `Layer[]`. |
| `getEffectsFromLayer(layer, names)` | эффекты слоя по именам. ⚠️ падает, если у слоя нет группы эффектов. |
| `forEachLayer(comp, cb)` | обход слоёв (1-based корректно). Из `aeft-utils`. |
| `getActiveComp()` | активная композиция. ⚠️ приведение типа без проверки, может отдать не комп. |

### Проект, импорт, композиции

| Функция | Описание |
|---|---|
| `importFile(path, type)` | импорт; для `'PROJECT'` отдаёт папку проекта. **→** айтем \| `false`. ⚠️ два бага. **!** правит проект. |
| `tryToImportByName(path)` | найти файл по «очищенному» имени (обход эмодзи). **→** `File \| undefined`. |
| `importManyFiles(arr, folder?)` | пачка файлов как FOOTAGE, опционально в папку. Теряет список ошибок. **!** импорт. |
| `manyImports(arr)` | то же с отчётом. **→** `{files, problems}`. Дубль предыдущей. |
| `importEmotions(path)` / `importManyEmotions(obj)` | импорт «эмоций» с лупом. **!** создаёт AE-папки. |
| `getFolder(name)` | найти папку проекта или создать. **→** `FolderItem`. **!** может создать. |
| `sortItems(items, folder)` | переложить айтемы в папку. **!** меняет `parentFolder`. |
| `createNewComp_v2(video, param, name?)` | композиция по футажу или явным параметрам. **!** создаёт комп. |
| `createNewComp(obj, folder, file, opposite, name)` | то же с другой схемой имён. Дубль по смыслу. |
| `compFromFootage(item)` | композиция по параметрам футажа. Третий вариант того же. |
| `getPareFileArr(a, b)` | спарить два списка по именам. ⚠️ парует по подстроке — ложные пары. |
| `getCompositionType(size, tol=0.02)` | `square\|horizontal\|vertical` по соотношению сторон. Чистая. |
| `getPrimaryFormat(arr)` | преобладающий формат в списке. **→** `string \| null`. |
| `identifityWH(path)` | размеры/длительность файла. Закрывает проект без сохранения — намеренно. |
| `closeProject()` | закрыть без сохранения + очистить кэши. **!** разрушительная. |
| `purgeAllMemory()` | очистить кэши. **!** purge. |
| `saveProject(inObj, addName?)` | сохранить в рабочую папку с уникальным именем. **!** пишет `.aep`. |

### Слои: раскладка и анимация

| Функция | Описание |
|---|---|
| `scaleCurLayer(layer, scale, size?)` | масштаб: `width\|height\|fit\|fill\|число`. **→** применённый %, `0` = ничего. |
| `relocationLayerInComp(layer, loc)` | сдвиг в четверть. ⚠️ **все четыре направления инвертированы.** |
| `calculateNewPosition(layer, align, defComp, defScale)` | позиция по нормированному выравниванию 0..1, умеет вылет за край. Мощнее двух предыдущих. ⚠️ патчит `Number.prototype`. |
| `checkEmojiFillAndChangePositionVideoLayer(obj)` | отодвинуть видео, если эмоция заняла ось. ⚠️ ветка Y несимметрична X. |
| `setTitleInTextLayer(lay, titles, offset?)` | разложить титры по времени дублями слоя. **!** удаляет слой-референс. |
| `replaceLayerWithItem(layers, item, offset?)` | подменить источник у пачки слоёв. |
| `setEaseValueAtKey(prop, value, time)` | ключ в заданное время. ⚠️ ease не ставит, имя врёт. |
| `animationLayerByPositionAndScale(layer, time, size)` | случайные ключи масштаба и позиции. ⚠️ вечный цикл при нулевом шаге. |
| `randomSetLayerInComp(layer)` | размножить слой по таймлайну со случайными паузами. |
| `applyEffectToLayer(layer, pref)` | декларативно навесить эффекты, значения, выражения, ключи. ⚠️ пустые `catch`. |
| `applyTransformToLayer(layer, pref)` | декларативно выставить transform, в т.ч. случайный. ⚠️ пустые `catch`. |
| `animatingLayer(layer, anima)` | анимация через null-объект. ⚠️ **не работает для position/anchorPoint.** |
| `stretchLayer(layer, end)` / `tryToStretch(comp, layer)` | дотянуть слой до времени/конца композиции. |
| `addLayAndAudioOff(comp, item, sound)` | добавить слой с флагом звука. |
| `addTexturs(texturs, comp)` / `importTexturs(inObj)` | наложить текстуры с blending mode. ⚠️ `eval`. |
| `findBpmEmoji(name, bpm, arr)` / `findDanceEmoji(arr, bpm)` | выбрать эмоцию под bpm. Почти-дубли. |

### Рендер и отчёт

| Функция | Описание |
|---|---|
| `clearRenderQueue()` | вычистить очередь. **!** удаляет все RQItem. |
| `getUniqueFileName(name, folder)` | уникальное имя с учётом очереди **и** диска. |
| `generateUniqueName(name, arr)` | дописать `_1`, `_2`… Пара к предыдущей. |
| `saveAndRenderProject(inObj, comp)` | финал автоматизации. **!** папка + очередь + сохранение + **рендер**. |
| `createInfo(comp, obj)` | дописать в отчёт имя, длительность, fps, формат. ⚠️ мутирует аргумент. |
| `setAeMetadata(k, v)` / `getAeMetadata(k)` | XMP-метаданные проекта. **!** грузит ExternalObject. |

### Полифилы

| Функция | Описание |
|---|---|
| `addIndexOfPrototipe()` | `Array.prototype.indexOf`. ⚠️ ставит безусловно, `==` вместо `===`, нет `fromIndex`. |
| `addPrototype_Concat()` | переопределяет `concat`. Риск выше пользы, один вызов на проект. |
| `isArray(x)` | `x instanceof Array`. |

---

## Находки

### Критично

| # | Где | Что |
|---|---|---|
| 1 | `pathDirname.ts:5` | Возвращает имя родительской папки вместо пути; для пути из одного сегмента — `undefined`. Нужно `.slice(0,-1).join(sep)`. |
| 2 | `applySomeToLayer.ts:100-108` | `animatingLayer`: `valueEnd` считается из уже перезаписанного `valueStart`, а пара координат коэрцится через `+` в `NaN`. Анимация position/anchorPoint молча не работает. |
| ~~3~~ | `identifityWH.ts:11` | ✅ **Не баг, снято владельцем:** закрытие без сохранения намеренно. Функция нужна была только на первом этапе и сейчас практически не нужна. Не чинить, не переносить. |
| 4 | `commonUtilits.ts:156-170` | `importFile`: при исключении и `_type != 'FOOTAGE'` `importOptions` остаётся `undefined` → падение строкой ниже. |
| 5 | `commonUtilits.ts:174-175` | `importFile`: граница цикла по `rootFolder.numItems`, а индексация по `app.project.items`. Плюс `new RegExp('.aep')` без экранирования точки. |
| ~~6~~ | `createPNGscreenShot.ts:8-10` | ⚠️ **Понижено владельцем до «оставить как есть»:** ожидание намеренное, просчёт кадра занимает до десятков секунд. Таймаут не вводить. |
| 7 | `convertTimecodeToTime.ts:21-24` | Ветка `HH:MM:SS:FF` складывает кадры с секундами: `…:15:12` → 27 с вместо 15.48. |
| 8 | `animationLayerByPositionAndScale.ts:9-23` | Вечный цикл при нулевом шаге; деление на ноль при равных границах масштаба. |
| 9 | `emotionUtilits.ts:60-63` | `Number.prototype.clamp` патчится внутри функции, на каждый вызов — утечка в глобальный прототип. |
| 10 | `importProjAndCreateTitle.ts:13,23` | `find*ByComment` отдаёт `{}` при промахе, результат сразу индексируется — TypeError посреди импортированного проекта. |

### Важно

| # | Где | Что |
|---|---|---|
| 11 | `commonUtilits.ts:384-389` | `relocationLayerInComp`: `right` даёт левую четверть, `up` — низ. Все четыре инвертированы. |
| 12 | `commonUtilits.ts:547` | `removeFirstNumberAndExtFromName` для имени без точки возвращает `''`. |
| 13 | `testFileInFolder.ts:19` | `while (testNameArr.length == 1)` — при двух совпадениях маски отдаёт занятое имя. |
| 14 | `commonUtilits.ts:375` | `eval('BlendingMode.' + …)` + `replace(' ', '_')` без `/g` — «Linear Dodge Add» роняет eval. |
| 15 | `commonUtilits.ts:583-594` | `typeFileByExtname`: regex-ветки ждут имя файла, ветки AI/PSD — голое расширение. |
| 16 | `pathExtname.ts` | Для имени без точки возвращает `.README`; для пути без файла — `'.'`. |
| 17 | `createInfo.ts:13` | Мутирует переданный объект вместо копии. |
| 18 | `applySomeToLayer.ts:35,54,82` | Пустые `catch {}` — опечатка в имени свойства даёт слой без эффекта и чистый лог. |
| 19 | `commonUtilits.ts:601-621` | `saveAndRenderProject` зовёт `RQ.render()`, который рендерит **всю** очередь. |
| 20 | `getIndexInJsonByTime.ts:13` | Условие `i >= 1` теряет первый блок; fps зашит 25. |
| 21 | `getPareFileArr.ts:11` | Парование по подстроке: `clip1` совпадёт с `clip10`. |
| 22 | `readFileByLine.ts:5` | `alert()` внутри библиотечной функции блокирует пакетный прогон. |
| 23 | `commonUtilits.ts:123` | `new RegExp(key, 'g')` без экранирования: имя с буквами `DD`/`HH`/`mm` подменится датой. |
| 24 | 3 копии списков расширений | Один файл классифицируется по-разному в разных точках пайплайна. |

### Структурное

- **`utils/` зависит от `myFunction/commonUtilits`** (`pathDirname`, `pathExtname` тянут оттуда
  `osSep`). Библиотека зависит от свалки — при переносе направление развёрнуто.
- **Скрытая зависимость от полифила:** `find*ByComment` и `getEffectsFromLayer` зовут `indexOf`
  на массиве. Работают только потому, что ~60 точек входа руками зовут `addIndexOfPrototipe()`.
- **`test1.ts` (2753 строки) — мёртвый черновик:** ноль функций, ноль экспортов, никем не
  импортируется. Внутри фикстуры-транскрипты и закомментированные AE-выражения.

### Дубли

| Что | С чем | Какой оставить |
|---|---|---|
| `duplicateArray` | `copyArray` | `duplicateArray` — индексное присваивание не зависит от переопределённого прототипа |
| `getFileTypeByExt` | `typeFileByExtname` | механизм первого (корректно режет расширение) + тип `Title` из второго |
| `manyImports` | `importManyFiles` | база `importManyFiles` + отчёт `problems` из `manyImports` |
| `testFileInFolder` | `getUniqueFileName` | второй (учитывает очередь рендера), но починить квадратичный цикл |
| `findBpmEmoji` | `findDanceEmoji` | второй — не зависит от формы контейнера |
| `findItemInProjectWinByComment` | `findLayerInCompByComment` | общее ядро `groupByComment(collection, count, comments)` |
| 3 конвертера времени | | один вход `toSeconds(value, {fps, unit})` с явной единицей |
| 3 чистильщика имён | | примитивы `stripExt` / `stripEmoji` / `collapseSpaces` |
| 3 создателя композиций | `createNewComp_v2`, `createNewComp`, `compFromFootage` | свести к одному с явными параметрами |

---

## Очередь переноса

**Волна 1 — чистые функции, без AE. ✅ ПЕРЕНЕСЕНА 2026-09-25.**

| откуда | куда |
|---|---|
| `checkSome/isValidLine.ts` | `strings/isValidTextLine.ts` |
| `duplicateArray.ts` | `array/duplicateArray.ts` |
| `getCompositionType.ts` | `aep/getCompositionType.ts` |
| `getPrimaryFormat.ts` | `aep/getPrimaryFormat.ts` |
| `convertMsToTimeWithFPS.ts` | `time/convertMsToTimeWithFPS.ts` |
| `generatRandomNickName.ts` | `randomGen/generateRandomName.ts` (опечатка в имени файла исправлена) |

**Переносить не потребовалось:** `getRandomDurationInSec` — это в точности здешний
`randomGen/getDurationInSecconds.ts`. `isArray` и `msToTime` тоже уже здесь.

**Волна 2 — пути и имена, после починки.** `getFileTypeByExt` (#15, #24), `getTimeFromFileName`,
`createFolderRecursive`, `readFileByLine` (#22). `pathBasename`/`pathDirname`/`pathExtname`
переносить НЕ нужно — здесь есть полноценный `fs/path` (порт node:path), который их вытесняет.

**Волна 3 — базовый AE.** `findLayersInComp`, `sortItems`, `replaceLayerWithItem`,
`purgeAllMemory`, `forEachLayer`.

**Волна 4 — раскладка и анимация, после редизайна.** `calculateNewPosition` как основное API
позиционирования (#9), `relocationLayerInComp` через него пресетами (#11),
`applyEffectToLayer` / `applyTransformToLayer` (#18), `setTitleInTextLayer`.

**Не переносить:** `test1.ts`, `importProjAndCreateTitle` (сценарий, не утилита),
`createPNGscreenShot`, `setValueAtKey` (#19 — переносить нечего), `manyImport` (поглощается),
`addConcat` (риск выше пользы), `animatingLayer` (#2 — до починки не тащить),
`identifityWH` (владелец считает её ненужной).

---

## Что делать с найденным в старом проекте

Решение владельца: **чинить по дороге** — каждая функция правится в момент переноса сюда,
старый проект живёт как есть. Отдельно обсуждается только то, что приводит к потере работы.
