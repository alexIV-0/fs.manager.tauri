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

/**
 * Свеча из потока (kline) и до чего она учла сделки: `lastId` — номер последней сделки (Binance,
 * точно), иначе `asOf` — время последней сделки или события, мс. Нет ни того ни другого — свеча
 * главная без оговорок (сделки, пришедшие раньше неё, отбрасываются).
 */
export type StreamCandle = Candle & { asOf?: number; lastId?: number };

/** Сделка из потока: время, мс UTC; цена; количество; номер у источника, если есть. */
export type Trade = { t: number; p: number; q: number; id?: number };

/**
 * Обновление из живого потока.
 *   `replace` — свечи источника (kline): свеча с тем же началом заменяется целиком, сделки после
 *     неё продолжают её. Для интервалов, собранных из 1s (5s–30s), это 1s-свечи — их вливает лента.
 *   `trades` — сделки: двигают формирующуюся свечу (закрытие, максимум, минимум, объём), сделка
 *     за её концом открывает новую.
 */
export type StreamUpdate = { mode: 'replace'; candles: StreamCandle[] } | { mode: 'trades'; trades: Trade[] };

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
	/**
	 * Интервалы, которых у источника нет, но которые собираются из более мелкого: интервал → из
	 * какого (Binance: 5s/10s/15s/30s → 1s). Свечи выровнены по кратным интервала от начала эпохи.
	 */
	derived?: Readonly<Record<string, string>>;
	/** Человеческое название по коду без сети — когда хозяин не передал `instrument.title`. */
	nameOf: (symbol: string, lang: 'ru' | 'en') => string;
	/**
	 * Открытие скользящих 24 часов у источника (живой режим, add-chart-title-layout; плашка `change` —
	 * add-scene-widgets Д7): дёшево — один запрос. Нет — база 24 ч из часовых свечей (`change24-feed.ts`).
	 */
	ticker24h?: (symbol: string, env: LayerEnv) => Promise<{ open24h: number; at: number } | null>;
};
