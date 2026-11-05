# Индекс утилит `jsx/utils`

⚠️ **Файл собирается автоматически — не редактируй.** Источник: код в `jsx/utils`.
Пересобрать: `npm run jsx:map`; на `npm run jsx:watch` обновляется сам.

Обновлено 2026-10-21. Описание — первая осмысленная строка шапки-комментария функции
(или шапки файла). «нет описания» = шапки нет, это повод её дописать.

Как пользоваться: ищи по колонке «Что делает», прежде чем писать новую функцию.

## (корень)

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `assertFinite` | `assertFinite.ts` | проверить, что величина — конечное число, и бросить с ИМЕНЕМ, если нет | само значение, если оно конечное число (удобно писать `var x = assertFinite(…)`) | `dev/autoNews(sw).ts` |
| `msToTime` | `msToTime.ts` | миллисекунды → строка 'HH:MM:SS' | строка вида '01:02:03'. Часы НЕ заворачиваются на сутках: 25 часов дадут '25', | — |

## aep

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `buildTextStyleExpression` | `aep/buildTextStyleExpression.ts` | диапазоны оформления → текст экспрешена для Source Text | текст экспрешена; пустая строка, если оформления, видимого в кадре, нет вовсе | `utils/aep/setStyledTextInLayer.ts` |
| `clearRenderQueue` | `aep/clearRenderQueue.ts` | очистить очередь просчёта |  | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`dev/scaleAvatarByAudio.ts` |
| `closeProject` | `aep/closeProject.ts` | закрыть проект без сохранения и очистить кэши AE |  | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`dev/scaleAvatarByAudio.ts` |
| `compFromFootage` | `aep/compFromFootage.ts` | создать композицию под футаж | CompItem | `dev/scaleAvatarByAudio.ts` |
| `easeKeyAtIndex` | `aep/easeKeyAtIndex.ts` | поставить сглаживание на ключ, размножив KeyframeEase под тип свойства | ничего. ! меняет сглаживание указанного ключа | `utils/aep/panLayerInComp.ts` |
| `findItemInProjectWinByComment` | `aep/findItemInProjectWinByComment.ts` | найти элементы окна проекта по комментарию | словарь { комментарий: [элементы] }. Ключи есть ВСЕГДА для всех запрошенных меток, | `dev/autoNews(sw).ts` |
| `findLayerInCompByComment` | `aep/findLayerInCompByComment.ts` | найти слои композиции по комментарию | словарь { комментарий: [слои] }. Ключи есть ВСЕГДА для всех запрошенных меток, | `dev/autoNews(sw).ts` |
| `getCompositionType` | `aep/getCompositionType.ts` | формат по соотношению сторон | 'square' \| 'horizontal' \| 'vertical' | `utils/aep/getPrimaryFormat.ts` |
| `getEffectsFromLayer` | `aep/getEffectsFromLayer.ts` | достать эффекты слоя по их именам | словарь { имя эффекта: Property }. Ненайденных ключей в словаре НЕТ. | `dev/scaleAvatarByAudio.ts` |
| `getFolder` | `aep/getFolder.ts` | найти папку в окне проекта по имени или создать её | FolderItem — всегда, найденный или только что созданный | — |
| `getPrimaryFormat` | `aep/getPrimaryFormat.ts` | преобладающий формат в списке айтемов | 'square' \| 'horizontal' \| 'vertical', либо null на пустом массиве | — |
| `groupByComment` | `aep/groupByComment.ts` | сгруппировать элементы коллекции AE по метке в поле Comment | словарь { комментарий: [элементы] }. Ключи есть ВСЕГДА для всех запрошенных меток; | `utils/aep/findItemInProjectWinByComment.ts`<br>`utils/aep/findLayerInCompByComment.ts` |
| `importFile` | `aep/importFile.ts` | импортировать файл в проект | импортированный item (FootageItem / CompItem / FolderItem) либо false, | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`dev/scaleAvatarByAudio.ts`<br>`utils/aep/manyImportFile.ts` |
| `manyImportFile` | `aep/manyImportFile.ts` | импортировать пачку файлов как FOOTAGE | { files: Item[], problems: string[] } | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts` |
| `panLayerInComp` | `aep/panLayerInComp.ts` | проезд по слою от одного края композиции до другого | ничего. ! пишет scale слоя и создаёт два ключа в position | `dev/autoNews(sw).ts` |
| `saveProject` | `aep/saveProject.ts` | сохранить проект рядом с целевым файлом, не перезаписывая существующий | абсолютный путь записанного файла (fsName) | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`dev/scaleAvatarByAudio.ts` |
| `scaleCurLayer` | `aep/scaleCurLayer.ts` | масштабировать слой под размер композиции (или под заданный размер) | применённый масштаб в процентах, либо null если масштабировать было нечем | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`utils/aep/panLayerInComp.ts` |
| `setStyledTextInLayer` | `aep/setStyledTextInLayer.ts` | положить в текстовый слой текст с оформлением | true если текст поставлен, false если вход некорректен | `dev/autoNews(sw).ts` |
| `setTitlesByTimings` | `aep/setTitlesByTimings.ts` | разложить титры по таймлайну композиции | время конца последнего титра В СЕКУНДАХ — по нему обычно подрезают композицию. | `dev/autoNews(sw).ts` |
| `tryToImportByName` | `aep/tryToImportByName.ts` | найти файл в папке по «очищенному» имени | объект File ExtendScript при совпадении, либо undefined если ничего не нашлось | `utils/aep/importFile.ts` |

## array

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `duplicateArray` | `array/duplicateArray.ts` | плоская копия массива | новый массив с теми же элементами | — |

## color

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `hexToAeColor` | `color/hexToAeColor.ts` | '#RRGGBB' → цвет для After Effects | [r, g, b] в 0–1, либо null если строка не является корректным '#RRGGBB' | `utils/aep/buildTextStyleExpression.ts`<br>`utils/strings/parseTextMarkup.ts` |
| `isHexColor` | `color/hexToAeColor.ts` | это корректный '#RRGGBB'? |  | `utils/aep/buildTextStyleExpression.ts`<br>`utils/strings/parseTextMarkup.ts` |

## fs

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `cleanName` | `fs/cleanName.ts` | очистить имя файла от «мусорных» символов | очищенная строка. РАСШИРЕНИЕ СОХРАНЯЕТСЯ, пробелы по краям НЕ обрезаются — | `utils/aep/tryToImportByName.ts` |
| `osSep` | `fs/osSep.ts` | разделитель пути текущей операционной системы | '\\' на Windows, '/' на всём остальном | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`dev/scaleAvatarByAudio.ts` |
| `readJsonFile` | `fs/readJsonFile.ts` | прочитать файл и разобрать его как JSON | разобранный объект/массив, либо null: файла нет, не открылся или это не JSON. | `dev/autoNews(sw).ts` |
| `testFileInFolder` | `fs/testFileInFolder.ts` | подобрать свободное имя файла в папке | только ИМЯ файла (не путь). Расширение сохраняется; имя без расширения так и | `utils/aep/saveProject.ts` |

## fs/path

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `isWindowsOS` | `fs/path/_core.ts` | выбор ОС и разделителя (один раз, как osSep) |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathBasename.ts`<br>`utils/fs/path/pathDirname.ts`<br>`utils/fs/path/pathExtname.ts`<br>`utils/fs/path/pathFormat.ts`<br>`utils/fs/path/pathIsAbsolute.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathNormalize.ts`<br>`utils/fs/path/pathParse.ts`<br>`utils/fs/path/pathRelative.ts`<br>`utils/fs/path/pathResolve.ts` |
| `isSep` | `fs/path/_core.ts` | Считается ли код символом-разделителем. На Windows это и '\\', и '/'. |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathBasename.ts`<br>`utils/fs/path/pathDirname.ts`<br>`utils/fs/path/pathExtname.ts`<br>`utils/fs/path/pathFormat.ts`<br>`utils/fs/path/pathIsAbsolute.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathNormalize.ts`<br>`utils/fs/path/pathParse.ts`<br>`utils/fs/path/pathRelative.ts`<br>`utils/fs/path/pathResolve.ts` |
| `isWinDeviceRoot` | `fs/path/_core.ts` | Буква диска A–Z / a–z (для префикса вида 'C:'). |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathBasename.ts`<br>`utils/fs/path/pathDirname.ts`<br>`utils/fs/path/pathExtname.ts`<br>`utils/fs/path/pathFormat.ts`<br>`utils/fs/path/pathIsAbsolute.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathNormalize.ts`<br>`utils/fs/path/pathParse.ts`<br>`utils/fs/path/pathRelative.ts`<br>`utils/fs/path/pathResolve.ts` |
| `validateString` | `fs/path/_core.ts` | Аргумент обязан быть строкой — иначе бросаем с внятным сообщением, как node:path. |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathBasename.ts`<br>`utils/fs/path/pathDirname.ts`<br>`utils/fs/path/pathExtname.ts`<br>`utils/fs/path/pathFormat.ts`<br>`utils/fs/path/pathIsAbsolute.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathNormalize.ts`<br>`utils/fs/path/pathParse.ts`<br>`utils/fs/path/pathRelative.ts`<br>`utils/fs/path/pathResolve.ts` |
| `cwd` | `fs/path/_core.ts` | Замена process.cwd() для ExtendScript: текущая папка либо корень ОС. |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathBasename.ts`<br>`utils/fs/path/pathDirname.ts`<br>`utils/fs/path/pathExtname.ts`<br>`utils/fs/path/pathFormat.ts`<br>`utils/fs/path/pathIsAbsolute.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathNormalize.ts`<br>`utils/fs/path/pathParse.ts`<br>`utils/fs/path/pathRelative.ts`<br>`utils/fs/path/pathResolve.ts` |
| `normalizeString` | `fs/path/_core.ts` | свёртка '.' и '..' (порт normalizeString из node:path) |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathBasename.ts`<br>`utils/fs/path/pathDirname.ts`<br>`utils/fs/path/pathExtname.ts`<br>`utils/fs/path/pathFormat.ts`<br>`utils/fs/path/pathIsAbsolute.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathNormalize.ts`<br>`utils/fs/path/pathParse.ts`<br>`utils/fs/path/pathRelative.ts`<br>`utils/fs/path/pathResolve.ts` |
| `formatExt` | `fs/path/_core.ts` | Нормализует расширение к виду с точкой: 'mov' и '.mov' дают '.mov'; пустое — ''. |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathBasename.ts`<br>`utils/fs/path/pathDirname.ts`<br>`utils/fs/path/pathExtname.ts`<br>`utils/fs/path/pathFormat.ts`<br>`utils/fs/path/pathIsAbsolute.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathNormalize.ts`<br>`utils/fs/path/pathParse.ts`<br>`utils/fs/path/pathRelative.ts`<br>`utils/fs/path/pathResolve.ts` |
| `_format` | `fs/path/_core.ts` | Общее ядро pathFormat: склеивает { root\|dir, base\|name+ext } заданным разделителем. |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathBasename.ts`<br>`utils/fs/path/pathDirname.ts`<br>`utils/fs/path/pathExtname.ts`<br>`utils/fs/path/pathFormat.ts`<br>`utils/fs/path/pathIsAbsolute.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathNormalize.ts`<br>`utils/fs/path/pathParse.ts`<br>`utils/fs/path/pathRelative.ts`<br>`utils/fs/path/pathResolve.ts` |
| — | `fs/path/index.ts` | (нет экспортируемых функций) | | `dev/scaleAvatarByAudio.ts`<br>`utils/fs/testFileInFolder.ts` |
| `pathBasename` | `fs/path/pathBasename.ts` | pathBasename(path[, suffix]) — последний сегмент пути. |  | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`utils/aep/compFromFootage.ts`<br>`utils/aep/saveProject.ts`<br>`utils/fs/path/index.ts` |
| `pathDirname` | `fs/path/pathDirname.ts` | pathDirname(path) — каталог пути (всё до последнего сегмента). |  | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`utils/aep/saveProject.ts`<br>`utils/fs/path/index.ts` |
| `pathExtname` | `fs/path/pathExtname.ts` | pathExtname(path) — расширение с точкой. |  | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`utils/aep/compFromFootage.ts`<br>`utils/aep/saveProject.ts`<br>`utils/fs/path/index.ts` |
| `pathFormat` | `fs/path/pathFormat.ts` | pathFormat(obj) — собрать путь из { root\|dir, base\|name+ext }. Обратное pathParse(). |  | `utils/fs/path/index.ts` |
| `pathIsAbsolute` | `fs/path/pathIsAbsolute.ts` | pathIsAbsolute(path) — абсолютный ли путь. |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathResolve.ts` |
| `pathJoin` | `fs/path/pathJoin.ts` | pathJoin(...paths) — склеить сегменты разделителем ОС и нормализовать. |  | `dev/autoNews(sw).ts`<br>`utils/aep/saveProject.ts`<br>`utils/fs/path/index.ts` |
| `pathNormalize` | `fs/path/pathNormalize.ts` | pathNormalize(path) — свернуть '.', '..' и лишние разделители. |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathJoin.ts`<br>`utils/fs/path/pathResolve.ts` |
| `pathParse` | `fs/path/pathParse.ts` | pathParse(path) → { root, dir, base, ext, name } |  | `utils/fs/path/index.ts` |
| `pathRelative` | `fs/path/pathRelative.ts` | pathRelative(from, to) — относительный путь от from к to. |  | `utils/fs/path/index.ts` |
| `pathResolve` | `fs/path/pathResolve.ts` | pathResolve(...paths) — собрать абсолютный путь (справа налево). |  | `utils/fs/path/index.ts`<br>`utils/fs/path/pathRelative.ts` |

## prototips

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `addIndexOf` | `prototips/addIndexOf.ts` | полифил Array.prototype.indexOf |  | `utils/aep/getEffectsFromLayer.ts`<br>`utils/aep/groupByComment.ts` |
| `isArray` | `prototips/isArray.ts` | массив ли это | boolean. Для TypeScript это ещё и type-guard: внутри ветки значение сужается | `utils/randomGen/getDurationInSeconds.ts` |

## randomGen

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `generateRandomName` | `randomGen/generateRandomName.ts` | случайное правдоподобное имя/ник | строка вида 'ColdFox88', 'John Smith', 'xX_michael', 'CYBERNINJA42' | — |
| `getDurationInSeconds` | `randomGen/getDurationInSeconds.ts` | случайная длительность в секундах, выровненная по кадрам | секунды. При равных границах возвращается ровно эта граница | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`utils/aep/panLayerInComp.ts` |
| `getRandomColor` | `randomGen/getRandomColor.ts` | случайный цвет в формате After Effects | [r, g, b, a] — каналы в диапазоне 0–1 (а не 0–255), альфа всегда 1. | `utils/randomGen/getRandomColorAdvans.ts` |
| `getRandomColorAdvans` | `randomGen/getRandomColorAdvans.ts` | случайный цвет, заметно отличающийся от предыдущего | [r, g, b] в 0–1 | — |
| `getRandomFloat` | `randomGen/getRandomFloat.ts` | случайное ДРОБНОЕ число в диапазоне | число в диапазоне. Верхняя граница НЕ включается. При равных границах | `utils/randomGen/getRandomColor.ts` |
| `getRandomInt` | `randomGen/getRandomInt.ts` | случайное ЦЕЛОЕ число в диапазоне, оба конца включительно | целое число. Дробные границы округляются ДО расчёта: иначе при дробном _min | `dev/autoNews(sw).ts`<br>`dev/robloxSplitScreen.ts`<br>`utils/aep/panLayerInComp.ts`<br>`utils/randomGen/getDurationInSeconds.ts`<br>`utils/time/buildCutPoints.ts` |
| `normalizeRange` | `randomGen/normalizeRange.ts` | привести границы диапазона к виду { min, max } | { min, max }, где min <= max. Мусор (NaN) не проверяется и пройдёт насквозь | `utils/randomGen/getRandomFloat.ts`<br>`utils/randomGen/getRandomInt.ts` |

## strings

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `isValidTextLine` | `strings/isValidTextLine.ts` | есть ли в строке что-то осмысленное | boolean | — |
| `parseTextMarkup` | `strings/parseTextMarkup.ts` | разметка → { text, ranges } | { text: string, ranges: any[] } | `utils/aep/buildTextStyleExpression.ts`<br>`utils/aep/setStyledTextInLayer.ts` |
| `hasVisualProps` | `strings/parseTextMarkup.ts` | есть ли среди диапазонов хоть одно свойство, которое видно в кадре |  | `utils/aep/buildTextStyleExpression.ts`<br>`utils/aep/setStyledTextInLayer.ts` |
| `splitRespectingQuotes` | `strings/splitRespectingQuotes.ts` | разрезать строку по разделителю, НЕ трогая разделители внутри кавычек | массив кусков; для пустой строки — массив из одной пустой строки | `utils/strings/parseTextMarkup.ts` |
| `trimStr` | `strings/trimStr.ts` | обрезать пробелы по краям строки | строка без пробелов по краям | `utils/strings/parseTextMarkup.ts` |
| `unquote` | `strings/unquote.ts` | снять внешние двойные кавычки и экранирование внутри | строка без внешних кавычек и без экранирующих слешей перед " и \ | `utils/strings/parseTextMarkup.ts` |

## time

| Функция | Файл | Что делает | Возвращает | Кто использует |
|---|---|---|---|---|
| `buildCutPoints` | `time/buildCutPoints.ts` | поделить интервал на N кусков с разбросом границ | массив из _count + 1 значений: [_start, …, _end]. При _count < 1 — [_start, _end] | `dev/autoNews(sw).ts` |
| `convertMsToTimeWithFPS` | `time/convertMsToTimeWithFPS.ts` | миллисекунды → секунды со снапом к ближайшему кадру | секунды (number); при мусоре на входе — NaN, без исключения | `utils/aep/setTitlesByTimings.ts` |
| `normalizeCueTimings` | `time/normalizeCueTimings.ts` | починить тайминги титров: сделать их монотонными и непустыми | НОВЫЙ массив тех же объектов с исправленными from/to. Исходный не мутируется: | `dev/autoNews(sw).ts` |
| `snapToFrame` | `time/snapToFrame.ts` | привести время к ближайшей границе кадра | секунды, выровненные по кадру | `utils/aep/panLayerInComp.ts`<br>`utils/time/buildCutPoints.ts` |

## Никем не используется

Не импортируется ни из `jsx/utils`, ни из `jsx/dev`. Либо ещё пригодится,
либо кандидат на удаление — решать по месту.

- `aep/getFolder.ts`
- `aep/getPrimaryFormat.ts`
- `array/duplicateArray.ts`
- `msToTime.ts`
- `randomGen/generateRandomName.ts`
- `randomGen/getRandomColorAdvans.ts`
- `strings/isValidTextLine.ts`
