// Модель кадра объекта `chart` 3D-мира из данных слоя (openspec/changes/add-chart-3d, design Д5,
// Д8): окно свечей, отставание ленты, вырастание новой свечи, масштаб цены, тренд. Движок
// (`kit/world3d/`) только рисует; цифры считает плагин.
//
// Ролик (`interval`) — всё функция `t` (Р7 add-chart-plugin): лента и вырастание — от доли
// формирования свечи, масштаб — среднее цели за последние 0,5 с ролика, тренд для свечения пола и
// «настроения» — среднее за `mood.sec` ролика. Живой режим — то же от `frame.now` с состоянием
// (`LiveWorldState`): закрытие живой свечи догоняет цену с полупериодом 120 мс, масштаб — 2,5/с,
// лента — 4/с (числа образца). Хозяин без часов (`now` ≤ 0) — без сглаживания.

import { chartGridPrices, type ChartCandle3d, type ChartObjectModel } from '../../kit/world3d/chart-model';
import { dampTo } from '../../kit/world3d/camera-rig';
import type { ChartObjectProps } from '../../kit/world3d/defaults';
import { timelineAt } from './timeline';
import type { Candle } from './types';

/** Масштаб образца: по последним `rangeCandles` свечам (тела) и тени последней, запас `rangePad` %. */
export function denRange(visible: readonly Candle[], props: Pick<ChartObjectProps, 'rangeCandles' | 'rangePad'>, tick: number | null): { lo: number; hi: number } | null {
	if (!visible.length) return null;
	let lo = Infinity;
	let hi = -Infinity;
	for (const c of visible.slice(-Math.max(1, props.rangeCandles))) {
		lo = Math.min(lo, c.o, c.c);
		hi = Math.max(hi, c.o, c.c);
	}
	const last = visible[visible.length - 1];
	lo = Math.min(lo, last.l);
	hi = Math.max(hi, last.h);
	// Ровная цена: не меньше трёх шагов цены (у образца — трёх «пипсов»).
	const minSpan = (tick && tick > 0 ? tick : Math.abs(hi) * 1e-4 || 1) * 3;
	if (hi - lo < minSpan) {
		const mid = (hi + lo) / 2;
		lo = mid - minSpan / 2;
		hi = mid + minSpan / 2;
	}
	const pad = (hi - lo) * (props.rangePad / 100) || Math.abs(hi) * 5e-4;
	return { lo: lo - pad, hi: hi + pad };
}

/** EMA быстрая выше медленной — тренд +1, ниже — −1; мало свечей — 0 (до `market/`, группа 5). */
export function trendOf(closes: readonly number[], fast = 9, slow = 21): number {
	if (closes.length < slow) return 0;
	const ema = (n: number) => {
		const k = 2 / (n + 1);
		let e = closes[0];
		for (let i = 1; i < closes.length; i++) e = closes[i] * k + e * (1 - k);
		return e;
	};
	const d = ema(fast) - ema(slow);
	return d > 0 ? 1 : d < 0 ? -1 : 0;
}

const easeOut = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;
const toCandle3d = (c: Candle): ChartCandle3d => ({ o: c.o, h: c.h, l: c.l, c: c.c });

/** Скорость ленты образца, 1/с; у быстрого ролика — быстрее, чтобы лента не отставала на много свечей. */
const RAIL_RATE = 4;

export type ModelExtras = {
	/** Сколько осталось до закрытия живой свечи, мс (нет — null). */
	remainMs: number | null;
	/** Сглаженное «настроение» тренда −1…1. */
	mood: number;
};

export type IntervalInput = {
	data: readonly Candle[];
	duration: number;
	t: number;
	windowSize: number;
	lead: number;
	intervalMs: number;
	tick: number | null;
	props: ChartObjectProps;
	up: string;
	down: string;
	/** Сглаживание «настроения», с ролика. */
	moodSec: number;
};

function rangeAt(input: IntervalInput, t: number): { lo: number; hi: number } | null {
	return denRange(timelineAt(input.data, input.duration, t, input.windowSize, input.lead).visible, input.props, input.tick);
}

function trendAt(input: IntervalInput, t: number): number {
	const view = timelineAt(input.data, input.duration, t, Math.max(input.windowSize, 60), input.lead);
	return trendOf(view.visible.map((c) => c.c));
}

/** Модель ролика в момент `t` — функция входа. */
export function intervalModel(input: IntervalInput): { model: ChartObjectModel; extras: ModelExtras } | null {
	const view = timelineAt(input.data, input.duration, input.t, input.windowSize, input.lead);
	if (!view.visible.length) return null;
	const n = input.data.length;
	const pre = Math.max(0, Math.min(n, Math.floor(input.lead)));
	// Секунд ролика на свечу и сколько прошло с открытия текущей.
	const per = n > pre && input.duration > 0 ? input.duration / (n - pre) : 0;
	const since = view.fraction * per;
	const live = view.complete < n;
	// Лента — решение затухания к ступенькам (по свече за `per` с): непрерывна на стыке свечей.
	const rate = per > 0 ? Math.max(RAIL_RATE, 2 / per) : RAIL_RATE;
	const rail = live && per > 0 ? Math.exp(-rate * since) / (1 - Math.exp(-rate * per)) : 0;
	const growSec = Math.min(input.props.growSec, per || input.props.growSec);
	const grow = live && growSec > 0 ? easeOut(since / growSec) : 1;
	// Масштаб — среднее цели за последние 0,5 с ролика (5 выборок).
	let lo = 0;
	let hi = 0;
	let k = 0;
	for (let i = 0; i < 5; i++) {
		const r = rangeAt(input, Math.max(0, input.t - i * 0.1));
		if (!r) continue;
		lo += r.lo;
		hi += r.hi;
		k++;
	}
	if (!k) return null;
	const range = { lo: lo / k, hi: hi / k };
	// «Настроение» и свечение пола — среднее тренда за `moodSec` ролика.
	let mood = 0;
	const samples = 6;
	for (let i = 0; i < samples; i++) mood += trendAt(input, Math.max(0, input.t - (i * input.moodSec) / (samples - 1)));
	mood /= samples;
	const last = view.visible[view.visible.length - 1];
	return {
		model: {
			candles: view.visible.map(toCandle3d),
			live,
			rail,
			grow,
			range,
			focus: last.c,
			up: input.up,
			down: input.down,
			grid: chartGridPrices(range),
			trend: mood,
		},
		extras: { remainMs: live && input.intervalMs > 0 ? Math.max(0, (1 - view.fraction) * input.intervalMs) : null, mood },
	};
}

/** Состояние живого режима: что показали в прошлом кадре. */
export type LiveWorldState = {
	at: number;
	lastT: number;
	newAt: number;
	close: number;
	range: { lo: number; hi: number } | null;
	mood: number;
};

/** Полупериод догоняния цены живой свечой, мс (design Д5). */
const LIVE_CLOSE_HALF_MS = 120;
/** Масштаб образца догоняет со скоростью 2,5/с. */
const RANGE_RATE = 2.5;

export type LiveInput = {
	candles: readonly Candle[];
	windowSize: number;
	now: number;
	intervalMs: number;
	tick: number | null;
	props: ChartObjectProps;
	up: string;
	down: string;
	moodSec: number;
};

/** Модель живого кадра; `state` обновляется (между кадрами — сглаживание по `now`). */
export function liveModel(input: LiveInput, prev: LiveWorldState | null): { model: ChartObjectModel; extras: ModelExtras; state: LiveWorldState } | null {
	const list = input.candles;
	if (!list.length) return null;
	const first = Math.max(0, list.length - Math.floor(input.windowSize));
	const visible = list.slice(first);
	const last = visible[visible.length - 1];
	const clock = input.now > 0 && Number.isFinite(input.now);
	const dt = clock && prev ? input.now - prev.at : 0;
	const isNew = !prev || prev.lastT !== last.t;
	const newAt = isNew ? (clock ? input.now : 0) : prev!.newAt;
	// Закрытие живой свечи догоняет цену (полупериод 120 мс); новая свеча — с открытия.
	const from = isNew ? last.o : prev!.close;
	const close = clock && dt > 0 ? last.c + (from - last.c) * 2 ** (-dt / LIVE_CLOSE_HALF_MS) : clock && isNew ? from : last.c;
	const shown: Candle = { ...last, c: close, h: Math.max(last.h, close), l: Math.min(last.l, close) };
	const window = [...visible.slice(0, -1), shown];
	const target = denRange(window, input.props, input.tick);
	if (!target) return null;
	const range =
		clock && prev?.range && dt > 0
			? { lo: dampTo(prev.range.lo, target.lo, RANGE_RATE, dt), hi: dampTo(prev.range.hi, target.hi, RANGE_RATE, dt) }
			: target;
	const since = clock && newAt > 0 ? (input.now - newAt) / 1000 : Infinity;
	const rail = Number.isFinite(since) && prev ? Math.exp(-RAIL_RATE * since) : 0;
	const grow = Number.isFinite(since) && input.props.growSec > 0 && prev ? easeOut(since / input.props.growSec) : 1;
	const trend = trendOf(list.slice(-Math.max(input.windowSize, 60)).map((c) => c.c));
	const mood = clock && prev && dt > 0 && input.moodSec > 0 ? dampTo(prev.mood, trend, 2 / input.moodSec, dt) : trend;
	const state: LiveWorldState = { at: clock ? input.now : 0, lastT: last.t, newAt, close, range, mood };
	return {
		model: {
			candles: window.map(toCandle3d),
			live: true,
			rail,
			grow,
			range,
			focus: close,
			up: input.up,
			down: input.down,
			grid: chartGridPrices(range),
			trend: mood,
		},
		extras: { remainMs: clock && input.intervalMs > 0 ? Math.max(0, last.t + input.intervalMs - input.now) : null, mood },
		state,
	};
}
