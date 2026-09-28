import { splitRespectingQuotes } from './splitRespectingQuotes';
import { trimStr } from './trimStr';
import { unquote } from './unquote';
import { isHexColor } from '../color/hexToAeColor';

// =========================================================================================
// РАЗМЕТКА ТЕКСТА: `<фрагмент>[Bold, #FF3B30, x1.5, "тег"]`
//
// ⚠️ Это ПОЛОВИНА КОНТРАКТА. Вторая половина — на сайте, в
// innovation-hub/lib/tools/element/markup.ts (там же канонический текст грамматики,
// и там эта функция называется parseMarkup). Менять что-то здесь = менять контракт,
// и править надо обе стороны.
//
// Свойства внутри [] распознаются ПО ФОРМЕ, без ключей — поэтому парсеру не нужен JSON:
//     Bold / Italic  → начертание
//     #RRGGBB        → цвет
//     x1.5           → МНОЖИТЕЛЬ кегля (не кегль: какой кегль в композиции — заранее неизвестно)
//     "текст"        → комментарий-тег, подсказка диктору. В КАДР НЕ ПОПАДАЕТ
//
// Экранирование: обратный слеш перед `< > [ ] \`.
// Вложенность запрещена — диапазоны не пересекаются и ложатся в вызовы сеттеров один к одному.
// Пересекающееся оформление сайт раскладывает в соседние фрагменты, повторяя общее свойство.
//
// ⛔ Символ в циклах разбора зовётся `ch`, и переименовывать его в `char` НЕЛЬЗЯ:
// `char` — зарезервированное слово ES3 (future reserved word, из Java-наследия), и
// ExtendScript роняет на нём ВЕСЬ собранный файл на разборе, до исполнения
// («Illegal use of reserved word 'char'»). Ни tsc, ни сборка об этом не предупреждают.
// Из того же списка: int, byte, boolean, double, float, long, short, final, goto, enum.
// =========================================================================================

// =========================================================================================
// разметка → { text, ranges }
//
// ranges — массив { start, length, props }, где start — смещение в ЧИСТОМ тексте от нуля,
// а length — ДЛИНА в символах (не индекс конца): именно в таком виде их ждут сеттеры
// стиля AE — style.setXXX(value, startIndex, numOfCharacters).
//
// props — { bold?, italic?, color?: '#RRGGBB', scale?: number, note?: string }
//
// Всё, что не разобралось как фрагмент, остаётся текстом. Это не снисходительность к
// мусору, а требование формата: файл правят руками и скриптами, и потерять при чтении
// хотя бы символ нельзя.
//
// _source  — текст с разметкой
// → { text: string, ranges: any[] }
// =========================================================================================
export function parseTextMarkup(_source: string) {
	var text = '';
	var ranges: any[] = [];
	var i = 0;

	while (i < _source.length) {
		var ch = _source.charAt(i);

		if (ch == '\\') {
			var next = i + 1 < _source.length ? _source.charAt(i + 1) : '';
			if (next != '' && isSpecialChar(next)) {
				text += next;
				i += 2;
				continue;
			}
			// одинокий слеш — обычный символ: в тексте он встречается чаще,
			// чем ошибка экранирования, и съедать его было бы потерей содержимого
			text += ch;
			i += 1;
			continue;
		}

		if (ch == '<') {
			var close = findFragmentEnd(_source, i);
			var propsEnd = close >= 0 ? findPropsEnd(_source, close + 1) : -1;
			if (close >= 0 && propsEnd >= 0) {
				var fragment = unescapeText(_source.substring(i + 1, close));
				var props = parseProps(_source.substring(close + 2, propsEnd));
				if (fragment.length > 0) {
					// диапазон только у фрагмента с распознанными свойствами:
					// `<текст>[]` и фрагмент с одним неизвестным свойством — это просто текст
					if (hasProps(props)) {
						ranges.push({ start: text.length, length: fragment.length, props: props });
					}

					text += fragment;
				}
				i = propsEnd + 1;
				continue;
			}
			// не нашли пару `>[` … `]` — значит это обычная угловая скобка в тексте
		}

		text += ch;
		i += 1;
	}

	return { text: text, ranges: ranges };
}

// =========================================================================================
// есть ли среди диапазонов хоть одно свойство, которое видно в кадре
// тег сюда не считается: он подсказка диктору, а не оформление
// =========================================================================================
export function hasVisualProps(_ranges: any[]) {
	for (var i = 0; i < _ranges.length; i++) {
		var props = _ranges[i].props;
		if (props.color || props.scale || props.bold || props.italic) {
			return true;
		}
	}
	return false;
}

// =========================================================================================
// разбор списка свойств из `[…]`
// запятая внутри кавычек не разделитель — этим занимается splitRespectingQuotes
// =========================================================================================
function parseProps(_body: string) {
	var props: any = {};
	var parts = splitRespectingQuotes(_body, ',');

	for (var i = 0; i < parts.length; i++) {
		parseProp(parts[i], props);
	}

	return props;
}

// =========================================================================================
// разбор ОДНОГО свойства
//
// Неизвестное свойство молча пропускается: формат будет расширяться, и старый разборщик
// не должен терять содержимое из-за свойства, о котором не знает.
// =========================================================================================
function parseProp(_raw: string, _into: any) {
	var value = trimStr(_raw);
	if (value.length == 0) {
		return;
	}

	var lower = value.toLowerCase();
	if (lower == 'bold') {
		_into.bold = true;
		return;
	}
	if (lower == 'italic') {
		_into.italic = true;
		return;
	}
	if (value.charAt(0) == '#') {
		if (isHexColor(value)) {
			_into.color = value.toUpperCase();
		}
		return;
	}
	if (lower.charAt(0) == 'x') {
		var scale = parseFloat(value.substring(1));
		// ноль и отрицательный множитель — не оформление, а исчезнувший текст
		if (!isNaN(scale) && isFinite(scale) && scale > 0) {
			_into.scale = scale;
		}
		return;
	}
	if (value.charAt(0) == '"' && value.charAt(value.length - 1) == '"') {
		_into.note = unquote(value);
	}
}

// =========================================================================================
// конец фрагмента — первая неэкранированная `>`, за которой СРАЗУ идёт `[`
// вложенность запрещена, поэтому внутренние `<` искать не нужно: всё до `>` — плоский текст
// -1 — пары нет, и тогда `<` оказывается обычным символом
// =========================================================================================
function findFragmentEnd(_source: string, _open: number) {
	var escaped = false;
	for (var i = _open + 1; i < _source.length; i++) {
		var ch = _source.charAt(i);
		if (escaped) {
			escaped = false;
			continue;
		}
		if (ch == '\\') {
			escaped = true;
			continue;
		}
		if (ch == '>' && _source.charAt(i + 1) == '[') {
			return i;
		}
	}
	return -1;
}

// =========================================================================================
// закрывающая `]` списка свойств
// кавычки учитываются: `]` внутри тега — обычный символ, и остановиться на ней
// значило бы разрезать свойство пополам
// =========================================================================================
function findPropsEnd(_source: string, _open: number) {
	var inQuotes = false;
	var escaped = false;
	for (var i = _open + 1; i < _source.length; i++) {
		var ch = _source.charAt(i);
		if (escaped) {
			escaped = false;
			continue;
		}
		if (ch == '\\') {
			escaped = true;
			continue;
		}
		if (ch == '"') {
			inQuotes = !inQuotes;
			continue;
		}
		if (ch == ']' && !inQuotes) {
			return i;
		}
	}
	return -1;
}

/** символы, которые в тексте обязаны быть экранированы обратным слешем */
function isSpecialChar(_ch: string) {
	return _ch == '<' || _ch == '>' || _ch == '[' || _ch == ']' || _ch == '\\';
}

/** есть ли у фрагмента хоть одно распознанное свойство */
function hasProps(_props: any) {
	for (var key in _props) {
		if (_props.hasOwnProperty(key)) {
			return true;
		}
	}
	return false;
}

/** снимает экранирование с куска текста */
function unescapeText(_value: string) {
	var out = '';
	var escaped = false;
	for (var i = 0; i < _value.length; i++) {
		var ch = _value.charAt(i);
		if (escaped) {
			out += ch;
			escaped = false;
			continue;
		}
		if (ch == '\\') {
			escaped = true;
			continue;
		}
		out += ch;
	}
	return out;
}
