// Сеть хозяина для источников (design Р9): запрос через `env.fetch`, ошибки — с названием
// источника, паузы между страницами с отменой по `env.signal`.

import type { LayerEnv, LocalText } from '../../kit/plugin/contract';
import type { Candle } from './types';

/** Чем источник называет себя в ошибках. */
export type SourceRef = { id: string; title: LocalText };

/** Название источника для сообщения (сообщения — по-русски). */
export function sourceName(src: SourceRef): string {
	return typeof src.title === 'string' ? src.title : src.title.ru;
}

/** Ошибка источника: сообщение начинается с его названия, `source` — id. */
export class ChartSourceError extends Error {
	readonly source: string;
	constructor(src: SourceRef, text: string) {
		super(`${sourceName(src)}: ${text}`);
		this.name = 'ChartSourceError';
		this.source = src.id;
	}
}

/**
 * Период больше потолка свечей. Узнаётся по `name === 'ChartCapError'` или
 * `code === 'too-many-candles'`: хозяин предлагает интервал крупнее.
 */
export class ChartCapError extends Error {
	readonly code = 'too-many-candles';
	readonly source: string;
	readonly limit: number;
	/** Сколько свечей вышло бы (оценка до загрузки или сколько уже пришло). */
	readonly count: number;
	constructor(src: SourceRef, limit: number, count: number, estimated: boolean) {
		super(
			`${sourceName(src)}: в периоде ${estimated ? 'около ' : 'больше '}${groupDigits(count)} свечей, а можно не больше ${groupDigits(limit)}. ` +
				'Возьмите интервал крупнее или период короче.',
		);
		this.name = 'ChartCapError';
		this.source = src.id;
		this.limit = limit;
		this.count = count;
	}
}

function groupDigits(n: number): string {
	return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Отмена хозяином (`env.signal`). */
export function throwIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) {
		const e = new Error('График: загрузка отменена');
		e.name = 'AbortError';
		throw e;
	}
}

/** Пауза между страницами; отмена хозяина прерывает её. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener?.('abort', onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			try {
				throwIfAborted(signal);
			} catch (e) {
				reject(e);
			}
		};
		signal?.addEventListener?.('abort', onAbort, { once: true });
	});
}

function statusText(status: number): string {
	if (!status) return 'нет связи';
	if (status === 429 || status === 418) return `слишком много запросов (${status}), повторите позже`;
	if (status === 451 || status === 403) return `недоступен из этой страны или сети (${status})`;
	if (status === 404) return 'не найдено (404)';
	if (status >= 500) return `сбой на стороне источника (${status})`;
	return `ответ ${status}`;
}

/** Текст ошибки из тела ответа: у бирж это `msg`, `message`, `retMsg` или `error`. */
export function errorDetail(body: unknown): string {
	if (!body || typeof body !== 'object') return '';
	const b = body as Record<string, unknown>;
	for (const key of ['msg', 'message', 'retMsg', 'error']) {
		const v = b[key];
		if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 200);
	}
	return '';
}

/** GET → JSON через сеть хозяина. Любая неудача — `ChartSourceError` с названием источника. */
export async function getJson(src: SourceRef, url: string, env: LayerEnv): Promise<unknown> {
	throwIfAborted(env.signal);
	let res: Awaited<ReturnType<LayerEnv['fetch']>>;
	try {
		res = await env.fetch(url);
	} catch (e) {
		throw new ChartSourceError(src, `нет связи (${e instanceof Error ? e.message : String(e)})`);
	}
	let text = '';
	try {
		text = await res.text();
	} catch {
		// тело не прочиталось — решаем по статусу
	}
	let body: unknown;
	let parsed = false;
	try {
		body = JSON.parse(text);
		parsed = true;
	} catch {
		// не JSON — ниже
	}
	if (!res.ok) {
		const detail = parsed ? errorDetail(body) : '';
		throw new ChartSourceError(src, `${statusText(res.status)}${detail ? ` — ${detail}` : ''}`);
	}
	if (!parsed) throw new ChartSourceError(src, 'непонятный ответ (не JSON)');
	return body;
}

/** Число из ответа: число или строка с числом; иначе NaN. */
export function num(v: unknown): number {
	if (typeof v === 'number') return v;
	if (typeof v === 'string' && v.trim() !== '') return Number(v);
	return NaN;
}

/** Свеча из пяти цен и объёма; кривая (не числа, h < l) — null. */
export function candleOf(t: unknown, o: unknown, h: unknown, l: unknown, c: unknown, v: unknown): Candle | null {
	const out = { t: num(t), o: num(o), h: num(h), l: num(l), c: num(c), v: num(v) };
	if (!Number.isFinite(out.t) || !Number.isFinite(out.o) || !Number.isFinite(out.h) || !Number.isFinite(out.l) || !Number.isFinite(out.c)) return null;
	if (!Number.isFinite(out.v)) out.v = 0;
	if (out.h < out.l) return null;
	return out;
}

/** Свечи по возрастанию времени без повторов (при повторе — последняя пришедшая). */
export function stitch(candles: Iterable<Candle>): Candle[] {
	const byTime = new Map<number, Candle>();
	for (const c of candles) byTime.set(c.t, c);
	return [...byTime.values()].sort((a, b) => a.t - b.t);
}
