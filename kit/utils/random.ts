// Случайное целое — общее для программы и плагинов v2 (из src/Utils/getRandomInt.ts).

export function getRandomInt(min: number | [number, number], max?: number) {
	if (Array.isArray(min)) {
		max = min[1];
		min = min[0];
	} else if (typeof max == 'undefined') {
		max = min;
		min = 0;
	}
	if (max < min) {
		var temp = max;
		max = min;
		min = temp;
	}
	if (min === max) {
		return min;
	}
	var randNum = Math.floor(Math.random() * (max - min + 1)) + min;
	return randNum;
}
