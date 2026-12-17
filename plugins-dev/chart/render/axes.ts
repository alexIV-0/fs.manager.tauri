// Сетка, оси и их подписи. Подписи времени ставятся на свечи, где начинается новый круглый
// отрезок времени (час, сутки, месяц…): при сдвиге окна они едут вместе со свечами, а не прыгают.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { dateText, monthText, partsOf, timeText, yearText } from './format';
import type { Layout } from './layout';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const MONTH = 30 * DAY;
/** Круглые шаги подписей времени. От месяца — календарные месяцы. */
const STEPS = [1_000, 5_000, 10_000, 15_000, 30_000, MIN, 2 * MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, MONTH, 3 * MONTH, 6 * MONTH, 12 * MONTH, 24 * MONTH, 60 * MONTH, 120 * MONTH];

export type TimeLabel = { x: number; text: string };

/** Подписи шкалы времени для видимого окна; `prevT` — время свечи перед окном (нет — null). */
export function timeLabels(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], prevT: number | null, intervalMs: number): TimeLabel[] {
	if (!visible.length || !(intervalMs > 0) || !(L.slotW > 0)) return [];
	ctx.font = L.font(L.fontPx);
	const sample = intervalMs < MIN ? '00:00:00' : intervalMs < DAY ? '00:00' : '00 ммм';
	const need = Math.ceil((ctx.measureText(sample).width * 1.6) / L.slotW) * intervalMs;
	const step = STEPS.find((d) => d >= need && d >= intervalMs) ?? STEPS[STEPS.length - 1];
	const off = s.utcOffset;
	const bucket = (t: number) => {
		if (step < MONTH) return Math.floor((t + off * HOUR) / step);
		const p = partsOf(t, off);
		return Math.floor((p.y * 12 + p.mo) / Math.round(step / MONTH));
	};
	const text = (t: number, pt: number | null) => {
		const p = partsOf(t, off);
		const q = pt === null ? null : partsOf(pt, off);
		const newYear = !!q && q.y !== p.y;
		if (intervalMs < DAY) return step >= DAY || !q || q.day !== p.day ? dateText(t, off, s.lang) : timeText(t, off, intervalMs < MIN);
		if (step < MONTH) return newYear ? yearText(t, off) : dateText(t, off, s.lang);
		return newYear ? yearText(t, off) : monthText(t, off, s.lang);
	};
	const out: TimeLabel[] = [];
	const gap = L.fontPx;
	let lastRight = -Infinity;
	for (let i = 0; i < visible.length; i++) {
		const t = visible[i].t;
		const pt = i > 0 ? visible[i - 1].t : prevT;
		if (pt !== null && bucket(t) === bucket(pt)) continue;
		const label = text(t, pt);
		const x = L.x(i);
		const half = ctx.measureText(label).width / 2;
		if (x - half < lastRight + gap || x - half < 0 || x + half > L.width) continue;
		out.push({ x, text: label });
		lastRight = x + half;
	}
	return out;
}

/** Чёткая линия в 1 пиксель — на середине пикселя. */
const crisp = (v: number, w: number) => (Math.round(w) % 2 ? Math.round(v - 0.5) + 0.5 : Math.round(v));

export function drawGrid(ctx: LayerContext2D, s: ChartStyle, L: Layout, labels: readonly TimeLabel[]): void {
	if (!s.showGrid || s.gridOpacity <= 0) return;
	const w = Math.max(1, Math.round(L.u));
	ctx.globalAlpha = s.gridOpacity;
	ctx.strokeStyle = s.gridColor;
	ctx.lineWidth = w;
	ctx.beginPath();
	for (const tick of L.ticks) {
		const y = crisp(L.y(tick.value), w);
		if (y < L.price.y || y > L.price.y + L.price.h) continue;
		ctx.moveTo(L.plot.x, y);
		ctx.lineTo(L.plot.x + L.plot.w, y);
	}
	for (const label of labels) {
		const x = crisp(label.x, w);
		ctx.moveTo(x, L.plot.y);
		ctx.lineTo(x, L.plot.y + L.plot.h);
	}
	ctx.stroke();
	ctx.globalAlpha = 1;
}

export function drawAxes(ctx: LayerContext2D, s: ChartStyle, L: Layout, labels: readonly TimeLabel[], skipNear: { y: number; h: number } | null): void {
	const w = Math.max(1, Math.round(L.u));
	ctx.strokeStyle = s.axisColor;
	ctx.lineWidth = w;
	ctx.beginPath();
	if (L.priceAxis) {
		const x = crisp(s.priceAxisSide === 'left' ? L.plot.x : L.plot.x + L.plot.w, w);
		ctx.moveTo(x, L.plot.y);
		ctx.lineTo(x, L.plot.y + L.plot.h);
	}
	if (L.timeAxis) {
		const y = crisp(L.plot.y + L.plot.h, w);
		ctx.moveTo(L.plot.x, y);
		ctx.lineTo(L.plot.x + L.plot.w, y);
	}
	ctx.stroke();

	ctx.font = L.font(L.fontPx);
	ctx.fillStyle = s.labelColor;
	if (L.priceAxis) {
		const left = s.priceAxisSide === 'left';
		ctx.textAlign = left ? 'right' : 'left';
		ctx.textBaseline = 'middle';
		const x = left ? L.plot.x - L.fontPx * 0.7 : L.plot.x + L.plot.w + L.fontPx * 0.7;
		for (const tick of L.ticks) {
			const y = L.y(tick.value);
			if (y < L.price.y + L.fontPx * 0.5 || y > L.price.y + L.price.h - L.fontPx * 0.5) continue;
			// Подпись под плашкой последней цены не видна — не рисуем.
			if (skipNear && Math.abs(y - skipNear.y) < skipNear.h * 0.9) continue;
			ctx.fillText(tick.text, x, y);
		}
	}
	if (L.timeAxis) {
		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		const y = L.timeAxis.y + L.fontPx * 0.5;
		for (const label of labels) ctx.fillText(label.text, label.x, y);
	}
}
