// Источник котировок изнутри (design Р5). Наружу уходит только `ChartSourceInfo`; страницы
// истории, поток и опрос — дело плагина.

import type { LayerEnv } from '../../../kit/plugin/contract';
import type { Candle, ChartGroup, ChartInstrumentInfo, ChartSourceInfo } from '../types';

/**
 * Запрос одной страницы истории. `cursor` — у бирж время начала окна, у Мосбиржи — смещение;
 * `group` нужна Мосбирже (режим торгов), биржам крипты — нет.
 */
export type PageRequest = { group: string; symbol: string; interval: string; from: number; to: number; cursor: number };
/** Страница: свечи (любой порядок) и курсор следующей; `null` — период собран. */
export type Page = { candles: Candle[]; next: number | null };

/** Обновление из живого потока. */
export type StreamUpdate = {
	/** `replace` — свечи целиком (kline); `merge` — сделка, которую вливают в свечу своего интервала. */
	mode: 'replace' | 'merge';
	candles: Candle[];
};

/** Живой поток через WebSocket хозяина. */
export type StreamSpec = {
	url: string;
	/** Сообщения сразу после открытия (подписка). */
	subscribe: string[];
	/** Пинг, без которого источник закрывает соединение. */
	ping?: { everyMs: number; message: string };
	/** Разбор сообщения; чужое и служебное — null. */
	parse: (data: string) => StreamUpdate | null;
};

export type ChartSource = ChartSourceInfo & {
	/** Пауза между страницами истории, мс (лимиты источника). */
	pageDelayMs: number;
	/** Торги круглые сутки: число свечей периода оценивается до загрузки. */
	roundTheClock: boolean;
	/** Шаг опроса, когда потока нет (у хозяина нет `openSocket` или у источника нет потока), мс. */
	pollMs: number;
	groups: (env: LayerEnv) => Promise<ChartGroup[]>;
	instruments: (group: string, env: LayerEnv) => Promise<ChartInstrumentInfo[]>;
	/** Первый курсор для периода, начинающегося с `from`. */
	firstCursor: (from: number) => number;
	page: (req: PageRequest, env: LayerEnv) => Promise<Page>;
	stream?: (symbol: string, interval: string) => StreamSpec;
};
