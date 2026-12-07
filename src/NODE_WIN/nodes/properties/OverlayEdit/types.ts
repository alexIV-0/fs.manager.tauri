// src/NODE_WIN/nodes/properties/OverlayEdit/types.ts

import type { EncodeSettings } from '@kit/media/ffmpegCaps';

export type VideoFormat = 'landscape' | 'portrait' | 'square';

/** Настройки наложения для одного формата */
export interface OverlayFormatSettings {
	bgWidth: number; // ширина фона (defaultSize[0])
	bgHeight: number; // высота фона (defaultSize[1])
	posX: number; // X-позиция FG слоя (в пикселях дизайн-пространства)
	posY: number; // Y-позиция FG слоя
	scaleW: number; // ширина FG слоя
	scaleH: number; // высота FG слоя
	rotation: number; // угол поворота в градусах (0 = без поворота)
}

/** Полные настройки наложения (все форматы + глобальные параметры) */
export interface OverlaySettings {
	landscape: OverlayFormatSettings;
	portrait: OverlayFormatSettings;
	square: OverlayFormatSettings;
	fgFilePath?: string;
	bgFilePath?: string;
	/** Render-настройки выхода (контейнер/кодек/preset/CRF/pix_fmt/alpha) — попап в шапке ноды. */
	encode?: EncodeSettings;
}

// ── Дефолтные значения ──────────────────────────────────────────────────────

function makeCenteredFG(bgW: number, bgH: number): OverlayFormatSettings {
	const scaleW = Math.round(bgW * 0.6);
	const scaleH = Math.round(bgH * 0.6);
	return {
		bgWidth: bgW,
		bgHeight: bgH,
		posX: Math.round((bgW - scaleW) / 2),
		posY: Math.round((bgH - scaleH) / 2),
		scaleW,
		scaleH,
		rotation: 0,
	};
}

export const defaultOverlaySettings = (): OverlaySettings => ({
	landscape: makeCenteredFG(1920, 1080),
	portrait: makeCenteredFG(1080, 1920),
	square: makeCenteredFG(1080, 1080),
});

// ── Перенос настроек на другой формат («Copy to all formats») ──────────────

const round2 = (v: number) => parseFloat(v.toFixed(2));

/** Положение по одной оси: у ближнего края держим отступ, в средней трети — смещение от центра. */
function placeOnAxis(pos: number, size: number, srcFrame: number, dstFrame: number, newSize: number, k: number): number {
	const center = (pos + size / 2) / srcFrame;
	if (center < 1 / 3) return pos * k;
	if (center > 2 / 3) return dstFrame - (srcFrame - pos - size) * k - newSize;
	return dstFrame / 2 + (pos + size / 2 - srcFrame / 2) * k - newSize / 2;
}

/**
 * Настройки слоя `src`, пересчитанные на кадр `dst`. Размер — по короткой стороне кадра
 * (пропорции слоя не искажаются), положение — от ближнего угла/края или центра, поворот как есть.
 * Размер кадра у `dst` остаётся свой.
 */
export function transferOverlayFormat(src: OverlayFormatSettings, dst: OverlayFormatSettings): OverlayFormatSettings {
	const k = Math.min(dst.bgWidth, dst.bgHeight) / Math.min(src.bgWidth, src.bgHeight);
	const scaleW = src.scaleW * k;
	const scaleH = src.scaleH * k;
	return {
		...dst,
		scaleW: round2(scaleW),
		scaleH: round2(scaleH),
		posX: round2(placeOnAxis(src.posX, src.scaleW, src.bgWidth, dst.bgWidth, scaleW, k)),
		posY: round2(placeOnAxis(src.posY, src.scaleH, src.bgHeight, dst.bgHeight, scaleH, k)),
		rotation: src.rotation,
	};
}
