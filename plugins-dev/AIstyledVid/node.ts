// AIstyledVid 0.3 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 5).
// Прошлая линия — v1 0.2. id входа и полей — как у 0.2: по ним идут связи графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { convertTimecodeToSeconds } from '../../kit/utils/timecode';

const CONFIGS = [
	'default_video_generation_config',
	'Video_3d render_config+lora',
	'Video _style_config+lora',
	'Default_light_test',
	'Cartoon_style_config+lora',
];

export default defineNode({
	// Внешний сервис через http/fs программы — только машина.
	hosts: ['machine'],
	title: { ru: 'AI styled Vid', en: 'AI styled Vid' },
	description: {
		ru: 'Отправляем видео на стилизацию в мультяшный вид. Разрешение — по сторонам кадра с учётом поворота, длительность — из поля или из файла.',
		en: 'Sends a video for AI stylization.',
	},
	colorType: 'ai',
	inputs: [{ id: 'inputFile', type: 'video', label: { ru: 'Видео', en: 'Input File' }, required: true, list: true }],
	outputs: [{ id: 'video', type: 'video', label: { ru: 'Стилизованное видео', en: 'Styled Video' } }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Папка для сохранения финального файла. Имя всегда «AI_<имя исходника>» (как у 0.2); пусто — рабочая папка.',
				en: 'Folder for the result; the name is always AI_<source name>.',
			},
			default: [],
			input: true,
		},
		{
			id: 'modelName',
			kind: 'select',
			label: { ru: 'Конфиг стилизации', en: 'Model for Parsing' },
			hint: { ru: 'Нужно выбрать один из конфигов стилизации.', en: 'Stylization config.' },
			default: 'default_video_generation_config',
			options: CONFIGS.map((value) => ({ value })),
		},
		{
			id: 'finalDuration',
			kind: 'timecode',
			label: { ru: 'Длительность', en: 'Duration' },
			hint: {
				ru: 'Таймкод финального файла. 0 — длительность входящего файла (лучший вариант). Больше — оставшуюся часть ИИ додумает сама; меньше — возьмётся только указанная часть.',
				en: 'Result duration; 0 — same as the input.',
			},
			default: 0,
			min: 0,
			input: true,
		},
	],
});

/** Части пути: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/** Секунды из сохранённого таймкода: число как есть, строка таймкода — секундами. */
function seconds(value: unknown): number {
	const v = Array.isArray(value) ? value[0] : value;
	const n = typeof v === 'number' ? v : typeof v === 'string' ? convertTimecodeToSeconds(v) : 0;
	return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Перевод настроек с 0.2 (v1): имена те же; конфиг — из вариантов, длительность — секунды. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.2') return params;
	const model = Array.isArray(params.modelName) ? params.modelName[0] : params.modelName;
	return {
		...params,
		targetPath: parts(params.targetPath),
		modelName: typeof model === 'string' && CONFIGS.includes(model) ? model : 'default_video_generation_config',
		finalDuration: seconds(params.finalDuration),
	};
}
