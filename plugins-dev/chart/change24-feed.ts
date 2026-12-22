// Откуда слой берёт базу изменения за 24 ч (add-chart-title-layout; та же база — плашке `change` из
// add-scene-widgets Д7, задача 4.1). Расчёт — `market/change24.ts` (чистый); здесь только данные:
//   ролик  — опорный ряд: часовые свечи за `[from − 25 ч, to]` (Мосбиржа — ещё 4 дня назад: выходные), одной
//            загрузкой через `env.fetch`; `update` ждёт её до первого кадра. Кадр — функция `t` и истории,
//            часов нет: два рендера одного ролика дают одно число;
//   живой  — источник с `ticker24h` (Binance): открытие скользящих 24 ч, опрос раз в 60 с; остальные — часовые
//            свечи за последние 26 ч (Мосбиржа — и 4 дня), раз в 10 минут.
// Без круглосуточных торгов (Мосбиржа) база — закрытие прошлого торгового дня (`day`, подпись «за день»).
// Не загрузилось или истории меньше суток — изменения нет (строка заголовка скрыта), причина — в журнал один раз.
// Загружается, только когда стиль показывает строку изменения: график «в строку» лишних запросов не шлёт.

import type { LayerEnv } from '../../kit/plugin/contract';
import { loadCandles } from './data';
import { change24At, changeFrom, type Change24, type Change24Basis } from './market/change24';
import { sourceById } from './sources';
import type { Candle, ChartInstrument } from './types';

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** Живой режим: опрос тикера и часовых свечей. */
const TICKER_MS = 60_000;
const HOURLY_MS = 10 * 60_000;
/** Пояс торгового дня источника без круглосуточных торгов: Мосбиржа — Москва (UTC+3). */
const SOURCE_DAY_OFFSET = 3;
/**
 * Источникам без круглосуточных торгов за «сутки назад» нужна история через выходные: столько дней впридачу.
 */
const CLOSED_MARKET_DAYS = 4;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Отмена хозяина (разгрузка слоя) — не ошибка источника. */
const aborted = (e: unknown, signal: AbortSignal | undefined) => (e instanceof Error && e.name === 'AbortError') || signal?.aborted === true;

export class Change24Feed {
	/** Опорный ряд истории (часовые свечи). */
	private ref: Candle[] = [];
	private refKey = '';
	/** Живой режим с тикером: открытие скользящих 24 ч; `null` — ещё нет или не удался (причина — в журнале). */
	private open24h: number | null = null;
	private timer: ReturnType<typeof setInterval> | null = null;
	/** Живой режим: тикер источника главнее опорного ряда (в ролике тикер не нужен — кадр не зависит от «сейчас»). */
	private live = false;
	/** Причины уже в журнале — по одной на экземпляр слоя. */
	private warned = false;
	private shortLogged = false;
	private disposed = false;

	constructor(private readonly env: LayerEnv) {}

	/** База инструмента: источник без круглосуточных торгов — закрытие прошлого дня, остальные — 24 ч. */
	basisOf(inst: ChartInstrument | null): Change24Basis {
		return inst && sourceById(inst.source)?.roundTheClock === false ? 'day' : '24h';
	}

	/**
	 * Ролик: опорный ряд к периоду `[from, to]`. Тот же инструмент и период — ничего не грузит; `inst` — `null`
	 * (строка изменения выключена) — ряд пуст, без запросов. Неудача — не ошибка ролика: пустой ряд и журнал.
	 */
	async prepareInterval(inst: ChartInstrument | null, from: number | null, to: number | null): Promise<void> {
		this.stopLive();
		this.live = false;
		if (!inst || from === null || to === null || !(from < to)) {
			this.ref = [];
			this.refKey = '';
			return;
		}
		const key = JSON.stringify(['interval', inst.source, inst.group, inst.symbol, from, to]);
		if (key === this.refKey) return;
		const back = 25 * HOUR + (sourceById(inst.source)?.roundTheClock === false ? CLOSED_MARKET_DAYS * DAY : 0);
		try {
			const ref = await loadCandles({ ...inst, interval: '1h' }, from - back, to, this.env);
			if (this.disposed) return;
			this.ref = ref;
			this.refKey = key;
		} catch (e) {
			if (aborted(e, this.env.signal) || this.disposed) return;
			this.ref = [];
			this.refKey = key;
			this.warn(e, this.basisOf(inst).startsWith('day') ? 'за день' : 'за 24 ч');
		}
	}

	/** Живой режим: опрос базы. Тот же инструмент — ничего; `inst` — `null` (строка изменения выключена) — стоп. */
	startLive(inst: ChartInstrument | null): void {
		const key = inst ? JSON.stringify(['live', inst.source, inst.group, inst.symbol]) : '';
		if (key === this.refKey && (this.timer || !inst)) return;
		this.stopLive();
		this.refKey = key;
		this.ref = [];
		this.live = true;
		if (!inst) return;
		const src = sourceById(inst.source);
		const ticker = src?.ticker24h;
		const idle = src?.roundTheClock === false ? CLOSED_MARKET_DAYS * DAY : 0;
		const poll = async () => {
			if (this.disposed || this.refKey !== key) return;
			try {
				if (ticker) {
					const r = await ticker(inst.symbol, this.env);
					if (this.disposed || this.refKey !== key) return;
					this.open24h = r?.open24h ?? null;
					if (!r) this.warn(new Error('источник не дал открытие 24 ч'));
				} else {
					const now = Date.now();
					const ref = await loadCandles({ ...inst, interval: '1h' }, now - 26 * HOUR - idle, now, this.env);
					if (this.disposed || this.refKey !== key) return;
					this.ref = ref;
				}
			} catch (e) {
				if (!aborted(e, this.env.signal)) this.warn(e, ticker ? 'за 24 ч' : 'за день');
			}
		};
		void poll();
		this.timer = setInterval(() => void poll(), ticker ? TICKER_MS : HOURLY_MS);
	}

	/**
	 * Изменение в момент `timeMs` (время цены кадра) при цене `price`. Базы нет — `null`; ряд загружен, а истории
	 * до «24 ч назад» не хватило — причина в журнал один раз. `utcOffset` — пояс подписей хозяина; торговый день
	 * источника без круглосуточных торгов — по его собственному поясу (Мосбиржа — Москва).
	 */
	at(inst: ChartInstrument | null, timeMs: number, price: number, utcOffset: number): Change24 | null {
		const basis = this.basisOf(inst);
		// Живой с тикером: база — открытие биржи; его ещё нет (первый кадр до ответа) — без журнала.
		if (this.live && inst && sourceById(inst.source)?.ticker24h && basis === '24h') return this.open24h === null ? null : changeFrom(price, this.open24h, basis);
		const change = change24At(this.ref, timeMs, price, basis, basis === 'day' ? SOURCE_DAY_OFFSET : utcOffset);
		if (!change && this.ref.length && !this.shortLogged) {
			this.shortLogged = true;
			this.env.log('warn', basis === 'day' ? 'График: изменение за день недоступно — в истории нет закрытия прошлого торгового дня (инструмент торгуется недавно или источник отдал мало свечей)' : 'График: изменение за 24 ч недоступно — истории меньше суток (инструмент торгуется недавно или источник отдал мало свечей)');
		}
		return change;
	}

	/** Причина, не связанная с источником (нет инструмента — нечего спросить): в журнал один раз на экземпляр слоя. */
	noteOnce(text: string): void {
		if (this.warned) return;
		this.warned = true;
		this.env.log('warn', text);
	}

	/** Причина неудачной загрузки — в журнал один раз на экземпляр слоя. */
	private warn(e: unknown, what = 'за 24 ч'): void {
		this.noteOnce(`График: изменение ${what} недоступно — ${message(e)}`);
	}

	private stopLive(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		this.open24h = null;
	}

	dispose(): void {
		this.disposed = true;
		this.stopLive();
	}
}
