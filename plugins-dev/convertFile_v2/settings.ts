// Настройки convertFile_v2 0.2: общий чистый модуль для node.ts, run.ts, graph.ts и окна.
// Структура внутри convertSettingsWindow повторяет ConvertSettings 0.1, чтобы upgrade не
// терял фильтры и файлы превью. Здесь нет React, Node, fs и импортов из программы.

import {
	AUDIO_CODECS as AUDIO_CODEC_CAPS,
	VIDEO_CODECS as VIDEO_CODEC_CAPS,
	VIDEO_PRESETS,
	type AudioCodecId,
	type VideoCodecId,
} from '../../kit/media/ffmpegCaps';

export type ImageFormat = string;
export type VideoContainer = string;
export type VideoCodec = VideoCodecId;
export type AudioCodec = AudioCodecId;
export type VideoPreset = (typeof VIDEO_PRESETS)[number];

export const FALLBACK_IMAGE_FORMATS = ['png', 'jpg', 'webp', 'tiff', 'bmp'];
export const FALLBACK_VIDEO_CONTAINERS = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'mxf', 'ts'];
export const FALLBACK_AUDIO_EXTENSIONS = ['mp3', 'wav'];
export const VIDEO_CODEC_LIST = Object.keys(VIDEO_CODEC_CAPS) as VideoCodec[];
export const AUDIO_CODEC_LIST = Object.keys(AUDIO_CODEC_CAPS) as AudioCodec[];
export { VIDEO_PRESETS };
export const AUDIO_BITRATES = ['64k', '96k', '128k', '192k', '256k', '320k'] as const;
export type AudioBitrate = (typeof AUDIO_BITRATES)[number];
export const AUDIO_SAMPLE_RATES = [22050, 44100, 48000, 96000] as const;
export type AudioSampleRate = (typeof AUDIO_SAMPLE_RATES)[number];
export const PIXEL_FORMATS = ['yuv420p', 'yuv422p', 'yuv444p', 'yuv420p10le', 'yuv422p10le'] as const;
export type PixelFormat = (typeof PIXEL_FORMATS)[number];
export type ScaleMode = 'original' | 'pct' | 'fixed';
export type ConvertOutputMode = 'image' | 'audio' | 'video';

let uidCounter = 0;
/** Замена nanoid(8) из окна 0.1; id нужен только для редактирования фильтра в списке. */
export function uid(): string {
	uidCounter = (uidCounter + 1) % 1679616;
	return `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}${uidCounter.toString(36).padStart(4, '0')}`.slice(-12);
}

export interface FilterScale { id: string; type: 'scale'; enabled?: boolean; mode: ScaleMode; widthPct: number; heightPct: number; fixedW: number; fixedH: number; lockAspect: boolean }
export interface FilterCrop { id: string; type: 'crop'; enabled?: boolean; x: number; y: number; w: number; h: number; unit: 'pct' | 'px' }
export interface FilterBlur { id: string; type: 'blur'; enabled?: boolean; sigma: number }
export interface FilterDeinterlace { id: string; type: 'deinterlace'; enabled?: boolean; mode: 'yadif' | 'bwdif' }
export interface FilterEq { id: string; type: 'eq'; enabled?: boolean; brightness: number; contrast: number; saturation: number; gamma: number }
export interface FilterHFlip { id: string; type: 'hflip'; enabled?: boolean }
export interface FilterVFlip { id: string; type: 'vflip'; enabled?: boolean }
export interface FilterFps { id: string; type: 'fps'; enabled?: boolean; value: number; smooth?: boolean }
export interface FilterUnsharp { id: string; type: 'unsharp'; enabled?: boolean; method?: 'unsharp' | 'cas'; lumaAmount: number; lumaSize: number; strength?: number }
export interface FilterDenoise { id: string; type: 'denoise'; enabled?: boolean; method?: 'hqdn3d' | 'fftdnoiz' | 'nlmeans' | 'atadenoise'; strength: number }
export interface FilterPixFmt { id: string; type: 'pixfmt'; enabled?: boolean; value: PixelFormat }
export interface FilterRotate { id: string; type: 'rotate'; enabled?: boolean; angle: 0 | 90 | 180 | 270 }
export interface FilterDeband { id: string; type: 'deband'; enabled?: boolean; strength: number }
export interface FilterCleanup { id: string; type: 'cleanup'; enabled?: boolean; deblock: boolean; chromaNr: boolean }
export interface FilterHue { id: string; type: 'hue'; enabled?: boolean; degrees: number; saturation: number }
export interface FilterCurves { id: string; type: 'curves'; enabled?: boolean; preset: string }
export interface FilterColorMix { id: string; type: 'colormix'; enabled?: boolean; preset: 'grayscale' | 'sepia' | 'swapRB' }
export interface FilterColorBal { id: string; type: 'colorbalance'; enabled?: boolean; rs: number; gs: number; bs: number; rm: number; gm: number; bm: number; rh: number; gh: number; bh: number }
export interface FilterLut3d { id: string; type: 'lut3d'; enabled?: boolean; file: string }
export interface FilterVignette { id: string; type: 'vignette'; enabled?: boolean; amount: number }
export interface FilterOpacity { id: string; type: 'opacity'; enabled?: boolean; alpha: number }
export interface FilterPosition { id: string; type: 'position'; enabled?: boolean; xPct: number; yPct: number }
export interface FilterBgColor { id: string; type: 'bgcolor'; enabled?: boolean; color: string }

export type VideoFilterItem =
	| FilterScale | FilterCrop | FilterBlur | FilterDeinterlace | FilterEq | FilterHFlip | FilterVFlip | FilterFps
	| FilterUnsharp | FilterDenoise | FilterPixFmt | FilterRotate | FilterPosition | FilterBgColor | FilterDeband
	| FilterCleanup | FilterHue | FilterCurves | FilterColorMix | FilterColorBal | FilterLut3d | FilterVignette | FilterOpacity;
export type ImageFilterItem = Exclude<VideoFilterItem, FilterDeinterlace | FilterFps | FilterPixFmt>;
export type VideoFilterType = VideoFilterItem['type'];
export type ImageFilterType = ImageFilterItem['type'];

export const VIDEO_FILTER_LABELS: Record<VideoFilterType, string> = {
	scale: 'Scale / Resize', crop: 'Crop', blur: 'Blur', deinterlace: 'Deinterlace',
	eq: 'Color Eq (brightness / contrast…)', hflip: 'Flip Horizontal', vflip: 'Flip Vertical', fps: 'Force FPS',
	unsharp: 'Sharpen / Unsharp Mask', denoise: 'Denoise', pixfmt: 'Pixel Format', rotate: 'Rotate',
	position: 'Position in Frame (X/Y)', bgcolor: 'Background Color', deband: 'Debanding (sky / gradients)',
	cleanup: 'Compression Cleanup', hue: 'Hue / Saturation', curves: 'Curves (presets)',
	colormix: 'Channel Mixer (b/w · sepia · swap)', colorbalance: 'Color Balance (shadows/mids/highs)',
	lut3d: 'LUT (.cube)', vignette: 'Vignette', opacity: 'Opacity / Transparency (alpha)',
};
export const IMAGE_FILTER_LABELS: Partial<Record<VideoFilterType, string>> = {
	scale: 'Scale / Resize', crop: 'Crop', blur: 'Blur', eq: 'Color Eq (brightness / contrast…)',
	hflip: 'Flip Horizontal', vflip: 'Flip Vertical', unsharp: 'Sharpen / Unsharp Mask', denoise: 'Denoise',
	rotate: 'Rotate', position: 'Position in Frame (X/Y)', hue: 'Hue / Saturation', curves: 'Curves (presets)',
	colormix: 'Channel Mixer (b/w · sepia · swap)', colorbalance: 'Color Balance', lut3d: 'LUT (.cube)',
	vignette: 'Vignette', bgcolor: 'Background Color', opacity: 'Opacity / Transparency (alpha)',
};

export interface FilterLoudnorm { id: string; type: 'loudnorm'; enabled?: boolean; target: number; range: number; tp: number }
export interface FilterVolume { id: string; type: 'volume'; enabled?: boolean; db: number }
export interface FilterHighpass { id: string; type: 'highpass'; enabled?: boolean; freq: number }
export interface FilterLowpass { id: string; type: 'lowpass'; enabled?: boolean; freq: number }
export interface FilterAtempo { id: string; type: 'atempo'; enabled?: boolean; factor: number }
export interface FilterACompressor { id: string; type: 'acompressor'; enabled?: boolean; threshold: number; ratio: number }
export interface FilterALimiter { id: string; type: 'alimiter'; enabled?: boolean; limitDb: number }
export interface FilterAGate { id: string; type: 'agate'; enabled?: boolean; thresholdDb: number }
export interface FilterAfftdn { id: string; type: 'afftdn'; enabled?: boolean; noiseFloor: number }
export interface FilterSpeechNorm { id: string; type: 'speechnorm'; enabled?: boolean; peak: number }
export interface FilterDynAudNorm { id: string; type: 'dynaudnorm'; enabled?: boolean; strength: number }
export interface FilterEqualizer { id: string; type: 'equalizer'; enabled?: boolean; freq: number; gain: number }
export interface FilterRubberband { id: string; type: 'rubberband'; enabled?: boolean; tempo: number; pitch: number }
export type AudioFilterItem = FilterLoudnorm | FilterVolume | FilterHighpass | FilterLowpass | FilterAtempo | FilterACompressor | FilterALimiter | FilterAGate | FilterAfftdn | FilterSpeechNorm | FilterDynAudNorm | FilterEqualizer | FilterRubberband;
export type AudioFilterType = AudioFilterItem['type'];
export const AUDIO_FILTER_LABELS: Record<AudioFilterType, string> = {
	loudnorm: 'Loudness Normalize (LUFS)', volume: 'Volume Adjust (dB)', highpass: 'High-pass Filter',
	lowpass: 'Low-pass Filter', atempo: 'Tempo / Speed', acompressor: 'Compressor', alimiter: 'Limiter',
	agate: 'Noise Gate', afftdn: 'Denoise (FFT)', speechnorm: 'Speech Normalize', dynaudnorm: 'Dynamic Normalize',
	equalizer: 'Equalizer (1-band)', rubberband: 'Pitch / Tempo (rubberband)',
};

export interface FrameSettings { mode: 'original' | 'fixed'; width: number; height: number; lockAspect: boolean }
export interface ImageConvertSettings { quality: number; filters: ImageFilterItem[] }
export interface VideoConvertSettings { enabled: boolean; frame: FrameSettings; codec: VideoCodec; preset: VideoPreset; crf: number; pixFmt?: string; alpha?: boolean; hw?: boolean; hwBitrateMbps?: number; filters: VideoFilterItem[] }
export interface AudioConvertSettings { enabled: boolean; codec: AudioCodec; bitrate: AudioBitrate; sampleRate: AudioSampleRate; channels: number; filters: AudioFilterItem[] }
export interface ConvertSettings { outputExtension: string; image: ImageConvertSettings; video: VideoConvertSettings; audio: AudioConvertSettings; filePath?: string }

export function defaultFrameSettings(): FrameSettings { return { mode: 'original', width: 1920, height: 1080, lockAspect: false }; }
export function defaultVideoConvertSettings(): VideoConvertSettings { return { enabled: true, frame: defaultFrameSettings(), codec: 'h264', preset: 'fast', crf: 23, filters: [] }; }
export function defaultAudioConvertSettings(): AudioConvertSettings { return { enabled: true, codec: 'aac', bitrate: '192k', sampleRate: 48000, channels: 2, filters: [] }; }
export function defaultConvertSettings(): ConvertSettings {
	return { outputExtension: 'mp4', image: { quality: 85, filters: [] }, video: defaultVideoConvertSettings(), audio: defaultAudioConvertSettings() };
}

export function defaultVideoFilter(type: VideoFilterType): VideoFilterItem {
	switch (type) {
		case 'scale': return { id: uid(), type, enabled: true, mode: 'pct', widthPct: 100, heightPct: 100, fixedW: 1920, fixedH: 1080, lockAspect: true };
		case 'crop': return { id: uid(), type, enabled: true, x: 0, y: 0, w: 100, h: 100, unit: 'pct' };
		case 'blur': return { id: uid(), type, enabled: true, sigma: 2 };
		case 'deinterlace': return { id: uid(), type, enabled: true, mode: 'yadif' };
		case 'eq': return { id: uid(), type, enabled: true, brightness: 0, contrast: 1, saturation: 1, gamma: 1 };
		case 'hflip': return { id: uid(), type, enabled: true };
		case 'vflip': return { id: uid(), type, enabled: true };
		case 'fps': return { id: uid(), type, enabled: true, value: 25, smooth: false };
		case 'unsharp': return { id: uid(), type, enabled: true, method: 'cas', lumaAmount: 1.5, lumaSize: 5, strength: 0.4 };
		case 'denoise': return { id: uid(), type, enabled: true, method: 'hqdn3d', strength: 3 };
		case 'pixfmt': return { id: uid(), type, enabled: true, value: 'yuv420p' };
		case 'rotate': return { id: uid(), type, enabled: true, angle: 90 };
		case 'position': return { id: uid(), type, enabled: true, xPct: 50, yPct: 50 };
		case 'bgcolor': return { id: uid(), type, enabled: true, color: '#000000' };
		case 'deband': return { id: uid(), type, enabled: true, strength: 20 };
		case 'cleanup': return { id: uid(), type, enabled: true, deblock: true, chromaNr: false };
		case 'hue': return { id: uid(), type, enabled: true, degrees: 0, saturation: 1 };
		case 'curves': return { id: uid(), type, enabled: true, preset: 'increase_contrast' };
		case 'colormix': return { id: uid(), type, enabled: true, preset: 'grayscale' };
		case 'colorbalance': return { id: uid(), type, enabled: true, rs: 0, gs: 0, bs: 0, rm: 0, gm: 0, bm: 0, rh: 0, gh: 0, bh: 0 };
		case 'lut3d': return { id: uid(), type, enabled: true, file: '' };
		case 'vignette': return { id: uid(), type, enabled: true, amount: 30 };
		case 'opacity': return { id: uid(), type, enabled: true, alpha: 50 };
	}
}

export function defaultAudioFilter(type: AudioFilterType): AudioFilterItem {
	switch (type) {
		case 'loudnorm': return { id: uid(), type, enabled: true, target: -23, range: 11, tp: -1 };
		case 'volume': return { id: uid(), type, enabled: true, db: 0 };
		case 'highpass': return { id: uid(), type, enabled: true, freq: 80 };
		case 'lowpass': return { id: uid(), type, enabled: true, freq: 16000 };
		case 'atempo': return { id: uid(), type, enabled: true, factor: 1 };
		case 'acompressor': return { id: uid(), type, enabled: true, threshold: -18, ratio: 3 };
		case 'alimiter': return { id: uid(), type, enabled: true, limitDb: -1 };
		case 'agate': return { id: uid(), type, enabled: true, thresholdDb: -40 };
		case 'afftdn': return { id: uid(), type, enabled: true, noiseFloor: -25 };
		case 'speechnorm': return { id: uid(), type, enabled: true, peak: 0.95 };
		case 'dynaudnorm': return { id: uid(), type, enabled: true, strength: 50 };
		case 'equalizer': return { id: uid(), type, enabled: true, freq: 1000, gain: 0 };
		case 'rubberband': return { id: uid(), type, enabled: true, tempo: 1, pitch: 1 };
	}
}

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const numberOr = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const boolOr = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;
const oneOf = <T extends string | number>(value: unknown, values: readonly T[], fallback: T): T => values.includes(value as T) ? value as T : fallback;

/** JSON 0.1 / объект 0.2 / частичные настройки → полный объект. */
export function normalizeConvertSettings(raw: unknown): ConvertSettings {
	let parsed = raw;
	if (typeof parsed === 'string') {
		try { parsed = parsed ? JSON.parse(parsed) : null; } catch { parsed = null; }
	}
	const value = object(parsed);
	const defaults = defaultConvertSettings();
	const image = object(value.image);
	const video = object(value.video);
	const audio = object(value.audio);
	const frame = object(video.frame);
	const out: ConvertSettings = {
		outputExtension: typeof value.outputExtension === 'string' && value.outputExtension ? value.outputExtension : defaults.outputExtension,
		image: {
			quality: numberOr(image.quality, defaults.image.quality),
			filters: Array.isArray(image.filters) ? image.filters.filter((f) => f && typeof f === 'object') as ImageFilterItem[] : [],
		},
		video: {
			enabled: boolOr(video.enabled, defaults.video.enabled),
			frame: {
				mode: oneOf(frame.mode, ['original', 'fixed'] as const, defaults.video.frame.mode),
				width: numberOr(frame.width, defaults.video.frame.width),
				height: numberOr(frame.height, defaults.video.frame.height),
				lockAspect: boolOr(frame.lockAspect, defaults.video.frame.lockAspect),
			},
			codec: oneOf(video.codec, VIDEO_CODEC_LIST, defaults.video.codec),
			preset: oneOf(video.preset, VIDEO_PRESETS, defaults.video.preset),
			crf: numberOr(video.crf, defaults.video.crf),
			filters: Array.isArray(video.filters) ? video.filters.filter((f) => f && typeof f === 'object') as VideoFilterItem[] : [],
		},
		audio: {
			enabled: boolOr(audio.enabled, defaults.audio.enabled),
			codec: oneOf(audio.codec, AUDIO_CODEC_LIST, defaults.audio.codec),
			bitrate: oneOf(audio.bitrate, AUDIO_BITRATES, defaults.audio.bitrate),
			sampleRate: oneOf(audio.sampleRate, AUDIO_SAMPLE_RATES, defaults.audio.sampleRate),
			channels: oneOf(audio.channels, [1, 2, 6] as const, defaults.audio.channels as 1 | 2 | 6),
			filters: Array.isArray(audio.filters) ? audio.filters.filter((f) => f && typeof f === 'object') as AudioFilterItem[] : [],
		},
	};
	if (typeof video.pixFmt === 'string') out.video.pixFmt = video.pixFmt;
	if (typeof video.alpha === 'boolean') out.video.alpha = video.alpha;
	if (typeof video.hw === 'boolean') out.video.hw = video.hw;
	if (typeof video.hwBitrateMbps === 'number' && Number.isFinite(video.hwBitrateMbps)) out.video.hwBitrateMbps = video.hwBitrateMbps;
	if (typeof value.filePath === 'string') out.filePath = value.filePath;
	return out;
}

export const AUDIO_CODECS_FOR_EXT: Record<string, readonly AudioCodec[]> = {
	mp3: ['mp3', 'copy'], aac: ['aac', 'copy'], m4a: ['aac', 'copy'], flac: ['flac', 'copy'],
	wav: ['pcm_s16le', 'copy'], opus: ['opus', 'copy'], ogg: ['opus', 'flac', 'copy'],
};
export const DEFAULT_AUDIO_CODEC_FOR_EXT: Record<string, AudioCodec> = {
	mp3: 'mp3', aac: 'aac', m4a: 'aac', flac: 'flac', wav: 'pcm_s16le', opus: 'opus', ogg: 'opus',
};
