// timecode 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 1).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входа и полей — как у 0.1 (по ним идут связи графа).
//
// Только машина: вариант «Scene timecode» ищет склейки сцен (`ctx.machine.ffmpeg.detectScenes`),
// у сайта такой возможности нет — см. шапку run.ts.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

/** Варианты — значения 0.1 как есть: их хранят графы и по ним работает run.ts. */
const OPERATIONS: readonly (readonly [string, string])[] = [
	['Set', 'Задать: свой таймкод или длительности файлов как есть'],
	['Max', 'Наибольшая длительность'],
	['Min', 'Наименьшая длительность'],
	['Summ', 'Сумма длительностей'],
	['Scene timecode', 'Склейки сцен первого видео и его конец'],
];

const DEFAULT_OPERATION = 'Set';

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Таймкод', en: 'Timecode' },
	description: {
		ru: 'Таймкод для следующих нод: свой, длительность файла, наибольшая, наименьшая или сумма длительностей, склейки сцен.',
		en: 'A timecode for the next nodes: your own, file duration, max, min or sum of durations, scene cuts.',
	},
	colorType: 'helpers',
	inputs: [
		{
			id: 'inputFile',
			type: ['video', 'audio'],
			label: { ru: 'Файлы', en: 'Input File' },
		},
	],
	outputs: [{ id: 'timecode', type: 'timecode', label: { ru: 'Таймкод', en: 'Timecode' }, list: true }],
	fields: [
		{
			id: 'operation',
			kind: 'select',
			label: { ru: 'Что взять', en: 'Type' },
			hint: {
				ru:
					'Set — свой таймкод, а если пришли файлы — их длительности как есть. Max, Min, Summ — наибольшая, наименьшая ' +
					'длительность или их сумма. Scene timecode — склейки сцен первого видео или звука и его длительность.',
				en: 'Set — your own timecode or file durations as is; Max, Min, Summ; Scene timecode — scene cuts.',
			},
			default: DEFAULT_OPERATION,
			options: OPERATIONS.map(([value, ru]) => ({ value, label: { ru, en: value } })),
		},
		{
			id: 'splitBy',
			kind: 'timecode',
			label: { ru: 'Свой таймкод', en: 'Set timecode' },
			hint: {
				ru: 'Таймкод, когда на вход не пришло ни одного файла (и для Set, если ни один файл не подошёл).',
				en: 'Used when no files come to the input.',
			},
			default: 0,
		},
	],
});

const VALUES = new Set(OPERATIONS.map(([value]) => value));

/**
 * Перевод настроек с линии 0.1: имена те же. Вариант списком — первый; незнакомый —
 * умолчание «Set» (из интерфейса 0.1 такой не выбрать). Таймкод строкой («00:01:30»)
 * переводит в секунды хозяин при запуске.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const out: RunParams = { ...params };
	const op = Array.isArray(params.operation) ? params.operation[0] : params.operation;
	out.operation = typeof op === 'string' && VALUES.has(op) ? op : DEFAULT_OPERATION;
	return out;
}
