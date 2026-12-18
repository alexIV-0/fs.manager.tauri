// Объём под графиком (задача 9.11): способ показа — поле стиля `volumeKind`. Все способы рисуют в
// полосе объёма (`Layout.volume`, она же элемент `volume`), цветами роста и падения свечей, с
// насыщенностью `volumeIntensity`; высота полосы — `volumeHeight`. Рисунок — функция от свечей и
// стиля: без случайных чисел, градиенты — раз на кадр.
//
//   auto     — по виду графика: восковые свечи — лужицы, линия и область — волна, остальное — столбики;
//   bars     — столбики шириной свечи (как раньше);
//   area     — волна: гладкая монотонная кривая через вершины объёмов (без перелётов выше и ниже точек),
//              заливка — горизонтальный градиент цветов свечей (каждая свеча — точка цвета своего
//              направления, между ними — плавный переход), полупрозрачная, сверху — линия ярче;
//   bubbles  — полупрозрачный круг под свечой посреди полосы, площадь ∝ объёму (радиус ∝ √), самый
//              большой — в полвысоты полосы или две свечи; лишнее обрезает полоса;
//   heat     — тонкая полоса внизу: клетка на свечу, яркость ∝ объёму;
//   puddles  — лужица воска на дне полосы под свечой: сплющенный эллипс с неровным краем (выступы —
//              от времени свечи), мягкий блик; ширина ∝ объёму (самая большая — 1,6 места свечи), цвет —
//              цвет тела восковой свечи (`waxTone`).

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import type { Layout } from './layout';
import { hash, seedOf } from './noise';
import { bodyWidth } from './series';
import { type WaxColors, fillWax, waxColors } from './wax';

export type VolumeKind = Exclude<ChartStyle['volumeKind'], 'auto'>;

const TAU = Math.PI * 2;
const isUp = (c: Candle) => c.c >= c.o;

/** Способ показа с учётом `auto`. */
export function volumeKindOf(s: ChartStyle): VolumeKind {
	if (s.volumeKind !== 'auto') return s.volumeKind;
	if (s.kind === 'wax') return 'puddles';
	if (s.kind === 'line' || s.kind === 'area') return 'area';
	return 'bars';
}

export function drawVolume(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	const pane = L.volume;
	if (!pane || !visible.length || !(s.volumeIntensity > 0)) return;
	const alpha = Math.min(1, s.volumeIntensity / 100);
	ctx.save();
	ctx.beginPath();
	ctx.rect(pane.x, pane.y, pane.w, pane.h);
	ctx.clip();
	const kind = volumeKindOf(s);
	if (kind === 'area') drawArea(ctx, s, L, visible, alpha);
	else if (kind === 'bubbles') drawBubbles(ctx, s, L, visible, alpha);
	else if (kind === 'heat') drawHeat(ctx, s, L, visible, alpha);
	else if (kind === 'puddles') drawPuddles(ctx, s, L, visible, alpha);
	else drawBars(ctx, s, L, visible, alpha);
	ctx.restore();
}

/** Доля объёма от наибольшего в окне, 0…1. */
const share = (L: Layout, v: number) => (v > 0 ? Math.min(1, v / L.volMax) : 0);

function drawBars(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], alpha: number): void {
	const pane = L.volume!;
	const w = bodyWidth(s, L);
	const bottom = pane.y + pane.h;
	ctx.globalAlpha = alpha;
	for (const up of [true, false]) {
		ctx.fillStyle = up ? s.upColor : s.downColor;
		visible.forEach((c, i) => {
			if (isUp(c) !== up || !(c.v > 0)) return;
			const h = share(L, c.v) * pane.h;
			ctx.fillRect(L.x(i) - w / 2, bottom - h, w, h);
		});
	}
	ctx.globalAlpha = 1;
}

/**
 * Касательные монотонной кривой (Steffen): кривая проходит через точки и не выходит за соседние
 * значения — волна не уходит ниже дна и выше вершин.
 */
function tangents(ys: readonly number[], h: number): number[] {
	const n = ys.length;
	const m = new Array<number>(n).fill(0);
	if (n < 2 || !(h > 0)) return m;
	const sl = (i: number) => (ys[i + 1] - ys[i]) / h;
	m[0] = sl(0);
	m[n - 1] = sl(n - 2);
	for (let i = 1; i < n - 1; i++) {
		const a = sl(i - 1);
		const b = sl(i);
		if (a * b <= 0) continue;
		m[i] = (Math.sign(a) + Math.sign(b)) * Math.min(Math.abs(a), Math.abs(b), 0.5 * Math.abs((a + b) / 2));
	}
	return m;
}

function curve(ctx: LayerContext2D, L: Layout, ys: readonly number[], m: readonly number[]): void {
	const h = L.slotW;
	for (let i = 0; i < ys.length - 1; i++) {
		const x0 = L.x(i);
		const x1 = L.x(i + 1);
		ctx.bezierCurveTo(x0 + h / 3, ys[i] + (m[i] * h) / 3, x1 - h / 3, ys[i + 1] - (m[i + 1] * h) / 3, x1, ys[i + 1]);
	}
}

function drawArea(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], alpha: number): void {
	const pane = L.volume!;
	const bottom = pane.y + pane.h;
	const n = visible.length;
	const ys = visible.map((c) => bottom - share(L, c.v) * pane.h);
	// Градиент цветов свечей по горизонтали — один на кадр.
	const g = ctx.createLinearGradient(pane.x, 0, pane.x + Math.max(1, pane.w), 0);
	for (let i = 0; i < n; i++) g.addColorStop(Math.min(1, Math.max(0, (L.x(i) - pane.x) / Math.max(1, pane.w))), isUp(visible[i]) ? s.upColor : s.downColor);
	if (n === 1) {
		ctx.globalAlpha = alpha * 0.55;
		ctx.fillStyle = g;
		ctx.fillRect(L.x(0) - L.slotW / 2, ys[0], L.slotW, bottom - ys[0]);
		ctx.globalAlpha = 1;
		return;
	}
	const m = tangents(ys, L.slotW);
	ctx.beginPath();
	ctx.moveTo(L.x(0), bottom);
	ctx.lineTo(L.x(0), ys[0]);
	curve(ctx, L, ys, m);
	ctx.lineTo(L.x(n - 1), bottom);
	ctx.closePath();
	ctx.globalAlpha = alpha * 0.55;
	ctx.fillStyle = g;
	ctx.fill();
	ctx.beginPath();
	ctx.moveTo(L.x(0), ys[0]);
	curve(ctx, L, ys, m);
	ctx.globalAlpha = alpha;
	ctx.strokeStyle = g;
	ctx.lineWidth = Math.max(1, 1.5 * L.u);
	ctx.lineJoin = 'round';
	ctx.stroke();
	ctx.globalAlpha = 1;
}

function drawBubbles(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], alpha: number): void {
	const pane = L.volume!;
	const rMax = Math.max(L.u, Math.min(pane.h / 2, L.slotW * 2));
	const cy = pane.y + pane.h / 2;
	ctx.lineWidth = Math.max(1, L.u);
	for (const up of [true, false]) {
		ctx.beginPath();
		let any = false;
		visible.forEach((c, i) => {
			if (isUp(c) !== up || !(c.v > 0)) return;
			const r = Math.max(0.5 * L.u, rMax * Math.sqrt(share(L, c.v)));
			const x = L.x(i);
			ctx.moveTo(x + r, cy);
			ctx.arc(x, cy, r, 0, TAU);
			any = true;
		});
		if (!any) continue;
		const color = up ? s.upColor : s.downColor;
		ctx.globalAlpha = alpha * 0.45;
		ctx.fillStyle = color;
		ctx.fill();
		ctx.globalAlpha = alpha;
		ctx.strokeStyle = color;
		ctx.stroke();
	}
	ctx.globalAlpha = 1;
}

function drawHeat(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], alpha: number): void {
	const pane = L.volume!;
	const h = Math.min(pane.h, Math.max(6 * L.u, pane.h * 0.22));
	const y = pane.y + pane.h - h;
	visible.forEach((c, i) => {
		// Пустая клетка — едва видна: полоса читается целиком.
		ctx.globalAlpha = alpha * (0.06 + 0.94 * share(L, c.v));
		ctx.fillStyle = isUp(c) ? s.upColor : s.downColor;
		ctx.fillRect(L.x(i) - L.slotW / 2, y, L.slotW, h);
	});
	ctx.globalAlpha = 1;
}

/** Точек на краю лужицы и выступов на ней. */
const PUDDLE_POINTS = 20;
const PUDDLE_BUMPS = 3;

/** Край лужицы: эллипс, на нём несколько выступов (их место и размер — от зерна свечи). */
function puddlePath(ctx: LayerContext2D, cx: number, cy: number, rx: number, ry: number, seed: number): void {
	const at = (j: number): [number, number] => {
		const a = (j / PUDDLE_POINTS) * TAU;
		let r = 1;
		for (let k = 0; k < PUDDLE_BUMPS; k++) {
			const phi = hash(seed, 50 + k) * TAU;
			const amp = 0.06 + 0.16 * hash(seed, 60 + k);
			r += amp * Math.max(0, Math.cos(a - phi)) ** 6;
		}
		return [cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r];
	};
	// Гладкий замкнутый контур: кривые через середины соседних точек.
	const [x0, y0] = at(0);
	const [x1, y1] = at(1);
	ctx.beginPath();
	ctx.moveTo((x0 + x1) / 2, (y0 + y1) / 2);
	for (let j = 1; j <= PUDDLE_POINTS; j++) {
		const [px, py] = at(j);
		const [nx, ny] = at(j + 1);
		ctx.quadraticCurveTo(px, py, (px + nx) / 2, (py + ny) / 2);
	}
	ctx.closePath();
}

function drawPuddles(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], alpha: number): void {
	const pane = L.volume!;
	const u = L.u;
	const bottom = pane.y + pane.h;
	const maxW = L.slotW * 1.6;
	const tone = (s.waxTone / 100) * 0.85;
	const up = waxColors(s.upColor, tone);
	const down = waxColors(s.downColor, tone);
	// Мягкий блик — один радиальный градиент на кадр (размер — `scale`).
	const shine = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
	shine.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
	shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
	ctx.lineWidth = Math.max(1, 0.8 * u);
	visible.forEach((c, i) => {
		if (!(c.v > 0)) return;
		// Каждый раз: заливка именованного цвета (`fillWax`) возвращает прозрачность к 1.
		ctx.globalAlpha = alpha;
		const w: WaxColors = isUp(c) ? up : down;
		const rx = Math.max(u, (maxW * share(L, c.v)) / 2);
		const ry = Math.max(0.8 * u, Math.min(pane.h * 0.4, rx * 0.28));
		const cx = L.x(i);
		const cy = bottom - ry * 1.25 - u;
		puddlePath(ctx, cx, cy, rx, ry, seedOf(c.t));
		fillWax(ctx, w, 'body', tone);
		ctx.globalAlpha = alpha;
		ctx.strokeStyle = w.drip;
		ctx.stroke();
		ctx.save();
		ctx.translate(cx - rx * 0.28, cy - ry * 0.3);
		ctx.scale(rx * 0.5, ry * 0.45);
		ctx.fillStyle = shine;
		ctx.beginPath();
		ctx.arc(0, 0, 1, 0, TAU);
		ctx.fill();
		ctx.restore();
	});
	ctx.globalAlpha = 1;
}
