import { tryToImportByName } from './tryToImportByName';

// =========================================================================================
// импортировать файл в проект
//
// Для 'PROJECT' возвращает не сам импорт, а ПАПКУ, в которую AE разложил содержимое
// импортированного .aep — дальше работают именно с ней.
//
// _path  — путь к файлу. Может не прийти вовсе (необязательный вход) — тогда false.
//          Если файла по этому пути нет, делается вторая попытка:
//          найти в той же папке файл с тем же «очищенным» именем (обход эмодзи
//          и спецсимволов в имени) — см. tryToImportByName
// _type  — как импортировать: 'FOOTAGE' (по умолчанию), 'PROJECT', 'COMP' и т.д.
//          Значение должно быть ключом ImportAsType; неизвестное уронит функцию
// → импортированный item (FootageItem / CompItem / FolderItem) либо false,
//   если файл не найден или его нельзя импортировать указанным способом
//
// ! ДОБАВЛЯЕТ элементы в проект. Для .aep — целую папку с содержимым.
// =========================================================================================
export function importFile(_path: string | undefined, _type?: keyof typeof ImportAsType) {
	if (typeof _path != 'string' || _path == '') {
		return false;
	}
	if (typeof _type == 'undefined') {
		_type = 'FOOTAGE';
	}
	var newFile;
	var importOptions;

	try {
		importOptions = new ImportOptions(File(_path));
	} catch (e) {
		// файла по пути нет — пробуем найти его же с «грязным» именем.
		// ВАЖНО: тело catch собственным try не защищено, поэтому результат
		// tryToImportByName надо проверить ДО конструктора, иначе исключение
		// улетит наружу вместо честного return false
		if (_type == 'FOOTAGE') {
			newFile = tryToImportByName(_path);
			if (!newFile) {
				return false;
			}
			importOptions = new ImportOptions(newFile);
		} else {
			return false;
		}
	}

	if (!importOptions || !importOptions.canImportAs(ImportAsType[_type])) {
		return false;
	}

	newFile = app.project.importFile(importOptions);

	if (_type == 'PROJECT') {
		// ищем папку импортированного проекта.
		// Перебираем ОДНУ коллекцию — rootFolder: раньше счётчик шёл по
		// rootFolder.numItems, а индексация по app.project.items (плоский список
		// ВСЕХ элементов), и после импорта .aep нужная папка часто оказывалась
		// за границей цикла
		var regEx = /\.aep$/i;
		for (var i = 1; i <= app.project.rootFolder.numItems; i++) {
			var item = app.project.rootFolder.item(i);
			if (item instanceof FolderItem && regEx.test(item.name)) {
				newFile = item;
				break;
			}
		}
	}

	return newFile;
}
