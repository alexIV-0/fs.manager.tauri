// Заголовок (текст, цена, изменение), подпись, последняя цена (линия и плашка) и сообщение вместо
// графика («нет данных», «загрузка…», ошибка источника). Заголовок и подпись стоят в своей строке
// (`Layout.title`/`caption`) слева, по центру или справа и возвращают прямоугольник того, что
// нарисовали, — для `elements()`.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { formatChange, formatNumber } from './format';
import type { Layout, Rect } from './layout';

type Align = 'left' | 'center' | 'right';

/** Начало текста ширины `w` в строке `row` по выравниванию. */
function startX(row: Rect, w: number, align: Align): number {
	if (align === 'center') return row.x + (row.w - w) / 2;
	if (align === 'right') return row.x + row.w - w;
	return row.x;
}

/** Нарисованное в строке: по ширине текста; пусто — вся строка (по ней тоже можно щёлкнуть). */
function boxOf(row: Rect, x: number, w: number): Rect {
	return w > 0 ? { x, y: row.y, w, h: row.h } : { ...row };
}

/** Заголовок: текст, цена и изменение — по галочкам стиля. Возвращает нарисованное (нет строки — null). */
export function drawTitle(ctx: LayerContext2D, s: ChartStyle, L: Layout, text: string, last: Candle | null, baseOpen: number | null): Rect | null {
	const row = L.title;
	if (!row) return null;
	const size = s.titleSize * L.u;
	const parts: { text: string; font: string; color: string; gapAfter: number; w: number }[] = [];
	if (text) parts.push({ text, font: L.font(s.titleFont, size, '600'), color: s.titleColor, gapAfter: size * 0.6, w: 0 });
	if (last && s.titleShowPrice) parts.push({ text: formatNumber(last.c, L.lastDecimals, s.lang), font: L.font(s.titleFont, size * 0.8), color: s.titleColor, gapAfter: size * 0.5, w: 0 });
	if (last && s.titleShowChange && baseOpen) {
		const change = (last.c - baseOpen) / baseOpen;
		parts.push({ text: formatChange(change, s.lang), font: L.font(s.titleFont, size * 0.8), color: change >= 0 ? s.upColor : s.downColor, gapAfter: 0, w: 0 });
	}
	let total = 0;
	parts.forEach((p, i) => {
		ctx.font = p.font;
		p.w = ctx.measureText(p.text).width;
		total += p.w + (i < parts.length - 1 ? p.gapAfter : 0);
	});
	const x0 = startX(row, total, s.titleAlign);
	const y = row.y + row.h / 2;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	let x = x0;
	for (const p of parts) {
		ctx.font = p.font;
		ctx.fillStyle = p.color;
		ctx.fillText(p.text, x, y);
		x += p.w + p.gapAfter;
	}
	return boxOf(row, x0, total);
}

/** Подпись по шаблону. Возвращает нарисованное (нет строки — null). */
export function drawCaption(ctx: LayerContext2D, s: ChartStyle, L: Layout, text: string): Rect | null {
	const row = L.caption;
	if (!row) return null;
	if (!text) return boxOf(row, row.x, 0);
	ctx.font = L.font(s.captionFont, s.captionSize * L.u);
	const w = ctx.measureText(text).width;
	const x = startX(row, w, s.captionAlign);
	ctx.fillStyle = s.captionColor;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, x, row.y + row.h / 2);
	return boxOf(row, x, w);
}

/** Цвет плашки и линии последней цены: по свече (рост/падение) или свой. */
function lastPriceColor(s: ChartStyle, last: Candle): string {
	if (s.lastPriceColorBy === 'custom') return s.lastPriceColor;
	return last.c >= last.o ? s.upColor : s.downColor;
}

/** Линия и плашка последней цены. Возвращает место плашки — подписи шкалы под ней не рисуются. */
export function drawLastPrice(ctx: LayerContext2D, s: ChartStyle, L: Layout, last: Candle): { y: number; h: number } | null {
	if (!s.showLastPrice || !(L.price.h > 0)) return null;
	const color = lastPriceColor(s, last);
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
	ctx.font = L.font(s.scaleFont, L.fontPx, '600');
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

/** Доля высоты кадра под размер сообщения вместо графика (видно и в уменьшенном предпросмотре). */
const MESSAGE_SIZE = 0.035;
const MESSAGE_LINES = 4;

/** Слова по строкам не шире `max`; длиннее `MESSAGE_LINES` строк — последняя с «…». */
function wrapLines(ctx: LayerContext2D, text: string, max: number): string[] {
	const words = text.split(/\s+/).filter(Boolean);
	const lines: string[] = [];
	let line = '';
	for (const word of words) {
		const next = line ? `${line} ${word}` : word;
		if (line && ctx.measureText(next).width > max) {
			lines.push(line);
			line = word;
		} else line = next;
	}
	if (line) lines.push(line);
	if (lines.length <= MESSAGE_LINES) return lines;
	const kept = lines.slice(0, MESSAGE_LINES);
	kept[MESSAGE_LINES - 1] += '…';
	return kept;
}

/**
 * Сообщение вместо графика («нет данных», «загрузка…», ошибка источника): по центру области графика,
 * размер — доля высоты кадра (не меньше подписей шкал), длинное — в несколько строк.
 */
export function drawMessage(ctx: LayerContext2D, s: ChartStyle, L: Layout, text: string): void {
	const box = L.plot.w > 0 && L.plot.h > 0 ? L.plot : { x: 0, y: 0, w: L.width, h: L.height };
	const size = Math.max(L.height * MESSAGE_SIZE, L.fontPx * 1.4);
	ctx.font = L.font(s.scaleFont, size);
	ctx.fillStyle = s.scaleColor;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const lines = wrapLines(ctx, text, Math.max(size * 4, box.w * 0.8));
	const step = size * 1.3;
	const y0 = box.y + box.h / 2 - ((lines.length - 1) * step) / 2;
	lines.forEach((line, i) => ctx.fillText(line, box.x + box.w / 2, y0 + i * step));
}
