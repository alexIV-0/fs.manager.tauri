// Интервал между выдачами файла — ДИАПАЗОН [A, B] секунд, из которого берётся
// случайная величина. A === B = точный интервал (старое поведение).
//
// ГЛАВНАЯ ГРАБЛЯ: драйвер переоценивает маршрут КАЖДЫЙ тик планировщика (~30 c),
// а не один раз за промежуток. Живой `Math.random()` в гейте означал бы новый
// бросок на каждом тике — и постинг случался бы на первом же тике, где бросок
// оказался меньше прошедшего времени. То есть фактическое ожидание сползло бы
// к МИНИМУМУ диапазона (минимум из десятков бросков), а обратный отсчёт в UI
// прыгал бы туда-сюда каждые полминуты.
//
// Поэтому бросок ДЕТЕРМИНИРОВАННЫЙ: сеется ключом промежутка (маршрут + время
// последнего поста). Пока пост не случился — ключ тот же, значит и цель та же:
// на всех тиках и между перезапусками программы. Новый пост двигает `last` →
// ключ меняется → диапазон разыгрывается заново. Состояние хранить не нужно.

/** Нормализует значение свойства `interval` в пару [min, max] неотрицательных секунд.
 *  Понимает и число (сайдкары до перехода на valueRange), и перевёрнутый диапазон. */
export function normalizeIntervalRange(v: any): [number, number] {
	if (Array.isArray(v)) {
		const a = Number(v[0]);
		const b = Number(v[1] ?? v[0]);
		const lo = Number.isFinite(a) ? a : 0;
		const hi = Number.isFinite(b) ? b : lo;
		return [Math.max(0, Math.min(lo, hi)), Math.max(0, Math.max(lo, hi))];
	}
	const n = Number(v);
	const one = Number.isFinite(n) ? Math.max(0, n) : 0;
	return [one, one];
}

// FNV-1a → mulberry32: короткий детерминированный PRNG из строки-ключа.
function hashSeed(key: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < key.length; i++) {
		h ^= key.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

function mulberry32(seed: number): number {
	let t = (seed + 0x6d2b79f5) | 0;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Целевой интервал (сек) для текущего промежутка: равномерно в [min, max], но
 *  стабильно при одном и том же `seedKey` (см. шапку файла). */
export function pickInterval(range: [number, number], seedKey: string): number {
	const [lo, hi] = range;
	if (hi <= lo) return lo;
	return lo + Math.floor(mulberry32(hashSeed(seedKey)) * (hi - lo + 1));
}
