// Линии индикаторов за свечами, плоский вид (add-chart-3d 6.1; ряды — `market/indicators.ts`, add-scene-widgets
// Д4): EMA быстрая и медленная — линии, полоса Боллинджера — заливка и две кромки. Числа те же, что у данных
// слоя (`signals(frame).values.emaFast` — последняя нарисованная точка быстрой линии): слой передаёт значения
// по видимым слотам. Рисует только по аргументам — детерминизм кадра наследуется от слоя. В 3D (6.2) те же
// значения и тот же пульс и цвет полосы берут `squeezePulse` / `bandColorOf` отсюда.
//
// Образец (`den_live.html`, 987–998): ленты EMA 9 янтарная #FFC24B и EMA 21 фиолетовая #7C8CFF; тоннель
// #5CC8FF — мягкая заливка и две кромки непрозрачностью 0,45; при «сжатии» кромки янтареют (0,85 к #FFC24B) и
// пульсируют (0,5 + 0,5·sin(5t)), заливка чуть плотнее. Тоннель не выходит из рамки графика (точки обрезаны
// по области цены, 993). Элементы кадра: `bollinger` и `ema` — зоны наведения по отрезкам линий, выше `chart`
// (точка на линии находит линию, а не график; общая рамка линии накрыла бы свечи).

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { Maybe } from '../market/indicators';
import type { ChartStyle } from '../style';
import { mixColor, withAlpha } from './color';
import type { Layout, Rect } from './layout';

/** Янтарный образца — им янтареет тоннель при «сжатии». */
export const SQUEEZE_COLOR = '#FFC24B';

/** Сколько секунд после начала сжатия пульсирует полоса (решение владельца 2026-12-23; в образце — всё сжатие, а оно длится часами). */
export const SQUEEZE_PULSE_SEC = 12;

/**
 * Пульс сжатия 0…1: кромки и заливка ярче — только первые `SQUEEZE_PULSE_SEC` секунд после начала сжатия, дальше
 * полоса просто янтарная до его конца. Нарастание первые 0,3 с и спад последние 1,5 с — без скачка кромок на входе и
 * выходе; период тот же, что у образца (5 рад/с). Нет сжатия, часов или времени его начала (`squeezeAt`) — 0.
 * Один расчёт для плоского вида и 3D.
 */
export const squeezePulse = (ind: Pick<IndicatorFrame, 'squeeze' | 'clock' | 'squeezeAt'>): number => {
	const at = ind.squeezeAt ?? null;
	if (!ind.squeeze || ind.clock === null || at === null || !Number.isFinite(ind.clock) || !Number.isFinite(at)) return 0;
	const t = ind.clock - at;
	if (!(t >= 0) || t >= SQUEEZE_PULSE_SEC) return 0;
	const ramp = Math.min(1, t / 0.3, (SQUEEZE_PULSE_SEC - t) / 1.5);
	return ramp * (0.5 - 0.5 * Math.cos(t * 5));
};

/** Цвет полосы: при «сжатии» янтареет (0,85 к янтарному образца); цвет стиля не разбирается — как есть. */
export const bandColorOf = (s: Pick<ChartStyle, 'bbColor'>, squeeze: boolean): string => (squeeze ? mixColor(s.bbColor, SQUEEZE_COLOR, 0.85) : null) ?? s.bbColor;

/** Кромки полосы: непрозрачность 0,45 + пульс · 0,45 (образец). */
export const EDGE_ALPHA = 0.45;
export const EDGE_PULSE = 0.45;

/** Значения линий по видимым слотам (длина — окно свечей): `null` — точки нет; последняя — живая (с текущей ценой). */
export type IndicatorFrame = {
	fast: readonly Maybe[];
	slow: readonly Maybe[];
	upper: readonly Maybe[];
	lower: readonly Maybe[];
	/** Сжатие: кромки и заливка янтареют; пульсируют — только в начале (см. `squeezePulse`). */
	squeeze: boolean;
	/** Часы пульса, секунды: ролик — `t`, живой — `frame.now`; `null` — без пульса. */
	clock: number | null;
	/** Начало сжатия в часах пульса, секунды; `null` — неизвестно (сжатие было с первого кадра), без пульса. */
	squeezeAt?: number | null;
};

/** Цвет с прозрачностью; не разбирается (именованный цвет) — запасной серый той же прозрачности. */
const alphaOf = (color: string, alpha: number): string => withAlpha(color, alpha) ?? `rgba(128, 128, 128, ${Math.round(alpha * 1000) / 1000})`;

/** Толщина зоны наведения и щелчка по линии не меньше этой — в точках стиля (на холсте × `L.u`) и пикселях холста: в тонкую линию легко попасть и на мелком предпросмотре. */
export const LINE_HIT_MIN_PT = 8;
export const LINE_HIT_MIN_PX = 4;

/**
 * Что линии отдают для `elements()`: зоны наведения и щелчка — тонкий прямоугольник на каждый отрезок линии
 * (ширина — толщина линии, но не меньше `LINE_HIT_MIN_PT`), обрезанные областью цены. Не общая рамка линии:
 * хозяин берёт верхний подходящий элемент, а общая рамка накрыла бы свечи, и щелчок по линии открывал бы график,
 * а не «Индикаторы». У полосы зоны — по двум кромкам, заливка свечей не накрывает.
 */
export type IndicatorHits = { bollinger: Rect[]; ema: Rect[] };

/** Зона наведения отрезка — его рамка с запасом `pad`, обрезанная областью цены; пустая (вне области) — пропускается. */
function hitRect(area: Rect, ax: number, ay: number, bx: number, by: number, pad: number, hits: Rect[]): void {
	const x0 = Math.max(area.x, Math.min(ax, bx) - pad);
	const y0 = Math.max(area.y, Math.min(ay, by) - pad);
	const x1 = Math.min(area.x + area.w, Math.max(ax, bx) + pad);
	const y1 = Math.min(area.y + area.h, Math.max(ay, by) + pad);
	if (x1 > x0 && y1 > y0) hits.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
}

/** Линия по точкам (разрыв на `null`); зоны наведения — по её отрезкам. */
function strokeLine(ctx: LayerContext2D, points: readonly { x: number; y: number }[], color: string, width: number, pad: number, area: Rect, hits: Rect[]): void {
	if (points.length < 2) return;
	ctx.strokeStyle = color;
	ctx.lineWidth = width;
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	ctx.beginPath();
	points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
	ctx.stroke();
	for (let i = 1; i < points.length; i++) hitRect(area, points[i - 1].x, points[i - 1].y, points[i].x, points[i].y, pad, hits);
}

/** Сегмент тоннеля: заливка между кромками, затем обе кромки одной обводкой (с разрывом между ними); зоны наведения — по кромкам. */
function fillBand(ctx: LayerContext2D, points: readonly { x: number; up: number; lo: number }[], fill: string, edges: string, width: number, pad: number, area: Rect, hits: Rect[]): void {
	ctx.fillStyle = fill;
	ctx.beginPath();
	points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.up) : ctx.moveTo(p.x, p.up)));
	for (let i = points.length - 1; i >= 0; i--) ctx.lineTo(points[i].x, points[i].lo);
	ctx.closePath();
	ctx.fill();
	ctx.strokeStyle = edges;
	ctx.lineWidth = width;
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	ctx.beginPath();
	points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.up) : ctx.moveTo(p.x, p.up)));
	points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.lo) : ctx.moveTo(p.x, p.lo)));
	ctx.stroke();
	for (let i = 1; i < points.length; i++) {
		hitRect(area, points[i - 1].x, points[i - 1].up, points[i].x, points[i].up, pad, hits);
		hitRect(area, points[i - 1].x, points[i - 1].lo, points[i].x, points[i].lo, pad, hits);
	}
}

/**
 * Индикаторы кадра: полоса Боллинджера (заливка и кромки) и линии EMA — по галочкам стиля. Возвращает зоны
 * наведения для `elements()` (`IndicatorHits`); линия выключена или точек нет — пусто. Часы пульса — из кадра:
 * ролик — `t`, живой — `now`.
 */
export function drawIndicators(ctx: LayerContext2D, s: ChartStyle, L: Layout, ind: IndicatorFrame): IndicatorHits {
	const area = L.price;
	const hits: IndicatorHits = { bollinger: [], ema: [] };
	if (s.bbShow) {
		const pulse = squeezePulse(ind);
		const base = bandColorOf(s, ind.squeeze);
		const edges = alphaOf(base, EDGE_ALPHA + pulse * EDGE_PULSE);
		const fill = alphaOf(base, Math.min(1, (s.bbFillOpacity / 100) * (1 + pulse * 0.35)));
		const width = Math.max(L.u, s.bbWidth * L.u);
		const pad = Math.max(width, LINE_HIT_MIN_PT * L.u, LINE_HIT_MIN_PX) / 2;
		const points: { x: number; up: number; lo: number }[] = [];
		const flush = () => {
			if (points.length > 1) fillBand(ctx, points, fill, edges, width, pad, area, hits.bollinger);
			points.length = 0;
		};
		for (let i = 0; i < ind.upper.length; i++) {
			const up = ind.upper[i];
			const lo = ind.lower[i];
			// Кромка за пределами графика не рисуется выше / ниже области цены (образец 993).
			if (up === null || lo === null) {
				flush();
				continue;
			}
			points.push({ x: L.x(i), up: Math.min(area.y + area.h, Math.max(area.y, L.y(up))), lo: Math.min(area.y + area.h, Math.max(area.y, L.y(lo))) });
		}
		flush();
	}
	if (s.emaShow) {
		const width = Math.max(L.u, s.emaWidth * L.u);
		const pad = Math.max(width, LINE_HIT_MIN_PT * L.u, LINE_HIT_MIN_PX) / 2;
		const line = (values: readonly Maybe[]) => values.map((v, i) => (v === null ? null : { x: L.x(i), y: Math.min(area.y + area.h, Math.max(area.y, L.y(v))) })).filter((p): p is { x: number; y: number } => p !== null);
		// Медленная — под быстрой.
		strokeLine(ctx, line(ind.slow), s.emaSlowColor, width, pad, area, hits.ema);
		strokeLine(ctx, line(ind.fast), s.emaFastColor, width, pad, area, hits.ema);
	}
	return hits;
}
