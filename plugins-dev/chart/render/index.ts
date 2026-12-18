// Кадр графика целиком (design Р6). Рисует только по модели: ни времени на стене, ни случайных
// чисел — один и тот же вход даёт одни и те же вызовы холста. Состояние холста возвращается
// как было (save/restore): у хозяина стрима рядом другие слои.

import type { LayerContext2D, LayerFrame } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { drawAxes, drawGrid, timeLabels } from './axes';
import { type BackgroundImage, drawBackground } from './background';
import { drawCaption, drawLastPrice, drawMessage, drawTitle } from './labels';
import { computeLayout } from './layout';
import { drawSeries, drawVolume } from './series';

export type { BackgroundImage } from './background';

export type ChartModel = {
	style: ChartStyle;
	/** Видимое окно свечей, слева направо. */
	visible: readonly Candle[];
	/** Время свечи перед окном — для подписей времени (нет — null). */
	prevT: number | null;
	/** Шкала: цены и наибольший объём. */
	range: { min: number; max: number; volume: number };
	intervalMs: number;
	/** Заголовок — уже по шаблону стиля (`texts.ts`). */
	title: string;
	/** Подпись источника — уже по шаблону: «Binance · BTC / USDT · 1h». */
	caption: string;
	/** Шаг цены инструмента у источника (нет — null): число знаков цены и шкалы. */
	tick: number | null;
	/** Цена, от которой считается изменение в заголовке. */
	baseOpen: number | null;
	/** Что написать, когда свечей нет. */
	message: string;
	image: BackgroundImage | null;
};

export function drawChart(ctx: LayerContext2D, frame: LayerFrame, m: ChartModel): void {
	const s = m.style;
	const last = m.visible.length ? m.visible[m.visible.length - 1] : null;
	// save — до раскладки: она меряет текст и ставит ctx.font.
	ctx.save();
	const L = computeLayout(ctx, frame, s, m.range, last ? last.c : null, m.tick);
	const title = m.title;
	ctx.beginPath();
	ctx.rect(0, 0, L.width, L.height);
	ctx.clip();
	drawBackground(ctx, s, L.width, L.height, m.image);
	if (!last) {
		drawTitle(ctx, s, L, title, null, null);
		drawMessage(ctx, s, L, m.message);
		drawCaption(ctx, s, L, m.caption);
		ctx.restore();
		return;
	}
	const labels = timeLabels(ctx, s, L, m.visible, m.prevT, m.intervalMs);
	drawGrid(ctx, s, L, labels);
	drawVolume(ctx, s, L, m.visible);
	drawSeries(ctx, s, L, m.visible);
	const plate = s.showLastPrice ? { y: Math.min(L.price.y + L.price.h, Math.max(L.price.y, L.y(last.c))), h: L.fontPx * 1.6 } : null;
	drawAxes(ctx, s, L, labels, plate);
	drawLastPrice(ctx, s, L, last);
	drawTitle(ctx, s, L, title, last, m.baseOpen);
	drawCaption(ctx, s, L, m.caption);
	ctx.restore();
}
