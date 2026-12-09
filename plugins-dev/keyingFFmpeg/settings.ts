// Общие настройки keyingFFmpeg 0.2: описание ноды, upgrade, run, graph и окно.
// Чистый модуль без Node, React и импортов из программы.

import type { EncodeSettings } from '../../kit/media/ffmpegCaps';

export interface ChromakeySettings {
	enabled: boolean;
	color: string;
	similarity: number;
	blend: number;
	yuv: boolean;
}
export interface ColorkeySettings {
	enabled: boolean;
	color: string;
	similarity: number;
	blend: number;
}
export interface LumakeySettings {
	enabled: boolean;
	threshold: number;
	tolerance: number;
	softness: number;
}
export interface DespillSettings {
	enabled: boolean;
	color: string;
	mix: number;
	expand: number;
	brightness: number;
}
export interface EdgeSettings {
	erosion: number;
	dilation: number;
	blur: number;
}
export interface KeyingSettings {
	chromakey: ChromakeySettings;
	colorkey: ColorkeySettings;
	lumakey: LumakeySettings;
	despill: DespillSettings;
	edge: EdgeSettings;
	/** Ручной файл превью: project-relative или абсолютный путь, разворачивается host.media.resolve. */
	filePath?: string;
	encode?: EncodeSettings;
}

export function defaultKeyingSettings(): KeyingSettings {
	return {
		chromakey: { enabled: true, color: '#00ff00', similarity: 0.1, blend: 0, yuv: false },
		colorkey: { enabled: false, color: '#00ff00', similarity: 0.1, blend: 0 },
		lumakey: { enabled: false, threshold: 0, tolerance: 0.1, softness: 0 },
		despill: { enabled: false, color: '#00ff00', mix: 0.5, expand: 0, brightness: 0 },
		edge: { erosion: 0, dilation: 0, blur: 0 },
	};
}

function object(value: unknown): Record<string, unknown> | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** JSON-строка 0.1 или объект 0.2 → исходный объект; пустое/битое значение → null. */
export function keyingSettingsObject(raw: unknown): Record<string, unknown> | null {
	let value = raw;
	if (typeof value === 'string') {
		if (!value) return null;
		try {
			value = JSON.parse(value);
		} catch {
			return null;
		}
	}
	const result = object(value);
	return result && Object.keys(result).length > 0 ? result : null;
}

const numberOr = (value: unknown, fallback: number): number => {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
	return Number.isFinite(n) ? n : fallback;
};
const stringOr = (value: unknown, fallback: string): string => (typeof value === 'string' && value ? value : fallback);
const boolOr = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

/**
 * Полная форма для окна и ffmpeg. Пустой объект здесь намеренно становится умолчанием,
 * но run перед этим зовёт keyingSettingsObject: незаполненная нода по-прежнему пропускается,
 * как 0.1, а не начинает рендерить только из-за открытия описания поля.
 */
export function normalizeKeyingSettings(raw: unknown): KeyingSettings {
	const obj = keyingSettingsObject(raw) ?? {};
	const defaults = defaultKeyingSettings();
	const chromakey = object(obj.chromakey) ?? {};
	const colorkey = object(obj.colorkey) ?? {};
	const lumakey = object(obj.lumakey) ?? {};
	const despill = object(obj.despill) ?? {};
	const edge = object(obj.edge) ?? {};
	const out: KeyingSettings = {
		chromakey: {
			enabled: boolOr(chromakey.enabled, defaults.chromakey.enabled),
			color: stringOr(chromakey.color, defaults.chromakey.color),
			similarity: numberOr(chromakey.similarity, defaults.chromakey.similarity),
			blend: numberOr(chromakey.blend, defaults.chromakey.blend),
			yuv: boolOr(chromakey.yuv, defaults.chromakey.yuv),
		},
		colorkey: {
			enabled: boolOr(colorkey.enabled, defaults.colorkey.enabled),
			color: stringOr(colorkey.color, defaults.colorkey.color),
			similarity: numberOr(colorkey.similarity, defaults.colorkey.similarity),
			blend: numberOr(colorkey.blend, defaults.colorkey.blend),
		},
		lumakey: {
			enabled: boolOr(lumakey.enabled, defaults.lumakey.enabled),
			threshold: numberOr(lumakey.threshold, defaults.lumakey.threshold),
			tolerance: numberOr(lumakey.tolerance, defaults.lumakey.tolerance),
			softness: numberOr(lumakey.softness, defaults.lumakey.softness),
		},
		despill: {
			enabled: boolOr(despill.enabled, defaults.despill.enabled),
			color: stringOr(despill.color, defaults.despill.color),
			mix: numberOr(despill.mix, defaults.despill.mix),
			expand: numberOr(despill.expand, defaults.despill.expand),
			brightness: numberOr(despill.brightness, defaults.despill.brightness),
		},
		edge: {
			erosion: numberOr(edge.erosion, defaults.edge.erosion),
			dilation: numberOr(edge.dilation, defaults.edge.dilation),
			blur: numberOr(edge.blur, defaults.edge.blur),
		},
	};
	if (typeof obj.filePath === 'string') out.filePath = obj.filePath;
	const encode = object(obj.encode);
	if (encode) out.encode = encode as unknown as EncodeSettings;
	return out;
}

/** Настроенное значение для рендера; пустое и неразбираемое — как пропуск у 0.1. */
export function readKeyingSettings(raw: unknown): KeyingSettings | null {
	return keyingSettingsObject(raw) ? normalizeKeyingSettings(raw) : null;
}
