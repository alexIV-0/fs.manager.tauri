// OKX, спот (проверено 2026-12-17: без ключа, CORS открыт).
//   инструменты — /api/v5/public/instruments?instType=SPOT (state live); шаг цены — `tickSz`;
//   история — /api/v5/market/history-candles: до 100 свечей, НОВЫЕ ПЕРВЫМИ; `before` и `after` —
//     границы ИСКЛЮЧИТЕЛЬНО (проверено), поэтому окно `[start, end)` = before start−1, after end;
//     лимит — 20 запросов за 2 с; ошибки — code ≠ "0" при ответе 200;
//   поток — wss://ws.okx.com:443/ws/v5/business (порт 8443 OKX 2026-12-17 объявила уходящим), канал
//     candle<бар>, пинг строкой «ping» раз в 25 с. Сделки OKX живут на другом адресе
//     (/ws/v5/public, канал trades) — пока не подключены: последняя свеча движется по kline,
//     примерно раз в полсекунды.
// Бары от 6 часов — с суффиксом `utc` (6Hutc, 1Dutc, 3Dutc…): без него OKX режет сутки по Гонконгу
// (UTC+8), а остальные источники — по UTC. 1s и 3Dutc проверены вживую 2026-12-17.

import { inOrder } from '../intervals';
import { ChartSourceError, candleOf, errorDetail, getJson } from '../net';
import type { Candle } from '../types';
import { CRYPTO_GROUPS, codeOf, dashedPairName, isRecord, needSpotGroup, parseJson, sortInstruments, tickOf, windowOf, withTick } from './common';
import type { ChartSource } from './types';

const REF = { id: 'okx', title: 'OKX' };
const API = 'https://www.okx.com/api/v5';
const WS = 'wss://ws.okx.com:443/ws/v5/business';
const PER_PAGE = 100;

const CODES: Readonly<Record<string, string>> = {
	'1s': '1s',
	'1m': '1m',
	'3m': '3m',
	'5m': '5m',
	'15m': '15m',
	'30m': '30m',
	'1h': '1H',
	'2h': '2H',
	'4h': '4H',
	'6h': '6Hutc',
	'12h': '12Hutc',
	'1d': '1Dutc',
	'3d': '3Dutc',
	'1w': '1Wutc',
	'1M': '1Mutc',
};

/** `data` ответа; code ≠ "0" — ошибка источника с его текстом. */
function dataOf(body: unknown, what: string): unknown[] {
	if (!isRecord(body)) throw new ChartSourceError(REF, `непонятный ответ на ${what}`);
	if (body.code !== '0') throw new ChartSourceError(REF, errorDetail(body) || `ошибка ${String(body.code)}`);
	if (!Array.isArray(body.data)) throw new ChartSourceError(REF, `непонятный ответ на ${what}`);
	return body.data;
}

function parseRows(rows: unknown[]): Candle[] {
	const out: Candle[] = [];
	for (const row of rows) {
		// [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]
		if (Array.isArray(row)) {
			const c = candleOf(row[0], row[1], row[2], row[3], row[4], row[5]);
			if (c) out.push(c);
		}
	}
	return out;
}

export const okx: ChartSource = {
	...REF,
	intervals: inOrder((i) => i in CODES),
	pageDelayMs: 110,
	roundTheClock: true,
	pollMs: 5_000,
	nameOf: (symbol) => dashedPairName(symbol),
	groups: async () => CRYPTO_GROUPS,
	async instruments(group, env) {
		needSpotGroup(REF, group);
		const data = dataOf(await getJson(REF, `${API}/public/instruments?instType=SPOT`, env), 'список инструментов');
		return sortInstruments(
			data
				.filter((s): s is Record<string, unknown> => isRecord(s) && s.state === 'live' && typeof s.instId === 'string')
				.map((s) => withTick(String(s.instId), `${String(s.baseCcy ?? '')} / ${String(s.quoteCcy ?? '')}`, tickOf(s.tickSz))),
		);
	},
	firstCursor: (from) => from,
	async page(req, env) {
		const bar = codeOf(REF, CODES, req.interval);
		const w = windowOf(req, PER_PAGE);
		const url = `${API}/market/history-candles?instId=${encodeURIComponent(req.symbol)}&bar=${bar}&before=${w.start - 1}&after=${w.endExclusive}&limit=${PER_PAGE}`;
		return { candles: parseRows(dataOf(await getJson(REF, url, env), 'запрос свечей')), next: w.next };
	},
	stream(symbol, interval) {
		const channel = `candle${codeOf(REF, CODES, interval)}`;
		return {
			url: WS,
			subscribe: [JSON.stringify({ op: 'subscribe', args: [{ channel, instId: symbol }] })],
			ping: { everyMs: 25_000, message: 'ping' },
			parse(data) {
				const msg = parseJson(data);
				if (!isRecord(msg) || !isRecord(msg.arg) || msg.arg.channel !== channel || msg.arg.instId !== symbol || !Array.isArray(msg.data)) return null;
				const candles = parseRows(msg.data);
				return candles.length ? { mode: 'replace', candles } : null;
			},
		};
	},
};
