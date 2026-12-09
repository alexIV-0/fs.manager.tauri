// Общие настройки кодирования splitFile 0.2. Профиль fastCut — тот, которым 0.1
// нарезала файл до появления окна кодирования (libx264, superfast, crf 23).

import { alphaAvailable, encodeProfile, parseEncodeSettings, videoCodecsForContainer, type EncodeSettings } from '../../kit/media/ffmpegCaps';
import { pickHwEncoder, type HwCaps } from '../../kit/media/hwEncode';

export function defaultSplitEncode(): EncodeSettings {
	return encodeProfile('fastCut');
}

/** JSON-строка 0.1, объект 0.2 или пустое/битое значение → настройки fastCut. */
export function normalizeSplitEncode(raw: unknown): EncodeSettings {
	return parseEncodeSettings(raw, 'fastCut');
}

/** Действие container в окне: сохранить кодек, если контейнер его поддерживает. */
export function changeSplitContainer(settings: EncodeSettings, container: string): EncodeSettings {
	const available = videoCodecsForContainer(container).filter((codec) => codec !== 'copy');
	return { ...settings, container, codec: available.some((codec) => codec === settings.codec) ? settings.codec : (available[0] ?? 'h264') };
}

/** Вид hardware-контролов окна; та же pickHwEncoder, что использует run через buildEncodeArgs. */
export function splitHardwareView(settings: EncodeSettings, hwCaps: HwCaps | null) {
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
