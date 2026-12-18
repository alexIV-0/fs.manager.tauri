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

import type { FieldValue, LayerFileRef, LocalText, NodeField } from '../../kit/plugin/contract';

export type ChartKind = 'candles' | 'hollow' | 'wax' | 'ohlc' | 'line' | 'area' | 'mountains' | 'comet';
export type FgBlend = 'normal' | 'screen' | 'multiply' | 'add';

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
	// «Подпись»
	showCaption: boolean;
	captionText: string;
	captionFont: string;
	captionSize: number;
	captionColor: string;
	captionSide: 'top' | 'bottom';
	captionAlign: 'left' | 'center' | 'right';
	// «Вид»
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
	/** Часовой пояс старого стиля (ключ вне полей); `props.utcOffset` сильнее. */
	utcOffset?: number;
};

/** Подпись источника по умолчанию — когда текст подписи пуст. */
export const DEFAULT_CAPTION = '{source} · {name} · {interval} · {delay}';
/** Заголовок по умолчанию — когда текст заголовка пуст. */
export const DEFAULT_TITLE = '{name}';

const D: Omit<ChartStyle, 'utcOffset'> = {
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

	showCaption: true,
	captionText: DEFAULT_CAPTION,
	captionFont: 'Arial',
	captionSize: 12,
	captionColor: '#787b86',
	captionSide: 'bottom',
	captionAlign: 'left',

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
};

const L = (ru: string, en: string): LocalText => ({ ru, en });
const opt = (value: string, ru: string, en: string) => ({ value, label: L(ru, en) });
const when = (param: keyof ChartStyle, ...values: (string | boolean)[]) => ({ param, in: values });
/** Поле файла выбрано (пустое значение условия — нет файла). */
const hasFile = (param: keyof ChartStyle) => ({ param, notIn: [''] });
const pct = (id: keyof ChartStyle, label: LocalText, min = 0, max = 100, extra: Partial<NodeField> = {}): NodeField => ({ id, kind: 'slider', label, default: D[id as keyof typeof D] as number, min, max, step: 1, ...extra });
const SIDES = [opt('top', 'Сверху', 'Top'), opt('bottom', 'Снизу', 'Bottom')];
const ALIGNS = [opt('left', 'Слева', 'Left'), opt('center', 'По центру', 'Center'), opt('right', 'Справа', 'Right')];
const TEMPLATE_VARS = L(
	'Переменные: {name} — название, {symbol} — код, {source} — источник, {interval} — интервал, {delay} — задержка данных. Пустая переменная пропадает вместе с разделителем; пустой текст — как по умолчанию',
	'Variables: {name}, {symbol}, {source}, {interval}, {delay} (data delay). An empty variable disappears with its separator; empty text — the default',
);

type Group = { id: string; title: LocalText; fields: NodeField[] };

const GROUPS: Group[] = [
	{
		id: 'background',
		title: L('Фон', 'Background'),
		fields: [
			{ id: 'bgKind', kind: 'segmented', label: L('Фон', 'Background'), default: D.bgKind, options: [opt('color', 'Цвет', 'Color'), opt('gradient', 'Градиент', 'Gradient')] },
			{ id: 'bgColor', kind: 'color', label: L('Цвет фона', 'Background color'), default: D.bgColor },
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
			{ id: 'showGrid', kind: 'checkbox', label: L('Сетка', 'Grid'), default: D.showGrid },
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
				showIf: when('showPriceScale', true),
			},
			{ id: 'showTimeScale', kind: 'checkbox', label: L('Шкала времени', 'Time scale'), default: D.showTimeScale },
			{ id: 'showAxisLines', kind: 'checkbox', label: L('Линии осей', 'Axis lines'), default: D.showAxisLines },
			{ id: 'axisColor', kind: 'color', label: L('Цвет линий осей', 'Axis line color'), default: D.axisColor, showIf: when('showAxisLines', true) },
			{ id: 'showLastPrice', kind: 'checkbox', label: L('Последняя цена', 'Last price'), hint: L('Плашка на шкале цены', 'Label on the price scale'), default: D.showLastPrice },
			{ id: 'lastPriceLine', kind: 'checkbox', label: L('Линия последней цены', 'Last price line'), default: D.lastPriceLine, showIf: when('showLastPrice', true) },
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
			{ id: 'titleText', kind: 'text', label: L('Текст', 'Text'), hint: TEMPLATE_VARS, default: D.titleText, showIf: when('showTitle', true) },
			{ id: 'titleShowPrice', kind: 'checkbox', label: L('Цена', 'Price'), default: D.titleShowPrice, showIf: when('showTitle', true) },
			{ id: 'titleShowChange', kind: 'checkbox', label: L('Изменение, %', 'Change, %'), default: D.titleShowChange, showIf: when('showTitle', true) },
			{ id: 'titleFont', kind: 'font', label: L('Шрифт', 'Font'), default: D.titleFont, showIf: when('showTitle', true) },
			{ id: 'titleSize', kind: 'slider', label: L('Размер', 'Size'), default: D.titleSize, min: 10, max: 96, step: 1, showIf: when('showTitle', true) },
			{ id: 'titleColor', kind: 'color', label: L('Цвет', 'Color'), hint: L('Изменение — цветами роста и падения', 'Change uses the up and down colors'), default: D.titleColor, showIf: when('showTitle', true) },
			{ id: 'titleSide', kind: 'segmented', label: L('Место', 'Position'), default: D.titleSide, options: SIDES, showIf: when('showTitle', true) },
			{ id: 'titleAlign', kind: 'segmented', label: L('Выравнивание', 'Alignment'), default: D.titleAlign, options: ALIGNS, showIf: when('showTitle', true) },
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
			// Первым (решение владельца 2026-12-18): главный ползунок вида не должен теряться в настройках.
			{ id: 'windowSize', kind: 'slider', label: L('Свечей на экране', 'Candles on screen'), default: D.windowSize, min: 10, max: 300, step: 1 },
			{
				id: 'kind',
				kind: 'select',
				label: L('Вид графика', 'Chart type'),
				default: D.kind,
				options: [
					opt('candles', 'Свечи', 'Candles'),
					opt('hollow', 'Полые свечи', 'Hollow candles'),
					opt('wax', 'Восковые свечи', 'Wax candles'),
					opt('ohlc', 'Бары OHLC', 'OHLC bars'),
					opt('line', 'Линия', 'Line'),
					opt('area', 'Область', 'Area'),
					opt('mountains', 'Горы', 'Mountains'),
					opt('comet', 'Комета', 'Comet'),
				],
			},
			{ id: 'upColor', kind: 'color', label: L('Рост', 'Up'), default: D.upColor },
			{ id: 'downColor', kind: 'color', label: L('Падение', 'Down'), default: D.downColor },
			pct('candleWidth', L('Ширина свечи, %', 'Candle width, %'), 10, 100, { showIf: { any: [when('kind', 'candles', 'hollow', 'wax', 'ohlc'), when('showVolume', true)] } }),
			{ id: 'lineColor', kind: 'color', label: L('Цвет линии', 'Line color'), default: D.lineColor, showIf: when('kind', 'line', 'area') },
			{ id: 'lineWidth', kind: 'slider', label: L('Толщина линии', 'Line width'), default: D.lineWidth, min: 0.5, max: 8, step: 0.5, showIf: when('kind', 'hollow', 'ohlc', 'line', 'area', 'comet') },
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
			{ id: 'mountainColor', kind: 'color', label: L('Цвет скал', 'Rock color'), default: D.mountainColor, showIf: when('kind', 'mountains') },
			{ id: 'mountainShade', kind: 'color', label: L('Тень у подножия', 'Foot shade'), hint: L('Заливка к низу графика растворяется', 'The fill fades out toward the bottom'), default: D.mountainShade, showIf: when('kind', 'mountains') },
			{
				id: 'ridgeLineColorBy',
				kind: 'segmented',
				label: L('Цвет линии гребня', 'Ridge line color'),
				default: D.ridgeLineColorBy,
				options: [opt('fixed', 'Свой', 'Custom'), opt('trend', 'По движению', 'By trend')],
				showIf: when('kind', 'mountains'),
			},
			{ id: 'ridgeLineColor', kind: 'color', label: L('Линия гребня', 'Ridge line'), default: D.ridgeLineColor, showIf: { all: [when('kind', 'mountains'), when('ridgeLineColorBy', 'fixed')] } },
			{ id: 'ridgeLineWidth', kind: 'slider', label: L('Толщина линии гребня', 'Ridge line width'), default: D.ridgeLineWidth, min: 0.5, max: 8, step: 0.5, showIf: when('kind', 'mountains') },
			{
				id: 'ridges',
				kind: 'segmented',
				label: L('Дальние хребты', 'Far ridges'),
				hint: L('Фон: светлые размытые холмы ниже гребня', 'Background: light blurred hills below the ridge'),
				default: D.ridges,
				options: [opt('0', 'Нет', 'None'), opt('1', 'Один', 'One'), opt('2', 'Два', 'Two')],
				showIf: when('kind', 'mountains'),
			},
			{ id: 'snow', kind: 'checkbox', label: L('Снег на вершине', 'Snow on the summit'), hint: L('Снежная шапка на самой высокой вершине окна и подпись «макс» с ценой', 'A snow cap on the highest peak of the window with a “high” price label'), default: D.snow, showIf: when('kind', 'mountains') },
			{ id: 'snowColor', kind: 'color', label: L('Цвет снега', 'Snow color'), default: D.snowColor, showIf: { all: [when('kind', 'mountains'), when('snow', true)] } },
			pct('fog', L('Туман внизу, %', 'Fog at the bottom, %'), 0, 100, { showIf: when('kind', 'mountains') }),
			{ id: 'fogColor', kind: 'color', label: L('Цвет тумана', 'Fog color'), default: D.fogColor, showIf: when('kind', 'mountains') },
			{ id: 'climber', kind: 'checkbox', label: L('Альпинист', 'Climber'), hint: L('Идёт по гребню на последней цене', 'Walks the ridge at the last price'), default: D.climber, showIf: when('kind', 'mountains') },
			{ id: 'climberColor', kind: 'color', label: L('Цвет альпиниста', 'Climber color'), default: D.climberColor, showIf: { all: [when('kind', 'mountains'), when('climber', true)] } },
			{ id: 'climberSize', kind: 'slider', label: L('Размер альпиниста, %', 'Climber size, %'), default: D.climberSize, min: 50, max: 400, step: 5, showIf: { all: [when('kind', 'mountains'), when('climber', true)] } },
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
				showIf: when('showVolume', true),
			},
			pct('volumeIntensity', L('Насыщенность объёма, %', 'Volume intensity, %'), 0, 100, { showIf: when('showVolume', true) }),
			pct('volumeHeight', L('Высота объёма, % графика', 'Volume height, % of chart'), 5, 50, { showIf: { all: [when('showVolume', true), { param: 'volumeKind', notIn: ['heat'] }] } }),
			pct('heatHeight', L('Высота полосы, % графика', 'Strip height, % of chart'), 2, 30, { showIf: { all: [when('showVolume', true), when('volumeKind', 'heat')] } }),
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
	const off = utcOffsetOf(input.utcOffset);
	if (off !== null) out.utcOffset = off;
	return out;
}

/** То же с типами — для рисования. */
export function readStyle(values: unknown): ChartStyle {
	return normalizeStyle(values) as unknown as ChartStyle;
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
];
