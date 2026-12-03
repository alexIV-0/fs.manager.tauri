// getPicFromFileByTime 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 2).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. Почему только машина — в шапке run.ts.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Режим по умолчанию — по сценам: ctx.machine.ffmpeg.detectScenes.
	hosts: ['machine'],
	title: { ru: 'Кадры из видео', en: 'Get Pic From Video' },
	description: {
		ru: 'Сохраняет кадры видео картинками: по таймкодам, через равные отрезки или в начале сцен.',
		en: 'Saves video frames as images: at given timecodes, at equal intervals or at scene starts.',
	},
	colorType: 'ffmpeg',
	inputs: [
		{ id: 'inputFile', type: 'video', label: { ru: 'Видео', en: 'Input File' }, required: true },
		{
			// У 0.1 это была связь поля «Duration» (`splitBy`): пришедшие значения — не шаг, а сами
			// таймкоды кадров или текстовые файлы с ними. Поэтому связь стала входом с тем же id
			// (связи графа остаются), а значение поля — полем `duration`. Типы — как принимал 0.1:
			// таймкод, строка, текстовый файл (вида «файл»: отдельного типа у текстового файла нет).
			id: 'splitBy',
			type: ['timecode', 'text', 'file'],
			label: { ru: 'Таймкоды', en: 'Timecodes' },
			list: true,
		},
	],
	outputs: [{ id: 'frames', type: 'image', label: { ru: 'Кадры', en: 'Frames' }, list: true }],
	fields: [
		{
			id: 'duration',
			kind: 'timecode',
			label: { ru: 'Длительность', en: 'Duration' },
			hint: {
				ru:
					'Шаг нарезки: кадр в начале каждого отрезка этой длины. 0 — кадр в начале каждой сцены. ' +
					'Подключены таймкоды (вход «Таймкоды»: таймкоды или текстовый файл с ними) — кадры только по ним, остальное не учитывается.',
				en: 'Frame at the start of every interval of this length; 0 — at every scene start.',
			},
			default: 0,
			min: 0,
		},
		{
			id: 'sceneDetection',
			kind: 'checkbox',
			label: { ru: 'Учитывать сцены', en: 'Split by scenes' },
			hint: { ru: 'Учитывать стыки сцен при нарезке: отрезок не переходит через стык.', en: 'Respect scene cuts when splitting.' },
			default: false,
		},
		{
			id: 'outputFormat',
			kind: 'select',
			label: { ru: 'Формат', en: 'Output Format' },
			hint: { ru: 'Формат картинки: png, jpeg, jpg, а своим вводом — ещё webp, bmp, tiff. Другое — jpeg.', en: 'Image format.' },
			default: 'jpeg',
			// Варианты 0.1; свой ввод остаётся (`free`): run.ts примет ещё webp, bmp, tiff.
			options: [{ value: 'png' }, { value: 'jpeg' }, { value: 'jpg' }],
			free: true,
		},
		{
			id: 'qualityPic',
			kind: 'slider',
			label: { ru: 'Качество', en: 'Quality Pic' },
			hint: { ru: 'Сжатие картинки (-q:v): меньше — лучше. 0 считается как 2.', en: 'Image compression (-q:v): lower is better.' },
			default: 2,
			min: 0,
			max: 12,
			step: 1,
		},
		{
			// «Куда сохранить»: маску разбирает хозяин (ctx.output), run это поле не читает.
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Папка и имя кадров. Пусто — в рабочую папку, имена «N [ЧЧ.ММ.СС] <имя> (pics XXX).jpeg».',
				en: 'Where to save the frames.',
			},
			default: [],
			input: true,
		},
	],
});

/** Секунды из значения поля «Duration» 0.1: число как есть, строка-число — числом, остальное — 0. */
function seconds(value: unknown): number {
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
	return 0;
}

/**
 * Перевод настроек с линии 0.1: значение поля «Duration» (`splitBy`) — в поле `duration`;
 * `splitBy` теперь вход (его связь переходит по id). Остальные поля — как были.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1' && !('splitBy' in params)) return params;
	const { splitBy, ...rest } = params;
	return { ...rest, duration: rest.duration ?? seconds(splitBy) };
}
