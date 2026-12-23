// Стиль графика (design Р4, Р6): поля тех же видов, что поля нод (`NodeField`), с умолчаниями и
// группами. Стиль — JSON значений полей; хозяин хранит его где хочет («Библиотека» на сайте),
// плагин читает его только через `normalizeStyle`: недостающее — умолчанием, чужое отбрасывается.
//
// У `NodeField` нет группы, поэтому группы — отдельным списком `styleGroups` (id полей по порядку).
// Группы — разделы правой панели владельца (эскиз 2026-12-18, add-chart-tool design «Переделка
// панели»): «Фон», «Шкалы», «Заголовок», «Подпись», «Вид». Раздел «Котировка» (часовой пояс) и
// «Кадр/Видео» — не стиль: пояс — `props.utcOffset`, остальное — настройки хозяина.
//
// Файлы — ссылки (`LayerFileRef`), вида поля для них в договоре нет: поля `bgMedia` и `fgMedia`
// объявлены как `text`, а `styleFileFields` говорит хозяину, что вместо ввода текста там выбор
// файла (картинка или видео) и значение — `LayerFileRef` или null.
//
// Старые стили (до 2026-12-18; сохранены в «Библиотеке» и в настройках экземпляров) узнаются по
// ключам, которых в новом стиле нет (`LEGACY_KEYS`), и переводятся `fromLegacy`: имена полей,
// доли → проценты, отступы в точках → проценты кадра 1920×1080, картинка фона → `bgMedia`.
// Часовой пояс старого стиля (`utcOffset`) сохраняется ключом вне полей — запасной вариант, когда
// хозяин не передал `props.utcOffset`.
//
// 3D-вид (линия 0.2, openspec/changes/add-chart-3d, design Д3): поле `view` (`2d` / `3d`) — первым
// в «Виде»; мир — ключ `world` вне полей (формат `World3DV1`, `kit/world3d/`): `normalizeStyle`
// кладёт его всегда (нет — `defaultWorld`), в мире ровно один объект `chart` — сам слой. Поля мира
// для редактора хозяина — экспорт `worldSchema` (`kit/world3d/schema.ts`). Стили 0.1 — плоские.
//
// Заголовок столбиком (add-chart-title-layout): `titleLayout` — `row` (в строку, как было) или `stack` (столбиком,
// как у образца Den: пара, подзаголовок, крупная цена, изменение за 24 ч). Поля столбика показываются только при
// `stack` (`showIf`): у каждой строки показ, шрифт, размер и цвет; первой строки — общие с строкой `titleText`,
// `titleFont`, `titleSize`, `titleColor`, показы цены и изменения — общие галочки `titleShowPrice`, `titleShowChange`.
// Старый стиль без `titleLayout` — в строку: его кадр не меняется.
//
// «Индикаторы» (add-scene-widgets Д5, add-chart-3d 6.1): группа `indicators` после «Вида» — линии EMA и полосы
// Боллинджера (показ, периоды, цвета, толщина; в плоском виде рисует `render/indicators.ts`, в 3D — ленты и
// полоса объекта `chart`, 6.2: числа те же, вид полосы в 3D — поле `bbPlace3d`) и параметры сигналов (периоды RSI
// и ATR, пороги накала, «погоды» и сжатия, готовность) — их читают линии, данные слоя (`signals`) и плашки сцены.
// Умолчания — числа §4 образца Den; пороги скрыты, пока стоит «Пороги сигналов — по умолчанию» (так поле назвал
// владелец 2026-12-23; прежде — «как у Den») и тогда не действуют: расчёт берёт умолчания (`readStyle`). Линии выключены:
// пресеты и кадры до группы не меняются.

import type { FieldCondition, FieldValue, LayerFileRef, LocalText, NodeField } from '../../kit/plugin/contract';
import type { IndicatorParams, Thresholds } from './market/market';
import type { EventParams } from './market/events';
import { defaultChartObject, defaultWorld } from '../../kit/world3d/defaults';
import { normalizeWorld } from '../../kit/world3d/normalize';
import type { World3DV1 } from '../../kit/world3d/types';

export type ChartKind = 'candles' | 'hollow' | 'wax' | 'ohlc' | 'line' | 'area' | 'mountains' | 'comet';
export type FgBlend = 'normal' | 'screen' | 'multiply' | 'add';
export type ChartView = '2d' | '3d';

/** Значения стиля с типами — то, что рисует слой. Проценты — 0…100. */
export type ChartStyle = {
	// «Фон»
	bgKind: 'color' | 'gradient';
	bgColor: string;
	bgColor2: string;
	bgAngle: number;
	bgMedia: LayerFileRef | null;
	bgMediaFit: 'cover' | 'contain' | 'stretch';
	bgMediaOpacity: number;
	showGrid: boolean;
	gridColor: string;
	gridOpacity: number;
	gridStyle: 'solid' | 'dashed' | 'dotted';
	fgMedia: LayerFileRef | null;
	fgBlend: FgBlend;
	fgOpacity: number;
	/** Отступы, % кадра: сверху и снизу — от высоты, слева и справа — от ширины. */
	padTop: number;
	padBottom: number;
	padLeft: number;
	padRight: number;
	// «Шкалы»
	scaleFont: string;
	scaleSize: number;
	scaleColor: string;
	priceDecimals: string;
	lang: 'ru' | 'en';
	showPriceScale: boolean;
	priceScaleSide: 'left' | 'right';
	showTimeScale: boolean;
	showAxisLines: boolean;
	axisColor: string;
	showLastPrice: boolean;
	lastPriceLine: boolean;
	lastPriceColorBy: 'candle' | 'custom';
	lastPriceColor: string;
	lastPriceTextColor: string;
	// «Заголовок»
	showTitle: boolean;
	titleText: string;
	titleShowPrice: boolean;
	titleShowChange: boolean;
	titleFont: string;
	titleSize: number;
	titleColor: string;
	titleSide: 'top' | 'bottom';
	titleAlign: 'left' | 'center' | 'right';
	/**
	 * Раскладка заголовка (add-chart-title-layout): `row` — одна строка (текст, цена, изменение — как было);
	 * `stack` — столбиком, как у образца Den: пара, подзаголовок, крупная цена, изменение за 24 ч.
	 * Столбик: `titleShowPair` + текст `titleText`, шрифт/размер/цвет заголовка; `titleSub*` — подзаголовок;
	 * цена — `titleShowPrice`, `titlePrice*`; изменение — `titleShowChange`, `titleChange*`.
	 */
	titleLayout: 'row' | 'stack';
	titleShowPair: boolean;
	titleSubShow: boolean;
	titleSubText: string;
	titleSubUpper: boolean;
	titleSubFont: string;
	titleSubSize: number;
	titleSubColor: string;
	titlePriceFont: string;
	titlePriceSize: number;
	/** Цвет цены: по последнему изменению цены, по свече (рост / падение), свой. */
	titlePriceColorBy: 'tick' | 'candle' | 'custom';
	titlePriceColor: string;
	/** Период изменения: за 24 ч (у источника без круглосуточных торгов — за день) или от начала окна (как в строке). */
	titleChangeBasis: '24h' | 'window';
	/** Подпись перед числами как написана; пусто — по периоду: «24h», «за день» / «day», от начала окна — без подписи. */
	titleChangeLabel: string;
	titleChangeAbs: boolean;
	titleChangePct: boolean;
	titleChangeFont: string;
	titleChangeSize: number;
	titleChangeColor: string;
	// «Подпись»
	showCaption: boolean;
	captionText: string;
	captionFont: string;
	captionSize: number;
	captionColor: string;
	captionSide: 'top' | 'bottom';
	captionAlign: 'left' | 'center' | 'right';
	// «Вид»
	/** Плоский или объёмный (3D) — линия 0.2. */
	view: ChartView;
	kind: ChartKind;
	upColor: string;
	downColor: string;
	/** Ширина свечи, % места свечи; объёмы — той же ширины. */
	candleWidth: number;
	lineColor: string;
	lineWidth: number;
	areaOpacity: number;
	/** Восковые свечи: доля цвета воска в цвете тела, %. */
	waxTone: number;
	flameColorBy: 'fixed' | 'candle';
	flameColor: string;
	/** Ореол пламени, %. */
	flameGlow: number;
	/** Дрожание пламени, %. */
	flicker: number;
	/** Потёки воска (нижняя тень). */
	drips: boolean;
	// «Горы» (9.13): цена закрытия — гребень, залитый до низа графика.
	mountainColor: string;
	mountainShade: string;
	/** Линия гребня — цена: свой цвет или по движению окна; толщина, точки. */
	ridgeLineColorBy: 'fixed' | 'trend';
	ridgeLineColor: string;
	ridgeLineWidth: number;
	/** Дальних хребтов за главным: '0'–'2'. */
	ridges: '0' | '1' | '2';
	/** Снег на самой высокой вершине окна и подпись «макс» над ней. */
	snow: boolean;
	snowColor: string;
	/** Туман внизу, %. */
	fog: number;
	fogColor: string;
	climber: boolean;
	climberColor: string;
	/** Размер альпиниста, % обычного. */
	climberSize: number;
	// «Комета» (9.14).
	cometColorBy: 'fixed' | 'trend';
	cometColor: string;
	/** Длина хвоста, % видимого окна. */
	tailLength: number;
	/** Искры за головой, %. */
	particles: number;
	windowSize: number;
	showVolume: boolean;
	/** Способ показа объёма; `auto` — по виду графика (`render/volume.ts`). */
	volumeKind: 'auto' | 'bars' | 'area' | 'bubbles' | 'heat' | 'stalagmites';
	volumeIntensity: number;
	/** Высота объёмов, % области графика. */
	volumeHeight: number;
	/** Высота тепловой полосы объёма, % области графика (у неё своя: полоса низкая). */
	heatHeight: number;
	// «Индикаторы»
	/** Линии EMA за свечами: быстрая и медленная (числа — те же, что у `signals`). */
	emaShow: boolean;
	emaFastPeriod: number;
	emaSlowPeriod: number;
	emaFastColor: string;
	emaSlowColor: string;
	/** Толщина линий EMA, точки. */
	emaWidth: number;
	/** Полосы Боллинджера за свечами: заливка и две кромки. */
	bbShow: boolean;
	bbPeriod: number;
	/** Ширина полос в квадратичных отклонениях (σ). */
	bbMultiplier: number;
	bbColor: string;
	/** Заливка полос, % непрозрачности. */
	bbFillOpacity: number;
	/** Толщина кромок полос, точки. */
	bbWidth: number;
	/** Полоса в 3D (add-chart-3d 6.2): занавес за свечами или дорожка на полу под ними. */
	bbPlace3d: 'curtain' | 'floor';
	/** Пороги сигналов — числа образца; выключено — свои (поля ниже). */
	signalDefaults: boolean;
	rsiPeriod: number;
	/** Накал RSI: вход выше, выход ниже. */
	heatHotEnter: number;
	heatHotExit: number;
	/** Перепроданность RSI: вход ниже, выход выше. */
	heatColdEnter: number;
	heatColdExit: number;
	atrPeriod: number;
	/** «Погода»: окно среднего размаха, свечей; ATR ÷ размах — пороги штиля и шторма (вход / держится до). */
	weatherWindow: number;
	weatherCalmEnter: number;
	weatherCalmExit: number;
	weatherStormEnter: number;
	weatherStormExit: number;
	/** Сжатие: ширина полосы ниже средней за окно, % (вход) и выход, %; значений ширины нужно больше `squeezeMin`. */
	squeezeEnter: number;
	squeezeExit: number;
	squeezeWindow: number;
	squeezeMin: number;
	/** Готовность источника: закрытых свечей не меньше. */
	minCandles: number;
	/** Состояния с гистерезисом пересчитываются раз в столько мс времени кадра. */
	evalMs: number;
	// События графика (add-stream-reactions Д1): пункт и правила §4 образца — те же числа, что у сигналов.
	/** Пункт в цене для событий («крупная свеча», «рывок»): 0 — шаг цены инструмента (или по знакам цены, как у шкалы). */
	point: number;
	/** Крупная свеча: тело закрытой больше `bigCandleK` × среднее тело `bigCandleWindow` предыдущих и не меньше `bigCandleMinPoints` пунктов. */
	bigCandleK: number;
	bigCandleWindow: number;
	bigCandleMinPoints: number;
	/** Серия: от `streakFrom` свечей одного цвета подряд, далее шагом `streakStep`. */
	streakFrom: number;
	streakStep: number;
	/** Рывок: движение за `pumpWindowSec` секунд не меньше max(`pumpAtrK` × ATR, `pumpMinPoints` пунктов), истории цены нужно `pumpHistorySec` секунд. */
	pumpWindowSec: number;
	pumpAtrK: number;
	pumpMinPoints: number;
	pumpHistorySec: number;
	/** Часовой пояс старого стиля (ключ вне полей); `props.utcOffset` сильнее. */
	utcOffset?: number;
	/** 3D-мир (ключ вне полей): есть всегда после `normalizeStyle`. */
	world: World3DV1;
};

/** Подпись источника по умолчанию — когда текст подписи пуст. */
export const DEFAULT_CAPTION = '{source} · {name} · {interval} · {delay}';
/** Заголовок по умолчанию — когда текст заголовка пуст. */
export const DEFAULT_TITLE = '{name}';
/** Подзаголовок столбика по умолчанию (add-chart-title-layout): «BITCOIN · TETHER · 1M». */
export const DEFAULT_SUBTITLE = '{fullname} · {interval}';

const D: Omit<ChartStyle, 'utcOffset' | 'world'> = {
	bgKind: 'color',
	bgColor: '#131722',
	bgColor2: '#1e222d',
	bgAngle: 180,
	bgMedia: null,
	bgMediaFit: 'cover',
	bgMediaOpacity: 100,
	showGrid: true,
	gridColor: '#2a2e39',
	gridOpacity: 100,
	gridStyle: 'solid',
	fgMedia: null,
	fgBlend: 'normal',
	fgOpacity: 100,
	padTop: 2,
	padBottom: 2,
	padLeft: 2,
	padRight: 2,

	scaleFont: 'Arial',
	scaleSize: 12,
	scaleColor: '#b2b5be',
	priceDecimals: 'auto',
	lang: 'ru',
	showPriceScale: true,
	priceScaleSide: 'right',
	showTimeScale: true,
	showAxisLines: true,
	axisColor: '#363a45',
	showLastPrice: true,
	lastPriceLine: true,
	lastPriceColorBy: 'candle',
	lastPriceColor: '#2962ff',
	lastPriceTextColor: '#ffffff',

	showTitle: true,
	titleText: DEFAULT_TITLE,
	titleShowPrice: true,
	titleShowChange: true,
	titleFont: 'Arial',
	titleSize: 22,
	titleColor: '#d1d4dc',
	titleSide: 'top',
	titleAlign: 'left',
	titleLayout: 'row',
	titleShowPair: true,
	titleSubShow: true,
	titleSubText: DEFAULT_SUBTITLE,
	titleSubUpper: true,
	titleSubFont: 'Arial',
	titleSubSize: 15,
	titleSubColor: '#787b86',
	titlePriceFont: 'JetBrains Mono',
	titlePriceSize: 64,
	titlePriceColorBy: 'tick',
	titlePriceColor: '#d1d4dc',
	titleChangeBasis: '24h',
	titleChangeLabel: '',
	titleChangeAbs: true,
	titleChangePct: true,
	titleChangeFont: 'JetBrains Mono',
	titleChangeSize: 19,
	titleChangeColor: '#787b86',

	showCaption: true,
	captionText: DEFAULT_CAPTION,
	captionFont: 'Arial',
	captionSize: 12,
	captionColor: '#787b86',
	captionSide: 'bottom',
	captionAlign: 'left',

	view: '2d',
	kind: 'candles',
	upColor: '#26a69a',
	downColor: '#ef5350',
	candleWidth: 70,
	lineColor: '#2962ff',
	lineWidth: 2,
	areaOpacity: 30,
	waxTone: 35,
	flameColorBy: 'fixed',
	flameColor: '#ffb547',
	flameGlow: 60,
	flicker: 40,
	drips: true,
	mountainColor: '#5b6478',
	mountainShade: '#1c2030',
	ridgeLineColorBy: 'fixed',
	ridgeLineColor: '#f4f6fb',
	ridgeLineWidth: 2.5,
	ridges: '0',
	snow: true,
	snowColor: '#f4f7fb',
	fog: 12,
	fogColor: '#c9d3e3',
	climber: true,
	climberColor: '#151821',
	climberSize: 100,
	cometColorBy: 'fixed',
	cometColor: '#ffd166',
	tailLength: 100,
	particles: 50,
	windowSize: 80,
	showVolume: true,
	volumeKind: 'auto',
	volumeIntensity: 50,
	volumeHeight: 20,
	heatHeight: 7,
	// «Индикаторы»: линии выключены (кадры и пресеты до группы не меняются); числа — §4 образца Den.
	emaShow: false,
	emaFastPeriod: 9,
	emaSlowPeriod: 21,
	emaFastColor: '#FFC24B',
	emaSlowColor: '#7C8CFF',
	emaWidth: 1.5,
	bbShow: false,
	bbPeriod: 20,
	bbMultiplier: 2,
	bbColor: '#5CC8FF',
	bbFillOpacity: 7,
	bbWidth: 1,
	bbPlace3d: 'curtain',
	signalDefaults: true,
	rsiPeriod: 14,
	heatHotEnter: 70,
	heatHotExit: 65,
	heatColdEnter: 30,
	heatColdExit: 35,
	atrPeriod: 14,
	weatherWindow: 60,
	weatherCalmEnter: 0.7,
	weatherCalmExit: 0.8,
	weatherStormEnter: 1.45,
	weatherStormExit: 1.25,
	squeezeEnter: 55,
	squeezeExit: 80,
	squeezeWindow: 60,
	squeezeMin: 30,
	minCandles: 25,
	evalMs: 400,
	// События: числа §4 образца (пункт 0 — шаг цены инструмента).
	point: 0,
	bigCandleK: 2.6,
	bigCandleWindow: 20,
	bigCandleMinPoints: 1.5,
	streakFrom: 4,
	streakStep: 2,
	pumpWindowSec: 20,
	pumpAtrK: 0.9,
	pumpMinPoints: 1.5,
	pumpHistorySec: 15,
};

const L = (ru: string, en: string): LocalText => ({ ru, en });
/** Вариант выбора; `showIf` — когда вариант предлагают (у «Вида графика» — виды без объёмной версии только в плоском). */
const opt = (value: string, ru: string, en: string, showIf?: FieldCondition) => ({ value, label: L(ru, en), ...(showIf ? { showIf } : {}) });
const when = (param: keyof ChartStyle, ...values: (string | boolean)[]) => ({ param, in: values });
/**
 * Поле плоского вида: в 3D его не читает никто (add-chart-3d, «2D-поля в 3D: скрыты до объёмной версии») —
 * скрыто, пока `view` = '3d'; значение остаётся в стиле, назад в 2D — как было. Зависящие от такого поля
 * (`in`) скрываются сами.
 */
const flat = { param: 'view', in: ['2d'] };
const flatAnd = (cond: { param: string; in: (string | boolean)[] }) => ({ all: [flat, cond] });
/**
 * Поля вида, у которого пока нет объёмной версии (полые, OHLC, горы): в 3D скрыты, в 3D такой вид рисуется свечами. Сам
 * «Вид графика» в 3D виден: объёмные — «Свечи», «Восковые свечи» (add-chart-3d 4а.3), «Линия», «Область», «Комета» (4а.4).
 */
const kindFlat = (...values: string[]) => flatAnd(when('kind', ...values));
/** Только в объёмном виде (условие поля и `view` = '3d'). */
const deepAnd = (cond: { param: string; in: (string | boolean)[] }) => ({ all: [{ param: 'view', in: ['3d'] }, cond] });
/** Заголовок столбиком (add-chart-title-layout) и строка столбика включена. */
const stack = { all: [{ param: 'showTitle', in: [true] }, { param: 'titleLayout', in: ['stack'] }] };
const stackLine = (toggle: keyof ChartStyle) => ({ all: [...stack.all, { param: toggle, in: [true] }] });
/** Поле файла выбрано (пустое значение условия — нет файла). */
const hasFile = (param: keyof ChartStyle) => ({ param, notIn: [''] });
/**
 * Стиль показывает строку изменения за 24 ч столбика: слою нужна база — тикер источника или часовые свечи
 * (`change24-feed.ts`). График «в строку» и столбик без строки лишних запросов не шлёт.
 */
export const needsChange24 = (s: Pick<ChartStyle, 'showTitle' | 'titleLayout' | 'titleShowChange' | 'titleChangeBasis'>): boolean =>
	s.showTitle && s.titleLayout === 'stack' && s.titleShowChange && s.titleChangeBasis === '24h';
/** Стиль показывает цену столбика цветом «по тику»: слою нужно направление последнего тика (`market/tick.ts`). */
export const needsTick = (s: Pick<ChartStyle, 'showTitle' | 'titleLayout' | 'titleShowPrice' | 'titlePriceColorBy'>): boolean =>
	s.showTitle && s.titleLayout === 'stack' && s.titleShowPrice && s.titlePriceColorBy === 'tick';
/** Стиль рисует линии индикаторов (EMA или полосы) — в плоском виде и в 3D. */
export const needsIndicators = (s: Pick<ChartStyle, 'emaShow' | 'bbShow'>): boolean => s.emaShow || s.bbShow;
/** Периоды индикаторов из стиля — для `market/` (линии, состояния, данные слоя). */
export const indicatorParamsOf = (s: Pick<ChartStyle, 'emaFastPeriod' | 'emaSlowPeriod' | 'bbPeriod' | 'bbMultiplier' | 'rsiPeriod' | 'atrPeriod' | 'weatherWindow' | 'squeezeWindow' | 'squeezeMin'>): IndicatorParams => ({
	emaFastPeriod: s.emaFastPeriod,
	emaSlowPeriod: s.emaSlowPeriod,
	bbPeriod: s.bbPeriod,
	bbMultiplier: s.bbMultiplier,
	rsiPeriod: s.rsiPeriod,
	atrPeriod: s.atrPeriod,
	weatherWindow: s.weatherWindow,
	squeezeWindow: s.squeezeWindow,
	squeezeMin: s.squeezeMin,
});
/** Параметры событий из стиля — для `market/events.ts` (add-stream-reactions Д1). */
export const eventParamsOf = (s: Pick<ChartStyle, 'point' | 'bigCandleK' | 'bigCandleWindow' | 'bigCandleMinPoints' | 'streakFrom' | 'streakStep' | 'pumpWindowSec' | 'pumpAtrK' | 'pumpMinPoints' | 'pumpHistorySec'>): EventParams => ({
	point: s.point,
	bigCandleK: s.bigCandleK,
	bigCandleWindow: s.bigCandleWindow,
	bigCandleMinPoints: s.bigCandleMinPoints,
	streakFrom: s.streakFrom,
	streakStep: s.streakStep,
	pumpWindowSec: s.pumpWindowSec,
	pumpAtrK: s.pumpAtrK,
	pumpMinPoints: s.pumpMinPoints,
	pumpHistorySec: s.pumpHistorySec,
});
/** Пороги состояний из стиля — для `market/` (накал, «погода», сжатие). */
export const indicatorThresholdsOf = (s: Pick<ChartStyle, 'heatHotEnter' | 'heatHotExit' | 'heatColdEnter' | 'heatColdExit' | 'weatherCalmEnter' | 'weatherCalmExit' | 'weatherStormEnter' | 'weatherStormExit' | 'squeezeEnter' | 'squeezeExit' | 'squeezeMin'>): Thresholds => ({
	heat: { hotEnter: s.heatHotEnter, hotExit: s.heatHotExit, coldEnter: s.heatColdEnter, coldExit: s.heatColdExit },
	weather: { calmEnter: s.weatherCalmEnter, calmExit: s.weatherCalmExit, stormEnter: s.weatherStormEnter, stormExit: s.weatherStormExit },
	squeeze: { enter: s.squeezeEnter, exit: s.squeezeExit, min: s.squeezeMin },
});
const pct = (id: keyof ChartStyle, label: LocalText, min = 0, max = 100, extra: Partial<NodeField> = {}): NodeField => ({ id, kind: 'slider', label, default: D[id as keyof typeof D] as number, min, max, step: 1, ...extra });
const SIDES = [opt('top', 'Сверху', 'Top'), opt('bottom', 'Снизу', 'Bottom')];
const ALIGNS = [opt('left', 'Слева', 'Left'), opt('center', 'По центру', 'Center'), opt('right', 'Справа', 'Right')];
const TEMPLATE_VARS = L(
	'Переменные: {name} — название, {fullname} — полные названия («Биткоин · Тезер»), {symbol} — код, {source} — источник, {interval} — интервал, {delay} — задержка данных. Пустая переменная пропадает вместе с разделителем; пустой текст — как по умолчанию',
	'Variables: {name}, {fullname} (full names, “Bitcoin · Tether”), {symbol}, {source}, {interval}, {delay} (data delay). An empty variable disappears with its separator; empty text — the default',
);

type Group = { id: string; title: LocalText; fields: NodeField[] };

const GROUPS: Group[] = [
	{
		id: 'background',
		title: L('Фон', 'Background'),
		fields: [
			{ id: 'bgKind', kind: 'segmented', label: L('Фон', 'Background'), default: D.bgKind, options: [opt('color', 'Цвет', 'Color'), opt('gradient', 'Градиент', 'Gradient')], showIf: flat },
			{ id: 'bgColor', kind: 'color', label: L('Цвет фона', 'Background color'), default: D.bgColor, showIf: flat },
			{ id: 'bgColor2', kind: 'color', label: L('Второй цвет', 'Second color'), default: D.bgColor2, showIf: when('bgKind', 'gradient') },
			{ id: 'bgAngle', kind: 'slider', label: L('Угол градиента, °', 'Gradient angle, °'), default: D.bgAngle, min: 0, max: 360, step: 1, showIf: when('bgKind', 'gradient') },
			{
				id: 'bgMedia',
				kind: 'text',
				label: L('Картинка или видео поверх фона', 'Image or video over the background'),
				hint: L('Файл выбирает хозяин; значение — ссылка на файл (LayerFileRef). Видео — по кругу', 'The host picks the file; the value is a LayerFileRef. Video loops'),
				default: D.bgMedia,
			},
			{
				id: 'bgMediaFit',
				kind: 'segmented',
				label: L('Вписать', 'Fit'),
				default: D.bgMediaFit,
				options: [opt('cover', 'Заполнить', 'Cover'), opt('contain', 'Целиком', 'Contain'), opt('stretch', 'Растянуть', 'Stretch')],
				showIf: hasFile('bgMedia'),
			},
			pct('bgMediaOpacity', L('Непрозрачность картинки, %', 'Image opacity, %'), 0, 100, { showIf: hasFile('bgMedia') }),
			{ id: 'showGrid', kind: 'checkbox', label: L('Сетка', 'Grid'), default: D.showGrid, showIf: flat },
			{ id: 'gridColor', kind: 'color', label: L('Цвет сетки', 'Grid color'), default: D.gridColor, showIf: when('showGrid', true) },
			pct('gridOpacity', L('Непрозрачность сетки, %', 'Grid opacity, %'), 0, 100, { showIf: when('showGrid', true) }),
			{
				id: 'gridStyle',
				kind: 'segmented',
				label: L('Линии сетки', 'Grid lines'),
				default: D.gridStyle,
				options: [opt('solid', 'Сплошные', 'Solid'), opt('dashed', 'Штрих', 'Dashed'), opt('dotted', 'Точки', 'Dotted')],
				showIf: when('showGrid', true),
			},
			{
				id: 'fgMedia',
				kind: 'text',
				label: L('Передний план', 'Foreground'),
				hint: L('Картинка или видео поверх всего графика (снег, дождь); видео — по кругу', 'Image or video over the whole chart (snow, rain); video loops'),
				default: D.fgMedia,
			},
			{
				id: 'fgBlend',
				kind: 'select',
				label: L('Наложение', 'Blend'),
				default: D.fgBlend,
				options: [opt('normal', 'Обычное', 'Normal'), opt('screen', 'Экран', 'Screen'), opt('multiply', 'Умножение', 'Multiply'), opt('add', 'Сложение', 'Add')],
				showIf: hasFile('fgMedia'),
			},
			pct('fgOpacity', L('Непрозрачность переднего плана, %', 'Foreground opacity, %'), 0, 100, { showIf: hasFile('fgMedia') }),
			{ id: 'padTop', kind: 'slider', label: L('Отступ сверху, % кадра', 'Top padding, % of frame'), default: D.padTop, min: 0, max: 40, step: 0.5 },
			{ id: 'padBottom', kind: 'slider', label: L('Отступ снизу, % кадра', 'Bottom padding, % of frame'), default: D.padBottom, min: 0, max: 40, step: 0.5 },
			{ id: 'padLeft', kind: 'slider', label: L('Отступ слева, % кадра', 'Left padding, % of frame'), default: D.padLeft, min: 0, max: 40, step: 0.5 },
			{ id: 'padRight', kind: 'slider', label: L('Отступ справа, % кадра', 'Right padding, % of frame'), default: D.padRight, min: 0, max: 40, step: 0.5 },
		],
	},
	{
		id: 'scales',
		title: L('Шкалы', 'Scales'),
		fields: [
			{ id: 'scaleFont', kind: 'font', label: L('Шрифт шкал', 'Scale font'), default: D.scaleFont },
			{ id: 'scaleSize', kind: 'slider', label: L('Размер подписей шкал', 'Scale label size'), default: D.scaleSize, min: 8, max: 48, step: 1 },
			{ id: 'scaleColor', kind: 'color', label: L('Цвет подписей шкал', 'Scale label color'), default: D.scaleColor },
			{
				id: 'priceDecimals',
				kind: 'select',
				label: L('Знаков после запятой', 'Decimals'),
				hint: L('«Сами» — как шаг цены у источника', '“Auto” — by the source price step'),
				default: D.priceDecimals,
				options: [opt('auto', 'Сами', 'Auto'), ...['0', '1', '2', '3', '4', '5', '6', '8'].map((n) => ({ value: n }))],
			},
			{ id: 'lang', kind: 'segmented', label: L('Язык подписей', 'Label language'), default: D.lang, options: [opt('ru', 'Русский', 'Russian'), opt('en', 'English', 'English')] },
			{ id: 'showPriceScale', kind: 'checkbox', label: L('Шкала цены', 'Price scale'), default: D.showPriceScale },
			{
				id: 'priceScaleSide',
				kind: 'segmented',
				label: L('Сторона шкалы цены', 'Price scale side'),
				default: D.priceScaleSide,
				options: [opt('left', 'Слева', 'Left'), opt('right', 'Справа', 'Right')],
				showIf: flatAnd(when('showPriceScale', true)),
			},
			{ id: 'showTimeScale', kind: 'checkbox', label: L('Шкала времени', 'Time scale'), default: D.showTimeScale, showIf: flat },
			{ id: 'showAxisLines', kind: 'checkbox', label: L('Линии осей', 'Axis lines'), default: D.showAxisLines, showIf: flat },
			{ id: 'axisColor', kind: 'color', label: L('Цвет линий осей', 'Axis line color'), default: D.axisColor, showIf: when('showAxisLines', true) },
			{ id: 'showLastPrice', kind: 'checkbox', label: L('Последняя цена', 'Last price'), hint: L('Плашка на шкале цены', 'Label on the price scale'), default: D.showLastPrice },
			{ id: 'lastPriceLine', kind: 'checkbox', label: L('Линия последней цены', 'Last price line'), default: D.lastPriceLine, showIf: flatAnd(when('showLastPrice', true)) },
			{
				id: 'lastPriceColorBy',
				kind: 'segmented',
				label: L('Цвет плашки и линии', 'Label and line color'),
				default: D.lastPriceColorBy,
				options: [opt('candle', 'По свече', 'By candle'), opt('custom', 'Свой', 'Custom')],
				showIf: when('showLastPrice', true),
			},
			{ id: 'lastPriceColor', kind: 'color', label: L('Свой цвет', 'Custom color'), default: D.lastPriceColor, showIf: { all: [when('showLastPrice', true), when('lastPriceColorBy', 'custom')] } },
			{ id: 'lastPriceTextColor', kind: 'color', label: L('Текст плашки', 'Label text'), default: D.lastPriceTextColor, showIf: when('showLastPrice', true) },
		],
	},
	{
		id: 'title',
		title: L('Заголовок', 'Title'),
		fields: [
			{ id: 'showTitle', kind: 'checkbox', label: L('Заголовок', 'Title'), default: D.showTitle },
			{
				id: 'titleLayout',
				kind: 'segmented',
				label: L('Раскладка', 'Layout'),
				hint: L('Столбиком — пара, подзаголовок, крупная цена и изменение за 24 ч друг под другом', 'Stacked — pair, subtitle, big price and 24h change one under another'),
				default: D.titleLayout,
				options: [opt('row', 'В строку', 'In a row'), opt('stack', 'Столбиком', 'Stacked')],
				showIf: when('showTitle', true),
			},
			{ id: 'titleText', kind: 'text', label: L('Текст', 'Text'), hint: TEMPLATE_VARS, default: D.titleText, showIf: when('showTitle', true) },
			{ id: 'titleShowPrice', kind: 'checkbox', label: L('Цена', 'Price'), default: D.titleShowPrice, showIf: when('showTitle', true) },
			{ id: 'titleShowChange', kind: 'checkbox', label: L('Изменение', 'Change'), hint: L('В строку — проценты от начала окна; столбиком — четвёртая строка', 'In a row — percent from the window start; stacked — the fourth line'), default: D.titleShowChange, showIf: when('showTitle', true) },
			{ id: 'titleFont', kind: 'font', label: L('Шрифт', 'Font'), hint: L('Столбиком — шрифт пары, первой строки', 'Stacked — the font of the pair, the first line'), default: D.titleFont, showIf: when('showTitle', true) },
			{ id: 'titleSize', kind: 'slider', label: L('Размер', 'Size'), hint: L('Столбиком — размер пары, первой строки', 'Stacked — the size of the pair, the first line'), default: D.titleSize, min: 10, max: 96, step: 1, showIf: when('showTitle', true) },
			{ id: 'titleColor', kind: 'color', label: L('Цвет', 'Color'), hint: L('Изменение — цветами роста и падения; столбиком — цвет пары, первой строки', 'Change uses the up and down colors; stacked — the color of the pair, the first line'), default: D.titleColor, showIf: when('showTitle', true) },
			{ id: 'titleSide', kind: 'segmented', label: L('Место', 'Position'), default: D.titleSide, options: SIDES, showIf: when('showTitle', true) },
			{ id: 'titleAlign', kind: 'segmented', label: L('Выравнивание', 'Alignment'), default: D.titleAlign, options: ALIGNS, showIf: when('showTitle', true) },
			// Столбиком (add-chart-title-layout): у каждой строки — свой показ, шрифт, размер и цвет.
			{ id: 'titleShowPair', kind: 'checkbox', label: L('Пара (текст выше)', 'Pair (the text above)'), default: D.titleShowPair, showIf: stack },
			{ id: 'titleSubShow', kind: 'checkbox', label: L('Подзаголовок', 'Subtitle'), default: D.titleSubShow, showIf: stack },
			{ id: 'titleSubText', kind: 'text', label: L('Текст подзаголовка', 'Subtitle text'), hint: TEMPLATE_VARS, default: D.titleSubText, showIf: stackLine('titleSubShow') },
			{ id: 'titleSubUpper', kind: 'checkbox', label: L('Заглавными', 'Uppercase'), default: D.titleSubUpper, showIf: stackLine('titleSubShow') },
			{ id: 'titleSubFont', kind: 'font', label: L('Шрифт подзаголовка', 'Subtitle font'), default: D.titleSubFont, showIf: stackLine('titleSubShow') },
			{ id: 'titleSubSize', kind: 'slider', label: L('Размер подзаголовка', 'Subtitle size'), default: D.titleSubSize, min: 8, max: 64, step: 1, showIf: stackLine('titleSubShow') },
			{ id: 'titleSubColor', kind: 'color', label: L('Цвет подзаголовка', 'Subtitle color'), default: D.titleSubColor, showIf: stackLine('titleSubShow') },
			{ id: 'titlePriceFont', kind: 'font', label: L('Шрифт цены', 'Price font'), default: D.titlePriceFont, showIf: stackLine('titleShowPrice') },
			{ id: 'titlePriceSize', kind: 'slider', label: L('Размер цены', 'Price size'), default: D.titlePriceSize, min: 10, max: 160, step: 1, showIf: stackLine('titleShowPrice') },
			{
				id: 'titlePriceColorBy',
				kind: 'segmented',
				label: L('Цвет цены', 'Price color'),
				hint: L('«По тику» — по последнему изменению цены: выросла — цвет роста, упала — падения', '“By tick” — by the last price move: up — the up color, down — the down color'),
				default: D.titlePriceColorBy,
				options: [opt('tick', 'По тику', 'By tick'), opt('candle', 'По свече', 'By candle'), opt('custom', 'Свой', 'Custom')],
				showIf: stackLine('titleShowPrice'),
			},
			{ id: 'titlePriceColor', kind: 'color', label: L('Свой цвет цены', 'Custom price color'), default: D.titlePriceColor, showIf: { all: [stackLine('titleShowPrice'), when('titlePriceColorBy', 'custom')] } },
			{
				id: 'titleChangeBasis',
				kind: 'segmented',
				label: L('Период изменения', 'Change period'),
				hint: L('«За 24 ч» — от цены сутки назад по истории (на Мосбирже — от закрытия прошлого дня); «От начала окна» — как в строке', '“24h” — from the price a day ago by history (MOEX — from the previous close); “From window start” — as in the row'),
				default: D.titleChangeBasis,
				options: [opt('24h', 'За 24 ч', '24h'), opt('window', 'От начала окна', 'From window start')],
				showIf: stackLine('titleShowChange'),
			},
			{ id: 'titleChangeLabel', kind: 'text', label: L('Подпись изменения', 'Change label'), hint: L('Пусто — по периоду: «24h», на Мосбирже «за день»; от начала окна — без подписи', 'Empty — by the period: “24h”, “day” on MOEX; from the window start — no label'), default: D.titleChangeLabel, showIf: stackLine('titleShowChange') },
			{ id: 'titleChangeAbs', kind: 'checkbox', label: L('Изменение числом', 'Change as a value'), default: D.titleChangeAbs, showIf: stackLine('titleShowChange') },
			{ id: 'titleChangePct', kind: 'checkbox', label: L('Изменение в %', 'Change in %'), default: D.titleChangePct, showIf: stackLine('titleShowChange') },
			{ id: 'titleChangeFont', kind: 'font', label: L('Шрифт изменения', 'Change font'), default: D.titleChangeFont, showIf: stackLine('titleShowChange') },
			{ id: 'titleChangeSize', kind: 'slider', label: L('Размер изменения', 'Change size'), default: D.titleChangeSize, min: 8, max: 64, step: 1, showIf: stackLine('titleShowChange') },
			{ id: 'titleChangeColor', kind: 'color', label: L('Цвет подписи изменения', 'Change label color'), hint: L('Числа — цветами роста и падения', 'The numbers use the up and down colors'), default: D.titleChangeColor, showIf: stackLine('titleShowChange') },
		],
	},
	{
		id: 'caption',
		title: L('Подпись', 'Caption'),
		fields: [
			{ id: 'showCaption', kind: 'checkbox', label: L('Подпись', 'Caption'), hint: L('Например, «Binance · BTC / USDT · 1h»', 'E.g. “Binance · BTC / USDT · 1h”'), default: D.showCaption },
			{ id: 'captionText', kind: 'text', label: L('Текст', 'Text'), hint: TEMPLATE_VARS, default: D.captionText, showIf: when('showCaption', true) },
			{ id: 'captionFont', kind: 'font', label: L('Шрифт', 'Font'), default: D.captionFont, showIf: when('showCaption', true) },
			{ id: 'captionSize', kind: 'slider', label: L('Размер', 'Size'), default: D.captionSize, min: 8, max: 48, step: 1, showIf: when('showCaption', true) },
			{ id: 'captionColor', kind: 'color', label: L('Цвет', 'Color'), default: D.captionColor, showIf: when('showCaption', true) },
			{ id: 'captionSide', kind: 'segmented', label: L('Место', 'Position'), default: D.captionSide, options: SIDES, showIf: when('showCaption', true) },
			{ id: 'captionAlign', kind: 'segmented', label: L('Выравнивание', 'Alignment'), default: D.captionAlign, options: ALIGNS, showIf: when('showCaption', true) },
		],
	},
	{
		id: 'view',
		title: L('Вид', 'View'),
		fields: [
			// 3D-вид (add-chart-3d, сайт design Д5): первым — переключатель «Плоский / Объёмный (3D)».
			{
				id: 'view',
				kind: 'segmented',
				label: L('Вид', 'View'),
				hint: L('Объёмный — 3D-мир: камера, свет, пол и туман настраиваются в разделах 3D', 'Volumetric — a 3D world: camera, lights, floor and fog are set in the 3D sections'),
				default: D.view,
				options: [opt('2d', 'Плоский', 'Flat'), opt('3d', 'Объёмный (3D)', 'Volumetric (3D)')],
			},
			// Первым (решение владельца 2026-12-18): главный ползунок вида не должен теряться в настройках.
			{ id: 'windowSize', kind: 'slider', label: L('Свечей на экране', 'Candles on screen'), default: D.windowSize, min: 10, max: 300, step: 1 },
			{
				id: 'kind',
				kind: 'select',
				label: L('Вид графика', 'Chart type'),
				default: D.kind,
				// В 3D объёмные — «Свечи», «Восковые свечи» (add-chart-3d 4а.3), «Линия», «Область», «Комета» (4а.4); полые свечи,
				// бары OHLC и «Горы» объёмной версии не имеют (не выбраны) — рисуются в 3D свечами, их поля скрыты (`kindFlat`).
				options: [
					opt('candles', 'Свечи', 'Candles'),
					// Виды без объёмной версии (полые свечи, бары OHLC, «Горы») — только в плоском виде; сохранённое значение
					// в 3D не трогается — рисуется свечами, как раньше.
					opt('hollow', 'Полые свечи', 'Hollow candles', flat),
					opt('wax', 'Восковые свечи', 'Wax candles'),
					opt('ohlc', 'Бары OHLC', 'OHLC bars', flat),
					opt('line', 'Линия', 'Line'),
					opt('area', 'Область', 'Area'),
					opt('mountains', 'Горы', 'Mountains', flat),
					opt('comet', 'Комета', 'Comet'),
				],
			},
			{ id: 'upColor', kind: 'color', label: L('Рост', 'Up'), default: D.upColor },
			{ id: 'downColor', kind: 'color', label: L('Падение', 'Down'), default: D.downColor },
			// Ширина — поле плоского вида (в 3D ширину задаёт объект мира); «Объём» с 4а.2 виден и в 3D — потому `flat` здесь.
			pct('candleWidth', L('Ширина свечи, %', 'Candle width, %'), 10, 100, { showIf: { all: [flat, { any: [when('kind', 'candles', 'hollow', 'wax', 'ohlc'), when('showVolume', true)] }] } }),
			{ id: 'lineColor', kind: 'color', label: L('Цвет линии', 'Line color'), default: D.lineColor, showIf: when('kind', 'line', 'area') },
			{ id: 'lineWidth', kind: 'slider', label: L('Толщина линии', 'Line width'), default: D.lineWidth, min: 0.5, max: 8, step: 0.5, showIf: { any: [kindFlat('hollow', 'ohlc'), when('kind', 'line', 'area', 'comet')] } },
			pct('areaOpacity', L('Заливка области, %', 'Area fill, %'), 0, 100, { showIf: when('kind', 'area') }),
			pct('waxTone', L('Цвет воска, %', 'Wax tone, %'), 0, 100, { hint: L('0 — цвет свечи, 100 — кремовый воск', '0 — candle color, 100 — creamy wax'), showIf: when('kind', 'wax') }),
			{
				id: 'flameColorBy',
				kind: 'segmented',
				label: L('Цвет пламени', 'Flame color'),
				default: D.flameColorBy,
				options: [opt('fixed', 'Свой', 'Custom'), opt('candle', 'Как у свечи', 'By candle')],
				showIf: when('kind', 'wax'),
			},
			{ id: 'flameColor', kind: 'color', label: L('Пламя', 'Flame'), default: D.flameColor, showIf: { all: [when('kind', 'wax'), when('flameColorBy', 'fixed')] } },
			pct('flameGlow', L('Ореол пламени, %', 'Flame glow, %'), 0, 100, { showIf: when('kind', 'wax') }),
			pct('flicker', L('Дрожание пламени, %', 'Flame flicker, %'), 0, 100, { showIf: when('kind', 'wax') }),
			{ id: 'drips', kind: 'checkbox', label: L('Потёки воска', 'Wax drips'), hint: L('Нижняя тень — потёки до минимума', 'The lower wick as drips down to the low'), default: D.drips, showIf: when('kind', 'wax') },
			{ id: 'mountainColor', kind: 'color', label: L('Цвет скал', 'Rock color'), default: D.mountainColor, showIf: kindFlat('mountains') },
			{ id: 'mountainShade', kind: 'color', label: L('Тень у подножия', 'Foot shade'), hint: L('Заливка к низу графика растворяется', 'The fill fades out toward the bottom'), default: D.mountainShade, showIf: kindFlat('mountains') },
			{
				id: 'ridgeLineColorBy',
				kind: 'segmented',
				label: L('Цвет линии гребня', 'Ridge line color'),
				default: D.ridgeLineColorBy,
				options: [opt('fixed', 'Свой', 'Custom'), opt('trend', 'По движению', 'By trend')],
				showIf: kindFlat('mountains'),
			},
			{ id: 'ridgeLineColor', kind: 'color', label: L('Линия гребня', 'Ridge line'), default: D.ridgeLineColor, showIf: { all: [kindFlat('mountains'), when('ridgeLineColorBy', 'fixed')] } },
			{ id: 'ridgeLineWidth', kind: 'slider', label: L('Толщина линии гребня', 'Ridge line width'), default: D.ridgeLineWidth, min: 0.5, max: 8, step: 0.5, showIf: kindFlat('mountains') },
			{
				id: 'ridges',
				kind: 'segmented',
				label: L('Дальние хребты', 'Far ridges'),
				hint: L('Фон: светлые размытые холмы ниже гребня', 'Background: light blurred hills below the ridge'),
				default: D.ridges,
				options: [opt('0', 'Нет', 'None'), opt('1', 'Один', 'One'), opt('2', 'Два', 'Two')],
				showIf: kindFlat('mountains'),
			},
			{ id: 'snow', kind: 'checkbox', label: L('Снег на вершине', 'Snow on the summit'), hint: L('Снежная шапка на самой высокой вершине окна и подпись «макс» с ценой', 'A snow cap on the highest peak of the window with a “high” price label'), default: D.snow, showIf: kindFlat('mountains') },
			{ id: 'snowColor', kind: 'color', label: L('Цвет снега', 'Snow color'), default: D.snowColor, showIf: { all: [kindFlat('mountains'), when('snow', true)] } },
			pct('fog', L('Туман внизу, %', 'Fog at the bottom, %'), 0, 100, { showIf: kindFlat('mountains') }),
			{ id: 'fogColor', kind: 'color', label: L('Цвет тумана', 'Fog color'), default: D.fogColor, showIf: kindFlat('mountains') },
			{ id: 'climber', kind: 'checkbox', label: L('Альпинист', 'Climber'), hint: L('Идёт по гребню на последней цене', 'Walks the ridge at the last price'), default: D.climber, showIf: kindFlat('mountains') },
			{ id: 'climberColor', kind: 'color', label: L('Цвет альпиниста', 'Climber color'), default: D.climberColor, showIf: { all: [kindFlat('mountains'), when('climber', true)] } },
			{ id: 'climberSize', kind: 'slider', label: L('Размер альпиниста, %', 'Climber size, %'), default: D.climberSize, min: 50, max: 400, step: 5, showIf: { all: [kindFlat('mountains'), when('climber', true)] } },
			{
				id: 'cometColorBy',
				kind: 'segmented',
				label: L('Цвет кометы', 'Comet color'),
				default: D.cometColorBy,
				options: [opt('fixed', 'Свой', 'Custom'), opt('trend', 'По движению', 'By trend')],
				showIf: when('kind', 'comet'),
			},
			{ id: 'cometColor', kind: 'color', label: L('Комета', 'Comet'), default: D.cometColor, showIf: { all: [when('kind', 'comet'), when('cometColorBy', 'fixed')] } },
			pct('tailLength', L('Длина хвоста, % окна', 'Tail length, % of window'), 5, 100, { showIf: when('kind', 'comet') }),
			pct('particles', L('Искры за головой, %', 'Head particles, %'), 0, 100, { showIf: when('kind', 'comet') }),
			// «Объём», насыщенность и высота — в плоском виде и в 3D (столбики на полу, add-chart-3d 4а.2); способ показа — только 2D.
			{ id: 'showVolume', kind: 'checkbox', label: L('Объём', 'Volume'), default: D.showVolume },
			{
				id: 'volumeKind',
				kind: 'select',
				label: L('Как показать объём', 'Volume display'),
				default: D.volumeKind,
				hint: L('«Сами» — по виду графика: восковые свечи — сталагмиты, линия, область, горы и комета — волна, остальное — столбики', '“Auto” — by chart type: wax — stalagmites; line, area, mountains and comet — wave; others — bars'),
				options: [
					opt('auto', 'Сами', 'Auto'),
					opt('bars', 'Столбики', 'Bars'),
					opt('area', 'Волна', 'Wave'),
					opt('bubbles', 'Пузыри', 'Bubbles'),
					opt('heat', 'Тепловая полоса', 'Heat strip'),
					opt('stalagmites', 'Восковые сталагмиты', 'Wax stalagmites'),
				],
				showIf: flatAnd(when('showVolume', true)),
			},
			pct('volumeIntensity', L('Насыщенность объёма, %', 'Volume intensity, %'), 0, 100, { showIf: when('showVolume', true) }),
			// В 3D способ один (столбики) — высота видна при любом способе; в плоском виде её нет у тепловой полосы.
			pct('volumeHeight', L('Высота объёма, % графика', 'Volume height, % of chart'), 5, 50, {
				showIf: { any: [{ all: [when('showVolume', true), { param: 'view', in: ['3d'] }] }, { all: [when('showVolume', true), { param: 'volumeKind', notIn: ['heat'] }] }] },
			}),
			pct('heatHeight', L('Высота полосы, % графика', 'Strip height, % of chart'), 2, 30, { showIf: { all: [flat, when('showVolume', true), when('volumeKind', 'heat')] } }),
		],
	},
	{
		id: 'indicators',
		title: L('Индикаторы', 'Indicators'),
		fields: [
			// Линии — в плоском виде и в 3D (add-chart-3d 6.1, 6.2); те же числа — у данных слоя.
			{
				id: 'emaShow',
				kind: 'checkbox',
				label: L('Линии EMA', 'EMA lines'),
				hint: L('Две экспоненциальные средние за свечами — быстрая и медленная; их положение — тренд у плашек сцены и правил', 'Two exponential averages behind the candles, fast and slow; their position is the trend for scene badges and rules'),
				default: D.emaShow,
			},
			{ id: 'emaFastPeriod', kind: 'slider', label: L('Быстрая EMA, свечей', 'Fast EMA, candles'), default: D.emaFastPeriod, min: 2, max: 200, step: 1, showIf: when('emaShow', true) },
			{ id: 'emaSlowPeriod', kind: 'slider', label: L('Медленная EMA, свечей', 'Slow EMA, candles'), default: D.emaSlowPeriod, min: 2, max: 400, step: 1, showIf: when('emaShow', true) },
			{ id: 'emaFastColor', kind: 'color', label: L('Цвет быстрой EMA', 'Fast EMA color'), default: D.emaFastColor, showIf: when('emaShow', true) },
			{ id: 'emaSlowColor', kind: 'color', label: L('Цвет медленной EMA', 'Slow EMA color'), default: D.emaSlowColor, showIf: when('emaShow', true) },
			{ id: 'emaWidth', kind: 'slider', label: L('Толщина линий', 'Line width'), default: D.emaWidth, min: 0.5, max: 8, step: 0.5, showIf: when('emaShow', true) },
			{
				id: 'bbShow',
				kind: 'checkbox',
				label: L('Полосы Боллинджера', 'Bollinger bands'),
				hint: L('Средняя и две кромки — ширина в σ; узкая полоса — «сжатие» у плашек сцены и правил', 'The middle and two edges — width in σ; a narrow band is the “squeeze” for scene badges and rules'),
				default: D.bbShow,
			},
			{ id: 'bbPeriod', kind: 'slider', label: L('Полосы: период, свечей', 'Bands: period, candles'), default: D.bbPeriod, min: 5, max: 200, step: 1, showIf: when('bbShow', true) },
			{ id: 'bbMultiplier', kind: 'slider', label: L('Полосы: ширина, σ', 'Bands: width, σ'), default: D.bbMultiplier, min: 0.5, max: 5, step: 0.1, showIf: when('bbShow', true) },
			{ id: 'bbColor', kind: 'color', label: L('Цвет полос', 'Bands color'), default: D.bbColor, showIf: when('bbShow', true) },
			pct('bbFillOpacity', L('Заливка полос, %', 'Bands fill, %'), 0, 60, { showIf: when('bbShow', true) }),
			{ id: 'bbWidth', kind: 'slider', label: L('Толщина кромок', 'Edge width'), default: D.bbWidth, min: 0.5, max: 8, step: 0.5, showIf: when('bbShow', true) },
			{
				id: 'bbPlace3d',
				kind: 'segmented',
				label: L('Полоса в 3D', 'Band in 3D'),
				hint: L('«Занавес» — полупрозрачный лист за свечами, как у образца; «На полу» — дорожка на полу под свечами, ширина полосы становится глубиной дорожки', '“Curtain” — a translucent sheet behind the candles, as in the reference; “On the floor” — a path on the floor under the candles, band width becomes path depth'),
				default: D.bbPlace3d,
				options: [opt('curtain', 'Занавес', 'Curtain'), opt('floor', 'На полу', 'On the floor')],
				showIf: deepAnd(when('bbShow', true)),
			},
			// Параметры сигналов: периоды и пороги состояний для линий, данных слоя и плашек; умолчания — числа образца.
			{
				id: 'signalDefaults',
				kind: 'checkbox',
				label: L('Пороги сигналов — по умолчанию', 'Signal thresholds — default'),
				hint: L('Снимите, чтобы настроить периоды RSI и ATR, накал, «погоду», сжатие и готовность источника', 'Uncheck to tune the RSI and ATR periods, heat, weather, squeeze and source readiness'),
				default: D.signalDefaults,
			},
			...([
				['rsiPeriod', 'RSI: период, свечей', 'RSI: period, candles', 2, 100, 1],
				['heatHotEnter', 'Накал: вход выше', 'Heat: enter above', 50, 100, 1],
				['heatHotExit', 'Накал: выход ниже', 'Heat: exit below', 40, 100, 1],
				['heatColdEnter', 'Перепроданность: вход ниже', 'Oversold: enter below', 0, 50, 1],
				['heatColdExit', 'Перепроданность: выход выше', 'Oversold: exit above', 0, 60, 1],
				['atrPeriod', 'ATR: период, свечей', 'ATR: period, candles', 2, 100, 1],
				['weatherWindow', '«Погода»: окно размаха, свечей', 'Weather: range window, candles', 10, 300, 1],
				['weatherCalmEnter', 'Штиль: ATR ÷ размах ниже', 'Calm: ATR ÷ range below', 0.1, 1.5, 0.05],
				['weatherCalmExit', 'Штиль держится до', 'Calm holds until', 0.1, 1.5, 0.05],
				['weatherStormEnter', 'Шторм: ATR ÷ размах выше', 'Storm: ATR ÷ range above', 1, 3, 0.05],
				['weatherStormExit', 'Шторм держится до', 'Storm holds until', 1, 3, 0.05],
				['squeezeEnter', 'Сжатие: ширина ниже средней, %', 'Squeeze: width below average, %', 10, 90, 1],
				['squeezeExit', 'Сжатие: выход выше, %', 'Squeeze: exit above, %', 50, 150, 1],
				['squeezeWindow', 'Сжатие: окно, свечей', 'Squeeze: window, candles', 10, 200, 1],
				['squeezeMin', 'Сжатие: значений больше', 'Squeeze: more values than', 5, 100, 1],
				['minCandles', 'Сигналам нужно свечей', 'Candles needed for signals', 5, 200, 1],
				['evalMs', 'Проверка состояний, мс', 'State check, ms', 100, 2000, 50],
				// События графика (add-stream-reactions Д1): правила §4 образца — крупная свеча, серия, рывок.
				['bigCandleK', 'Крупная свеча: больше среднего тела в', 'Big candle: above mean body ×', 1, 10, 0.1],
				['bigCandleWindow', 'Крупная свеча: среднее тело, свечей', 'Big candle: mean body over candles', 5, 100, 1],
				['bigCandleMinPoints', 'Крупная свеча: не меньше, пунктов', 'Big candle: at least, points', 0, 100, 0.1],
				['streakFrom', 'Серия: от свечей подряд', 'Streak: from candles in a row', 2, 50, 1],
				['streakStep', 'Серия: дальше шагом', 'Streak: then every', 1, 20, 1],
				['pumpWindowSec', 'Рывок: окно, с', 'Burst: window, s', 5, 300, 1],
				['pumpAtrK', 'Рывок: больше ATR в', 'Burst: above ATR ×', 0.1, 5, 0.05],
				['pumpMinPoints', 'Рывок: не меньше, пунктов', 'Burst: at least, points', 0, 100, 0.1],
				['pumpHistorySec', 'Рывку нужно истории цены, с', 'Burst needs price history, s', 0, 120, 1],
			] as [keyof ChartStyle, string, string, number, number, number][]).map(([id, ru, en, min, max, step]): NodeField => ({
				id,
				kind: 'slider',
				label: L(ru, en),
				default: D[id as keyof typeof D] as number,
				min,
				max,
				step,
				showIf: when('signalDefaults', false),
			})),
			// Пункт — не порог образца, а свой для инструмента: 0 — шаг цены инструмента (нет — по знакам цены, как у шкалы).
			{
				id: 'point',
				kind: 'number',
				label: L('Пункт', 'Point'),
				hint: L('Размер пункта в цене для событий «крупная свеча» и «рывок»; 0 — шаг цены инструмента (нет — по знакам цены, как у шкалы)', 'Price point size for the big-candle and burst events; 0 — the instrument tick (none — by price digits, as the scale)'),
				default: D.point,
				min: 0,
				max: 1_000_000,
				step: 0.00001,
			},
		],
	},
];

/** Поля стиля по порядку групп. */
export const styleFields: NodeField[] = GROUPS.flatMap((g) => g.fields);
/** Группы полей стиля — разделы панели по порядку: заголовок и id полей по порядку. */
export const styleGroups: { id: string; title: LocalText; fields: string[] }[] = GROUPS.map((g) => ({ id: g.id, title: g.title, fields: g.fields.map((f) => f.id) }));
/** Поля, значение которых — ссылка на файл (`LayerFileRef` или null, картинка или видео): вместо ввода текста хозяин даёт выбор файла. */
export const styleFileFields: string[] = ['bgMedia', 'fgMedia'];

const COLOR = /^(#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|rgba|hsl|hsla)\([\d\s.,%+/-]+\)|[a-z]{3,20})$/i;

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}

function fileRef(v: unknown): LayerFileRef | null | undefined {
	if (v === null) return null;
	if (!isRecord(v)) return undefined;
	const str = (x: unknown) => typeof x === 'string' && x.length > 0 && x.length <= 200;
	if (v.kind === 'library-card' && str(v.cardId) && str(v.field)) return { kind: 'library-card', cardId: String(v.cardId), field: String(v.field) };
	if (v.kind === 'project-file' && str(v.projectId) && str(v.fileId)) return { kind: 'project-file', projectId: String(v.projectId), fileId: String(v.fileId) };
	return undefined;
}

const toNumber = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

/** Значение поля, если оно годится; иначе undefined (тогда — умолчание). */
function valid(field: NodeField, v: unknown): FieldValue | undefined {
	if (styleFileFields.includes(field.id)) return fileRef(v);
	switch (field.kind) {
		case 'color':
			return typeof v === 'string' && COLOR.test(v.trim()) ? v.trim() : undefined;
		case 'font': {
			// Имя семейства уходит в ctx.font внутри кавычек — без кавычек, точек с запятой и скобок.
			const name = typeof v === 'string' ? v.replace(/["';{}()\\]/g, '').trim() : '';
			return name && name.length <= 100 ? name : undefined;
		}
		case 'text':
		case 'textarea':
			return typeof v === 'string' ? v.slice(0, 200) : undefined;
		case 'checkbox':
			return typeof v === 'boolean' ? v : undefined;
		case 'select':
		case 'segmented':
			return typeof v === 'string' && (field.options ?? []).some((o) => o.value === v) ? v : undefined;
		case 'slider':
		case 'number': {
			const n = toNumber(v);
			if (!Number.isFinite(n)) return undefined;
			return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, n));
		}
		default:
			return undefined;
	}
}

/**
 * Ключи стиля до переделки 2026-12-18, которых в новом стиле нет. Хоть один — стиль старый: его
 * сохранённая форма (normalizeStyle старой сборки) содержит их все.
 */
const LEGACY_KEYS = [
	'showPriceAxis',
	'priceAxisSide',
	'showTimeAxis',
	'labelColor',
	'fontFamily',
	'fontSize',
	'volumeOpacity',
	'titlePrice',
	'showSource',
	'sourceSize',
	'sourceColor',
	'bgImage',
	'bgImageFit',
	'bgDim',
];

/** Кадр, под который старые стили задавали отступы в точках (кадр сайта по умолчанию). */
const LEGACY_FRAME = { width: 1920, height: 1080 };

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Старый стиль → поля нового. Значения не проверяет (это сделает `valid`), только переносит:
 *   - имена: оси → шкалы, `labelColor` → `scaleColor`, `fontSize` → `scaleSize`, подпись источника →
 *     подпись (`showSource`/`sourceSize`/`sourceColor` → `showCaption`/`captionSize`/`captionColor`);
 *   - один шрифт `fontFamily` → шрифты шкал, заголовка и подписи; `titlePrice` → цена и изменение;
 *   - фон-картинка (`bgKind: 'image'`) → цвет фона + `bgMedia` с непрозрачностью 100 − затемнение
 *     (картинка над тёмным фоном темнеет так же); картинка при другом виде фона не рисовалась — прочь;
 *   - доли → проценты: сетка, заливка области, ширина свечи, высота и яркость объёма;
 *   - отступы в точках → % кадра 1920×1080; пустой заголовок — `{name}` (так он и рисовался).
 */
function fromLegacy(o: Record<string, unknown>): Record<string, unknown> {
	const x: Record<string, unknown> = { ...o };
	const move = (from: string, to: string) => {
		if (from in o) x[to] = o[from];
	};
	move('showPriceAxis', 'showPriceScale');
	move('priceAxisSide', 'priceScaleSide');
	move('showTimeAxis', 'showTimeScale');
	move('labelColor', 'scaleColor');
	move('fontSize', 'scaleSize');
	move('showSource', 'showCaption');
	move('sourceSize', 'captionSize');
	move('sourceColor', 'captionColor');
	move('bgImageFit', 'bgMediaFit');
	if ('fontFamily' in o) x.scaleFont = x.titleFont = x.captionFont = o.fontFamily;
	if ('titlePrice' in o) x.titleShowPrice = x.titleShowChange = o.titlePrice;
	if (o.bgKind === 'image') {
		x.bgKind = 'color';
		x.bgMedia = o.bgImage ?? null;
		const dim = toNumber(o.bgDim ?? 0.4);
		x.bgMediaOpacity = Number.isFinite(dim) ? Math.round((1 - Math.min(1, Math.max(0, dim))) * 100) : D.bgMediaOpacity;
	} else {
		x.bgMedia = null;
	}
	const share = (from: string, to = from) => {
		const n = toNumber(o[from]);
		if (Number.isFinite(n)) x[to] = round1(n * 100);
		else delete x[to];
	};
	share('gridOpacity');
	share('areaOpacity');
	share('candleWidth');
	share('volumeHeight');
	share('volumeOpacity', 'volumeIntensity');
	const pad = (key: string, size: number) => {
		const n = toNumber(o[key]);
		if (Number.isFinite(n)) x[key] = round1((n / size) * 100);
		else delete x[key];
	};
	pad('padTop', LEGACY_FRAME.height);
	pad('padBottom', LEGACY_FRAME.height);
	pad('padLeft', LEGACY_FRAME.width);
	pad('padRight', LEGACY_FRAME.width);
	if (typeof o.titleText === 'string' && !o.titleText.trim()) x.titleText = DEFAULT_TITLE;
	return x;
}

/** Часовой пояс из стиля (старое поле `utcOffset`), часы; негодный — null. */
function utcOffsetOf(v: unknown): number | null {
	const n = toNumber(v);
	return Number.isFinite(n) && n >= -12 && n <= 14 ? n : null;
}

/**
 * Стиль из сохранённых значений: недостающее и негодное — умолчанием, чужие ключи — прочь. Старый
 * стиль (до 2026-12-18) переводится в новые поля; его часовой пояс остаётся ключом `utcOffset`.
 */
export function normalizeStyle(values: unknown): Record<string, FieldValue> {
	let input = isRecord(values) ? values : {};
	if (LEGACY_KEYS.some((k) => k in input)) input = fromLegacy(input);
	// Объём «лужицы воска» (9.11) владелец заменил сталагмитами (9.12).
	if (input.volumeKind === 'puddles') input = { ...input, volumeKind: 'stalagmites' };
	// Вид «Неон» (9.14) владелец убрал (9.15): линия цвета неона.
	if (input.kind === 'neon') input = { ...input, kind: 'line', ...(typeof input.neonColor === 'string' ? { lineColor: input.neonColor } : {}) };
	const out: Record<string, FieldValue> = {};
	for (const f of styleFields) out[f.id] = valid(f, input[f.id]) ?? (f.default as FieldValue);
	// Объём: «Сами» — умолчание нового стиля; у сохранённого стиля без поля (до 9.11 был только
	// способ «столбики») — столбики, чтобы его вид не поменялся. Сохранённым считается стиль хотя бы с
	// одним своим полем: одни чужие ключи — это пустой стиль (они и так отбрасываются).
	if (!('volumeKind' in input) && styleFields.some((f) => f.id in input)) out.volumeKind = 'bars';
	out.world = worldOf(input.world) as unknown as Record<string, unknown>;
	const off = utcOffsetOf(input.utcOffset);
	if (off !== null) out.utcOffset = off;
	return out;
}

/**
 * Мир стиля (design Д3): `normalizeWorld`, в нём ровно один объект `chart` — сам слой (первый
 * остаётся, лишние прочь; нет — добавляется первым). Незнакомые типы объектов остаются.
 */
function worldOf(raw: unknown): World3DV1 {
	const world = normalizeWorld(raw).world;
	let seen = false;
	const objects = world.objects.filter((o) => {
		if (o.type !== 'chart') return true;
		if (seen) return false;
		seen = true;
		return true;
	});
	if (!seen) objects.unshift(defaultChartObject());
	return { ...world, objects };
}

/** Поля «Индикаторов», видимые только при снятых «Порогах сигналов — по умолчанию» (`showIf: signalDefaults = false`). */
const SIGNAL_TUNED_FIELDS: string[] = styleFields
	.filter((f) => {
		const c = f.showIf as Record<string, unknown> | undefined;
		return !!c && c.param === 'signalDefaults' && Array.isArray(c.in) && c.in.length === 1 && c.in[0] === false;
	})
	.map((f) => f.id);

/** То же с типами — для рисования. */
export function readStyle(values: unknown): ChartStyle {
	const style = normalizeStyle(values) as unknown as ChartStyle;
	if (!style.signalDefaults) return style;
	// «Пороги сигналов — по умолчанию» (ревизия 2026-12-23): пока стоит, расчёт (`indicatorParamsOf`,
	// `indicatorThresholdsOf`, `eventParamsOf`, готовность и сетка состояний) берёт умолчания образца, а не сохранённые
	// свои значения скрытых полей; сами значения в стиле остаются (снимете галку — вернутся). Список полей — те, что
	// показываются только при снятой галке.
	const out = { ...style } as Record<string, unknown>;
	for (const id of SIGNAL_TUNED_FIELDS) out[id] = D[id as keyof typeof D];
	return out as unknown as ChartStyle;
}

/** Стиль по умолчанию. */
export const defaultStyle: Record<string, FieldValue> = normalizeStyle({});

const preset = (id: string, title: LocalText, over: Partial<ChartStyle>) => ({ id, title, style: normalizeStyle({ ...defaultStyle, ...over }) });

/** Встроенные стили — основа для своих. */
export const presets: { id: string; title: LocalText; style: Record<string, FieldValue> }[] = [
	preset('dark', L('Тёмный', 'Dark'), {}),
	preset('light', L('Светлый', 'Light'), {
		bgColor: '#ffffff',
		gridColor: '#e0e3eb',
		axisColor: '#c9cbd2',
		scaleColor: '#131722',
		titleColor: '#131722',
		captionColor: '#787b86',
		upColor: '#089981',
		downColor: '#f23645',
	}),
	// id 'neon' — прежний (на него ссылаются сохранённые настройки), вид тот же; название — «Синтвейв» с 9.14.
	preset('neon', L('Синтвейв', 'Synthwave'), {
		bgKind: 'gradient',
		bgColor: '#0f0c29',
		bgColor2: '#302b63',
		bgAngle: 160,
		upColor: '#00f5d4',
		downColor: '#f15bb5',
		gridColor: '#ffffff',
		gridOpacity: 8,
		axisColor: '#4a4580',
		scaleColor: '#c8c3ff',
		titleColor: '#ffffff',
		captionColor: '#9a94d6',
	}),
	preset('minimal', L('Минимал', 'Minimal'), {
		kind: 'area',
		bgColor: '#0b0e14',
		lineColor: '#4cc9f0',
		areaOpacity: 35,
		showGrid: false,
		showVolume: false,
		showAxisLines: false,
		scaleColor: '#8a93a6',
		titleColor: '#e6edf3',
	}),
	preset('classic', L('Классика', 'Classic'), {
		kind: 'ohlc',
		lineWidth: 1.5,
		bgColor: '#f5f1e8',
		gridColor: '#d9d2c3',
		axisColor: '#b8ae9c',
		scaleColor: '#3d3a33',
		titleColor: '#2b2924',
		captionColor: '#7a7466',
		upColor: '#1b5e20',
		downColor: '#b71c1c',
		lastPriceTextColor: '#ffffff',
	}),
	preset('wax', L('Восковые свечи', 'Wax candles'), {
		kind: 'wax',
		bgKind: 'gradient',
		bgColor: '#1c130c',
		bgColor2: '#2b1b0f',
		bgAngle: 180,
		upColor: '#8fbf7a',
		downColor: '#c8553d',
		waxTone: 45,
		flameColor: '#ffb547',
		flameGlow: 65,
		flicker: 45,
		candleWidth: 55,
		windowSize: 60,
		gridColor: '#4a3626',
		gridOpacity: 35,
		axisColor: '#4a3626',
		scaleColor: '#d9c3a0',
		titleColor: '#f5e6c8',
		captionColor: '#a08a6a',
		lastPriceColorBy: 'custom',
		lastPriceColor: '#ffb547',
		lastPriceTextColor: '#1c130c',
		// Объём «сами» → лужицы воска: им нужна плотность, полупрозрачные они сливаются с фоном.
		// Объём «сами» → восковые сталагмиты.
		volumeIntensity: 85,
		volumeHeight: 20,
	}),
	preset('broadcast', L('Эфир', 'Broadcast'), {
		kind: 'line',
		lineWidth: 4,
		lineColor: '#ffd166',
		bgKind: 'gradient',
		bgColor: '#111827',
		bgColor2: '#1f2937',
		windowSize: 60,
		scaleSize: 20,
		titleSize: 44,
		captionSize: 18,
		padTop: 4.5,
		padRight: 2.5,
		padBottom: 3.5,
		padLeft: 2.5,
		showVolume: false,
		gridOpacity: 50,
	}),
	preset('mountains', L('Горы', 'Mountains'), {
		kind: 'mountains',
		bgKind: 'gradient',
		bgColor: '#1b2747',
		bgColor2: '#e8a76c',
		bgAngle: 180,
		mountainColor: '#5b6478',
		mountainShade: '#2a2f45',
		ridgeLineColor: '#fff4e6',
		ridgeLineWidth: 2.5,
		snowColor: '#f4f7fb',
		fogColor: '#f1c9a5',
		fog: 10,
		windowSize: 120,
		showGrid: false,
		showAxisLines: false,
		scaleColor: '#f3e7da',
		titleColor: '#ffffff',
		captionColor: '#f3e7da',
		lastPriceColorBy: 'custom',
		lastPriceColor: '#151821',
		volumeIntensity: 45,
	}),
	preset('comet', L('Комета', 'Comet'), {
		kind: 'comet',
		bgKind: 'gradient',
		bgColor: '#050816',
		bgColor2: '#0b1030',
		bgAngle: 160,
		cometColor: '#ffd166',
		lineWidth: 3,
		showGrid: false,
		axisColor: '#1c2450',
		scaleColor: '#9aa4d6',
		titleColor: '#fff3d6',
		captionColor: '#6670a6',
		lastPriceColorBy: 'custom',
		lastPriceColor: '#ffd166',
		lastPriceTextColor: '#050816',
		volumeIntensity: 45,
	}),
	// «Den 3D» (add-chart-3d, design Д3, Д7): мир образца Den Classic Live — камера в ¾ на живой
	// свече, пол с сеткой, туман 9–25, свечение, MSAA ×4; цвета, шрифты и подписи — как у образца.
	preset('den3d', L('Den 3D', 'Den 3D'), {
		view: '3d',
		world: defaultWorld(),
		kind: 'candles',
		windowSize: 64,
		// Линии индикаторов — как у образца (Den показывает средние 9 / 21 и полосы Боллинджера всегда); периоды и
		// цвета — умолчания группы «Индикаторы». В 3D линии не рисуются (объёмная версия — add-chart-3d 6.2), числа —
		// те же, что у данных слоя (`signals`).
		emaShow: true,
		bbShow: true,
		upColor: '#22E3A1',
		downColor: '#FF4D61',
		lang: 'en',
		showVolume: false,
		showTimeScale: false,
		showAxisLines: false,
		showGrid: false,
		bgColor: '#05070B',
		scaleFont: 'JetBrains Mono',
		scaleSize: 14,
		scaleColor: '#7D8796',
		lastPriceColorBy: 'candle',
		lastPriceTextColor: '#04130D',
		titleText: '{name}',
		titleFont: 'Inter Tight',
		titleSize: 46,
		titleColor: '#EEF2F6',
		titleShowPrice: true,
		titleShowChange: true,
		// Заголовок столбиком — пропорции образца при 1080p (`den_live.html`: #pair 46, #sub 15, #px 64, #chg 19).
		titleLayout: 'stack',
		titleSubText: '{fullname} · {interval}',
		titleSubUpper: true,
		titleSubFont: 'Inter Tight',
		titleSubSize: 15,
		titleSubColor: '#7D8796',
		titlePriceFont: 'JetBrains Mono',
		titlePriceSize: 64,
		titlePriceColorBy: 'tick',
		titleChangeBasis: '24h',
		titleChangeFont: 'JetBrains Mono',
		titleChangeSize: 19,
		titleChangeColor: '#7D8796',
		// Подзаголовок столбика заменяет подпись (у образца её нет).
		showCaption: false,
		captionText: '{source} · {interval}',
		captionFont: 'Inter Tight',
		captionSize: 15,
		captionColor: '#7D8796',
		captionSide: 'top',
		padTop: 4.4,
		padLeft: 2.9,
		padRight: 2.9,
		padBottom: 4,
	}),
];
