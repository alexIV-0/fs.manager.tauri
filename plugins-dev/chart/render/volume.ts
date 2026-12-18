// Объём под графиком (задача 9.11): способ показа — поле стиля `volumeKind`. Все способы рисуют в
// полосе объёма (`Layout.volume`, она же элемент `volume`), цветами роста и падения свечей, с
// насыщенностью `volumeIntensity`; высота полосы — `volumeHeight`. Рисунок — функция от свечей и
// стиля: без случайных чисел, градиенты — раз на кадр.
//
//   auto     — по виду графика: восковые свечи — сталагмиты; линия, область, горы и комета — волна;
//              остальное — столбики;
//   bars     — столбики шириной свечи (как раньше);
//   area     — волна: гладкая монотонная кривая через вершины объёмов (без перелётов выше и ниже точек),
//              заливка — горизонтальный градиент цветов свечей (каждая свеча — точка цвета своего
//              направления, между ними — плавный переход), полупрозрачная, сверху — линия ярче;
//   bubbles  — полупрозрачный круг под свечой посреди полосы, площадь ∝ объёму (радиус ∝ √), самый
//              большой — в полвысоты полосы или две свечи; лишнее обрезает полоса;
//   heat     — полоса клеток на всю высоту полосы объёма (её высота — своё поле `heatHeight`, 9.15):
//              клетка на свечу, яркость ∝ объёму;
//   stalagmites — восковые сталагмиты (9.12, вместо лужиц 9.11): «те же столбики, только
//              стилизованные» — от дна полосы растёт сужающаяся колонна воска (основание — 0,9 ширины
//              свечи, верх — скруглённая вершина с бусиной), высота ∝ объёму; край чуть неровный, на
//              нём кольца наплывов (от времени свечи); цвет — как у тела восковой свечи (`waxTone`),
//              светотень поперёк — общий градиент кадра.
// У кометы волна — цвета кометы и светится (наложение `lighter`).
// Сохранённое значение `puddles` normalizeStyle переводит в `stalagmites`.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import type { Layout } from './layout';
import { glowColorOf } from './glow';
import { hash, seedOf } from './noise';
import { bodyWidth } from './series';
import { type WaxColors, fillWax, waxColors } from './wax';

export type VolumeKind = Exclude<ChartStyle['volumeKind'], 'auto'>;

const TAU = Math.PI * 2;
const isUp = (c: Candle) => c.c >= c.o;

/** Способ показа с учётом `auto`. */
export function volumeKindOf(s: ChartStyle): VolumeKind {
	if (s.volumeKind !== 'auto') return s.volumeKind;
	if (s.kind === 'wax') return 'stalagmites';
	if (s.kind === 'line' || s.kind === 'area' || s.kind === 'mountains' || s.kind === 'comet') return 'area';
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
	else if (kind === 'stalagmites') drawStalagmites(ctx, s, L, visible, alpha);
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
	// Комета — цвет кометы со свечением; остальные — градиент цветов свечей по горизонтали (один на кадр).
	const tint = glowColorOf(s, visible);
	let g: CanvasGradient | string;
	if (tint) {
		g = tint;
		ctx.globalCompositeOperation = 'lighter';
	} else {
		const grad = ctx.createLinearGradient(pane.x, 0, pane.x + Math.max(1, pane.w), 0);
		for (let i = 0; i < n; i++) grad.addColorStop(Math.min(1, Math.max(0, (L.x(i) - pane.x) / Math.max(1, pane.w))), isUp(visible[i]) ? s.upColor : s.downColor);
		g = grad;
	}
	if (n === 1) {
		ctx.globalAlpha = alpha * 0.55;
		ctx.fillStyle = g;
		ctx.fillRect(L.x(0) - L.slotW / 2, ys[0], L.slotW, bottom - ys[0]);
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = 'source-over';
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
	ctx.globalCompositeOperation = 'source-over';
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
	const h = pane.h;
	const y = pane.y;
	visible.forEach((c, i) => {
		// Пустая клетка — едва видна: полоса читается целиком.
		ctx.globalAlpha = alpha * (0.06 + 0.94 * share(L, c.v));
		ctx.fillStyle = isUp(c) ? s.upColor : s.downColor;
		ctx.fillRect(L.x(i) - L.slotW / 2, y, L.slotW, h);
	});
	ctx.globalAlpha = 1;
}

/** Точек на боку сталагмита (снизу вверх). */
const STALAGMITE_STEPS = 6;

/**
 * Восковой сталагмит: сужающаяся колонна от дна полосы, край чуть неровный, вершина скруглена, на
 * ней бусина; на боку — кольца наплывов. Координата x — в долях основания (`scale`), чтобы светотень
 * (градиент в единицах −0,5…0,5) была общей на кадр.
 */
function drawStalagmites(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], alpha: number): void {
	const pane = L.volume!;
	const u = L.u;
	const bottom = pane.y + pane.h;
	const base = Math.max(u, bodyWidth(s, L) * 0.9);
	const tone = (s.waxTone / 100) * 0.85;
	const up = waxColors(s.upColor, tone);
	const down = waxColors(s.downColor, tone);
	const shade = ctx.createLinearGradient(-0.5, 0, 0.5, 0);
	shade.addColorStop(0, 'rgba(0, 0, 0, 0.32)');
	shade.addColorStop(0.3, 'rgba(255, 255, 255, 0.3)');
	shade.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
	shade.addColorStop(1, 'rgba(0, 0, 0, 0.42)');
	const side = new Array<number>(STALAGMITE_STEPS + 1);
	visible.forEach((c, i) => {
		if (!(c.v > 0)) return;
		const h = Math.max(u, (c.v / L.volMax) * pane.h);
		const w: WaxColors = isUp(c) ? up : down;
		const seed = seedOf(c.t);
		const tip = 0.42;
		const capR = (tip * base) / 2;
		const body = Math.max(0, h - capR);
		// Ширина по высоте: от основания к вершине, с неровностью ±7 %.
		for (let k = 0; k <= STALAGMITE_STEPS; k++) {
			const f = k / STALAGMITE_STEPS;
			const width = 1 - (1 - tip) * f ** 0.8;
			side[k] = (width / 2) * (k === 0 || k === STALAGMITE_STEPS ? 1 : 1 + 0.14 * (hash(seed, k) - 0.5));
		}
		ctx.save();
		ctx.translate(L.x(i), bottom);
		ctx.scale(base, 1);
		ctx.beginPath();
		ctx.moveTo(-side[0], 0);
		for (let k = 1; k <= STALAGMITE_STEPS; k++) ctx.lineTo(-side[k], -(body * k) / STALAGMITE_STEPS);
		// Скруглённая вершина — эллипс в долях основания.
		ctx.ellipse(0, -body, tip / 2, capR, 0, Math.PI, 0);
		for (let k = STALAGMITE_STEPS - 1; k >= 0; k--) ctx.lineTo(side[k], -(body * k) / STALAGMITE_STEPS);
		ctx.closePath();
		ctx.globalAlpha = alpha;
		fillWax(ctx, w, 'body', tone);
		ctx.globalAlpha = alpha;
		ctx.fillStyle = shade;
		ctx.fill();
		// Кольца наплывов: 1–2 тёмные полоски поперёк.
		const rings = 1 + Math.floor(hash(seed, 21) * 2);
		ctx.fillStyle = w.drip;
		ctx.globalAlpha = alpha * 0.55;
		for (let r = 0; r < rings; r++) {
			const f = 0.2 + 0.55 * hash(seed, 30 + r);
			const k = Math.min(STALAGMITE_STEPS, Math.round(f * STALAGMITE_STEPS));
			const y = -body * f;
			const half = side[k] * 1.04;
			ctx.fillRect(-half, y - Math.max(0.6 * u, h * 0.02), half * 2, Math.max(0.8 * u, h * 0.025));
		}
		ctx.restore();
		// Бусина на вершине — круг в настоящих пикселях (вне `scale`).
		ctx.globalAlpha = alpha;
		ctx.fillStyle = w.rim;
		ctx.beginPath();
		ctx.arc(L.x(i), bottom - h + capR * 0.35, Math.max(0.6 * u, capR * 0.55), 0, Math.PI * 2);
		ctx.fill();
	});
	ctx.globalAlpha = 1;
}
