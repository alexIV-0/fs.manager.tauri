// Binance, спот (проверено 2026-12-17: без ключа, CORS открыт).
//   инструменты — /api/v3/exchangeInfo (только спот и TRADING: сервер отфильтрует, мы — ещё раз);
//   история — /api/v3/klines, до 1000 свечей по возрастанию; окно = 1000 интервалов;
//   поток — wss://stream.binance.com:9443/ws/<символ>@kline_<интервал>, свеча целиком.
// Коды интервалов Binance совпадают с общими обозначениями.

import { ChartSourceError, candleOf, getJson } from '../net';
import type { Candle } from '../types';
import { CRYPTO_GROUPS, codeOf, isRecord, needSpotGroup, parseJson, sortInstruments, windowOf } from './common';
import type { ChartSource } from './types';

const REF = { id: 'binance', title: 'Binance' };
const API = 'https://api.binance.com/api/v3';
const WS = 'wss://stream.binance.com:9443/ws';
const PER_PAGE = 1000;

const CODES: Readonly<Record<string, string>> = Object.fromEntries(
	['1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M'].map((i) => [i, i]),
);

function parseKlines(body: unknown): Candle[] {
	if (!Array.isArray(body)) throw new ChartSourceError(REF, 'непонятный ответ на запрос свечей');
	const out: Candle[] = [];
	for (const row of body) {
		if (!Array.isArray(row)) continue;
		const c = candleOf(row[0], row[1], row[2], row[3], row[4], row[5]);
		if (c) out.push(c);
	}
	return out;
}

export const binance: ChartSource = {
	...REF,
	intervals: Object.keys(CODES),
	pageDelayMs: 0,
	roundTheClock: true,
	pollMs: 5_000,
	groups: async () => CRYPTO_GROUPS,
	async instruments(group, env) {
		needSpotGroup(REF, group);
		const body = await getJson(REF, `${API}/exchangeInfo?permissions=SPOT&symbolStatus=TRADING&showPermissionSets=false`, env);
		const symbols = isRecord(body) && Array.isArray(body.symbols) ? body.symbols : null;
		if (!symbols) throw new ChartSourceError(REF, 'непонятный ответ на список инструментов');
		return sortInstruments(
			symbols
				.filter((s): s is Record<string, unknown> => isRecord(s) && s.status === 'TRADING' && s.isSpotTradingAllowed !== false && typeof s.symbol === 'string')
				.map((s) => ({ symbol: String(s.symbol), title: `${String(s.baseAsset ?? '')} / ${String(s.quoteAsset ?? '')}` })),
		);
	},
	firstCursor: (from) => from,
	async page(req, env) {
		const code = codeOf(REF, CODES, req.interval);
		const w = windowOf(req, PER_PAGE);
		const url = `${API}/klines?symbol=${encodeURIComponent(req.symbol)}&interval=${code}&startTime=${w.start}&endTime=${w.endExclusive - 1}&limit=${PER_PAGE}`;
		return { candles: parseKlines(await getJson(REF, url, env)), next: w.next };
	},
	stream(symbol, interval) {
		const code = codeOf(REF, CODES, interval);
		return {
			url: `${WS}/${symbol.toLowerCase()}@kline_${code}`,
			subscribe: [],
			parse(data) {
				const msg = parseJson(data);
				if (!isRecord(msg) || msg.e !== 'kline' || !isRecord(msg.k) || msg.s !== symbol) return null;
				const k = msg.k;
				const c = candleOf(k.t, k.o, k.h, k.l, k.c, k.v);
				return c ? { mode: 'replace', candles: [c] } : null;
			},
		};
	},
};
