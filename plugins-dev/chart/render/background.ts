// Фон: цвет, линейный градиент под углом (как в CSS: 0° — вверх, 180° — вниз) или картинка
// с затемнением. Картинку слой загружает заранее (create/update), здесь только рисует.

import type { LayerContext2D } from '../../../kit/plugin/contract';
import type { ChartStyle } from '../style';

/** Загруженная картинка фона и её размер. */
export type BackgroundImage = { source: CanvasImageSource; width: number; height: number };

export function drawBackground(ctx: LayerContext2D, s: ChartStyle, width: number, height: number, image: BackgroundImage | null): void {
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

	if (s.bgKind !== 'image' || !image || !(image.width > 0) || !(image.height > 0)) return;
	let w = width;
	let h = height;
	if (s.bgImageFit !== 'stretch') {
		const k = s.bgImageFit === 'cover' ? Math.max(width / image.width, height / image.height) : Math.min(width / image.width, height / image.height);
		w = image.width * k;
		h = image.height * k;
	}
	ctx.drawImage(image.source, (width - w) / 2, (height - h) / 2, w, h);
	if (s.bgDim > 0) {
		ctx.globalAlpha = s.bgDim;
		ctx.fillStyle = '#000000';
		ctx.fillRect(0, 0, width, height);
		ctx.globalAlpha = 1;
	}
}
