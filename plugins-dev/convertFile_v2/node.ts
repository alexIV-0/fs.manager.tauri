// convertFile_v2 0.2 — описание и upgrade с v1 0.1.
// В 0.1 convertSettings был одновременно файловым входом и JSON-полем. В v2 id входов и
// полей не повторяются: вход сохраняет id convertSettings (связи графа на месте), а объект
// окна переезжает в convertSettingsWindow. Расширение остаётся внутри этого объекта:
// typeFrom.by=extension умеет читать kind:'window', поэтому отдельное поле-дубль не нужно.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { defaultConvertSettings, normalizeConvertSettings } from './settings';

const asObject = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Конвертировать файл (v2)', en: 'Convert File (v2)' },
	description: {
		ru: 'Универсальная конвертация video, audio и image через ffmpeg: формат, кодек и цепочки простых фильтров.',
		en: 'Converts video, audio and images with ffmpeg, codecs and configurable filter chains.',
	},
	colorType: 'ffmpeg',
	inputs: [
		{ id: 'convertSettings', type: ['video', 'audio', 'image'], label: { ru: 'Исходные файлы', en: 'Convert Settings / Input Files' }, required: true },
	],
	outputs: [{
		id: 'converted',
		type: ['video', 'audio', 'image'],
		label: { ru: 'Конвертированные файлы', en: 'Converted Files' },
		list: true,
		typeFrom: { field: 'convertSettingsWindow', by: 'extension' },
	}],
	fields: [
		{
			id: 'targetPath', kind: 'saveTo', label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Путь до финального файла. Пусто — рабочая папка и «$clearName ($random(3))».', en: 'Where to save converted files.' },
			default: [], input: true,
		},
		{
			id: 'convertSettingsWindow', kind: 'window', label: { ru: 'Настройки конвертации', en: 'Convert Settings' },
			hint: { ru: 'Формат, кодеки, кадр, качество и фильтры видео, звука и изображений.', en: 'Format, codec, frame, quality and filter settings.' },
			default: asObject(defaultConvertSettings()),
		},
	],
});

function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value ? [value] : [];
}

/** JSON convertSettings 0.1 → convertSettingsWindow; отдельного outputExtension в 0.2 нет. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { convertSettings, outputExtension: previousExtension, ...rest } = params;
	const settings = normalizeConvertSettings(rest.convertSettingsWindow ?? convertSettings);
	const rawExt = typeof previousExtension === 'string' && previousExtension ? previousExtension : settings.outputExtension;
	const outputExtension = rawExt || 'mp4';
	return {
		...rest,
		targetPath: parts(params.targetPath),
		convertSettingsWindow: asObject({ ...settings, outputExtension }),
	};
}
