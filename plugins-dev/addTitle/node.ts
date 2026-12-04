// addTitle 0.2 — прежние порты и id полей; настройки 0.1 из JSON становятся объектом окна.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { titleSettingsObject } from './settings';

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Добавить титры', en: 'Add Title' },
	description: {
		ru: 'Накладывает субтитры SRT/VTT/JSONFull на видео. Стили настраиваются отдельно для landscape, portrait и square.',
		en: 'Burns SRT/VTT/JSONFull subtitles into video with separate landscape, portrait and square styles.',
	},
	colorType: 'ffmpeg',
	isFinal: false,
	inputs: [
		{
			id: 'inputFile',
			type: 'video',
			label: { ru: 'Исходное видео', en: 'Input Video' },
			required: true,
		},
		{
			id: 'inputTitle',
			type: ['text', 'title'],
			label: { ru: 'Файл титров', en: 'Input Title' },
			required: true,
		},
	],
	outputs: [{ id: 'output', type: 'video', label: { ru: 'Видео с титрами', en: 'Titled Video' } }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Пусто — в рабочую папку, имя «<имя> (XXX)».', en: 'Where to save the result.' },
			default: [],
			input: true,
		},
		{
			id: 'titleSettings',
			kind: 'window',
			label: { ru: 'Настройки титров', en: 'Title Settings' },
			hint: { ru: 'Шрифт, положение, подложка, обводка, тень, анимация и кодирование.', en: 'Font, position, background, outline, shadow, animation and encoding.' },
			default: {},
		},
	],
});

function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value ? [value] : [];
}

/** JSON-строка titleSettings 0.1 → объект 0.2; связи inputFile/inputTitle/targetPath сохраняют id. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	return {
		...params,
		targetPath: parts(params.targetPath),
		titleSettings: titleSettingsObject(params.titleSettings),
	};
}
