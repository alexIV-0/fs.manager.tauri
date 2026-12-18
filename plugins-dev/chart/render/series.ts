// Ряды: свечи, полые свечи, восковые свечи (`wax.ts`), бары OHLC, линия, область, горы
// (`mountains.ts`), комета (`glow.ts`). Объём — `volume.ts`. Проценты стиля (ширина свечи, заливка, насыщенность объёма) — 0…100.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { withAlpha } from './color';
import type { Layout } from './layout';
import { drawComet } from './glow';
import { drawMountainClimber, drawMountains } from './mountains';
import { type FlickerClock, drawWax } from './wax';

const isUp = (c: Candle) => c.c >= c.o;

/** Ширина тела свечи (и столбика объёма), пиксели холста. */
export const bodyWidth = (s: ChartStyle, L: Layout) => Math.max(L.u, (L.slotW * s.candleWidth) / 100);

function drawCandles(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	const body = bodyWidth(s, L);
	const wick = Math.max(1, Math.round(L.u));
	// По цвету — одним проходом, чтобы не менять заливку на каждой свече.
	for (const up of [true, false]) {
		ctx.fillStyle = up ? s.upColor : s.downColor;
		visible.forEach((c, i) => {
			if (isUp(c) !== up) return;
			const x = L.x(i);
			const yh = L.y(c.h);
			const yl = L.y(c.l);
			ctx.fillRect(x - wick / 2, yh, wick, Math.max(L.u, yl - yh));
			const top = L.y(Math.max(c.o, c.c));
			const bottom = L.y(Math.min(c.o, c.c));
			ctx.fillRect(x - body / 2, top, body, Math.max(L.u, bottom - top));
		});
	}
}

/**
 * Полые свечи: растущая — контур тела цветом роста, тень сверху и снизу тела; падающая — залитая,
 * как обычная свеча.
 */
function drawHollow(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	const body = bodyWidth(s, L);
	const wick = Math.max(1, Math.round(L.u));
	const line = Math.max(1, Math.min(s.lineWidth * L.u, body / 3));
	ctx.fillStyle = s.downColor;
	visible.forEach((c, i) => {
		if (isUp(c)) return;
		const x = L.x(i);
		const yh = L.y(c.h);
		ctx.fillRect(x - wick / 2, yh, wick, Math.max(L.u, L.y(c.l) - yh));
		const top = L.y(c.o);
		ctx.fillRect(x - body / 2, top, body, Math.max(L.u, L.y(c.c) - top));
	});
	ctx.fillStyle = s.upColor;
	ctx.strokeStyle = s.upColor;
	ctx.lineWidth = line;
	visible.forEach((c, i) => {
		if (!isUp(c)) return;
		const x = L.x(i);
		const top = L.y(c.c);
		const bottom = Math.max(top + L.u, L.y(c.o));
		const yh = L.y(c.h);
		const yl = L.y(c.l);
		if (top - yh > 0) ctx.fillRect(x - wick / 2, yh, wick, top - yh);
		if (yl - bottom > 0) ctx.fillRect(x - wick / 2, bottom, wick, yl - bottom);
		ctx.strokeRect(x - body / 2 + line / 2, top + line / 2, Math.max(0, body - line), Math.max(0, bottom - top - line));
	});
}

function drawBars(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	const half = Math.max(L.u, bodyWidth(s, L) / 2);
	ctx.lineWidth = s.lineWidth * L.u;
	ctx.lineCap = 'butt';
	for (const up of [true, false]) {
		ctx.strokeStyle = up ? s.upColor : s.downColor;
		ctx.beginPath();
		visible.forEach((c, i) => {
			if (isUp(c) !== up) return;
			const x = L.x(i);
			ctx.moveTo(x, L.y(c.h));
			ctx.lineTo(x, L.y(c.l));
			ctx.moveTo(x - half, L.y(c.o));
			ctx.lineTo(x, L.y(c.o));
			ctx.moveTo(x, L.y(c.c));
			ctx.lineTo(x + half, L.y(c.c));
		});
		ctx.stroke();
	}
}

function linePath(ctx: LayerContext2D, L: Layout, visible: readonly Candle[]): void {
	visible.forEach((c, i) => {
		if (i === 0) ctx.moveTo(L.x(i), L.y(c.c));
		else ctx.lineTo(L.x(i), L.y(c.c));
	});
}

function drawLine(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], area: boolean): void {
	if (area && visible.length > 1) {
		const bottom = L.price.y + L.price.h;
		ctx.beginPath();
		linePath(ctx, L, visible);
		ctx.lineTo(L.x(visible.length - 1), bottom);
		ctx.lineTo(L.x(0), bottom);
		ctx.closePath();
		const opacity = s.areaOpacity / 100;
		const top = withAlpha(s.lineColor, opacity);
		const fade = withAlpha(s.lineColor, 0);
		if (top && fade) {
			const g = ctx.createLinearGradient(0, L.price.y, 0, bottom);
			g.addColorStop(0, top);
			g.addColorStop(1, fade);
			ctx.fillStyle = g;
			ctx.fill();
		} else {
			ctx.globalAlpha = Math.min(1, opacity);
			ctx.fillStyle = s.lineColor;
			ctx.fill();
			ctx.globalAlpha = 1;
		}
	}
	ctx.beginPath();
	linePath(ctx, L, visible);
	if (visible.length === 1) ctx.lineTo(L.x(0) + L.u, L.y(visible[0].c));
	ctx.strokeStyle = s.lineColor;
	ctx.lineWidth = s.lineWidth * L.u;
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	ctx.stroke();
}

/** `clock` — часы анимаций (пламя восковых свечей, альпинист, искры кометы; нет — без движения). */
export function drawSeries(
	ctx: LayerContext2D,
	s: ChartStyle,
	L: Layout,
	visible: readonly Candle[],
	clock: FlickerClock = { time: 0, formingLast: false },
): void {
	if (!visible.length) return;
	ctx.save();
	ctx.beginPath();
	ctx.rect(L.price.x, L.price.y, L.price.w, L.price.h);
	ctx.clip();
	if (s.kind === 'candles') drawCandles(ctx, s, L, visible);
	else if (s.kind === 'hollow') drawHollow(ctx, s, L, visible);
	else if (s.kind === 'wax') drawWax(ctx, s, L, visible, clock);
	else if (s.kind === 'ohlc') drawBars(ctx, s, L, visible);
	else if (s.kind === 'mountains') drawMountains(ctx, s, L, visible);
	else if (s.kind === 'comet') drawComet(ctx, s, L, visible, clock);
	else drawLine(ctx, s, L, visible, s.kind === 'area');
	ctx.restore();
	// Альпинист — вне обрезки области цены: крупный не срезается сверху.
	if (s.kind === 'mountains') drawMountainClimber(ctx, s, L, visible, clock);
}
