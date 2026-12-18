// «Горы» (задачи 9.13, 9.15): цены закрытия — гребень хребта. Повторяемо: зубцы снега и шаг
// альпиниста — от времени свечи и часов кадра (ролик — `t`, живой — `frame.now`).
//
// После проверки владельцем (9.15) картинка читается прежде всего как график цены:
//   - линия гребня — яркая линия по закрытиям поверх заливки (`ridgeLineColor` или по движению окна,
//     `ridgeLineWidth`);
//   - заливка от гребня вниз растворяется: камень (`mountainColor`) у вершин → `mountainShade`
//     полупрозрачным у самой низкой точки → прозрачно у низа области цены; внизу — тонкая линия земли.
//     Ничего непрозрачного под самой низкой точкой;
//   - дальние хребты (`ridges`, по умолчанию 0) — фон: сглаженные копии гребня, всегда НИЖЕ него, светлые
//     и прозрачные, с мягким краем (двойная заливка, без обводки) — не читаются второй ценой;
//   - снег (`snow`) — только на самой высокой вершине окна (максимум закрытий), над ней подпись
//     «макс 279,00» (шрифт и знаки шкал);
//   - туман (`fog`, по умолчанию 12 %) — нижние 30 % области, от прозрачного к `fogColor`;
//   - альпинист (`climber`, размер `climberSize` — % обычного) — на последней цене (в ролике — на голове
//     ролика): силуэт с рюкзаком и флажком цвета движения окна, шагает (фаза — от часов кадра); рисуется
//     поверх, вне обрезки области цены (`drawMountainClimber`), у шкалы цены сдвигается влево по гребню.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { mixColor, withAlpha } from './color';
import { formatNumber } from './format';
import type { Layout } from './layout';
import { hash, seedOf } from './noise';
import type { FlickerClock } from './wax';

/**
 * Дальние хребты: сглаживание (свечей в среднем), насколько ниже гребня (доля области), сдвиг (мест
 * свечи), доля неба в цвете, непрозрачность.
 */
const FAR = [
	{ smooth: 7, drop: 0.08, shift: 3, air: 0.6, alpha: 0.35 },
	{ smooth: 15, drop: 0.16, shift: 7, air: 0.78, alpha: 0.25 },
] as const;

function movingAverage(values: readonly number[], k: number): number[] {
	const n = values.length;
	const out = new Array<number>(n);
	const half = Math.floor(k / 2);
	for (let i = 0; i < n; i++) {
		let sum = 0;
		let cnt = 0;
		for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
			sum += values[j];
			cnt++;
		}
		out[i] = sum / cnt;
	}
	return out;
}

/** Контур хребта по точкам `ys` (по местам свечей) со сдвигом `dx` и до низа `bottom`. */
function ridgePath(ctx: LayerContext2D, L: Layout, ys: readonly number[], bottom: number, dx = 0): void {
	const n = ys.length;
	const left = Math.min(L.price.x, L.x(0) + dx);
	const right = Math.max(L.price.x + L.price.w, L.x(n - 1) + dx);
	ctx.beginPath();
	ctx.moveTo(left, bottom);
	ctx.lineTo(left, ys[0]);
	for (let i = 0; i < n; i++) ctx.lineTo(L.x(i) + dx, ys[i]);
	ctx.lineTo(right, ys[n - 1]);
	ctx.lineTo(right, bottom);
	ctx.closePath();
}

/** Залить или обвести гребень: только линия по закрытиям (без краёв области). */
function crestPath(ctx: LayerContext2D, L: Layout, ys: readonly number[]): void {
	ctx.beginPath();
	ctx.moveTo(L.x(0), ys[0]);
	for (let i = 1; i < ys.length; i++) ctx.lineTo(L.x(i), ys[i]);
	if (ys.length === 1) ctx.lineTo(L.x(0) + L.u, ys[0]);
}

export function drawMountains(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[]): void {
	const n = visible.length;
	const bottom = L.price.y + L.price.h;
	const ys = visible.map((c) => L.y(c.c));
	let peak = 0;
	let lowest = 0;
	for (let i = 1; i < n; i++) {
		if (visible[i].c > visible[peak].c) peak = i;
		if (visible[i].c < visible[lowest].c) lowest = i;
	}
	const sky = s.bgKind === 'gradient' ? (mixColor(s.bgColor, s.bgColor2, 0.5) ?? s.bgColor) : s.bgColor;
	const trend = n && visible[n - 1].c >= visible[0].o ? s.upColor : s.downColor;

	// Дальние хребты — от дальнего к ближнему, всегда ниже гребня. Только заливки: мягкий край — та же
	// заливка ещё раз, чуть выше и бледнее. Обводки нет и ко дну хребет не прижимается — у низа области
	// не появится линия (9.15: у прижатого ко дну хребта обводка читалась толстой линией внизу).
	const far = Math.min(FAR.length, Number(s.ridges) || 0);
	for (let k = far - 1; k >= 0; k--) {
		const f = FAR[k];
		const below = L.price.h * f.drop;
		const smooth = movingAverage(ys, f.smooth);
		const shifted = smooth.map((_, i) => {
			const j = Math.min(n - 1, Math.max(0, i + f.shift));
			return Math.max(smooth[j], ys[i]) + below;
		});
		ctx.fillStyle = mixColor(s.mountainColor, sky, f.air) ?? s.mountainColor;
		ridgePath(ctx, L, shifted.map((y) => y - 3 * L.u), bottom);
		ctx.globalAlpha = f.alpha * 0.4;
		ctx.fill();
		ridgePath(ctx, L, shifted, bottom);
		ctx.globalAlpha = f.alpha;
		ctx.fill();
	}
	ctx.globalAlpha = 1;

	// Главный хребет: от вершин к низу растворяется — один градиент на кадр. Под самой низкой точкой
	// заливка уже полупрозрачна, у низа области — прозрачна.
	const top = n ? ys[peak] : L.price.y;
	const span = Math.max(1, bottom - top);
	const lowAt = n ? Math.min(0.95, Math.max(0.05, (ys[lowest] - top) / span)) : 0.5;
	const rock = ctx.createLinearGradient(0, top, 0, bottom);
	rock.addColorStop(0, s.mountainColor);
	rock.addColorStop(lowAt, withAlpha(s.mountainShade, 0.55) ?? s.mountainShade);
	rock.addColorStop(1, withAlpha(s.mountainShade, 0) ?? 'rgba(0, 0, 0, 0)');
	ridgePath(ctx, L, ys, bottom);
	ctx.fillStyle = rock;
	ctx.fill();

	// Туман внизу: от прозрачного к цвету тумана — один градиент на кадр.
	if (s.fog > 0) {
		const h = L.price.h * 0.3;
		const g = ctx.createLinearGradient(0, bottom - h, 0, bottom);
		g.addColorStop(0, withAlpha(s.fogColor, 0) ?? 'rgba(0, 0, 0, 0)');
		g.addColorStop(1, withAlpha(s.fogColor, Math.min(1, s.fog / 100)) ?? s.fogColor);
		ctx.fillStyle = g;
		ctx.fillRect(L.price.x, bottom - h, L.price.w, h);
	}

	const lineColor = s.ridgeLineColorBy === 'trend' ? trend : s.ridgeLineColor;
	const lineW = Math.max(1, s.ridgeLineWidth * L.u);

	// Снег — только на самой высокой вершине: шапка до глубины снега, по обрезке хребта и в пределах
	// склонов этой вершины.
	if (s.snow && n > 0) drawSnow(ctx, s, L, visible, ys, peak);

	// Линия земли — низ области цены.
	const gw = Math.max(1, Math.round(L.u));
	const gy = Math.round(bottom - gw / 2 - 0.5) + 0.5;
	ctx.globalAlpha = 0.45;
	ctx.strokeStyle = lineColor;
	ctx.lineWidth = gw;
	ctx.beginPath();
	ctx.moveTo(L.price.x, gy);
	ctx.lineTo(L.price.x + L.price.w, gy);
	ctx.stroke();
	ctx.globalAlpha = 1;

	// Линия гребня — цена — поверх всего.
	if (n > 0) {
		crestPath(ctx, L, ys);
		ctx.strokeStyle = lineColor;
		ctx.lineWidth = lineW;
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		ctx.stroke();
	}

	if (s.snow && n > 0) drawSummitLabel(ctx, s, L, visible[peak].c, L.x(peak), ys[peak] - lineW, peak === n - 1 && s.climber);
}

/** Высота альпиниста в пикселях холста: обычная — по подписям шкал, `climberSize` — % от неё. */
export function climberHeight(s: ChartStyle, L: Layout): number {
	return Math.max(14 * L.u, L.fontPx * 2.2) * (s.climberSize / 100);
}

/**
 * Альпинист — поверх графика, вне обрезки области цены (крупный не срезается сверху), в пределах
 * кадра. Стоит на последней цене; если фигура зашла бы на шкалу цены — точка опоры сдвигается
 * влево по линии гребня (ноги остаются на линии).
 */
export function drawMountainClimber(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], clock: FlickerClock): void {
	const n = visible.length;
	if (!s.climber || !n) return;
	const ys = visible.map((c) => L.y(c.c));
	const h = climberHeight(s, L);
	const right = L.price.x + L.price.w - h * 0.08;
	// Фигура вправо от опоры: флажок — до 0,54 высоты.
	let x = Math.min(L.x(n - 1), right - h * 0.56);
	x = Math.max(L.price.x + h * 0.25, x);
	// Высота гребня в точке x и уклон отрезка под ней.
	let i = n - 1;
	while (i > 0 && L.x(i - 1) > x) i--;
	const a = Math.max(0, i - 1);
	const b = n > 1 ? Math.max(1, i) : 0;
	const xa = L.x(a);
	const xb = L.x(b);
	const k = xb > xa ? Math.max(0, Math.min(1, (x - xa) / (xb - xa))) : 1;
	const y = ys[a] + (ys[b] - ys[a]) * k;
	const slope = n > 1 ? Math.atan2(ys[b] - ys[a], Math.max(1, xb - xa)) : 0;
	const trend = visible[n - 1].c >= visible[0].o ? s.upColor : s.downColor;
	drawClimber(ctx, h, x, y - Math.max(1, s.ridgeLineWidth * L.u) / 2, slope, s.climberColor, trend, clock.time);
}

/** Снежная шапка на вершине `peak`: от вершины вниз на глубину снега, склоны — пока гребень выше снеговой линии. */
function drawSnow(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], ys: readonly number[], peak: number): void {
	const n = ys.length;
	const bottom = L.price.y + L.price.h;
	const depth = Math.max(6 * L.u, L.price.h * 0.06);
	const line = ys[peak] + depth;
	let a = peak;
	let b = peak;
	while (a > 0 && ys[a - 1] < line) a--;
	while (b < n - 1 && ys[b + 1] < line) b++;
	const left = a > 0 ? (L.x(a - 1) + L.x(a)) / 2 : L.price.x;
	const right = b < n - 1 ? (L.x(b) + L.x(b + 1)) / 2 : L.price.x + L.price.w;
	const jag = Math.max(1.5 * L.u, Math.min(L.slotW * 0.5, depth * 0.35));
	ctx.save();
	ridgePath(ctx, L, ys, bottom);
	ctx.clip();
	ctx.beginPath();
	ctx.moveTo(left, L.price.y);
	ctx.lineTo(right, L.price.y);
	ctx.lineTo(right, line);
	for (let i = b; i >= a; i--) {
		const seed = seedOf(visible[i].t);
		ctx.lineTo(L.x(i) + L.slotW * 0.25, line + jag * (0.2 + 0.8 * hash(seed, 1)));
		ctx.lineTo(L.x(i) - L.slotW * 0.25, line - jag * 0.5 * hash(seed, 2));
	}
	ctx.lineTo(left, line);
	ctx.closePath();
	ctx.fillStyle = s.snowColor;
	ctx.fill();
	ctx.restore();
}

/**
 * Подпись над вершиной: «макс 279,00» (шрифт и знаки шкал), с тёмной обводкой — читается на любом
 * небе. У правого или левого края — прижата к области; на вершине стоит альпинист — подпись левее.
 */
function drawSummitLabel(ctx: LayerContext2D, s: ChartStyle, L: Layout, price: number, x: number, y: number, besideClimber: boolean): void {
	const text = `${s.lang === 'en' ? 'high' : 'макс'} ${formatNumber(price, L.lastDecimals, s.lang)}`;
	ctx.font = L.font(s.scaleFont, L.fontPx, '600');
	const w = ctx.measureText(text).width;
	const gap = L.fontPx * 0.6;
	let cx = besideClimber ? x - w / 2 - L.fontPx * 1.6 : x;
	cx = Math.min(L.price.x + L.price.w - w / 2 - gap, Math.max(L.price.x + w / 2 + gap, cx));
	const ty = Math.max(L.price.y + L.fontPx, y - gap);
	ctx.textAlign = 'center';
	ctx.textBaseline = 'bottom';
	ctx.lineJoin = 'round';
	ctx.lineWidth = Math.max(2, L.fontPx * 0.28);
	ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
	ctx.strokeText(text, cx, ty);
	ctx.fillStyle = s.snowColor;
	ctx.fillText(text, cx, ty);
}

/**
 * Альпинист: голова, корпус с рюкзаком, ноги в шаге, рука с палкой и флажком. Стоит на точке `(x, y)`
 * гребня, корпус чуть наклонён по склону; шаг — синус от времени.
 */
function drawClimber(ctx: LayerContext2D, h: number, x: number, y: number, slope: number, color: string, flag: string, time: number): void {
	const phase = Math.sin(time * 7);
	const lean = Math.max(-0.5, Math.min(0.5, slope)) * 0.6;
	ctx.save();
	ctx.translate(x, y);
	ctx.rotate(lean);
	ctx.strokeStyle = color;
	ctx.fillStyle = color;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	ctx.lineWidth = Math.max(1, h * 0.09);
	const hip = { x: 0, y: -h * 0.42 };
	const neck = { x: h * 0.04, y: -h * 0.78 };
	ctx.beginPath();
	// Ноги в шаге.
	ctx.moveTo(hip.x, hip.y);
	ctx.lineTo(h * 0.16 * phase, 0);
	ctx.moveTo(hip.x, hip.y);
	ctx.lineTo(-h * 0.16 * phase, 0);
	// Корпус.
	ctx.moveTo(hip.x, hip.y);
	ctx.lineTo(neck.x, neck.y);
	// Рука с палкой — вперёд.
	ctx.moveTo(neck.x, neck.y + h * 0.08);
	ctx.lineTo(h * 0.24, -h * 0.5 + h * 0.04 * phase);
	ctx.stroke();
	// Рюкзак и голова.
	ctx.fillRect(-h * 0.2, -h * 0.76, h * 0.16, h * 0.3);
	ctx.beginPath();
	ctx.arc(neck.x + h * 0.02, -h * 0.9, h * 0.1, 0, Math.PI * 2);
	ctx.fill();
	// Палка с флажком.
	ctx.lineWidth = Math.max(1, h * 0.05);
	ctx.beginPath();
	ctx.moveTo(h * 0.24, -h * 0.5);
	ctx.lineTo(h * 0.24, -h * 1.25);
	ctx.stroke();
	ctx.fillStyle = flag;
	ctx.beginPath();
	ctx.moveTo(h * 0.24, -h * 1.25);
	ctx.lineTo(h * 0.24 + h * 0.3, -h * 1.15 + h * 0.03 * Math.sin(time * 9));
	ctx.lineTo(h * 0.24, -h * 1.05);
	ctx.closePath();
	ctx.fill();
	ctx.restore();
}
