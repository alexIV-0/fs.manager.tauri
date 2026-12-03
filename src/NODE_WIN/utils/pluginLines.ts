// pluginLines.ts — линии плагина: какая новее (add-plugin-catalog, решение 3а).
//
// Линия — то, что лежит в `plugin.json` → `version` и в данных ноды → `pluginVersion`
// (`0.1`, `0.2`, `1.0.0`). Сравнение — числовое по частям: строкой `0.10` оказался бы
// «меньше» `0.9`. Недостающая часть = 0 (`0.2` и `0.2.0` — одна линия).
//
// Модуль чистый — без сторов и React: его гоняет и проверка вне программы.

function lineParts(line: string): (number | string)[] {
	return String(line)
		.trim()
		.split('.')
		.map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

/** < 0 — `a` старше (раньше) `b`, > 0 — новее, 0 — та же линия. */
export function compareLines(a: string, b: string): number {
	const pa = lineParts(a);
	const pb = lineParts(b);
	const len = Math.max(pa.length, pb.length);
	for (let i = 0; i < len; i++) {
		const x = pa[i] ?? 0;
		const y = pb[i] ?? 0;
		if (x === y) continue;
		if (typeof x === 'number' && typeof y === 'number') return x - y;
		// Нечисловая часть (`0.2-beta`) — строкой; такие линии каталог не выпускает,
		// но сравнение не должно падать.
		return String(x).localeCompare(String(y));
	}
	return 0;
}

export interface PluginLineEntry {
	pluginId?: string;
	pluginVersion?: string;
}

/** Последняя линия каждого плагина: `pluginId → линия`. Записи без плагина пропускаются. */
export function latestLines(entries: readonly PluginLineEntry[]): Map<string, string> {
	const latest = new Map<string, string>();
	for (const { pluginId, pluginVersion } of entries) {
		if (!pluginId || !pluginVersion) continue;
		const known = latest.get(pluginId);
		if (known === undefined || compareLines(pluginVersion, known) > 0) latest.set(pluginId, pluginVersion);
	}
	return latest;
}

/**
 * Линии плагина после `fromLine` до `toLine` включительно, по возрастанию — цепочка
 * `upgrade` (каждая линия переводит настройки с прошлой). Берутся только установленные.
 */
export function linesBetween(entries: readonly PluginLineEntry[], pluginId: string, fromLine: string, toLine: string): string[] {
	const lines = new Set<string>();
	for (const e of entries) {
		if (e.pluginId !== pluginId || !e.pluginVersion) continue;
		if (compareLines(e.pluginVersion, fromLine) > 0 && compareLines(e.pluginVersion, toLine) <= 0) lines.add(e.pluginVersion);
	}
	return [...lines].sort(compareLines);
}
