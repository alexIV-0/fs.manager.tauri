// Значения рынка кадра (add-scene-widgets Д4, Д6): индикаторы (`indicators.ts`) и состояния (`states.ts`) по
// закрытым свечам и текущей цене. Чистые функции без часов и состояния слоя: ни `Date.now`, ни случайности —
// только ряд, кадр и прежние состояния.
//
// Ряд (`indicatorSeries`) считается один раз на набор закрытых свечей; кадр задаёт, сколько свечей ряда уже
// закрылось (`at`), текущую цену и живую свечу. Значения линий (EMA, полосы) — «живая точка» ряда с текущей ценой,
// как у лент и тоннеля образца: последнее значение равно последней нарисованной точке. Состояния — по закрытым
// свечам, чтобы не мигать внутри свечи (тренд, «погода», сжатие); накал — по RSI с текущей ценой (образец).
//
// Ролик (design Д6): состояния с гистерезисом — свёртка по сетке времени кадра `k × evalMs ≤ t` (`foldStates`):
// состояние в `t` одно при любом порядке кадров. Слой помнит последнюю точку сетки и идёт вперёд; кадр раньше
// неё — свёртка с нуля (точек — длительность ÷ evalMs, каждая дешёвая).

import { atrSeries, atrStep, bandwidth, bollPoint, bollingerSeries, ema, emaStep, extremesOf, meanRange, percentB, rsiSeries, rsiStep, type AtrPoint, type BollPoint, type Maybe, type RsiPoint } from './indicators';
import { heatState, initialHysteresis, noteChange, squeezeState, trendState, weatherState, type HeatThresholds, type Hysteresis, type SqueezeThresholds, type TrendState, type WeatherThresholds } from './states';
import { pushEvents, stepEvents, type EventFrame, type EventMemo, type EventParams } from './events';
import type { Candle } from '../types';
import type { LayerSignalEvent } from '../../../kit/plugin/contract';

/** Параметры пресета «Индикаторы» (design Д5; умолчания — `style.ts`, числа §4). */
export type IndicatorParams = {
	emaFastPeriod: number;
	emaSlowPeriod: number;
	bbPeriod: number;
	bbMultiplier: number;
	rsiPeriod: number;
	atrPeriod: number;
	/** Окно среднего размаха «погоды», свечей. */
	weatherWindow: number;
	/** Окно среднего значения ширины полосы, свечей. */
	squeezeWindow: number;
	squeezeMin: number;
};

/** Пороги состояний (design Д4, Д5). */
export type Thresholds = { heat: HeatThresholds; weather: WeatherThresholds; squeeze: SqueezeThresholds };

/** Ряды по закрытым свечам: индекс i — свеча i включительно. */
export type IndicatorSeries = {
	candles: readonly Candle[];
	closes: number[];
	fast: number[];
	slow: number[];
	boll: BollPoint[];
	rsi: RsiPoint[];
	atr: AtrPoint[];
};

/** Ряды индикаторов по закрытым свечам — один раз на набор свечей и параметров. */
export function indicatorSeries(candles: readonly Candle[], p: IndicatorParams): IndicatorSeries {
	const closes = candles.map((c) => c.c);
	return {
		candles,
		closes,
		fast: ema(closes, p.emaFastPeriod),
		slow: ema(closes, p.emaSlowPeriod),
		boll: bollingerSeries(closes, p.bbPeriod, p.bbMultiplier),
		rsi: rsiSeries(closes, p.rsiPeriod),
		atr: atrSeries(candles, p.atrPeriod),
	};
}

/** Что кадр знает сверх ряда: сколько свечей закрылось, текущая цена, живая свеча и окно графика. */
export type FrameInput = {
	/** Закрытых свечей в ряду; свеча с этим индексом — живая (формируется). */
	at: number;
	/** Текущая цена: живой — закрытие живой свечи, ролик — цена пути формирования в момент `t`. Нет — null. */
	price: Maybe;
	/** Живая (формирующаяся) свеча — её максимум и минимум; нет — null. */
	live: Pick<Candle, 'h' | 'l'> | null;
	/** Окно графика в свечах — «новый максимум / минимум» против N − 1 закрытых (образец). */
	window: number;
	/** Направление тика в этой точке (ролик — по цене пути формирования): смена — в `changes.tick`. */
	tick?: 'up' | 'down' | null;
	/** События точки сетки (add-stream-reactions Д1): вход кроме `at`, `price` и состояний (они — той же точки); нет — событий нет. */
	events?: EventInput;
};

/** Вход событий точки сетки: `ready` — источник готов (≥ minCandles и цена есть); иначе память событий сбрасывается. */
export type EventInput = Omit<EventFrame, 'at' | 'price' | 'trend' | 'heat' | 'weather' | 'squeeze'> & { ready: boolean };

/** Числа кадра по индикаторам — значения каталога и то, по чему считаются состояния. */
export type MarketNumbers = {
	/** EMA с текущей ценой — последняя точка линии. */
	fast: Maybe;
	slow: Maybe;
	/** Полоса с текущей ценой — последняя точка полосы. */
	band: BollPoint;
	bandwidth: Maybe;
	percentB: Maybe;
	/** RSI с текущей ценой. */
	rsi: Maybe;
	/** ATR с размахом живой свечи. */
	atr: Maybe;
	/** ATR закрытых свечей ÷ средний размах окна — «погода» (по закрытым, образец 680). */
	weatherRatio: Maybe;
	/** Ширина последней закрытой полосы к средней за окно — сжатие; сколько значений ширины в окне. */
	squeezeRatio: Maybe;
	squeezeCount: number;
	/** EMA по закрытым свечам без текущей цены — тренд (образец 637: «no flicker inside a candle»). */
	trendFast: Maybe;
	trendSlow: Maybe;
	/** Максимум и минимум последних 8 закрытых свечей — окно стопа демо-счёта (add-paper-trading Д5). */
	swingHigh: Maybe;
	swingLow: Maybe;
	/** Максимум и минимум последних N − 1 закрытых свечей окна — «новый максимум / минимум». */
	windowHigh: Maybe;
	windowLow: Maybe;
};

/** Последние `count` свечей перед индексом `end` (без копии всего ряда). */
const tail = <T>(list: readonly T[], end: number, count: number): T[] => list.slice(Math.max(0, end - count), end);

/** Свечей в ряду не меньше `need` и цена есть. */
const ready = (at: number, need: number, price: Maybe): price is number => at >= need && price !== null && Number.isFinite(price);

/** Числа кадра: значения линий — с текущей ценой, состояния — по закрытым свечам. */
export function marketNumbers(series: IndicatorSeries, input: FrameInput, p: IndicatorParams): MarketNumbers {
	const { at, price, live, window } = input;
	const last = at - 1;
	const lastClose = last >= 0 ? series.closes[last] : null;
	const fast = ready(at, p.emaFastPeriod, price) ? emaStep(series.fast[last], price, p.emaFastPeriod) : null;
	const slow = ready(at, p.emaSlowPeriod, price) ? emaStep(series.slow[last], price, p.emaSlowPeriod) : null;
	// Полоса с текущей ценой — по последним period − 1 закрытиям и цене (как `bands(closes)` образца, 992).
	const band: BollPoint = ready(at, p.bbPeriod, price) ? bollPoint([...series.closes.slice(at - (p.bbPeriod - 1), at), price], p.bbPeriod, p.bbMultiplier) : { upper: null, middle: null, lower: null };
	// RSI нужно period изменений: period − 1 закрытых и текущая цена (для 14 — 15 значений, design Д4: «RSI — 15»).
	const rsi = ready(at, p.rsiPeriod, price) ? rsiStep(series.rsi[last], lastClose, price, at, p.rsiPeriod) : null;
	const atr = live && series.atr[last] !== undefined && series.atr[last].value !== null ? atrStep(series.atr[last], live, lastClose, p.atrPeriod) : null;
	const atrClosed = series.atr[last]?.value ?? null;
	const range = meanRange(tail(series.candles, at, p.weatherWindow), p.weatherWindow);
	const weatherRatio = atrClosed !== null && range !== null && range > 0 ? atrClosed / range : null;
	// Сжатие: ширина (верх − низ) / середина последних закрытых свечей окна — к своему среднему (образец 663).
	let sum = 0;
	let squeezeCount = 0;
	for (let i = Math.max(0, at - p.squeezeWindow); i < at; i++) {
		const w = bandwidth(series.boll[i]);
		if (w === null) continue;
		sum += w;
		squeezeCount++;
	}
	const latest = last >= 0 ? bandwidth(series.boll[last]) : null;
	const squeezeRatio = latest !== null && squeezeCount > 0 && sum > 0 ? latest / (sum / squeezeCount) : null;
	const trendFast = last >= 0 && at >= p.emaFastPeriod ? series.fast[last] : null;
	const trendSlow = last >= 0 && at >= p.emaSlowPeriod ? series.slow[last] : null;
	const swing = extremesOf(tail(series.candles, at, 8), 8);
	const frame = extremesOf(tail(series.candles, at, Math.max(1, window - 1)), Math.max(1, window - 1));
	return {
		fast,
		slow,
		band,
		bandwidth: bandwidth(band),
		percentB: percentB(band, price),
		rsi,
		atr,
		weatherRatio,
		squeezeRatio,
		squeezeCount,
		trendFast,
		trendSlow,
		swingHigh: swing?.high ?? null,
		swingLow: swing?.low ?? null,
		windowHigh: frame?.high ?? null,
		windowLow: frame?.low ?? null,
	};
}

/** Состояния кадра. */
export type MarketStates = { trend: ReturnType<typeof trendState>; heat: Hysteresis['heat']; weather: Hysteresis['weather']; squeeze: Hysteresis['squeeze'] };

/** Тренд — по закрытым свечам в момент кадра (меняется только на закрытии свечи). */
export const trendOfNumbers = (n: MarketNumbers): ReturnType<typeof trendState> => trendState(n.trendFast, n.trendSlow);

/** Один шаг свёртки (design Д6): накал, «погода», сжатие — от прежних состояний к новым по числам этой точки; смена — в `changes` с временем точки `at` (секунды). Без `prev` — первое значение, не смена. */
export function stepStates(n: MarketNumbers, th: Thresholds, prev: Hysteresis | null, at: number): { hysteresis: Hysteresis; changes: Record<string, { at: number; from: string }> } {
	const h = prev ?? initialHysteresis();
	const changes: Record<string, { at: number; from: string }> = {};
	const heat = heatState(h.heat, n.rsi, th.heat);
	noteChange(changes, 'heat', prev ? h.heat : undefined, heat, at);
	const weather = weatherState(h.weather, n.weatherRatio, th.weather);
	noteChange(changes, 'weather', prev ? h.weather : undefined, weather, at);
	const squeeze = squeezeState(h.squeeze, n.squeezeRatio, n.squeezeCount, th.squeeze);
	noteChange(changes, 'squeeze', prev ? h.squeeze : undefined, squeeze, at);
	return { hysteresis: { heat, weather, squeeze }, changes };
}

/**
 * Значения без гистерезиса, чью смену помнит свёртка (design Д6, для плавных смен плашек add-scene-widgets Д11):
 * тренд — по закрытым свечам, тик — направление цены, RSI — число (`from` строкой). Смена — в `changes` с временем
 * точки: тренд 0,7 с, цвет цены 0,3 с, бегунок 0,3 с.
 */
export type ValueMemo = { trend?: string; tick?: string; rsi?: number };

/**
 * Один шаг по значениям: тренд, тик и RSI against прежних; смена — в `changes` (той же записью, что у состояний:
 * `at` — секунды, `from` — прежнее). Без `prev` — первое значение, не смена. Тика нет (`null`) — не смена.
 */
export function stepValues(n: MarketNumbers, prev: ValueMemo | null, tick: 'up' | 'down' | null, at: number, changes: Record<string, { at: number; from: string }>): ValueMemo {
	const trend = trendOfNumbers(n);
	noteChange(changes, 'trend', prev ? prev.trend : undefined, trend, at);
	if (tick) noteChange(changes, 'tick', prev ? prev.tick : undefined, tick, at);
	const memo: ValueMemo = { trend, tick: tick ?? prev?.tick, rsi: typeof n.rsi === 'number' && Number.isFinite(n.rsi) ? n.rsi : prev?.rsi };
	if (typeof memo.rsi === 'number' && typeof prev?.rsi === 'number' && prev.rsi !== memo.rsi) changes.rsi = { at, from: String(prev.rsi) };
	return memo;
}

/** Память свёртки ролика: до какой точки сетки досчитали. */
export type FoldMemo = { key: string; index: number; hysteresis: Hysteresis; values: ValueMemo; changes: Record<string, { at: number; from: string }>; eventMemo?: EventMemo | null; events?: LayerSignalEvent[] };

/** Индекс последней точки сетки в момент `t` (секунды): `k × evalMs ≤ t`. */
export function gridIndex(t: number, evalMs: number): number {
	const ms = evalMs > 0 && Number.isFinite(evalMs) ? evalMs : 400;
	const time = Number.isFinite(t) && t > 0 ? t : 0;
	return Math.max(0, Math.floor((time * 1000) / ms + 1e-9));
}

/**
 * Состояния с гистерезисом в момент `t` ролика: свёртка по точкам сетки `0, evalMs, 2·evalMs, …, k·evalMs ≤ t`
 * (design Д6). `frameAt(g)` — вход кадра в точке сетки `g` секунд. Память `memo` того же ряда (`key`) не дальше
 * запрошенной точки — свёртка продолжается; иначе (другой ряд, кадр раньше) — с нуля. Результат от памяти не зависит.
 * С `eventParams` (add-stream-reactions Д1) в каждой точке считаются и события (`events`, до 32 последних) — по
 * состояниям той же точки и памяти событий.
 */
export function foldStates(series: IndicatorSeries, p: IndicatorParams, th: Thresholds, evalMs: number, t: number, frameAt: (g: number) => FrameInput, key: string, memo: FoldMemo | null, eventParams?: EventParams): { hysteresis: Hysteresis; changes: Record<string, { at: number; from: string }>; events: LayerSignalEvent[]; memo: FoldMemo } {
	const last = gridIndex(t, evalMs);
	const reuse = memo && memo.key === key && memo.index <= last ? memo : null;
	let index = reuse ? reuse.index : -1;
	let hysteresis: Hysteresis = reuse ? reuse.hysteresis : initialHysteresis();
	let values: ValueMemo = reuse ? reuse.values : {};
	const changes: Record<string, { at: number; from: string }> = reuse ? { ...reuse.changes } : {};
	let eventMemo: EventMemo | null = reuse ? (reuse.eventMemo ?? null) : null;
	let events: LayerSignalEvent[] = reuse ? [...(reuse.events ?? [])] : [];
	const ms = evalMs > 0 && Number.isFinite(evalMs) ? evalMs : 400;
	for (let k = index + 1; k <= last; k++) {
		const g = (k * ms) / 1000;
		const input = frameAt(g);
		const n = marketNumbers(series, input, p);
		const step = stepStates(n, th, index < 0 ? null : hysteresis, g);
		Object.assign(changes, step.changes);
		// Тренд, тик и RSI — тоже с временем точки сетки (плашки: перекрёстно 0,7 с, цвет цены и бегунок 0,3 с).
		values = stepValues(n, index < 0 ? null : values, input.tick ?? null, g, changes);
		hysteresis = step.hysteresis;
		// События — по состояниям этой же точки; источник не готов — память событий с нуля (первая готовая точка — без событий).
		if (eventParams && input.events) {
			if (input.events.ready) {
				const ev = stepEvents({ ...input.events, at: input.at, price: input.price, trend: (values.trend ?? 'none') as TrendState, heat: hysteresis.heat, weather: hysteresis.weather, squeeze: hysteresis.squeeze }, eventParams, eventMemo, g);
				eventMemo = ev.memo;
				events = pushEvents(events, ev.events);
			} else eventMemo = null;
		}
		index = k;
	}
	return { hysteresis, changes, events, memo: { key, index, hysteresis, values, changes, eventMemo, events } };
}
