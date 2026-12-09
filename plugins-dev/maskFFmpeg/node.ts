// maskFFmpeg 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 2).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входов и полей — как у линии 0.1: по ним идут связи графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

/** Встроенные маски — те же, что у 0.1. Значение хранят графы. */
const PRESETS = ['Circle 1080x1080'];
const DEFAULT_PRESET = 'Circle 1080x1080';

export default defineNode({
	// Перекодирует видео в ProRes 4444 с альфой — только машина.
	hosts: ['machine'],
	title: { ru: 'Маска', en: 'Mask' },
	description: {
		ru:
			'Обрезает видео по ЧБ-маске: белое остаётся, чёрное становится прозрачным. Кадр результата — кадр маски, ' +
			'оригинал заполняет его и обрезается по центру. Без маски — круг 1080×1080. Выход — MOV ProRes 4444 с альфой.',
		en: 'Cuts a video by a black-and-white mask into a MOV ProRes 4444 with alpha.',
	},
	colorType: 'ffmpeg',
	inputs: [
		{
			id: 'inputVideo',
			type: ['video', 'image'],
			label: { ru: 'Видео', en: 'Video' },
			required: true,
		},
		{
			id: 'inputMask',
			type: ['video', 'image'],
			label: { ru: 'Маска (ЧБ)', en: 'Mask (B/W)' },
		},
		{
			id: 'inputOverlay',
			type: ['video', 'image'],
			label: { ru: 'Наложение (необязательно)', en: 'Overlay (optional)' },
		},
	],
	outputs: [{ id: 'masked', type: 'video', label: { ru: 'Видео с альфой', en: 'Masked Video' } }],
	fields: [
		{
			id: 'maskPreset',
			kind: 'select',
			label: { ru: 'Встроенная маска', en: 'Mask Preset' },
			hint: { ru: 'Встроенная маска, если вход Mask не подключён', en: 'Built-in mask when the Mask input is not connected.' },
			default: DEFAULT_PRESET,
			options: PRESETS.map((value) => ({ value })),
		},
		{
			id: 'originalSound',
			kind: 'checkbox',
			label: { ru: 'Звук оригинала', en: 'Original Audio' },
			hint: { ru: 'Оставить звук оригинального видео', en: 'Keep the audio of the original video.' },
			default: true,
		},
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Путь до финального файла. Пусто — в рабочую папку, имя «<имя> (mask XXX).mov».',
				en: 'Where to save the result.',
			},
			default: [],
			input: true,
		},
	],
});

/** Список частей пути «Куда сохранить»: одна строка — часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Перевод настроек с линии 0.1. Имена полей те же. Маска у 0.1 — `autocomplete` (строка
 * или список из одной строки) → одно значение, незнакомая — умолчание (0.1 тоже брал
 * умолчание). Звук выключала только явная галочка `false`.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const preset = Array.isArray(params.maskPreset) ? params.maskPreset[0] : params.maskPreset;
	return {
		...params,
		maskPreset: typeof preset === 'string' && PRESETS.includes(preset) ? preset : DEFAULT_PRESET,
		originalSound: params.originalSound !== false,
		targetPath: parts(params.targetPath),
	};
}
