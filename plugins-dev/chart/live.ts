// Живой режим (design Р8): история последних свечей, затем поток источника через `env.openSocket`
// или опрос через `env.fetch`. Соединение оборвалось — переподключение с паузой и догрузка
// пропущенного; на кадре ошибки нет, пока есть что рисовать.
//
// Последняя свеча — как на бирже (доработка 2026-12-17): её двигает каждая сделка, а свеча
// источника (kline) главная.
//   - Сделка в формирующуюся свечу: закрытие = цена, максимум и минимум расширяются, объём += кол-во.
//     Сделка не раньше конца свечи открывает новую: открытие = цена. Опоздавшая (в уже закрытую
//     свечу) пропускается — ту свечу закрыла её kline.
//   - Kline заменяет свечу со своим началом целиком; сделки, которых в ней ещё нет (номер больше
//     `lastId` или время позже `asOf`), переливаются поверх — порядок двух потоков в одном
//     соединении не гарантирован. Kline без `lastId`/`asOf` — главная без оговорок.
//   - Интервал, собранный из 1s (Binance 5s–30s): поток — 1s-kline и сделки. Kline секунды
//     главная для своей секунды: её объём заменяет вклад этой секунды, максимум и минимум только
//     расширяют свечу, закрытие — от более позднего сведения.
//   - Начало свечи для сделки — от последней известной свечи шагами интервала (у бирж разное
//     выравнивание, 3d у Binance и OKX не совпадают); месяц — календарный, UTC.
// Шкала цены живого графика сглаживается по `frame.now` — `easeRange` (сам слой держит состояние).
// Направление последнего тика — `tickUp` (add-chart-title-layout, цвет цены «по тику»; общее с сигналом `tick`
// add-scene-widgets Д7): после каждого обновления закрытие последней свечи сравнивается с тем, что было; новая
// свеча — с закрытием прежней. Равная цена направление не меняет; до первого тика — `null` (цвет по свече).

import type { LayerEnv } from '../../kit/plugin/contract';
import { loadCandles, needSource } from './data';
import { intervalMs } from './intervals';
import { tickDirection } from './market/tick';
import { sourceName } from './net';
import type { ChartSource, StreamCandle, StreamUpdate, Trade } from './sources/types';
import type { Candle, ChartInstrument } from './types';

/** Паузы перед переподключением, мс; дальше — последняя. */
export const RECONNECT_DELAYS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000];
/** Свечей истории при старте (больше самого широкого окна стиля). */
const HISTORY = 300;
/** Сколько свечей держать в памяти. */
const KEEP = 600;
/** Сделок после последней kline, которые помним (страж от потока, где kline не приходит). */
const TAIL_MAX = 5_000;
/** Времён сделок для часов источника (add-scene-widgets Д7). */
const TRADE_TIMES = 50;
/** Сколько держать кольцо цен сделок (add-stream-reactions Д1: `priceAgo`, окно рывка 20 с). */
const PRICE_KEEP_MS = 60_000;
/** Первый понедельник эпохи: неделя бирж открывается в понедельник 00:00 UTC. */
const MONDAY = 4 * 86_400_000;

export type FeedState = 'loading' | 'live' | 'error';

type Timer = ReturnType<typeof setTimeout>;

/** Вклад одной секунды в собранную свечу (5s из 1s): объём и до чего его учла 1s-kline. */
type Part = { v: number; lastId: number; asOf: number };

/** Что лента знает о свече из потока. */
type Meta = {
	/** Kline учла сделки до этого номера / времени включительно; -Infinity — неизвестно. */
	lastId: number;
	asOf: number;
	/** Время сведения, давшего закрытие: более старое закрытие не ставится. */
	closeAt: number;
	/** Время сведения, давшего открытие: более раннее (1s-kline первой секунды) его поправит. */
	openAt: number;
	/** Сделки после последней kline — переливаются поверх следующей kline той же свечи. */
	tail: Trade[];
	/** Собранный интервал: вклад каждой секунды. */
	parts: Map<number, Part>;
	/** Свечу открыла сделка, и ни kline, ни история её ещё не подтвердили. */
	stray: boolean;
};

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

/** Сделка уже есть в kline: по номеру, если оба знают номер, иначе по времени. */
function covered(k: { lastId: number; asOf: number }, tr: Trade): boolean {
	if (tr.id !== undefined && k.lastId > -Infinity) return tr.id <= k.lastId;
	return tr.t <= k.asOf;
}

/** Диапазон шкалы: цены и наибольший объём. */
export type PriceRange = { min: number; max: number; volume: number };

/**
 * Полупериод сближения шкалы живого графика с целью, мс: расширяется быстрее (новый максимум не
 * прячется за край надолго — его прикрывает и отступ шкалы 8 %), сжимается мягче. Те же
 * полупериоды ограничивают и скорость изменения размаха: за полупериод — не больше чем вдвое.
 */
export const RANGE_GROW_MS = 120;
export const RANGE_SHRINK_MS = 300;

const finiteRange = (r: PriceRange) => Number.isFinite(r.min) && Number.isFinite(r.max) && r.min <= r.max;

/**
 * Шкала живого графика через `dt` мс после прошлого кадра.
 *   - Края идут к цели экспоненциально (полупериоды выше).
 *   - Размах за кадр меняется не больше чем в 2^(dt / полупериод) раз: всплеск в 100 раз шире
 *     окна не сжимает график за один кадр, а раздвигает шкалу за долю секунды (тень всплеска
 *     это время срезана краем).
 *   - Без прошлой шкалы, при пустом окне и когда цель не пересекается с прошлой шкалой (свечи
 *     сменились целиком), — сразу цель.
 *   - `dt` ≤ 0 — прошлая шкала: один и тот же момент рисуется одинаково.
 *   - Почти дошли (меньше 0,01 % размаха) — ровно цель.
 * Объём (высота столбиков) — так же, как размах от нуля.
 */
export function easeRange(shown: PriceRange | null, target: PriceRange, dt: number): PriceRange {
	if (!finiteRange(target) || !shown || !finiteRange(shown)) return { ...target };
	if (target.max < shown.min || target.min > shown.max) return { ...target };
	if (!(dt > 0)) return { ...shown };
	const kOf = (grow: boolean) => 1 - 2 ** (-dt / (grow ? RANGE_GROW_MS : RANGE_SHRINK_MS));
	// Шаги краёв к цели.
	let dMin = (target.min - shown.min) * kOf(target.min < shown.min);
	let dMax = (target.max - shown.max) * kOf(target.max > shown.max);
	// Размах — не быстрее чем вдвое за полупериод (от нулевого размаха — от 0,1 % цены).
	const span0 = Math.max(shown.max - shown.min, Math.abs(shown.max) * 1e-3, 1e-12);
	const span1 = shown.max + dMax - (shown.min + dMin);
	const widest = span0 * 2 ** (dt / RANGE_GROW_MS);
	const narrowest = span0 * 2 ** (-dt / RANGE_SHRINK_MS);
	const limit = span1 > widest ? widest : span1 < narrowest ? narrowest : span1;
	if (limit !== span1 && span1 !== span0) {
		const f = Math.max(0, Math.min(1, (limit - span0) / (span1 - span0)));
		dMin *= f;
		dMax *= f;
	}
	const span = Math.max(target.max - target.min, Math.abs(target.max) * 1e-9, 1e-12);
	const near = (v: number, to: number, eps: number) => (Math.abs(to - v) <= eps ? to : v);
	// Объём — как размах от нуля.
	const v0 = Math.max(shown.volume, Math.abs(target.volume) * 1e-2, 1e-12);
	let volume = shown.volume + (target.volume - shown.volume) * kOf(target.volume > shown.volume);
	volume = Math.min(v0 * 2 ** (dt / RANGE_GROW_MS), Math.max(v0 * 2 ** (-dt / RANGE_SHRINK_MS), volume));
	return {
		min: near(shown.min + dMin, target.min, span * 1e-4),
		max: near(shown.max + dMax, target.max, span * 1e-4),
		volume: near(volume, target.volume, Math.abs(target.volume) * 1e-4),
	};
}

export class LiveFeed {
	/** Последние свечи по возрастанию времени. */
	readonly candles: Candle[] = [];
	state: FeedState = 'loading';
	/** Текст ошибки, пока данных нет. */
	error = '';
	/** Сколько раз открывалось соединение — для проверки «стиль не открывает второе». */
	sockets = 0;
	/** Куда сдвинулась цена последним тиком: true — вверх, false — вниз; тика ещё не было — null. */
	tickUp: boolean | null = null;
	/** Счётчик обновлений ленты (история, поток, опрос) — по нему слой узнаёт, что данные кадра изменились. */
	version = 0;
	/** Когда лента получила последние данные, мс на часах хозяина (`Date.now()` — живой режим). */
	updatedAt = 0;
	/** Время последних 50 сделок потока, мс UTC: смещение часов источника — медиана `(now − время сделки)` (add-scene-widgets Д7). */
	readonly tradeTimes: number[] = [];
	/**
	 * Кольцо цен сделок (add-stream-reactions Д1): `[t, p]` — время на часах хозяина и закрытие живой свечи после
	 * обновления ленты, за последние 60 с. Binance — по сделкам, OKX и Мосбиржа — по обновлениям свечи.
	 */
	readonly prices: [number, number][] = [];

	/** Цена после прошлого обновления (закрытие последней свечи) — с ней сравнивается новый тик. */
	private prevPrice: number | null = null;

	private socket: WebSocket | null = null;
	private ping: ReturnType<typeof setInterval> | null = null;
	private timers = new Set<Timer>();
	private attempt = 0;
	private opened = false;
	private disposed = false;

	/** Длина свечи, мс. */
	private readonly ms: number;
	/** У собранного интервала — длина мелкой свечи потока (1s), мс; иначе 0. */
	private readonly subMs: number;
	/** Сведения потока о последних свечах (по началу свечи). */
	private meta = new Map<number, Meta>();

	constructor(
		private readonly src: ChartSource,
		private readonly inst: ChartInstrument,
		private readonly env: LayerEnv,
	) {
		this.ms = intervalMs(inst.interval);
		const base = src.derived?.[inst.interval];
		this.subMs = base ? intervalMs(base) : 0;
	}

	/**
	 * Цена `ms` назад (для рывка): самая старая запись кольца не старше `now − ms` (образец —
	 * `ticks.find(t => t[0] >= now - 20000)`); такой нет (тишина дольше окна) — `null`.
	 */
	priceAgo(ms: number, now: number): number | null {
		const limit = now - Math.max(0, ms);
		for (const [t, p] of this.prices) if (t >= limit) return p;
		return null;
	}

	/** Сколько мс истории цены есть: от старейшей записи кольца до `now`. */
	priceHistoryMs(now: number): number {
		return this.prices.length ? Math.max(0, now - this.prices[0][0]) : 0;
	}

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

	/** Влить сообщение потока: свечи источника или сделки. */
	apply(update: StreamUpdate): void {
		if (update.mode === 'trades') for (const tr of update.trades) this.trade(tr);
		else
			for (const k of update.candles) {
				if (this.subMs) this.subCandle(k);
				else this.kline(k);
			}
		this.settle();
	}

	/** Свечи истории (загрузка, догрузка, опрос): заменяют свои целиком, сведения потока о них — прочь. */
	private applyHistory(candles: readonly Candle[]): void {
		for (const c of candles) {
			this.dropStray(c.t);
			this.put(c.t, c);
			this.meta.delete(c.t);
		}
		this.settle();
	}

	/** Свеча со временем `t`: заменить значения (`values`) или взять как есть; нет — вставить по месту. */
	private put(t: number, values?: Candle): Candle {
		const list = this.candles;
		const at = search(list, t);
		if (at >= 0) {
			if (values) Object.assign(list[at], { o: values.o, h: values.h, l: values.l, c: values.c, v: values.v });
			return list[at];
		}
		const c: Candle = values ? { t, o: values.o, h: values.h, l: values.l, c: values.c, v: values.v } : { t, o: 0, h: 0, l: 0, c: 0, v: 0 };
		list.splice(-at - 1, 0, c);
		return c;
	}

	private metaOf(t: number): Meta {
		let m = this.meta.get(t);
		if (!m) {
			// Свеча из истории: открытие верное, о сделках в ней ничего не известно.
			m = { lastId: -Infinity, asOf: -Infinity, closeAt: -Infinity, openAt: t, tail: [], parts: new Map(), stray: false };
			this.meta.set(t, m);
		}
		return m;
	}

	/** Начало свечи, в которую попадает момент `at`. */
	private bucketOf(at: number): number {
		if (this.inst.interval === '1M') {
			const d = new Date(at);
			return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
		}
		if (!(this.ms > 0)) return at;
		const last = this.candles[this.candles.length - 1];
		const anchor = last ? last.t : this.inst.interval === '1w' ? MONDAY : 0;
		return anchor + Math.floor((at - anchor) / this.ms) * this.ms;
	}

	/**
	 * Свеча, которую открыла сделка не на своём месте (истории не было, и выравнивание источника —
	 * 3d у Binance — ещё не знали), уступает свече источника с началом `t`. Возвращает её сделки.
	 */
	private dropStray(t: number): Trade[] {
		if (this.inst.interval === '1M' || this.subMs) return [];
		const list = this.candles;
		const at = search(list, t);
		if (at >= 0) return [];
		for (const j of [-at - 2, -at - 1]) {
			const c = list[j];
			const m = c ? this.meta.get(c.t) : undefined;
			if (c && m?.stray && Math.abs(c.t - t) < this.ms) {
				list.splice(j, 1);
				this.meta.delete(c.t);
				return m.tail;
			}
		}
		return [];
	}

	/** Kline своего интервала: свеча целиком, затем сделки, которых в ней ещё нет. */
	private kline(k: StreamCandle): void {
		const strayTail = this.dropStray(k.t);
		const c = this.put(k.t, k);
		const m = this.metaOf(k.t);
		const known = k.lastId !== undefined || k.asOf !== undefined;
		m.lastId = k.lastId ?? -Infinity;
		m.asOf = k.asOf ?? -Infinity;
		m.closeAt = m.asOf;
		m.openAt = k.t;
		m.stray = false;
		const tail = known ? [...strayTail, ...m.tail].filter((tr) => tr.t >= k.t && !covered(m, tr)) : [];
		m.tail = [];
		for (const tr of tail) this.merge(c, m, tr);
	}

	/** 1s-kline собранного интервала: главная для своей секунды. */
	private subCandle(k: StreamCandle): void {
		const t = this.bucketOf(k.t);
		const list = this.candles;
		const last = list[list.length - 1];
		const at = search(list, t);
		if (at < 0 && last && t < last.t) return;
		const fresh = at < 0;
		const c = fresh ? this.put(t, { t, o: k.o, h: k.h, l: k.l, c: k.c, v: 0 }) : list[at];
		const m = this.metaOf(t);
		if (fresh) {
			m.openAt = k.t;
			m.closeAt = -Infinity;
		}
		const part = m.parts.get(k.t) ?? { v: 0, lastId: -Infinity, asOf: -Infinity };
		m.parts.set(k.t, part);
		c.v += k.v - part.v;
		part.v = k.v;
		part.lastId = k.lastId ?? -Infinity;
		part.asOf = k.asOf ?? -Infinity;
		if (k.h > c.h) c.h = k.h;
		if (k.l < c.l) c.l = k.l;
		if (k.t <= m.openAt) {
			c.o = k.o;
			m.openAt = k.t;
		}
		const asOf = k.asOf ?? k.t;
		if (asOf >= m.closeAt) {
			c.c = k.c;
			m.closeAt = asOf;
		}
	}

	/** Сделка: в формирующуюся свечу или новой свечой. */
	private trade(tr: Trade): void {
		const t = this.bucketOf(tr.t);
		const list = this.candles;
		const last = list[list.length - 1];
		if (last && t < last.t) return;
		if (!last || t > last.t) {
			const c = this.put(t, { t, o: tr.p, h: tr.p, l: tr.p, c: tr.p, v: 0 });
			const m = this.metaOf(t);
			m.openAt = tr.t;
			m.closeAt = tr.t;
			m.stray = true;
			this.merge(c, m, tr);
			return;
		}
		const m = this.metaOf(t);
		if (this.subMs) {
			const part = m.parts.get(Math.floor(tr.t / this.subMs) * this.subMs);
			if (part && covered(part, tr)) return;
		} else if (covered(m, tr)) return;
		this.merge(last, m, tr);
	}

	private merge(c: Candle, m: Meta, tr: Trade): void {
		this.tradeTimes.push(tr.t);
		if (this.tradeTimes.length > TRADE_TIMES) this.tradeTimes.shift();
		if (tr.p > c.h) c.h = tr.p;
		if (tr.p < c.l) c.l = tr.p;
		if (tr.t >= m.closeAt) {
			c.c = tr.p;
			m.closeAt = tr.t;
		}
		c.v += tr.q;
		if (this.subMs) {
			const s = Math.floor(tr.t / this.subMs) * this.subMs;
			const part = m.parts.get(s) ?? { v: 0, lastId: -Infinity, asOf: -Infinity };
			part.v += tr.q;
			m.parts.set(s, part);
		} else {
			m.tail.push(tr);
			if (m.tail.length > TAIL_MAX) m.tail.splice(0, m.tail.length - TAIL_MAX);
		}
	}

	/** После обновления: тик, лишнее из памяти, сведения — только о трёх последних свечах. */
	private settle(): void {
		this.version++;
		this.updatedAt = Date.now();
		const list = this.candles;
		if (list.length > KEEP) list.splice(0, list.length - KEEP);
		const oldest = list.length >= 3 ? list[list.length - 3].t : -Infinity;
		for (const t of this.meta.keys()) if (t < oldest) this.meta.delete(t);
		const last = list.length ? list[list.length - 1] : null;
		if (last) {
			// Новая свеча или та же: в обоих случаях прошлая цена — закрытие прежней последней свечи.
			// Сравнение — по значению, а не по ссылке: `put` меняет свечу на месте.
			const direction = tickDirection(this.prevPrice, last.c);
			if (direction !== null) this.tickUp = direction;
			this.prevPrice = last.c;
			this.state = 'live';
			this.error = '';
			// Кольцо цен (add-stream-reactions Д1): запись на каждое обновление ленты, старше 60 с — прочь.
			const tail = this.prices[this.prices.length - 1];
			if (!tail || tail[0] !== this.updatedAt) this.prices.push([this.updatedAt, last.c]);
			while (this.prices.length && this.prices[0][0] < this.updatedAt - PRICE_KEEP_MS) this.prices.shift();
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
		const now = Date.now();
		const last = this.candles[this.candles.length - 1];
		const from = Math.max(last ? last.t : 0, now - HISTORY * this.ms);
		try {
			const got = await loadCandles(this.inst, from, now + this.ms, this.env);
			if (this.disposed) return;
			this.applyHistory(got);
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

/**
 * Живая лента инструмента без рисования — хозяину, которому нужны сами свечи, и проверке:
 * история, затем поток или опрос. Свечи — `candles` (последняя формируется), закрыть — `dispose()`.
 */
export async function openLiveFeed(instrument: ChartInstrument, env: LayerEnv): Promise<LiveFeed> {
	const feed = new LiveFeed(needSource(instrument?.source), instrument, env);
	await feed.start();
	return feed;
}
