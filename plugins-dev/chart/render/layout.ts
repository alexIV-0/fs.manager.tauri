// Раскладка кадра и шкалы (design Р6): где заголовок, график, объёмы, оси и подпись источника;
// шкала цены — по видимому окну с отступом, деления — круглые числа.

import type { LayerContext2D, LayerFrame } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import { decimalsOf, formatNumber, significantDecimals } from './format';

export type Rect = { x: number; y: number; w: number; h: number };

export type Layout = {
	/** Плотность пикселей: размеры стиля — в точках, на холсте — умножены на неё. */
	u: number;
	width: number;
	height: number;
	fontPx: number;
	font: (sizePx: number, weight?: string) => string;
	/** Строка заголовка и строка подписи источника (нет — null). */
	title: Rect | null;
	caption: Rect | null;
	/** График целиком (цена + объёмы) без осей. */
	plot: Rect;
	price: Rect;
	volume: Rect | null;
	/** Полоса шкалы цены и шкалы времени (нет — null). */
	priceAxis: Rect | null;
	timeAxis: Rect | null;
	/** Ширина места одной свечи. */
	slotW: number;
	lo: number;
	hi: number;
	ticks: { value: number; text: string }[];
	decimals: number;
	lastDecimals: number;
	volMax: number;
	/** Цена → y. */
	y: (price: number) => number;
	/** Номер места в окне → x центра. */
	x: (slot: number) => number;
};

/** Круглый шаг 1–2–2,5–5 × 10ⁿ не меньше `raw`. */
export function niceStep(raw: number): number {
	if (!(raw > 0) || !Number.isFinite(raw)) return 1;
	const exp = Math.floor(Math.log10(raw));
	const base = 10 ** exp;
	const f = raw / base;
	const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
	return nice * base;
}

export function computeLayout(
	ctx: LayerContext2D,
	frame: LayerFrame,
	s: ChartStyle,
	range: { min: number; max: number; volume: number },
	lastPrice: number | null,
	/** Шаг цены инструмента у источника (нет — null): знаков столько же, сколько у биржи. */
	tick: number | null = null,
): Layout {
	const u = frame.pixelRatio > 0 && Number.isFinite(frame.pixelRatio) ? frame.pixelRatio : 1;
	const width = Math.max(0, frame.width);
	const height = Math.max(0, frame.height);
	const fontPx = s.fontSize * u;
	const family = s.fontFamily;
	const font = (sizePx: number, weight?: string) => `${weight ? `${weight} ` : ''}${Math.round(sizePx * 10) / 10}px "${family}", sans-serif`;

	const padT = s.padTop * u;
	const padR = s.padRight * u;
	const padB = s.padBottom * u;
	const padL = s.padLeft * u;
	const titleH = s.showTitle ? s.titleSize * u * 1.5 : 0;
	const capH = s.showSource ? s.sourceSize * u * 1.8 : 0;
	const timeH = s.showTimeAxis ? fontPx * 2.2 : 0;
	const top = padT + titleH;
	const bottom = height - padB - capH - timeH;
	const plotH = Math.max(0, bottom - top);
	const volH = s.showVolume ? plotH * s.volumeHeight : 0;
	const gap = volH > 0 ? Math.min(fontPx * 0.6, volH * 0.2) : 0;
	const priceH = Math.max(0, plotH - volH - gap);

	// Шкала цены: окно с отступом 8 % сверху и снизу; ровная цена — ±1 %.
	let min = range.min;
	let max = range.max;
	if (!(min <= max)) {
		min = 0;
		max = 1;
	}
	if (max - min <= 0) {
		const d = Math.abs(max) * 0.01 || 1;
		min -= d;
		max += d;
	}
	const span = max - min;
	const lo = min - span * 0.08;
	const hi = max + span * 0.08;
	const target = Math.max(2, Math.floor(priceH / Math.max(1, fontPx * 3.5)));
	const auto = s.priceDecimals === 'auto';
	// Знаки «сами»: шаг цены известен — как у биржи (BTCUSDT на Binance — 2 знака, SHIBUSDT — 8)
	// и на шкале, и в цене; не известен — шкала по шагу делений, цена — около пяти значащих цифр.
	const tickDecimals = auto && tick !== null && tick > 0 && Number.isFinite(tick) ? decimalsOf(tick) : null;
	let step = niceStep(Math.max((hi - lo) / target, tickDecimals === null ? 0 : (tick as number)));
	// Деление мельче шага цены не бывает; 2,5·10ⁿ дало бы лишний знак — берём 5·10ⁿ.
	for (let i = 0; tickDecimals !== null && i < 4 && decimalsOf(step) > tickDecimals; i++) step = niceStep(step * 1.000001);
	const stepDecimals = decimalsOf(step);
	const decimals = tickDecimals ?? (auto ? stepDecimals : Number(s.priceDecimals));
	const lastDecimals = tickDecimals ?? (auto ? Math.max(stepDecimals, lastPrice === null ? 0 : significantDecimals(lastPrice)) : decimals);
	const ticks: { value: number; text: string }[] = [];
	for (let i = Math.ceil(lo / step); i <= Math.floor(hi / step) && ticks.length < 50; i++) {
		const value = i * step;
		ticks.push({ value, text: formatNumber(value, decimals, s.lang) });
	}

	// Ширина шкалы цены — по самой длинной подписи (и плашке последней цены).
	let axisW = 0;
	if (s.showPriceAxis) {
		ctx.font = font(fontPx);
		let labelW = 0;
		for (const t of ticks) labelW = Math.max(labelW, ctx.measureText(t.text).width);
		if (lastPrice !== null) labelW = Math.max(labelW, ctx.measureText(formatNumber(lastPrice, lastDecimals, s.lang)).width);
		axisW = labelW + fontPx * 1.4;
	}
	const left = padL + (s.showPriceAxis && s.priceAxisSide === 'left' ? axisW : 0);
	const right = width - padR - (s.showPriceAxis && s.priceAxisSide === 'right' ? axisW : 0);
	const plotW = Math.max(0, right - left);
	const slotW = plotW / Math.max(1, s.windowSize);

	const plot: Rect = { x: left, y: top, w: plotW, h: plotH };
	const price: Rect = { x: left, y: top, w: plotW, h: priceH };
	const volume: Rect | null = volH > 0 ? { x: left, y: top + priceH + gap, w: plotW, h: volH } : null;
	const priceAxis: Rect | null = s.showPriceAxis ? { x: s.priceAxisSide === 'left' ? padL : right, y: top, w: axisW, h: plotH } : null;
	const timeAxis: Rect | null = s.showTimeAxis ? { x: left, y: top + plotH, w: plotW, h: timeH } : null;
	const title: Rect | null = s.showTitle ? { x: padL, y: padT, w: Math.max(0, width - padL - padR), h: titleH } : null;
	const caption: Rect | null = s.showSource ? { x: padL, y: height - padB - capH, w: Math.max(0, width - padL - padR), h: capH } : null;

	return {
		u,
		width,
		height,
		fontPx,
		font,
		title,
		caption,
		plot,
		price,
		volume,
		priceAxis,
		timeAxis,
		slotW,
		lo,
		hi,
		ticks,
		decimals,
		lastDecimals,
		volMax: range.volume > 0 ? range.volume : 1,
		y: (p: number) => price.y + ((hi - p) / (hi - lo)) * price.h,
		x: (slot: number) => left + (slot + 0.5) * slotW,
	};
}
