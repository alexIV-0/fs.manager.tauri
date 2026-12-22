// Детерминированный шум для рисования (общий для плоского вида плагина `chart` и объекта `chart` 3D-мира):
// хеш двух целых → 0…1, гладкий шум, зерно по времени свечи и по строке (id объекта). Вместо Math.random:
// тот же вход — тот же кадр (восковые свечи плоского вида — `plugins-dev/chart/render/wax.ts`, пламя в 3D —
// add-chart-3d 4а.3, `chartFlame` в `chart-model.ts`).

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

/** Зерно экземпляра по строке (id объекта в сцене): FNV-1a, 32 бита — два графика с разными id дрожат по-разному. */
export function seedOfString(s: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h | 0;
}

/** Гладкий шум 0…1 по `x` (значения в целых точках, между ними — плавно). */
export function noise(seed: number, x: number): number {
	const i = Math.floor(x);
	const f = x - i;
	const k = f * f * (3 - 2 * f);
	const a = hash(seed, i);
	return a + (hash(seed, i + 1) - a) * k;
}
