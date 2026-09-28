import { pathBasename } from '../fs/path/pathBasename';
import { pathExtname } from '../fs/path/pathExtname';

/** Длительность композиции для источников без собственной длительности (картинка), в секундах. */
var STILL_DURATION = 1;
/** Частота кадров для таких источников. */
var STILL_FPS = 25;

// =========================================================================================
// создать композицию под футаж
//
// Композиция получает размеры, пиксельное соотношение, длительность и частоту кадров
// самого футажа — то есть «обёртку ровно по материалу». Имя берётся от файла без
// расширения: 'clip.mov' → композиция 'clip'.
//
// _item  — импортированный футаж. Обязателен. Частая ошибка — передать сюда результат
//          importFile, не проверив его: при неудаче тот отдаёт false, и функция упадёт
//          на чтении .name
// → CompItem
//
// ! СОЗДАЁТ композицию в корне проекта.
//
// У картинки (и любого источника без своей длительности) duration и frameRate нулевые,
// а addComp требует положительные и иначе бросает. Для таких подставляем 1 секунду
// при 25 fps — дальше длительность всё равно задаёт монтаж.
// =========================================================================================
export function compFromFootage(_item: FootageItem): CompItem {
	var duration = _item.duration > 0 ? _item.duration : STILL_DURATION;
	var frameRate = _item.frameRate > 0 ? _item.frameRate : STILL_FPS;

	return app.project.items.addComp(
		pathBasename(_item.name, pathExtname(_item.name)),
		_item.width,
		_item.height,
		_item.pixelAspect,
		duration,
		frameRate,
	);
}
