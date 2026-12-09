// Единый детерминированный JSON для подписи и канонизации plugin.json.
// Ключи объектов сортируются, порядок массивов сохраняется.

export function canonicalJson(value) {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	if (value !== null && typeof value === 'object') {
		return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
	}
	const json = JSON.stringify(value);
	if (json === undefined) throw new Error('Значение не представимо в каноническом JSON');
	return json;
}
