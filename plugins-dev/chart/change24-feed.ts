// Откуда слой берёт базу изменения за 24 ч (add-chart-title-layout; та же база — плашке `change` add-scene-widgets
// Д7). Расчёт — `market/change24.ts`; здесь только данные:
//   ролик  — опорный ряд истории: интервал свечей ≥ 1 ч — сами свечи периода; мельче — часовые свечи за
//            `[from − 25 ч, to]` одной загрузкой (до первого кадра: `update` её ждёт). Кадр — функция `t`;
//   живой  — источник с `ticker24h` (Binance) — открытие скользящих 24 ч, опрос раз в 60 с; остальные — часовые
//            свечи за последние 26 ч, раз в 10 минут.
// Без круглосуточных торгов (Мосбиржа) база — закрытие прошлого торгового дня (`day`, подпись «за день»). Не
// загрузилось — изменения нет (строка заголовка скрыта), предупреждение в журнал один раз.

import type { LayerEnv } from '../../kit/plugin/contract';
import { loadCandles } from './data';
import { intervalMs } from './intervals';
import { change24At, changeFrom, type Change24, type Change24Basis } from './market/change24';
import { sourceById } from './sources';
import type { Candle, ChartInstrument } from './types';

const HOUR = 3_600_000;
const TICKER_MS = 60_000;
const HOURLY_MS = 10 * 60_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class Change24Feed {
	/** Опорный ряд (часовые или свечи периода). */
	private ref: Candle[] = [];
	private refKey = '';
	/** Живой Binance: открытие скользящих 24 ч. */
	private open24h: number | null = null;
	private timer: ReturnType<typeof setInterval> | null = null;
	private warned = false;
	private disposed = false;

	constructor(private readonly env: LayerEnv) {}

	basisOf(inst: ChartInstrument | null): Change24Basis {
		return inst && sourceById(inst.source)?.roundTheClock === false ? 'day' : '24h';
	}

	/** Ролик: опорный ряд к периоду. Свечи периода ≥ 1 ч — без загрузки. */
	async prepareInterval(inst: ChartInstrument | null, from: number | null, to: number | null, periodCandles: readonly Candle[]): Promise<void> {
		this.stopLive();
		if (!inst || from === null || to === null) {
			this.ref = [];
			this.refKey = '';
			return;
		}
		if (intervalMs(inst.interval) >= HOUR) {
			this.ref = [...periodCandles];
			this.refKey = '';
			return;
		}
		const key = JSON.stringify([inst.source, inst.group, inst.symbol, from, to]);
		if (key === this.refKey) return;
		try {
			this.ref = await loadCandles({ ...inst, interval: '1h' }, from - 25 * HOUR, to, this.env);
			this.refKey = key;
		} catch (e) {
			this.ref = [];
			this.refKey = key;
			this.warn(e);
		}
	}

	/** Живой режим: опрос базы. Повторный вызов с тем же инструментом — ничего. */
	startLive(inst: ChartInstrument | null): void {
		const key = inst ? JSON.stringify(['live', inst.source, inst.group, inst.symbol]) : '';
		if (key === this.refKey && this.timer) return;
		this.stopLive();
		this.refKey = key;
		this.ref = [];
		this.open24h = null;
		if (!inst) return;
		const src = sourceById(inst.source);
		const ticker = src?.ticker24h;
		const poll = async () => {
			if (this.disposed) return;
			try {
				if (ticker) {
					const r = await ticker(inst.symbol, this.env);
					if (!this.disposed && this.refKey === key) this.open24h = r?.open24h ?? null;
				} else {
					const now = Date.now();
					const ref = await loadCandles({ ...inst, interval: '1h' }, now - 26 * HOUR - (src?.roundTheClock === false ? 4 * 24 * HOUR : 0), now, this.env);
					if (!this.disposed && this.refKey === key) this.ref = ref;
				}
			} catch (e) {
				this.warn(e);
			}
		};
		void poll();
		this.timer = setInterval(() => void poll(), ticker ? TICKER_MS : HOURLY_MS);
	}

	/** Изменение в момент `timeMs` истории при цене `price`. */
	at(inst: ChartInstrument | null, timeMs: number, price: number, utcOffset: number): Change24 | null {
		const basis = this.basisOf(inst);
		if (this.open24h !== null && basis === '24h') return changeFrom(price, this.open24h, basis);
		return change24At(this.ref, timeMs, price, basis, basis === 'day' ? 3 : utcOffset);
	}

	private warn(e: unknown): void {
		if (this.warned) return;
		this.warned = true;
		this.env.log('warn', `График: изменение за 24 ч недоступно — ${message(e)}`);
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
