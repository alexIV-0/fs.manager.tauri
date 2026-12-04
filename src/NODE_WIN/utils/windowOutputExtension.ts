// Расширение результата окна плагина (convertFile_v2): объект v2 или JSON 0.1.
// Чистый разбор общий для OutputHandle, computedOutput и каскадной проверки.
export function windowOutputExtension(raw: unknown): string {
	let value = raw;
	if (typeof value === 'string') {
		if (!value) return '';
		try { value = JSON.parse(value); } catch { return ''; }
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
	const ext = (value as Record<string, unknown>).outputExtension;
	return typeof ext === 'string' ? ext.trim() : '';
}
