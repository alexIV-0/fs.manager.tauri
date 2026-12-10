// Общие настройки overlayAndOffset 0.2: их используют описание, run, graph и окно.
// Чистый модуль без Node, React и программы — безопасно выполняется при сборке node.ts.

export type VideoFormat = 'landscape' | 'portrait' | 'square';

export interface OverlayFormatSettings {
	bgWidth: number;
	bgHeight: number;
	posX: number;
	posY: number;
	scaleW: number;
	scaleH: number;
	rotation: number;
}

/**
 * Фон, пропорции которого не совпадают с форматом (1440×1080 при шаблоне 1920×1080):
 *   stretch — фон как есть, координаты шаблона переносятся на него;
 *   crop    — фон обрезается по центру до пропорций формата: кадр заполнен целиком,
 *             лишнее уходит за края (у более широкого фона — бока, у более узкого — верх и низ).
 */
export type BgFit = 'stretch' | 'crop';

export interface OverlaySettings {
	landscape: OverlayFormatSettings;
	portrait: OverlayFormatSettings;
	square: OverlayFormatSettings;
	/** Нет — `stretch` (как у 0.1). */
	bgFit?: BgFit;
	/**
	 * При `stretch` и других пропорциях фона: слой не искажается — один масштаб на обе оси,
	 * положение по привязке к краю или центру (как «Копировать во все форматы»). Нет — false:
	 * ширина и высота тянутся отдельно, как у 0.1. При `crop` пропорции слоя сохраняются всегда.
	 */
	keepFgAspect?: boolean;
	/** Ручные файлы превью 0.1 сохраняем при upgrade, хотя переносимое окно их не выбирает. */
	fgFilePath?: string;
	bgFilePath?: string;
	/** Настройки кодирования прежней ноды; разбирает graph.ts. */
	encode?: Record<string, unknown>;
}

function centered(bgWidth: number, bgHeight: number): OverlayFormatSettings {
	const scaleW = Math.round(bgWidth * 0.6);
	const scaleH = Math.round(bgHeight * 0.6);
	return {
		bgWidth,
		bgHeight,
		posX: Math.round((bgWidth - scaleW) / 2),
		posY: Math.round((bgHeight - scaleH) / 2),
		scaleW,
		scaleH,
		rotation: 0,
	};
}

/** Умолчание НОВОЙ ноды: пропорции слоя сохраняются. Старые настройки без ключей — как у 0.1. */
export function defaultOverlaySettings(): OverlaySettings {
	return {
		landscape: centered(1920, 1080),
		portrait: centered(1080, 1920),
		square: centered(1080, 1080),
		bgFit: 'stretch',
		keepFgAspect: true,
	};
}

const numberOr = (value: unknown, fallback: number): number => {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
	return Number.isFinite(n) ? n : fallback;
};

function normalizeFormat(raw: unknown, fallback: OverlayFormatSettings): OverlayFormatSettings {
	const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	return {
		bgWidth: numberOr(value.bgWidth, fallback.bgWidth),
		bgHeight: numberOr(value.bgHeight, fallback.bgHeight),
		posX: numberOr(value.posX, fallback.posX),
		posY: numberOr(value.posY, fallback.posY),
		scaleW: numberOr(value.scaleW, fallback.scaleW),
		scaleH: numberOr(value.scaleH, fallback.scaleH),
		rotation: numberOr(value.rotation, fallback.rotation),
	};
}

/** Строка 0.1, объект 0.2 или испорченное значение → полный объект настроек. */
export function normalizeOverlaySettings(raw: unknown): OverlaySettings {
	let value = raw;
	if (typeof value === 'string') {
		try {
			value = value ? JSON.parse(value) : null;
		} catch {
			value = null;
		}
	}
	const obj = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
	const defaults = defaultOverlaySettings();
	const out: OverlaySettings = {
		landscape: normalizeFormat(obj.landscape, defaults.landscape),
		portrait: normalizeFormat(obj.portrait, defaults.portrait),
		square: normalizeFormat(obj.square, defaults.square),
		// Нет ключей (0.1, ранние 0.2, пустые) — поведение 0.1: результат старых графов не меняется.
		bgFit: obj.bgFit === 'crop' ? 'crop' : 'stretch',
		keepFgAspect: obj.keepFgAspect === true,
	};
	if (typeof obj.fgFilePath === 'string') out.fgFilePath = obj.fgFilePath;
	if (typeof obj.bgFilePath === 'string') out.bgFilePath = obj.bgFilePath;
	if (obj.encode && typeof obj.encode === 'object' && !Array.isArray(obj.encode)) out.encode = obj.encode as Record<string, unknown>;
	return out;
}

const round2 = (value: number): number => parseFloat(value.toFixed(2));

/**
 * Положение слоя на оси другого кадра при едином масштабе `k`: центр слоя в левой (верхней)
 * трети — привязка к началу, в правой (нижней) — к концу, иначе — к центру кадра.
 */
export function placeOnAxis(pos: number, size: number, srcFrame: number, dstFrame: number, newSize: number, k: number): number {
	const center = (pos + size / 2) / srcFrame;
	if (center < 1 / 3) return pos * k;
	if (center > 2 / 3) return dstFrame - (srcFrame - pos - size) * k - newSize;
	return dstFrame / 2 + (pos + size / 2 - srcFrame / 2) * k - newSize / 2;
}

/** Перенос текущего формата на остальные — тот же алгоритм, что у окна 0.1. */
export function transferOverlayFormat(src: OverlayFormatSettings, dst: OverlayFormatSettings): OverlayFormatSettings {
	const k = Math.min(dst.bgWidth, dst.bgHeight) / Math.min(src.bgWidth, src.bgHeight);
	const scaleW = src.scaleW * k;
	const scaleH = src.scaleH * k;
	return {
		...dst,
		scaleW: round2(scaleW),
		scaleH: round2(scaleH),
		posX: round2(placeOnAxis(src.posX, src.scaleW, src.bgWidth, dst.bgWidth, scaleW, k)),
		posY: round2(placeOnAxis(src.posY, src.scaleH, src.bgHeight, dst.bgHeight, scaleH, k)),
		rotation: src.rotation,
	};
}
