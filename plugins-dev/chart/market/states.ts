// Состояния рынка с гистерезисом (add-scene-widgets Д4; правила — образец `den_live.html`, `checkSignals`,
// строки 637–684). Чистые функции: новое состояние — из прежнего и текущего числа; пороги — параметры пресета
// («Индикаторы», design Д5), умолчания — числа §4.

export type TrendState = 'bull' | 'bear' | 'none';
export type HeatState = 'hot' | 'cold' | 'normal';
export type WeatherState = 'calm' | 'active' | 'storm';
export type SqueezeState = 'on' | 'off';

export type HeatThresholds = { hotEnter: number; hotExit: number; coldEnter: number; coldExit: number };
export type WeatherThresholds = { calmEnter: number; calmExit: number; stormEnter: number; stormExit: number };
export type SqueezeThresholds = { enter: number; exit: number; min: number };

/** Состояния, которые помнят прежнее значение (для следующего шага свёртки, design Д6). */
export type Hysteresis = { heat: HeatState; weather: WeatherState; squeeze: SqueezeState };
export const initialHysteresis = (): Hysteresis => ({ heat: 'normal', weather: 'active', squeeze: 'off' });

/** Тренд по закрытым свечам (образец 637–638, без гистерезиса): быстрая EMA выше медленной — `bull`, ниже — `bear`; мало свечей или равны — `none`. */
export function trendState(fast: number | null, slow: number | null): TrendState {
	if (fast === null || slow === null || fast === slow) return 'none';
	return fast > slow ? 'bull' : 'bear';
}

/**
 * Накал RSI (образец 674): `hot` держится, пока RSI не опустится ниже `hotExit`; `cold` — пока не поднимется
 * выше `coldExit`; вход — строго за порогом (`>` / `<`). RSI нет — `normal`.
 */
export function heatState(prev: HeatState, rsi: number | null, th: HeatThresholds): HeatState {
	if (rsi === null || !Number.isFinite(rsi)) return 'normal';
	if (prev === 'hot') return rsi < th.hotExit ? 'normal' : 'hot';
	if (prev === 'cold') return rsi > th.coldExit ? 'normal' : 'cold';
	if (rsi > th.hotEnter) return 'hot';
	if (rsi < th.coldEnter) return 'cold';
	return 'normal';
}

/**
 * «Погода» (образец 681): `storm` держится, пока отношение выше `stormExit`; вход в шторм — выше `stormEnter`;
 * `calm` — ниже `calEnter` и держится, пока ниже `calmExit`; иначе `active`. Отношения нет — прежнее состояние.
 */
export function weatherState(prev: WeatherState, ratio: number | null, th: WeatherThresholds): WeatherState {
	if (ratio === null || !Number.isFinite(ratio) || ratio <= 0) return prev;
	if (prev === 'storm') return ratio > th.stormExit ? 'storm' : 'active';
	if (ratio > th.stormEnter) return 'storm';
	if (ratio < th.calmEnter) return 'calm';
	return prev === 'calm' && ratio < th.calmExit ? 'calm' : 'active';
}

/**
 * Сжатие (образец 665): полоса шире своих последних значений в среднем — выход (`ratio > exit %`); вход —
 * `ratio < enter %`, и значений ширины больше `min`.
 */
export function squeezeState(prev: SqueezeState, ratio: number | null, count: number, th: SqueezeThresholds): SqueezeState {
	if (ratio === null || !Number.isFinite(ratio)) return prev;
	if (prev === 'on') return ratio > th.exit / 100 ? 'off' : 'on';
	return count > th.min && ratio < th.enter / 100 ? 'on' : 'off';
}

/** Запомнить смену состояния: `at` — время кадра, `from` — прежнее значение (первое значение состояния — не смена). */
export function noteChange(changes: Record<string, { at: number; from: string }>, id: string, prev: string | undefined, next: string, at: number): void {
	if (prev === undefined || prev === next) return;
	changes[id] = { at, from: prev };
}
