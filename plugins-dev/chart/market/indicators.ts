// Индикаторы рынка (add-scene-widgets Д4; формулы — innovation-hub/docs/STREAM_REFERENCE_DEN.md §4 и образец
// `den_live.html`): EMA, SMA, RSI и ATR по Уайлдеру, полосы Боллинджера, средний размах. Чистые функции без DOM,
// сети и часов: только аргументы. Считают их и линии на графике (`render/indicators.ts`), и данные слоя
// (`market/market.ts` → `signals`), поэтому числа одни.
//
// Ряды — по индексу значений (закрытия закрытых свечей): ряд i зависит только от значений до i, так что весь ряд
// считается один раз на набор свечей, а кадр берёт точку по индексу. Текущая цена (живая / путь формирования свечи
// в ролике) в ряд закрытых не входит — для неё есть шаг `*Step` от последней точки ряда: «живая точка» линии, как у
// лент образца («live point uses the animated close»).

import type { Candle } from '../types';

export type Maybe = number | null;

const periodOf = (period: number, min: number, max: number): number => {
	const p = Math.round(period);
	return Number.isFinite(p) ? Math.min(max, Math.max(min, p)) : min;
};

/**
 * EMA (`ema` образца, строка 610): первое значение — затравка ряда, дальше `v·k + prev·(1 − k)`,
 * `k = 2 / (period + 1)`. Период — целое не меньше 1.
 */
export function ema(values: readonly number[], period: number): number[] {
	const n = periodOf(period, 1, 10_000);
	const k = 2 / (n + 1);
	const out = new Array<number>(values.length);
	for (let i = 0; i < values.length; i++) out[i] = i ? values[i] * k + out[i - 1] * (1 - k) : values[i];
	return out;
}

/** Шаг EMA от `prev` (последняя точка ряда) к значению `value`; ряда ещё нет — значение само. */
export function emaStep(prev: number | undefined, value: number, period: number): number {
	if (prev === undefined) return value;
	const k = 2 / (periodOf(period, 1, 10_000) + 1);
	return value * k + prev * (1 - k);
}

/** SMA по окну `period`: `null`, пока значений меньше периода. */
export function sma(values: readonly number[], period: number): Maybe[] {
	const n = periodOf(period, 1, 10_000);
	const out = new Array<Maybe>(values.length).fill(null);
	let sum = 0;
	for (let i = 0; i < values.length; i++) {
		sum += values[i];
		if (i >= n) sum -= values[i - n];
		if (i >= n - 1) out[i] = sum / n;
	}
	return out;
}

/** Точка ряда RSI: значение и сглаженные Уайлдером рост / падение — от них считается живая точка. */
export type RsiPoint = { value: Maybe; gain: number; loss: number };

/** RSI по росту и падению (`rsiLast` образца: деления на ноль нет — 100). */
export const rsiOf = (gain: number, loss: number): number => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));

/** Один шаг Уайлдера: `index` — номер изменения (с 1), первые `period` изменений — средние, дальше сглаживание. */
function rsiStepFrom(point: RsiPoint | undefined, change: number, index: number, period: number): RsiPoint {
	const up = Math.max(change, 0);
	const dn = Math.max(-change, 0);
	if (index <= period) return { value: index >= period ? rsiOf((point?.gain ?? 0) + up / period, (point?.loss ?? 0) + dn / period) : null, gain: (point?.gain ?? 0) + up / period, loss: (point?.loss ?? 0) + dn / period };
	const gain = (point!.gain * (period - 1) + up) / period;
	const loss = (point!.loss * (period - 1) + dn) / period;
	return { value: rsiOf(gain, loss), gain, loss };
}

/**
 * RSI по Уайлдеру (`rsiLast` образца, строка 603): `null`, пока меньше `period` изменений — то есть пока
 * значений меньше `period + 1` (для периода 14 — 15 значений, design Д4: «RSI — 15»).
 */
export function rsiSeries(values: readonly number[], period: number): RsiPoint[] {
	const n = periodOf(period, 1, 10_000);
	const out = new Array<RsiPoint>(values.length);
	for (let i = 0; i < values.length; i++) out[i] = i ? rsiStepFrom(out[i - 1], values[i] - values[i - 1], i, n) : { value: null, gain: 0, loss: 0 };
	return out;
}

/** Живая точка RSI: ещё одно изменение — от последнего значения ряда к текущей цене. */
export function rsiStep(last: RsiPoint | undefined, lastValue: Maybe, price: number, count: number, period: number): Maybe {
	if (!last || lastValue === null || !(count > 0)) return null;
	return rsiStepFrom(last, price - lastValue, count, periodOf(period, 1, 10_000)).value;
}

/** Точка ряда ATR: значение и истинный размах свечи (у первой — 0: нет предыдущего закрытия). */
export type AtrPoint = { value: Maybe; tr: number };

/** Истинный размах: максимум из размаха свечи и расстояний до предыдущего закрытия. */
export const trueRange = (c: Pick<Candle, 'h' | 'l'>, prevClose: Maybe): number => (prevClose === null ? c.h - c.l : Math.max(c.h - c.l, Math.abs(c.h - prevClose), Math.abs(c.l - prevClose)));

/**
 * ATR по Уайлдеру: затравка — средний истинный размах первых `period` свечей (свечей нужно `period + 1`), дальше
 * `(atr·(period − 1) + tr) / period`. `null`, пока свечей меньше.
 */
export function atrSeries(candles: readonly Pick<Candle, 'h' | 'l' | 'c'>[], period: number): AtrPoint[] {
	const n = periodOf(period, 1, 10_000);
	const out = new Array<AtrPoint>(candles.length);
	let sum = 0;
	for (let i = 0; i < candles.length; i++) {
		const tr = i ? trueRange(candles[i], candles[i - 1].c) : 0;
		// Затравка — сумма размахов свечей 1…n.
		if (i >= 1 && i <= n) sum += tr;
		let value: Maybe = null;
		if (i === n) value = sum / n;
		else if (i > n) value = ((out[i - 1].value as number) * (n - 1) + tr) / n;
		out[i] = { value, tr };
	}
	return out;
}

/** Живая точка ATR: истинный размах живой свечи от последнего закрытия — шаг Уайлдера от последней точки ряда. */
export function atrStep(last: AtrPoint | undefined, candle: Pick<Candle, 'h' | 'l'>, prevClose: Maybe, period: number): Maybe {
	if (!last || last.value === null || prevClose === null) return null;
	const n = periodOf(period, 1, 10_000);
	return (last.value * (n - 1) + trueRange(candle, prevClose)) / n;
}

/** Полоса Боллинджера в точке: середина (SMA), верх и низ (± `mult` σ); `null`, пока значений меньше периода. */
export type BollPoint = { upper: Maybe; middle: Maybe; lower: Maybe };

/** Полоса по окну значений: σ — квадратичное отклонение совокупности (деление на `n`, как `bands` образца). */
export function bollPoint(values: readonly number[], period: number, mult: number): BollPoint {
	const n = Math.min(periodOf(period, 1, 10_000), values.length);
	if (n < periodOf(period, 1, 10_000)) return { upper: null, middle: null, lower: null };
	let sum = 0;
	let sumSq = 0;
	for (let i = values.length - n; i < values.length; i++) {
		sum += values[i];
		sumSq += values[i] * values[i];
	}
	const middle = sum / n;
	const sd = Math.sqrt(Math.max(0, sumSq / n - middle * middle));
	const m = Number.isFinite(mult) ? mult : 2;
	return { upper: middle + m * sd, middle, lower: middle - m * sd };
}

/** Ряд полос Боллинджера (20, 2σ — умолчания §4): точка i — по последним `period` значениям до i включительно. */
export function bollingerSeries(values: readonly number[], period: number, mult: number): BollPoint[] {
	const n = periodOf(period, 1, 10_000);
	const out = new Array<BollPoint>(values.length);
	let sum = 0;
	let sumSq = 0;
	const none = { upper: null, middle: null, lower: null };
	for (let i = 0; i < values.length; i++) {
		sum += values[i];
		sumSq += values[i] * values[i];
		if (i >= n) {
			sum -= values[i - n];
			sumSq -= values[i - n] * values[i - n];
		}
		if (i < n - 1) {
			out[i] = none;
			continue;
		}
		const middle = sum / n;
		const sd = Math.sqrt(Math.max(0, sumSq / n - middle * middle));
		out[i] = { upper: middle + mult * sd, middle, lower: middle - sd * mult };
	}
	return out;
}

/** Ширина полосы в долях середины — `(верх − низ) / середина` (сжатие образца, строка 663). */
export function bandwidth(point: BollPoint): Maybe {
	return point.upper === null || point.middle === null || point.lower === null || point.middle === 0 ? null : (point.upper - point.lower) / point.middle;
}

/** Где цена внутри полосы: 0 — у нижней, 1 — у верхней, за полосой — меньше 0 / больше 1. */
export function percentB(point: BollPoint, price: Maybe): Maybe {
	if (point.upper === null || point.lower === null || price === null || point.upper === point.lower) return null;
	return (price - point.lower) / (point.upper - point.lower);
}

/** Средний размах (высокий − низкий) последних `count` свечей; свечей меньше — `null`. */
export function meanRange(candles: readonly Pick<Candle, 'h' | 'l'>[], count: number): Maybe {
	const n = periodOf(count, 1, 100_000);
	if (candles.length < n) return null;
	let sum = 0;
	for (let i = candles.length - n; i < candles.length; i++) sum += candles[i].h - candles[i].l;
	return sum / n;
}

/** Максимум и минимум последних `count` свечей; свечей нет — `null`. */
export function extremesOf(candles: readonly Pick<Candle, 'h' | 'l'>[], count: number): { high: number; low: number } | null {
	const n = Math.min(candles.length, periodOf(count, 1, 100_000));
	if (!n) return null;
	let high = -Infinity;
	let low = Infinity;
	for (let i = candles.length - n; i < candles.length; i++) {
		if (candles[i].h > high) high = candles[i].h;
		if (candles[i].l < low) low = candles[i].l;
	}
	return { high, low };
}
