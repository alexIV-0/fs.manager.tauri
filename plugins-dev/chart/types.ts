// Общие типы плагина «График» (openspec/changes/add-chart-plugin, design Р4–Р5).
// Только типы: в layer.js отсюда ничего не попадает.

import type { LocalText } from '../../kit/plugin/contract';

/** Свеча: `t` — время открытия, мс UTC; цены и объём — числа. */
export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };

/** Что рисуем: источник → группа → инструмент, и интервал свечей в общих обозначениях. */
export type ChartInstrument = { source: string; group: string; symbol: string; interval: string };

/** Справочник источника для каскада хозяина. */
export type ChartSourceInfo = {
	id: string;
	title: LocalText;
	/** Данные приходят с задержкой (Мосбиржа — 15 минут). */
	delayMinutes?: number;
	/** Интервалы свечей, которые источник умеет, — в общих обозначениях (`INTERVALS`). */
	intervals: string[];
};

export type ChartGroup = { id: string; title: LocalText };
export type ChartInstrumentInfo = { symbol: string; title: string };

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
	/** Свечи периода, которые хозяин уже загрузил (`loadCandles`): слой их не перезапрашивает. */
	candles?: Candle[];
	/** Значения полей стиля (`styleFields`); недостающее — умолчанием, чужое отбрасывается. */
	style?: Record<string, unknown>;
};
