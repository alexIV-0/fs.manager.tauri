import { importFile } from './importFile';

// =========================================================================================
// импортировать пачку файлов как FOOTAGE
//
// В отличие от одиночного importFile не бросает и не теряет неудачи: что удалось —
// в files, что нет — строкой в problems. Поэтому годится для пользовательских списков,
// где часть файлов может отсутствовать.
//
// _arr  — массив ПУТЕЙ (строк). undefined уронит функцию на .length; пустой массив
//         вернёт два пустых списка
// → { files: Item[], problems: string[] }
//
// ! ИМПОРТИРУЕТ файлы в проект — по одному на каждый удачный элемент.
// =========================================================================================
export function manyImportFile(_arr: string[]) {
	var filesArr: any[] = [];
	var problemsArr: string[] = [];

	for (var i = 0; i < _arr.length; i++) {
		var item = _arr[i];
		var curFile = importFile(item, 'FOOTAGE');

		if (!curFile) {
			// в сообщение идёт сам путь: раньше тут было item.path, а item — строка,
			// поэтому в отчёт попадало 'undefined' и диагностика терялась
			problemsArr.push('не удалось импортировать файл: ' + item);
			continue;
		}

		filesArr.push(curFile);
	}

	return { files: filesArr, problems: problemsArr };
}
