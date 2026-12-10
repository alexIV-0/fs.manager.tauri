// Значение свойства, переопределяющего тип выхода (`output.typeFromProperty`).
// Один источник для подписи выхода (OutputHandle) и для проверки связей
// (useCascadeValidation): иначе цвет хендла и допустимость связи разошлись бы.

type PropLike = { id: string; controlProps?: { value?: unknown } };

export function selectedTypeOf(properties: readonly PropLike[] | undefined, propertyId: string | undefined): string | null {
	return selectedTypesOf(properties, propertyId)[0] ?? null;
}

/**
 * Все выбранные типы. Выход «Объединить в список» (`mergeToArray` 0.2, поле-метки «Виды
 * файлов») несёт несколько видов сразу: `video` + `audio`. Первый — основной: по нему
 * цвет хендла и всё, что умеет только один тип; связь принимает вход, у которого есть
 * КАЖДЫЙ из них (`acceptsTypes`).
 */
export function selectedTypesOf(properties: readonly PropLike[] | undefined, propertyId: string | undefined): string[] {
	if (!propertyId || !properties) return [];
	const raw = properties.find((p) => p.id === propertyId)?.controlProps?.value;
	const list = Array.isArray(raw) ? raw : [raw];
	const out: string[] = [];
	for (const v of list) {
		const t = typeof v === 'string' ? v.trim() : '';
		if (t && !out.includes(t)) out.push(t);
	}
	return out;
}

/** Тип выхода в `computedOutput`: `type` — основной (первый), `types` — все, если их больше одного. */
export type OutputTypeInfo = { type?: unknown; types?: unknown };

/** Все типы выхода: `types`, если есть, иначе один `type`. */
export function outputTypesOf(out: OutputTypeInfo | null | undefined): string[] {
	if (!out) return [];
	if (Array.isArray(out.types) && out.types.length > 0) return out.types.filter((t): t is string => typeof t === 'string' && t !== '');
	const t = Array.isArray(out.type) ? out.type[0] : out.type;
	return typeof t === 'string' && t ? [t] : [];
}

/** Поля типа для `computedOutput`: основной тип и, если их несколько, весь список. */
export function typeFields(types: readonly string[]): { type: string; types?: string[] } {
	return types.length > 1 ? { type: types[0], types: [...types] } : { type: types[0] ?? '' };
}

/** Вход принимает выход, если `all` или в нём есть каждый тип выхода. Типов нет — решит каскад. */
export function acceptsTypes(accepted: readonly string[] | undefined, types: readonly string[]): boolean {
	if (!accepted) return true;
	if (accepted.includes('all')) return true;
	if (types.length === 0) return true;
	return types.every((t) => accepted.includes(t));
}

/**
 * Тип выхода только что добавленной ноды: базовый тип свойства-источника с учётом
 * `typeFromProperty` / `typeFallback` — как потом посчитает каскад. Иначе до первой правки
 * у ноды с выбранными видами («Виды файлов» = video) тип был пустым, и связь принималась
 * любым входом.
 */
export function initialOutputType(
	baseType: string,
	properties: readonly PropLike[] | undefined,
	output: { typeFromProperty?: string; typeFallback?: string } | undefined,
): { type: string; types?: string[] } {
	const overrides = selectedTypesOf(properties, output?.typeFromProperty);
	if (overrides.length > 0) return typeFields(overrides);
	if (output?.typeFromProperty && output.typeFallback) return { type: output.typeFallback };
	return { type: baseType };
}
