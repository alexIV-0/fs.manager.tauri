// Чистый ffmpeg-граф convertFile_v2 0.2. Перенос filter builders 0.1 без смены аргументов.
// Исполняется в run.js и используется окном для точного кадра; никаких Node/fs/React/src.

import type { MediaInfo, RunParams } from '../../kit/plugin/contract';
import { AUDIO_CODECS, VIDEO_CODECS } from '../../kit/media/ffmpegCaps';
import { buildHwEncodeArgs, pickHwEncoder, type HwCaps } from '../../kit/media/hwEncode';
import { fileKindByExt } from '../../kit/utils/fileName';
import {
	defaultFrameSettings,
	normalizeConvertSettings,
	type AudioConvertSettings,
	type ConvertOutputMode,
	type ConvertSettings,
	type FilterBgColor,
	type FilterCrop,
	type FilterScale,
	type FrameSettings,
	type ImageConvertSettings,
	type ImageFilterItem,
	type VideoConvertSettings,
	type VideoFilterItem,
} from './settings';

const PRESET_CODECS = new Set(['h264', 'h265', 'av1']);
const CRF_CODECS = new Set(['h264', 'h265', 'vp9', 'av1']);
const BITRATE_CODECS = new Set(['aac', 'mp3', 'opus']);

export function outputModeForExtension(ext: string, kinds: Readonly<Record<string, readonly string[]>>): ConvertOutputMode {
	const kind = fileKindByExt(`file.${ext.toLowerCase()}`, kinds);
	return kind === 'image' ? 'image' : kind === 'audio' ? 'audio' : 'video';
}

function findBgColor(filters: VideoFilterItem[] | ImageFilterItem[]): string {
	const f = (filters as VideoFilterItem[]).find((x) => x.type === 'bgcolor' && x.enabled !== false) as FilterBgColor | undefined;
	return f?.color ?? '#000000';
}
function colorToFfmpeg(hex: string): string { return hex.startsWith('#') ? `0x${hex.slice(1)}` : hex; }
function evenPx(n: number): number { return n <= 0 ? n : Math.max(2, Math.floor(n / 2) * 2); }
function evenExpr(expr: string): string { return `trunc((${expr})/2)*2`; }

function buildVideoFilterItems(filters: VideoFilterItem[], frame?: FrameSettings, bgColor = '#000000'): string[] {
	const parts: string[] = [];
	for (const f of filters) {
		if (f.enabled === false) continue;
		switch (f.type) {
			case 'scale': {
				if (f.mode === 'original') break;
				if (f.mode === 'pct') {
					const wp = (f.widthPct / 100).toFixed(4);
					const w = evenExpr(`iw*${wp}`);
					const h = f.lockAspect ? '-2' : evenExpr(`ih*${(f.heightPct / 100).toFixed(4)}`);
					parts.push(`scale=${w}:${h}`);
				} else parts.push(`scale=${evenPx(f.fixedW)}:${f.lockAspect ? '-2' : evenPx(f.fixedH)}`);
				break;
			}
			case 'crop': {
				if (f.unit === 'pct') {
					const cw = `iw*${(f.w / 100).toFixed(4)}`;
					const ch = `ih*${(f.h / 100).toFixed(4)}`;
					const cx = `iw*${(f.x / 100).toFixed(4)}`;
					const cy = `ih*${(f.y / 100).toFixed(4)}`;
					parts.push(`crop=${cw}:${ch}:${cx}:${cy}`);
				} else parts.push(`crop=${f.w}:${f.h}:${f.x}:${f.y}`);
				break;
			}
			case 'blur': if (f.sigma > 0) parts.push(`gblur=sigma=${f.sigma}`); break;
			case 'deinterlace': parts.push(f.mode === 'bwdif' ? 'bwdif=0' : 'yadif=0'); break;
			case 'eq': {
				const eq: string[] = [];
				if (f.brightness !== 0) eq.push(`brightness=${f.brightness.toFixed(3)}`);
				if (f.contrast !== 1) eq.push(`contrast=${f.contrast.toFixed(3)}`);
				if (f.saturation !== 1) eq.push(`saturation=${f.saturation.toFixed(3)}`);
				if (f.gamma !== 1) eq.push(`gamma=${f.gamma.toFixed(3)}`);
				if (eq.length) parts.push(`eq=${eq.join(':')}`);
				break;
			}
			case 'hflip': parts.push('hflip'); break;
			case 'vflip': parts.push('vflip'); break;
			case 'fps': if (f.value > 0) parts.push(f.smooth ? `minterpolate=fps=${f.value}` : `fps=${f.value}`); break;
			case 'unsharp':
				if (f.method === 'cas') parts.push(`cas=${(f.strength ?? 0.4).toFixed(2)}`);
				else parts.push(`unsharp=${f.lumaSize}:${f.lumaSize}:${f.lumaAmount.toFixed(2)}`);
				break;
			case 'denoise': {
				const s = f.strength;
				const m = f.method ?? 'hqdn3d';
				if (m === 'fftdnoiz') parts.push(`fftdnoiz=sigma=${s}`);
				else if (m === 'nlmeans') parts.push(`nlmeans=s=${s}`);
				else if (m === 'atadenoise') parts.push('atadenoise');
				else parts.push(`hqdn3d=${s}`);
				break;
			}
			case 'pixfmt': parts.push(`format=${f.value}`); break;
			case 'rotate':
				if (f.angle === 90) parts.push('transpose=1');
				else if (f.angle === 180) parts.push('hflip,vflip');
				else if (f.angle === 270) parts.push('transpose=2');
				break;
			case 'position': {
				if (!frame) break;
				const W = frame.mode === 'fixed' ? evenPx(frame.width) : 0;
				const H = frame.mode === 'fixed' ? evenPx(frame.height) : 0;
				if (W <= 0 || H <= 0) break;
				const color = colorToFfmpeg(bgColor);
				const cropX = `trunc(min(max(${2 * W}+(iw-${5 * W})*${f.xPct}/100\\,0)\\,iw-${W}))`;
				const cropY = `trunc(min(max(${2 * H}+(ih-${5 * H})*${f.yPct}/100\\,0)\\,ih-${H}))`;
				parts.push(`pad=iw+${4 * W}:ih+${4 * H}:${2 * W}:${2 * H}:${color}`);
				parts.push(`crop=${W}:${H}:${cropX}:${cropY}`);
				break;
			}
			case 'bgcolor': break;
			case 'deband': {
				const t = (f.strength / 1000).toFixed(4);
				parts.push(`deband=1thr=${t}:2thr=${t}:3thr=${t}:4thr=${t}`);
				break;
			}
			case 'cleanup':
				if (f.deblock) parts.push('deblock');
				if (f.chromaNr) parts.push('chromanr');
				break;
			case 'hue': parts.push(`hue=h=${f.degrees}:s=${f.saturation}`); break;
			case 'curves': if (f.preset && f.preset !== 'none') parts.push(`curves=preset=${f.preset}`); break;
			case 'colormix': {
				const mix = f.preset === 'sepia'
					? '0.393:0.769:0.189:0:0.349:0.686:0.168:0:0.272:0.534:0.131'
					: f.preset === 'swapRB' ? '0:0:1:0:0:1:0:0:1:0:0' : '0.3:0.59:0.11:0:0.3:0.59:0.11:0:0.3:0.59:0.11';
				parts.push(`colorchannelmixer=${mix}`);
				break;
			}
			case 'colorbalance':
				if ([f.rs, f.gs, f.bs, f.rm, f.gm, f.bm, f.rh, f.gh, f.bh].some((v) => v !== 0))
					parts.push(`colorbalance=rs=${f.rs}:gs=${f.gs}:bs=${f.bs}:rm=${f.rm}:gm=${f.gm}:bm=${f.bm}:rh=${f.rh}:gh=${f.gh}:bh=${f.bh}`);
				break;
			case 'lut3d': if (f.file) parts.push(`lut3d='${f.file.replace(/\\/g, '/')}'`); break;
			case 'vignette': if (f.amount > 0) parts.push(`vignette=angle=${((f.amount / 100) * Math.PI / 2).toFixed(4)}`); break;
			case 'opacity': {
				const a = Math.min(100, Math.max(0, f.alpha));
				if (a < 100) parts.push(`format=rgba,colorchannelmixer=aa=${(a / 100).toFixed(3)}`);
				break;
			}
		}
	}
	return parts;
}

export function getScaledSourceDims(filters: ReadonlyArray<VideoFilterItem | ImageFilterItem>, origW: number, origH: number): { w: number; h: number } {
	const sf = (filters as VideoFilterItem[]).find((f) => f.type === 'scale' && f.enabled !== false) as FilterScale | undefined;
	if (!sf || sf.mode === 'original' || origW <= 0 || origH <= 0) return { w: origW, h: origH };
	if (sf.mode === 'pct') {
		const w = origW * sf.widthPct / 100;
		const h = sf.lockAspect ? w * origH / origW : origH * sf.heightPct / 100;
		return { w, h };
	}
	const w = sf.fixedW;
	const h = sf.lockAspect ? sf.fixedW * origH / origW : sf.fixedH;
	return { w, h };
}

export function buildFrameFilterString(frame: FrameSettings): string {
	if (frame.mode !== 'fixed') return '';
	const W = evenPx(frame.width);
	const H = evenPx(frame.height);
	if (W > 0 && H <= 0) return `scale=${W}:-2`;
	if (H > 0 && W <= 0) return `scale=-2:${H}`;
	if (W <= 0 && H <= 0) return '';
	return `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
}

export function buildVideoFilterString(video: VideoConvertSettings): string {
	if (!video.enabled) return '';
	const frame = video.frame ?? defaultFrameSettings();
	const bgColor = findBgColor(video.filters);
	const positionActive = video.filters.some((f) => f.type === 'position' && f.enabled !== false);
	const scaleActive = video.filters.some((f) => f.type === 'scale' && f.enabled !== false);
	const parts = buildVideoFilterItems(video.filters, frame, bgColor);
	if (frame.mode === 'fixed') {
		const bothFixed = frame.width > 0 && frame.height > 0;
		if (bothFixed && positionActive) {
			// Position сам кладёт источник в кадр.
		} else if (bothFixed && scaleActive) {
			const W = evenPx(frame.width);
			const H = evenPx(frame.height);
			const color = colorToFfmpeg(bgColor);
			parts.push(`pad=max(iw\\,${W}):max(ih\\,${H}):(ow-iw)/2:(oh-ih)/2:${color}`);
			parts.push(`crop=${W}:${H}:(iw-${W})/2:(ih-${H})/2`);
		} else {
			const frameStr = buildFrameFilterString(frame);
			if (frameStr) parts.push(frameStr);
		}
	}
	return parts.join(',');
}

export function buildImageFilterString(image: ImageConvertSettings): string {
	const bgColor = findBgColor(image.filters);
	return buildVideoFilterItems(image.filters as VideoFilterItem[], undefined, bgColor).join(',');
}

export function buildAudioFilterString(audio: AudioConvertSettings): string {
	if (!audio.enabled) return '';
	const parts: string[] = [];
	for (const f of audio.filters) {
		if (f.enabled === false) continue;
		switch (f.type) {
			case 'loudnorm': parts.push(`loudnorm=I=${f.target}:LRA=${f.range}:TP=${f.tp}`); break;
			case 'volume': if (f.db !== 0) parts.push(`volume=${f.db}dB`); break;
			case 'highpass': if (f.freq > 0) parts.push(`highpass=f=${f.freq}`); break;
			case 'lowpass': if (f.freq > 0) parts.push(`lowpass=f=${f.freq}`); break;
			case 'atempo': if (f.factor !== 1) parts.push(`atempo=${f.factor.toFixed(3)}`); break;
			case 'acompressor': parts.push(`acompressor=threshold=${Math.pow(10, f.threshold / 20).toFixed(5)}:ratio=${f.ratio}`); break;
			case 'alimiter': parts.push(`alimiter=limit=${Math.pow(10, f.limitDb / 20).toFixed(4)}`); break;
			case 'agate': parts.push(`agate=threshold=${Math.pow(10, f.thresholdDb / 20).toFixed(5)}`); break;
			case 'afftdn': parts.push(`afftdn=nf=${f.noiseFloor}`); break;
			case 'speechnorm': parts.push(`speechnorm=p=${f.peak}`); break;
			case 'dynaudnorm': { const g = Math.max(3, Math.min(301, Math.round((f.strength / 100) * 150) * 2 + 1)); parts.push(`dynaudnorm=g=${g}`); break; }
			case 'equalizer': if (f.gain !== 0) parts.push(`equalizer=f=${f.freq}:t=o:w=1:g=${f.gain}`); break;
			case 'rubberband': if (f.tempo !== 1 || f.pitch !== 1) parts.push(`rubberband=tempo=${f.tempo}:pitch=${f.pitch}`); break;
		}
	}
	return parts.join(',');
}

/** Как 0.1: original перед рендером становится fixed со сторонами кадра после поворота. */
export function resolveOriginalFrame(settings: ConvertSettings, outputMode: ConvertOutputMode, info: Pick<MediaInfo, 'width' | 'height'>): ConvertSettings {
	const frameW = info.width;
	const frameH = info.height;
	return outputMode === 'video' && settings.video.frame.mode === 'original' && frameW && frameH
		? { ...settings, video: { ...settings.video, frame: { ...settings.video.frame, mode: 'fixed', width: frameW, height: frameH } } }
		: settings;
}

export function buildPreviewFilterString(settings: ConvertSettings, outputMode: ConvertOutputMode): string {
	if (outputMode === 'image') return buildImageFilterString(settings.image);
	if (outputMode === 'audio') return '';
	return buildVideoFilterString(settings.video);
}

/** Аргументы между входом и выходом — перенос buildConvertFFmpegArgs 0.1. */
export function buildConvertFFmpegArgs(settings: ConvertSettings, outputMode: ConvertOutputMode, hwCaps: HwCaps | null = null): string[] {
	const ext = settings.outputExtension.toLowerCase();
	const args: string[] = [];
	if (outputMode === 'image') {
		const vf = buildImageFilterString(settings.image);
		if (vf) args.push('-vf', vf);
		const q = settings.image.quality;
		if (ext === 'jpg' || ext === 'jpeg') args.push('-q:v', String(Math.max(2, Math.round(31 - (q / 100) * 29))));
		else if (ext === 'webp') args.push('-q:v', String(q));
		else if (ext === 'png') args.push('-compression_level', String(Math.round(9 - (q / 100) * 9)));
		args.push('-frames:v', '1');
	} else if (outputMode === 'audio') {
		const af = buildAudioFilterString(settings.audio);
		if (af) args.push('-af', af);
		if (settings.audio.enabled) {
			const codec = settings.audio.codec;
			args.push('-c:a', AUDIO_CODECS[codec]?.ffmpeg ?? codec);
			if (BITRATE_CODECS.has(codec)) args.push('-b:a', settings.audio.bitrate);
			if (codec !== 'copy') args.push('-ar', String(settings.audio.sampleRate), '-ac', String(settings.audio.channels));
		}
		args.push('-vn');
	} else {
		if (settings.video.enabled) {
			const vf = buildVideoFilterString(settings.video);
			if (vf) args.push('-vf', vf);
			const codec = settings.video.codec;
			const hw = settings.video.hw && (!settings.video.pixFmt || settings.video.pixFmt === 'yuv420p')
				? pickHwEncoder(codec, Boolean(settings.video.alpha), hwCaps)
				: null;
			if (hw) {
				args.push(...buildHwEncodeArgs(hw, { crf: settings.video.crf, preset: settings.video.preset, bitrateMbps: settings.video.hwBitrateMbps }), '-pix_fmt', 'yuv420p');
			} else {
				args.push('-c:v', VIDEO_CODECS[codec]?.ffmpeg ?? codec);
				if (codec === 'hap_q') args.push('-format', 'hap_q');
				if (PRESET_CODECS.has(codec)) args.push('-preset', settings.video.preset);
				if (CRF_CODECS.has(codec)) args.push('-crf', String(settings.video.crf));
				if (codec === 'prores' && settings.video.alpha) args.push('-profile:v', '4444');
				if (codec === 'hap' && settings.video.alpha) args.push('-format', 'hap_alpha');
				if (settings.video.pixFmt) args.push('-pix_fmt', settings.video.pixFmt);
			}
		} else args.push('-vn');
		if (settings.audio.enabled) {
			const af = buildAudioFilterString(settings.audio);
			if (af) args.push('-af', af);
			const codec = settings.audio.codec;
			args.push('-c:a', AUDIO_CODECS[codec]?.ffmpeg ?? codec);
			if (BITRATE_CODECS.has(codec)) args.push('-b:a', settings.audio.bitrate);
			if (codec !== 'copy') args.push('-ar', String(settings.audio.sampleRate), '-ac', String(settings.audio.channels));
		} else args.push('-an');
	}
	return args;
}

export interface ConvertGraphMedia {
	inputFile: string;
	outputFile: string;
	info: MediaInfo;
	fileKinds: Readonly<Record<string, readonly string[]>>;
}

/** Общая точка graph.js: полные аргументы одного файла, включая вход и результат. */
export function buildGraph(params: RunParams, media: ConvertGraphMedia, hwCaps: HwCaps | null = null): string[] {
	const settings0 = normalizeConvertSettings(params.convertSettingsWindow);
	const ext = settings0.outputExtension;
	const outputMode = outputModeForExtension(ext, media.fileKinds);
	const settings = resolveOriginalFrame({ ...settings0, outputExtension: ext }, outputMode, media.info);
	return ['-y', '-i', media.inputFile, ...buildConvertFFmpegArgs(settings, outputMode, hwCaps), media.outputFile];
}

// Тип используется переносимыми ручками crop/scale/position.
export type { FilterCrop };
