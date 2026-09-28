import { isArray } from '../prototips/isArray';
import { getRandomInt } from './getRandomInt';

// =========================================================================================
// случайная длительность в секундах, выровненная по кадрам
//
// Случайное время нельзя брать как попало: доля секунды, не попадающая на границу
// кадра, даёт дрожание на монтаже. Поэтому случайное число берётся в КАДРАХ и уже
// потом переводится в секунды.
//
// _rand  — сколько секунд: число (тогда диапазон 0..число), [max] или [min, max].
//          Перевёрнутый диапазон меняется местами; пустой массив даёт 0
// _fps   — частота кадров композиции; 0 или undefined дадут NaN без ошибки
// → секунды. При равных границах возвращается ровно эта граница
//
// Побочных эффектов нет.
// =========================================================================================
export function getDurationInSeconds(_rand: number | number[], _fps: number) {
	var minVal = 0;
	var maxVal = 0;

	if (isArray(_rand)) {
		if (_rand.length === 1) {
			minVal = 0;
			maxVal = _rand[0];
		} else if (_rand.length >= 2) {
			minVal = _rand[0];
			maxVal = _rand[1];
		}
	} else {
		// просто число
		minVal = 0;
		maxVal = _rand as number;
	}

	// если вдруг перепутали порядок
	if (maxVal < minVal) {
		var tmp = maxVal;
		maxVal = minVal;
		minVal = tmp;
	}

	// если оба значения равны → вернём фиксированное число
	if (minVal === maxVal) {
		return minVal;
	}

	var minFrame = minVal * _fps;
	var maxFrame = maxVal * _fps;

	var randNum = getRandomInt(minFrame, maxFrame);
	var sec = randNum / _fps;

	return sec;
}
