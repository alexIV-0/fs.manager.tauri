// Значение свойства, переопределяющего тип выхода (`output.typeFromProperty`).
// Один источник для подписи выхода (OutputHandle) и для проверки связей
// (useCascadeValidation): иначе цвет хендла и допустимость связи разошлись бы.

type PropLike = { id: string; controlProps?: { value?: unknown } };

export function selectedTypeOf(properties: readonly PropLike[] | undefined, propertyId: string | undefined): string | null {
	if (!propertyId || !properties) return null;
	const raw = properties.find((p) => p.id === propertyId)?.controlProps?.value;
	const value = Array.isArray(raw) ? raw[0] : raw;
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}
