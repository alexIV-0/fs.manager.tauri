// Текстуры, нарисованные кодом: сетка пола и мягкое пятно (свечение пола) — как у образца.
// Холст — `OffscreenCanvas`, нет — обычный холст вне документа.

import * as THREE from 'three';

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/** Холст 2D для текстуры. */
export function textureCanvas(size: number): { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: Ctx2D } | null {
	if (typeof OffscreenCanvas !== 'undefined') {
		const canvas = new OffscreenCanvas(size, size);
		const ctx = canvas.getContext('2d');
		return ctx ? { canvas, ctx } : null;
	}
	if (typeof document !== 'undefined') {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = size;
		const ctx = canvas.getContext('2d');
		return ctx ? { canvas, ctx } : null;
	}
	return null;
}

function hexToRgba(hex: string, alpha: number): string {
	const c = new THREE.Color(hex);
	return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${Math.max(0, Math.min(1, alpha))})`;
}

/**
 * Пол образца: заливка и 48 линий сетки на текстуру 1024 (повтор задаёт мир). Заливка — с
 * непрозрачностью пола (`opacity`), линии — со своей: прозрачный пол оставляет сетку видимой.
 */
export function drawFloorTexture(ctx: Ctx2D, size: number, floor: { color: string; opacity: number; grid: boolean; gridColor: string; gridOpacity: number }): void {
	ctx.globalCompositeOperation = 'source-over';
	ctx.clearRect(0, 0, size, size);
	ctx.fillStyle = hexToRgba(floor.color, floor.opacity);
	ctx.fillRect(0, 0, size, size);
	if (!floor.grid || floor.gridOpacity <= 0) return;
	ctx.strokeStyle = hexToRgba(floor.gridColor, floor.gridOpacity);
	ctx.lineWidth = 1.5;
	const n = 48;
	ctx.beginPath();
	for (let i = 0; i <= n; i++) {
		const p = (i * size) / n;
		ctx.moveTo(p, 0);
		ctx.lineTo(p, size);
		ctx.moveTo(0, p);
		ctx.lineTo(size, p);
	}
	ctx.stroke();
}

/** Мягкое белое пятно (свечение пола, частицы): центр — 1, к краю — 0. */
export function glowTexture(): THREE.Texture | null {
	const size = 256;
	const c = textureCanvas(size);
	if (!c) return null;
	const g = c.ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
	g.addColorStop(0, 'rgba(255,255,255,1)');
	g.addColorStop(0.3, 'rgba(255,255,255,.35)');
	g.addColorStop(1, 'rgba(255,255,255,0)');
	c.ctx.fillStyle = g;
	c.ctx.fillRect(0, 0, size, size);
	const t = new THREE.CanvasTexture(c.canvas as HTMLCanvasElement);
	t.colorSpace = THREE.SRGBColorSpace;
	return t;
}
