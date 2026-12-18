// Цвета для градиентов и смешивания: цвет из стиля (hex, rgb, rgba) → составляющие. Именованный цвет
// («red») не разбирается — у вызывающего на этот случай свой запасной путь.

/** Цвет → [r, g, b, a] (0–255, 0–255, 0–255, 0–1); не разобрать — null. */
export function rgbaOf(color: string): [number, number, number, number] | null {
	const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color);
	if (hex) {
		let h = hex[1];
		if (h.length <= 4) h = [...h].map((ch) => ch + ch).join('');
		return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
	}
	const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(color);
	if (rgb) {
		const a = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
		return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), a];
	}
	return null;
}

const css = (r: number, g: number, b: number, a: number) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(a * 1000) / 1000})`;

/** Цвет с прозрачностью для градиента области; цвет, который не разобрать, — null. */
export function withAlpha(color: string, alpha: number): string | null {
	const c = rgbaOf(color);
	return c ? css(c[0], c[1], c[2], c[3] * Math.max(0, Math.min(1, alpha))) : null;
}

/** Смесь цветов: `k` — доля второго (0…1); любой не разобрать — null. */
export function mixColor(a: string, b: string, k: number): string | null {
	const x = rgbaOf(a);
	const y = rgbaOf(b);
	if (!x || !y) return null;
	const t = Math.max(0, Math.min(1, k));
	return css(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t, x[3] + (y[3] - x[3]) * t);
}
