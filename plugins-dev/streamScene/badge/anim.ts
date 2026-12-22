// Смены и пульс плашек (add-scene-widgets 7.3; design Д11) — функции времени кадра `t` (секунды) и данных
// источника (`changes[…]`, `values`, `states`), без состояния в самой плашке: тот же `t` и те же данные — тот же
// кадр, кадры вразнобой и повторно — те же. `animate: false` — всё сразу, без пульса.
//
// Смена состояния — перекрёстно за 0,7 с от `changes[id].at` (прежний вид — `changes[id].from`); цвет цены — 0,3 с
// от смены тика (`changes.tick`); бегунок RSI — 0,3 с от смены точки (`changes.rsi`, когда источник его даёт); пульс —
// `0,5 + 0,5 · sin(2π · t / 1,2)`; точка LIVE — мигает раз в 1,2 с (до 0,25). Записи `changes` источник даёт не для
// всего (график сейчас — накал, погода, сжатие): нет записи — смена мгновенная.

import type { LayerSignals } from '../../../kit/plugin/contract';

export const CHANGE_SEC = 0.7;
export const PRICE_SEC = 0.3;
export const SLIDER_SEC = 0.3;
export const PULSE_SEC = 1.2;
export const BLINK_MIN = 0.25;

export type Changes = LayerSignals['changes'];

export const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
/** Как `ease` CSS: медленно у краёв. */
export const ease = (k: number) => (k <= 0 ? 0 : k >= 1 ? 1 : k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

/** Доля перехода от момента `at` (секунды кадра) длительностью `dur`; записи нет или `animate: false` — 1 (сразу). */
export function progressAt(t: number, at: number | undefined | null, dur: number, animate: boolean): number {
	if (!animate || at === undefined || at === null || !Number.isFinite(at)) return 1;
	return ease(clamp01((t - at) / dur));
}

/** Пульс 0…1…0 периодом `period`; без анимации — 0. */
export function pulse(t: number, animate: boolean, period = PULSE_SEC): number {
	return animate ? 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / period) : 0;
}

/** Непрозрачность точки LIVE: 1, в середине мигания — `BLINK_MIN` (образец: `pulse` до 0,25); без анимации — 1. */
export function blinkAlpha(t: number, animate: boolean): number {
	return 1 - (1 - BLINK_MIN) * pulse(t, animate);
}

/** Смена состояния: текущее, прежнее (из `changes[id].from`) и доля перехода. */
export function stateChange(signals: LayerSignals | null, id: string, t: number, animate: boolean, dur = CHANGE_SEC): { state: string | null; from: string | null; k: number } {
	const change = signals?.changes?.[id];
	const state = signals?.states?.[id] ?? null;
	return { state, from: change && typeof change.from === 'string' ? change.from : null, k: progressAt(t, change?.at, dur, animate) };
}

/** Цвет цены — по тику: вверх `up`, вниз `down`, тика нет — `text`; смена — за 0,3 с. */
export function priceTick(signals: LayerSignals | null, t: number, animate: boolean): { tick: 'up' | 'down' | null; from: 'up' | 'down' | null; k: number } {
	const change = stateChange(signals, 'tick', t, animate, PRICE_SEC);
	return { tick: change.state === 'up' || change.state === 'down' ? change.state : null, from: change.from === 'up' || change.from === 'down' ? change.from : null, k: change.k };
}

/**
 * Значение бегунка: к значению за 0,3 с от смены точки, если источник даёт `changes.rsi` (`from` — прежнее число
 * строкой); иначе — сразу (RSI по Уайлдеру сам гладкий). Значения нет — `null`.
 */
export function sliderValue(rsi: number | null | undefined, signals: LayerSignals | null, t: number, animate: boolean): number | null {
	if (typeof rsi !== 'number' || !Number.isFinite(rsi)) return null;
	const change = signals?.changes?.rsi;
	const prev = Number(change?.from);
	if (typeof change?.at !== 'number' || !Number.isFinite(prev)) return rsi;
	return prev + (rsi - prev) * progressAt(t, change.at, SLIDER_SEC, animate);
}

/**
 * Смешать два цвета `#RRGGBB` / `#RRGGBBAA` по доле `k`; негодный — как есть. Альфа — по `k` тоже.
 */
export function mixColor(a: string, b: string, k: number): string {
	const pa = parseColor(a);
	const pb = parseColor(b);
	if (!pa || !pb) return k < 0.5 ? a : b;
	const m = clamp01(k);
	const ch = (i: number) => Math.round(pa[i] + (pb[i] - pa[i]) * m);
	return `#${[0, 1, 2].map((i) => ch(i).toString(16).padStart(2, '0')).join('')}${pa[3] === 255 && pb[3] === 255 ? '' : ch(3).toString(16).padStart(2, '0')}`.toUpperCase();
}

/** Цвет → [r, g, b, a (0…255)]; негодный — `null`. */
export function parseColor(color: string): [number, number, number, number] | null {
	const m = /^#(?:([0-9a-f]{3})|([0-9a-f]{6}))([0-9a-f]{2})?$/i.exec(color.trim());
	if (!m) return null;
	const hex = (m[1] ? m[1].replace(/./g, (c) => c + c) : m[2]!).toLowerCase();
	const n = parseInt(hex, 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[3] ? parseInt(m[3], 16) : 255];
}

/** Часы пояса: `UTC`, `UTC+3`, `UTC-5`; дробный час — `UTC+5:30`. */
export function zoneText(utcOffset: number): string {
	const off = Number.isFinite(utcOffset) ? utcOffset : 0;
	if (off === 0) return 'UTC';
	const sign = off > 0 ? '+' : '-';
	const abs = Math.abs(off);
	const h = Math.floor(abs);
	const m = Math.round((abs - h) * 60);
	return `UTC${sign}${m ? `${h}:${String(m).padStart(2, '0')}` : h}`;
}
