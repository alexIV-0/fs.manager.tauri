// Чистый ffmpeg-граф overlayAndOffset 0.2. Им пользуются run.js и окно (точный кадр);
// сборщик выдаёт тот же модуль как graph.js для общего построителя превью хозяина.
// Никаких импортов из программы, Node, fs или React.

import type { MediaInfo, RunParams } from '../../kit/plugin/contract';
import { buildEncodeArgs, encodeExt, parseEncodeSettings } from '../../kit/media/ffmpegCaps';
import type { HwCaps } from '../../kit/media/hwEncode';
import { normalizeOverlaySettings, type OverlaySettings } from './settings';

export interface OverlayGraphParams {
	overlaySettings: OverlaySettings;
	bgDims: { width: number; height: number };
	fgPixFmt: string;
	offsetBG: boolean;
}

export interface OverlayGraph {
	videoFilter: string;
	outLabel: string;
	fgNormalization: string;
}

function buildFgNormalizationFilter(pixFmt: string): string {
	const setparams = 'setparams=color_trc=bt709:color_primaries=bt709:colorspace=bt709';
	if (pixFmt.startsWith('yuva')) return `${setparams},format=yuva420p,format=rgba`;
	return `${setparams},format=rgba`;
}

export function getOverlayFormatType(width: number, height: number): 'landscape' | 'portrait' | 'square' {
	if (width > height) return 'landscape';
	if (height > width) return 'portrait';
	return 'square';
}

/** Видео-граф — перенос buildOverlayGraph 0.1 без изменения аргументов. */
export function buildOverlayGraph(p: OverlayGraphParams): OverlayGraph {
	const { overlaySettings, bgDims, fgPixFmt, offsetBG } = p;
	const fmt = overlaySettings[getOverlayFormatType(bgDims.width, bgDims.height)];
	const scaleFactorX = bgDims.width / fmt.bgWidth;
	const scaleFactorY = bgDims.height / fmt.bgHeight;
	const fgW = Math.round(fmt.scaleW * scaleFactorX);
	const fgH = Math.round(fmt.scaleH * scaleFactorY);
	const fgX = Math.round(fmt.posX * scaleFactorX);
	const fgY = Math.round(fmt.posY * scaleFactorY);
	const bgW = bgDims.width;
	const bgH = bgDims.height;
	const fgScaleFilter = `scale=${fgW}:${fgH}`;
	let rotateFilter = '';
	if (fmt.rotation !== 0) {
		const rotRad = (fmt.rotation * Math.PI) / 180;
		rotateFilter = `,rotate=${rotRad.toFixed(6)}:ow='rotw(${rotRad.toFixed(6)})':oh='roth(${rotRad.toFixed(6)})'`;
	}
	const fgNormalization = buildFgNormalizationFilter(fgPixFmt);
	const fgColorFilter = `${fgNormalization},`;
	let videoFilter: string;
	const needsOffset = offsetBG && (fgW >= bgW || fgH >= bgH);
	if (needsOffset) {
		const overflowBottom = fgY + fgH - bgH;
		const overflowTop = -fgY;
		const overflowRight = fgX + fgW - bgW;
		const overflowLeft = -fgX;
		const freeSpaceAbove = fgY;
		const freeSpaceBelow = bgH - (fgY + fgH);
		const freeSpaceLeft = fgX;
		const freeSpaceRight = bgW - (fgX + fgW);
		let bgShiftY = 0;
		if (overflowBottom >= 0) bgShiftY = Math.round((freeSpaceAbove - freeSpaceBelow) / 2);
		else if (overflowTop >= 0) bgShiftY = Math.round((freeSpaceBelow - freeSpaceAbove) / 2);
		let bgShiftX = 0;
		if (overflowRight >= 0) bgShiftX = Math.round((freeSpaceLeft - freeSpaceRight) / 2);
		else if (overflowLeft >= 0) bgShiftX = Math.round((freeSpaceRight - freeSpaceLeft) / 2);
		const cropY = bgShiftY >= 0 ? bgShiftY / 2 : 0;
		const padY = bgShiftY <= 0 ? -bgShiftY / 2 : 0;
		const croppedH = bgH - Math.abs(bgShiftY) / 2;
		const cropX = bgShiftX >= 0 ? bgShiftX / 2 : 0;
		const padX = bgShiftX <= 0 ? -bgShiftX / 2 : 0;
		const croppedW = bgW - Math.abs(bgShiftX) / 2;
		videoFilter =
			`[0:v]crop=w=${croppedW}:h=${croppedH}:x=${cropX}:y=${cropY},` +
			`pad=w=${bgW}:h=${bgH}:x=${padX}:y=${padY}:color=black[bg];` +
			`[1:v]${fgColorFilter}${fgScaleFilter}${rotateFilter}[fg];` +
			`[bg][fg]overlay=${fgX + padX}:${fgY + padY},format=yuv420p[v]`;
	} else {
		videoFilter = `[1:v]${fgColorFilter}${fgScaleFilter}${rotateFilter}[fg];[0:v][fg]overlay=${fgX}:${fgY},format=yuv420p[v]`;
	}
	return { videoFilter, outLabel: '[v]', fgNormalization };
}

// Кодирование — общее с приложением и v1 (kit/media/ffmpegCaps.ts), включая hwCaps.

/** Расширение с точкой для ctx.output через общий encodeExt. */
export function encodeExtension(raw: unknown, sourcePath: string): string {
	return `.${encodeExt(parseEncodeSettings(raw), sourcePath)}`;
}

export interface OverlayGraphMedia {
	bgFile: string;
	fgFile: string;
	outputFile: string;
	bgInfo: MediaInfo;
	fgInfo: MediaInfo;
}

/** Общая точка graph.js: hwCaps передаёт машина; превью может оставить null. */
export function buildGraph(params: RunParams, media: OverlayGraphMedia, hwCaps: HwCaps | null = null): string[] {
	const settings = normalizeOverlaySettings(params.overlaySettings);
	const { videoFilter } = buildOverlayGraph({
		overlaySettings: settings,
		bgDims: { width: media.bgInfo.width, height: media.bgInfo.height },
		fgPixFmt: media.fgInfo.pixFmt ?? '',
		offsetBG: params.offsetBG === true,
	});
	const useBgAudio = params.originalSoundBG !== false && media.bgInfo.hasAudio;
	const useFgAudio = params.originalSoundFG === true && media.fgInfo.hasAudio;
	let audioFilter = '';
	let audioMap: string[];
	if (useBgAudio && useFgAudio) {
		audioFilter = ';[0:a][1:a]amix=inputs=2[a]';
		audioMap = ['-map', '[a]'];
	} else if (useFgAudio) audioMap = ['-map', '1:a'];
	else if (useBgAudio) audioMap = ['-map', '0:a'];
	else audioMap = ['-an'];
	const duration = media.bgInfo.durationSec > 0 ? media.bgInfo.durationSec : media.fgInfo.durationSec;
	return [
		'-y',
		'-i',
		media.bgFile,
		'-i',
		media.fgFile,
		'-filter_complex',
		`${videoFilter}${audioFilter}`,
		'-map',
		'[v]',
		...audioMap,
		'-t',
		String(duration),
		...buildEncodeArgs(parseEncodeSettings(settings.encode), hwCaps),
		media.outputFile,
	];
}
