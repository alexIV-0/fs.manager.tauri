import { cleanName } from '../fs/cleanName';

// =========================================================================================
// найти файл в папке по «очищенному» имени
//
// Запасной путь для importFile: ExtendScript не всегда открывает файл по пути, где есть
// эмодзи и редкие символы. Тогда берём папку этого пути, чистим имена всех файлов в ней
// тем же способом (cleanName) и ищем совпадение — так файл находится по сути имени,
// а не по его точному байтовому виду.
//
// _path  — исходный путь к файлу. Обязателен
// → объект File ExtendScript при совпадении, либо undefined если ничего не нашлось
//   (вызывающий ОБЯЗАН проверить: передавать undefined в new ImportOptions нельзя)
//
// Побочных эффектов нет — только чтение файловой системы.
// =========================================================================================
export function tryToImportByName(_path: string): any {
	//@ts-ignore
	var folderPath: any = File(_path).parent;

	//@ts-ignore
	var originalName: string = cleanName(File(_path).displayName);

	//@ts-ignore
	var files: any = Folder(folderPath).getFiles();
	var newF;

	for (var i = 0; i < files.length; i++) {
		var fName = cleanName(files[i].displayName);
		if (fName == originalName) {
			newF = files[i];
			break;
		}
	}

	return newF;
}
