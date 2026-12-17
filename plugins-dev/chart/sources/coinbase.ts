// Coinbase Exchange, спот (проверено 2026-12-17: без ключа, CORS открыт).
//   инструменты — /products (status online, торговля не выключена);
//   история — /products/<id>/candles?granularity=<с>&start&end: до 300 свечей, НОВЫЕ ПЕРВЫМИ,
//     строка [время в с, low, high, open, close, volume]; `end` включительно; окно = 300 интервалов;
//   поток — wss://ws-feed.exchange.coinbase.com, канал ticker: свечей в потоке нет, сделки
//     вливаются в свечу своего интервала (`merge`).
// Интервалы — только те, что есть у Coinbase: 1m, 5m, 15m, 1h, 6h, 1d.

import { ChartSourceError, candleOf, getJson, num } from '../net';
import type { Candle } from '../types';
import { CRYPTO_GROUPS, codeOf, isRecord, needSpotGroup, parseJson, sortInstruments, windowOf } from './common';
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
	intervals: Object.keys(CODES),
	// Публичный лимит — около 10 запросов в секунду.
	pageDelayMs: 120,
	roundTheClock: true,
	pollMs: 5_000,
	groups: async () => CRYPTO_GROUPS,
	async instruments(group, env) {
		needSpotGroup(REF, group);
		const body = await getJson(REF, `${API}/products`, env);
		if (!Array.isArray(body)) throw new ChartSourceError(REF, 'непонятный ответ на список инструментов');
		return sortInstruments(
			body
				.filter((p): p is Record<string, unknown> => isRecord(p) && p.status === 'online' && p.trading_disabled !== true && typeof p.id === 'string')
				.map((p) => ({ symbol: String(p.id), title: `${String(p.base_currency ?? '')} / ${String(p.quote_currency ?? '')}` })),
		);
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
		const stepMs = Number(codeOf(REF, CODES, interval)) * 1000;
		return {
			url: WS,
			subscribe: [JSON.stringify({ type: 'subscribe', product_ids: [symbol], channels: ['ticker'] })],
			parse(data) {
				const msg = parseJson(data);
				if (!isRecord(msg) || msg.type !== 'ticker' || msg.product_id !== symbol) return null;
				const price = num(msg.price);
				const at = typeof msg.time === 'string' ? Date.parse(msg.time) : NaN;
				if (!Number.isFinite(price) || !Number.isFinite(at)) return null;
				const t = Math.floor(at / stepMs) * stepMs;
				const size = num(msg.last_size);
				return { mode: 'merge', candles: [{ t, o: price, h: price, l: price, c: price, v: Number.isFinite(size) ? size : 0 }] };
			},
		};
	},
};
