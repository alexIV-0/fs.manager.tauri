// События графика (add-stream-reactions Д1, задача 3.1): по фронту, на той же сетке `evalMs`, что состояния
// (`market.ts`). Правила — §4 образца (`den_live.html`, `checkSignals`, строки 620–697): закрытие свечи, крупная свеча,
// серия, смена тренда, рывок вверх / вниз (по буферу цен сделок), новый максимум / минимум, выход из тоннеля, сжатие,
// накал, «погода». Чистые функции: события точки сетки — из входа точки и памяти (что было в предыдущей точке); тот же
// ряд точек — те же события, в каком порядке их ни считай (состояния с гистерезисом считает `foldStates`, здесь — только
// память событий). Паузы сигналов (§4: рывок 60 с, максимум 180 с…) — настройки правил сцены (Д3), в графике только
// фронт и номер.
//
//   - закрытие свечи — живая свеча сменилась (по времени открытия); крупная свеча и серия считаются по закрывшейся;
//   - пункт («пипс» образца) — шаг цены инструмента (`point` кадра, поле «Пункт» пресета переопределяет); пункта нет —
//     условия «≥ m пунктов» не действуют (порог рывка — только ATR, крупная свеча — только по среднему телу);
//   - `value` у крупной свечи и рывка — движение в цене со знаком (как `mv` образца в баннере), `points` — оно же
//     в пунктах (пункта нет — поля нет); `window` у рывка — секунды, у максимума / минимума — минуты окна;
//   - разогрев, готовность источника (≥ minCandles свечей и рынок открыт) — у вызывающего: пока источник не готов,
//     памяти нет; первая готовая точка — память без событий (образец: `S.lastT !== null`).

import type { LayerSignalEvent } from '../../../kit/plugin/contract';
import type { Candle } from '../types';
import type { HeatState, SqueezeState, TrendState, WeatherState } from './states';

/** Параметры событий — поля раздела «Индикаторы» пресета (умолчания — числа §4 образца). */
export type EventParams = {
	/** Пункт в цене: 0 — шаг цены инструмента (или по знакам цены, как у шкалы). */
	point: number;
	/** Крупная свеча: тело закрытой больше `k` × среднее тело `window` предыдущих и не меньше `minPoints` пунктов. */
	bigCandleK: number;
	bigCandleWindow: number;
	bigCandleMinPoints: number;
	/** Серия: от `from` свечей одного цвета подряд, далее шагом `step` (4, 6, 8…). */
	streakFrom: number;
	streakStep: number;
	/** Рывок: цена сейчас минус цена `windowSec` назад не меньше max(`atrK` × ATR, `minPoints` пунктов); нужно `historySec` истории цены. */
	pumpWindowSec: number;
	pumpAtrK: number;
	pumpMinPoints: number;
	pumpHistorySec: number;
};

export const EVENT_DEFAULTS: EventParams = { point: 0, bigCandleK: 2.6, bigCandleWindow: 20, bigCandleMinPoints: 1.5, streakFrom: 4, streakStep: 2, pumpWindowSec: 20, pumpAtrK: 0.9, pumpMinPoints: 1.5, pumpHistorySec: 15 };

/** События в памяти: не больше (договор — до 32 последних). */
export const EVENT_MAX = 32;

/** Вход точки сетки: всё, по чему считаются события. */
export type EventFrame = {
	/** Закрытых свечей в ряду; свеча с этим индексом — живая. */
	at: number;
	/** Цена сейчас (закрытие живой свечи / цена пути формирования). */
	price: number | null;
	/** Свечи ряда: закрытые и живая. */
	candles: readonly Candle[];
	/** Пункт в цене; `null` — неизвестен. */
	point: number | null;
	/** ATR закрытых свечей — порог рывка; `null` — нет. */
	atr: number | null;
	/** Полоса Боллинджера последней закрытой свечи — выход из тоннеля. */
	band: { upper: number | null; lower: number | null };
	/** Цена `pumpWindowSec` назад (по буферу цен сделок; в ролике — по пути формирования) и сколько секунд истории есть. */
	priceAgo: number | null;
	historySec: number;
	/** Свечей на экране — окно «новый максимум / минимум» (N − 1 закрытых). */
	window: number;
	/** Длина свечи, мс — окно в минутах у максимума / минимума. */
	intervalMs: number | null;
	/** Состояния в этой точке (та же точка сетки, что числа). */
	trend: TrendState;
	heat: HeatState;
	weather: WeatherState;
	squeeze: SqueezeState;
};

/** Память событий: номер, какая свеча была живой, где цена относительно окна и полосы, рывки и состояния в прошлой точке. */
export type EventMemo = {
	seq: number;
	liveT: number | null;
	above: boolean | null;
	below: boolean | null;
	out: number;
	pumpUp: boolean;
	pumpDown: boolean;
	trend: TrendState;
	heat: HeatState;
	weather: WeatherState;
	squeeze: SqueezeState;
};

type Data = Record<string, number | string>;
type Step = { memo: EventMemo; events: LayerSignalEvent[] };

const dirOf = (c: Candle): 'up' | 'down' => (c.c >= c.o ? 'up' : 'down');
const num = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (x: number) => Math.round(x * 1e8) / 1e8;

/** Память по состояниям точки — без событий (первая готовая точка). */
export function eventMemoOf(f: EventFrame, p: EventParams, seq = 0): EventMemo {
	const { hi, lo } = windowOf(f);
	const out = outOf(f);
	const pump = pumpOf(f, p);
	const live = f.candles[f.at];
	return {
		seq,
		liveT: live ? live.t : null,
		above: num(f.price) && hi !== null ? f.price > hi : null,
		below: num(f.price) && lo !== null ? f.price < lo : null,
		out,
		pumpUp: pump.up,
		pumpDown: pump.down,
		trend: f.trend,
		heat: f.heat,
		weather: f.weather,
		squeeze: f.squeeze,
	};
}

/** Максимум и минимум последних N − 1 закрытых свечей (N — окно графика); закрытых меньше двух — `null`. */
function windowOf(f: EventFrame): { hi: number | null; lo: number | null } {
	const count = Math.max(1, Math.floor(f.window) - 1);
	const end = f.at;
	const start = Math.max(0, end - count);
	if (end - start < 1) return { hi: null, lo: null };
	let hi = -Infinity;
	let lo = Infinity;
	for (let i = start; i < end; i++) {
		const c = f.candles[i];
		if (!c) continue;
		hi = Math.max(hi, c.h);
		lo = Math.min(lo, c.l);
	}
	return hi === -Infinity ? { hi: null, lo: null } : { hi, lo };
}

/** Где цена относительно полосы последней закрытой свечи: 1 — выше, −1 — ниже, 0 — внутри или полосы нет. */
function outOf(f: EventFrame): number {
	if (!num(f.price) || !num(f.band.upper) || !num(f.band.lower)) return 0;
	return f.price > f.band.upper ? 1 : f.price < f.band.lower ? -1 : 0;
}

/** Порог рывка: max(k × ATR, m пунктов); пункта нет — только ATR; ATR нет — только пункты; ни того, ни другого — `null`. */
export function pumpThreshold(p: EventParams, atr: number | null, point: number | null): number | null {
	const a = num(atr) && atr > 0 ? atr * p.pumpAtrK : null;
	const m = num(point) && point > 0 ? point * p.pumpMinPoints : null;
	if (a === null) return m;
	if (m === null) return a;
	return Math.max(a, m);
}

/** Условия рывка в точке (без фронта): движение за окно не меньше порога, истории хватает. */
function pumpOf(f: EventFrame, p: EventParams): { up: boolean; down: boolean; move: number | null } {
	if (!num(f.price) || !num(f.priceAgo) || !(f.historySec >= p.pumpHistorySec)) return { up: false, down: false, move: null };
	const threshold = pumpThreshold(p, f.atr, f.point);
	if (threshold === null) return { up: false, down: false, move: null };
	const move = f.price - f.priceAgo;
	return { up: move >= threshold && move > 0, down: -move >= threshold && move < 0, move };
}

/**
 * События точки сетки. `prev` — память предыдущей точки; `null` — источник только стал готов: память по этой точке, без
 * событий. `at` — время точки, секунды (в событии — `t`). Порядок — как у образца: закрытие свечи (крупная свеча, серия),
 * тренд, рывок, максимум / минимум, тоннель, сжатие, накал, «погода».
 */
export function stepEvents(f: EventFrame, p: EventParams, prev: EventMemo | null, at: number): Step {
	if (!prev) return { memo: eventMemoOf(f, p), events: [] };
	const events: LayerSignalEvent[] = [];
	let seq = prev.seq;
	const push = (id: string, data?: Data) => {
		seq++;
		events.push({ id, seq, t: at, ...(data ? { data } : {}) });
	};
	const live = f.candles[f.at];
	const pointsOf = (move: number): Data | null => (num(f.point) && f.point > 0 ? { points: Math.round(Math.abs(move) / f.point) } : null);
	if (live && prev.liveT !== null && live.t !== prev.liveT) {
		// Закрывшаяся свеча — та, что была живой в прошлой точке.
		const closed = f.candles[f.at - 1];
		if (closed && closed.t === prev.liveT) {
			const dir = dirOf(closed);
			push('candleClose', { time: closed.t, dir });
			const body = Math.abs(closed.c - closed.o);
			const from = Math.max(0, f.at - 1 - Math.max(1, Math.floor(p.bigCandleWindow)));
			let sum = 0;
			let n = 0;
			for (let i = from; i < f.at - 1; i++) {
				const c = f.candles[i];
				if (!c) continue;
				sum += Math.abs(c.c - c.o);
				n++;
			}
			const avg = n ? sum / n : 0;
			const byPoints = !(num(f.point) && f.point > 0) || body >= f.point * p.bigCandleMinPoints;
			if (body > avg * p.bigCandleK && byPoints) push('bigCandle', { dir, value: round(closed.c - closed.o), ...(pointsOf(body) ?? {}) });
			// Серия: сколько свечей того же цвета закрылось подряд, считая эту.
			let count = 0;
			for (let i = f.at - 1; i >= 0 && f.candles[i]; i--) {
				const c = f.candles[i];
				if (c.c === c.o || dirOf(c) !== dir) break;
				count++;
			}
			const minStreak = Math.max(1, Math.floor(p.streakFrom));
			const step = Math.max(1, Math.floor(p.streakStep));
			if (count >= minStreak && (count - minStreak) % step === 0) push('streak', { dir, count });
		}
	}
	if (f.trend !== prev.trend && f.trend !== 'none') push('trendChange', { dir: f.trend === 'bull' ? 'up' : 'down' });
	const pump = pumpOf(f, p);
	if (pump.up && !prev.pumpUp) push('pumpUp', { value: round(pump.move as number), window: p.pumpWindowSec, ...(pointsOf(pump.move as number) ?? {}) });
	if (pump.down && !prev.pumpDown) push('pumpDown', { value: round(pump.move as number), window: p.pumpWindowSec, ...(pointsOf(pump.move as number) ?? {}) });
	const { hi, lo } = windowOf(f);
	const above = num(f.price) && hi !== null ? f.price > hi : null;
	const below = num(f.price) && lo !== null ? f.price < lo : null;
	const minutes = f.intervalMs && f.intervalMs > 0 ? Math.round((Math.max(1, Math.floor(f.window)) * f.intervalMs) / 60_000) : Math.max(1, Math.floor(f.window));
	if (above === true && prev.above === false) push('newHigh', { window: minutes });
	if (below === true && prev.below === false) push('newLow', { window: minutes });
	const out = outOf(f);
	if (out === 1 && prev.out !== 1) push('breakout');
	if (out === -1 && prev.out !== -1) push('breakdown');
	if (f.squeeze !== prev.squeeze) push(f.squeeze === 'on' ? 'squeezeOn' : 'squeezeOff');
	if (f.heat !== prev.heat) {
		if (prev.heat !== 'normal') push('heatOff', { state: prev.heat });
		if (f.heat !== 'normal') push('heatOn', { state: f.heat });
	}
	if (f.weather !== prev.weather) push('weatherChange', { state: f.weather, from: prev.weather });
	return { memo: { seq, liveT: live ? live.t : prev.liveT, above, below, out, pumpUp: pump.up, pumpDown: pump.down, trend: f.trend, heat: f.heat, weather: f.weather, squeeze: f.squeeze }, events };
}

/** Добавить события в кольцо (до `EVENT_MAX` последних, по возрастанию `seq`). */
export function pushEvents(list: LayerSignalEvent[], events: readonly LayerSignalEvent[]): LayerSignalEvent[] {
	if (!events.length) return list;
	const out = list.concat(events);
	return out.length > EVENT_MAX ? out.slice(out.length - EVENT_MAX) : out;
}
