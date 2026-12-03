/**
 * Поля ноды v2: условия показа и значения, которые уходят в исполнение
 * (openspec/changes/add-portable-plugins, спека plugin-format-v2).
 *
 * Смысл — ровно как у «Плейграунда» сайта (`innovation-hub/lib/playground/nodes.ts`:
 * `conditionHolds`, `paramVisible`, `visibleOptions`, `viewParams`, `effectiveParams`),
 * потому что одна и та же нода показывается и там, и в NODE_WIN. Правишь смысл здесь —
 * правь и там (и наоборот).
 *
 * Чистый модуль без импортов значений: им пользуются NODE_WIN (показ свойств), движок
 * обработки (что уйдёт в `run`), сборщик и проверка формата.
 */
import type { FieldCondition, FieldOption, FieldValue, NodeField, RunParams } from './contract';

/** Достаточно для условий: id и условие показа. Свойства NODE_WIN тоже подходят. */
export type FieldLike = { id: string; showIf?: FieldCondition };

type Values = Record<string, unknown>;

/**
 * Виден ли параметр при текущих значениях. С `fields` — по цепочке: скрыто поле, от
 * которого зависит условие, — скрыто и это. Цикл условий (его не пропускает сборщик)
 * разрывается: поле в цикле считается видимым.
 */
export function fieldVisible(field: FieldLike, values: Values, fields?: readonly FieldLike[], seen?: Set<string>): boolean {
	if (!field.showIf) return true;
	const chain = seen ?? new Set<string>();
	if (chain.has(field.id)) return true;
	chain.add(field.id);
	try {
		return conditionHolds(field.showIf, values, fields, field, chain);
	} finally {
		chain.delete(field.id);
	}
}

/**
 * Условие выполнено. `in` — значение подходит и само поле условия видно (по цепочке);
 * `notIn` — значение не из списка или поле скрыто: скрытое значение ничего не решает.
 * Нет значения — пустая строка.
 */
export function conditionHolds(
	cond: FieldCondition,
	values: Values,
	fields?: readonly FieldLike[],
	self?: FieldLike,
	seen?: Set<string>,
): boolean {
	if ('any' in cond) return cond.any.some((c) => conditionHolds(c, values, fields, self, seen));
	if ('all' in cond) return cond.all.every((c) => conditionHolds(c, values, fields, self, seen));
	if ('not' in cond) return !conditionHolds(cond.not, values, fields, self, seen);
	const value = (values[cond.param] ?? '') as string | boolean;
	const parent = fields?.find((f) => f.id === cond.param);
	const parentVisible = parent && parent !== self ? fieldVisible(parent, values, fields, seen) : true;
	if ('notIn' in cond) return !parentVisible || !cond.notIn.includes(value);
	return parentVisible && cond.in.includes(value);
}

/** Варианты выбора, доступные при текущих значениях (`options[].showIf`). */
export function visibleOptions(field: FieldLike & { options?: FieldOption[] }, values: Values, fields?: readonly FieldLike[]): FieldOption[] {
	return (field.options ?? []).filter((option) => !option.showIf || conditionHolds(option.showIf, values, fields, field));
}

const CHOICE_KINDS = new Set<NodeField['kind']>(['select', 'segmented']);

/**
 * Выбор, значение которого обязано быть среди `options`. Со словарём хозяина
 * (`optionsFrom`) или своим вводом (`free`) — нет: значение из словаря («video») или
 * вписанное человеком вариантом описания не бывает, и заменять его умолчанием нельзя.
 */
function closedChoice(field: NodeField): boolean {
	return CHOICE_KINDS.has(field.kind) && !!field.options?.length && !field.optionsFrom && !field.free;
}

/**
 * Значения, как их видит нода: незаданные — умолчанием; выбор, которого среди доступных
 * вариантов нет (вариант убран или скрыт условием), — умолчанием или первым доступным
 * (кроме выбора со словарём хозяина или своим вводом — `closedChoice`).
 * Для условий и полей.
 */
export function viewParams(fields: readonly NodeField[], params: Values): RunParams {
	const base: Values = { ...params };
	for (const field of fields) {
		if (base[field.id] === undefined && field.default !== undefined) base[field.id] = field.default;
	}
	let view = base;
	// Выбор зависит от других выборов: двух проходов хватает на цепочку (как на сайте).
	// Значение каждый раз — исходное: замена первого прохода не должна закрепляться.
	for (let pass = 0; pass < 2; pass++) {
		const next: Values = { ...base };
		for (const field of fields) {
			if (!closedChoice(field)) continue;
			const options = visibleOptions(field, view, fields);
			const value = String(base[field.id] ?? '');
			if (options.some((o) => o.value === value)) continue;
			const fallback = options.find((o) => o.value === String(field.default ?? '')) ?? options[0];
			if (fallback) next[field.id] = fallback.value;
		}
		view = next;
	}
	return view as RunParams;
}

/**
 * Что уходит в `run`: значения как у ноды (`viewParams`), без полей, скрытых условием.
 * Ключи, которых нет среди полей описания, проходят как есть.
 */
export function effectiveParams(fields: readonly NodeField[], params: Values): RunParams {
	const view = viewParams(fields, params);
	const out: Values = { ...params };
	for (const field of fields) {
		if (field.showIf && !fieldVisible(field, view, fields)) delete out[field.id];
		else if (view[field.id] !== undefined) out[field.id] = view[field.id];
	}
	return out as Record<string, FieldValue>;
}

/** Все поля, на которые ссылается условие (для проверки описания). */
export function conditionRefs(cond: FieldCondition, out: string[] = []): string[] {
	if ('any' in cond) cond.any.forEach((c) => conditionRefs(c, out));
	else if ('all' in cond) cond.all.forEach((c) => conditionRefs(c, out));
	else if ('not' in cond) conditionRefs(cond.not, out);
	else out.push(cond.param);
	return out;
}
