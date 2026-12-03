// elementFromArray 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 1).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входов и полей — как у 0.1 (по ним идут связи графа).
//
// У 0.1 свойство «textInFName» было и чипами, и входом. В v2 это два места:
//   вход «textInFName» — тот же id, связи старых графов на месте. Вход, а не поле со связью:
//        поле со связью в программе принимает только строку, а 0.1 принимал файлы (тогда
//        ищется имя файла) — так связь осталась бы без места;
//   поле «nameText»    — чипы (значение «textInFName» 0.1 переводит upgrade).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

/** Что отдать — значения 0.1 как есть. Подпись только ru: в программе она — серая подсказка, как у 0.1. */
const MODES: readonly (readonly [string, string])[] = [
	['All', 'все'],
	['First', 'только первый'],
	['Last', 'только последний'],
	['Except First', 'все, кроме первого'],
	['Except Last', 'все, кроме последнего'],
	['Random', 'один случайный'],
];

const DEFAULT_MODE = 'All';

export default defineNode({
	hosts: ['machine', 'site'],
	title: { ru: 'Выбор из списка', en: 'Array works' },
	description: {
		ru: 'Отсеивает файлы по виду и тексту в имени и отдаёт все оставшиеся, первый, последний, все кроме первого или последнего или случайный.',
		en: 'Filters files by kind and text in the name, then gives all, first, last, all but first or last, or a random one.',
	},
	colorType: 'helpers',
	inputs: [
		{ id: 'inputFile', type: 'file', label: { ru: 'Файлы', en: 'Input Array' }, required: true, list: true },
		{
			id: 'textInFName',
			// Файл — ищется его имя без расширения; строка — как текст чипов (через запятую).
			type: ['file', 'text'],
			label: { ru: 'Текст в имени — со связи', en: 'Text in file name' },
		},
	],
	outputs: [{ id: 'files', type: 'file', label: { ru: 'Выбранные файлы', en: 'Files' }, list: true }],
	fields: [
		{
			id: 'fileType',
			kind: 'select',
			label: { ru: 'Вид файлов', en: 'File type' },
			hint: {
				ru: 'Берём из списка только файлы этого вида, остальные отбрасываем — выбор (First, Last и т.д.) идёт уже среди них. Пусто — участвуют все виды.',
				en: 'Only files of this kind take part. Empty — all kinds.',
			},
			default: '',
			optionsFrom: 'fileKinds',
		},
		{
			id: 'nameText',
			kind: 'tags',
			label: { ru: 'Текст в имени файла', en: 'Text in file name' },
			hint: {
				ru:
					'Файл проходит, если в его имени есть текст хотя бы одного чипа. Регистр не важен. Пришло что-то на вход ' +
					'«Текст в имени — со связи» — чипы не работают: ищется имя пришедшего файла или пришедший текст. Пусто — фильтра нет.',
				en: 'A file passes if its name contains any of the texts. Case-insensitive. Empty — no filter.',
			},
			default: [],
			free: true,
		},
		{
			id: 'excludeText',
			kind: 'checkbox',
			label: { ru: 'Кроме текста в имени', en: 'Except text in file name' },
			hint: {
				ru: 'Выключено — оставить файлы, в имени которых текст есть. Включено — наоборот, файлы, в имени которых его нет.',
				en: 'On — keep files whose name does not contain the text.',
			},
			default: false,
		},
		{
			id: 'ddm',
			kind: 'select',
			label: { ru: 'Что отдать', en: 'Select Option' },
			hint: { ru: 'Что отдать на выход из файлов, оставшихся после фильтров по виду и тексту.', en: 'What to give from the files left after the filters.' },
			default: DEFAULT_MODE,
			options: MODES.map(([value, ru]) => ({ value, label: { ru } })),
		},
	],
});

const VALUES = new Set(MODES.map(([value]) => value));

/** Чипы 0.1: список или строка «слово, слово» (старые ноды) — списком строк. */
function chips(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Перевод настроек с линии 0.1:
 *   - чипы «textInFName» → поле «nameText» (вход «textInFName» остался, связи на месте);
 *   - старые режимы-поиски «Text In fName» / «Exept text in fName» → «All» и галочка
 *     «Кроме текста» (так их понимал и 0.1);
 *   - вид файлов списком → первый; режим не из списка → «All».
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { textInFName, ...rest } = params;
	const out: RunParams = { ...rest };

	const type = Array.isArray(params.fileType) ? params.fileType[0] : params.fileType;
	out.fileType = typeof type === 'string' ? type : '';
	out.nameText = chips(rest.nameText ?? textInFName);

	let exclude = params.excludeText === true;
	let mode = typeof params.ddm === 'string' ? params.ddm : DEFAULT_MODE;
	if (mode === 'Text In fName') [exclude, mode] = [false, 'All'];
	else if (mode === 'Exept text in fName') [exclude, mode] = [true, 'All'];
	out.excludeText = exclude;
	out.ddm = VALUES.has(mode) ? mode : DEFAULT_MODE;
	return out;
}
