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

/** Страниц одного периода не больше этого — страж от источника, который не двигает курсор. */
const MAX_PAGES = 2000;

/** Справочник источников для первой ступени каскада. */
export const sources: ChartSourceInfo[] = SOURCES.map(({ id, title, delayMinutes, intervals }) => ({
	id,
	title,
	...(delayMinutes ? { delayMinutes } : {}),
	intervals: [...intervals],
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
	// Круглосуточные торги — число свечей известно заранее, лишний период не грузим вовсе.
	if (src.roundTheClock) {
		const estimate = Math.ceil((to - from) / intervalMs(instrument.interval));
		if (estimate > MAX_CANDLES) throw new ChartCapError(src, MAX_CANDLES, estimate, true);
	}
	const got = new Map<number, Candle>();
	let cursor = src.firstCursor(from);
	for (let pageNo = 0; ; pageNo++) {
		throwIfAborted(env.signal);
		if (pageNo >= MAX_PAGES) throw new ChartSourceError(src, 'слишком много страниц истории');
		if (pageNo > 0) await sleep(src.pageDelayMs, env.signal);
		const page = await src.page({ group: instrument.group, symbol: instrument.symbol, interval: instrument.interval, from, to, cursor }, env);
		for (const c of page.candles) if (c.t >= from && c.t < to) got.set(c.t, c);
		if (got.size > MAX_CANDLES) throw new ChartCapError(src, MAX_CANDLES, got.size, false);
		onProgress?.(got.size);
		if (page.next === null) break;
		if (!(page.next > cursor)) throw new ChartSourceError(src, 'страницы истории не продвигаются');
		cursor = page.next;
	}
	return [...got.values()].sort((a, b) => a.t - b.t);
}
