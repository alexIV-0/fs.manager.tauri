// retimeVA 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 2).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входа и полей — как у линии 0.1: по ним идут связи графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { convertTimecodeToSeconds } from '../../kit/utils/timecode';

export default defineNode({
	// Перекодирует видео (setpts, tpad) — только машина.
	hosts: ['machine'],
	title: { ru: 'Длительность видео и звука', en: 'Retime VA' },
	description: {
		ru: 'Подгоняет видео или звук под заданную длительность: ускоряет, замедляет, обрезает или продлевает последним кадром и тишиной.',
		en: 'Fits a video or audio file to the given duration: speeds up, slows down, trims or extends it.',
	},
	colorType: 'ffmpeg',
	inputs: [{ id: 'inputVA', type: ['video', 'audio'], label: { ru: 'Видео или звук', en: 'Input Video/Audio File' }, required: true }],
	outputs: [{ id: 'retimed', type: ['video', 'audio'], label: { ru: 'Файл новой длительности', en: 'Retimed File' } }],
	fields: [
		{
			id: 'timecode',
			kind: 'timecode',
			label: { ru: 'Длительность', en: 'Set timecode' },
			hint: {
				ru: 'Задаем финальный таймкод для файла. Лучше если он будет задаваться из другого файла через ноду Timecode. Ноль — файл пропускается.',
				en: 'Target duration. Zero — the file is skipped.',
			},
			default: 0,
			min: 0,
			input: true,
		},
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Путь до финального файла. Пусто — в рабочую папку, имя «<имя> (XXX)» с расширением исходника.',
				en: 'Where to save the result.',
			},
			default: [],
			input: true,
		},
		{
			id: 'speedUp',
			kind: 'checkbox',
			label: { ru: 'Ускорять', en: 'SpeedUp' },
			hint: {
				ru: 'Ускоряем файл если длительность оказалась больше необходимой. Либо он будет просто обрезан.',
				en: 'Speed up a longer file instead of trimming it.',
			},
			default: false,
		},
		{
			// Имя с большой буквы — как у линии 0.1 (графы хранят его).
			id: 'SlowDown',
			kind: 'checkbox',
			label: { ru: 'Замедлять', en: 'SlowDown' },
			hint: {
				ru: 'Замедляем файл если длительность оказалась меньше необходимой. Либо в конце будет просто статичный кадр',
				en: 'Slow down a shorter file instead of holding the last frame.',
			},
			default: false,
		},
	],
});

/** Секунды из сохранённого таймкода: число, строка таймкода или список из одного значения. */
function seconds(value: unknown): number {
	const v = Array.isArray(value) ? value[0] : value;
	const n = typeof v === 'number' ? v : typeof v === 'string' ? convertTimecodeToSeconds(v) : 0;
	return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Список частей пути «Куда сохранить»: одна строка — часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/** Галочка: v1 хранил true/false; незнакомое — умолчание (выключено). */
const flag = (value: unknown): boolean => value === true || value === 'true';

/**
 * Перевод настроек с линии 0.1. Имена полей те же; значения приводятся к виду полей v2:
 * таймкод — секунды числом, «Куда сохранить» — список строк, галочки — true/false.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	return {
		...params,
		timecode: seconds(params.timecode),
		targetPath: parts(params.targetPath),
		speedUp: flag(params.speedUp),
		SlowDown: flag(params.SlowDown),
	};
}
