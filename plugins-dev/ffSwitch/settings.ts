// Настройки ffSwitch 0.2 — общие для описания, исполнения, графа и переносимого окна.
// JSON 0.1 и частичные объекты нормализуются без Node, React и импортов из программы.

import { alphaAvailable, defaultEncodeSettings, parseEncodeSettings, type EncodeSettings } from '../../kit/media/ffmpegCaps';
import { pickHwEncoder, type HwCaps } from '../../kit/media/hwEncode';

export interface BgAdjustSettings { blur: number; brightness: number; contrast: number; saturation: number; hFlip: boolean }
export interface FgShadowSettings { enabled: boolean; blur: number; spread: number; offsetX: number; offsetY: number; opacity: number; color: string }
export interface VideoAdjustSettings {
	finalFormat: [number, number];
	autoFormat: boolean;
	useFgAsBg: boolean;
	bgColor: string;
	fg: { copies: number; fitPercent: number; shadow: FgShadowSettings };
	bg: { copies: number; adjust: BgAdjustSettings };
	fgFilePath?: string;
	bgFilePath?: string;
	encode: EncodeSettings;
}

/** Та же проба и правила видимости, что у прежнего EncodeSettingsPanel. */
export function videoAdjustHardwareView(settings: EncodeSettings, hwCaps: HwCaps | null) {
	const wantAlpha = alphaAvailable(settings.container, settings.codec) && settings.alpha === true;
	const encoder = pickHwEncoder(settings.codec, wantAlpha, hwCaps);
	const enabled = settings.hw === true && encoder !== null;
	return {
		encoder,
		enabled,
		showBitrate: enabled && encoder?.quality_mode === 'bitrate',
		pixFmtWarning: enabled && settings.pixFmt !== 'yuv420p',
	};
}

export function defaultFgShadow(): FgShadowSettings {
	return { enabled: false, blur: 20, spread: 0, offsetX: 10, offsetY: 20, opacity: 0.6, color: '#000000' };
}
export function defaultVideoAdjustSettings(): VideoAdjustSettings {
	return {
		finalFormat: [1080, 1920], autoFormat: true, useFgAsBg: true, bgColor: '#000000',
		fg: { copies: 1, fitPercent: 0, shadow: defaultFgShadow() },
		bg: { copies: 1, adjust: { blur: 0, brightness: 0, contrast: 1, saturation: 1, hFlip: false } },
		encode: defaultEncodeSettings(),
	};
}
/** Противоположный формат кадра: вертикальный FG → 1920×1080, иначе 1080×1920 (как 0.1). */
export function oppositeFormat(vidW: number, vidH: number): [number, number] {
	return vidH > vidW ? [1920, 1080] : [1080, 1920];
}

const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const object = (value: unknown): Record<string, unknown> => record(value) ?? {};
const numberOr = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const boolOr = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;
const textOr = (value: unknown, fallback: string) => typeof value === 'string' ? value : fallback;

/** JSON 0.1 или объект 0.2 → непустой объект; пустое/битое значение — null, как пропуск у 0.1. */
export function videoAdjustSettingsObject(raw: unknown): Record<string, unknown> | null {
	let parsed = raw;
	if (typeof parsed === 'string') {
		if (!parsed) return null;
		try { parsed = JSON.parse(parsed); } catch { return null; }
	}
	const value = record(parsed);
	return value && Object.keys(value).length > 0 ? value : null;
}

export function normalizeVideoAdjustSettings(raw: unknown): VideoAdjustSettings {
	const value = videoAdjustSettingsObject(raw) ?? {};
	const defaults = defaultVideoAdjustSettings();
	const fg = object(value.fg);
	const bg = object(value.bg);
	const shadow = object(fg.shadow);
	const adjust = object(bg.adjust);
	const rawFormat = Array.isArray(value.finalFormat) ? value.finalFormat : defaults.finalFormat;
	const out: VideoAdjustSettings = {
		finalFormat: [numberOr(rawFormat[0], defaults.finalFormat[0]), numberOr(rawFormat[1], defaults.finalFormat[1])],
		autoFormat: boolOr(value.autoFormat, defaults.autoFormat),
		useFgAsBg: boolOr(value.useFgAsBg, defaults.useFgAsBg),
		bgColor: textOr(value.bgColor, defaults.bgColor),
		fg: {
			copies: numberOr(fg.copies, defaults.fg.copies),
			fitPercent: numberOr(fg.fitPercent, defaults.fg.fitPercent),
			shadow: {
				enabled: boolOr(shadow.enabled, defaults.fg.shadow.enabled),
				blur: numberOr(shadow.blur, defaults.fg.shadow.blur),
				spread: numberOr(shadow.spread, defaults.fg.shadow.spread),
				offsetX: numberOr(shadow.offsetX, defaults.fg.shadow.offsetX),
				offsetY: numberOr(shadow.offsetY, defaults.fg.shadow.offsetY),
				opacity: numberOr(shadow.opacity, defaults.fg.shadow.opacity),
				color: textOr(shadow.color, defaults.fg.shadow.color),
			},
		},
		bg: {
			copies: numberOr(bg.copies, defaults.bg.copies),
			adjust: {
				blur: numberOr(adjust.blur, defaults.bg.adjust.blur),
				brightness: numberOr(adjust.brightness, defaults.bg.adjust.brightness),
				contrast: numberOr(adjust.contrast, defaults.bg.adjust.contrast),
				saturation: numberOr(adjust.saturation, defaults.bg.adjust.saturation),
				hFlip: boolOr(adjust.hFlip, defaults.bg.adjust.hFlip),
			},
		},
		encode: parseEncodeSettings(value.encode),
	};
	if (typeof value.fgFilePath === 'string') out.fgFilePath = value.fgFilePath;
	if (typeof value.bgFilePath === 'string') out.bgFilePath = value.bgFilePath;
	return out;
}
