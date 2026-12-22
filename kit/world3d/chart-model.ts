// Модель кадра объекта `chart` (design Д8): что рисовать в этом кадре. Строит её хозяин данных
// (плагин `chart`, `plugins-dev/chart/world.ts`), движок только рисует. Здесь же — раскладка
// объекта без three.js (цена → высота, где линии цен и ярлык): ею пользуются и движок, и 2D
// поверх (подписи цен по проекциям точек). Координаты — локальные объекта: живая свеча на x = 0
// (плюс отставание ленты), лента уходит в −x, пол — y = 0, свечи — в плоскости z = 0.

import type { ChartObjectProps } from './defaults';

export type ChartCandle3d = { o: number; h: number; l: number; c: number };

export type ChartObjectModel = {
	/** Окно свечей слева направо; последняя — живая (формируется), если `live`. */
	candles: ChartCandle3d[];
	/** Последняя свеча формируется — подсветка и крупнее. */
	live: boolean;
	/** Отставание ленты, шагов: последняя свеча стоит на x = rail · step (0 — на месте). */
	rail: number;
	/** Вырастание последней свечи (0…1, уже со сглаживанием). */
	grow: number;
	/** Масштаб цены (с запасом): низ и верх шкалы. */
	range: { lo: number; hi: number };
	/** Цена, за которой следует взгляд камеры (по высоте). */
	focus: number;
	/** Цвета роста и падения. */
	up: string;
	down: string;
	/** Цены линий сетки. */
	grid: number[];
	/** Тренд для свечения пола и «настроения»: −1…1 (0 — нет). */
	trend: number;
};

/** Правый край линий цен, место подписей и ярлыка цены — числа образца. */
export const CHART_GRID_RIGHT = 1.3;
export const CHART_LABEL_X = CHART_GRID_RIGHT + 0.1;
export const CHART_GRID_Z = -0.5;
export const CHART_TAG_X = 0.45;

/** Цена → высота над полом (как `Yc` образца: ниже 0,04 и выше 1,3 высоты шкалы — не уходит). */
export function chartPriceY(p: Pick<ChartObjectProps, 'base' | 'height'>, range: { lo: number; hi: number }, price: number): number {
	const span = range.hi - range.lo;
	const k = span > 0 && Number.isFinite(span) ? (price - range.lo) / span : 0.5;
	const y = p.base + k * p.height;
	return Math.min(p.base + p.height * 1.3, Math.max(0.04, Number.isFinite(y) ? y : p.base));
}

/** X живой свечи (с отставанием ленты). */
export const chartLiveX = (p: Pick<ChartObjectProps, 'step'>, rail: number) => rail * p.step;

/** Левый край линий цен: дальше всех свечей окна. */
export const chartGridLeft = (p: Pick<ChartObjectProps, 'step'>, n: number) => -Math.max(1, n) * p.step - 2;

/** Середина объекта по высоте — куда смотрит камера, когда не следует за ценой. */
export const chartMidY = (p: Pick<ChartObjectProps, 'base' | 'height'>) => p.base + p.height * 0.5;

/** «Круглый» шаг линий цен — как у образца: около пяти линий на шкалу. */
export function chartGridStep(span: number): number {
	if (!(span > 0) || !Number.isFinite(span)) return 1;
	const raw = span / 5;
	const p = 10 ** Math.floor(Math.log10(raw));
	const m = raw / p;
	return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}

/** Цены линий сетки по шкале (не больше 14). */
export function chartGridPrices(range: { lo: number; hi: number }): number[] {
	const step = chartGridStep(range.hi - range.lo);
	const out: number[] = [];
	for (let i = Math.ceil(range.lo / step); i * step <= range.hi + step * 0.01 && out.length < 14; i++) out.push(i * step);
	return out;
}
