// Заголовок графика (add-chart-title-layout): `drawTitle` рисует оба вида раскладки и возвращает рамку
// нарисованного (элемент кадра `title` — щелчок по любой строке открывает «Заголовок»).
//   в строку   — как было: текст, цена и изменение в одной строке (`drawTitleRow`, вызовы холста прежние);
//   столбиком  — как у образца Den (`den_live.html`: #pair, #sub, #px, #chg): пара крупно и жирно, подзаголовок
//                мелко и серым (заглавными), цена моноширинным крупно цветом по тику, изменение за 24 ч — подпись
//                серым и числа цветом знака.
// Высота столбика — сумма видимых строк с отступами образца (его пиксели при 1080p в долях размера строки:
// 8/15, 18/64, 10/19); её же резервирует раскладка (`computeLayout`). Рисует только по аргументам — ни часов,
// ни случайности: кадр ролика — функция от `t` и истории.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import { signedChange, signedPercent, type Change24 } from '../market/change24';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { formatChange, formatNumber } from './format';
import type { Layout, Rect } from './layout';

/** Что знает заголовок кадра сверх стиля. */
export type TitleInfo = {
	/** Текст заголовка (в строку) или пары — первой строки столбика; уже по шаблону. */
	text: string;
	/** Подзаголовок столбика — уже по шаблону; нет — пусто. */
	sub?: string;
	/** Последняя свеча кадра (нет — заголовок без цены и изменения). */
	last: Candle | null;
	/** Цена начала окна или периода — изменение «от начала окна» (как в строке). */
	baseOpen: number | null;
	/** Изменение за 24 ч (или за день) в момент кадра; нет или не нужно — `null`. */
	change24?: Change24 | null;
	/** Последнее изменение цены: вверх — true, вниз — false, неизвестно — null. */
	tickUp?: boolean | null;
};

type Align = 'left' | 'center' | 'right';

/** Подстрока строки: текст, шрифт холста и цвет. */
type Part = { text: string; font: string; color: string };

/** Начало текста шириной `w` в строке `row` по выравниванию. */
export function startX(row: Rect, w: number, align: Align): number {
	if (align === 'center') return row.x + (row.w - w) / 2;
	if (align === 'right') return row.x + row.w - w;
	return row.x;
}

/** Нарисованное в строке: по ширине текста; пусто — вся строка (по ней тоже можно щёлкнуть). */
export function boxOf(row: Rect, x: number, w: number): Rect {
	return w > 0 ? { x, y: row.y, w, h: row.h } : { ...row };
}

/** Строка столбика: размер шрифта, высота строки и отступ над ней, пиксели холста. */
type Line = { kind: 'pair' | 'sub' | 'price' | 'change'; size: number; box: number; gap: number };

/** Видимые строки столбика (по галочкам стиля) с числами образца: отступы 8, 18 и 10 px при 1080p. */
function stackLines(s: ChartStyle, u: number): Line[] {
	const out: Line[] = [];
	if (s.titleShowPair) {
		const size = s.titleSize * u;
		// line-height: 1.
		out.push({ kind: 'pair', size, box: size, gap: 0 });
	}
	if (s.titleSubShow) {
		const size = s.titleSubSize * u;
		// line-height «normal» (около 1,25), отступ 8 px при размере 15.
		out.push({ kind: 'sub', size, box: size * 1.25, gap: size * (8 / 15) });
	}
	if (s.titleShowPrice) {
		const size = s.titlePriceSize * u;
		// line-height: 1, отступ 18 px при размере 64.
		out.push({ kind: 'price', size, box: size, gap: size * (18 / 64) });
	}
	if (s.titleShowChange) {
		const size = s.titleChangeSize * u;
		// line-height «normal» (около 1,25), отступ 10 px при размере 19.
		out.push({ kind: 'change', size, box: size * 1.25, gap: size * (10 / 19) });
	}
	return out;
}

/** Высота строки заголовка: в строку — как было (1,5 размера), столбиком — сумма строк с отступами. */
export function titleRowHeight(s: ChartStyle, u: number): number {
	if (!s.showTitle) return 0;
	if (s.titleLayout !== 'stack') return s.titleSize * u * 1.5;
	return stackLines(s, u).reduce((h, l) => h + l.gap + l.box, 0);
}

/** Цвет цены столбика: свой, по последнему тику (неизвестен — по свече) или по свече. */
function priceColor(s: ChartStyle, last: Candle, tickUp: boolean | null | undefined): string {
	if (s.titlePriceColorBy === 'custom') return s.titlePriceColor;
	if (s.titlePriceColorBy === 'tick' && (tickUp === true || tickUp === false)) return tickUp ? s.upColor : s.downColor;
	return last.c >= last.o ? s.upColor : s.downColor;
}

/** Подпись изменения: своя, иначе по базе — «24h», у источника без круглосуточных торгов — «за день»; от начала окна — без подписи. */
function changeLabel(s: ChartStyle, basis: Change24['basis'] | 'window'): string {
	const own = s.titleChangeLabel.trim();
	if (own) return own;
	if (basis === '24h') return '24h';
	if (basis === 'day') return s.lang === 'en' ? 'day' : 'за день';
	return '';
}

/**
 * Строка изменения столбиком — подстроки подряд: подпись серым (с пробелом, как в образце: «24h <b>+0.0035
 * (+0.33%)</b>»), числа цветом знака. Базы нет или числа выключены — пусто (строка не рисуется).
 */
function changeParts(s: ChartStyle, L: Layout, info: TitleInfo, size: number): Part[] {
	const last = info.last;
	if (!last || !(last.c > 0)) return [];
	let basis: Change24['basis'] | 'window' = 'window';
	let change: number;
	let pct: number;
	if (s.titleChangeBasis === 'window') {
		// Как в строке: от открытия периода (или окна живого графика).
		const base = info.baseOpen;
		if (base === null || !(base > 0)) return [];
		change = last.c - base;
		pct = (change / base) * 100;
	} else {
		if (!info.change24) return [];
		basis = info.change24.basis;
		change = info.change24.change;
		pct = info.change24.pct;
	}
	const abs = signedChange(change, L.lastDecimals, s.lang);
	const per = signedPercent(pct, s.lang);
	const numbers = s.titleChangeAbs && s.titleChangePct ? `${abs} (${per})` : s.titleChangeAbs ? abs : s.titleChangePct ? per : '';
	if (!numbers) return [];
	const label = changeLabel(s, basis);
	const color = change >= 0 ? s.upColor : s.downColor;
	return label ? [{ text: `${label} `, font: L.font(s.titleChangeFont, size, '500'), color: s.titleChangeColor }, { text: numbers, font: L.font(s.titleChangeFont, size, '700'), color }] : [{ text: numbers, font: L.font(s.titleChangeFont, size, '700'), color }];
}

/** Строка столбика — её подстроки (пусто — строка не рисуется: текст пуст, данных нет). */
function lineParts(s: ChartStyle, L: Layout, info: TitleInfo, line: Line): Part[] {
	if (line.kind === 'pair') return info.text ? [{ text: info.text, font: L.font(s.titleFont, line.size, '700'), color: s.titleColor }] : [];
	if (line.kind === 'sub') {
		const raw = info.sub ?? '';
		const text = s.titleSubUpper ? raw.toUpperCase() : raw;
		return text ? [{ text, font: L.font(s.titleSubFont, line.size, '500'), color: s.titleSubColor }] : [];
	}
	if (line.kind === 'price') return info.last && info.last.c > 0 ? [{ text: formatNumber(info.last.c, L.lastDecimals, s.lang), font: L.font(s.titlePriceFont, line.size, '700'), color: priceColor(s, info.last, info.tickUp) }] : [];
	return changeParts(s, L, info, line.size);
}

/**
 * Столбик: строки одна под другой от верха строки заголовка, каждая — по выравниванию заголовка (левые края
 * слева, центры по центру, правые справа). Возвращает рамку нарисованного; ничего не нарисовано — вся строка.
 */
function drawTitleStack(ctx: LayerContext2D, s: ChartStyle, L: Layout, row: Rect, info: TitleInfo): Rect {
	// Разрядка подзаголовка образца — 0,04 em (где холст её умеет); после строки — обратно.
	const ctx2 = ctx as { letterSpacing?: string };
	const spaced = typeof ctx2.letterSpacing === 'string';
	let x0 = Infinity;
	let x1 = -Infinity;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'middle';
	let y = row.y;
	for (const line of stackLines(s, L.u)) {
		y += line.gap;
		if (line.kind === 'sub' && spaced) ctx2.letterSpacing = `${Math.round(line.size * 0.04 * 100) / 100}px`;
		const parts = lineParts(s, L, info, line);
		if (parts.length) {
			const widths = parts.map((p) => {
				ctx.font = p.font;
				return ctx.measureText(p.text).width;
			});
			const w = widths.reduce((a, b) => a + b, 0);
			const mid = y + line.box / 2;
			let x = startX(row, w, s.titleAlign);
			x0 = Math.min(x0, x);
			x1 = Math.max(x1, x + w);
			parts.forEach((p, i) => {
				ctx.font = p.font;
				ctx.fillStyle = p.color;
				ctx.fillText(p.text, x, mid);
				x += widths[i];
			});
		}
		if (line.kind === 'sub' && spaced) ctx2.letterSpacing = '0px';
		y += line.box;
	}
	if (x1 <= x0) return { ...row };
	return { x: x0, y: row.y, w: x1 - x0, h: y - row.y };
}

/**
 * Заголовок в строку: текст, цена и изменение — по галочкам стиля (как до раскладки «столбиком»).
 * Возвращает нарисованное (пусто — вся строка).
 */
function drawTitleRow(ctx: LayerContext2D, s: ChartStyle, L: Layout, row: Rect, text: string, last: Candle | null, baseOpen: number | null): Rect {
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

/**
 * Заголовок графика в своей строке раскладки (`Layout.title`) — в строку или столбиком, по `titleLayout`.
 * Возвращает рамку нарисованного (элемент кадра `title`); нет строки — `null`.
 */
export function drawTitle(ctx: LayerContext2D, s: ChartStyle, L: Layout, info: TitleInfo): Rect | null {
	const row = L.title;
	if (!row) return null;
	if (s.titleLayout !== 'stack') return drawTitleRow(ctx, s, L, row, info.text, info.last, info.baseOpen);
	return drawTitleStack(ctx, s, L, row, info);
}
