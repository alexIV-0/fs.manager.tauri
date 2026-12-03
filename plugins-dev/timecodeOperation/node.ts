// timecodeOperation 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 1).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входа и полей — как у 0.1 (по ним идут связи графа).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

/** Операции — значения 0.1 как есть: их хранят графы и по ним работает run.ts. */
const OPERATIONS: readonly (readonly [string, string])[] = [
	['＋ Summ', 'Прибавить'],
	['－ Substract', 'Вычесть'],
	['✕ Multiply', 'Умножить'],
	['÷ Divide', 'Разделить'],
];

const DEFAULT_OPERATION = '＋ Summ';

export default defineNode({
	hosts: ['machine', 'site'],
	title: { ru: 'Действие с таймкодом', en: 'Timecode Operation' },
	description: {
		ru: 'Сложение, вычитание, умножение и деление таймкода из предыдущей ноды. На выходе — новый таймкод в секундах.',
		en: 'Add, subtract, multiply or divide the timecode from the previous node.',
	},
	colorType: 'helpers',
	inputs: [
		{
			id: 'inputFile',
			// Таймкод в секундах или строкой: выход Timecode (обе линии) и любой текст.
			type: ['timecode', 'text'],
			label: { ru: 'Таймкод', en: 'Main Timecode' },
			required: true,
		},
	],
	outputs: [{ id: 'timecode', type: 'timecode', label: { ru: 'Таймкод', en: 'Timecode' } }],
	fields: [
		{
			id: 'operation',
			kind: 'select',
			label: { ru: 'Действие', en: 'Operation' },
			hint: { ru: 'Простые математические операции над таймкодом.', en: 'Simple math on the timecode.' },
			default: DEFAULT_OPERATION,
			options: OPERATIONS.map(([value, ru]) => ({ value, label: { ru, en: value } })),
		},
		{
			id: 'slider',
			kind: 'slider',
			label: { ru: 'Значение', en: 'Value' },
			hint: {
				ru:
					'Второе число операции: секунды — чтобы прибавить или вычесть, или просто число — чтобы умножить или разделить. ' +
					'Можно подать другой таймкод связью. Работает только первый входящий таймкод.',
				en: 'Second operand: seconds to add or subtract, or a number to multiply or divide by.',
			},
			default: 0,
			min: 0,
			max: 10,
			step: 1,
			input: true,
		},
	],
});

const VALUES = new Set(OPERATIONS.map(([value]) => value));

/**
 * Перевод настроек с линии 0.1: имена и значения те же. Операция не из списка —
 * умолчание; значение-строка с числом — числом, не число — 0 (как `Number(...)` у 0.1
 * давал бы NaN, а поле число не хранит).
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const out: RunParams = { ...params };
	const op = Array.isArray(params.operation) ? params.operation[0] : params.operation;
	out.operation = typeof op === 'string' && VALUES.has(op) ? op : DEFAULT_OPERATION;
	if ('slider' in params) {
		const n = typeof params.slider === 'number' ? params.slider : Number(params.slider);
		out.slider = Number.isFinite(n) ? n : 0;
	}
	return out;
}
