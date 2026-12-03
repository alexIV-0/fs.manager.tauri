// sortByType 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 1).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входа и полей — как у 0.1 (по ним идут связи графа).
//
// Только машина: сортировка по дате берёт время изменения файла (`ctx.machine.fs.stat`) —
// см. шапку run.ts.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

/** Способы — значения 0.1 как есть: их хранят графы и по ним работает run.ts. */
const METHODS: readonly (readonly [string, string])[] = [
	['StartNumber', 'Число в начале имени'],
	['EndNumber', 'Число в конце имени'],
	['Name', 'Имя файла'],
	['Date', 'Дата изменения'],
];

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Сортировка файлов', en: 'Sorting By Type' },
	description: {
		ru: 'Сортирует пришедшие файлы: по числу в начале или в конце имени, по имени или по дате изменения.',
		en: 'Sorts the incoming files by a number at the start or end of the name, by name or by modification date.',
	},
	colorType: 'helpers',
	inputs: [{ id: 'inputFile', type: 'file', label: { ru: 'Файлы', en: 'Input File' }, required: true, list: true }],
	outputs: [{ id: 'files', type: 'file', label: { ru: 'Файлы по порядку', en: 'Sorted Files' }, list: true }],
	fields: [
		{
			id: 'sortBy',
			kind: 'select',
			label: { ru: 'Как сортировать', en: 'Sort By' },
			hint: {
				ru: 'Число в начале имени файла, число в конце имени, имя файла или дата изменения. Нет числа — считается 0.',
				en: 'Number at the start or end of the file name, file name, or modification date.',
			},
			default: 'StartNumber',
			options: METHODS.map(([value, ru]) => ({ value, label: { ru, en: value } })),
		},
		{
			id: 'sortDirection',
			kind: 'checkbox',
			label: { ru: 'По возрастанию', en: 'Directional' },
			hint: {
				ru: 'Включено — по возрастанию (А → Я, 1 → 99). Выключено — в обратном порядке.',
				en: 'On — ascending (A → Z, 1 → 99). Off — reverse order.',
			},
			default: true,
		},
	],
});

const VALUES = new Set(METHODS.map(([value]) => value));

/**
 * Перевод настроек с линии 0.1: имена те же. Способ списком — первый; незнакомый или
 * пустой — «Name», как его понимал 0.1 (`pickMethod`; «Size» код 0.1 знал, но в списке его
 * не было). Направление: выключено только `false`, как у 0.1.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const out: RunParams = { ...params };
	const method = Array.isArray(params.sortBy) ? params.sortBy[0] : params.sortBy;
	out.sortBy = typeof method === 'string' && VALUES.has(method) ? method : 'Name';
	if ('sortDirection' in params) out.sortDirection = params.sortDirection !== false;
	return out;
}
