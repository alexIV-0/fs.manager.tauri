// Фон и передний план (переделка 2026-12-18). Фон: цвет или линейный градиент под углом (как в
// CSS: 0° — вверх, 180° — вниз), поверх — картинка или видео с непрозрачностью (основной фон
// остаётся). Передний план — картинка или видео поверх всего графика (снег, дождь) с режимом
// наложения и непрозрачностью. Файлы слой открывает заранее (create/update, `media.ts`), видео ролика
// перематывает `prepare`; здесь только рисуется готовый кадр.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { MediaFrame } from '../media';
import type { ChartStyle, FgBlend } from '../style';

/** Режим наложения → `globalCompositeOperation`. «Сложение» — `lighter`. */
export const BLEND_OPS: Readonly<Record<FgBlend, GlobalCompositeOperation>> = {
	normal: 'source-over',
	screen: 'screen',
	multiply: 'multiply',
	add: 'lighter',
};

/** Основной фон: цвет или градиент. */
export function drawBackground(ctx: LayerContext2D, s: ChartStyle, width: number, height: number): void {
	if (s.bgKind === 'gradient') {
		const a = (s.bgAngle * Math.PI) / 180;
		const dx = Math.sin(a);
		const dy = -Math.cos(a);
		const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
		const cx = width / 2;
		const cy = height / 2;
		const g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
		g.addColorStop(0, s.bgColor);
		g.addColorStop(1, s.bgColor2);
		ctx.fillStyle = g;
	} else {
		ctx.fillStyle = s.bgColor;
	}
	ctx.fillRect(0, 0, width, height);
}

/** Кадр файла на весь кадр графика: вписать, непрозрачность (0…1), режим наложения. */
function drawMedia(ctx: LayerContext2D, m: MediaFrame | null, fit: ChartStyle['bgMediaFit'], alpha: number, op: GlobalCompositeOperation, width: number, height: number): void {
	if (!m || !(m.width > 0) || !(m.height > 0) || !(alpha > 0)) return;
	let w = width;
	let h = height;
	if (fit !== 'stretch') {
		const k = fit === 'cover' ? Math.max(width / m.width, height / m.height) : Math.min(width / m.width, height / m.height);
		w = m.width * k;
		h = m.height * k;
	}
	ctx.globalAlpha = Math.min(1, alpha);
	ctx.globalCompositeOperation = op;
	ctx.drawImage(m.source, (width - w) / 2, (height - h) / 2, w, h);
	ctx.globalCompositeOperation = 'source-over';
	ctx.globalAlpha = 1;
}

/** Картинка или видео поверх основного фона. */
export function drawBackgroundMedia(ctx: LayerContext2D, s: ChartStyle, width: number, height: number, m: MediaFrame | null): void {
	drawMedia(ctx, m, s.bgMediaFit, s.bgMediaOpacity / 100, 'source-over', width, height);
}

/** Передний план поверх всего: заполняет кадр, режим наложения и непрозрачность — из стиля. */
export function drawForeground(ctx: LayerContext2D, s: ChartStyle, width: number, height: number, m: MediaFrame | null): void {
	drawMedia(ctx, m, 'cover', s.fgOpacity / 100, BLEND_OPS[s.fgBlend] ?? 'source-over', width, height);
}
