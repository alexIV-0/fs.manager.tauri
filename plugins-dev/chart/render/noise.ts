// Детерминированный шум для рисования: хеш двух целых → 0…1, зерно по времени свечи, гладкий шум.
// Вместо Math.random: тот же вход — тот же кадр (восковые свечи, лужицы объёма).

/** Целочисленный хеш двух чисел → 0…1. */
export function hash(a: number, b: number): number {
	let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(((b | 0) + 0x632be5ab) | 0, 0xc2b2ae35);
	h ^= h >>> 16;
	h = Math.imul(h, 0x7feb352d);
	h ^= h >>> 15;
	h = Math.imul(h, 0x846ca68b);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967296;
}

/** Зерно свечи по времени открытия (мс, больше 2³²). */
export function seedOf(t: number): number {
	return (hash(t % 4294967296, Math.floor(t / 4294967296)) * 4294967296) | 0;
}

/** Гладкий шум 0…1 по `x` (значения в целых точках, между ними — плавно). */
export function noise(seed: number, x: number): number {
	const i = Math.floor(x);
	const f = x - i;
	const k = f * f * (3 - 2 * f);
	const a = hash(seed, i);
	return a + (hash(seed, i + 1) - a) * k;
}
