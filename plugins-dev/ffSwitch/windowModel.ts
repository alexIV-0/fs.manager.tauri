// Чистые операции окна ffSwitch: ручные и подключённые медиа, точный frame spec и
// геометрия render-bar. Нет React/DOM/IPC: те же функции проверяются на моках без
// запуска медиа и GPU. Пути для сохранения и project-relative разрезание отдаёт только
// хозяин (WindowMedia.storedPath / media.resolve) — окно проектной папки не знает.

import type { FrameSpec, MediaInfo, PluginWindowHost, WindowMedia } from '../../kit/plugin/contract';
import type { PreviewCellState } from '../../kit/plugin/previewQueue';
import { pickWindowMedia, resolveWindowMedia } from '../../kit/media/windowMedia';
import { bgBlurRadius, type FfSwitchGraph } from './graph';
import type { VideoAdjustSettings } from './settings';

export const FG_PORT = 'inputFG';
export const BG_PORT = 'inputBG';
/** Прежний фильтр выбора VideoAdjustPanel 0.1 — видео и картинки. */
export const FF_SWITCH_MEDIA_EXTENSIONS = ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mts', 'png', 'jpg', 'jpeg', 'gif', 'webp'];
export type ManualSlot = 'fg' | 'bg';

type MediaHost = Pick<PluginWindowHost, 'media'>;
type PreviewHost = Pick<PluginWindowHost, 'media' | 'inputUrl' | 'probe'>;

async function settle<T>(promise: Promise<T>): Promise<T | null> {
	try {
		return await promise;
	} catch {
		return null;
	}
}

/** Для <video> нужен URL самого файла, а не постер mediaPreview. */
export async function withRealMediaUrl(host: MediaHost, media: WindowMedia | null): Promise<WindowMedia | null> {
	if (!media) return null;
	return media.url ? media : { ...media, url: await host.media.url(media.path) };
}

/**
 * Сохранённые 0.1 fg/bgFilePath (project-relative внутри проекта, иначе абсолютный)
 * разрешает хозяин через media.resolve. Файла нет или хозяин не умеет — null, как пропуск 0.1.
 */
export async function resolveSavedPreviewMedia(
	host: MediaHost,
	settings: VideoAdjustSettings,
): Promise<{ fg: WindowMedia | null; bg: WindowMedia | null }> {
	const resolve = async (path?: string): Promise<WindowMedia | null> => (path ? settle(resolveWindowMedia(host, path)) : null);
	const [fg, bg] = await Promise.all([resolve(settings.fgFilePath), resolve(settings.bgFilePath)]);
	return { fg, bg };
}

export type PickedPreviewMedia = { settings: VideoAdjustSettings; media: WindowMedia };

/**
 * Ручной выбор сохраняется как toStoredPath 0.1: storedPath хозяина (внутри проекта —
 * относительный), а если хозяин его не дал — абсолютный путь.
 */
export function withStoredPreviewPath(settings: VideoAdjustSettings, slot: ManualSlot, media: WindowMedia): VideoAdjustSettings {
	return { ...settings, [slot === 'fg' ? 'fgFilePath' : 'bgFilePath']: media.storedPath || media.path };
}

export async function pickPreviewMedia(host: MediaHost, settings: VideoAdjustSettings, slot: ManualSlot): Promise<PickedPreviewMedia | null> {
	const media = await pickWindowMedia(host, [...FF_SWITCH_MEDIA_EXTENSIONS]);
	return media ? { settings: withStoredPreviewPath(settings, slot, media), media } : null;
}

/**
 * Ручной файл показывается, только когда он выбран в этом сеансе или входа нет:
 * как useUpstreamPreview 0.1 — результат ноды на входе выигрывает у сохранённого файла,
 * а ручной выбор перекрывает вход до закрытия окна. Настройки вход не пишет.
 */
export function manualPreviewActive(manual: WindowMedia | null, manualChosen: boolean, connected: boolean): boolean {
	return !!manual && (manualChosen || !connected);
}

export interface SlotMedia {
	/** Исходный файл входа с URL для <video>/<img>; null — хозяин не отдал ничего. */
	media: WindowMedia | null;
	info: MediaInfo | null;
	/** URL дал не файл, а постер inputUrl: чем его читать, неизвестно — годятся оба элемента. */
	fallback: boolean;
}

/**
 * Подключённый вход: исходный медиафайл через media.input (реальное видео, тем же файлом
 * рендерит host.frame). inputUrl — только постер-fallback, когда файл не отдал URL.
 */
export async function loadConnectedPreviewMedia(host: PreviewHost, port: string): Promise<SlotMedia> {
	const [file, poster, info] = await Promise.all([settle(host.media.input(port)), settle(host.inputUrl(port)), settle(host.probe(port))]);
	const media = await withRealMediaUrl(host, file);
	if (media?.url) return { media, info, fallback: false };
	if (!poster) return { media: null, info, fallback: false };
	return { media: { path: file?.path ?? port, name: file?.name ?? port, url: poster }, info, fallback: true };
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm', 'mts', 'm2ts', 'mpg', 'mpeg']);

/**
 * Чем читать слот: <video> или <img>. Тип порта точнее расширения; у постер-fallback
 * (вход без URL файла) пути нет → unknown, читают оба элемента. Лишний <img> с URL видео
 * не ошибался бы в консоли, а скачивал бы целый файл.
 */
export function previewMediaKind(media: WindowMedia | null, portType?: string): 'video' | 'image' | 'unknown' {
	if (portType === 'image') return 'image';
	if (portType === 'video') return 'video';
	const name = media?.path ?? media?.name ?? '';
	const dot = name.lastIndexOf('.');
	const extension = dot > name.lastIndexOf('/') && dot > name.lastIndexOf('\\') ? name.slice(dot + 1).toLowerCase() : '';
	if (IMAGE_EXTENSIONS.has(extension)) return 'image';
	if (VIDEO_EXTENSIONS.has(extension)) return 'video';
	return 'unknown';
}

/**
 * Подсказка типа для previewMediaKind: тип порта верен только для самого входа. Ручной файл
 * выбирают независимо от входа (PNG при видео-входе), а постер-fallback может оказаться
 * чем угодно — там остаётся расширение пути.
 */
export function previewMediaHint(manualActive: boolean, slot: SlotMedia, portType?: string): string | undefined {
	if (manualActive || slot.fallback) return undefined;
	return portType;
}

/** Источник слота точного кадра: подключённый порт либо явный файл ручного превью. */
export type SlotSource = { port: string; path?: never } | { path: string; port?: never };
export type SlotSources = { fg: SlotSource | null; bg: SlotSource | null };

/** Активные ручные слоты (null — ручного файла нет) → источники кадра; порт не подменяет файл. */
export function previewSlotSources(fgManual: WindowMedia | null, bgManual: WindowMedia | null, fgConnected: boolean, bgConnected: boolean): SlotSources {
	return {
		fg: fgManual ? { path: fgManual.path } : fgConnected ? { port: FG_PORT } : null,
		bg: bgManual ? { path: bgManual.path } : bgConnected ? { port: BG_PORT } : null,
	};
}

/** Перенос buildSpec 0.1: без FG кадра нет; BG = FG при useFgAsBg, иначе отдельный источник. */
export function buildFfSwitchFrameSpec(settings: VideoAdjustSettings, graph: FfSwitchGraph, time: number, sources: SlotSources): FrameSpec | null {
	const fg = sources.fg;
	if (!fg) return null;
	const inputs: FrameSpec['inputs'] = Array.from({ length: graph.fgInputCount }, () => ({ ...fg, seek: time }));
	if (graph.hasBgInput) {
		const bg = settings.useFgAsBg ? fg : sources.bg;
		if (!bg) return null;
		inputs.push({ ...bg, seek: time });
	}
	return { inputs, filterGraph: graph.filterComplex, complex: true, outLabel: graph.outLabel, time, maxDim: null };
}

export interface PreviewFrameLayout {
	width: number;
	height: number;
	isPortrait: boolean;
	/** BG: плитка за плиткой (cover → boxblur → eq → hFlip), как отдельные ветки графа. */
	bg: {
		copies: number;
		/** Радиус ffmpeg boxblur: дробная часть отброшена. */
		blurRadius: number;
		/** Во сколько раз уменьшен буфер плитки под блюром (1 — полный размер). */
		shrink: number;
		cells: { x: number; y: number; width: number; height: number; bufferWidth: number; bufferHeight: number }[];
	} | null;
	/** FG: space-evenly с fitPercent; clip — что видно, render — весь масштабированный кадр. */
	fg: {
		copies: number;
		slots: { clipLeft: number; clipTop: number; clipWidth: number; clipHeight: number; renderLeft: number; renderTop: number; renderWidth: number; renderHeight: number }[];
	} | null;
}

/**
 * Геометрия live-canvas — перенос VideoAdjustPreview.draw 0.1 без пикселей: те же формулы,
 * что и в buildFfSwitchGraph (BG-плитки cover → crop, FG space-evenly с fitPercent), только
 * без округления размеров до целых — превью показывает субпиксель, рендер округляет.
 */
export function previewFrameLayout(
	finalFormat: [number, number],
	settings: VideoAdjustSettings,
	sources: { bg: { w: number; h: number } | null; fg: { w: number; h: number } | null },
): PreviewFrameLayout {
	const [finalW, finalH] = finalFormat;
	const isPortrait = finalH >= finalW;

	const bg = sources.bg
		? (() => {
				const copies = Math.max(1, settings.bg.copies);
				const blurRadius = bgBlurRadius(settings.bg.adjust.blur);
				const width = isPortrait ? finalW : Math.round(finalW / copies);
				const height = isPortrait ? Math.round(finalH / copies) : finalH;
				// Размытый фон считается в уменьшенном буфере (k ≈ radius/4): радиус масштабируется
				// вместе с ней; без блюра уменьшать нельзя — фон резкий, и это было бы видно.
				const shrink = blurRadius >= 1 ? Math.max(2, Math.min(8, Math.floor(blurRadius / 4))) : 1;
				const bufferWidth = Math.max(1, Math.round(width / shrink));
				const bufferHeight = Math.max(1, Math.round(height / shrink));
				return {
					copies,
					blurRadius,
					shrink,
					cells: Array.from({ length: copies }, (_, index) => ({
						x: isPortrait ? 0 : index * width,
						y: isPortrait ? index * height : 0,
						width,
						height,
						bufferWidth,
						bufferHeight,
					})),
				};
			})()
		: null;

	const fg = sources.fg
		? (() => {
				const copies = Math.max(1, settings.fg.copies);
				const fitPercent = Math.min(100, Math.max(0, settings.fg.fitPercent)) / 100;
				const areaWidth = isPortrait ? finalW : finalW / copies;
				const areaHeight = isPortrait ? finalH / copies : finalH;
				const scaleFit = Math.min(areaWidth / sources.fg.w, areaHeight / sources.fg.h);
				const scaleFill = Math.max(areaWidth / sources.fg.w, areaHeight / sources.fg.h);
				const scale = scaleFit + (scaleFill - scaleFit) * fitPercent;
				const renderWidth = sources.fg.w * scale;
				const renderHeight = sources.fg.h * scale;
				const clipWidth = Math.min(renderWidth, areaWidth);
				const clipHeight = Math.min(renderHeight, areaHeight);
				const totalWidth = isPortrait ? clipWidth : copies * clipWidth;
				const totalHeight = isPortrait ? copies * clipHeight : clipHeight;
				const gapX = isPortrait ? (finalW - clipWidth) / 2 : (finalW - totalWidth) / (copies + 1);
				const gapY = isPortrait ? (finalH - totalHeight) / (copies + 1) : (finalH - clipHeight) / 2;
				return {
					copies,
					slots: Array.from({ length: copies }, (_, index) => {
						const clipLeft = Math.round(isPortrait ? gapX : gapX + index * (clipWidth + gapX));
						const clipTop = Math.round(isPortrait ? gapY + index * (clipHeight + gapY) : gapY);
						return {
							clipLeft,
							clipTop,
							clipWidth,
							clipHeight,
							renderLeft: clipLeft - (renderWidth - clipWidth) / 2,
							renderTop: clipTop - (renderHeight - clipHeight) / 2,
							renderWidth,
							renderHeight,
						};
					}),
				};
			})()
		: null;

	return { width: finalW, height: finalH, isPortrait, bg, fg };
}

export function previewCellCount(duration: number): number {
	return duration > 0 ? Math.min(600, Math.max(20, Math.round(duration * 4))) : 1;
}

export interface PreviewSegment { start: number; end: number; state: PreviewCellState }

/** Соседние ячейки одного состояния сливаются в полосы, как в прежнем render-bar; idle — голая дорожка. */
export function mergePreviewCells(states: Readonly<Record<number, PreviewCellState>>, duration: number, cellCount: number): PreviewSegment[] {
	const cells = Object.keys(states)
		.map(Number)
		.filter((index) => Number.isFinite(index) && index >= 0 && index < cellCount && states[index] !== 'idle')
		.sort((a, b) => a - b);
	const runs: { start: number; end: number; state: PreviewCellState }[] = [];
	for (const index of cells) {
		const state = states[index];
		const last = runs[runs.length - 1];
		if (last && last.state === state && last.end === index) last.end = index + 1;
		else runs.push({ start: index, end: index + 1, state });
	}
	const width = cellCount > 0 ? duration / cellCount : 0;
	return runs.map((run) => ({ start: run.start * width, end: run.end * width, state: run.state }));
}

export function formatPreviewTime(seconds: number): string {
	const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
	return `${Math.floor(safe / 60)}:${Math.floor(safe % 60).toString().padStart(2, '0')}`;
}
