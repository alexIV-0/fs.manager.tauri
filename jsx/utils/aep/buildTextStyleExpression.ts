import { hexToAeColor } from '../color/hexToAeColor';
import { hasVisualProps } from '../strings/parseTextMarkup';

// =========================================================================================
// диапазоны оформления → текст экспрешена для Source Text
//
// Про формат разметки эта функция НЕ знает — она принимает готовые диапазоны, поэтому
// подходит любому их источнику, не только strings/parseTextMarkup.
//
// База — `text.sourceText.style`: стиль берётся из ЗНАЧЕНИЯ свойства, поэтому сам текст
// в экспрешен подставлять не надо (и не надо его экранировать) — он приезжает из значения,
// а экспрешен только досталяет оформление. Сеттеры возвращают тот же объект стиля,
// отсюда цепочка.
//
// ⚠️ Посимвольные аргументы (startIndex, numOfCharacters) у сеттеров появились в
// After Effects 25.0 (2024). В более старых версиях те же вызовы применят свойство
// ко ВСЕМУ слою, молча и без ошибки.
//
// _ranges  — массив { start, length, props }, где props = { bold?, italic?, color?, scale?, note? }
//            start — смещение в символах от нуля, length — ДЛИНА, не индекс конца
// → текст экспрешена; пустая строка, если оформления, видимого в кадре, нет вовсе
// =========================================================================================
export function buildTextStyleExpression(_ranges: any[]) {
	var lines: string[] = [];

	// оформления, которое что-то меняет в кадре, может не быть вовсе —
	// тогда экспрешен не нужен, и возвращаем пустую строку
	if (!hasVisualProps(_ranges)) {
		return '';
	}

	lines.push('var st = text.sourceText.style;');
	// базовый кегль читаем из стиля: множитель `x1.5` означает «в полтора раза
	// больше того, что есть», а что есть — решает шаблон композиции
	lines.push('var baseSize = st.fontSize;');

	for (var i = 0; i < _ranges.length; i++) {
		var range = _ranges[i];
		var props = range.props;
		var pos = ', ' + range.start + ', ' + range.length + ')';

		// тег-комментарий в кадр не попадает — но оставляем след, чтобы по экспрешену
		// было видно, что у фрагмента была подсказка диктору
		if (typeof props.note == 'string' && props.note.length > 0) {
			lines.push('// тег: ' + oneLine(props.note));
		}

		if (props.color) {
			var rgb = hexToAeColor(props.color);
			if (rgb) {
				lines.push('st = st.setFillColor(' + colorLiteral(rgb) + pos + ';');
				// цвет без включённой заливки не виден: в шаблоне заливка могла быть снята
				lines.push('st = st.setApplyFill(true' + pos + ';');
			}
		}
		if (props.scale) {
			lines.push('st = st.setFontSize(baseSize * ' + formatNumber(props.scale) + pos + ';');
		}
		// начертание — faux: работает с любым шрифтом и не требует знать
		// PostScript-имена начертаний, которых у шрифта может не быть вовсе
		if (props.bold) {
			lines.push('st = st.setFauxBold(true' + pos + ';');
		}
		if (props.italic) {
			lines.push('st = st.setFauxItalic(true' + pos + ';');
		}
	}

	// экспрешен обязан вернуть объект стиля — его текст AE и покажет
	lines.push('st;');

	return lines.join('\n');
}

/** [r, g, b] → литерал `[0.9294, 0.298, 0.0275]` для подстановки в экспрешен */
function colorLiteral(_rgb: number[]) {
	return '[' + formatNumber(_rgb[0]) + ', ' + formatNumber(_rgb[1]) + ', ' + formatNumber(_rgb[2]) + ']';
}

/** округление до 4 знаков: иначе 0.9058823529411765 уедет в экспрешен целиком */
function formatNumber(_value: number) {
	return String(Math.round(_value * 10000) / 10000);
}

/** тег может содержать перенос строки, а комментарий в экспрешене — не может */
function oneLine(_value: string) {
	return _value.replace(/[\r\n]+/g, ' ');
}
