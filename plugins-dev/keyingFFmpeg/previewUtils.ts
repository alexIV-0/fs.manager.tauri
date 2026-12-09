// Чистые правила окна keyingFFmpeg: сетка render-bar, точный FrameSpec и RGBA-пипетка.
// DOM и React остаются в window.tsx, поэтому эти правила проверяются на моках без WebView.

import type { FrameSpec } from '../../kit/plugin/contract';
import type { PreviewCellState } from '../../kit/plugin/previewQueue';
import { frameInputsOf, type FrameTarget } from '../../kit/media/windowMedia';
import { buildKeyingFilterString } from './graph';
import type { KeyingSettings } from './settings';

export const KEYING_PORT = 'keyingFFmpeg';
export const KEYING_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'tga'] as const;
export const KEYING_MEDIA_EXTENSIONS = ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mts', ...KEYING_IMAGE_EXTENSIONS];

export type LegacyCellState = 'original' | 'approx' | 'cached';

export function isKeyingImage(name: string): boolean {
	const ext = name.split('.').pop()?.toLowerCase() ?? '';
	return (KEYING_IMAGE_EXTENSIONS as readonly string[]).includes(ext);
}

/** Прежняя сетка: примерно четыре ячейки в секунду, не меньше 20 и не больше 600. */
export function keyingCellCount(duration: number): number {
	return duration > 0 ? Math.min(600, Math.max(20, Math.round(duration * 4))) : 1;
}

export function hasKeyingEffect(s: KeyingSettings): boolean {
	return s.chromakey.enabled || s.colorkey.enabled || s.lumakey.enabled || s.despill.enabled || s.edge.erosion > 0 || s.edge.dilation > 0 || s.edge.blur > 0;
}

/**
 * Тот же builder, что run.ts (включая финальный format=rgba и alpha-blur graph).
 * target — порт подключённого входа либо { path } ручного/сохранённого файла.
 */
export function keyingFrameSpec(settings: KeyingSettings, target: FrameTarget | null, time: number): FrameSpec {
	return {
		inputs: frameInputsOf(target, time),
		filterGraph: buildKeyingFilterString(settings),
		complex: false,
		time,
		maxDim: null,
	};
}

export function keyingGraphKey(sourceKey: string, settings: KeyingSettings): string {
	return JSON.stringify([sourceKey, buildKeyingFilterString(settings)]);
}

/** Очередь v2 → прежние original/approx/cached полосы. idle и error не выдаются за готовый кадр. */
export function keyingLegacyCellStates(states: Readonly<Record<number, PreviewCellState>>): Record<number, LegacyCellState> {
	const out: Record<number, LegacyCellState> = {};
	for (const [rawIndex, state] of Object.entries(states)) {
		const index = Number(rawIndex);
		if (!Number.isInteger(index) || index < 0) continue;
		if (state === 'ready') out[index] = 'cached';
		else if (state === 'loading' || state === 'error') out[index] = 'approx';
	}
	return out;
}

export type KeyingCellSegment = { start: number; end: number; state: LegacyCellState };

/** Соседние ячейки одного состояния сливаются в полосы, как в PreviewTimeline 0.1. */
export function mergeKeyingCells(
	states: Readonly<Record<number, LegacyCellState>>,
	duration: number,
	cellCount: number,
): KeyingCellSegment[] {
	const cells = Object.keys(states).map(Number).filter((index) => Number.isInteger(index) && index >= 0 && index < cellCount).sort((a, b) => a - b);
	const runs: { from: number; to: number; state: LegacyCellState }[] = [];
	for (const index of cells) {
		const state = states[index];
		const last = runs[runs.length - 1];
		if (last && last.state === state && last.to === index) last.to = index + 1;
		else runs.push({ from: index, to: index + 1, state });
	}
	const width = cellCount > 0 ? duration / cellCount : 0;
	return runs.map((run) => ({ start: run.from * width, end: run.to * width, state: run.state }));
}

export function keyingPixelCoordinates(
	point: { x: number; y: number },
	rect: { left: number; top: number },
	transform: { x: number; y: number; scale: number },
	size: { w: number; h: number },
): { x: number; y: number } | null {
	if (!(transform.scale > 0)) return null;
	const x = Math.round((point.x - rect.left - transform.x) / transform.scale);
	const y = Math.round((point.y - rect.top - transform.y) / transform.scale);
	return x < 0 || y < 0 || x >= size.w || y >= size.h ? null : { x, y };
}

export function rgbaHex(pixel: { r: number; g: number; b: number }): string {
	return `#${[pixel.r, pixel.g, pixel.b].map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, '0')).join('')}`;
}
