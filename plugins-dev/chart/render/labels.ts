// Заголовок с ценой и изменением, подпись источника, последняя цена (линия и плашка) и сообщение
// вместо графика («нет данных», «загрузка…», ошибка источника).

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { formatChange, formatNumber } from './format';
import type { Layout } from './layout';

export function drawTitle(ctx: LayerContext2D, s: ChartStyle, L: Layout, text: string, last: Candle | null, baseOpen: number | null): void {
	if (!L.title) return;
	const size = s.titleSize * L.u;
	const y = L.title.y + L.title.h / 2;
	let x = L.title.x;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillStyle = s.titleColor;
	if (text) {
		ctx.font = L.font(size, '600');
		ctx.fillText(text, x, y);
		x += ctx.measureText(text).width + size * 0.6;
	}
	if (!s.titlePrice || !last) return;
	const price = formatNumber(last.c, L.lastDecimals, s.lang);
	ctx.font = L.font(size * 0.8);
	ctx.fillText(price, x, y);
	x += ctx.measureText(price).width + size * 0.5;
	if (baseOpen) {
		const change = (last.c - baseOpen) / baseOpen;
		ctx.fillStyle = change >= 0 ? s.upColor : s.downColor;
		ctx.fillText(formatChange(change, s.lang), x, y);
	}
}

export function drawCaption(ctx: LayerContext2D, s: ChartStyle, L: Layout, text: string): void {
	if (!L.caption || !text) return;
	ctx.font = L.font(s.sourceSize * L.u);
	ctx.fillStyle = s.sourceColor;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, L.caption.x, L.caption.y + L.caption.h / 2);
}

/** Линия и плашка последней цены. Возвращает место плашки — подписи шкалы под ней не рисуются. */
export function drawLastPrice(ctx: LayerContext2D, s: ChartStyle, L: Layout, last: Candle): { y: number; h: number } | null {
	if (!s.showLastPrice || !(L.price.h > 0)) return null;
	const color = last.c >= last.o ? s.upColor : s.downColor;
	const y = Math.min(L.price.y + L.price.h, Math.max(L.price.y, L.y(last.c)));
	if (s.lastPriceLine) {
		ctx.strokeStyle = color;
		ctx.lineWidth = Math.max(1, Math.round(L.u));
		ctx.setLineDash([4 * L.u, 4 * L.u]);
		ctx.beginPath();
		ctx.moveTo(L.price.x, y);
		ctx.lineTo(L.price.x + L.price.w, y);
		ctx.stroke();
		ctx.setLineDash([]);
	}
	const text = formatNumber(last.c, L.lastDecimals, s.lang);
	ctx.font = L.font(L.fontPx, '600');
	const h = L.fontPx * 1.6;
	const w = L.priceAxis ? L.priceAxis.w : ctx.measureText(text).width + L.fontPx;
	const x = L.priceAxis ? L.priceAxis.x : L.price.x + L.price.w - w;
	ctx.fillStyle = color;
	ctx.fillRect(x, y - h / 2, w, h);
	ctx.fillStyle = s.lastPriceTextColor;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, x + w / 2, y);
	return { y, h };
}

export function drawMessage(ctx: LayerContext2D, s: ChartStyle, L: Layout, text: string): void {
	const box = L.plot.w > 0 && L.plot.h > 0 ? L.plot : { x: 0, y: 0, w: L.width, h: L.height };
	ctx.font = L.font(L.fontPx * 1.4);
	ctx.fillStyle = s.labelColor;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, box.x + box.w / 2, box.y + box.h / 2);
}
