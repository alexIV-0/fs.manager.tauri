// Общие типы плагина «График» (openspec/changes/add-chart-plugin, design Р4–Р5).
// Только типы: в layer.js отсюда ничего не попадает.

import type { LocalText } from '../../kit/plugin/contract';

/** Свеча: `t` — время открытия, мс UTC; цены и объём — числа. */
export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };

/**
 * Что рисуем: источник → группа → инструмент, и интервал свечей в общих обозначениях.
 * `title` и `tick` хозяин берёт из `listInstruments` и передаёт как есть: человеческое название
 * для заголовка и подписи и шаг цены источника для числа знаков. Данные от них не зависят —
 * смена названия или шага не перезагружает свечи.
 */
export type ChartInstrument = { source: string; group: string; symbol: string; interval: string; title?: string; tick?: number };

/** Справочник источника для каскада хозяина. */
export type ChartSourceInfo = {
	id: string;
	title: LocalText;
	/** Данные приходят с задержкой (Мосбиржа — 15 минут). */
	delayMinutes?: number;
	/** Интервалы свечей, которые источник умеет, — в общих обозначениях (`INTERVALS`). */
	intervals: string[];
	/**
	 * Торги круглые сутки (биржи крипты). Окно активности (`InstrumentActivity`): круглосуточные —
	 * скользящие 24 часа, остальные (Мосбиржа) — сегодняшние торги.
	 */
	roundTheClock: boolean;
};

export type ChartGroup = { id: string; title: LocalText };
/**
 * Насколько оживлённо торгуется инструмент (задача 9.7: выбрать «живой»). Биржи крипты — за
 * скользящие 24 часа, Мосбиржа — с начала сегодняшних торгов (данные ISS с задержкой 15 минут).
 *   `trades` — число сделок (0 — сделок не было; нет поля — источник не говорит);
 *   `turnover` — оборот в валюте `currency` (котировки пары; у Мосбиржи — рубли);
 *   `estimate: true` — оборот оценочный (Coinbase: объём × типичная цена), подписывать «≈»;
 *   `at` — когда снято, мс UTC (время источника, нет — время ответа).
 */
export type InstrumentActivity = { trades?: number; turnover?: number; currency?: string; estimate?: true; at: number };

/**
 * Инструмент группы: код, человеческое название («BTC / USDT», «Сбербанк», «Доллар США / рубль»)
 * и шаг цены у источника (`tick`: 0.01 → два знака после запятой, как на бирже); шага нет —
 * знаков столько, чтобы было видно около пяти значащих цифр. `activity` — оживлённость торгов;
 * нет — источник её не дал (или запрос не удался).
 */
export type ChartInstrumentInfo = { symbol: string; title: string; tick?: number; activity?: InstrumentActivity };

/** Режим слоя: живой — последняя свеча обновляется; ролик — кадр зависит только от `t`. */
export type ChartMode = 'live' | 'interval';

/** Настройки экземпляра слоя (`props` у `create`/`update`). */
export type ChartProps = {
	instrument?: ChartInstrument;
	mode?: ChartMode;
	/** Период ролика, мс UTC: `[from, to)`. */
	from?: number;
	to?: number;
	/** Длительность ролика, с. */
	duration?: number;
	/**
	 * Свечи, которые хозяин уже загрузил (`loadCandles`): слой их не перезапрашивает. Свечи раньше
	 * `from` — разгон для `lead` (лишние слой отрезает).
	 */
	candles?: Candle[];
	/**
	 * «Старт с», 0…1: какая доля окна (`windowSize`) уже заполнена в первом кадре ролика. 0 — ролик
	 * начинается с пустого левого края; 1 — окно заполнено целиком свечами до `from`. Свечи до
	 * `from` хозяин догружает сам (`leadInStart`), слой оставляет последние `round(lead × windowSize)`.
	 */
	lead?: number;
	/** Пояс подписей времени, часы от UTC (UTC+3 — 3). Нет — пояс старого стиля, иначе UTC+3. */
	utcOffset?: number;
	/** Значения полей стиля (`styleFields`); недостающее — умолчанием, чужое отбрасывается. */
	style?: Record<string, unknown>;
};
