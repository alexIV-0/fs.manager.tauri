// Справочник и история свечей для хозяина (design Р5): каскад «источник → группа → инструмент»,
// история за период по страницам с потолком и ошибками, где названо, какой источник подвёл.

import type { LayerEnv } from '../../kit/plugin/contract';
import { intervalMs } from './intervals';
import { ChartCapError, ChartSourceError, sleep, throwIfAborted } from './net';
import { SOURCES, sourceById } from './sources';
import type { ChartSource } from './sources/types';
import type { Candle, ChartGroup, ChartInstrument, ChartInstrumentInfo, ChartSourceInfo } from './types';

/** Потолок свечей одного графика: больше — ошибка с советом взять интервал крупнее. */
export const MAX_CANDLES = 20000;

/**
 * Интервал, собранный из более мелкого (Binance 5s–30s — из 1s): мелких свечей за один период не
 * больше этого — 100 страниц Binance, около 28 часов 1s. Отсюда потолок итоговых свечей
 * min(MAX_CANDLES, MAX_BASE_CANDLES · мелкий / интервал): 5s — 20 000, 10s — 10 000,
 * 15s — 6 666, 30s — 3 333 (у всех — около 28 часов).
 */
export const MAX_BASE_CANDLES = 100_000;

/** Страниц одного периода не больше этого — страж от источника, который не двигает курсор. */
const MAX_PAGES = 2000;

/** Справочник источников для первой ступени каскада. */
export const sources: ChartSourceInfo[] = SOURCES.map(({ id, title, delayMinutes, intervals, roundTheClock }) => ({
	id,
	title,
	...(delayMinutes ? { delayMinutes } : {}),
	intervals: [...intervals],
	roundTheClock,
}));

export function needSource(id: unknown): ChartSource {
	const src = sourceById(id);
	if (!src) throw new Error(`График: нет источника «${String(id)}»`);
	return src;
}

export async function listGroups(sourceId: string, env: LayerEnv): Promise<ChartGroup[]> {
	return needSource(sourceId).groups(env);
}

export async function listInstruments(sourceId: string, groupId: string, env: LayerEnv): Promise<ChartInstrumentInfo[]> {
	return needSource(sourceId).instruments(groupId, env);
}

/**
 * Свечи периода `[from, to)` (мс UTC): по возрастанию времени, без повторов. Страницы — подряд,
 * с паузой по лимитам источника; `onProgress` — сколько свечей уже собрано. Ошибка источника
 * называет его (`ChartSourceError`), лишние свечи — `ChartCapError`.
 *
 * Интервал, которого у источника нет (`derived`), собирается из мелкого: свечи выровнены по
 * кратным интервала от начала эпохи (UTC), в период входят те, что открылись в `[from, to)`;
 * мелкие свечи грузятся по концы этих свечей.
 */
export async function loadCandles(
	instrument: ChartInstrument,
	from: number,
	to: number,
	env: LayerEnv,
	onProgress?: (loaded: number) => void,
): Promise<Candle[]> {
	const src = needSource(instrument?.source);
	if (!src.intervals.includes(instrument.interval)) throw new ChartSourceError(src, `интервал «${String(instrument.interval)}» не поддерживается`);
	if (typeof instrument.symbol !== 'string' || !instrument.symbol) throw new ChartSourceError(src, 'не выбран инструмент');
	if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw new ChartSourceError(src, 'пустой период: начало должно быть раньше конца');
	const ms = intervalMs(instrument.interval);
	const base = src.derived?.[instrument.interval];
	if (!base) return loadPages(src, instrument, { interval: instrument.interval, from, to, limit: MAX_CANDLES, scale: 1, estimate: Math.ceil((to - from) / ms) }, env, onProgress);
	const baseMs = intervalMs(base);
	const start = Math.ceil(from / ms) * ms;
	const end = Math.ceil(to / ms) * ms;
	if (start >= end) return [];
	const limit = Math.min(MAX_CANDLES, Math.floor((MAX_BASE_CANDLES * baseMs) / ms));
	const raw = await loadPages(src, instrument, { interval: base, from: start, to: end, limit, scale: baseMs / ms, estimate: (end - start) / ms }, env, onProgress);
	return aggregate(raw, ms);
}

/**
 * Что грузить страницами: интервал источника, период и потолок. `scale` — сколько итоговых
 * свечей в одной загруженной (1 — интервал свой; 1/5 — 5s из 1s): потолок, оценка и прогресс —
 * в итоговых свечах.
 */
type Plan = { interval: string; from: number; to: number; limit: number; scale: number; estimate: number };

async function loadPages(src: ChartSource, instrument: ChartInstrument, plan: Plan, env: LayerEnv, onProgress?: (loaded: number) => void): Promise<Candle[]> {
	const shown = (n: number) => Math.ceil(n * plan.scale);
	// Круглосуточные торги — число свечей известно заранее, лишний период не грузим вовсе.
	if (src.roundTheClock && plan.estimate > plan.limit) throw new ChartCapError(src, plan.limit, plan.estimate, true);
	const got = new Map<number, Candle>();
	let cursor = src.firstCursor(plan.from);
	for (let pageNo = 0; ; pageNo++) {
		throwIfAborted(env.signal);
		if (pageNo >= MAX_PAGES) throw new ChartSourceError(src, 'слишком много страниц истории');
		if (pageNo > 0) await sleep(src.pageDelayMs, env.signal);
		const page = await src.page({ group: instrument.group, symbol: instrument.symbol, interval: plan.interval, from: plan.from, to: plan.to, cursor }, env);
		for (const c of page.candles) if (c.t >= plan.from && c.t < plan.to) got.set(c.t, c);
		if (shown(got.size) > plan.limit) throw new ChartCapError(src, plan.limit, shown(got.size), false);
		onProgress?.(shown(got.size));
		if (page.next === null) break;
		if (!(page.next > cursor)) throw new ChartSourceError(src, 'страницы истории не продвигаются');
		cursor = page.next;
	}
	return [...got.values()].sort((a, b) => a.t - b.t);
}

/**
 * Свечи по возрастанию → свечи интервала `ms`, выровненные по кратным `ms` от начала эпохи:
 * открытие — первой, закрытие — последней, максимум и минимум — по всем, объём — сумма. Пустых
 * отрезков не выдумывает: нет мелких свечей — нет и итоговой.
 */
export function aggregate(list: readonly Candle[], ms: number): Candle[] {
	const out: Candle[] = [];
	let cur: Candle | null = null;
	for (const c of list) {
		const t = Math.floor(c.t / ms) * ms;
		if (cur && cur.t === t) {
			if (c.h > cur.h) cur.h = c.h;
			if (c.l < cur.l) cur.l = c.l;
			cur.c = c.c;
			cur.v += c.v;
		} else {
			cur = { t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v };
			out.push(cur);
		}
	}
	return out;
}
