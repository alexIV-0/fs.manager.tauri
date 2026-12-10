// Чистая логика окна overlayAndOffset 0.2: попадание мышью, перетаскивание/размер/поворот
// слоя FG (перенос OverlayCanvas 0.1), пресеты положения, подгонка под файл, кадр превью.
// Без React и DOM — проверяется в Node.

import type { FrameSpec, PortType } from '../../kit/plugin/contract';
import { frameInputsOf, type FrameTarget } from '../../kit/media/windowMedia';
import { extName } from '../../kit/utils/fileName';
import { buildOverlayGraph } from './graph';
import type { OverlayFormatSettings, OverlaySettings, VideoFormat } from './settings';

export const FORMATS: VideoFormat[] = ['landscape', 'portrait', 'square'];

/** Размер квадратика ручки изменения размера (px холста) — как 0.1. */
export const HANDLE_SIZE = 8;
/** Расстояние от верхнего края слоя до ручки поворота (px холста) — как 0.1. */
export const ROTATION_HANDLE_DIST = 28;

const round2 = (value: number): number => parseFloat(value.toFixed(2));

export type ViewTransformLike = { scale: number; offsetX: number; offsetY: number };

export type OverlayHit =
	| 'none'
	| 'drag'
	| 'resize_nw'
	| 'resize_n'
	| 'resize_ne'
	| 'resize_e'
	| 'resize_se'
	| 'resize_s'
	| 'resize_sw'
	| 'resize_w'
	| 'rotate';

/** Слой FG в координатах холста (без поворота). */
export function fgCanvasRect(s: OverlayFormatSettings, t: ViewTransformLike) {
	const fx = s.posX * t.scale + t.offsetX;
	const fy = s.posY * t.scale + t.offsetY;
	const fw = s.scaleW * t.scale;
	const fh = s.scaleH * t.scale;
	return { fx, fy, fw, fh, cx: fx + fw / 2, cy: fy + fh / 2 };
}

/** Точки восьми ручек по кругу от левого верхнего угла — порядок как в 0.1. */
export function handlePoints(fx: number, fy: number, fw: number, fh: number): [Exclude<OverlayHit, 'none' | 'drag' | 'rotate'>, number, number][] {
	return [
		['resize_nw', fx, fy],
		['resize_n', fx + fw / 2, fy],
		['resize_ne', fx + fw, fy],
		['resize_e', fx + fw, fy + fh / 2],
		['resize_se', fx + fw, fy + fh],
		['resize_s', fx + fw / 2, fy + fh],
		['resize_sw', fx, fy + fh],
		['resize_w', fx, fy + fh / 2],
	];
}

/** Центр ручки поворота: над верхней серединой слоя, с учётом поворота. */
export function rotationHandle(s: OverlayFormatSettings, t: ViewTransformLike) {
	const { cx, cy, fh } = fgCanvasRect(s, t);
	const r = (s.rotation * Math.PI) / 180;
	return {
		topX: cx + (fh / 2) * Math.sin(r),
		topY: cy - (fh / 2) * Math.cos(r),
		x: cx + (fh / 2 + ROTATION_HANDLE_DIST) * Math.sin(r),
		y: cy - (fh / 2 + ROTATION_HANDLE_DIST) * Math.cos(r),
	};
}

/** Что под курсором: ручка поворота, ручки размера, слой — в локальных осях повёрнутого слоя. */
export function hitTest(mx: number, my: number, s: OverlayFormatSettings, t: ViewTransformLike): OverlayHit {
	const rot = rotationHandle(s, t);
	if (Math.hypot(mx - rot.x, my - rot.y) < 10) return 'rotate';
	const { fx, fy, fw, fh, cx, cy } = fgCanvasRect(s, t);
	const r = (-s.rotation * Math.PI) / 180;
	const dx = mx - cx;
	const dy = my - cy;
	const lx = dx * Math.cos(r) - dy * Math.sin(r) + cx;
	const ly = dx * Math.sin(r) + dy * Math.cos(r) + cy;
	const hit = Math.max(HANDLE_SIZE / 2 + 3, 8);
	for (const [type, hx, hy] of handlePoints(fx, fy, fw, fh)) {
		if (Math.abs(lx - hx) <= hit && Math.abs(ly - hy) <= hit) return type;
	}
	if (lx >= fx && lx <= fx + fw && ly >= fy && ly <= fy + fh) return 'drag';
	return 'none';
}

export function cursorFor(hit: OverlayHit, dragging = false): string {
	switch (hit) {
		case 'drag':
			return dragging ? 'grabbing' : 'grab';
		case 'rotate':
			return 'crosshair';
		case 'resize_nw':
		case 'resize_se':
			return 'nwse-resize';
		case 'resize_ne':
		case 'resize_sw':
			return 'nesw-resize';
		case 'resize_n':
		case 'resize_s':
			return 'ns-resize';
		case 'resize_e':
		case 'resize_w':
			return 'ew-resize';
		default:
			return 'default';
	}
}

export interface OverlayInteraction {
	type: Exclude<OverlayHit, 'none'>;
	startMX: number;
	startMY: number;
	start: OverlayFormatSettings;
	centerCX: number;
	centerCY: number;
	startAspectRatio: number;
}

export function beginInteraction(type: Exclude<OverlayHit, 'none'>, mx: number, my: number, s: OverlayFormatSettings, t: ViewTransformLike): OverlayInteraction {
	const { cx, cy } = fgCanvasRect(s, t);
	return { type, startMX: mx, startMY: my, start: { ...s }, centerCX: cx, centerCY: cy, startAspectRatio: s.scaleW / Math.max(0.001, s.scaleH) };
}

/** Угол в (-180, 180]: ползунок поворота держит этот диапазон. */
export function normalizeAngle(deg: number): number {
	let a = deg % 360;
	if (a > 180) a -= 360;
	if (a <= -180) a += 360;
	return a;
}

/**
 * Новое значение формата по ходу перетаскивания. `shift` при перемещении слоя оставляет
 * движение по одной оси — той, вдоль которой смещение от начала больше (ось меняется по ходу).
 */
export function applyInteraction(
	inter: OverlayInteraction,
	mx: number,
	my: number,
	current: OverlayFormatSettings,
	scale: number,
	opts: { lockAspect: boolean; shift: boolean },
): OverlayFormatSettings {
	let dx = mx - inter.startMX;
	let dy = my - inter.startMY;
	const s0 = inter.start;

	if (inter.type === 'drag') {
		if (opts.shift) {
			if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
			else dx = 0;
		}
		return { ...current, posX: round2(s0.posX + dx / scale), posY: round2(s0.posY + dy / scale) };
	}

	if (inter.type === 'rotate') {
		const startAngle = Math.atan2(inter.startMY - inter.centerCY, inter.startMX - inter.centerCX);
		const angle = Math.atan2(my - inter.centerCY, mx - inter.centerCX);
		return { ...current, rotation: round2(normalizeAngle(s0.rotation + ((angle - startAngle) * 180) / Math.PI)) };
	}

	// Размер: дельту холста проецируем на локальные оси повёрнутого слоя.
	const r = (s0.rotation * Math.PI) / 180;
	const localDX = (dx * Math.cos(r) + dy * Math.sin(r)) / scale;
	const localDY = (-dx * Math.sin(r) + dy * Math.cos(r)) / scale;
	const { posX: startPosX, posY: startPosY, scaleW: startW, scaleH: startH } = s0;
	let posX = startPosX;
	let posY = startPosY;
	let w = startW;
	let h = startH;
	const lock = opts.lockAspect;
	const ratio = inter.startAspectRatio;

	switch (inter.type) {
		case 'resize_se':
			w = Math.max(1, startW + localDX);
			h = lock ? Math.max(1, w / ratio) : Math.max(1, startH + localDY);
			break;
		case 'resize_nw':
			w = Math.max(1, startW - localDX);
			if (lock) {
				h = Math.max(1, w / ratio);
				posX = startPosX + startW - w;
				posY = startPosY + startH - h;
			} else {
				posX = startPosX + localDX;
				posY = startPosY + localDY;
				h = Math.max(1, startH - localDY);
			}
			break;
		case 'resize_ne':
			w = Math.max(1, startW + localDX);
			if (lock) {
				h = Math.max(1, w / ratio);
				posY = startPosY + startH - h;
			} else {
				posY = startPosY + localDY;
				h = Math.max(1, startH - localDY);
			}
			break;
		case 'resize_sw':
			w = Math.max(1, startW - localDX);
			if (lock) {
				h = Math.max(1, w / ratio);
				posX = startPosX + startW - w;
			} else {
				posX = startPosX + localDX;
				h = Math.max(1, startH + localDY);
			}
			break;
		case 'resize_n':
			h = Math.max(1, startH - localDY);
			posY = startPosY + startH - h;
			if (lock) {
				w = Math.max(1, h * ratio);
				posX = startPosX - (w - startW) / 2;
			}
			break;
		case 'resize_s':
			h = Math.max(1, startH + localDY);
			if (lock) {
				w = Math.max(1, h * ratio);
				posX = startPosX - (w - startW) / 2;
			}
			break;
		case 'resize_e':
			w = Math.max(1, startW + localDX);
			if (lock) {
				h = Math.max(1, w / ratio);
				posY = startPosY - (h - startH) / 2;
			}
			break;
		case 'resize_w':
			w = Math.max(1, startW - localDX);
			if (lock) {
				h = Math.max(1, w / ratio);
				posX = startPosX + startW - w;
				posY = startPosY - (h - startH) / 2;
			} else {
				posX = startPosX + localDX;
			}
			break;
	}
	return { ...current, posX: round2(posX), posY: round2(posY), scaleW: Math.max(1, Math.round(w)), scaleH: Math.max(1, Math.round(h)) };
}

// ── Пресеты положения 3×3 ────────────────────────────────────────────────────

export const PRESETS = [
	['tl', '↖'], ['tc', '↑'], ['tr', '↗'],
	['ml', '←'], ['cc', '+'], ['mr', '→'],
	['bl', '↙'], ['bc', '↓'], ['br', '↘'],
] as const;

export type PresetId = (typeof PRESETS)[number][0];

/** Название точки пресета — для подсказки кнопки. */
export const PRESET_NAMES: Record<PresetId, { ru: string; en: string }> = {
	tl: { ru: 'Левый верхний угол', en: 'Top left' },
	tc: { ru: 'Сверху по центру', en: 'Top center' },
	tr: { ru: 'Правый верхний угол', en: 'Top right' },
	ml: { ru: 'Слева по центру', en: 'Middle left' },
	cc: { ru: 'По центру', en: 'Center' },
	mr: { ru: 'Справа по центру', en: 'Middle right' },
	bl: { ru: 'Левый нижний угол', en: 'Bottom left' },
	bc: { ru: 'Снизу по центру', en: 'Bottom center' },
	br: { ru: 'Правый нижний угол', en: 'Bottom right' },
};

function presetPosition(id: PresetId, s: OverlayFormatSettings): [number, number] {
	const x = id.endsWith('l') ? 0 : id.endsWith('r') ? s.bgWidth - s.scaleW : (s.bgWidth - s.scaleW) / 2;
	const y = id.startsWith('t') ? 0 : id.startsWith('b') ? s.bgHeight - s.scaleH : (s.bgHeight - s.scaleH) / 2;
	return [x, y];
}

export function applyPreset(id: PresetId, s: OverlayFormatSettings): OverlayFormatSettings {
	const [x, y] = presetPosition(id, s);
	return { ...s, posX: round2(x), posY: round2(y) };
}

/**
 * Shift + клик по пресету: слой заполняет кадр целиком, пропорции слоя (W:H) не меняются —
 * одна сторона ровно по кадру, другая выходит за край. Прижат к точке пресета: у «↖» лишнее
 * уходит вправо и вниз, у «+» поровну на обе стороны. Поворот сбрасывается — повёрнутый слой
 * кадр целиком не закроет.
 */
export function fillFromPreset(id: PresetId, s: OverlayFormatSettings): OverlayFormatSettings {
	const ratio = s.scaleW > 0 && s.scaleH > 0 ? s.scaleW / s.scaleH : s.bgWidth / s.bgHeight;
	// Сторона, которую подогнали, — точно по кадру; вторая — вверх, чтобы не осталось щели в пиксель.
	const wider = ratio > s.bgWidth / s.bgHeight;
	const scaleW = wider ? Math.max(s.bgWidth, Math.ceil(s.bgHeight * ratio)) : s.bgWidth;
	const scaleH = wider ? s.bgHeight : Math.max(s.bgHeight, Math.ceil(s.bgWidth / ratio));
	return applyPreset(id, { ...s, scaleW, scaleH, rotation: 0 });
}

/**
 * Какой пресет сейчас стоит (допуск 1.5 px) — подсветка кнопки, как в 0.1.
 *
 * Слой ровно по стороне кадра (после Shift + клика — всегда) стоит сразу в трёх точках этой
 * оси: у слоя на всю высоту «↑», «+» и «↓» совпадают. Тогда подсвечивается нажатая кнопка
 * (`preferred`), а без неё — самая центральная из совпавших, а не первая по порядку.
 */
export function activePreset(s: OverlayFormatSettings, preferred?: PresetId | null): PresetId | null {
	const matches = PRESETS.map(([id]) => id).filter((id) => {
		const [x, y] = presetPosition(id, s);
		return Math.abs(s.posX - x) < 1.5 && Math.abs(s.posY - y) < 1.5;
	});
	if (preferred && matches.includes(preferred)) return preferred;
	const centered = (id: PresetId) => (/^[tb]/.test(id) ? 0 : 1) + (/[lr]$/.test(id) ? 0 : 1);
	return matches.reduce<PresetId | null>((best, id) => (best === null || centered(id) > centered(best) ? id : best), null);
}

/** Ширина/высота слоя с «Сохранять пропорции» — как поля W/H панели 0.1. */
export function resizeLayer(s: OverlayFormatSettings, axis: 'w' | 'h', value: number, lockAspect: boolean): OverlayFormatSettings {
	const next = Math.max(1, Math.round(value));
	if (axis === 'w') {
		return lockAspect && s.scaleW > 0 ? { ...s, scaleW: next, scaleH: Math.max(1, Math.round(next * (s.scaleH / s.scaleW))) } : { ...s, scaleW: next };
	}
	return lockAspect && s.scaleH > 0 ? { ...s, scaleH: next, scaleW: Math.max(1, Math.round(next * (s.scaleW / s.scaleH))) } : { ...s, scaleH: next };
}

/**
 * Файл FG выбран руками — слой во всех форматах в натуральный размер файла, по центру;
 * больше кадра — вписать (handleFgFile 0.1).
 */
export function fitLayerToFile(settings: OverlaySettings, width: number, height: number): OverlaySettings {
	if (!(width > 0) || !(height > 0)) return settings;
	const next: OverlaySettings = { ...settings };
	const ratio = width / height;
	for (const fmt of FORMATS) {
		const { bgWidth, bgHeight } = settings[fmt];
		let w = width;
		let h = height;
		if (w > bgWidth || h > bgHeight) {
			if (bgWidth / bgHeight < ratio) {
				w = bgWidth;
				h = Math.round(bgWidth / ratio);
			} else {
				h = bgHeight;
				w = Math.round(bgHeight * ratio);
			}
		}
		next[fmt] = { ...settings[fmt], scaleW: w, scaleH: h, posX: round2((bgWidth - w) / 2), posY: round2((bgHeight - h) / 2) };
	}
	return next;
}

// ── Источники и кадр превью ──────────────────────────────────────────────────

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'tga']);

/** Как рисовать источник: видео (поток) или картинка; постер без потока — картинка. */
export function previewMediaKind(name: string, hasStream: boolean, portType?: PortType): 'video' | 'image' {
	if (!hasStream) return 'image';
	if (IMAGE_EXTS.has(extName(name).replace(/^\./, '').toLowerCase())) return 'image';
	return portType === 'image' ? 'image' : 'video';
}

/** Сетка полосы кэша — та же, что у convertFile_v2. */
export function overlayCellCount(duration: number): number {
	return duration > 0 ? Math.min(600, Math.max(20, Math.round(duration * 4))) : 1;
}

/** Запас до конца FG: -ss ровно на длительность кадра не даёт. */
const FG_TAIL_SEC = 0.05;

/**
 * Время FG при общем времени `time`: оба входа идут с нуля (как их сводит экспорт), FG короче —
 * держится его последний кадр.
 */
export function fgTimeAt(time: number, fgDuration: number): number {
	if (!(fgDuration > 0)) return Math.max(0, time);
	return Math.max(0, Math.min(time, fgDuration - FG_TAIL_SEC));
}

export type OverlayFrameArgs = {
	settings: OverlaySettings;
	/** Стороны BG (с учётом поворота): по ним граф выбирает формат и масштаб. */
	bgDims: { width: number; height: number };
	fgPixFmt: string;
	bg: { target: FrameTarget; video: boolean };
	fg: { target: FrameTarget; video: boolean; duration: number };
	time: number;
};

/** Точный кадр тем же графом, что экспорт; null — нет одного из входов или сторон BG. */
export function overlayFrameSpec({ settings, bgDims, fgPixFmt, bg, fg, time }: OverlayFrameArgs): FrameSpec | null {
	if (!(bgDims.width > 0) || !(bgDims.height > 0)) return null;
	const graph = buildOverlayGraph({ overlaySettings: settings, bgDims, fgPixFmt, offsetBG: false });
	const [bgInput] = frameInputsOf(bg.target, bg.video ? Math.max(0, time) : 0);
	const [fgInput] = frameInputsOf(fg.target, fg.video ? fgTimeAt(time, fg.duration) : 0);
	if (!bgInput || !fgInput) return null;
	return { inputs: [bgInput, fgInput], filterGraph: graph.videoFilter, complex: true, outLabel: graph.outLabel, time: Math.max(0, time), maxDim: null };
}
