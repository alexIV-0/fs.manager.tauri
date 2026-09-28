import { parseTextMarkup } from '../strings/parseTextMarkup';
import { buildTextStyleExpression } from './buildTextStyleExpression';

// =========================================================================================
// положить в текстовый слой текст с оформлением
//
// На входе текст с разметкой `<фрагмент>[Bold, #FF3B30, x1.5]` (формат — см.
// strings/parseTextMarkup). Чистый текст уходит в ЗНАЧЕНИЕ свойства, оформление —
// экспрешеном поверх.
//
// Почему так, а не текстом прямо в экспрешен: значение остаётся читаемым и правится
// руками в композиции, а экспрешен только досталяет стиль. Заодно не нужно экранировать
// текст при подстановке в код.
//
// _layer  — текстовый слой; у не-текстового не окажется свойства Source Text
// _text   — текст с разметкой; пустая строка и не-строка дают false без изменений слоя
// → true если текст поставлен, false если вход некорректен
//
// ⚠️ Посимвольное оформление требует After Effects 25.0+ (см. buildTextStyleExpression).
// =========================================================================================
export function setStyledTextInLayer(_layer: any, _text: string) {
	if (typeof _text != 'string' || _text.length == 0) {
		return false;
	}

	var parsed = parseTextMarkup(_text);
	var sourceText = _layer.property('Source Text');

	// берём существующий TextDocument, чтобы не потерять шрифт, кегль и выключку,
	// настроенные в шаблоне композиции
	var textDoc = sourceText.value;
	textDoc.text = parsed.text;
	sourceText.setValue(textDoc);

	// нечего оформлять — экспрешен не ставим вовсе, пусть свойство останется чистым.
	// пустую строку вернёт и разметка из одних тегов: тег в кадр не попадает,
	// и экспрешен из одного комментария только мешал бы читать проект
	sourceText.expression = buildTextStyleExpression(parsed.ranges);
	return true;
}
