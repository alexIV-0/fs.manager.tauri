// keyingFFmpeg 0.2 — описание ноды и перевод настроек с 0.1.
// В 0.1 keyingFFmpeg был одновременно медиа-входом и JSON-строкой настроек. В v2 у входа
// и поля не может быть одинакового id, поэтому вход сохраняет id keyingFFmpeg (и его связи),
// а объект настроек переезжает в keyingSettings.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { keyingSettingsObject, normalizeKeyingSettings } from './settings';

const asObject = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Кеинг', en: 'Keying' },
	description: {
		ru: 'Убирает цветной или яркостный фон у видео и изображений, убирает цветные рефлексы и обрабатывает край альфа-канала.',
		en: 'Keys video or images with chroma, color and luma keying, despill and alpha-edge refinement.',
	},
	colorType: 'ffmpeg',
	inputs: [
		{ id: 'keyingFFmpeg', type: ['video', 'image'], label: { ru: 'Видео или изображение', en: 'Input Video / Image' }, required: true },
	],
	outputs: [{ id: 'output', type: ['video', 'image'], label: { ru: 'Результат с альфой', en: 'Keyed Result' } }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Пусто — в рабочую папку, имя «<имя> (XXX)»; картинка сохраняется в PNG.', en: 'Where to save the result.' },
			default: [],
			input: true,
		},
		{
			id: 'keyingSettings',
			kind: 'window',
			label: { ru: 'Настройки кеинга', en: 'Keying (FFmpeg)' },
			hint: { ru: 'Chroma / Color / Luma, despill и обработка краёв. Настройки применяются ко всем входным файлам.', en: 'Chroma, color and luma keying, despill and edge refinement.' },
			default: {},
		},
	],
});

function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value ? [value] : [];
}

/** JSON-строка keyingFFmpeg 0.1 → объект keyingSettings 0.2; входная связь не переименовывается. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { keyingFFmpeg, ...rest } = params;
	const raw = keyingFFmpeg ?? params.keyingSettings;
	return {
		...rest,
		targetPath: parts(params.targetPath),
		keyingSettings: keyingSettingsObject(raw) ? asObject(normalizeKeyingSettings(raw)) : {},
	};
}
