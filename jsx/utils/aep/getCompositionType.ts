// =========================================================================================
// формат по соотношению сторон
//
// _size       — [ширина, высота]; значения приводятся к числу
// _tolerance  — допуск для квадрата, по умолчанию 0.02 (2%): 1080×1078 всё ещё квадрат
// → 'square' | 'horizontal' | 'vertical'
//
// Высота 0 даёт Infinity и, как следствие, 'horizontal' — проверять на стороне вызова.
// =========================================================================================
export function getCompositionType(_size: number[], _tolerance = 0.02) {
	var aspectRatio = +_size[0] / +_size[1];
	var squareRatio = 1;

	if (Math.abs(aspectRatio - squareRatio) <= _tolerance) {
		return 'square';
	} else if (aspectRatio > 1) {
		return 'horizontal';
	} else {
		return 'vertical';
	}
}
