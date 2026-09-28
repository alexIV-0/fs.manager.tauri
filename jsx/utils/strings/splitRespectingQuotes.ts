// =========================================================================================
// разрезать строку по разделителю, НЕ трогая разделители внутри кавычек
//
// Нужно везде, где список пишет человек: «красный, "тихо, но чётко", жирный» — это три
// элемента, а не четыре. Обычный `split(',')` разорвал бы кавычки пополам.
//
// Кавычки в результате СОХРАНЯЮТСЯ — вызывающий по ним понимает, что это была строка,
// а не ключевое слово. Снять их отдельно: strings/unquote.
// Обратный слеш экранирует следующий символ и тоже остаётся в результате.
//
// _value  — исходная строка
// _sep    — разделитель, один символ (по умолчанию запятая)
// → массив кусков; для пустой строки — массив из одной пустой строки
// =========================================================================================
export function splitRespectingQuotes(_value: string, _sep: string) {
	var sep = typeof _sep == 'string' && _sep.length > 0 ? _sep.charAt(0) : ',';
	var parts: string[] = [];
	var current = '';
	var inQuotes = false;
	var escaped = false;

	for (var i = 0; i < _value.length; i++) {
		var ch = _value.charAt(i);

		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (ch == '\\') {
			current += ch;
			escaped = true;
			continue;
		}
		if (ch == '"') {
			inQuotes = !inQuotes;
			current += ch;
			continue;
		}
		if (ch == sep && !inQuotes) {
			parts.push(current);
			current = '';
			continue;
		}
		current += ch;
	}

	parts.push(current);
	return parts;
}
