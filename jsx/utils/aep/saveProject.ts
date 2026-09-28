import { pathBasename } from '../fs/path/pathBasename';
import { pathDirname } from '../fs/path/pathDirname';
import { pathExtname } from '../fs/path/pathExtname';
import { pathJoin } from '../fs/path/pathJoin';

import { testFileInFolder } from '../fs/testFileInFolder';

// =========================================================================================
// сохранить проект рядом с целевым файлом, не перезаписывая существующий
//
// Имя берётся от inObj.targetPath (без его расширения) и получает расширение .aep.
// Если такой файл уже есть, testFileInFolder подберёт свободное имя с суффиксом _1, _2…
//
// _inObj    — объект параметров прогона; читается ТОЛЬКО поле targetPath (строка-путь).
//             Если поля нет, pathDirname бросит на проверке типа
// _addName  — необязательная пометка в имени: 'roblox' даст 'имя-roblox.aep'.
//             Удобно, когда из одного исходника сохраняется несколько вариантов проекта
// → абсолютный путь записанного файла (fsName)
//
// ! ПИШЕТ .aep на диск и меняет app.project.file — все последующие save() пойдут
//   уже в новый файл.
// =========================================================================================
export function saveProject(_inObj: any, _addName?: string): string {
	var addName = '';
	if (typeof _addName != 'undefined') {
		addName = '-' + _addName;
	}

	var folder = pathDirname(_inObj.targetPath);
	var extName = pathExtname(_inObj.targetPath);
	var name = pathBasename(_inObj.targetPath, extName) + addName + '.aep';
	var fileName = testFileInFolder(folder, name);

	var newAEP_file = new File(pathJoin(folder, fileName));
	app.project.save(newAEP_file);

	return newAEP_file.fsName;
}
