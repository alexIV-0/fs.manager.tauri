// Кадр графика целиком (design Р6). Рисует только по модели: ни времени на стене, ни случайных
// чисел — один и тот же вход даёт одни и те же вызовы холста. Состояние холста возвращается
// как было (save/restore): у хозяина стрима рядом другие слои.
//
// Порядок: фон → картинка/видео фона → сетка → объём → ряд → шкалы → последняя цена → заголовок →
// подпись → передний план. Возвращает элементы кадра (`LayerElement`, координаты кадра) — для
// подсветки и щелчка в редакторе (add-chart-tool); скрытые стилем не возвращаются.

import type { LayerContext2D, LayerElement, LayerFrame } from '../../../kit/plugin/contract';
import type { MediaFrame } from '../media';
import type { FlickerClock } from './wax';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import type { Change24 } from '../market/change24';
import { drawAxes, drawGrid, timeLabels } from './axes';
import { drawBackground, drawBackgroundMedia, drawForeground } from './background';
import { drawCaption, drawLastPrice, drawMessage } from './labels';
import { drawTitleBlock } from './title';
import { type Rect, computeLayout } from './layout';
import { drawSeries } from './series';
import { drawVolume } from './volume';

/** Id элементов кадра — постоянные: хозяин сопоставляет их своим разделам. */
export const ELEMENT_IDS = ['background', 'chart', 'volume', 'priceScale', 'timeScale', 'title', 'titleSub', 'titlePrice', 'titleChange', 'caption'] as const;
export type ChartElementId = (typeof ELEMENT_IDS)[number];

export type ChartModel = {
	style: ChartStyle;
	/** Видимое окно свечей, слева направо. */
	visible: readonly Candle[];
	/** Время свечи перед окном — для подписей времени (нет — null). */
	prevT: number | null;
	/** Шкала: цены и наибольший объём. */
	range: { min: number; max: number; volume: number };
	intervalMs: number;
	/** Пояс подписей времени, часы от UTC. */
	utcOffset: number;
	/** Заголовок — уже по шаблону стиля (`texts.ts`). */
	title: string;
	/** Подпись — уже по шаблону: «Binance · BTC / USDT · 1h». */
	caption: string;
	/** Шаг цены инструмента у источника (нет — null): число знаков цены и шкалы. */
	tick: number | null;
	/** Цена, от которой считается изменение в заголовке. */
	baseOpen: number | null;
	/** Подзаголовок столбика — уже по шаблону (add-chart-title-layout). */
	subtitle: string;
	/** Изменение за 24 ч (или за день) в момент кадра; нет — `null`. */
	change24: Change24 | null;
	/** Последнее изменение цены (цвет цены «по тику»); неизвестно — `null`. */
	tickUp: boolean | null;
	/** Что написать, когда свечей нет. */
	message: string;
	/** Часы дрожания пламени восковых свечей: ролик — `t`, живой — `frame.now`. */
	clock: FlickerClock;
	/** Кадр картинки или видео фона и переднего плана (нет или не готов — null). */
	bgMedia: MediaFrame | null;
	fgMedia: MediaFrame | null;
};

const element = (id: ChartElementId, r: Rect | null): LayerElement | null => (r && r.w > 0 && r.h > 0 ? { id, x: r.x, y: r.y, w: r.w, h: r.h } : null);

export function drawChart(ctx: LayerContext2D, frame: LayerFrame, m: ChartModel): LayerElement[] {
	const s = m.style;
	const last = m.visible.length ? m.visible[m.visible.length - 1] : null;
	// save — до раскладки: она меряет текст и ставит ctx.font.
	ctx.save();
	const L = computeLayout(ctx, frame, s, m.range, last ? last.c : null, m.tick);
	ctx.beginPath();
	ctx.rect(0, 0, L.width, L.height);
	ctx.clip();
	drawBackground(ctx, s, L.width, L.height);
	drawBackgroundMedia(ctx, s, L.width, L.height, m.bgMedia);
	let titleBoxes: { id: string; rect: Rect }[];
	let captionBox: Rect | null;
	const titleInfo = { text: m.title, sub: m.subtitle, last, baseOpen: m.baseOpen, change24: m.change24, tickUp: m.tickUp };
	if (!last) {
		titleBoxes = drawTitleBlock(ctx, s, L, titleInfo);
		drawMessage(ctx, s, L, m.message);
		captionBox = drawCaption(ctx, s, L, m.caption);
	} else {
		const labels = timeLabels(ctx, s, L, m.visible, m.prevT, m.intervalMs, m.utcOffset);
		drawGrid(ctx, s, L, labels);
		drawVolume(ctx, s, L, m.visible);
		drawSeries(ctx, s, L, m.visible, m.clock);
		const plate = s.showLastPrice ? { y: Math.min(L.price.y + L.price.h, Math.max(L.price.y, L.y(last.c))), h: L.fontPx * 1.6 } : null;
		drawAxes(ctx, s, L, labels, plate);
		drawLastPrice(ctx, s, L, last);
		titleBoxes = drawTitleBlock(ctx, s, L, titleInfo);
		captionBox = drawCaption(ctx, s, L, m.caption);
	}
	drawForeground(ctx, s, L.width, L.height, m.fgMedia);
	ctx.restore();

	// Снизу вверх: при щелчке хозяин берёт последний подходящий (фон — под всеми).
	return [
		element('background', { x: 0, y: 0, w: L.width, h: L.height }),
		element('chart', L.price),
		element('volume', L.volume),
		element('priceScale', L.priceAxis),
		element('timeScale', L.timeAxis),
		...titleBoxes.map((t) => element(t.id as ChartElementId, t.rect)),
		element('caption', captionBox),
	].filter((e): e is LayerElement => e !== null);
}
