// Формат результата и аппаратно-зависимые решения convertFile_v2 — чистые функции.
// outputExtension живёт только внутри объекта окна; NODE_WIN читает его через typeFrom window.

import type { FrameSpec, MediaInfo, PluginWindowHost } from '../../kit/plugin/contract';
import type { PreviewCellState } from '../../kit/plugin/previewQueue';
import type { PreviewState } from './previewState';
import { defaultVideoCodec, videoCodecsForContainer } from '../../kit/media/ffmpegCaps';
import { frameInputsOf, type FrameTarget } from '../../kit/media/windowMedia';
import { pickHwEncoder, type HwCaps } from '../../kit/media/hwEncode';
import { buildPreviewFilterString, outputModeForExtension, resolveOriginalFrame } from './graph';
import {
	AUDIO_CODECS_FOR_EXT,
	AUDIO_CODEC_LIST,
	DEFAULT_AUDIO_CODEC_FOR_EXT,
	FALLBACK_IMAGE_FORMATS,
	FALLBACK_VIDEO_CONTAINERS,
	type ConvertOutputMode,
	type ConvertSettings,
} from './settings';

export const CONVERT_PORT = 'convertSettings';
export const CONVERT_MEDIA_EXTENSIONS = ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mts', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tiff', 'mp3', 'wav', 'aac', 'flac'];

export function convertExtensionGroups(kinds: Readonly<Record<string, readonly string[]>>): { key: ConvertOutputMode; extensions: string[] }[] {
	const video = kinds.video ?? FALLBACK_VIDEO_CONTAINERS;
	const audio = kinds.audio ?? [];
	const image = kinds.image ?? FALLBACK_IMAGE_FORMATS;
	const groups: { key: ConvertOutputMode; extensions: string[] }[] = [
		{ key: 'video', extensions: video.filter((ext) => !['ts', 'm2v', 'm4v'].includes(ext)) },
		{ key: 'audio', extensions: [...audio] },
		{ key: 'image', extensions: image.filter((ext) => !['tga', 'pdf', 'pgf'].includes(ext)) },
	];
	return groups.filter((group) => group.extensions.length > 0);
}

/** Смена формата сохраняет совместимые кодеки и исправляет несовместимые, как ConvertPanel 0.1. */
export function convertSettingsForExtension(settings: ConvertSettings, extension: string): ConvertSettings {
	const ext = extension.toLowerCase().replace(/^\.+/, '');
	const videoOptions = videoCodecsForContainer(ext);
	const audioOptions = AUDIO_CODECS_FOR_EXT[ext] ?? AUDIO_CODEC_LIST;
	return {
		...settings,
		outputExtension: ext,
		video: videoOptions.includes(settings.video.codec) ? settings.video : { ...settings.video, codec: defaultVideoCodec(ext) },
		audio: audioOptions.includes(settings.audio.codec) ? settings.audio : { ...settings.audio, codec: DEFAULT_AUDIO_CODEC_FOR_EXT[ext] ?? 'aac' },
	};
}

export async function pickConvertLut(host: Pick<PluginWindowHost, 'media'>): Promise<string | null> {
	const picked = await host.media.pick({ multiple: false, extensions: ['cube', '3dl'] });
	return picked[0]?.path ?? null;
}

export function convertCellCount(duration: number): number {
	return duration > 0 ? Math.min(600, Math.max(20, Math.round(duration * 4))) : 1;
}

/**
 * Точный кадр тем же графом, что рендер. target — порт входа либо { path } ручного файла;
 * для картинки и «original» кадра размер берётся из сведений о входе (по умолчанию 16:9).
 */
export function convertFrameSpec(settings: ConvertSettings, mode: ConvertOutputMode, info: Pick<MediaInfo, 'width' | 'height'>, time: number, target: FrameTarget | null): FrameSpec {
	const resolved = resolveOriginalFrame(settings, mode, info);
	return {
		inputs: frameInputsOf(target, time),
		filterGraph: buildPreviewFilterString(resolved, mode),
		complex: false,
		time,
		maxDim: null,
	};
}

/** Оригинал кадр-в-кадр для Compare: тот же вход и декодер, пустой граф. */
export function convertOriginalFrameSpec(target: FrameTarget | null, time: number): FrameSpec {
	return { inputs: frameInputsOf(target, time), filterGraph: '', complex: false, time, maxDim: null };
}

/** Кеш кадров зависит от файла, режима, настроек и размера входа (original-кадр берётся из него). */
export function convertGraphKey(sourceKey: string, settings: ConvertSettings, mode: ConvertOutputMode, width: number, height: number): string {
	return JSON.stringify([sourceKey, mode, width, height, settings]);
}

export function convertLegacyCellStates(states: Readonly<Record<number, PreviewCellState>>): Record<number, PreviewState> {
	const out: Record<number, PreviewState> = {};
	for (const [rawIndex, state] of Object.entries(states)) {
		const index = Number(rawIndex);
		if (!Number.isInteger(index) || index < 0) continue;
		if (state === 'ready') out[index] = 'cached';
		else if (state === 'loading' || state === 'error') out[index] = 'approx';
	}
	return out;
}

/** Тот же выбор, что исполнение: alpha и не-yuv420p явно уходят на CPU. */
export function convertHardwareEncoder(settings: ConvertSettings, caps: HwCaps | null) {
	const video = settings.video;
	if (!video.hw || (video.pixFmt && video.pixFmt !== 'yuv420p')) return null;
	return pickHwEncoder(video.codec, Boolean(video.alpha), caps);
}
