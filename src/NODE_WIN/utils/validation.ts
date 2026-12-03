import { Property } from '../definitions/types';

export const isValueValid = (property: Property): boolean => {
	if (!property.controlProps) return false;

	// textedit проверяем до общего early return — value может быть пустым,
	// но нода всё равно валидна если подключён edge (inheritedValue задан)
	if (property.controlType === 'textedit') {
		if (property.controlProps.inheritedValue !== undefined && property.controlProps.inheritedValue !== '') return true;
		return typeof property.controlProps.value === 'string' ? property.controlProps.value !== '' : false;
	}

	// pathNavigator — как textedit выше: собственное значение может быть пустым,
	// когда путь приходит с подключённого входа. Общий `!value` ниже сработал бы
	// раньше ветки pathNavigator и сделал такую ноду невалидной навсегда.
	if (property.controlType === 'pathNavigator') {
		const inherited = property.controlProps.inheritedValue;
		const hasInherited = Array.isArray(inherited) ? inherited.length > 0 : inherited !== undefined && inherited !== '';
		if (hasInherited) return true;
		return typeof property.controlProps.value === 'string' ? property.controlProps.value !== '' : false;
	}

	// encodeSettings — невидимое свойство под попап кодирования. Пустое значение
	// законно: дефолт берётся из профиля, объявленного в ui.json, поэтому «нет значения»
	// это не «не настроено». Ветка нужна на случай `required: true` в чьём-то ui.json —
	// иначе незнакомый тип вернул бы false и сделал ноду невалидной навсегда.
	if (property.controlType === 'encodeSettings') {
		return true;
	}

	// Окно v2 хранит объект настроек; пустой объект — законное начальное значение.
	if (property.controlType === 'pluginWindow') {
		return typeof property.controlProps.value === 'object' && property.controlProps.value !== null;
	}

	if (!property.controlProps.value) {
		return false;
	}

	let value = property.controlProps.value;

	if (property.controlType === 'autocomplete') {
		if (property.controlProps.inheritedValue !== undefined) {
			value = property.controlProps.inheritedValue;
		}
		if (property.outputType === 'array' || property.outputType === 'string' || property.outputType === 'typeByExtension') {
			return Array.isArray(value) ? value.length > 0 : value !== '';
		}
		if (property.outputType === 'path') {
			return Array.isArray(value) ? value.join('/') !== '' : false;
		}
		if (property.outputType === 'timecode') {
			return Array.isArray(value) ? value.length > 0 : false;
		}
	}

	if (property.controlType === 'link') {
		return value !== '' && value !== undefined;
	}

	if (property.controlType === 'checkbox') {
		return Boolean(value);
	}

	if (property.controlType === 'addLink' || property.controlType === 'addPathLink') {
		return Array.isArray(value) ? value.length > 0 && value[0] !== '' : value !== '';
	}

	if (property.controlType === 'ddm') {
		const val = Array.isArray(property.controlProps.value)
			? (property.controlProps.value[0] ?? '')
			: (property.controlProps.value ?? '');
		return val !== '';
	}

	// Modal-based components store their value as JSON string
	if (
		property.controlType === 'keying' ||
		property.controlType === 'overlaySettings' ||
		property.controlType === 'videoAdjustment' ||
		property.controlType === 'titleSettings' ||
		property.controlType === 'convertSettings'
	) {
		return typeof value === 'string' ? value !== '' : false;
	}

	// collectScheme (autoTGcollect) — value — объект { type, ... }; валиден если задан type.
	if (property.controlType === 'collectScheme') {
		return typeof value === 'object' && value !== null && typeof (value as any).type === 'string' && (value as any).type !== '';
	}

	// folderRequirements (checkFolder) — value это { rows }. Валидно, пока есть хотя бы
	// одна строка: пустая проверка ничего не проверяет и форму на сайте не порождает.
	if (property.controlType === 'folderRequirements') {
		const rows = (value as any)?.rows;
		return Array.isArray(rows) && rows.length > 0;
	}

	// Числовые/диапазонные контролы: значение есть (проверено выше) — значит валидно.
	//
	// Раньше их здесь не было, и они падали в финальный `return false`. Не стреляло
	// только потому, что ни один из них не помечен `required` ни в одном ui.json:
	// поставь галочку — и нода стала бы невалидной НАВСЕГДА, без единого сообщения.
	if (property.controlType === 'slider' || property.controlType === 'valueRange' || property.controlType === 'timecode') {
		return Array.isArray(value) ? value.length > 0 : value !== '' && value !== undefined;
	}

	// Незнакомый controlType. Возвращаем false (как раньше), но ГРОМКО: иначе новый
	// тип контрола с `required` превращается в ноду, которая не валидна никогда, и
	// причину приходится искать на ощупь.
	console.warn(
		`[isValueValid] controlType "${property.controlType}" не обработан — property "${property.id}" ` +
			`считается невалидным. Добавьте ветку в src/NODE_WIN/utils/validation.ts.`,
	);
	return false;
};
