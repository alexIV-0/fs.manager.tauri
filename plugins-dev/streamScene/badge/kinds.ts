// Виды плашек (add-scene-widgets 7.1; design Д10, Д11): раскладка, расчётный размер, подписи EN / RU по
// умолчанию, нужные цвета и читаемые данные — каталог `badgeKinds`, именованный экспорт `scene.js`: по нему
// редактор сайта строит меню «+ Слой → Плашка» и поля свойств, новый вид не требует правки сайта.
//
// Числа раскладки — из образца (`den_live.html`, CSS `#hud`: 46 / 15 / 64 / 19 px, пилюли тренда и погоды, полоса
// накала 300 px, LIVE справа сверху); координаты — в расчётном прямоугольнике вида (`size`), плашка вписывается в
// рамку слоя целиком без искажения (`badge/draw.ts`). Эмодзи образца (🔥 ❄️ ☀️ 🌤 ⛈) заменены иконками кодом
// (`badge/icons.ts`): шрифт эмодзи у браузера сайта и окна программы разный, кадр разошёлся бы.

import type { LocalText, SceneBadgeColorsV2, SceneBadgeKind, SceneBadgeKindInfo } from '../../../kit/plugin/contract';

const L = (ru: string, en: string): LocalText => ({ ru, en });
const label = (key: string, ru: string, en: string, textRu: string, textEn: string): SceneBadgeKindInfo['labels'][number] => ({ key, title: L(ru, en), en: textEn, ru: textRu });

/** Цвета по умолчанию — образец: рост #22E3A1, падение #FF4D61, перегрев оранжевый (свой ключ `hot`, design Open Questions). */
export const BADGE_COLORS_DEFAULT: SceneBadgeColorsV2 = {
	text: '#EEF2F6',
	muted: '#7D8796',
	up: '#22E3A1',
	down: '#FF4D61',
	hot: '#FF6B3D',
	cold: '#4C9BFF',
	warn: '#FFC24B',
	panel: '#0C1119',
	border: '#273143',
};

/** Шрифты по умолчанию: подписи — `sans-serif`, цифры — `monospace`; «как у образца» — карточка «Библиотеки» (Inter Tight, JetBrains Mono). */
export const BADGE_FONT_FAMILY_DEFAULT = 'sans-serif';
export const BADGE_NUMBER_FAMILY_DEFAULT = 'monospace';
/** Подложка по умолчанию — нет (образец без подложки). */
export const BADGE_PANEL_DEFAULT: NonNullable<import('../../../kit/plugin/contract').SceneBadgePropsV2['panel']> = { radius: 12, padding: 10, borderWidth: 1 };

/** Каталог видов плашек — по порядку меню. */
export const badgeKinds: SceneBadgeKindInfo[] = [
	{
		kind: 'pair',
		title: L('Пара', 'Pair'),
		size: { w: 360, h: 72 },
		align: 'left',
		labels: [label('title', 'Название', 'Title', '{name}', '{name}'), label('subtitle', 'Подпись', 'Subtitle', '{source} · {interval}', '{source} · {interval}')],
		colors: ['text', 'muted'],
		uses: ['name', 'symbol', 'source', 'interval'],
	},
	{
		kind: 'price',
		title: L('Цена', 'Price'),
		size: { w: 420, h: 110 },
		align: 'left',
		labels: [label('value', 'Число', 'Value', '{price}', '{price}')],
		colors: ['text', 'muted', 'up', 'down'],
		uses: ['price', 'tick', 'priceDigits'],
	},
	{
		kind: 'change',
		title: L('Изменение за 24 ч', '24 h change'),
		size: { w: 420, h: 44 },
		align: 'left',
		labels: [label('label', 'Подпись', 'Label', '24 ч', '24h'), label('labelDay', 'Подпись «за день»', 'Label “per day”', 'за день', '1D'), label('value', 'Число', 'Value', '{change24} ({change24pct})', '{change24} ({change24pct})')],
		colors: ['text', 'muted', 'up', 'down'],
		uses: ['change24', 'change24pct', 'changeBasis'],
	},
	{
		kind: 'trend',
		title: L('Тренд', 'Trend'),
		size: { w: 340, h: 64 },
		align: 'left',
		labels: [label('bull', 'Быки', 'Bulls', 'БЫКИ У РУЛЯ', 'BULLS IN CONTROL'), label('bear', 'Медведи', 'Bears', 'МЕДВЕДИ У РУЛЯ', 'BEARS IN CONTROL'), label('none', 'Тренда нет', 'No trend', 'ТРЕНДА НЕТ', 'NO CLEAR TREND')],
		colors: ['text', 'muted', 'up', 'down'],
		uses: ['trend'],
	},
	{
		kind: 'heat',
		title: L('Накал рынка', 'Market heat'),
		size: { w: 340, h: 64 },
		align: 'left',
		labels: [
			label('title', 'Заголовок', 'Title', 'НАКАЛ РЫНКА', 'MARKET HEAT'),
			label('hot', 'Перегрев', 'Overheated', 'ПЕРЕГРЕВ', 'OVERHEATED'),
			label('cold', 'Перепроданность', 'Oversold', 'ПЕРЕПРОДАННОСТЬ', 'OVERSOLD'),
			label('normal', 'Норма', 'Normal', 'RSI {rsi}', 'RSI {rsi}'),
		],
		colors: ['text', 'muted', 'up', 'down', 'hot', 'cold', 'border'],
		uses: ['rsi', 'heat'],
	},
	{
		kind: 'weather',
		title: L('Погода', 'Weather'),
		size: { w: 280, h: 40 },
		align: 'left',
		labels: [label('calm', 'Штиль', 'Calm', 'ШТИЛЬ', 'CALM'), label('active', 'Активно', 'Active', 'АКТИВНО', 'ACTIVE'), label('storm', 'Шторм', 'Storm', 'ШТОРМОВОЕ ПРЕДУПРЕЖДЕНИЕ', 'STORM WARNING')],
		colors: ['text', 'muted', 'warn'],
		uses: ['weather'],
	},
	{
		kind: 'live',
		title: L('В эфире', 'Live'),
		size: { w: 260, h: 64 },
		align: 'right',
		labels: [label('live', 'В эфире', 'Live', 'В ЭФИРЕ', 'LIVE'), label('closed', 'Закрыто', 'Closed', 'ЗАКРЫТО', 'CLOSED'), label('wait', 'Подключение', 'Connecting', 'ПОДКЛЮЧЕНИЕ', 'CONNECTING'), label('clock', 'Часы', 'Clock', '{clock} {zone}', '{clock} {zone}')],
		colors: ['text', 'muted', 'down'],
		uses: ['feed', 'marketOpen', 'time'],
	},
	{
		kind: 'countdown',
		title: L('До закрытия свечи', 'Candle countdown'),
		size: { w: 260, h: 30 },
		align: 'right',
		labels: [label('value', 'Текст', 'Text', 'свеча закроется через {countdown}', 'candle closes in {countdown}')],
		colors: ['text', 'muted'],
		uses: ['countdown'],
	},
];

/** Вид по имени; незнакомый — `null`. */
export const badgeKindOf = (kind: unknown): SceneBadgeKindInfo | null => badgeKinds.find((k) => k.kind === kind) ?? null;

// ── Раскладка (пиксели расчётного прямоугольника вида) ────────────────────────────────────────────

/** Шрифт строки: кегль (px) и межбуквенное (em) — как в CSS образца. */
export type TextStyle = { size: number; letterSpacing?: number; weight?: number; mono?: boolean };

export const PAIR = { title: { size: 46, weight: 700 } as TextStyle, sub: { size: 15, weight: 500, letterSpacing: 0.04 } as TextStyle, gap: 8 };
export const PRICE = { size: { size: 64, weight: 700, mono: true } as TextStyle };
export const CHANGE = { size: { size: 19, weight: 500, mono: true } as TextStyle, label: { size: 19, weight: 500, mono: true } as TextStyle, gap: 6 };
export const TREND = {
	icon: 46,
	gap: 12,
	text: { size: 17, weight: 700, letterSpacing: 0.14 } as TextStyle,
	padX: 16,
	padY: 8,
	border: 1,
	glow: 10,
	glowAlpha: 0.55,
};
export const HEAT = {
	title: { size: 12, weight: 700, letterSpacing: 0.16 } as TextStyle,
	status: { size: 13, weight: 700, mono: true, letterSpacing: 0.02 } as TextStyle,
	zones: { size: 10, weight: 600, letterSpacing: 0.14 } as TextStyle,
	barY: 24,
	barH: 10,
	mark: 18,
	icon: 16,
	/** Полоса: холодная зона ≤ 30, тёмная середина, горячая ≥ 70 (остановки градиента образца). */
	stops: [0, 0.26, 0.32, 0.68, 0.74, 1] as const,
};
export const WEATHER = { text: { size: 14, weight: 700, letterSpacing: 0.13 } as TextStyle, icon: 18, gap: 9, padX: 15, padY: 7, border: 1, glow: 13, glowAlpha: 0.35 };
export const LIVE = {
	word: { size: 15, weight: 700, letterSpacing: 0.14 } as TextStyle,
	clock: { size: 17, weight: 500, mono: true } as TextStyle,
	dot: 9,
	gap: 9,
	padX: 14,
	padY: 7,
	border: 1,
	clockGap: 12,
};
export const COUNTDOWN = { text: { size: 15, weight: 500, mono: true } as TextStyle, bold: { size: 15, weight: 700, mono: true } as TextStyle };
