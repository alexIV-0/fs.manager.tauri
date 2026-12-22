// Coinbase Exchange, спот (проверено 2026-12-17: без ключа, CORS открыт).
//   инструменты — /products (status online, торговля не выключена); шаг цены — `quote_increment`;
//   активность — /products/stats (все пары одним запросом, без ключа, CORS открыт — проверено
//     2026-12-18): числа сделок нет, `stats_24hour.volume` — объём за 24 ч в БАЗОВОЙ валюте; оборот
//     в валюте котировки — ОЦЕНКА: объём × типичная цена (high + low + last) / 3, `estimate: true`;
//     времени в ответе нет — время ответа;
//   история — /products/<id>/candles?granularity=<с>&start&end: до 300 свечей, НОВЫЕ ПЕРВЫМИ,
//     строка [время в с, low, high, open, close, volume]; `end` включительно; окно = 300 интервалов;
//   поток — wss://ws-feed.exchange.coinbase.com, канал ticker: свечей в потоке нет, каждая сделка
//     (price, last_size, time) двигает свечу своего интервала (`trades`);
//   открытие 24 ч — /products/<id>/stats: `open` (статистика за 24 ч; в `/ticker` поля нет; форма
//     проверена 2026-12-22; add-chart-title-layout, живой режим), времени ответа нет.
// Интервалы — только те, что есть у Coinbase: 1m, 5m, 15m, 1h, 6h, 1d.

import type { LayerEnv } from '../../../kit/plugin/contract';
import { inOrder } from '../intervals';
import { ChartSourceError, candleOf, getJson, num } from '../net';
import type { Candle } from '../types';
import { type ActivityMap, activityOf, cachedActivity, countOf, withActivity } from './activity';
import { CRYPTO_GROUPS, codeOf, dashedPairName, isRecord, needSpotGroup, parseJson, sortInstruments, tickOf, windowOf, withTick } from './common';
import type { ChartSource } from './types';

const REF = { id: 'coinbase', title: 'Coinbase' };
const API = 'https://api.exchange.coinbase.com';
const WS = 'wss://ws-feed.exchange.coinbase.com';
const PER_PAGE = 300;

/** Общее обозначение → granularity, с. */
const CODES: Readonly<Record<string, string>> = { '1m': '60', '5m': '300', '15m': '900', '1h': '3600', '6h': '21600', '1d': '86400' };

function iso(ms: number): string {
	return new Date(ms).toISOString();
}

/** Оценка оборота всех пар за 24 ч (один запрос; правило — в шапке файла). */
async function activity(env: LayerEnv): Promise<ActivityMap> {
	const body = await getJson(REF, `${API}/products/stats`, env);
	if (!isRecord(body)) throw new ChartSourceError(REF, 'непонятный ответ на активность торгов');
	const at = Date.now();
	const map: ActivityMap = new Map();
	for (const [id, row] of Object.entries(body)) {
		const day = isRecord(row) && isRecord(row.stats_24hour) ? row.stats_24hour : null;
		if (!day) continue;
		const volume = countOf(day.volume);
		const price = (num(day.high) + num(day.low) + num(day.last)) / 3;
		const turnover = volume !== undefined && Number.isFinite(price) && price >= 0 ? volume * price : undefined;
		const a = activityOf(undefined, turnover, at, id.split('-')[1] || undefined, true);
		if (a) map.set(id, a);
	}
	return map;
}

/** Цена сутки назад одной пары (`/products/<id>/stats`, `open` за 24 ч); времени ответа нет. */
async function ticker24h(symbol: string, env: LayerEnv): Promise<{ open24h: number; at: number } | null> {
	const body = await getJson(REF, `${API}/products/${encodeURIComponent(symbol)}/stats`, env);
	if (!isRecord(body)) return null;
	const open24h = num(body.open);
	return Number.isFinite(open24h) && open24h > 0 ? { open24h, at: 0 } : null;
}

function parseCandles(body: unknown): Candle[] {
	if (!Array.isArray(body)) throw new ChartSourceError(REF, 'непонятный ответ на запрос свечей');
	const out: Candle[] = [];
	for (const row of body) {
		if (!Array.isArray(row)) continue;
		// [time, low, high, open, close, volume]
		const c = candleOf(num(row[0]) * 1000, row[3], row[2], row[1], row[4], row[5]);
		if (c) out.push(c);
	}
	return out;
}

export const coinbase: ChartSource = {
	...REF,
	intervals: inOrder((i) => i in CODES),
	// Публичный лимит — около 10 запросов в секунду.
	pageDelayMs: 120,
	roundTheClock: true,
	pollMs: 5_000,
	nameOf: (symbol) => dashedPairName(symbol),
	ticker24h,
	groups: async () => CRYPTO_GROUPS,
	async instruments(group, env) {
		needSpotGroup(REF, group);
		const list = (async () => {
			const body = await getJson(REF, `${API}/products`, env);
			if (!Array.isArray(body)) throw new ChartSourceError(REF, 'непонятный ответ на список инструментов');
			return sortInstruments(
				body
					.filter((p): p is Record<string, unknown> => isRecord(p) && p.status === 'online' && p.trading_disabled !== true && typeof p.id === 'string')
					.map((p) => withTick(String(p.id), `${String(p.base_currency ?? '')} / ${String(p.quote_currency ?? '')}`, tickOf(p.quote_increment))),
			);
		})();
		return withActivity(REF, env, list, cachedActivity(`${REF.id}:${group}`, () => activity(env)));
	},
	firstCursor: (from) => from,
	async page(req, env) {
		const granularity = codeOf(REF, CODES, req.interval);
		const w = windowOf(req, PER_PAGE);
		// Время Coinbase — целые секунды; `end` включительно: последняя целая секунда до конца окна.
		const start = Math.ceil(w.start / 1000) * 1000;
		const end = Math.max(start, Math.floor((w.endExclusive - 1) / 1000) * 1000);
		const url = `${API}/products/${encodeURIComponent(req.symbol)}/candles?granularity=${granularity}&start=${iso(start)}&end=${iso(end)}`;
		return { candles: parseCandles(await getJson(REF, url, env)), next: w.next };
	},
	stream(symbol, interval) {
		// Интервал потоку не нужен (свечу по сделкам собирает лента), но чужой — та же ошибка, что у истории.
		codeOf(REF, CODES, interval);
		return {
			url: WS,
			subscribe: [JSON.stringify({ type: 'subscribe', product_ids: [symbol], channels: ['ticker'] })],
			parse(data) {
				const msg = parseJson(data);
				if (!isRecord(msg) || msg.type !== 'ticker' || msg.product_id !== symbol) return null;
				const p = num(msg.price);
				const t = typeof msg.time === 'string' ? Date.parse(msg.time) : NaN;
				if (!Number.isFinite(p) || !(p > 0) || !Number.isFinite(t)) return null;
				const q = num(msg.last_size);
				return { mode: 'trades', trades: [{ t, p, q: Number.isFinite(q) ? q : 0 }] };
			},
		};
	},
};
