// 2D вокруг 3D-кадра (openspec/changes/add-chart-3d, design Д6, Д8): фон под миром (радиальное
// пятно образца), «настроение» по тренду, виньетка, затемнение слева, подписи цен у правого края
// линий и ярлык цены с отсчётом до закрытия свечи. Числа и вид — слои HTML образца
// (`den_live.html`: #stage, .mood, #vig, #fade, .ax, .tag). Рисуется тем же холстом слоя, без
// времени на стене: всё — из аргументов.
//
// «Настроение», виньетка и затемнение слева ложатся только на нарисованное (`source-atop`): с фоном
// «Прозрачный» пустые места слоя остаются прозрачными, а не заливаются тёмным поверх слоёв сцены ниже
// (слой рисует в свой холст — у «Сцены» и у «Графиков»).

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { World3DV1 } from '../../../kit/world3d/types';
import type { ChartStyle } from '../style';
import type { Rect } from './layout';
import { formatNumber } from './format';

/** Цвет `#rgb` / `#rrggbb` → rgba с прозрачностью. Негодный — как есть. */
export function rgba(hex: string, alpha: number): string {
	const m = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(hex.trim());
	if (!m) return hex;
	const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
	const a = Math.max(0, Math.min(1, alpha));
	return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${Math.round(a * 1000) / 1000})`;
}

/** Эллиптический радиальный градиент на весь кадр: центр (cx, cy) и радиусы — доли кадра. */
function ellipse(ctx: LayerContext2D, w: number, h: number, cx: number, cy: number, rx: number, ry: number, stops: [number, string][]): void {
	if (!(w > 0 && h > 0 && rx > 0 && ry > 0)) return;
	ctx.save();
	ctx.translate(cx * w, cy * h);
	ctx.scale(rx * w, ry * h);
	const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
	for (const [at, color] of stops) g.addColorStop(at, color);
	ctx.fillStyle = g;
	// Весь кадр в координатах эллипса.
	ctx.fillRect(-cx / rx, -cy / ry, 1 / rx, 1 / ry);
	ctx.restore();
}

/**
 * Фон под миром: цвет (`colors[0]`), пятно образца (110 % × 90 % в 70 %/40 %: центр `colors[1]`, к
 * 68 % — цвет фона) или ничего (прозрачный — видно слои сцены ниже).
 */
export function drawWorldBackground(ctx: LayerContext2D, world: World3DV1, w: number, h: number): void {
	const bg = world.environment.background;
	const base = bg.colors[0] ?? '#05070B';
	const spot = bg.colors[1] ?? '#101724';
	if (bg.kind === 'transparent') return;
	ctx.fillStyle = base;
	ctx.fillRect(0, 0, w, h);
	if (bg.kind === 'radial') ellipse(ctx, w, h, 0.7, 0.4, 1.1, 0.9, [[0, spot], [0.68, base], [1, base]]);
}

/** «Настроение»: зелёное или красное пятно по тренду (−1…1), сила — `post.mood.strength`. */
export function drawMood(ctx: LayerContext2D, world: World3DV1, mood: number, up: string, down: string, w: number, h: number): void {
	const strength = world.post.mood?.strength ?? 0;
	const a = Math.min(1, Math.abs(mood)) * strength;
	if (!(a > 0.001)) return;
	const color = mood > 0 ? up : down;
	ctx.globalCompositeOperation = 'source-atop';
	ellipse(ctx, w, h, 0.72, 0.55, 0.7, 0.6, [[0, rgba(color, a)], [0.7, rgba(color, 0)], [1, rgba(color, 0)]]);
	ctx.globalCompositeOperation = 'source-over';
}

/** Виньетка образца (эллипс 90 % × 85 % в 62 %/50 %, прозрачно до половины) и затемнение слева. */
export function drawFrameShade(ctx: LayerContext2D, world: World3DV1, w: number, h: number): void {
	ctx.globalCompositeOperation = 'source-atop';
	drawShade(ctx, world, w, h);
	ctx.globalCompositeOperation = 'source-over';
}

function drawShade(ctx: LayerContext2D, world: World3DV1, w: number, h: number): void {
	const v = world.post.vignette;
	if (v > 0) ellipse(ctx, w, h, 0.62, 0.5, 0.9, 0.85, [[0, 'rgba(0,0,0,0)'], [0.5, 'rgba(0,0,0,0)'], [1, `rgba(0,0,0,${Math.min(1, v)})`]]);
	const shade = world.post.leftShade;
	if (shade > 0 && w > 0) {
		const base = world.environment.background.colors[0] ?? '#05070B';
		const k = shade / 0.97;
		const g = ctx.createLinearGradient(0, 0, w, 0);
		g.addColorStop(0, rgba(base, 0.97 * k));
		g.addColorStop(0.16, rgba(base, 0.82 * k));
		g.addColorStop(0.34, rgba(base, 0.35 * k));
		g.addColorStop(0.5, rgba(base, 0));
		g.addColorStop(1, rgba(base, 0));
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, w, h);
	}
}

export type PriceLabel = { x: number; y: number; value: number };

const font = (family: string, px: number, weight: string) => `${weight} ${Math.round(px * 10) / 10}px "${family}", monospace`;

/**
 * Столбец шкалы цен в 3D (решение владельца 2026-12-23: «шкала вплотную к цене»): подписи стоят одним столбцом
 * сразу за ярлыком последней цены, на его глубине — по высоте совпадают со свечами (прежде столбец был у правого
 * края линий, правее и ниже ярлыка из-за перспективы). `x` — левый край столбца (px кадра); `skip` — рамка ярлыка:
 * подпись, попавшая под него по высоте, не рисуется (цену показывает сам ярлык).
 */
export type PriceScaleColumn = { x: number; skip?: Rect | null };

/**
 * Подписи цен одним столбцом (как `.ax` образца): слева по `column.x`, по середине высоты; без столбца — слева
 * по точке каждой подписи (`x` кадра линий). У верхнего и нижнего края кадра (выше 20 %, ниже 90 %) не рисуются —
 * там плашки. Возвращает рамку нарисованного (нет — null).
 */
export function drawPriceLabels(ctx: LayerContext2D, s: ChartStyle, labels: readonly PriceLabel[], decimals: number, u: number, h: number, column?: PriceScaleColumn): Rect | null {
	if (!s.showPriceScale || !labels.length) return null;
	const px = s.scaleSize * u;
	ctx.font = font(s.scaleFont, px, '500');
	ctx.fillStyle = s.scaleColor;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	let x0 = Infinity;
	let y0 = Infinity;
	let x1 = -Infinity;
	let y1 = -Infinity;
	for (const l of labels) {
		if (!(l.y > h * 0.2 && l.y < h * 0.9)) continue;
		const x = column ? column.x : l.x;
		if (!Number.isFinite(x)) continue;
		const skip = column?.skip;
		// Подпись под ярлыком цены (полосы высоты пересекаются) не рисуется: эту цену показывает ярлык.
		if (skip && l.y + px * 0.7 > skip.y && l.y - px * 0.7 < skip.y + skip.h) continue;
		const text = formatNumber(l.value, decimals, s.lang);
		const tw = ctx.measureText(text).width;
		ctx.fillText(text, x, l.y);
		x0 = Math.min(x0, x);
		x1 = Math.max(x1, x + tw);
		y0 = Math.min(y0, l.y - px * 0.7);
		y1 = Math.max(y1, l.y + px * 0.7);
	}
	return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** Зазор между ярлыком цены и столбцом шкалы и поле от шкалы до правого края кадра — в пикселях кегля шкалы (14 → 8 и 24). */
export const SCALE_GAP = 8 / 14;
export const SCALE_MARGIN = 24 / 14;

/**
 * Ширина столбца шкалы от точки ярлыка до правого края кадра, px: сам ярлык (если есть), зазор, самая широкая
 * подпись и поле. Так камера «держит в кадре» (world.camera.keepInFrame: `priceScale`) ярлык со шкалой целиком,
 * а живая свеча стоит ближе к правому краю. Без шкалы цен — только ярлык и поле.
 */
export function scaleColumnWidth(ctx: LayerContext2D, s: ChartStyle, grid: readonly number[], decimals: number, tagWidth: number, u: number): number {
	const px = s.scaleSize * u;
	if (!s.showPriceScale) return tagWidth + SCALE_MARGIN * px;
	ctx.font = font(s.scaleFont, px, '500');
	let widest = 0;
	for (const value of grid) widest = Math.max(widest, ctx.measureText(formatNumber(value, decimals, s.lang)).width);
	return tagWidth + SCALE_GAP * px + widest + SCALE_MARGIN * px;
}

/** «m:ss» до закрытия свечи. */
export function countdownText(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const ss = String(s % 60).padStart(2, '0');
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function roundRect(ctx: LayerContext2D, x: number, y: number, w: number, h: number, r: number): void {
	const rr = Math.max(0, Math.min(r, w / 2, h / 2));
	ctx.beginPath();
	ctx.moveTo(x + rr, y);
	ctx.lineTo(x + w - rr, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
	ctx.lineTo(x + w, y + h - rr);
	ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
	ctx.lineTo(x + rr, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
	ctx.lineTo(x, y + rr);
	ctx.quadraticCurveTo(x, y, x + rr, y);
	ctx.closePath();
}

/** Размер ярлыка цены, px кадра: цена крупно, под ней — отсчёт до закрытия свечи (если есть). Рисует ярлык `drawPriceTag`. */
export function priceTagSize(ctx: LayerContext2D, s: ChartStyle, price: number, decimals: number, remain: string | null, u: number): { w: number; h: number } {
	const px = s.scaleSize * u * (22 / 14);
	const small = px * 0.6;
	const padX = px * (13 / 22);
	const padY = px * (7 / 22);
	ctx.font = font(s.scaleFont, px, '700');
	const tw = ctx.measureText(formatNumber(price, decimals, s.lang)).width;
	let sw = 0;
	if (remain) {
		ctx.font = font(s.scaleFont, small, '500');
		sw = ctx.measureText(remain).width;
	}
	return { w: Math.max(tw, sw) + padX * 2, h: padY * 2 + px * 1.05 + (remain ? small * 1.2 + u : 0) };
}

/**
 * Ярлык цены у живой свечи (как `.tag` образца): цена крупно, под ней — отсчёт до закрытия свечи,
 * плашка цветом свечи со свечением. Слева по точке, по середине высоты. Возвращает рамку.
 */
export function drawPriceTag(
	ctx: LayerContext2D,
	s: ChartStyle,
	at: { x: number; y: number },
	price: number,
	decimals: number,
	color: string,
	remain: string | null,
	u: number,
): Rect | null {
	if (!s.showLastPrice || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return null;
	const size = priceTagSize(ctx, s, price, decimals, remain, u);
	const px = s.scaleSize * u * (22 / 14);
	const small = px * 0.6;
	const padX = px * (13 / 22);
	const padY = px * (7 / 22);
	const text = formatNumber(price, decimals, s.lang);
	const w = size.w;
	const hh = size.h;
	const x = at.x;
	const y = at.y - hh / 2;
	ctx.save();
	ctx.shadowColor = rgba(color, 0.5);
	ctx.shadowBlur = px * 1.4;
	ctx.fillStyle = color;
	roundRect(ctx, x, y, w, hh, px * (8 / 22));
	ctx.fill();
	ctx.restore();
	ctx.fillStyle = s.lastPriceTextColor;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.font = font(s.scaleFont, px, '700');
	ctx.fillText(text, x + padX, y + padY + px * 0.55);
	if (remain) {
		ctx.globalAlpha = 0.75;
		ctx.font = font(s.scaleFont, small, '500');
		ctx.fillText(remain, x + padX, y + padY + px * 1.05 + u + small * 0.6);
		ctx.globalAlpha = 1;
	}
	return { x, y, w, h: hh };
}

/** Сообщение вместо 3D («3D недоступен…», «загрузка 3D…»): по центру кадра. */
export function drawCenterMessage(ctx: LayerContext2D, s: ChartStyle, text: string, w: number, h: number): void {
	const size = Math.max(h * 0.03, 12);
	ctx.font = `${Math.round(size)}px "${s.scaleFont}", sans-serif`;
	ctx.fillStyle = s.scaleColor;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, w / 2, h / 2, w * 0.9);
}
