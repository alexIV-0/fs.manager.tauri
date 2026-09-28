// =========================================================================================
// масштабировать слой под размер композиции (или под заданный размер)
//
// _layer  — слой; нужны .width, .height, .containingComp и transform.scale.
//           Если на scale уже стоят ключи, setValue бросит — это поведение AE
// _scale  — КАК масштабировать:
//             'width'  — вписать по ширине
//             'height' — вписать по высоте
//             'fit'    — целиком поместить внутрь, без обрезки (могут остаться поля)
//             'fill'   — заполнить целиком, часть изображения уйдёт за края
//             число    — доля высоты композиции; числовая строка ('50') тоже примется
// _size   — [ширина, высота]: считать не от композиции, а от этих размеров.
//           Работает ТОЛЬКО для строковых режимов, в числовой ветке игнорируется
// → применённый масштаб в процентах, либо null если масштабировать было нечем
//   (не задан _scale или режим не распознан). null, а не 0: ноль неотличим от
//   осознанного «масштаб 0%», и вызывающий, считающий от результата, молча
//   получал бы неверную геометрию
//
// ! ПИШЕТ transform.scale слоя.
// =========================================================================================
export function scaleCurLayer(_layer: any, _scale: 'width' | 'height' | 'fit' | 'fill' | number, _size?: number[]) {
	if (typeof _scale == 'undefined') {
		return null;
	}

	// числовая строка ('50') — это число; всё остальное остаётся строкой-режимом
	_scale = !isNaN(Number(_scale)) ? Number(_scale) : _scale;

	var newScale = 100;

	switch (typeof _scale) {
		case 'string':
			var size: any = {
				width: _layer.containingComp.width,
				height: _layer.containingComp.height,
			};
			if (typeof _size != 'undefined') {
				size.width = _size[0];
				size.height = _size[1];
			}

			if (_scale == 'fit' || _scale == 'fill') {
				var sWidth = (size.width / _layer.width) * 100;
				var sHeight = (size.height / _layer.height) * 100;
				// fit — по меньшей стороне (влезет целиком), fill — по большей (заполнит)
				newScale = _scale == 'fit' ? Math.min(sWidth, sHeight) : Math.max(sWidth, sHeight);
			} else {
				var axis = String(_scale).toLowerCase();
				// неизвестный режим (опечатка вроде 'widht') дал бы undefined → NaN,
				// и NaN уехал бы прямо в слой. Лучше честно вернуть null
				if (axis != 'width' && axis != 'height') {
					return null;
				}
				newScale = (size[axis] / _layer[axis]) * 100;
			}
			break;

		case 'number':
			newScale = (_layer.containingComp.height * _scale) / _layer.width;
			break;
	}

	// страховка от NaN/Infinity: в слой должно уходить только конечное число
	if (!isFinite(newScale)) {
		return null;
	}

	_layer.transform.scale.setValue([newScale, newScale]);
	return newScale;
}
