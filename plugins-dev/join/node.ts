// join 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 2).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входа и полей — как у линии 0.1: по ним идут связи графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { convertTimecodeToSeconds } from '../../kit/utils/timecode';

const JOIN_TYPES = ['Sequentially', 'Random'];
const DEFAULT_JOIN_TYPE = 'Sequentially';
const FADE_MAX = 10;

export default defineNode({
	// Только машина: совместимость файлов решают полные сведения ffmpeg.getInfo программы
	// (кодеки, time_base, частоты, звук, поворот, цвет) — у MediaInfo договора их нет; файлы
	// не под эталон и склейка с переходом перекодируются.
	hosts: ['machine'],
	title: { ru: 'Склейка видео и звука', en: 'Join VA' },
	description: {
		ru:
			'Склеивает видео или звук друг за другом в один файл. Несовместимые файлы приводятся к самому частому формату; ' +
			'с длительностью файлы повторяются по кругу, пока её не наберут; можно плавный переход между файлами.',
		en: 'Joins video or audio files one after another into one file.',
	},
	colorType: 'ffmpeg',
	inputs: [{ id: 'inputFile', type: ['video', 'audio'], label: { ru: 'Файлы', en: 'Input File' }, required: true, list: true }],
	outputs: [{ id: 'joined', type: ['video', 'audio'], label: { ru: 'Склеенный файл', en: 'Joined File' } }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Путь до финального файла. Пусто — в рабочую папку, имя «<имя первого файла> (join XXX)» с его расширением.',
				en: 'Where to save the result.',
			},
			default: [],
			input: true,
		},
		{
			id: 'joinType',
			kind: 'select',
			label: { ru: 'Порядок', en: 'Join Type' },
			hint: { ru: 'Как соединяем файлы: последовательно или в случайном порядке.', en: 'Files order: sequential or random.' },
			default: DEFAULT_JOIN_TYPE,
			options: [
				{ value: 'Sequentially', label: { ru: 'По порядку', en: 'Sequentially' } },
				{ value: 'Random', label: { ru: 'Случайно', en: 'Random' } },
			],
		},
		{
			id: 'finalTimecode',
			kind: 'timecode',
			label: { ru: 'Длительность', en: 'Set min Duration' },
			hint: {
				ru:
					'Если таймкод не указан — собираем все файлы с учетом последовательности.\n' +
					'Если тайм код указан или приходит из другого места, то собираем файлы с учетом этой длительности.\n' +
					'Т.е. они могут повторятся, если файлов нехватает до указанной длительности',
				en: 'Zero — all files once. Otherwise files repeat until the duration is reached.',
			},
			default: 0,
			min: 0,
			input: true,
		},
		{
			id: 'autoFade',
			kind: 'slider',
			label: { ru: 'Переход, с', en: 'Set Fade Transition Time' },
			hint: {
				ru:
					'Определяет fade между файлами\nДля аудио файлов - это плавное наложение друг на друга,\n' +
					'для видео - плавный микс между файлами на указанное количество секунд',
				en: 'Crossfade between files, seconds.',
			},
			default: 0,
			min: 0,
			max: FADE_MAX,
			step: 0.5,
		},
	],
});

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);

/** Число из сохранённого значения (число или строка), иначе `fallback`. */
function toNumber(value: unknown, fallback: number): number {
	const v = first(value);
	const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
	return Number.isFinite(n) ? n : fallback;
}

/** Секунды из сохранённого таймкода: число или строка таймкода. */
function seconds(value: unknown): number {
	const v = first(value);
	const n = typeof v === 'number' ? v : typeof v === 'string' ? convertTimecodeToSeconds(v) : 0;
	return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Список частей пути «Куда сохранить»: одна строка — часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Перевод настроек с линии 0.1. Имена полей те же; значения приводятся к виду полей v2:
 * порядок — один из вариантов (незнакомое — «по порядку», как и делал 0.1), длительность —
 * секунды числом, переход — число в пределах ползунка, «Куда сохранить» — список строк.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const joinType = first(params.joinType);
	return {
		...params,
		targetPath: parts(params.targetPath),
		joinType: typeof joinType === 'string' && JOIN_TYPES.includes(joinType) ? joinType : DEFAULT_JOIN_TYPE,
		finalTimecode: seconds(params.finalTimecode),
		autoFade: Math.min(FADE_MAX, Math.max(0, toNumber(params.autoFade, 0))),
	};
}
