// Каталог данных слоя графика (add-scene-widgets Д2): именованный экспорт `signalCatalog` — что отдаёт
// `signals(frame)` (`signals.ts`): значения, состояния, их подписи (ru / en) и формат для подстановок (Д12).
// Список постоянный, без сети. Читают редактор сайта (выбор значения, подписи) и «Сцена» (подписи состояний и
// формат в подстановках). События — записи вида `event` (add-stream-reactions Д1): поля их данных — для отбора в правиле
// и подстановок `{value}`, `{count}`… в тексте действия.
//
// Форматы (Д12): `price` — знаков `priceDigits`, с разрядами; `signedPrice` / `signedPercent` — со знаком (знак
// всегда); `percent` — число в процентах (1,23 = 1,23 %), две цифры; `integer`; `number` — `digits` знаков;
// `duration` — секунды, печатается «м:сс»; `time` — мс UTC, печатается «ЧЧ:ММ:СС» в поясе слоя; `text`; `boolean`.

import type { LocalText, SignalDescriptor } from '../../kit/plugin/contract';

const L = (ru: string, en: string): LocalText => ({ ru, en });

const value = (id: string, ru: string, en: string, format?: SignalDescriptor['format'], extra: Partial<SignalDescriptor> = {}): SignalDescriptor => ({ id, kind: 'value', title: L(ru, en), ...(format ? { format } : {}), ...extra });

const state = (id: string, ru: string, en: string, states: [string, string, string][]): SignalDescriptor => ({ id, kind: 'state', title: L(ru, en), states: states.map(([sid, sru, sen]) => ({ id: sid, title: L(sru, sen) })) });

type DataField = [string, string, string, SignalDescriptor['format']?];
const event = (id: string, ru: string, en: string, data: DataField[] = []): SignalDescriptor => ({ id, kind: 'event', title: L(ru, en), ...(data.length ? { data: data.map(([did, dru, den, format]) => ({ id: did, title: L(dru, den), ...(format ? { format } : {}) })) } : {}) });
const DIR: DataField = ['dir', 'Направление', 'Direction', 'text'];
const MOVE: DataField = ['value', 'Движение', 'Move', 'signedPrice'];
const POINTS: DataField = ['points', 'В пунктах', 'In points', 'integer'];
const WINDOW_S: DataField = ['window', 'Окно, секунд', 'Window, seconds', 'integer'];

/** Каталог данных слоя графика — по порядку: цена и время, изменение, тренд, накал, «погода», полосы, окна, поток, подписи. */
export const signalCatalog: SignalDescriptor[] = [
	value('price', 'Цена', 'Price', 'price'),
	value('priceDigits', 'Знаков у цены', 'Price digits', 'integer'),
	state('tick', 'Последний тик', 'Last tick', [
		['up', 'вверх', 'up'],
		['down', 'вниз', 'down'],
	]),
	value('candleOpenTime', 'Открытие живой свечи', 'Live candle open time', 'time'),
	value('time', 'Время данных', 'Data time', 'time'),
	value('countdown', 'До закрытия свечи', 'To candle close', 'duration', { unit: L('с', 's') }),
	value('intervalMs', 'Интервал свечей, мс', 'Candle interval, ms', 'integer'),
	value('point', 'Пункт', 'Point', 'price'),
	value('quoteAsset', 'Валюта котировки', 'Quote asset', 'text'),
	value('change24', 'Изменение за 24 ч', '24 h change', 'signedPrice'),
	value('change24pct', 'Изменение за 24 ч, %', '24 h change, %', 'signedPercent'),
	state('changeBasis', 'База изменения', 'Change basis', [
		['24h', '24 часа', '24 hours'],
		['day', 'за день', 'day'],
	]),
	value('emaFast', 'Быстрая EMA', 'Fast EMA', 'price'),
	value('emaSlow', 'Медленная EMA', 'Slow EMA', 'price'),
	state('trend', 'Тренд', 'Trend', [
		['bull', 'быки', 'bull'],
		['bear', 'медведи', 'bear'],
		['none', 'тренда нет', 'none'],
	]),
	value('rsi', 'RSI', 'RSI', 'integer'),
	state('heat', 'Накал рынка', 'Market heat', [
		['hot', 'перегрев', 'hot'],
		['cold', 'перепроданность', 'cold'],
		['normal', 'норма', 'normal'],
	]),
	value('atr', 'ATR', 'ATR', 'price'),
	value('weatherRatio', 'ATR ÷ средний размах', 'ATR ÷ mean range', 'number', { digits: 2 }),
	state('weather', 'Погода', 'Weather', [
		['calm', 'штиль', 'calm'],
		['active', 'активно', 'active'],
		['storm', 'шторм', 'storm'],
	]),
	value('bbUpper', 'Верхняя полоса', 'Upper band', 'price'),
	value('bbMiddle', 'Средняя полоса', 'Middle band', 'price'),
	value('bbLower', 'Нижняя полоса', 'Lower band', 'price'),
	value('bbBandwidth', 'Ширина полос, %', 'Bandwidth, %', 'percent'),
	value('bbPercentB', 'Положение в полосе, %B', 'Position in the band, %B', 'number', { digits: 2 }),
	state('squeeze', 'Сжатие', 'Squeeze', [
		['on', 'сжатие', 'on'],
		['off', 'нет', 'off'],
	]),
	value('swingHigh', 'Максимум 8 закрытых свечей', 'High of the last 8 closed candles', 'price'),
	value('swingLow', 'Минимум 8 закрытых свечей', 'Low of the last 8 closed candles', 'price'),
	value('liveHigh', 'Максимум живой свечи', 'Live candle high', 'price'),
	value('liveLow', 'Минимум живой свечи', 'Live candle low', 'price'),
	// Логические значения «цена выше максимума / ниже минимума окна» — с другими id: `newHigh` / `newLow` заняты событиями (add-stream-reactions Д1).
	value('atWindowHigh', 'Цена выше максимума окна', 'Price above window high', 'boolean'),
	value('atWindowLow', 'Цена ниже минимума окна', 'Price below window low', 'boolean'),
	value('marketOpen', 'Рынок открыт', 'Market open', 'boolean'),
	state('feed', 'Поток данных', 'Data feed', [
		['loading', 'загрузка', 'loading'],
		['live', 'данные идут', 'live'],
		['stale', 'нет обновлений', 'stale'],
		['closed', 'рынок закрыт', 'closed'],
		['error', 'ошибка источника', 'error'],
	]),
	value('symbol', 'Код инструмента', 'Symbol', 'text'),
	value('name', 'Название инструмента', 'Name', 'text'),
	value('source', 'Источник', 'Source', 'text'),
	value('interval', 'Интервал', 'Interval', 'text'),
	value('delay', 'Задержка данных', 'Data delay', 'text'),
	// События (add-stream-reactions Д1, §4 образца): по фронту, на сетке `evalMs`.
	event('candleClose', 'Закрытие свечи', 'Candle close', [
		['time', 'Открытие свечи', 'Candle open time', 'time'],
		DIR,
	]),
	event('bigCandle', 'Крупная свеча', 'Big candle', [DIR, MOVE, POINTS]),
	event('streak', 'Серия свечей', 'Candle streak', [
		DIR,
		['count', 'Свечей подряд', 'Candles in a row', 'integer'],
	]),
	event('trendChange', 'Смена тренда', 'Trend change', [DIR]),
	event('pumpUp', 'Рывок вверх', 'Pump up', [MOVE, POINTS, WINDOW_S]),
	event('pumpDown', 'Рывок вниз', 'Pump down', [MOVE, POINTS, WINDOW_S]),
	event('newHigh', 'Новый максимум', 'New high', [['window', 'Окно, минут', 'Window, minutes', 'integer']]),
	event('newLow', 'Новый минимум', 'New low', [['window', 'Окно, минут', 'Window, minutes', 'integer']]),
	event('breakout', 'Выход из тоннеля вверх', 'Breakout'),
	event('breakdown', 'Выход из тоннеля вниз', 'Breakdown'),
	event('squeezeOn', 'Сжатие', 'Squeeze on'),
	event('squeezeOff', 'Конец сжатия', 'Squeeze off'),
	event('heatOn', 'Перегрев или перепроданность', 'Heat on', [['state', 'Накал', 'Heat', 'text']]),
	event('heatOff', 'Конец перегрева', 'Heat off', [['state', 'Накал', 'Heat', 'text']]),
	event('weatherChange', 'Смена погоды', 'Weather change', [
		['state', 'Погода', 'Weather', 'text'],
		['from', 'Было', 'Before', 'text'],
	]),
];

/** Id каталога по виду: значения, состояния и события. */
export const SIGNAL_VALUE_IDS: readonly string[] = signalCatalog.filter((d) => d.kind === 'value').map((d) => d.id);
export const SIGNAL_STATE_IDS: readonly string[] = signalCatalog.filter((d) => d.kind === 'state').map((d) => d.id);
export const SIGNAL_EVENT_IDS: readonly string[] = signalCatalog.filter((d) => d.kind === 'event').map((d) => d.id);
