// Ролик за интервал без накопленного состояния (design Р7): всё, что видно в кадре, — функция
// от `t`, свечей периода и ширины окна. Один и тот же `t` даёт один и тот же кадр, кадры можно
// рисовать в любом порядке и с любой скоростью.
//
// «Старт с» (`props.lead`, переделка 2026-12-18): в начале списка свечей могут стоять свечи разгона —
// до начала периода (`lead` штук). В первом кадре они уже видны, окно кончается первой свечой
// периода (только открылась); дальше разыгрывается период, как без разгона.

import type { Candle } from './types';

/** Что видно в момент `t`. */
export type TimelineView = {
	/** Видимое окно: последние `windowSize` свечей; последняя может быть недоформированной. */
	visible: Candle[];
	/** Индекс первой видимой свечи в списке (вместе с разгоном). */
	first: number;
	/** Сколько свечей списка уже закрылось (вместе с разгоном). */
	complete: number;
	/** Доля формирования текущей свечи (0…1); 0 — свеча только открылась. */
	fraction: number;
	/** Доля ролика (0…1). */
	progress: number;
};

/** Шаг выборки для плавной шкалы цены, с ролика, и число выборок (среднее за 0,4 с). */
const SMOOTH_STEP = 0.1;
const SMOOTH_SAMPLES = 5;

function clamp01(x: number): number {
	return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

/**
 * Недоформированная свеча: цена идёт от открытия к закрытию через экстремумы — у растущей
 * сначала минимум, потом максимум, у падающей наоборот; каждая треть доли — один отрезок.
 */
export function formingCandle(c: Candle, fraction: number): Candle {
	const f = clamp01(fraction);
	if (f >= 1) return { ...c };
	const up = c.c >= c.o;
	const path = up ? [c.o, c.l, c.h, c.c] : [c.o, c.h, c.l, c.c];
	const pos = f * 3;
	const seg = Math.min(2, Math.floor(pos));
	const price = path[seg] + (path[seg + 1] - path[seg]) * (pos - seg);
	let h = Math.max(c.o, price);
	let l = Math.min(c.o, price);
	// Пройденные вершины пути остаются в тени свечи.
	for (let i = 1; i <= seg; i++) {
		h = Math.max(h, path[i]);
		l = Math.min(l, path[i]);
	}
	return { t: c.t, o: c.o, h, l, c: price, v: c.v * f };
}

/**
 * Кадр ролика в момент `t` из `duration`: доля `p = t / duration`, `k = lead + p · N` — свечей уже
 * видно (`lead` — свечи разгона в начале списка, `N` — свечи периода после них); целая часть —
 * закрытые свечи, дробная — доля формирования следующей. Окно — последние `windowSize` свечей до
 * `k`. Пока свечи не кончились, следующая видна хотя бы открытием.
 */
export function timelineAt(candles: readonly Candle[], duration: number, t: number, windowSize: number, lead = 0): TimelineView {
	const n = candles.length;
	const progress = duration > 0 && Number.isFinite(t) ? clamp01(t / duration) : 1;
	if (!n) return { visible: [], first: 0, complete: 0, fraction: 0, progress };
	const { complete, fraction } = timelinePoint(n, duration, t, lead);
	const shown = complete < n ? complete + 1 : n;
	const first = Math.max(0, shown - Math.max(1, Math.floor(windowSize)));
	const visible = candles.slice(first, complete);
	if (complete < n) visible.push(formingCandle(candles[complete], fraction));
	return { visible, first, complete, fraction, progress };
}

/**
 * Сколько свечей закрылось к моменту `t` и на какой доле формирования стоит следующая — та же сетка, что у
 * `timelineAt`, но без срезов: точку сетки времени (`market/market.ts`, add-scene-widgets Д6) считают дёшево.
 */
export function timelinePoint(n: number, duration: number, t: number, lead = 0): { complete: number; fraction: number } {
	if (!n) return { complete: 0, fraction: 0 };
	const progress = duration > 0 && Number.isFinite(t) ? clamp01(t / duration) : 1;
	const pre = Number.isFinite(lead) ? Math.max(0, Math.min(n, Math.floor(lead))) : 0;
	const k = pre + progress * (n - pre);
	const complete = Math.min(n, Math.floor(k));
	return { complete, fraction: complete < n ? k - complete : 0 };
}

/** Диапазон цен и наибольший объём видимого окна. */
export function rangeOf(visible: readonly Candle[]): { min: number; max: number; volume: number } {
	let min = Infinity;
	let max = -Infinity;
	let volume = 0;
	for (const c of visible) {
		if (c.l < min) min = c.l;
		if (c.h > max) max = c.h;
		if (c.v > volume) volume = c.v;
	}
	return { min, max, volume };
}

/**
 * Шкала ролика — среднее диапазонов окна за последние доли секунды ролика. Это функция от `t`,
 * а не накопленная анимация: шкала едет плавно, а кадр по-прежнему зависит только от `t`.
 */
export function smoothRangeAt(candles: readonly Candle[], duration: number, t: number, windowSize: number, lead = 0): { min: number; max: number; volume: number } {
	let min = 0;
	let max = 0;
	let volume = 0;
	let count = 0;
	for (let i = 0; i < SMOOTH_SAMPLES; i++) {
		const r = rangeOf(timelineAt(candles, duration, Math.max(0, t - i * SMOOTH_STEP), windowSize, lead).visible);
		if (!Number.isFinite(r.min) || !Number.isFinite(r.max)) continue;
		min += r.min;
		max += r.max;
		volume += r.volume;
		count++;
	}
	if (!count) return { min: Infinity, max: -Infinity, volume: 0 };
	// Окно в кадре обязано поместиться целиком: среднее только расширяется до текущего диапазона.
	const now = rangeOf(timelineAt(candles, duration, t, windowSize, lead).visible);
	return { min: Math.min(min / count, now.min), max: Math.max(max / count, now.max), volume: Math.max(volume / count, now.volume) };
}
