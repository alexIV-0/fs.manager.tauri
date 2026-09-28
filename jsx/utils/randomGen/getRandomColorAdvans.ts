import { getRandomColor } from './getRandomColor';

// =========================================================================================
// случайный цвет, заметно отличающийся от предыдущего
//
// Нужно, когда цвета идут подряд (подсветка реплик, метки слоёв) и два соседних
// не должны оказаться почти одинаковыми.
//
// _previousColor  — предыдущий цвет [r, g, b] в 0–1, либо null/undefined если его ещё
//                   не было (тогда подойдёт первый же случайный)
// _diff           — минимальная разница, 0–1: нормированное евклидово расстояние между
//                   цветами. 0.4 — заметно разные. Если не передать, условие никогда
//                   не выполнится и вернётся последний случайный цвет
// → [r, g, b] в 0–1
//
// Побочных эффектов нет.
//
// ⚠️ Попыток максимум 50. Если за них подходящий цвет не нашёлся, возвращается
//    последний сгенерированный — БЕЗ признака того, что порог не выдержан.
// =========================================================================================
export function getRandomColorAdvans(_previousColor: any, _diff: number) {
	var newColor: number[] = getRandomColor();
	var attempts = 0;
	var maxAttempts = 50;

	// нет предыдущего цвета — сравнивать не с чем, первый же подходит.
	// Проверяем именно «нет пригодного значения», а не === null: undefined
	// (необъявленное поле, пустая переменная) тоже должен считаться отсутствием
	if (!_previousColor || !(_previousColor instanceof Array)) {
		return newColor;
	}

	while (attempts < maxAttempts) {
		newColor = getRandomColor();
		attempts++;

		if (getColorDifference(newColor, _previousColor) >= _diff) {
			break;
		}
	}

	return newColor;

	// расстояние между цветами, приведённое к 0–1:
	// делим на sqrt(3) — длину диагонали единичного куба RGB
	function getColorDifference(_color1: number[], _color2: number[]) {
		var dr = _color1[0] - _color2[0];
		var dg = _color1[1] - _color2[1];
		var db = _color1[2] - _color2[2];

		var diff = Math.sqrt(dr * dr + dg * dg + db * db);
		return diff / Math.sqrt(3);
	}
}
