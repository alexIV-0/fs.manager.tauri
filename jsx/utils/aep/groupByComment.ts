import { addIndexOf } from '../prototips/addIndexOf';

// =========================================================================================
// сгруппировать элементы коллекции AE по метке в поле Comment
//
// Общее ядро для findItemInProjectWinByComment (ищет по окну проекта, единица перебора —
// item) и findLayerInCompByComment (ищет внутри композиции, единица — layer). Сами функции
// остаются раздельными: у них разные коллекции и разный смысл, объединять их в одну
// с флагом было бы хуже. Здесь лежит только то, что у них дословно совпадает.
//
// Коллекции AE нумеруются С ЕДИНИЦЫ и не являются массивами, поэтому на вход идут
// длина и функция доступа, а не сам список.
//
// _count       — сколько элементов в коллекции (numItems / numLayers)
// _getAt       — доступ по индексу: function (i) { return comp.layer(i); }. Индекс 1-based
// _commentArr  — список искомых комментариев
// → словарь { комментарий: [элементы] }. Ключи есть ВСЕГДА для всех запрошенных меток;
//   если совпадений не было — пустой массив. Поэтому res.main[0] у ненайденной метки
//   даёт undefined, а не падение на чтении свойства undefined
//
// Побочных эффектов нет. Ставит полифил Array.prototype.indexOf, если его нет.
// =========================================================================================
export function groupByComment(_count: number, _getAt: (i: number) => any, _commentArr: string[]) {
	//@ts-ignore
	if (typeof [].indexOf !== 'function') {
		addIndexOf();
	}

	var returnArr: any = {};

	// предзаполняем все запрошенные ключи: промах должен быть пустым массивом,
	// а не отсутствующим ключом — иначе вызывающий падает вдали от причины
	for (var k = 0; k < _commentArr.length; k++) {
		returnArr[_commentArr[k]] = [];
	}

	for (var i = 1; i <= _count; i++) {
		var element = _getAt(i);
		//@ts-ignore — Array.prototype.indexOf нет в lib ES3, полифил стоит выше
		var index = _commentArr.indexOf(element.comment);
		if (index != -1) {
			returnArr[_commentArr[index]].push(element);
		}
	}

	return returnArr;
}
