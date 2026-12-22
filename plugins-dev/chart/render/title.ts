// Заголовок графика (add-chart-title-layout): в строку — прежний `drawTitle` (`labels.ts`), столбиком — как у образца
// Den (`den_live.html`: #pair, #sub, #px, #chg): пара крупно и жирно, подзаголовок мелко и серым (заглавными), цена
// моноширинным крупно цветом по тику, изменение за 24 ч — подпись серым и числа цветом знака. У каждой строки — свой
// элемент кадра (`title`, `titleSub`, `titlePrice`, `titleChange`): щелчок по любой открывает «Заголовок».
//
// Высота блока — сумма видимых строк с отступами образца (в долях размера строки: 8/15, 18/64, 10/19); её же
// резервирует раскладка (`computeLayout`). Рисует только по аргументам — ни часов, ни случайности.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { Change24 } from '../market/change24';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { formatChange, formatNumber } from './format';
import { drawTitle } from './labels';
import type { Layout, Rect } from './layout';

export type TitleLineId = 'title' | 'titleSub' | 'titlePrice' | 'titleChange';

/** Что знает заголовок кадра сверх стиля. */
export type TitleInfo = {
	/** Пара / текст заголовка — уже по шаблону. */
	text: string;
	/** Подзаголовок — уже по шаблону. */
	sub: string;
	/** Последняя свеча кадра (нет — заголовок без цены и изменения). */
	last: Candle | null;
	/** Цена начала окна или периода — изменение «от начала окна» (как в строке). */
	baseOpen: number | null;
	/** Изменение за 24 ч (или за день); нет — строка изменения с базой «за 24 ч» не рисуется. */
	change24: Change24 | null;
	/** Последнее изменение цены: вверх — true, вниз — false, неизвестно — null. */
	tickUp: boolean | null;
};

type Line = { id: TitleLineId; size: number; box: number; gap: number };

/** Видимые строки столбика с размерами в пикселях холста (`u` — плотность пикселей). */
function stackLines(s: ChartStyle, u: number): Line[] {
	const out: Line[] = [];
	if (s.titleShowPair) out.push({ id: 'title', size: s.titleSize * u, box: s.titleSize * u, gap: 0 });
	if (s.titleSubShow) out.push({ id: 'titleSub', size: s.titleSubSize * u, box: s.titleSubSize * u * 1.25, gap: s.titleSubSize * u * (8 / 15) });
	if (s.titleShowPrice) out.push({ id: 'titlePrice', size: s.titlePriceSize * u, box: s.titlePriceSize * u, gap: s.titlePriceSize * u * (18 / 64) });
	if (s.titleShowChange) out.push({ id: 'titleChange', size: s.titleChangeSize * u, box: s.titleChangeSize * u * 1.25, gap: s.titleChangeSize * u * (10 / 19) });
	if (out.length) out[0] = { ...out[0], gap: 0 };
	return out;
}

/** Высота строки заголовка: в строку — как было (1,5 размера), столбиком — сумма строк. */
export function titleRowHeight(s: ChartStyle, u: number): number {
	if (!s.showTitle) return 0;
	if (s.titleLayout !== 'stack') return s.titleSize * u * 1.5;
	const lines = stackLines(s, u);
	return lines.reduce((h, l) => h + l.gap + l.box, 0);
}

function startX(row: Rect, w: number, align: ChartStyle['titleAlign']): number {
	if (align === 'center') return row.x + (row.w - w) / 2;
	if (align === 'right') return row.x + row.w - w;
	return row.x;
}

const fontOf = (L: Layout, family: string, px: number, weight: string) => L.font(family, px, weight);

/** Подпись изменения: своя или по базе и языку. */
function changeLabel(s: ChartStyle, basis: '24h' | 'day' | 'window'): string {
	const own = s.titleChangeLabel.trim();
	if (own) return own;
	const en = s.lang === 'en';
	if (basis === '24h') return en ? '24h' : 'за 24 ч';
	if (basis === 'day') return en ? 'day' : 'за день';
	return '';
}

/** Числа изменения: «+0.0035 (+0.33%)», только число или только проценты. */
function changeNumbers(s: ChartStyle, L: Layout, change: number, pct: number): string {
	const sign = change > 0 ? '+' : change < 0 ? '−' : '';
	const abs = `${sign}${formatNumber(Math.abs(change), L.lastDecimals, s.lang)}`;
	const per = formatChange(pct / 100, s.lang);
	if (s.titleChangeAbs && s.titleChangePct) return `${abs} (${per})`;
	if (s.titleChangeAbs) return abs;
	if (s.titleChangePct) return per;
	return '';
}

/** Цвет цены столбика. */
function priceColor(s: ChartStyle, last: Candle, tickUp: boolean | null): string {
	if (s.titlePriceColorBy === 'custom') return s.titlePriceColor;
	if (s.titlePriceColorBy === 'tick' && tickUp !== null) return tickUp ? s.upColor : s.downColor;
	return last.c >= last.o ? s.upColor : s.downColor;
}

/**
 * Заголовок в своей строке раскладки (`L.title`). Возвращает рамки нарисованных строк для `elements()`; нет строки —
 * пусто. В строку — ровно прежний `drawTitle` (элемент `title`).
 */
export function drawTitleBlock(ctx: LayerContext2D, s: ChartStyle, L: Layout, info: TitleInfo): { id: TitleLineId; rect: Rect }[] {
	const row = L.title;
	if (!row) return [];
	if (s.titleLayout !== 'stack') {
		const r = drawTitle(ctx, s, L, info.text, info.last, info.baseOpen);
		return r ? [{ id: 'title', rect: r }] : [];
	}
	const out: { id: TitleLineId; rect: Rect }[] = [];
	const lines = stackLines(s, L.u);
	ctx.textBaseline = 'middle';
	ctx.textAlign = 'left';
	let y = row.y;
	for (const line of lines) {
		y += line.gap;
		const mid = y + line.box / 2;
		let w = 0;
		let x = row.x;
		if (line.id === 'title') {
			ctx.font = fontOf(L, s.titleFont, line.size, '700');
			w = ctx.measureText(info.text).width;
			x = startX(row, w, s.titleAlign);
			ctx.fillStyle = s.titleColor;
			ctx.fillText(info.text, x, mid);
		} else if (line.id === 'titleSub') {
			const text = s.titleSubUpper ? info.sub.toUpperCase() : info.sub;
			ctx.font = fontOf(L, s.titleSubFont, line.size, '500');
			// Разрядка образца — 0,04 em (где холст её умеет).
			const spaced = 'letterSpacing' in ctx;
			if (spaced) (ctx as { letterSpacing: string }).letterSpacing = `${Math.round(line.size * 0.04 * 100) / 100}px`;
			w = ctx.measureText(text).width;
			x = startX(row, w, s.titleAlign);
			ctx.fillStyle = s.titleSubColor;
			ctx.fillText(text, x, mid);
			if (spaced) (ctx as { letterSpacing: string }).letterSpacing = '0px';
		} else if (line.id === 'titlePrice') {
			if (info.last) {
				const text = formatNumber(info.last.c, L.lastDecimals, s.lang);
				ctx.font = fontOf(L, s.titlePriceFont, line.size, '700');
				w = ctx.measureText(text).width;
				x = startX(row, w, s.titleAlign);
				ctx.fillStyle = priceColor(s, info.last, info.tickUp);
				ctx.fillText(text, x, mid);
			}
		} else {
			// Изменение: за 24 ч (или за день) — из опорного ряда; от начала окна — как в строке.
			let change: { basis: '24h' | 'day' | 'window'; change: number; pct: number } | null = null;
			if (info.last && s.titleChangeBasis === 'window' && info.baseOpen) change = { basis: 'window', change: info.last.c - info.baseOpen, pct: ((info.last.c - info.baseOpen) / info.baseOpen) * 100 };
			else if (info.last && s.titleChangeBasis === '24h' && info.change24) change = info.change24;
			const numbers = change ? changeNumbers(s, L, change.change, change.pct) : '';
			if (change && numbers) {
				const label = changeLabel(s, change.basis);
				const labelFont = fontOf(L, s.titleChangeFont, line.size, '500');
				const numFont = fontOf(L, s.titleChangeFont, line.size, '700');
				ctx.font = labelFont;
				const lw = label ? ctx.measureText(label).width : 0;
				const gap = label ? line.size * 0.5 : 0;
				ctx.font = numFont;
				const nw = ctx.measureText(numbers).width;
				w = lw + gap + nw;
				x = startX(row, w, s.titleAlign);
				if (label) {
					ctx.font = labelFont;
					ctx.fillStyle = s.titleChangeColor;
					ctx.fillText(label, x, mid);
				}
				ctx.font = numFont;
				ctx.fillStyle = change.change >= 0 ? s.upColor : s.downColor;
				ctx.fillText(numbers, x + lw + gap, mid);
			}
		}
		if (w > 0) out.push({ id: line.id, rect: { x, y, w, h: line.box } });
		y += line.box;
	}
	return out;
}
