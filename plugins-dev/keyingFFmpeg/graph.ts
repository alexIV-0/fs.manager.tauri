// Чистый ffmpeg-граф keyingFFmpeg 0.2. Один builder фильтра используют run и окно,
// поэтому точный кадр host.frame строится из той же цепочки, что и финальный рендер.

import type { MediaInfo, RunParams } from '../../kit/plugin/contract';
import { buildEncodeArgs, encodeExt, parseEncodeSettings } from '../../kit/media/ffmpegCaps';
import type { HwCaps } from '../../kit/media/hwEncode';
import { readKeyingSettings, type KeyingSettings } from './settings';

function despillTypeFromColor(hex: string): number {
	const r = parseInt(hex.slice(1, 3), 16);
	const g = parseInt(hex.slice(3, 5), 16);
	const b = parseInt(hex.slice(5, 7), 16);
	return b > g && b > r ? 1 : 0;
}

function rgbHexToYuvHex(hex: string): string {
	const r = parseInt(hex.slice(1, 3), 16);
	const g = parseInt(hex.slice(3, 5), 16);
	const b = parseInt(hex.slice(5, 7), 16);
	const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
	const y = clamp(0.299 * r + 0.587 * g + 0.114 * b);
	const cb = clamp(128 - 0.168736 * r - 0.331264 * g + 0.5 * b);
	const cr = clamp(128 + 0.5 * r - 0.418688 * g - 0.081312 * b);
	return `0x${y.toString(16).padStart(2, '0')}${cb.toString(16).padStart(2, '0')}${cr.toString(16).padStart(2, '0')}`;
}

/** Цепочка фильтров рендера 0.1, включая финальный format=rgba. */
export function buildKeyingFilterString(s: KeyingSettings): string {
	const filters: string[] = [];
	if (s.chromakey.enabled) {
		const hex = s.chromakey.yuv ? rgbHexToYuvHex(s.chromakey.color) : s.chromakey.color.replace('#', '0x');
		let f = `chromakey=${hex}:${s.chromakey.similarity}:${s.chromakey.blend}`;
		if (s.chromakey.yuv) f += ':yuv=1';
		filters.push(f);
	}
	if (s.colorkey.enabled) {
		const hex = s.colorkey.color.replace('#', '0x');
		filters.push(`colorkey=${hex}:${s.colorkey.similarity}:${s.colorkey.blend}`);
	}
	if (s.lumakey.enabled) {
		filters.push(`lumakey=threshold=${s.lumakey.threshold}:tolerance=${s.lumakey.tolerance}:softness=${s.lumakey.softness}`);
	}
	if (s.despill.enabled) {
		const parts = [`type=${despillTypeFromColor(s.despill.color)}`, `mix=${s.despill.mix}`];
		if (s.despill.expand > 0) parts.push(`expand=${s.despill.expand}`);
		if (s.despill.brightness > 0) parts.push(`brightness=${s.despill.brightness}`);
		filters.push(`despill=${parts.join(':')}`);
	}
	if (s.edge.erosion > 0) {
		const v = s.edge.erosion;
		filters.push(`erosion=${v}:${v}:${v}:${v}`);
	}
	if (s.edge.dilation > 0) {
		const v = s.edge.dilation;
		filters.push(`dilation=${v}:${v}:${v}:${v}`);
	}
	if (s.edge.blur > 0) {
		const b = s.edge.blur;
		filters.push('format=rgba');
		filters.push('split[rgb][a]');
		filters.push(`[a]alphaextract,boxblur=${b}:${b}[blurA]`);
		filters.push('[rgb][blurA]alphamerge');
	}
	filters.push('format=rgba');
	return filters.join(',');
}

export function keyingOutputExtension(raw: unknown, sourcePath: string, isImage: boolean): string {
	if (isImage) return '.png';
	return `.${encodeExt(parseEncodeSettings(raw, 'hapMov'), sourcePath, 'mov')}`;
}

export interface KeyingGraphMedia {
	inputFile: string;
	outputFile: string;
	isImage: boolean;
	/** У картинки probe не вызывается, как и у 0.1. */
	info?: MediaInfo;
}

/** Общая точка graph.js: hwCaps передаёт машина; окно использует buildKeyingFilterString. */
export function buildGraph(params: RunParams, media: KeyingGraphMedia, hwCaps: HwCaps | null = null): string[] {
	const settings = readKeyingSettings(params.keyingSettings);
	if (!settings) throw new Error('[keyingFFmpeg] keying settings not configured');
	const filterGraph = buildKeyingFilterString(settings);
	if (media.isImage) {
		return ['-y', '-i', media.inputFile, '-vf', filterGraph, '-frames:v', '1', media.outputFile];
	}
	const info = media.info;
	if (!info) throw new Error('[keyingFFmpeg] video MediaInfo is required');
	const audioArgs = info.hasAudio ? ['-c:a', 'copy'] : ['-an'];
	return [
		'-y',
		'-i',
		media.inputFile,
		'-vf',
		filterGraph,
		...buildEncodeArgs(parseEncodeSettings(settings.encode, 'hapMov'), hwCaps),
		...audioArgs,
		media.outputFile,
	];
}
