// Чистый ffmpeg-граф overlayAndOffset 0.2. Им пользуются run.js и окно (точный кадр);
// сборщик выдаёт тот же модуль как graph.js для общего построителя превью хозяина.
// Никаких импортов из программы, Node, fs или React.

import type { MediaInfo, RunParams } from '../../kit/plugin/contract';
import { buildEncodeArgs, encodeExt, parseEncodeSettings } from '../../kit/media/ffmpegCaps';
import type { HwCaps } from '../../kit/media/hwEncode';
import { normalizeOverlaySettings, placeOnAxis, type BgFit, type OverlayFormatSettings, type OverlaySettings } from './settings';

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

/** Почти квадратный кадр — разница сторон не больше этой доли большей стороны — считается квадратом. */
export const SQUARE_TOLERANCE = 0.05;

/**
 * Формат по кадру фона. Почти квадрат (1080×1060, 1080×1100) — `square`: у 0.1 он уходил в
 * landscape/portrait, и шаблон 1920×1080 или 1080×1920 сплющивал слой почти вдвое.
 */
export function getOverlayFormatType(width: number, height: number): 'landscape' | 'portrait' | 'square' {
	if (Math.abs(width - height) <= SQUARE_TOLERANCE * Math.max(width, height)) return 'square';
	return width > height ? 'landscape' : 'portrait';
}

const even = (v: number): number => Math.max(2, Math.floor(v / 2) * 2);

export interface BackgroundFit {
	/** Размер фона после подгонки — по нему ставится слой; это и размер результата. */
	width: number;
	height: number;
	/** Фильтр обрезки фона или '' — фон как есть. */
	crop: string;
}

/**
 * `crop`: фон обрезается по центру до пропорций формата. Сторона выбирается сама и это всегда
 * наименьшая потеря: фон шире формата — режутся бока, уже — верх и низ. Стороны чётные (yuv420p).
 */
export function fitBackground(fmt: Pick<OverlayFormatSettings, 'bgWidth' | 'bgHeight'>, bg: { width: number; height: number }, bgFit: BgFit | undefined): BackgroundFit {
	const W = bg.width;
	const H = bg.height;
	if (bgFit !== 'crop' || !(fmt.bgWidth > 0) || !(fmt.bgHeight > 0) || !(W > 0) || !(H > 0)) return { width: W, height: H, crop: '' };
	const target = fmt.bgWidth / fmt.bgHeight;
	const cw = W / H > target ? even(H * target) : W;
	const ch = W / H < target ? even(W / target) : H;
	if (W - cw < 2 && H - ch < 2) return { width: W, height: H, crop: '' };
	return { width: cw, height: ch, crop: `crop=${cw}:${ch}:${Math.floor((W - cw) / 2)}:${Math.floor((H - ch) / 2)}` };
}

/** Видео-граф — перенос buildOverlayGraph 0.1; отличие — поворот (прозрачные углы, вокруг центра). */
export function buildOverlayGraph(p: OverlayGraphParams): OverlayGraph {
	const { overlaySettings, bgDims, fgPixFmt, offsetBG } = p;
	const fmt = overlaySettings[getOverlayFormatType(bgDims.width, bgDims.height)];
	const fit = fitBackground(fmt, bgDims, overlaySettings.bgFit);
	const bgW = fit.width;
	const bgH = fit.height;
	const scaleFactorX = bgW / fmt.bgWidth;
	const scaleFactorY = bgH / fmt.bgHeight;
	let fgW = Math.round(fmt.scaleW * scaleFactorX);
	let fgH = Math.round(fmt.scaleH * scaleFactorY);
	let fgX = Math.round(fmt.posX * scaleFactorX);
	let fgY = Math.round(fmt.posY * scaleFactorY);
	// Пропорции фона другие — слой без искажения: один масштаб (сторона, что влезает целиком) и
	// привязка к краю или центру по каждой оси. При тех же пропорциях — те же числа, что выше.
	const uniform = overlaySettings.bgFit === 'crop' || overlaySettings.keepFgAspect === true;
	if (uniform && Math.abs(scaleFactorX - scaleFactorY) > 1e-9) {
		const k = Math.min(scaleFactorX, scaleFactorY);
		fgW = Math.round(fmt.scaleW * k);
		fgH = Math.round(fmt.scaleH * k);
		fgX = Math.round(placeOnAxis(fmt.posX, fmt.scaleW, fmt.bgWidth, bgW, fmt.scaleW * k, k));
		fgY = Math.round(placeOnAxis(fmt.posY, fmt.scaleH, fmt.bgHeight, bgH, fmt.scaleH * k, k));
	}
	// Обрезанный фон идёт в граф своей меткой; без обрезки — прежний `[0:v]`.
	const bgPrep = fit.crop ? `[0:v]${fit.crop}[bgfit];` : '';
	const bgIn = fit.crop ? '[bgfit]' : '[0:v]';
	const fgScaleFilter = `scale=${fgW}:${fgH}`;
	// Поворот: углы рамки, которые не закрывает повёрнутый слой, — прозрачные (`c=none`, слой уже
	// rgba), а не чёрные. Рамка после поворота больше слоя, поэтому её левый верхний угол сдвигаем
	// на половину прироста (`overlay_w/h` — размеры уже повёрнутого слоя): слой вращается вокруг
	// своего центра — как в окне настроек. У 0.1 угол рамки стоял в posX/posY, и слой уезжал.
	let rotateFilter = '';
	let rotShift = (x: number, y: number) => `${x}:${y}`;
	if (fmt.rotation !== 0) {
		const rotRad = (fmt.rotation * Math.PI) / 180;
		rotateFilter = `,rotate=${rotRad.toFixed(6)}:ow='rotw(${rotRad.toFixed(6)})':oh='roth(${rotRad.toFixed(6)})':c=none`;
		rotShift = (x, y) => `x='${x}-(overlay_w-${fgW})/2':y='${y}-(overlay_h-${fgH})/2'`;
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
			bgPrep +
			`${bgIn}crop=w=${croppedW}:h=${croppedH}:x=${cropX}:y=${cropY},` +
			`pad=w=${bgW}:h=${bgH}:x=${padX}:y=${padY}:color=black[bg];` +
			`[1:v]${fgColorFilter}${fgScaleFilter}${rotateFilter}[fg];` +
			`[bg][fg]overlay=${rotShift(fgX + padX, fgY + padY)},format=yuv420p[v]`;
	} else {
		videoFilter = `${bgPrep}[1:v]${fgColorFilter}${fgScaleFilter}${rotateFilter}[fg];${bgIn}[fg]overlay=${rotShift(fgX, fgY)},format=yuv420p[v]`;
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
