// Восковые свечи (вид `wax`, задача 9.9): тело — восковой цилиндр, пламя — верхняя тень, потёки
// воска — нижняя тень. Всё рисуется кодом на Canvas 2D, без картинок.
//
// Свеча:
//   - тело — цилиндр цвета роста или падения, подмешанного к цвету воска (`waxTone`, 0–100):
//     поперечная светотень (блик на трети слева, края темнее), скруглённое дно, сверху — оплывший
//     край (эллипс со светлой поверхностью и лункой), над ним — короткий тёмный фитиль;
//   - пламя — над телом, высота = верхняя тень (h − max(o, c)) в пикселях шкалы: капля с ярким
//     бело-жёлтым ядром, внешним цветом (`flameColorBy`: свой `flameColor` или цвет свечи) и мягким
//     ореолом (`flameGlow`, радиальный градиент, наложение `lighter`). Верхней тени нет — фитиль и
//     тлеющий уголёк;
//   - потёки — нижняя тень (min(o, c) − l): 1–3 потёка с оплывшего края вниз по боку и ниже тела,
//     длина — от свечи, самый длинный кончается каплей ровно на минимуме; цвет — цвет тела темнее
//     (`drips`). Нижней тени нет — потёков нет.
//
// Дрожание (`flicker`, 0–100) — качание кончика и ширины пламени и яркость ореола: гладкий шум,
// засеянный временем открытия свечи и часами кадра (`FlickerClock`: ролик — `t`, живой режим —
// `frame.now`). Без `Math.random`: тот же момент — тот же кадр. Формирующаяся свеча живого графика
// дрожит сильнее.
//
// Скорость: градиенты не на свечу, а на кадр — светотень тела (одна на кадр: свечи одной ширины,
// рисуются со сдвигом `translate`), ядро пламени (в единичных координатах, размер — `scale`) и
// ореол на цвет пламени (один-два); цвета воска (тело, потёки, верх) смешиваются раз на цвет. На
// свечу — только контуры и около девяти заливок. Замер 2026-12-18 (Chrome, 150 свечей, 1920×1080):
// с GPU — около 4 мс на кадр; без GPU (программная отрисовка) — десятки мс, главное — ореол.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { mixColor, withAlpha } from './color';
import type { Layout } from './layout';
import { hash, noise, seedOf } from './noise';

/** Часы дрожания пламени: секунды (ролик — `t`, живой — `frame.now / 1000`) и формируется ли последняя свеча. */
export type FlickerClock = { time: number; formingLast: boolean };

/** Цвет воска, к которому подмешивается цвет свечи. */
const WAX = '#f3e6c8';
const WICK = '#2a2018';
const TAU = Math.PI * 2;

/** Капля пламени в единичных координатах: основание — (0, 0), кончик — (sway, −1), ширина — 1. */
function flamePath(ctx: LayerContext2D, sway: number): void {
	ctx.beginPath();
	ctx.moveTo(sway, -1);
	ctx.bezierCurveTo(sway + 0.08, -0.62, 0.5, -0.52, 0.5, -0.24);
	ctx.bezierCurveTo(0.5, 0.04, 0.24, 0.08, 0, 0.08);
	ctx.bezierCurveTo(-0.24, 0.08, -0.5, 0.04, -0.5, -0.24);
	ctx.bezierCurveTo(-0.5, -0.52, sway - 0.08, -0.62, sway, -1);
	ctx.closePath();
}

/**
 * Цвета воска свечи: тело (цвет свечи с долей воска), потёки (темнее), верх (светлее). Считаются раз
 * на цвет за кадр — на свечу одна заливка вместо трёх. Цвет, который не разобрать (именованный), —
 * `mixed: false`: тогда воск и тень кладутся поверх отдельными заливками.
 */
export type WaxColors = { mixed: boolean; body: string; drip: string; rim: string };

export function waxColors(color: string, tone: number): WaxColors {
	const body = mixColor(color, WAX, tone);
	if (!body) return { mixed: false, body: color, drip: color, rim: color };
	return { mixed: true, body, drip: mixColor(body, '#000000', 0.18) ?? body, rim: mixColor(body, '#ffffff', 0.22) ?? body };
}

/** Залить текущий контур воском; `over` — тень или свет поверх (только для неразобранного цвета). */
export function fillWax(ctx: LayerContext2D, w: WaxColors, which: 'body' | 'drip' | 'rim', tone: number): void {
	ctx.fillStyle = w[which];
	ctx.fill();
	if (w.mixed) return;
	if (tone > 0) {
		ctx.globalAlpha = tone;
		ctx.fillStyle = WAX;
		ctx.fill();
		ctx.globalAlpha = 1;
	}
	if (which !== 'body') {
		ctx.fillStyle = which === 'drip' ? 'rgba(0, 0, 0, 0.18)' : 'rgba(255, 255, 255, 0.22)';
		ctx.fill();
	}
}

export function drawWax(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], clock: FlickerClock): void {
	const u = L.u;
	const body = Math.max(u, (L.slotW * s.candleWidth) / 100);
	const rx = body / 2;
	const tone = (s.waxTone / 100) * 0.85;
	const wickW = Math.max(u, body * 0.09);
	const wickLen = Math.max(2 * u, body * 0.32);
	const last = visible.length - 1;

	// Градиенты кадра.
	const shade = ctx.createLinearGradient(-rx, 0, rx, 0);
	shade.addColorStop(0, 'rgba(0, 0, 0, 0.38)');
	shade.addColorStop(0.33, 'rgba(255, 255, 255, 0.28)');
	shade.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
	shade.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
	let core: CanvasGradient | null = null;
	const colors = new Map<string, WaxColors>();
	const colorsOf = (color: string): WaxColors => {
		let w = colors.get(color);
		if (!w) {
			w = waxColors(color, tone);
			colors.set(color, w);
		}
		return w;
	};
	const glows = new Map<string, CanvasGradient>();
	const glowOf = (color: string): CanvasGradient => {
		let g = glows.get(color);
		if (!g) {
			g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
			g.addColorStop(0, withAlpha(color, 0.9) ?? color);
			g.addColorStop(0.35, withAlpha(color, 0.35) ?? color);
			g.addColorStop(1, withAlpha(color, 0) ?? 'rgba(0, 0, 0, 0)');
			glows.set(color, g);
		}
		return g;
	};

	// Проход 1: тела, потёки, оплывший верх, фитили.
	for (let i = 0; i <= last; i++) {
		const c = visible[i];
		const w = colorsOf(c.c >= c.o ? s.upColor : s.downColor);
		const x = L.x(i);
		const top = L.y(Math.max(c.o, c.c));
		const bodyBottom = L.y(Math.min(c.o, c.c));
		const bottom = Math.max(top + u, bodyBottom);
		const ry = Math.max(u * 0.5, Math.min(body * 0.2, (bottom - top) / 2 + u));
		ctx.save();
		ctx.translate(x, 0);

		// Тело: бок и скруглённое дно, светотень поперёк.
		ctx.beginPath();
		ctx.moveTo(-rx, top);
		ctx.lineTo(-rx, bottom);
		ctx.ellipse(0, bottom, rx, ry, 0, Math.PI, 0, true);
		ctx.lineTo(rx, top);
		ctx.closePath();
		fillWax(ctx, w, 'body', tone);
		ctx.fillStyle = shade;
		ctx.fill();

		// Потёки — по боку тела и ниже; верх уходит под оплывший край (он рисуется после).
		const low = L.y(c.l) - bodyBottom;
		if (s.drips && low >= 0.5 * u) {
			const seed = seedOf(c.t);
			const n = 1 + Math.floor(hash(seed, 11) * 3);
			const longest = Math.floor(hash(seed, 12) * n);
			const start = top + ry * 0.4;
			ctx.beginPath();
			for (let k = 0; k < n; k++) {
				const dw = Math.max(u, body * (0.13 + 0.09 * hash(seed, 20 + k)));
				const dx = (-0.5 + 0.16 + 0.68 * hash(seed, 30 + k)) * body;
				const end = bodyBottom + low * (k === longest ? 1 : 0.3 + 0.5 * hash(seed, 40 + k));
				const drop = dw * 0.75;
				const cy = Math.max(start + dw, end - drop);
				// Все контуры — по часовой: перекрытия потёков и капель не дают дыр (правило nonzero).
				ctx.moveTo(dx + dw / 2, start);
				ctx.lineTo(dx + dw / 2, cy);
				ctx.arc(dx, cy, dw / 2, 0, Math.PI);
				ctx.lineTo(dx - dw / 2, start);
				ctx.closePath();
				ctx.moveTo(dx + drop, cy);
				ctx.arc(dx, cy, drop, 0, TAU);
			}
			fillWax(ctx, w, 'drip', tone);
		}

		// Оплывший верх: светлая поверхность и лунка у фитиля.
		ctx.beginPath();
		ctx.ellipse(0, top, rx, ry, 0, 0, TAU);
		fillWax(ctx, w, 'rim', tone);
		ctx.beginPath();
		ctx.ellipse(0, top + ry * 0.12, rx * 0.6, ry * 0.5, 0, 0, TAU);
		ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
		ctx.fill();

		// Фитиль.
		ctx.fillStyle = WICK;
		ctx.fillRect(-wickW / 2, top - wickLen, wickW, wickLen + ry * 0.2);
		ctx.restore();
	}

	// Проход 2: пламя и ореол — поверх соседних тел.
	const glow = s.flameGlow / 100;
	for (let i = 0; i <= last; i++) {
		const c = visible[i];
		const flameColor = s.flameColorBy === 'candle' ? (c.c >= c.o ? s.upColor : s.downColor) : s.flameColor;
		const x = L.x(i);
		const top = L.y(Math.max(c.o, c.c));
		const flameH = top - L.y(c.h);
		const tip = top - wickLen;
		if (!(flameH >= 1.5 * u)) {
			// Тлеющий уголёк на фитиле.
			ctx.globalAlpha = 0.85;
			ctx.fillStyle = flameColor;
			ctx.beginPath();
			ctx.arc(x, tip, Math.max(u * 0.6, wickW * 0.8), 0, TAU);
			ctx.fill();
			ctx.globalAlpha = 1;
			continue;
		}
		const seed = seedOf(c.t);
		const amp = Math.min(1, (s.flicker / 100) * (clock.formingLast && i === last ? 1.6 : 1));
		const t = clock.time;
		const sway = amp * 0.35 * (noise(seed, t * 3.1) * 2 - 1);
		const fw = body * 0.8 * (1 + amp * 0.2 * (noise(seed ^ 0x51ed27, t * 4.7) * 2 - 1));
		const breath = noise(seed ^ 0x2c1b3c, t * 6.3);
		const fh = flameH * (1 - amp * 0.12 * breath);

		if (glow > 0) {
			const r = Math.max(fw * 1.6, fh * 0.7);
			ctx.save();
			ctx.translate(x + sway * fw * 0.5, top - fh * 0.45);
			ctx.scale(r, r);
			ctx.globalCompositeOperation = 'lighter';
			ctx.globalAlpha = Math.min(1, glow * 0.6 * (1 - amp * 0.3 * breath));
			ctx.fillStyle = glowOf(flameColor);
			ctx.beginPath();
			ctx.arc(0, 0, 1, 0, TAU);
			ctx.fill();
			ctx.restore();
		}

		ctx.save();
		ctx.translate(x, top);
		ctx.scale(fw, fh);
		flamePath(ctx, sway);
		ctx.globalAlpha = 0.92;
		ctx.fillStyle = flameColor;
		ctx.fill();
		ctx.globalAlpha = 1;
		if (!core) {
			// Ядро — нижняя половина капли: снаружи и у кончика виден цвет пламени.
			core = ctx.createRadialGradient(0, -0.18, 0, 0, -0.25, 0.55);
			core.addColorStop(0, 'rgba(255, 255, 255, 1)');
			core.addColorStop(0.25, 'rgba(255, 246, 200, 0.95)');
			core.addColorStop(0.6, 'rgba(255, 220, 120, 0.3)');
			core.addColorStop(1, 'rgba(255, 220, 120, 0)');
		}
		ctx.fillStyle = core;
		ctx.fill();
		ctx.restore();
	}
}
