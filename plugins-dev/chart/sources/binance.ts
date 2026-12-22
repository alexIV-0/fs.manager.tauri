// Binance, спот (проверено 2026-12-17: без ключа, CORS открыт).
//   инструменты — /api/v3/exchangeInfo (только спот и TRADING: сервер отфильтрует, мы — ещё раз);
//     шаг цены — фильтр PRICE_FILTER, `tickSize`;
//   активность — /api/v3/ticker/24hr?type=MINI (все пары одним запросом, вес 80 из 6000 в минуту,
//     около 1 МБ; FULL вдвое тяжелее): `count` — сделок за 24 ч, `quoteVolume` — оборот в валюте
//     котировки, `closeTime` — когда снято; проверено вживую 2026-12-18;
//   история — /api/v3/klines, до 1000 свечей по возрастанию; окно = 1000 интервалов;
//   поток — одно соединение на два потока: wss://stream.binance.com:9443/stream?streams=
//     <символ>@kline_<интервал>/<символ>@aggTrade, сообщения `{ stream, data }`. Kline приходит
//     раз в 2 с (1s — раз в секунду) и главная: `k.L` — номер последней учтённой сделки; сделки
//     (aggTrade: p, q, T, `l` — номер последней сделки пачки) двигают свечу между kline.
// Коды интервалов Binance совпадают с общими обозначениями. 5s, 10s, 15s, 30s у Binance нет — их
// собирает плагин из 1s (`derived`: история — из 1s-свечей, поток — kline_1s и сделки).

import type { LayerEnv } from '../../../kit/plugin/contract';
import { inOrder } from '../intervals';
import { ChartSourceError, candleOf, getJson, num } from '../net';
import type { Candle, ChartInstrumentInfo } from '../types';
import { type ActivityMap, activityOf, cachedActivity, countOf, timeOf, withActivity } from './activity';
import { CRYPTO_GROUPS, codeOf, isRecord, joinedPairName, needSpotGroup, parseJson, sortInstruments, tickOf, windowOf, withTick } from './common';
import type { ChartSource, StreamCandle, Trade } from './types';

const REF = { id: 'binance', title: 'Binance' };
const API = 'https://api.binance.com/api/v3';
const WS = 'wss://stream.binance.com:9443/stream';
const PER_PAGE = 1000;

const CODES: Readonly<Record<string, string>> = Object.fromEntries(
	['1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M'].map((i) => [i, i]),
);
/** Секунды, которых у Binance нет: собираются из 1s. */
const DERIVED: Readonly<Record<string, string>> = { '5s': '1s', '10s': '1s', '15s': '1s', '30s': '1s' };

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

/** Активность всех пар за 24 ч (один запрос). */
async function activity(env: LayerEnv): Promise<ActivityMap> {
	const body = await getJson(REF, `${API}/ticker/24hr?type=MINI`, env);
	if (!Array.isArray(body)) throw new ChartSourceError(REF, 'непонятный ответ на активность торгов');
	const now = Date.now();
	const map: ActivityMap = new Map();
	for (const r of body) {
		if (!isRecord(r) || typeof r.symbol !== 'string') continue;
		const a = activityOf(countOf(r.count), countOf(r.quoteVolume), timeOf(r.closeTime, now));
		if (a) map.set(r.symbol, a);
	}
	return map;
}

/** Открытие скользящих 24 ч одной пары (`ticker/24hr`, `openPrice`) и время ответа биржи (`closeTime`). */
async function ticker24h(symbol: string, env: LayerEnv): Promise<{ open24h: number; at: number } | null> {
	const body = await getJson(REF, `${API}/ticker/24hr?symbol=${encodeURIComponent(symbol)}`, env);
	if (!isRecord(body)) return null;
	const open24h = num(body.openPrice);
	const at = num(body.closeTime);
	return Number.isFinite(open24h) && open24h > 0 ? { open24h, at: Number.isFinite(at) ? at : 0 } : null;
}

/** Шаг цены символа из `filters` (PRICE_FILTER.tickSize). */
function priceTick(filters: unknown): number | undefined {
	if (!Array.isArray(filters)) return undefined;
	const f = filters.find((x) => isRecord(x) && x.filterType === 'PRICE_FILTER');
	return isRecord(f) ? tickOf(f.tickSize) : undefined;
}

export const binance: ChartSource = {
	...REF,
	intervals: inOrder((i) => i in CODES || i in DERIVED),
	derived: DERIVED,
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
			const body = await getJson(REF, `${API}/exchangeInfo?permissions=SPOT&symbolStatus=TRADING&showPermissionSets=false`, env);
			const symbols = isRecord(body) && Array.isArray(body.symbols) ? body.symbols : null;
			if (!symbols) throw new ChartSourceError(REF, 'непонятный ответ на список инструментов');
			return sortInstruments(
				symbols
					.filter((s): s is Record<string, unknown> => isRecord(s) && s.status === 'TRADING' && s.isSpotTradingAllowed !== false && typeof s.symbol === 'string')
					.map((s) => {
						if (typeof s.quoteAsset === 'string' && s.quoteAsset) quotes.set(String(s.symbol), s.quoteAsset);
						return withTick(String(s.symbol), `${String(s.baseAsset ?? '')} / ${String(s.quoteAsset ?? '')}`, priceTick(s.filters));
					}),
			);
		})();
		return withActivity(REF, env, list, cachedActivity(`${REF.id}:${group}`, () => activity(env)), (s) => quotes.get(s));
	},
	firstCursor: (from) => from,
	async page(req, env) {
		const code = codeOf(REF, CODES, req.interval);
		const w = windowOf(req, PER_PAGE);
		const url = `${API}/klines?symbol=${encodeURIComponent(req.symbol)}&interval=${code}&startTime=${w.start}&endTime=${w.endExclusive - 1}&limit=${PER_PAGE}`;
		return { candles: parseKlines(await getJson(REF, url, env)), next: w.next };
	},
	stream(symbol, interval) {
		// 5s–30s: поток 1s, свечу своего интервала из него собирает лента.
		const code = codeOf(REF, CODES, DERIVED[interval] ?? interval);
		const lower = symbol.toLowerCase();
		return {
			url: `${WS}?streams=${lower}@kline_${code}/${lower}@aggTrade`,
			subscribe: [],
			parse(data) {
				const msg = parseJson(data);
				// Сборный поток кладёт событие в `data`; одиночный — нет.
				const ev = isRecord(msg) && isRecord(msg.data) ? msg.data : msg;
				if (!isRecord(ev) || ev.s !== symbol) return null;
				if (ev.e === 'kline' && isRecord(ev.k) && ev.k.i === code) {
					const k = ev.k;
					const c = candleOf(k.t, k.o, k.h, k.l, k.c, k.v);
					if (!c) return null;
					const candle: StreamCandle = { ...c };
					const lastId = num(k.L);
					const asOf = num(ev.E);
					if (Number.isFinite(lastId)) candle.lastId = lastId;
					if (Number.isFinite(asOf)) candle.asOf = asOf;
					return { mode: 'replace', candles: [candle] };
				}
				if (ev.e === 'aggTrade') {
					const trade: Trade = { t: num(ev.T), p: num(ev.p), q: num(ev.q) };
					const id = num(ev.l);
					if (Number.isFinite(id)) trade.id = id;
					return Number.isFinite(trade.t) && Number.isFinite(trade.p) && trade.p > 0 && Number.isFinite(trade.q) ? { mode: 'trades', trades: [trade] } : null;
				}
				return null;
			},
		};
	},
};
