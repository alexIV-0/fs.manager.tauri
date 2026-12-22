// Общее для бирж крипты: одна группа «Крипта, спот», окна истории фиксированной длины, порядок
// списка инструментов.

import { intervalMs } from '../intervals';
import { ChartSourceError, type SourceRef, num } from '../net';
import type { ChartGroup, ChartInstrumentInfo } from '../types';
import type { PageRequest } from './types';

export const SPOT_GROUP = 'spot';
export const CRYPTO_GROUPS: ChartGroup[] = [{ id: SPOT_GROUP, title: { ru: 'Крипта, спот', en: 'Crypto, spot' } }];

export function needSpotGroup(src: SourceRef, group: string): void {
	if (group !== SPOT_GROUP) throw new ChartSourceError(src, `нет группы «${group}»`);
}

/**
 * Окно истории `[start, endExclusive)` на `perPage` свечей от курсора. Окна идут встык, поэтому
 * дыр нет, даже если внутри окна свечей меньше (торгов не было, пара ещё не торговалась):
 * пустое окно не останавливает сбор, конец — по `to`.
 */
export function windowOf(req: PageRequest, perPage: number): { start: number; endExclusive: number; next: number | null } {
	const ms = intervalMs(req.interval);
	const start = req.cursor;
	const endExclusive = Math.min(req.to, start + perPage * ms);
	return { start, endExclusive, next: endExclusive >= req.to ? null : endExclusive };
}

/** Код интервала источника; неподдерживаемый — ошибка с названием источника. */
export function codeOf(src: SourceRef, codes: Readonly<Record<string, string>>, interval: string): string {
	const code = codes[interval];
	if (!code) throw new ChartSourceError(src, `интервал «${interval}» не поддерживается`);
	return code;
}

/** Инструменты по символу, без повторов. */
export function sortInstruments(list: ChartInstrumentInfo[]): ChartInstrumentInfo[] {
	const bySymbol = new Map<string, ChartInstrumentInfo>();
	for (const item of list) if (item.symbol && !bySymbol.has(item.symbol)) bySymbol.set(item.symbol, item);
	return [...bySymbol.values()].sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
}

/** Разобранный JSON-ответ или null, если это не JSON (служебные «pong» потоков). */
export function parseJson(data: string): unknown {
	try {
		return JSON.parse(data);
	} catch {
		return null;
	}
}

export function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Шаг цены из ответа источника («0.01000000» → 0.01); не число или не больше нуля — нет шага. */
export function tickOf(v: unknown): number | undefined {
	const n = num(v);
	return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Инструмент с шагом цены, если он есть. */
export function withTick(symbol: string, title: string, tick: number | undefined): ChartInstrumentInfo {
	return tick === undefined ? { symbol, title } : { symbol, title, tick };
}

/**
 * Валюты котировки, по которым слитный код (Binance, Bybit: `BTCUSDT`) делится на пару без сети.
 * Длинные — первыми: `FDUSD` раньше `USD`. Тот же список — у `{fullname}` (`names.ts`).
 */
export const QUOTES = ['FDUSD', 'USDT', 'USDC', 'USDE', 'TUSD', 'BUSD', 'USD', 'EUR', 'TRY', 'BRL', 'JPY', 'GBP', 'AUD', 'RUB', 'UAH', 'PLN', 'RON', 'ARS', 'ZAR', 'MXN', 'IDR', 'COP', 'CZK', 'DAI', 'BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'DOGE', 'TRX'];

/** «BTCUSDT» → «BTC / USDT»; не делится — код как есть. */
export function joinedPairName(symbol: string): string {
	const s = symbol.toUpperCase();
	for (const q of QUOTES) if (s.length > q.length && s.endsWith(q)) return `${s.slice(0, -q.length)} / ${q}`;
	return symbol;
}

/** «BTC-USDT» → «BTC / USDT» (Coinbase, OKX); не делится — код как есть. */
export function dashedPairName(symbol: string): string {
	const parts = symbol.split('-');
	return parts.length === 2 && parts[0] && parts[1] ? `${parts[0]} / ${parts[1]}` : symbol;
}
