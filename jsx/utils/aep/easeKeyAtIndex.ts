// =========================================================================================
// поставить сглаживание на ключ, размножив KeyframeEase под тип свойства
//
// Единственное, ради чего эта функция существует: `setTemporalEaseAtKey` требует МАССИВ
// объектов KeyframeEase, и его длина зависит от типа значения свойства. Правило из
// документации:
//
//     TwoD   → 2 объекта   (например audioLevels)
//     ThreeD → 3 объекта   (например scale)
//     всё остальное → 1    (сюда попадают и TwoD_SPATIAL / ThreeD_SPATIAL — position!)
//
// ⚠️ Ловушка именно в последней строке: position двумерна по значению, но её тип —
// TwoD_SPATIAL, а не TwoD, поэтому ей нужен ОДИН объект, а не два. Перепутать легко,
// а ошибка вылезет уже в AE. Здесь длина считается сама, по propertyValueType.
//
// Сознательно НЕ делает ничего больше: не ставит значение, не выбирает время, не
// трогает тип интерполяции. Это решения вызывающего, и прятать их нельзя — иначе
// получится функция на восемь параметров, читать которую труднее, чем пять строк,
// которые она заменяет.
//
// _property  — свойство слоя, у которого уже есть ключ с индексом _keyIndex
// _keyIndex  — индекс ключа, в диапазоне [1..numKeys]
// _easeIn    — ОДИН объект KeyframeEase для входа; размножится сам
// _easeOut   — то же для выхода; если не передан, берётся _easeIn (как это делает
//              сам AE в setInterpolationTypeAtKey)
// → ничего. ! меняет сглаживание указанного ключа
// =========================================================================================
export function easeKeyAtIndex(_property: any, _keyIndex: number, _easeIn: any, _easeOut?: any) {
	var easeOut = typeof _easeOut == 'undefined' ? _easeIn : _easeOut;

	var count = easeCountFor(_property);
	var inArr = [];
	var outArr = [];

	for (var i = 0; i < count; i++) {
		inArr.push(_easeIn);
		outArr.push(easeOut);
	}

	_property.setTemporalEaseAtKey(_keyIndex, inArr, outArr);
}

// =========================================================================================
// сколько объектов KeyframeEase нужно этому свойству
//
// _property  — свойство слоя
// → 2 для TwoD, 3 для ThreeD, 1 для всего остального (включая spatial-типы)
// =========================================================================================
function easeCountFor(_property: any) {
	//@ts-ignore
	if (_property.propertyValueType === PropertyValueType.TwoD) {
		return 2;
	}
	//@ts-ignore
	if (_property.propertyValueType === PropertyValueType.ThreeD) {
		return 3;
	}
	return 1;
}
