// Данные слоя графика кадра — `signals(frame)` (add-scene-widgets Д1): `LayerSignals` из чисел индикаторов
// (`market/market.ts`), состояний и того, что слой знает о кадре (`SignalsFrame` собирает `layer.ts`: цена и её
// знаки, тик, изменение за 24 ч, живая свеча, время источника, поток, подписи инструмента). Чистая сборка: ни
// часов, ни состояния — значения по id каталога (`catalog.ts`); события (`events`) считает `market/events.ts` на той же
// сетке `evalMs` (add-stream-reactions Д1) и передаёт слой (`layer.ts`).
//
// Значения есть, только когда источник не в `loading` / `error` (design Д8); при `stale` / `closed` — последние
// известные. Числа — те же, что рисует кадр: цена — закрытие живой свечи / цена пути формирования, EMA и полосы —
// последние точки линий, тик — направление цвета цены «по тику».

import type { LayerSignalEvent, LayerSignals, SignalValue } from '../../kit/plugin/contract';
import { SIGNAL_STATE_IDS, SIGNAL_VALUE_IDS } from './catalog';
import type { Change24 } from './market/change24';
import { trendOfNumbers, type MarketNumbers } from './market/market';
import type { Hysteresis, TrendState } from './market/states';
import type { Candle } from './types';

export type FeedState = 'loading' | 'live' | 'stale' | 'closed' | 'error';
export type TickState = 'up' | 'down';

/** Что слой знает о кадре сверх индикаторов. */
export type SignalsFrame = {
	/** Источник не в `loading` / `error`: значения есть (design Д8). */
	known: boolean;
	/** Для правил: закрытых свечей не меньше `minCandles` и рынок открыт. */
	ready: boolean;
	numbers: MarketNumbers | null;
	trend: TrendState;
	hysteresis: Hysteresis;
	changes: Record<string, { at: number; from: string }>;
	price: number | null;
	/** Знаков у цены — как у шкалы графика. */
	priceDigits: number | null;
	tick: TickState | null;
	change24: Change24 | null;
	/** Живая (формирующаяся) свеча кадра; нет — null. */
	live: Pick<Candle, 't' | 'h' | 'l'> | null;
	/** Время данных, мс UTC; секунд до закрытия живой свечи. */
	time: number | null;
	countdown: number | null;
	intervalMs: number | null;
	point: number | null;
	quoteAsset: string | null;
	feed: FeedState;
	texts: { symbol: string; name: string; source: string; interval: string; delay: string };
	/** События кадра (add-stream-reactions Д1): последние, по возрастанию `seq`; нет — пусто. */
	events?: LayerSignalEvent[];
};

/** Данные кадра по каталогу: значения и состояния (`signals.ts`). */
export function signalsOf(f: SignalsFrame): LayerSignals {
	const values: Record<string, SignalValue> = {};
	const states: Record<string, string> = {};
	if (!f.known) {
		states.feed = f.feed;
		values.marketOpen = f.feed !== 'closed';
		return { ready: false, values, states, changes: {}, events: [] };
	}
	const n = f.numbers;
	const price = f.price;
	values.price = price;
	values.priceDigits = f.priceDigits;
	if (f.tick) states.tick = f.tick;
	values.candleOpenTime = f.live?.t ?? null;
	values.time = f.time;
	values.countdown = f.countdown;
	values.intervalMs = f.intervalMs;
	values.point = f.point;
	values.quoteAsset = f.quoteAsset;
	if (f.change24) {
		values.change24 = f.change24.change;
		values.change24pct = f.change24.pct;
		states.changeBasis = f.change24.basis;
	} else {
		values.change24 = null;
		values.change24pct = null;
	}
	if (n) {
		values.emaFast = n.fast;
		values.emaSlow = n.slow;
		values.rsi = n.rsi;
		values.atr = n.atr;
		values.weatherRatio = n.weatherRatio === null ? null : Math.round(n.weatherRatio * 100) / 100;
		values.bbUpper = n.band.upper;
		values.bbMiddle = n.band.middle;
		values.bbLower = n.band.lower;
		values.bbBandwidth = n.bandwidth === null ? null : n.bandwidth * 100;
		values.bbPercentB = n.percentB === null ? null : Math.round(n.percentB * 1000) / 1000;
		values.swingHigh = n.swingHigh;
		values.swingLow = n.swingLow;
		values.atWindowHigh = n.windowHigh !== null && price !== null ? price > n.windowHigh : null;
		values.atWindowLow = n.windowLow !== null && price !== null ? price < n.windowLow : null;
		states.squeeze = f.hysteresis.squeeze;
	} else {
		for (const id of ['emaFast', 'emaSlow', 'rsi', 'atr', 'weatherRatio', 'bbUpper', 'bbMiddle', 'bbLower', 'bbBandwidth', 'bbPercentB', 'swingHigh', 'swingLow', 'atWindowHigh', 'atWindowLow']) values[id] = null;
		states.squeeze = f.hysteresis.squeeze;
	}
	values.liveHigh = f.live?.h ?? null;
	values.liveLow = f.live?.l ?? null;
	states.trend = f.trend;
	states.heat = f.hysteresis.heat;
	states.weather = f.hysteresis.weather;
	values.marketOpen = f.feed !== 'closed';
	states.feed = f.feed;
	const { symbol, name, source, interval, delay } = f.texts;
	Object.assign(values, { symbol, name, source, interval, delay });
	return { ready: f.ready, values, states, changes: f.changes, events: f.events ?? [] };
}

/** Тренд кадра по числам (EMA по закрытым свечам). */
export const trendOf = (n: MarketNumbers | null): TrendState => (n ? trendOfNumbers(n) : 'none');

/** «Нет данных»: кадр без инструмента и свечей — значения пусты, поток `loading`, без падения (design Д8). */
export const noSignals = (feed: FeedState = 'loading'): LayerSignals => signalsOf({ known: false, ready: false, numbers: null, trend: 'none', hysteresis: { heat: 'normal', weather: 'active', squeeze: 'off' }, changes: {}, price: null, priceDigits: null, tick: null, change24: null, live: null, time: null, countdown: null, intervalMs: null, point: null, quoteAsset: null, feed, texts: { symbol: '', name: '', source: '', interval: '', delay: '' } });

/** Каждый id значений и состояний кадра есть в каталоге (проверка случая `chart-market.mjs`). */
export const unknownSignalIds = (signals: LayerSignals): string[] => [...Object.keys(signals.values).filter((id) => !SIGNAL_VALUE_IDS.includes(id)), ...Object.keys(signals.states).filter((id) => !SIGNAL_STATE_IDS.includes(id))];
