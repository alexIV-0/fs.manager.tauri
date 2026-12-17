// Живой режим (design Р8): история последних свечей, затем поток источника через `env.openSocket`
// или опрос через `env.fetch`. Соединение оборвалось — переподключение с паузой и догрузка
// пропущенного; на кадре ошибки нет, пока есть что рисовать.

import type { LayerEnv } from '../../kit/plugin/contract';
import { loadCandles } from './data';
import { intervalMs } from './intervals';
import { sourceName } from './net';
import type { ChartSource, StreamUpdate } from './sources/types';
import type { Candle, ChartInstrument } from './types';

/** Паузы перед переподключением, мс; дальше — последняя. */
export const RECONNECT_DELAYS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000];
/** Свечей истории при старте (больше самого широкого окна стиля). */
const HISTORY = 300;
/** Сколько свечей держать в памяти. */
const KEEP = 600;

export type FeedState = 'loading' | 'live' | 'error';

type Timer = ReturnType<typeof setTimeout>;

function message(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

/** Индекс свечи с временем `t` в списке по возрастанию; нет — `-(место вставки) - 1`. */
function search(list: Candle[], t: number): number {
	let lo = 0;
	let hi = list.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const x = list[mid].t;
		if (x === t) return mid;
		if (x < t) lo = mid + 1;
		else hi = mid - 1;
	}
	return -lo - 1;
}

export class LiveFeed {
	/** Последние свечи по возрастанию времени. */
	readonly candles: Candle[] = [];
	state: FeedState = 'loading';
	/** Текст ошибки, пока данных нет. */
	error = '';
	/** Сколько раз открывалось соединение — для проверки «стиль не открывает второе». */
	sockets = 0;

	private socket: WebSocket | null = null;
	private ping: ReturnType<typeof setInterval> | null = null;
	private timers = new Set<Timer>();
	private attempt = 0;
	private opened = false;
	private disposed = false;

	constructor(
		private readonly src: ChartSource,
		private readonly inst: ChartInstrument,
		private readonly env: LayerEnv,
	) {}

	/** История, затем поток или опрос. Ошибки не бросает: они — в `state`/`error` и в журнале. */
	async start(): Promise<void> {
		await this.backfill();
		if (!this.disposed) this.connect();
	}

	dispose(): void {
		this.disposed = true;
		for (const t of this.timers) clearTimeout(t);
		this.timers.clear();
		this.dropSocket();
	}

	/** Влить обновление: `replace` — свеча целиком, `merge` — сделка в свечу своего интервала. */
	apply(update: StreamUpdate): void {
		const list = this.candles;
		for (const c of update.candles) {
			const at = search(list, c.t);
			if (at >= 0) {
				const x = list[at];
				list[at] = update.mode === 'merge' ? { t: x.t, o: x.o, h: Math.max(x.h, c.h), l: Math.min(x.l, c.l), c: c.c, v: x.v + c.v } : { ...c };
			} else if (update.mode === 'replace' || -at - 1 === list.length) {
				// Сделка в прошлую, уже закрытую свечу, которой нет, — опоздавшая, её пропускаем.
				list.splice(-at - 1, 0, { ...c });
			}
		}
		if (list.length > KEEP) list.splice(0, list.length - KEEP);
		if (list.length) {
			this.state = 'live';
			this.error = '';
		}
	}

	private schedule(fn: () => void, ms: number): void {
		const timer: Timer = setTimeout(() => {
			this.timers.delete(timer);
			if (!this.disposed) fn();
		}, ms);
		this.timers.add(timer);
	}

	/** Догрузить с последней свечи (или историю целиком) до «сейчас». */
	private async backfill(): Promise<void> {
		const ms = intervalMs(this.inst.interval);
		const now = Date.now();
		const last = this.candles[this.candles.length - 1];
		const from = Math.max(last ? last.t : 0, now - HISTORY * ms);
		try {
			const got = await loadCandles(this.inst, from, now + ms, this.env);
			if (this.disposed) return;
			this.apply({ mode: 'replace', candles: got });
			if (!this.candles.length) this.state = 'live';
		} catch (e) {
			if (this.disposed) return;
			if (!this.candles.length) {
				this.state = 'error';
				this.error = message(e);
			}
			this.env.log('warn', message(e));
		}
	}

	private connect(): void {
		const spec = this.env.openSocket && this.src.stream ? this.src.stream(this.inst.symbol, this.inst.interval) : null;
		if (!spec || !this.env.openSocket) {
			this.schedule(() => void this.poll(), this.src.pollMs);
			return;
		}
		let ws: WebSocket;
		try {
			ws = this.env.openSocket(spec.url);
		} catch (e) {
			this.lost(message(e));
			return;
		}
		this.socket = ws;
		this.sockets++;
		ws.onopen = () => {
			if (this.socket !== ws) return;
			const again = this.opened || this.state === 'error';
			this.opened = true;
			this.attempt = 0;
			for (const m of spec.subscribe) ws.send(m);
			if (spec.ping) {
				const { everyMs, message: text } = spec.ping;
				this.ping = setInterval(() => {
					try {
						ws.send(text);
					} catch {
						// закрытое соединение поймает onclose
					}
				}, everyMs);
			}
			// После обрыва — догрузить пропущенные свечи.
			if (again) void this.backfill();
		};
		ws.onmessage = (ev: MessageEvent) => {
			if (this.socket !== ws || typeof ev.data !== 'string') return;
			const update = spec.parse(ev.data);
			if (update) this.apply(update);
		};
		ws.onclose = () => {
			if (this.socket === ws) this.lost('');
		};
		// За ошибкой соединения всегда следует close.
		ws.onerror = () => {};
	}

	private dropSocket(): void {
		if (this.ping !== null) clearInterval(this.ping);
		this.ping = null;
		const ws = this.socket;
		this.socket = null;
		if (!ws) return;
		ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
		try {
			ws.close();
		} catch {
			// уже закрыто
		}
	}

	private lost(reason: string): void {
		this.dropSocket();
		if (this.disposed) return;
		const delay = RECONNECT_DELAYS[Math.min(this.attempt, RECONNECT_DELAYS.length - 1)];
		if (this.attempt === 0) this.env.log('warn', `${sourceName(this.src)}: поток прервался${reason ? ` (${reason})` : ''}, переподключение через ${delay / 1000} с`);
		this.attempt++;
		this.schedule(() => this.connect(), delay);
	}

	private async poll(): Promise<void> {
		await this.backfill();
		this.schedule(() => void this.poll(), this.src.pollMs);
	}
}
