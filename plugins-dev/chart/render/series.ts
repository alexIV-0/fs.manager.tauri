// Ряды: свечи, бары OHLC, линия, область; объёмы под графиком.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import type { Layout } from './layout';

/** Цвет с прозрачностью для градиента области; цвет, который не разобрать, — null. */
export function withAlpha(color: string, alpha: number): string | null {
	const a = Math.max(0, Math.min(1, alpha));
	const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color);
	if (hex) {
		let h = hex[1];
		if (h.length <= 4) h = [...h].map((ch) => ch + ch).join('');
		const r = parseInt(h.slice(0, 2), 16);
		const g = parseInt(h.slice(2, 4), 16);
		const b = parseInt(h.slice(4, 6), 16);
		const base = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
		return `rgba(${r}, ${g}, ${b}, ${Math.round(base * a * 1000) / 1000})`;
	}
	const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(color);
	if (rgb) {
		const base = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
		return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${Math.round(base * a * 1000) / 1000})`;
	}
	return null;
}

const isUp = (c: Candle) => c.c >= c.o;

function drawCandles(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	const body = Math.max(L.u, L.slotW * s.candleWidth);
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

function drawBars(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	const half = Math.max(L.u, (L.slotW * s.candleWidth) / 2);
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
		const top = withAlpha(s.lineColor, s.areaOpacity);
		const fade = withAlpha(s.lineColor, 0);
		if (top && fade) {
			const g = ctx.createLinearGradient(0, L.price.y, 0, bottom);
			g.addColorStop(0, top);
			g.addColorStop(1, fade);
			ctx.fillStyle = g;
			ctx.fill();
		} else {
			ctx.globalAlpha = s.areaOpacity;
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

export function drawSeries(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	if (!visible.length) return;
	ctx.save();
	ctx.beginPath();
	ctx.rect(L.price.x, L.price.y, L.price.w, L.price.h);
	ctx.clip();
	if (s.kind === 'candles') drawCandles(ctx, s, L, visible);
	else if (s.kind === 'ohlc') drawBars(ctx, s, L, visible);
	else drawLine(ctx, s, L, visible, s.kind === 'area');
	ctx.restore();
}

export function drawVolume(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	const pane = L.volume;
	if (!pane || !visible.length) return;
	const w = Math.max(L.u, L.slotW * Math.min(0.9, Math.max(0.3, s.candleWidth)));
	const bottom = pane.y + pane.h;
	ctx.globalAlpha = s.volumeOpacity;
	for (const up of [true, false]) {
		ctx.fillStyle = up ? s.upColor : s.downColor;
		visible.forEach((c, i) => {
			if (isUp(c) !== up || !(c.v > 0)) return;
			const h = Math.min(pane.h, (c.v / L.volMax) * pane.h);
			ctx.fillRect(L.x(i) - w / 2, bottom - h, w, h);
		});
	}
	ctx.globalAlpha = 1;
}
