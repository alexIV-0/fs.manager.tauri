// overlayAndOffset 0.2 — описание ноды и перевод настроек с 0.1.
// id портов и полей сохранены: связи и значения графа переносит кнопка «Обновить».

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { defaultOverlaySettings, normalizeOverlaySettings } from './settings';

const asObject = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Наложение и смещение', en: 'Overlay And Offset' },
	description: {
		ru: 'Накладывает видео или изображение поверх другого со смещением, масштабом и поворотом для каждого формата кадра.',
		en: 'Overlays a video or image with position, scale and rotation for each frame format.',
	},
	colorType: 'ffmpeg',
	inputs: [
		{ id: 'inputFG', type: ['video', 'image'], label: { ru: 'Наложение', en: 'Foreground Element' }, required: true },
		{ id: 'inputBG', type: ['video', 'image'], label: { ru: 'Фон', en: 'Background Element' }, required: true },
	],
	outputs: [{ id: 'output', type: 'video', label: { ru: 'Видео с наложением', en: 'Composited Video' } }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Пусто — в рабочую папку, имя «<имя> (overlay XXX)».', en: 'Where to save the result.' },
			default: [],
			input: true,
		},
		{
			id: 'originalSoundFG',
			kind: 'checkbox',
			label: { ru: 'Звук наложения', en: 'Foreground Original Audio' },
			hint: { ru: 'Оставить оригинальный звук накладываемого файла, если он есть.', en: 'Keep foreground audio.' },
			default: false,
		},
		{
			id: 'originalSoundBG',
			kind: 'checkbox',
			label: { ru: 'Звук фона', en: 'Background Original Audio' },
			hint: { ru: 'Оставить оригинальный звук фонового файла, если он есть.', en: 'Keep background audio.' },
			default: true,
		},
		{
			id: 'offsetBG',
			kind: 'checkbox',
			label: { ru: 'Сместить фон', en: 'Offset Background' },
			hint: { ru: 'Сместить фон, если наложение заполняет кадр по ширине или высоте.', en: 'Shift background when foreground fills the frame.' },
			default: false,
		},
		{
			id: 'overlaySettings',
			kind: 'window',
			label: { ru: 'Настройки наложения', en: 'Overlay Settings' },
			hint: {
				ru: 'Позиция, масштаб и поворот слоя для landscape / portrait / square; фон другой пропорции — как есть или под формат.',
				en: 'Position, scale and rotation for each format; background of another aspect — as is or fitted to the format.',
			},
			default: asObject(defaultOverlaySettings()),
			site: true,
		},
	],
});

function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value ? [value] : [];
}

const enabled = (value: unknown): boolean => value === true || value === 'true';

/** JSON-строка overlaySettings 0.1 → объект 0.2; остальные id не меняются. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	return {
		...params,
		targetPath: parts(params.targetPath),
		originalSoundFG: enabled(params.originalSoundFG),
		originalSoundBG: params.originalSoundBG === undefined ? true : params.originalSoundBG !== false && params.originalSoundBG !== 'false',
		offsetBG: enabled(params.offsetBG),
		overlaySettings: asObject(normalizeOverlaySettings(params.overlaySettings)),
	};
}
