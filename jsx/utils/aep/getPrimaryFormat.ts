import { getCompositionType } from './getCompositionType';

// =========================================================================================
// преобладающий формат в списке айтемов
//
// Считает, каких форматов в списке больше — по нему и делается композиция, когда исходники
// разношёрстные.
//
// _arr  — массив айтемов/футажей, у каждого нужны .width и .height
// → 'square' | 'horizontal' | 'vertical', либо null на пустом массиве
//
// При равенстве побеждает тот формат, который набрал большинство ПЕРВЫМ, то есть порядок
// элементов влияет на результат.
// =========================================================================================
export function getPrimaryFormat(_arr: any) {
	var formatVideos: any = {};
	var maxCount = 0;
	var mostFrequentWord = null;

	for (var i = 0; i < _arr.length; i++) {
		var size = [_arr[i].width, _arr[i].height];
		var word = getCompositionType(size);

		if (typeof formatVideos[word] === 'undefined') {
			formatVideos[word] = 0;
		}
		formatVideos[word] = formatVideos[word] + 1;

		if (formatVideos[word] > maxCount) {
			maxCount = formatVideos[word];
			mostFrequentWord = word;
		}
	}

	return mostFrequentWord;
}
