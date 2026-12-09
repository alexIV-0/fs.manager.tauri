// mohoRender 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 5).
// Прошлая линия — v1 0.1. id входа и полей — как у 0.1 (включая опечатку «otputFormat»:
// по id идут связи и настройки графов, поэтому она сохранена).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const FORMATS = [
	'MP4 (MPEG4-AAC)',
	'MOV (ProRes alpha-ALAC)',
	'MOV (PNG alpha-PCM)',
	'AVI (PNG alpha-PCM)',
	'AVI (MJPEG-PCM)',
	'JPEG',
	'PNG',
	'TGA',
	'BMP',
];

export default defineNode({
	// Рендер через exec программы (Moho CLI) — только машина, Moho — mac/win.
	hosts: ['machine'],
	title: { ru: 'Moho Render', en: 'Moho Render' },
	description: {
		ru: 'Рендерит Moho-проект в видео или последовательность кадров. Для кадров к имени добавляется _%04d, на выход идут все отрендеренные кадры.',
		en: 'Renders a Moho project via Moho CLI: video or an image sequence.',
	},
	colorType: 'moho',
	inputs: [
		{
			id: 'inputFile',
			// Отдельного типа «moho» у портов v2 нет: `file` включает moho из словаря видов.
			type: 'file',
			label: { ru: 'Файл проекта', en: 'Input File' },
			required: true,
			list: true,
		},
	],
	outputs: [
		{
			id: 'rendered',
			type: 'video',
			label: { ru: 'Рендер', en: 'Rendered' },
			// Тип выхода — по расширению формата, как outputType typeByExtension у 0.1.
			typeFrom: { field: 'otputFormat', by: 'extension' },
		},
	],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Папка и имя результата в виде маски ($clearName, $fileName и пр.). Пусто — «$clearName ($random(3))» в рабочей папке. К кадровым форматам добавляется _%04d.',
				en: 'Where to save the render.',
			},
			default: [],
			input: true,
		},
		{
			id: 'otputFormat',
			kind: 'select',
			label: { ru: 'Формат', en: 'Output Format' },
			hint: {
				ru: 'Формат рендера Moho: видео (MP4/MOV/AVI) или кадры (JPEG/PNG/TGA/BMP). Строка уходит в Moho как есть (-options).',
				en: 'Moho render format.',
			},
			default: 'MP4 (MPEG4-AAC)',
			options: FORMATS.map((value) => ({ value })),
		},
	],
});

/** Части пути: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/** Перевод настроек с 0.1: имена те же; формат — один из вариантов (незнакомый — MP4). */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const format = Array.isArray(params.otputFormat) ? params.otputFormat[0] : params.otputFormat;
	return {
		...params,
		targetPath: parts(params.targetPath),
		otputFormat: typeof format === 'string' && FORMATS.includes(format) ? format : 'MP4 (MPEG4-AAC)',
	};
}
