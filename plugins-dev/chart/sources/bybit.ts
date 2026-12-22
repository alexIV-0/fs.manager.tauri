// Bybit, спот (проверено 2026-12-17: без ключа, CORS открыт).
//   инструменты — /v5/market/instruments-info?category=spot (status Trading; курсор страниц —
//     nextPageCursor, у спота обычно пуст); шаг цены — `priceFilter.tickSize`;
//   активность — /v5/market/tickers?category=spot (все пары одним запросом): `turnover24h` — оборот
//     за 24 ч в валюте котировки, числа сделок нет; `time` ответа — когда снято (2026-12-18);
//   история — /v5/market/kline: до 1000 свечей, НОВЫЕ ПЕРВЫМИ, из `[start, end]` — самые поздние,
//     поэтому окно ровно 1000 интервалов; ошибки — retCode ≠ 0 при ответе 200;
//   поток — wss://stream.bybit.com/v5/public/spot, темы kline.<код>.<символ> (главная; `timestamp` —
//     время последней учтённой сделки) и publicTrade.<символ> (сделки: data — список с p, v, T),
//     одна подписка на обе; пинг раз в 20 с;
//   открытие 24 ч — /v5/market/tickers?category=spot&symbol=…: `prevPrice24h`, `time` ответа (форма
//     проверена 2026-12-22; add-chart-title-layout, живой режим).

import type { LayerEnv } from '../../../kit/plugin/contract';
import { inOrder } from '../intervals';
import { ChartSourceError, candleOf, errorDetail, getJson, num } from '../net';
import type { Candle, ChartInstrumentInfo } from '../types';
import { type ActivityMap, activityOf, cachedActivity, countOf, timeOf, withActivity } from './activity';
import { CRYPTO_GROUPS, codeOf, isRecord, joinedPairName, needSpotGroup, parseJson, sortInstruments, tickOf, windowOf, withTick } from './common';
import type { ChartSource, StreamCandle, Trade } from './types';

const REF = { id: 'bybit', title: 'Bybit' };
const API = 'https://api.bybit.com/v5';
const WS = 'wss://stream.bybit.com/v5/public/spot';
const PER_PAGE = 1000;

const CODES: Readonly<Record<string, string>> = {
	'1m': '1',
	'3m': '3',
	'5m': '5',
	'15m': '15',
	'30m': '30',
	'1h': '60',
	'2h': '120',
	'4h': '240',
	'6h': '360',
	'12h': '720',
	'1d': 'D',
	'1w': 'W',
	'1M': 'M',
};

/** `result` ответа; retCode ≠ 0 — ошибка источника с его текстом. */
function resultOf(body: unknown, what: string): Record<string, unknown> {
	if (!isRecord(body)) throw new ChartSourceError(REF, `непонятный ответ на ${what}`);
	if (body.retCode !== 0) throw new ChartSourceError(REF, errorDetail(body) || `ошибка ${String(body.retCode)}`);
	if (!isRecord(body.result)) throw new ChartSourceError(REF, `непонятный ответ на ${what}`);
	return body.result;
}

/** Оборот всех пар за 24 ч (один запрос). */
async function activity(env: LayerEnv): Promise<ActivityMap> {
	const body = await getJson(REF, `${API}/market/tickers?category=spot`, env);
	const result = resultOf(body, 'активность торгов');
	if (!Array.isArray(result.list)) throw new ChartSourceError(REF, 'непонятный ответ на активность торгов');
	const at = timeOf(isRecord(body) ? body.time : undefined, Date.now());
	const map: ActivityMap = new Map();
	for (const r of result.list) {
		if (!isRecord(r) || typeof r.symbol !== 'string') continue;
		const a = activityOf(undefined, countOf(r.turnover24h), at);
		if (a) map.set(r.symbol, a);
	}
	return map;
}

/** Цена сутки назад одной пары (`market/tickers`, `prevPrice24h`) и время ответа биржи (`time`). */
async function ticker24h(symbol: string, env: LayerEnv): Promise<{ open24h: number; at: number } | null> {
	const body = await getJson(REF, `${API}/market/tickers?category=spot&symbol=${encodeURIComponent(symbol)}`, env);
	const result = resultOf(body, 'открытие 24 ч');
	const row = Array.isArray(result.list) ? result.list.find((x) => isRecord(x) && x.symbol === symbol) : null;
	const open24h = row ? num(row.prevPrice24h) : NaN;
	const at = isRecord(body) ? num(body.time) : NaN;
	return Number.isFinite(open24h) && open24h > 0 ? { open24h, at: Number.isFinite(at) ? at : 0 } : null;
}

function parseRows(rows: unknown): Candle[] {
	const out: Candle[] = [];
	if (!Array.isArray(rows)) return out;
	for (const row of rows) {
		// [start, open, high, low, close, volume, turnover]
		if (Array.isArray(row)) {
			const c = candleOf(row[0], row[1], row[2], row[3], row[4], row[5]);
			if (c) out.push(c);
		}
	}
	return out;
}

export const bybit: ChartSource = {
	...REF,
	intervals: inOrder((i) => i in CODES),
	pageDelayMs: 0,
	roundTheClock: true,
	pollMs: 5_000,
	nameOf: (symbol) => joinedPairName(symbol),
	ticker24h,
	groups: async () => CRYPTO_GROUPS,
	async instruments(group, env) {
		needSpotGroup(REF, group);
		const quotes = new Map<string, string>();
		const list = (async (): Promise<ChartInstrumentInfo[]> => {
			const out: ChartInstrumentInfo[] = [];
			let cursor = '';
			for (let pageNo = 0; pageNo < 20; pageNo++) {
				const url = `${API}/market/instruments-info?category=spot${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
				const result = resultOf(await getJson(REF, url, env), 'список инструментов');
				const list = Array.isArray(result.list) ? result.list : [];
				for (const s of list) {
					if (isRecord(s) && s.status === 'Trading' && typeof s.symbol === 'string') {
						if (typeof s.quoteCoin === 'string' && s.quoteCoin) quotes.set(s.symbol, s.quoteCoin);
						out.push(withTick(s.symbol, `${String(s.baseCoin ?? '')} / ${String(s.quoteCoin ?? '')}`, isRecord(s.priceFilter) ? tickOf(s.priceFilter.tickSize) : undefined));
					}
				}
				cursor = typeof result.nextPageCursor === 'string' ? result.nextPageCursor : '';
				if (!cursor) break;
			}
			return sortInstruments(out);
		})();
		return withActivity(REF, env, list, cachedActivity(`${REF.id}:${group}`, () => activity(env)), (s) => quotes.get(s));
	},
	firstCursor: (from) => from,
	async page(req, env) {
		const code = codeOf(REF, CODES, req.interval);
		const w = windowOf(req, PER_PAGE);
		const url = `${API}/market/kline?category=spot&symbol=${encodeURIComponent(req.symbol)}&interval=${code}&start=${w.start}&end=${w.endExclusive - 1}&limit=${PER_PAGE}`;
		const result = resultOf(await getJson(REF, url, env), 'запрос свечей');
		return { candles: parseRows(result.list), next: w.next };
	},
	stream(symbol, interval) {
		const topic = `kline.${codeOf(REF, CODES, interval)}.${symbol}`;
		const trades = `publicTrade.${symbol}`;
		return {
			url: WS,
			subscribe: [JSON.stringify({ op: 'subscribe', args: [topic, trades] })],
			ping: { everyMs: 20_000, message: JSON.stringify({ op: 'ping' }) },
			parse(data) {
				const msg = parseJson(data);
				if (!isRecord(msg) || !Array.isArray(msg.data)) return null;
				if (msg.topic === topic) {
					const candles: StreamCandle[] = [];
					for (const k of msg.data) {
						if (!isRecord(k)) continue;
						const c = candleOf(k.start, k.open, k.high, k.low, k.close, k.volume);
						if (!c) continue;
						const asOf = num(k.timestamp);
						candles.push(Number.isFinite(asOf) ? { ...c, asOf } : c);
					}
					return candles.length ? { mode: 'replace', candles } : null;
				}
				if (msg.topic === trades) {
					const list: Trade[] = [];
					for (const x of msg.data) {
						if (!isRecord(x)) continue;
						const trade = { t: num(x.T), p: num(x.p), q: num(x.v) };
						if (Number.isFinite(trade.t) && Number.isFinite(trade.p) && trade.p > 0 && Number.isFinite(trade.q)) list.push(trade);
					}
					return list.length ? { mode: 'trades', trades: list } : null;
				}
				return null;
			},
		};
	},
};
