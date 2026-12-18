// Стиль графика (design Р4, Р6): поля тех же видов, что поля нод (`NodeField`), с умолчаниями и
// группами. Стиль — JSON значений полей; хозяин хранит его где хочет («Библиотека» на сайте),
// плагин читает его только через `normalizeStyle`: недостающее — умолчанием, чужое отбрасывается.
//
// У `NodeField` нет группы, поэтому группы — отдельным списком `styleGroups` (id полей по порядку).
// Картинка фона — ссылка на файл (`LayerFileRef`), вида поля для неё в договоре нет: поле `bgImage`
// объявлено как `text`, а `styleFileFields` говорит хозяину, что вместо ввода текста там выбор
// файла и значение — `LayerFileRef` или null.

import type { FieldValue, LayerFileRef, LocalText, NodeField } from '../../kit/plugin/contract';

/** Значения стиля с типами — то, что рисует слой. */
export type ChartStyle = {
	kind: 'candles' | 'ohlc' | 'line' | 'area';
	windowSize: number;
	candleWidth: number;
	lineWidth: number;
	upColor: string;
	downColor: string;
	lineColor: string;
	areaOpacity: number;
	bgKind: 'color' | 'gradient' | 'image';
	bgColor: string;
	bgColor2: string;
	bgAngle: number;
	bgImage: LayerFileRef | null;
	bgImageFit: 'cover' | 'contain' | 'stretch';
	bgDim: number;
	showGrid: boolean;
	gridColor: string;
	gridOpacity: number;
	showPriceAxis: boolean;
	priceAxisSide: 'left' | 'right';
	showTimeAxis: boolean;
	axisColor: string;
	labelColor: string;
	lang: 'ru' | 'en';
	utcOffset: number;
	priceDecimals: string;
	showLastPrice: boolean;
	lastPriceLine: boolean;
	lastPriceTextColor: string;
	showVolume: boolean;
	volumeHeight: number;
	volumeOpacity: number;
	fontFamily: string;
	fontSize: number;
	padTop: number;
	padRight: number;
	padBottom: number;
	padLeft: number;
	showTitle: boolean;
	titleText: string;
	titleSize: number;
	titleColor: string;
	titlePrice: boolean;
	showSource: boolean;
	captionText: string;
	sourceSize: number;
	sourceColor: string;
};

const D: ChartStyle = {
	kind: 'candles',
	windowSize: 80,
	candleWidth: 0.7,
	lineWidth: 2,
	upColor: '#26a69a',
	downColor: '#ef5350',
	lineColor: '#2962ff',
	areaOpacity: 0.3,
	bgKind: 'color',
	bgColor: '#131722',
	bgColor2: '#1e222d',
	bgAngle: 180,
	bgImage: null,
	bgImageFit: 'cover',
	bgDim: 0.4,
	showGrid: true,
	gridColor: '#2a2e39',
	gridOpacity: 1,
	showPriceAxis: true,
	priceAxisSide: 'right',
	showTimeAxis: true,
	axisColor: '#363a45',
	labelColor: '#b2b5be',
	lang: 'ru',
	utcOffset: 3,
	priceDecimals: 'auto',
	showLastPrice: true,
	lastPriceLine: true,
	lastPriceTextColor: '#ffffff',
	showVolume: true,
	volumeHeight: 0.2,
	volumeOpacity: 0.5,
	fontFamily: 'Arial',
	fontSize: 12,
	padTop: 16,
	padRight: 16,
	padBottom: 16,
	padLeft: 16,
	showTitle: true,
	titleText: '',
	titleSize: 22,
	titleColor: '#d1d4dc',
	titlePrice: true,
	showSource: true,
	captionText: '{source} · {name} · {interval} · {delay}',
	sourceSize: 12,
	sourceColor: '#787b86',
};

const L = (ru: string, en: string): LocalText => ({ ru, en });
const opt = (value: string, ru: string, en: string) => ({ value, label: L(ru, en) });
const when = (param: keyof ChartStyle, ...values: (string | boolean)[]) => ({ param, in: values });

type Group = { id: string; title: LocalText; fields: NodeField[] };

const GROUPS: Group[] = [
	{
		id: 'view',
		title: L('Вид', 'View'),
		fields: [
			{
				id: 'kind',
				kind: 'select',
				label: L('Вид графика', 'Chart type'),
				default: D.kind,
				options: [opt('candles', 'Свечи', 'Candles'), opt('ohlc', 'Бары OHLC', 'OHLC bars'), opt('line', 'Линия', 'Line'), opt('area', 'Область', 'Area')],
			},
			{ id: 'windowSize', kind: 'slider', label: L('Свечей на экране', 'Candles on screen'), default: D.windowSize, min: 10, max: 300, step: 1 },
			{ id: 'candleWidth', kind: 'slider', label: L('Ширина свечи', 'Candle width'), default: D.candleWidth, min: 0.1, max: 1, step: 0.05, showIf: when('kind', 'candles', 'ohlc') },
			{ id: 'lineWidth', kind: 'slider', label: L('Толщина линии', 'Line width'), default: D.lineWidth, min: 0.5, max: 8, step: 0.5, showIf: when('kind', 'ohlc', 'line', 'area') },
		],
	},
	{
		id: 'colors',
		title: L('Цвета', 'Colors'),
		fields: [
			{ id: 'upColor', kind: 'color', label: L('Рост', 'Up'), default: D.upColor },
			{ id: 'downColor', kind: 'color', label: L('Падение', 'Down'), default: D.downColor },
			{ id: 'lineColor', kind: 'color', label: L('Линия', 'Line'), default: D.lineColor, showIf: when('kind', 'line', 'area') },
			{ id: 'areaOpacity', kind: 'slider', label: L('Заливка области', 'Area fill'), default: D.areaOpacity, min: 0, max: 1, step: 0.05, showIf: when('kind', 'area') },
		],
	},
	{
		id: 'background',
		title: L('Фон', 'Background'),
		fields: [
			{
				id: 'bgKind',
				kind: 'segmented',
				label: L('Фон', 'Background'),
				default: D.bgKind,
				options: [opt('color', 'Цвет', 'Color'), opt('gradient', 'Градиент', 'Gradient'), opt('image', 'Картинка', 'Image')],
			},
			{ id: 'bgColor', kind: 'color', label: L('Цвет фона', 'Background color'), default: D.bgColor },
			{ id: 'bgColor2', kind: 'color', label: L('Второй цвет', 'Second color'), default: D.bgColor2, showIf: when('bgKind', 'gradient') },
			{ id: 'bgAngle', kind: 'slider', label: L('Угол градиента', 'Gradient angle'), default: D.bgAngle, min: 0, max: 360, step: 5, showIf: when('bgKind', 'gradient') },
			{
				id: 'bgImage',
				kind: 'text',
				label: L('Картинка', 'Image'),
				hint: L('Файл выбирает хозяин; значение — ссылка на файл (LayerFileRef)', 'The host picks the file; the value is a LayerFileRef'),
				default: D.bgImage,
				showIf: when('bgKind', 'image'),
			},
			{
				id: 'bgImageFit',
				kind: 'segmented',
				label: L('Вписать', 'Fit'),
				default: D.bgImageFit,
				options: [opt('cover', 'Заполнить', 'Cover'), opt('contain', 'Целиком', 'Contain'), opt('stretch', 'Растянуть', 'Stretch')],
				showIf: when('bgKind', 'image'),
			},
			{ id: 'bgDim', kind: 'slider', label: L('Затемнение', 'Dim'), default: D.bgDim, min: 0, max: 1, step: 0.05, showIf: when('bgKind', 'image') },
		],
	},
	{
		id: 'grid',
		title: L('Сетка', 'Grid'),
		fields: [
			{ id: 'showGrid', kind: 'checkbox', label: L('Сетка', 'Grid'), default: D.showGrid },
			{ id: 'gridColor', kind: 'color', label: L('Цвет сетки', 'Grid color'), default: D.gridColor, showIf: when('showGrid', true) },
			{ id: 'gridOpacity', kind: 'slider', label: L('Прозрачность сетки', 'Grid opacity'), default: D.gridOpacity, min: 0, max: 1, step: 0.05, showIf: when('showGrid', true) },
		],
	},
	{
		id: 'axes',
		title: L('Оси', 'Axes'),
		fields: [
			{ id: 'showPriceAxis', kind: 'checkbox', label: L('Шкала цены', 'Price axis'), default: D.showPriceAxis },
			{
				id: 'priceAxisSide',
				kind: 'segmented',
				label: L('Сторона шкалы цены', 'Price axis side'),
				default: D.priceAxisSide,
				options: [opt('left', 'Слева', 'Left'), opt('right', 'Справа', 'Right')],
				showIf: when('showPriceAxis', true),
			},
			{ id: 'showTimeAxis', kind: 'checkbox', label: L('Шкала времени', 'Time axis'), default: D.showTimeAxis },
			{ id: 'axisColor', kind: 'color', label: L('Линии осей', 'Axis lines'), default: D.axisColor },
		],
	},
	{
		id: 'labels',
		title: L('Подписи', 'Labels'),
		fields: [
			{ id: 'labelColor', kind: 'color', label: L('Цвет подписей', 'Label color'), default: D.labelColor },
			{ id: 'lang', kind: 'segmented', label: L('Язык подписей', 'Label language'), default: D.lang, options: [opt('ru', 'Русский', 'Russian'), opt('en', 'English', 'English')] },
			{
				id: 'utcOffset',
				kind: 'number',
				label: L('Часовой пояс, UTC+ч', 'Time zone, UTC+h'),
				hint: L('Подписи времени одинаковы на сайте и в программе: пояс задаёт стиль, а не компьютер', 'Same time labels everywhere: the style sets the zone, not the computer'),
				default: D.utcOffset,
				min: -12,
				max: 14,
				step: 0.5,
			},
			{
				id: 'priceDecimals',
				kind: 'select',
				label: L('Знаков после запятой', 'Decimals'),
				default: D.priceDecimals,
				options: [opt('auto', 'Сами', 'Auto'), ...['0', '1', '2', '3', '4', '5', '6', '8'].map((n) => ({ value: n }))],
			},
		],
	},
	{
		id: 'lastPrice',
		title: L('Последняя цена', 'Last price'),
		fields: [
			{ id: 'showLastPrice', kind: 'checkbox', label: L('Последняя цена', 'Last price'), default: D.showLastPrice },
			{ id: 'lastPriceLine', kind: 'checkbox', label: L('Линия цены', 'Price line'), default: D.lastPriceLine, showIf: when('showLastPrice', true) },
			{ id: 'lastPriceTextColor', kind: 'color', label: L('Текст плашки', 'Label text'), default: D.lastPriceTextColor, showIf: when('showLastPrice', true) },
		],
	},
	{
		id: 'volume',
		title: L('Объёмы', 'Volume'),
		fields: [
			{ id: 'showVolume', kind: 'checkbox', label: L('Объёмы', 'Volume'), default: D.showVolume },
			{ id: 'volumeHeight', kind: 'slider', label: L('Высота объёмов', 'Volume height'), default: D.volumeHeight, min: 0.05, max: 0.5, step: 0.05, showIf: when('showVolume', true) },
			{ id: 'volumeOpacity', kind: 'slider', label: L('Яркость объёмов', 'Volume opacity'), default: D.volumeOpacity, min: 0.1, max: 1, step: 0.05, showIf: when('showVolume', true) },
		],
	},
	{
		id: 'font',
		title: L('Шрифт', 'Font'),
		fields: [
			{ id: 'fontFamily', kind: 'font', label: L('Шрифт', 'Font'), default: D.fontFamily },
			{ id: 'fontSize', kind: 'slider', label: L('Размер подписей', 'Label size'), default: D.fontSize, min: 8, max: 48, step: 1 },
		],
	},
	{
		id: 'padding',
		title: L('Отступы', 'Padding'),
		fields: [
			{ id: 'padTop', kind: 'slider', label: L('Сверху', 'Top'), default: D.padTop, min: 0, max: 300, step: 1 },
			{ id: 'padRight', kind: 'slider', label: L('Справа', 'Right'), default: D.padRight, min: 0, max: 300, step: 1 },
			{ id: 'padBottom', kind: 'slider', label: L('Снизу', 'Bottom'), default: D.padBottom, min: 0, max: 300, step: 1 },
			{ id: 'padLeft', kind: 'slider', label: L('Слева', 'Left'), default: D.padLeft, min: 0, max: 300, step: 1 },
		],
	},
	{
		id: 'title',
		title: L('Заголовок', 'Title'),
		fields: [
			{ id: 'showTitle', kind: 'checkbox', label: L('Заголовок', 'Title'), default: D.showTitle },
			{
				id: 'titleText',
				kind: 'text',
				label: L('Текст (пусто — название инструмента)', 'Text (empty — instrument name)'),
				hint: L(
					'Можно с переменными: {name} — название, {symbol} — код, {source} — источник, {interval} — интервал, {delay} — задержка',
					'Variables allowed: {name} — name, {symbol} — code, {source} — source, {interval} — interval, {delay} — delay',
				),
				default: D.titleText,
				showIf: when('showTitle', true),
			},
			{ id: 'titleSize', kind: 'slider', label: L('Размер заголовка', 'Title size'), default: D.titleSize, min: 10, max: 96, step: 1, showIf: when('showTitle', true) },
			{ id: 'titleColor', kind: 'color', label: L('Цвет заголовка', 'Title color'), default: D.titleColor, showIf: when('showTitle', true) },
			{ id: 'titlePrice', kind: 'checkbox', label: L('Цена и изменение', 'Price and change'), default: D.titlePrice, showIf: when('showTitle', true) },
		],
	},
	{
		id: 'source',
		title: L('Подпись источника', 'Source caption'),
		fields: [
			{ id: 'showSource', kind: 'checkbox', label: L('Подпись источника', 'Source caption'), hint: L('Например, «Binance · BTC / USDT · 1h»', 'E.g. “Binance · BTC / USDT · 1h”'), default: D.showSource },
			{
				id: 'captionText',
				kind: 'text',
				label: L('Текст подписи', 'Caption text'),
				hint: L(
					'Переменные: {source} — источник, {name} — название, {symbol} — код, {interval} — интервал, {delay} — задержка данных. Пустая переменная пропадает вместе с разделителем; пустой текст — как по умолчанию',
					'Variables: {source}, {name}, {symbol}, {interval}, {delay} (data delay). An empty variable disappears with its separator; empty text — the default',
				),
				default: D.captionText,
				showIf: when('showSource', true),
			},
			{ id: 'sourceSize', kind: 'slider', label: L('Размер подписи', 'Caption size'), default: D.sourceSize, min: 8, max: 48, step: 1, showIf: when('showSource', true) },
			{ id: 'sourceColor', kind: 'color', label: L('Цвет подписи', 'Caption color'), default: D.sourceColor, showIf: when('showSource', true) },
		],
	},
];

/** Поля стиля по порядку групп. */
export const styleFields: NodeField[] = GROUPS.flatMap((g) => g.fields);
/** Группы полей стиля: заголовок и id полей по порядку. */
export const styleGroups: { id: string; title: LocalText; fields: string[] }[] = GROUPS.map((g) => ({ id: g.id, title: g.title, fields: g.fields.map((f) => f.id) }));
/** Поля, значение которых — ссылка на файл (`LayerFileRef` или null): вместо ввода текста хозяин даёт выбор файла. */
export const styleFileFields: string[] = ['bgImage'];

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
			const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
			if (!Number.isFinite(n)) return undefined;
			return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, n));
		}
		default:
			return undefined;
	}
}

/** Стиль из сохранённых значений: недостающее и негодное — умолчанием, чужие ключи — прочь. */
export function normalizeStyle(values: unknown): Record<string, FieldValue> {
	const input = isRecord(values) ? values : {};
	const out: Record<string, FieldValue> = {};
	for (const f of styleFields) out[f.id] = valid(f, input[f.id]) ?? (f.default as FieldValue);
	return out;
}

/** То же с типами — для рисования. */
export function readStyle(values: unknown): ChartStyle {
	return normalizeStyle(values) as unknown as ChartStyle;
}

/** Стиль по умолчанию. */
export const defaultStyle: Record<string, FieldValue> = normalizeStyle({});

/** Подпись источника по умолчанию — когда текст подписи пуст. */
export const DEFAULT_CAPTION = D.captionText;

const preset = (id: string, title: LocalText, over: Partial<ChartStyle>) => ({ id, title, style: normalizeStyle({ ...defaultStyle, ...over }) });

/** Встроенные стили — основа для своих. */
export const presets: { id: string; title: LocalText; style: Record<string, FieldValue> }[] = [
	preset('dark', L('Тёмный', 'Dark'), {}),
	preset('light', L('Светлый', 'Light'), {
		bgColor: '#ffffff',
		gridColor: '#e0e3eb',
		axisColor: '#c9cbd2',
		labelColor: '#131722',
		titleColor: '#131722',
		sourceColor: '#787b86',
		upColor: '#089981',
		downColor: '#f23645',
	}),
	preset('neon', L('Неон', 'Neon'), {
		bgKind: 'gradient',
		bgColor: '#0f0c29',
		bgColor2: '#302b63',
		bgAngle: 160,
		upColor: '#00f5d4',
		downColor: '#f15bb5',
		gridColor: '#ffffff',
		gridOpacity: 0.08,
		axisColor: '#4a4580',
		labelColor: '#c8c3ff',
		titleColor: '#ffffff',
		sourceColor: '#9a94d6',
	}),
	preset('minimal', L('Минимал', 'Minimal'), {
		kind: 'area',
		bgColor: '#0b0e14',
		lineColor: '#4cc9f0',
		areaOpacity: 0.35,
		showGrid: false,
		showVolume: false,
		axisColor: '#0b0e14',
		labelColor: '#8a93a6',
		titleColor: '#e6edf3',
	}),
	preset('classic', L('Классика', 'Classic'), {
		kind: 'ohlc',
		lineWidth: 1.5,
		bgColor: '#f5f1e8',
		gridColor: '#d9d2c3',
		axisColor: '#b8ae9c',
		labelColor: '#3d3a33',
		titleColor: '#2b2924',
		sourceColor: '#7a7466',
		upColor: '#1b5e20',
		downColor: '#b71c1c',
		lastPriceTextColor: '#ffffff',
	}),
	preset('broadcast', L('Эфир', 'Broadcast'), {
		kind: 'line',
		lineWidth: 4,
		lineColor: '#ffd166',
		bgKind: 'gradient',
		bgColor: '#111827',
		bgColor2: '#1f2937',
		windowSize: 60,
		fontSize: 20,
		titleSize: 44,
		sourceSize: 18,
		padTop: 48,
		padRight: 48,
		padBottom: 40,
		padLeft: 48,
		showVolume: false,
		gridOpacity: 0.5,
	}),
];
