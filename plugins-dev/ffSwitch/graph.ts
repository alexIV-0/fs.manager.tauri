// Чистый ffmpeg-граф ffSwitch 0.2. Перенесён из plugin-specific ffSwitchGraph 0.1:
// один builder для рендера и host.frame в окне. Кодирование — только kit/media.

import type { MediaInfo, RunParams } from '../../kit/plugin/contract';
import { buildEncodeArgs, encodeExt, parseEncodeSettings } from '../../kit/media/ffmpegCaps';
import type { HwCaps } from '../../kit/media/hwEncode';
import { normalizeVideoAdjustSettings, type BgAdjustSettings, type FgShadowSettings, type VideoAdjustSettings } from './settings';

export interface Dim { width: number; height: number }
export interface FfSwitchGraphParams { settings: VideoAdjustSettings; fgDims: Dim[]; bgDims: Dim | null; duration: number }
export interface FfSwitchGraph { filterComplex: string; outLabel: string; finalFormat: [number, number]; fgInputCount: number; hasBgInput: boolean }

export function calcFinalFormat(autoFormat: boolean | undefined, fgW: number, fgH: number, fixedFormat: [number, number]): [number, number] {
	if (!autoFormat) return fixedFormat;
	if (fgH > fgW) return [1920, 1080];
	return [1080, 1920];
}
function hexRgb(hex: string): string { return (hex || '#000000').replace('#', '').padEnd(6, '0').slice(0, 6); }
export function bgBlurRadius(blur: number): number { return Math.floor(blur); }
export interface ShadowBlurParams { radius: number; power: number; pad: number }
export function shadowBlurParams(blur: number): ShadowBlurParams {
	const radius = Math.max(0, Math.floor(blur));
	if (radius === 0) return { radius: 0, power: 0, pad: 0 };
	const power = 2;
	return { radius, power, pad: radius * power + 2 };
}
export interface ShadowGeometry extends ShadowBlurParams { width: number; height: number; dx: number; dy: number }
export function shadowGeometry(shadow: { blur: number; offsetX: number; offsetY: number; spread?: number }, slotW: number, slotH: number): ShadowGeometry {
	const blur = shadowBlurParams(shadow.blur);
	const spread = Math.round(shadow.spread ?? 0);
	const width = Math.max(1, Math.round(slotW) + spread * 2);
	const height = Math.max(1, Math.round(slotH) + spread * 2);
	return { ...blur, width, height, dx: Math.round(shadow.offsetX) - spread - blur.pad, dy: Math.round(shadow.offsetY) - spread - blur.pad };
}
function buildBgAdjustFilter(adj: BgAdjustSettings): string {
	const parts: string[] = [];
	const br = bgBlurRadius(adj.blur);
	if (br >= 1) parts.push(`boxblur=${br}:1`);
	const eqParts: string[] = [];
	if (adj.brightness !== 0) eqParts.push(`brightness=${adj.brightness.toFixed(3)}`);
	if (adj.contrast !== 1) eqParts.push(`contrast=${adj.contrast.toFixed(3)}`);
	if (adj.saturation !== 1) eqParts.push(`saturation=${adj.saturation.toFixed(3)}`);
	if (eqParts.length) parts.push(`eq=${eqParts.join(':')}`);
	if (adj.hFlip) parts.push('hflip');
	return parts.join(',');
}

/** Перенос buildFfSwitchGraph 0.1: байт-в-байт при тех же настройках и размерах. */
export function buildFfSwitchGraph(p: FfSwitchGraphParams): FfSwitchGraph {
	const { settings, fgDims, bgDims, duration } = p;
	const { useFgAsBg, fg, bg, bgColor } = settings;
	void useFgAsBg;
	const fgCopies = Math.max(1, fg.copies);
	const bgCopies = Math.max(1, bg.copies);
	const fitPercent = Math.min(100, Math.max(0, fg.fitPercent)) / 100;
	const bgAdjFilter = buildBgAdjustFilter(bg.adjust);
	const fgInfo0 = fgDims[0];
	const [finalW, finalH] = calcFinalFormat(settings.autoFormat, fgInfo0.width, fgInfo0.height, settings.finalFormat);
	const isPortrait = finalH >= finalW;
	const areaW = isPortrait ? finalW : finalW / fgCopies;
	const areaH = isPortrait ? finalH / fgCopies : finalH;
	const slotsRaw = fgDims.map((info) => {
		const fgW = info.width;
		const fgH = info.height;
		const scaleFit = Math.min(areaW / fgW, areaH / fgH);
		const scaleFill = Math.max(areaW / fgW, areaH / fgH);
		const fgScale = scaleFit + (scaleFill - scaleFit) * fitPercent;
		const fgRenderW = Math.round(fgW * fgScale);
		const fgRenderH = Math.round(fgH * fgScale);
		const cropW = Math.min(fgRenderW, Math.round(areaW));
		const cropH = Math.min(fgRenderH, Math.round(areaH));
		const cropX = Math.max(0, Math.round((fgRenderW - cropW) / 2));
		const cropY = Math.max(0, Math.round((fgRenderH - cropH) / 2));
		return { fgRenderW, fgRenderH, cropW, cropH, cropX, cropY };
	});
	const sumCropW = slotsRaw.reduce((s, x) => s + x.cropW, 0);
	const sumCropH = slotsRaw.reduce((s, x) => s + x.cropH, 0);
	const gapX = isPortrait ? 0 : (finalW - sumCropW) / (fgCopies + 1);
	const gapY = isPortrait ? (finalH - sumCropH) / (fgCopies + 1) : 0;
	const slotLayouts = slotsRaw.map((s, i) => {
		let fgX: number;
		let fgY: number;
		if (isPortrait) {
			const beforeH = slotsRaw.slice(0, i).reduce((acc, x) => acc + x.cropH, 0);
			fgX = Math.round((finalW - s.cropW) / 2);
			fgY = Math.round(gapY * (i + 1) + beforeH);
		} else {
			const beforeW = slotsRaw.slice(0, i).reduce((acc, x) => acc + x.cropW, 0);
			fgX = Math.round(gapX * (i + 1) + beforeW);
			fgY = Math.round((finalH - s.cropH) / 2);
		}
		return { ...s, fgX, fgY };
	});
	const filterParts: string[] = [];
	const ptsReset = 'setpts=PTS-STARTPTS';
	const bgInputIdx = fgCopies;
	const bgCellW = isPortrait ? finalW : Math.round(finalW / bgCopies);
	const bgCellH = isPortrait ? Math.round(finalH / bgCopies) : finalH;
	if (!bgDims) {
		const hex = (bgColor || '#000000').replace('#', '');
		const colorVal = `0x${hex.padEnd(6, '0')}ff`;
		const extra = bgAdjFilter ? `,${bgAdjFilter}` : '';
		filterParts.push(`color=color=${colorVal}:size=${finalW}x${finalH}:d=${duration}${extra}[bg_final]`);
	} else if (bgCopies === 1) {
		const bgScale = bgDims.width / bgDims.height > bgCellW / bgCellH ? `scale=-1:${bgCellH}` : `scale=${bgCellW}:-1`;
		const extra = bgAdjFilter ? `,${bgAdjFilter}` : '';
		filterParts.push(`[${bgInputIdx}:v]${ptsReset},${bgScale},crop=${bgCellW}:${bgCellH}${extra}[bg_final]`);
	} else {
		const splitLabels = Array.from({ length: bgCopies }, (_, i) => `[bgsrc${i}]`).join('');
		filterParts.push(`[${bgInputIdx}:v]${ptsReset},split=${bgCopies}${splitLabels}`);
		const bgScale = bgDims.width / bgDims.height > bgCellW / bgCellH ? `scale=-1:${bgCellH}` : `scale=${bgCellW}:-1`;
		const extra = bgAdjFilter ? `,${bgAdjFilter}` : '';
		for (let i = 0; i < bgCopies; i++) filterParts.push(`[bgsrc${i}]${bgScale},crop=${bgCellW}:${bgCellH}${extra}[bgcell${i}]`);
		const hex = (bgColor || '#000000').replace('#', '');
		const colorVal = `0x${hex.padEnd(6, '0')}ff`;
		filterParts.push(`color=color=${colorVal}:size=${finalW}x${finalH}:d=${duration}[bg_base]`);
		let bgBase = 'bg_base';
		for (let i = 0; i < bgCopies; i++) {
			const tileX = isPortrait ? 0 : i * bgCellW;
			const tileY = isPortrait ? i * bgCellH : 0;
			const outLabel = i === bgCopies - 1 ? 'bg_final' : `bg_tmp${i}`;
			filterParts.push(`[${bgBase}][bgcell${i}]overlay=${tileX}:${tileY}[${outLabel}]`);
			bgBase = outLabel;
		}
	}
	const shadow: FgShadowSettings | undefined = fg.shadow;
	const hasShadow = !!(shadow?.enabled && shadow.opacity > 0);
	let curBase = 'bg_final';
	for (let i = 0; i < fgCopies; i++) {
		const { fgRenderW, fgRenderH, cropW, cropH, cropX, cropY, fgX, fgY } = slotLayouts[i];
		const scaleFilter = `scale=${fgRenderW}:${fgRenderH}`;
		const cropFilter = `crop=${cropW}:${cropH}:${cropX}:${cropY}`;
		const isLast = i === fgCopies - 1;
		const outLabel = isLast ? '[vout]' : `[vtmp${i}]`;
		filterParts.push(`[${i}:v]${ptsReset},${scaleFilter},${cropFilter}[fg${i}]`);
		let base = curBase;
		if (hasShadow && shadow) {
			const { radius, power, pad, width: shadW, height: shadH, dx, dy } = shadowGeometry(shadow, cropW, cropH);
			const hex = hexRgb(shadow.color);
			const alphaHex = Math.round(Math.min(1, Math.max(0, shadow.opacity)) * 255).toString(16).padStart(2, '0');
			const shadX = Math.round(fgX) + dx;
			const shadY = Math.round(fgY) + dy;
			const afterShad = `vshadbase${i}`;
			const softPart = radius > 0 ? `pad=${shadW + pad * 2}:${shadH + pad * 2}:${pad}:${pad}:color=0x${hex}00,boxblur=${radius}:${power}` : '';
			filterParts.push(`color=color=0x${hex}${alphaHex}:size=${shadW}x${shadH}:d=${duration},format=rgba${softPart ? `,${softPart}` : ''}[fgshad${i}]`);
			filterParts.push(`[${curBase}][fgshad${i}]overlay=${shadX}:${shadY}[${afterShad}]`);
			base = afterShad;
		}
		filterParts.push(`[${base}][fg${i}]overlay=${fgX}:${fgY}${outLabel}`);
		curBase = isLast ? 'vout' : `vtmp${i}`;
	}
	return { filterComplex: filterParts.join(';'), outLabel: '[vout]', finalFormat: [finalW, finalH], fgInputCount: fgCopies, hasBgInput: bgDims !== null };
}

export interface FfSwitchGraphMedia {
	fgFiles: string[];
	bgFile: string | null;
	outputFile: string;
	fgInfos: MediaInfo[];
	bgInfo: MediaInfo | null;
	duration: number;
	audioSlotIndex: number | null;
}

/** Полная команда рендера; окно использует тот же buildFfSwitchGraph для точного кадра. */
export function buildGraph(params: RunParams, media: FfSwitchGraphMedia, hwCaps: HwCaps | null = null): string[] {
	const settings = normalizeVideoAdjustSettings(params.videoAdjustSettings);
	const graph = buildFfSwitchGraph({
		settings,
		fgDims: media.fgInfos.map((i) => ({ width: i.width, height: i.height })),
		bgDims: media.bgInfo ? { width: media.bgInfo.width, height: media.bgInfo.height } : null,
		duration: media.duration,
	});
	const audioMap = media.audioSlotIndex !== null ? ['-map', `${media.audioSlotIndex}:a`, '-c:a', 'aac'] : ['-an'];
	const inputFlags = media.fgFiles.flatMap((f) => ['-i', f]);
	if (media.bgFile) inputFlags.push('-i', media.bgFile);
	return [
		'-y', ...inputFlags, '-filter_complex', graph.filterComplex, '-map', '[vout]', ...audioMap,
		'-t', String(media.duration), ...buildEncodeArgs(parseEncodeSettings(settings.encode), hwCaps), '-threads', '0', media.outputFile,
	];
}

export function outputExtension(raw: unknown, sourcePath: string): string {
	return `.${encodeExt(parseEncodeSettings(raw), sourcePath)}`;
}
