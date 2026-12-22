// Геометрия вписывания картинки и кадра видео в рамку слоя (`image.props.fit`, design Д6) и перспективы слоя.

import type { SceneImageFit } from '../../kit/plugin/contract';

export type Rect = { x: number; y: number; w: number; h: number };

/** Что брать из источника (`s*`) и куда класть на холсте (`d*`) — аргументы `drawImage` из 9 чисел. */
export type FitPlacement = { sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number };

/**
 * Вписать источник `srcW × srcH` в рамку:
 *   - `contain` — целиком, с сохранением пропорций, по центру (поля прозрачные);
 *   - `cover` — заполнить рамку, лишнее по краям источника обрезается поровну;
 *   - `fill` — растянуть на рамку без сохранения пропорций.
 * Пустой источник или рамка — `null` (рисовать нечего).
 */
export function fitRect(mode: SceneImageFit, srcW: number, srcH: number, box: Rect): FitPlacement | null {
	if (!(srcW > 0 && srcH > 0 && box.w > 0 && box.h > 0)) return null;
	if (mode === 'fill') return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: box.x, dy: box.y, dw: box.w, dh: box.h };
	if (mode === 'cover') {
		const scale = Math.max(box.w / srcW, box.h / srcH);
		const sw = box.w / scale;
		const sh = box.h / scale;
		return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh, dx: box.x, dy: box.y, dw: box.w, dh: box.h };
	}
	const scale = Math.min(box.w / srcW, box.h / srcH);
	const dw = srcW * scale;
	const dh = srcH * scale;
	return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: box.x + (box.w - dw) / 2, dy: box.y + (box.h - dh) / 2, dw, dh };
}

// ── Перспектива и поворот слоя (`corners`, `rotation` договора; add-stream-tool, правки 2026-12-21) ──
//
// Матрицу слоя считает договор (`sceneLayerHomography`): точка рамки → точка холста. Здесь —
// то, что нужно, чтобы нарисовать по ней: охватывающий прямоугольник для WebGL и сетка треугольников
// для запасного пути без WebGL.

/** Точка `[x, y]`. */
export type Point = [number, number];

/** Аргументы `setTransform(a, b, c, d, e, f)`: x′ = a·x + c·y + e, y′ = b·x + d·y + f. */
export type Affine = [number, number, number, number, number, number];

/** Проективная ли матрица 3×3 (иначе — аффинная, её можно поставить холсту). */
export function isProjective(m: readonly number[]): boolean {
	return Math.abs(m[6]) > 1e-12 || Math.abs(m[7]) > 1e-12 || Math.abs(m[8] - 1) > 1e-12;
}

/** Аффинная матрица 3×3 как аргументы `setTransform`. */
export function affineOf(m: readonly number[]): Affine {
	return [m[0], m[3], m[1], m[4], m[2], m[5]];
}

/**
 * Охватывающий прямоугольник четырёхугольника в целых пикселях, с запасом `pad` (сглаживание края),
 * обрезанный кадром `width × height`. Вне кадра — `null`.
 */
export function quadBounds(quad: readonly Point[], width: number, height: number, pad = 1): Rect | null {
	const xs = quad.map((p) => p[0]);
	const ys = quad.map((p) => p[1]);
	const x0 = Math.max(0, Math.floor(Math.min(...xs)) - pad);
	const y0 = Math.max(0, Math.floor(Math.min(...ys)) - pad);
	const x1 = Math.min(width, Math.ceil(Math.max(...xs)) + pad);
	const y1 = Math.min(height, Math.ceil(Math.max(...ys)) + pad);
	if (!(x1 > x0 && y1 > y0)) return null;
	return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Аффинное преобразование треугольника `src` в треугольник `dst` (аргументы `setTransform`).
 * Вырожденный источник — `null`.
 */
export function triangleAffine(src: readonly Point[], dst: readonly Point[]): Affine | null {
	const [[s0x, s0y], [s1x, s1y], [s2x, s2y]] = src;
	const [[d0x, d0y], [d1x, d1y], [d2x, d2y]] = dst;
	const ux = s1x - s0x;
	const uy = s1y - s0y;
	const vx = s2x - s0x;
	const vy = s2y - s0y;
	const den = ux * vy - vx * uy;
	if (Math.abs(den) < 1e-12) return null;
	const a = ((d1x - d0x) * vy - (d2x - d0x) * uy) / den;
	const c = ((d2x - d0x) * ux - (d1x - d0x) * vx) / den;
	const b = ((d1y - d0y) * vy - (d2y - d0y) * uy) / den;
	const d = ((d2y - d0y) * ux - (d1y - d0y) * vx) / den;
	return [a, b, c, d, d0x - a * s0x - c * s0y, d0y - b * s0x - d * s0y];
}

/** Треугольник, раздвинутый от своей середины на `by` пикселей: соседние куски сетки перекрываются, шва не видно. */
export function expandTriangle(tri: readonly Point[], by: number): Point[] {
	const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
	const cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
	return tri.map(([x, y]): Point => {
		const dx = x - cx;
		const dy = y - cy;
		const len = Math.hypot(dx, dy);
		return len > 0 ? [x + (dx / len) * by, y + (dy / len) * by] : [x, y];
	});
}

/** Кусок сетки: треугольник в рамке слоя (`src`, пиксели холста до преобразования) и он же на холсте (`dst`). */
export type MeshTriangle = { src: Point[]; dst: Point[] };

/** Сколько клеток сетки по каждой стороне в запасном пути без WebGL: 12 × 12 × 2 = 288 треугольников. */
export const MESH_CELLS = 12;

/**
 * Сетка запасного пути: рамка `box` делится на `n × n` клеток, каждая — на два треугольника; вершины
 * переносятся на холст проективной матрицей `m` (`sceneLayerHomography`). В каждом куске перспектива
 * заменяется аффинным приближением — чем мельче сетка, тем точнее. Точка за горизонтом — кусок пропущен.
 */
export function meshTriangles(box: Rect, m: readonly number[], n = MESH_CELLS): MeshTriangle[] {
	const project = (x: number, y: number): Point | null => {
		const w = m[6] * x + m[7] * y + m[8];
		return w > 1e-12 ? [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w] : null;
	};
	const src: Point[][] = [];
	const dst: (Point | null)[][] = [];
	for (let j = 0; j <= n; j++) {
		src.push([]);
		dst.push([]);
		for (let i = 0; i <= n; i++) {
			const p: Point = [box.x + (box.w * i) / n, box.y + (box.h * j) / n];
			src[j].push(p);
			dst[j].push(project(p[0], p[1]));
		}
	}
	const out: MeshTriangle[] = [];
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			const tl = dst[j][i];
			const tr = dst[j][i + 1];
			const br = dst[j + 1][i + 1];
			const bl = dst[j + 1][i];
			if (tl && tr && bl) out.push({ src: [src[j][i], src[j][i + 1], src[j + 1][i]], dst: [tl, tr, bl] });
			if (tr && br && bl) out.push({ src: [src[j][i + 1], src[j + 1][i + 1], src[j + 1][i]], dst: [tr, br, bl] });
		}
	}
	return out;
}
