// Рисование плашек (add-scene-widgets 7.2; design Д10, Д11): одна чистая функция `drawBadge` — по свойствам
// вида, рамке слоя, данным источника последнего такта и времени кадра. Плашка рисуется в расчётном прямоугольнике
// вида (`badgeKinds[].size`), вписывается в рамку слоя целиком без искажения (`min(w / W, h / H)`) и выравнивается
// по `align`; текст длиннее расчётной ширины ужимается по ширине (`fillText` с `maxWidth`). Прочерки без данных,
// прозрачность 0,6 при `stale` / `closed`, подложка (`panel`) — по желанию. Всё — функцией входа: тот же кадр —
// те же вызовы.

import type { LayerContext2D, LayerSignals, SceneBadgeKindInfo } from '../../../kit/plugin/contract';
import { timeText } from '../../../kit/text/format';
import { fillSignals, type BindContext, type BindExtras } from '../bind';
import type { BadgeProps } from '../props';
import { cssFont } from '../text';
import { blinkAlpha, mixColor, priceTick, pulse, sliderValue, stateChange, zoneText } from './anim';
import { contextScale, drawIcon, withAlpha, type IconName } from './icons';
import { CHANGE, COUNTDOWN, HEAT, LIVE, PAIR, PRICE, TREND, WEATHER, badgeKindOf, type TextStyle } from './kinds';

type Ctx = LayerContext2D;
export const DASH = '—';
/** Прозрачность плашки, когда источник `stale` / `closed` (числа — последние). */
export const DIM_ALPHA = 0.6;

export type BadgeDrawInput = {
	/** Свойства с умолчаниями (`readBadge`). */
	props: BadgeProps;
	/** Рамка слоя на холсте сцены. */
	box: { x: number; y: number; w: number; h: number };
	/** Данные источника последнего такта; `null` — источника нет или он не источник. */
	signals: LayerSignals | null;
	/** Подстановки: каталог и язык. */
	bind: BindContext;
	/** Время кадра, секунды (анимация) и время на стене, мс (часы LIVE). */
	t: number;
	now: number;
};

type TextOpts = { maxWidth?: number; align?: CanvasTextAlign; letterSpacing?: number; alpha?: number; shadow?: number; shadowAlpha?: number };

/** Межбуквенное холста (Chromium, WKWebView); нет свойства — как есть. */
function setLetterSpacing(ctx: Ctx, em: number): void {
	try {
		(ctx as { letterSpacing?: string }).letterSpacing = `${Math.round(em * 1000) / 1000}em`;
	} catch {
		// движок без letterSpacing
	}
}

/** Строка `font` для стиля: цифры — `numberFont`, подписи — `font`; насыщенность — как в CSS образца. */
export const fontOf = (props: BadgeProps, style: TextStyle) => `${style.weight && style.weight !== 400 ? `${style.weight} ` : ''}${cssFont(style.size, style.mono ? props.numberFamily : props.family)}`;

function text(ctx: Ctx, str: string, x: number, y: number, font: string, color: string, o: TextOpts = {}): void {
	if (!str) return;
	ctx.font = font;
	ctx.textBaseline = 'top';
	ctx.textAlign = o.align ?? 'left';
	ctx.fillStyle = color;
	setLetterSpacing(ctx, o.letterSpacing ?? 0);
	if (o.alpha !== undefined && o.alpha !== 1) ctx.globalAlpha *= o.alpha;
	if (o.shadow) {
		ctx.shadowColor = withAlpha(color, o.shadowAlpha ?? 0.5);
		ctx.shadowBlur = o.shadow;
	}
	if (o.maxWidth !== undefined) ctx.fillText(str, x, y, o.maxWidth);
	else ctx.fillText(str, x, y);
	if (o.shadow) {
		ctx.shadowColor = 'rgba(0,0,0,0)';
		ctx.shadowBlur = 0;
	}
	setLetterSpacing(ctx, 0);
}

const measure = (ctx: Ctx, str: string, font: string, letterSpacing = 0): number => {
	if (!str) return 0;
	ctx.font = font;
	setLetterSpacing(ctx, letterSpacing);
	const w = ctx.measureText(str).width;
	setLetterSpacing(ctx, 0);
	return w;
};

/** Прямоугольник со скруглёнными углами (путь; без `roundRect` — теми же движками). */
function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
	const k = Math.max(0, Math.min(r, w / 2, h / 2));
	ctx.beginPath();
	ctx.moveTo(x + k, y);
	ctx.lineTo(x + w - k, y);
	ctx.arcTo(x + w, y, x + w, y + k, k);
	ctx.lineTo(x + w, y + h - k);
	ctx.arcTo(x + w, y + h, x + w - k, y + h, k);
	ctx.lineTo(x + k, y + h);
	ctx.arcTo(x, y + h, x, y + h - k, k);
	ctx.lineTo(x, y + k);
	ctx.arcTo(x, y, x + k, y, k);
	ctx.closePath();
}

/** Пилюля с рамкой: заливка `bg`, обводка `border` толщиной `bw` (0 — без обводки). */
function pill(ctx: Ctx, x: number, y: number, w: number, h: number, bg: string | null, border: string | null, bw = 1): void {
	roundRect(ctx, x, y, w, h, h / 2);
	if (bg) {
		ctx.fillStyle = bg;
		ctx.fill();
	}
	if (border && bw > 0) {
		ctx.strokeStyle = border;
		ctx.lineWidth = bw;
		ctx.stroke();
	}
}

const TREND_STATES = ['bull', 'bear', 'none'] as const;

/** Значение источника по id каталога (формат каталога) или прочерк без источника. */
function valueOf(input: BadgeDrawInput, id: string, extras: BindExtras, decimals?: number): string {
	if (!input.signals) return DASH;
	const name = decimals === undefined ? id : `${id}:${decimals}`;
	return fillSignals(`{${name}}`, input.bind, extras).text;
}

/** Подпись вида: своя (`props.labels[key]`) или по умолчанию на языке плашки, с подстановками. */
function labelOf(props: BadgeProps, kind: SceneBadgeKindInfo, key: string, bind: BindContext, extras: BindExtras): string {
	const def = kind.labels.find((l) => l.key === key);
	const tpl = props.labels[key] ?? (props.lang === 'ru' ? def?.ru : def?.en) ?? '';
	return fillSignals(tpl, bind, extras).text;
}

const state = (s: LayerSignals | null, id: string): string | null => (s?.states && typeof s.states[id] === 'string' ? s.states[id] : null);
const num = (s: LayerSignals | null, id: string): number | null => (s && typeof s.values[id] === 'number' && Number.isFinite(s.values[id] as number) ? (s.values[id] as number) : null);

export function drawBadge(ctx: Ctx, input: BadgeDrawInput): void {
	const { props, box, signals, bind, t } = input;
	const kind = badgeKindOf(props.kind);
	if (!kind || !(box.w > 0 && box.h > 0)) return;
	const W = kind.size.w;
	const H = kind.size.h;
	const s = Math.min(box.w / W, box.h / H);
	const ox = box.x + (props.align === 'center' ? (box.w - W * s) / 2 : props.align === 'right' ? box.w - W * s : 0);
	const oy = box.y + (box.h - H * s) / 2;
	const c = props.colors;
	const feed = state(signals, 'feed');
	const dim = feed === 'stale' || feed === 'closed';
	const animate = props.animate && input.t > 0;
	// Часы LIVE: время данных источника, нет — время на стене кадра.
	const timeMs = num(signals, 'time') ?? (Number.isFinite(input.now) && input.now > 0 ? input.now : null);
	const extras: BindExtras = { clock: dim && feed === 'stale' ? DASH : timeMs !== null ? timeText(timeMs, props.utcOffset, true) : DASH, zone: zoneText(props.utcOffset) };
	const lab = (key: string) => labelOf(props, kind, key, bind, extras);
	const val = (id: string) => valueOf(input, id, extras);
	const font = (style: TextStyle) => fontOf(props, style);
	const icon = (name: IconName, x: number, y: number, size: number, color: string, glow = 0, glowAlpha = 0.55) => drawIcon(ctx, name, x, y, size, color, glow, glowAlpha);

	ctx.save();
	try {
		ctx.translate(ox, oy);
		ctx.scale(s, s);
		// Свечение (`shadowBlur`) задаётся в пикселях холста и преобразованием не масштабируется — умножаем на масштаб.
		const k = contextScale(ctx);
		if (dim) ctx.globalAlpha *= DIM_ALPHA;
		if (props.panel) {
			const p = props.panel;
			roundRect(ctx, -p.padding, -p.padding, W + 2 * p.padding, H + 2 * p.padding, p.radius);
			ctx.fillStyle = c.panel;
			ctx.fill();
			if (p.borderWidth > 0) {
				ctx.strokeStyle = c.border;
				ctx.lineWidth = p.borderWidth;
				ctx.stroke();
			}
		}

		switch (kind.kind) {
			case 'pair': {
				const title = val('name') === DASH && !signals ? DASH : val('name');
				text(ctx, title, 0, 0, font(PAIR.title), c.text, { maxWidth: W });
				text(ctx, val('source') === DASH || val('interval') === DASH ? [val('source'), val('interval')].every((x) => x === DASH) ? DASH : `${val('source')} · ${val('interval')}` : lab('subtitle').toUpperCase(), 0, PAIR.title.size + PAIR.gap, font(PAIR.sub), c.muted, { maxWidth: W, letterSpacing: PAIR.sub.letterSpacing });
				break;
			}
			case 'price': {
				const tk = priceTick(signals, t, props.animate);
				const to = tk.tick === 'up' ? c.up : tk.tick === 'down' ? c.down : c.text;
				const from = tk.from === 'up' ? c.up : tk.from === 'down' ? c.down : to;
				const price = signals ? lab('value') : DASH;
				const color = !signals || price === DASH ? c.muted : from === to ? to : mixColor(from, to, tk.k);
				text(ctx, price, 0, (H - PRICE.size.size) / 2, font(PRICE.size), color, { maxWidth: W });
				break;
			}
			case 'change': {
				const basis = state(signals, 'changeBasis');
				const label = signals ? (basis === 'day' ? lab('labelDay') : lab('label')) : lab('label');
				const f = font(CHANGE.label);
				text(ctx, label, 0, (H - CHANGE.size.size * 1.2) / 2, f, c.muted);
				const change = num(signals, 'change24');
				const v = val('change24');
				const color = !signals || v === DASH ? c.muted : change !== null && change < 0 ? c.down : c.up;
				const x = measure(ctx, label, f) + CHANGE.gap;
				text(ctx, signals ? lab('value') : DASH, x, (H - CHANGE.size.size * 1.2) / 2, font(CHANGE.size), color, { maxWidth: W - x });
				break;
			}
			case 'trend': {
				const st = stateChange(signals, 'trend', t, props.animate);
				const cur = st.state === 'bull' || st.state === 'bear' ? st.state : 'none';
				const prev = st.from === 'bull' || st.from === 'bear' ? st.from : 'none';
				const layers: { which: 'bull' | 'bear' | 'none'; alpha: number }[] = [];
				if (prev !== cur && st.k < 1) layers.push({ which: prev, alpha: 1 - st.k });
				layers.push({ which: cur, alpha: cur === prev ? 1 : st.k });
				for (const l of layers) {
					if (!(l.alpha > 0.001)) continue;
					ctx.save();
					ctx.globalAlpha *= l.alpha;
					const color = l.which === 'bull' ? c.up : l.which === 'bear' ? c.down : c.muted;
					const a = l.alpha;
					if (l.which !== 'none') {
						// Зверь въезжает снизу в масштабе 0,7 → 1 (образец: transform .8 s).
						const k = l.which === cur ? st.k : 1;
						const grow = cur === prev ? 1 : 0.7 + 0.3 * k;
						icon(l.which, TREND.icon * (1 - grow) / 2, TREND.icon * (1 - grow) / 2 + (1 - grow) * 4, TREND.icon * grow, color, TREND.glow * a, TREND.glowAlpha);
					}
					const word = lab(l.which);
					const f = font(TREND.text);
					const tw = measure(ctx, word, f, TREND.text.letterSpacing);
					const ph = TREND.padY * 2 + TREND.text.size * 1.2;
					const px = l.which === 'none' ? 0 : TREND.icon + TREND.gap;
					const py = (H - ph) / 2;
					pill(ctx, px, py, tw + TREND.padX * 2, ph, withAlpha(color, l.which === 'none' ? 0.06 : 0.1), withAlpha(color, l.which === 'none' ? 0.3 : 0.45), TREND.border);
					text(ctx, word.toUpperCase(), px + TREND.padX, py + TREND.padY, f, color, { letterSpacing: TREND.text.letterSpacing, maxWidth: W - px - TREND.padX * 2 });
					ctx.restore();
				}
				break;
			}
			case 'heat': {
				const st = stateChange(signals, 'heat', t, props.animate);
				const hs = st.state === 'hot' || st.state === 'cold' ? st.state : st.state === 'normal' || st.state === null && signals ? 'normal' : signals ? 'normal' : null;
				const rsi = sliderValue(num(signals, 'rsi'), signals, t, props.animate);
				// Заголовок и строка состояния (с иконкой у краёв).
				const title = lab('title').toUpperCase();
				const fTitle = font(HEAT.title);
				text(ctx, title, 0, 0, fTitle, c.muted, { letterSpacing: HEAT.title.letterSpacing });
				const status = signals ? lab(hs === 'hot' ? 'hot' : hs === 'cold' ? 'cold' : 'normal') : DASH;
				const fStatus = font(HEAT.status);
				const sw = measure(ctx, status, fStatus, HEAT.status.letterSpacing);
				const iconW = hs === 'hot' || hs === 'cold' ? HEAT.icon + 5 : 0;
				const color = hs === 'hot' ? c.hot : hs === 'cold' ? c.cold : c.text;
				const pulseK = pulse(t, animate);
				if (iconW && signals) icon(hs === 'hot' ? 'flame' : 'snowflake', W - sw - iconW, (HEAT.status.size * 1.2 - HEAT.icon) / 2, HEAT.icon, color, animate ? pulseK * 8 : 0, 0.6);
				text(ctx, status, W - sw, 0, fStatus, signals && hs !== 'normal' ? color : c.text, { letterSpacing: HEAT.status.letterSpacing, maxWidth: W - iconW - measure(ctx, title, fTitle, HEAT.title.letterSpacing) - 20 });
				// Полоса 0–100: холодная зона, тёмная середина, горячая; у краёв пульсирует свечением.
				const g = ctx.createLinearGradient(0, 0, W, 0);
				const neutral = c.border;
				const stops: [number, string][] = [[0, mixColor(c.cold, c.panel, 0.3)], [HEAT.stops[1], c.cold], [HEAT.stops[2], neutral], [HEAT.stops[3], neutral], [HEAT.stops[4], c.hot], [1, c.down]];
				for (const [at, color2] of stops) g.addColorStop(at, color2);
				roundRect(ctx, 0, HEAT.barY, W, HEAT.barH, HEAT.barH / 2);
				ctx.fillStyle = g;
				if (animate && (hs === 'hot' || hs === 'cold')) {
					ctx.shadowColor = withAlpha(hs === 'hot' ? c.hot : c.cold, 0.35);
					ctx.shadowBlur = pulseK * 11 * k;
				}
				ctx.fill();
				ctx.shadowColor = 'rgba(0,0,0,0)';
				ctx.shadowBlur = 0;
				roundRect(ctx, 0.5, HEAT.barY + 0.5, W - 1, HEAT.barH - 1, HEAT.barH / 2);
				ctx.strokeStyle = 'rgba(255,255,255,0.06)';
				ctx.lineWidth = 1;
				ctx.stroke();
				// Бегунок.
				if (rsi !== null) {
					const mx = (W * Math.max(0, Math.min(100, rsi))) / 100;
					const my = HEAT.barY + HEAT.barH / 2;
					ctx.beginPath();
					ctx.arc(mx, my, HEAT.mark / 2, 0, Math.PI * 2);
					ctx.fillStyle = hs === 'hot' ? c.hot : hs === 'cold' ? c.cold : '#FFFFFF';
					ctx.shadowColor = hs === 'hot' ? c.hot : hs === 'cold' ? c.cold : 'rgba(255,255,255,0.7)';
					ctx.shadowBlur = (hs === 'normal' ? 7 : animate ? 13 + pulseK * 6 : 13) * k;
					ctx.fill();
					ctx.shadowColor = 'rgba(0,0,0,0)';
					ctx.shadowBlur = 0;
				}
				// Подписи зон.
				const fz = font(HEAT.zones);
				const zh = lab('hot').toUpperCase();
				const zc = lab('cold').toUpperCase();
				text(ctx, zc, 0, HEAT.barY + HEAT.barH + 7, fz, withAlpha(c.muted, 0.75), { letterSpacing: HEAT.zones.letterSpacing, maxWidth: W / 2 - 10 });
				text(ctx, zh, W, HEAT.barY + HEAT.barH + 7, fz, withAlpha(c.muted, 0.75), { align: 'right', letterSpacing: HEAT.zones.letterSpacing, maxWidth: W / 2 - 10 });
				break;
			}
			case 'weather': {
				const st = stateChange(signals, 'weather', t, props.animate);
				const wx = st.state === 'calm' || st.state === 'active' || st.state === 'storm' ? st.state : null;
				const word = signals && wx ? lab(wx).toUpperCase() : DASH;
				const f = font(WEATHER.text);
				const tw = measure(ctx, word, f, WEATHER.text.letterSpacing);
				const ph = WEATHER.padY * 2 + Math.max(WEATHER.text.size * 1.2, WEATHER.icon);
				const pw = Math.min(W, WEATHER.padX * 2 + WEATHER.icon + WEATHER.gap + tw);
				const py = (H - ph) / 2;
				const storm = wx === 'storm';
				const pulseK = storm && animate ? pulse(t, true) : 0;
				const ink = wx ? c.text : c.muted;
				const borderColor = storm ? withAlpha(c.warn, 0.55) : withAlpha(c.text, 0.12);
				roundRect(ctx, 0, py, pw, ph, ph / 2);
				ctx.fillStyle = storm ? withAlpha(c.warn, 0.12) : withAlpha(c.text, 0.04);
				if (storm && animate) {
					ctx.shadowColor = withAlpha(c.warn, 0.35);
					ctx.shadowBlur = pulseK * WEATHER.glow * k;
				}
				ctx.fill();
				ctx.shadowColor = 'rgba(0,0,0,0)';
				ctx.shadowBlur = 0;
				ctx.strokeStyle = borderColor;
				ctx.lineWidth = WEATHER.border;
				ctx.stroke();
				icon(wx === 'calm' ? 'sun' : wx === 'storm' ? 'storm' : 'sunCloud', WEATHER.padX, py + (ph - WEATHER.icon) / 2, WEATHER.icon, storm ? c.warn : ink);
				text(ctx, word, WEATHER.padX + WEATHER.icon + WEATHER.gap, py + (ph - WEATHER.text.size * 1.2) / 2, f, storm ? c.warn : ink, { letterSpacing: WEATHER.text.letterSpacing, maxWidth: pw - WEATHER.padX * 2 - WEATHER.icon - WEATHER.gap });
				break;
			}
			case 'live': {
				const open = signals ? signals.values.marketOpen !== false : null;
				const mode: 'live' | 'wait' | 'closed' = feed === 'closed' || open === false ? 'closed' : feed === 'live' ? 'live' : 'wait';
				const word = lab(mode).toUpperCase();
				const f = font(LIVE.word);
				const ww = measure(ctx, word, f, LIVE.word.letterSpacing);
				const ph = LIVE.padY * 2 + LIVE.word.size * 1.2;
				const pw = LIVE.padX * 2 + LIVE.dot + LIVE.gap + ww;
				const px = W - pw;
				const ink = mode === 'live' ? c.down : c.muted;
				pill(ctx, px, 0, pw, ph, mode === 'live' ? withAlpha(c.down, 0.12) : withAlpha(c.muted, 0.12), withAlpha(ink, 0.35), LIVE.border);
				const blink = mode === 'live' ? blinkAlpha(t, animate) : 1;
				ctx.beginPath();
				ctx.arc(px + LIVE.padX + LIVE.dot / 2, ph / 2, LIVE.dot / 2, 0, Math.PI * 2);
				ctx.fillStyle = ink;
				if (mode === 'live') {
					ctx.shadowColor = withAlpha(c.down, 0.6 * blink);
					ctx.shadowBlur = 5 * k;
				}
				ctx.fill();
				ctx.shadowColor = 'rgba(0,0,0,0)';
				ctx.shadowBlur = 0;
				text(ctx, word, px + LIVE.padX + LIVE.dot + LIVE.gap, LIVE.padY, f, ink, { letterSpacing: LIVE.word.letterSpacing, alpha: mode === 'live' ? 0.6 + 0.4 * blink : 1 });
				// Часы: «ЧЧ:ММ:СС UTC».
				text(ctx, lab('clock'), W, ph + LIVE.clockGap, font(LIVE.clock), c.muted, { align: 'right', maxWidth: W });
				break;
			}
			case 'countdown': {
				const tpl = props.labels.value ?? (props.lang === 'ru' ? kind.labels[0].ru : kind.labels[0].en);
				const at = tpl.indexOf('{countdown}');
				const before = at >= 0 ? tpl.slice(0, at) : '';
				const after = at >= 0 ? tpl.slice(at + '{countdown}'.length) : '';
				const shown = dim ? DASH : val('countdown');
				const fB = font(COUNTDOWN.text);
				const fN = font(COUNTDOWN.bold);
				const wb = measure(ctx, before, fB);
				const wn = measure(ctx, shown, fN);
				const wa = measure(ctx, after, fB);
				const total = Math.min(W, wb + wn + wa);
				const x0 = W - total;
				const y = (H - COUNTDOWN.text.size * 1.2) / 2;
				const scale = wb + wn + wa > W ? W / (wb + wn + wa) : 1;
				text(ctx, before, x0, y, fB, c.muted, { maxWidth: wb * scale });
				text(ctx, shown, x0 + wb * scale, y, fN, dim || shown === DASH ? c.muted : c.text, { maxWidth: wn * scale });
				text(ctx, after, x0 + (wb + wn) * scale, y, fB, c.muted, { maxWidth: wa * scale });
				break;
			}
		}
	} finally {
		ctx.restore();
	}
}

export { TREND_STATES };
