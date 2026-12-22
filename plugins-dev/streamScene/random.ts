// Случайность с зерном: порядок треков фоновой музыки повторяется в превью сайта, в эфире и в
// будущем офлайн-рендере (design Д5: зерно — `id` слоя).

/** Зерно из строки: FNV-1a, 32 бита. */
export function seedOf(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** Генератор mulberry32: числа в [0, 1), один и тот же ряд для одного зерна. */
export function seededRandom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
