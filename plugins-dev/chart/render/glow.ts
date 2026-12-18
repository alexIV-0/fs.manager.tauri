// «Комета» (задача 9.14) — линия цен закрытия со свечением, слоями штрихов с наложением `lighter`
// (не `shadowBlur`: он дорог на каждом отрезке); градиенты — раз на кадр. Повторяемо: время — часы
// кадра (`FlickerClock`: ролик — `t`, живой — `frame.now`).
//
//   хвост от прозрачного (старое) к яркому (голова), толще к голове; голова — светящийся шар на
//   последней цене; за ней — искры, летящие назад вдоль хвоста.
// Цвет — свой или «по движению» (последнее закрытие ≥ открытия окна — цвет роста, иначе падения).
// Вид «Неон» (9.14) владелец убрал (9.15): сохранённый стиль с ним normalizeStyle переводит в «Линию».

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';
import type { Candle } from '../types';
import { mixColor, withAlpha } from './color';
import type { Layout } from './layout';
import { hash } from './noise';
import type { FlickerClock } from './wax';

const TAU = Math.PI * 2;

/** Цвет линии: свой или по движению окна. */
export function trendColor(s: ChartStyle, visible: readonly Candle[], by: 'fixed' | 'trend', fixed: string): string {
	if (by === 'fixed' || !visible.length) return fixed;
	return visible[visible.length - 1].c >= visible[0].o ? s.upColor : s.downColor;
}

/** Цвет кометы; у других видов — null. */
export function glowColorOf(s: ChartStyle, visible: readonly Candle[]): string | null {
	if (s.kind === 'comet') return trendColor(s, visible, s.cometColorBy, s.cometColor);
	return null;
}

/** Путь по ценам закрытия свечей `from…to` окна. */
function closePath(ctx: LayerContext2D, L: Layout, visible: readonly Candle[], from = 0, to = visible.length - 1, dy = 0): void {
	ctx.moveTo(L.x(from), L.y(visible[from].c) + dy);
	for (let i = from + 1; i <= to; i++) ctx.lineTo(L.x(i), L.y(visible[i].c) + dy);
	if (from === to) ctx.lineTo(L.x(from) + L.u, L.y(visible[from].c) + dy);
}

/** Кусков хвоста: каждый толще и ярче предыдущего. */
const TAIL_PARTS = 4;

export function drawComet(ctx: LayerContext2D, s: ChartStyle, L: Layout, visible: readonly Candle[], clock: FlickerClock): void {
	const n = visible.length;
	const color = trendColor(s, visible, s.cometColorBy, s.cometColor);
	const line = Math.max(1, s.lineWidth * L.u);
	const len = Math.max(2, Math.round((n * s.tailLength) / 100));
	const from = Math.max(0, n - len);
	const head = { x: L.x(n - 1), y: L.y(visible[n - 1].c) };
	const x0 = L.x(from);
	// Хвост: от прозрачного к яркому вдоль x — один градиент на кадр.
	const fade = ctx.createLinearGradient(x0, 0, Math.max(x0 + 1, head.x), 0);
	fade.addColorStop(0, withAlpha(color, 0) ?? 'rgba(0, 0, 0, 0)');
	fade.addColorStop(0.6, withAlpha(color, 0.45) ?? color);
	fade.addColorStop(1, color);
	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';
	ctx.strokeStyle = fade;
	ctx.globalCompositeOperation = 'lighter';
	if (n > 1) {
		const step = Math.max(1, Math.ceil((n - 1 - from) / TAIL_PARTS));
		for (let p = 0, a = from; a < n - 1; p++, a += step) {
			const b = Math.min(n - 1, a + step);
			const k = (p + 1) / TAIL_PARTS;
			ctx.beginPath();
			closePath(ctx, L, visible, a, b);
			ctx.globalAlpha = 0.18;
			ctx.lineWidth = line * (2 + 4 * k);
			ctx.stroke();
			ctx.globalAlpha = 1;
			ctx.lineWidth = line * (0.5 + k);
			ctx.stroke();
		}
	}

	// Искры за головой: летят назад вдоль хвоста и гаснут; фаза — от часов кадра.
	const count = Math.round((s.particles / 100) * 24);
	if (count > 0) {
		const back = n > 1 ? { x: L.x(n - 2) - head.x, y: L.y(visible[n - 2].c) - head.y } : { x: -L.slotW, y: 0 };
		const blen = Math.hypot(back.x, back.y) || 1;
		const dir = { x: back.x / blen, y: back.y / blen };
		const reach = Math.max(L.slotW * 6, 30 * L.u);
		ctx.fillStyle = mixColor(color, '#ffffff', 0.5) ?? color;
		ctx.beginPath();
		for (let k = 0; k < count; k++) {
			const rate = 0.6 + 0.8 * hash(7, k);
			const phase = (clock.time * rate + hash(11, k)) % 1;
			const side = (hash(13, k) - 0.5) * line * 6 * phase;
			const x = head.x + dir.x * reach * phase - dir.y * side;
			const y = head.y + dir.y * reach * phase + dir.x * side;
			const r = Math.max(0.5 * L.u, line * 0.7 * (1 - phase));
			ctx.moveTo(x + r, y);
			ctx.arc(x, y, r, 0, TAU);
		}
		ctx.globalAlpha = 0.7;
		ctx.fill();
	}

	// Голова: ореол и ядро — один радиальный градиент на кадр, размер — `scale`.
	const r = Math.max(4 * L.u, line * 3.2);
	const ball = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
	ball.addColorStop(0, '#ffffff');
	ball.addColorStop(0.18, mixColor(color, '#ffffff', 0.5) ?? color);
	ball.addColorStop(0.45, withAlpha(color, 0.55) ?? color);
	ball.addColorStop(1, withAlpha(color, 0) ?? 'rgba(0, 0, 0, 0)');
	const pulse = 1 + 0.08 * Math.sin(clock.time * 6.3);
	ctx.save();
	ctx.translate(head.x, head.y);
	ctx.scale(r * 2.4 * pulse, r * 2.4 * pulse);
	ctx.globalAlpha = 1;
	ctx.fillStyle = ball;
	ctx.beginPath();
	ctx.arc(0, 0, 1, 0, TAU);
	ctx.fill();
	ctx.restore();
	ctx.globalCompositeOperation = 'source-over';
	ctx.globalAlpha = 1;
}
