// Чистый общий ffmpeg-граф addTitle 0.2. ASS создаёт run/будущее полное окно,
// а этот модуль одинаково экранирует filter path и собирает аргументы кодирования.

import type { RunParams } from '../../kit/plugin/contract';
import { buildEncodeArgs, encodeExt, encodeProfile, type EncodeSettings } from '../../kit/media/ffmpegCaps';
import type { HwCaps } from '../../kit/media/hwEncode';
import { escapeFilterPath } from '../../kit/media/titleAss';
import { readTitleSettings } from './settings';

/** Профиль quality — прежний libx264 fast/crf 18, если окно не задало encode. */
export function titleEncodeSettings(raw: unknown): EncodeSettings {
	const settings = readTitleSettings(raw);
	if (!settings) throw new Error('[addTitle] Настройки титров не заданы — нечего накладывать.');
	return settings.encode ?? encodeProfile('quality');
}

/** Расширение для ctx.output: то же encodeExt(..., 'mp4'), что у 0.1. */
export function titleOutputExtension(raw: unknown, sourcePath: string): string {
	return `.${encodeExt(titleEncodeSettings(raw), sourcePath)}`;
}

/** ASS filter 0.1, включая fontsdir выбранного файла шрифта. */
export function buildTitleAssFilter(assFile: string, fontsDir: string): string {
	return fontsDir
		? `ass=${escapeFilterPath(assFile)}:fontsdir=${escapeFilterPath(fontsDir)}`
		: `ass=${escapeFilterPath(assFile)}`;
}

export interface TitleGraphMedia {
	inputFile: string;
	outputFile: string;
	assFile: string;
	fontsDir: string;
}

/** Общая точка graph.js: порядок `-c:a copy` и encode args повторяет 0.1. */
export function buildGraph(params: RunParams, media: TitleGraphMedia, hwCaps: HwCaps | null = null): string[] {
	const enc = titleEncodeSettings(params.titleSettings);
	return [
		'-y',
		'-i',
		media.inputFile,
		'-vf',
		buildTitleAssFilter(media.assFile, media.fontsDir),
		'-c:a',
		'copy',
		...buildEncodeArgs(enc, hwCaps),
		media.outputFile,
	];
}
