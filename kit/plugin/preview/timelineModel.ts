// Чистая часть общего таймлайна окон плагинов (kit/plugin/preview): время, линейка,
// слияние ячеек кэша точных кадров. Без React и DOM — проверяется в Node.

import type { PreviewCellState } from '../previewQueue';

/** Состояние ячейки, которое видно на полосе: idle — голая дорожка. */
export type PreviewCellShown = Exclude<PreviewCellState, 'idle'>;

/** Отрезок одинаковых соседних ячеек, в секундах: [start, end). */
export type PreviewSegment = { start: number; end: number; state: PreviewCellShown };

/** «м:сс» — как у прежних таймлайнов превью. */
export function formatPreviewTime(seconds: number): string {
	const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
	return `${Math.floor(safe / 60)}:${Math.floor(safe % 60).toString().padStart(2, '0')}`;
}

/**
 * Разреженная карта ячеек → сплошные отрезки одного состояния. Цена — O(отрисованных
 * ячеек), а не O(cellCount): у длинного ролика с десятком кадров — десяток полосок.
 */
export function mergePreviewCells(
	states: Readonly<Record<number, PreviewCellState>>,
	duration: number,
	cellCount: number,
): PreviewSegment[] {
	const cells = Object.keys(states)
		.map(Number)
		.filter((index) => Number.isInteger(index) && index >= 0 && index < cellCount && states[index] !== 'idle')
		.sort((a, b) => a - b);
	const runs: { start: number; end: number; state: PreviewCellShown }[] = [];
	for (const index of cells) {
		const state = states[index] as PreviewCellShown;
		const last = runs[runs.length - 1];
		if (last && last.state === state && last.end === index) last.end = index + 1;
		else runs.push({ start: index, end: index + 1, state });
	}
	const width = cellCount > 0 ? duration / cellCount : 0;
	return runs.map((run) => ({ start: run.start * width, end: run.end * width, state: run.state }));
}

const NICE_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** Линейка по ширине: мелкие деления не чаще 9 px, подписи не чаще 55 px. */
export function previewRuler(duration: number, widthPx: number): { minor: number[]; labels: number[] } {
	if (!(duration > 0) || !(widthPx > 0)) return { minor: [], labels: [] };
	const pxPerSec = widthPx / duration;
	const labelStep = NICE_STEPS.find((step) => step * pxPerSec >= 55) ?? 3600;
	const minorStep = NICE_STEPS.find((step) => step * pxPerSec >= 9) ?? labelStep;
	const minor: number[] = [];
	const labels: number[] = [];
	for (let time = 0; time <= duration + 1e-6; time += minorStep) minor.push(time);
	for (let time = 0; time <= duration + 1e-6; time += labelStep) labels.push(time);
	return { minor, labels };
}

/**
 * Точность кадра на экране (прежний PreviewStateDot 0.1): исходник без эффектов,
 * приближение / кадр считается, готовый точный кадр ffmpeg (= результат рендера).
 */
export type PreviewFidelity = 'original' | 'approx' | 'cached';

export const PREVIEW_FIDELITY_LABEL: Record<PreviewFidelity, { ru: string; en: string }> = {
	original: { ru: 'Оригинал', en: 'Original' },
	approx: { ru: 'Приближение / считается…', en: 'Approximation / rendering…' },
	cached: { ru: 'Готово — точный кадр', en: 'Ready — accurate frame' },
};
