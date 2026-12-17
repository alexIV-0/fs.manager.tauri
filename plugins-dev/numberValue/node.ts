// numberValue 0.1 — описание ноды (формат v2, openspec/changes/add-number-pick-plugins, design Д2).
// Сборщик выполняет этот файл при сборке и пишет node.json; id и линия — из plugin.json.
//
// «Число» отдаёт одно целое текстом: конкретное или случайное. Номера — с 0, как в массиве и в
// «Конкретном» у «Выбора из списка» (решение владельца 2026-12-17). Необязательный вход «Набор» —
// список по ссылке: файлы не читаются, нужна только длина — тогда случайное идёт от 0 до длины
// минус 1, а «От — до» не действует. Шаблоны сайта (innovation-hub add-playground-template-node)
// пишут выбор человека в «mode» и «value», «range» — пределы числа в шаблоне: id полей не менять.
//
// «От — до» видно только у «Случайного»: при «Конкретном» оно ничего не меняет. Скрыть его ещё и
// при подключённом наборе нельзя — условие показа по связи договор не умеет (FieldCondition — только
// по значениям полей), про набор говорит подсказка.

import { defineNode } from '../../kit/plugin/define';

/** Значения «mode» — их же знает run.ts и пишет сайт: менять только новой линией с upgrade. */
const MODE_FIXED = 'fixed';
const MODE_RANDOM = 'random';

export default defineNode({
	hosts: ['machine', 'site'],
	title: { ru: 'Число', en: 'Number' },
	description: {
		ru: 'Отдаёт одно целое число: конкретное или случайное. Подключён набор — случайное от 0 до числа его элементов минус 1 (номер в наборе), конкретное проверяется по нему. Файлы набора не читаются.',
		en: 'Gives one whole number: fixed or random. With a set connected, random goes from 0 to the set size minus 1 (an index in the set) and a fixed number is checked against it. Set files are not read.',
	},
	colorType: 'helpers',
	inputs: [
		{
			id: 'set',
			type: 'file',
			label: { ru: 'Набор', en: 'Set' },
			list: true,
			ref: true,
		},
	],
	outputs: [{ id: 'number', type: 'text', label: { ru: 'Число', en: 'Number' } }],
	fields: [
		{
			id: 'mode',
			kind: 'select',
			label: { ru: 'Режим', en: 'Mode' },
			hint: {
				ru: '«Конкретное» — отдать «Значение». «Случайное» — случайное целое в пределах «От — до», а с набором — номер от 0 до числа его элементов минус 1.',
				en: 'Fixed gives the value. Random gives a whole number within “From — To”, or an index from 0 to the set size minus 1 when a set is connected.',
			},
			default: MODE_FIXED,
			options: [
				{ value: MODE_FIXED, label: { ru: 'Конкретное', en: 'Fixed' } },
				{ value: MODE_RANDOM, label: { ru: 'Случайное', en: 'Random' } },
			],
		},
		{
			id: 'value',
			kind: 'number',
			label: { ru: 'Значение', en: 'Value' },
			hint: {
				ru: 'Целое от 0. С набором — номер в нём (первый — 0), не больше числа элементов минус 1, иначе нода остановится с ошибкой.',
				en: 'A whole number from 0. With a set — an index in it (the first is 0), at most the set size minus 1, otherwise the node stops with an error.',
			},
			default: 0,
			min: 0,
			step: 1,
			format: 'integer',
			showIf: { param: 'mode', in: [MODE_FIXED] },
		},
		{
			id: 'range',
			kind: 'range',
			label: { ru: 'От — до', en: 'From — To' },
			hint: {
				ru: 'Пределы случайного, включительно; в шаблоне — пределы слайдера. Подключён набор — не действует: номер от 0 до числа элементов набора минус 1.',
				en: 'Bounds of the random number, inclusive; in a template — the slider bounds. Ignored when a set is connected: the index goes from 0 to the set size minus 1.',
			},
			default: [0, 10],
			min: 0,
			max: 1000,
			step: 1,
			format: 'integer',
			showIf: { param: 'mode', in: [MODE_RANDOM] },
		},
	],
});
