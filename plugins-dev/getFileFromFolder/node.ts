// getFileFromFolder 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 3).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json.
//
// Папка — ОДНА строка ноды, как `inputFolder` у 0.1: и выбор папки, и вход, куда приходит
// папка от предыдущей ноды (`selectFile` с типом `folders`). Путь со связи идёт ПЕРЕД
// выбранной папкой, поэтому поле объявлено `input` + `linkList`: связь приходит списком
// в `inputs.inputFolder`, собственные части — в `params.inputFolder`.
//
// Папка — источник, а не путь результата, поэтому не `saveTo` (его разбирает хозяин в
// `ctx.output`, и связь в `run` не доходит). И не `path`: в папке бывают маски (алиасы
// путей). Ближайший вид — метки (`tags`) со своим вводом; варианты — служебные слова
// автокомплита NODE_WIN, как у 0.1 (папки проекта, своя папка). Нода только машинная.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

/** «Что искать» по умолчанию: у 0.1 умолчания не было (свойство обязательное). */
const DEFAULT_SEARCH = 'files';

export default defineNode({
	// Папки проекта и облачное зеркало — машина.
	hosts: ['machine'],
	title: { ru: 'Файлы из папки', en: 'Get File From Folder' },
	description: {
		ru: 'Ищет в папке файлы нужного вида или подпапки; может взять случайные.',
		en: 'Finds files of a kind or subfolders in a folder; can pick random ones.',
	},
	colorType: 'helpers',
	inputs: [],
	outputs: [{ id: 'files', type: 'file', label: { ru: 'Найденное', en: 'Files' }, typeFrom: 'searchType' }],
	fields: [
		{
			// Прежний id свойства 0.1 — связь `folders → Input Folder` остаётся на месте.
			id: 'inputFolder',
			kind: 'tags',
			label: { ru: 'Input Folder', en: 'Input Folder' },
			hint: {
				ru:
					'Путь до папки с файлами или футажами. Это может быть путь до папка внутри папки IN, или если не указан - выбрать любую папку на диске. ' +
					'Поддерживается относительная навигация от папки проекта: ../ — на уровень выше, ../../ — на два и т.д. (Tab — зайти в папку, Enter — зафиксировать). ' +
					'Пришёл путь на вход «Input Folder» — папка считается от него, без него — от папки проекта.',
				en: 'Folder to search in, relative to the project (or to the linked folder), or any folder on disk.',
			},
			default: [],
			// Служебные слова автокомплита NODE_WIN, как у 0.1.
			options: [{ value: '#folders' }, { value: 'Custom Folder...' }],
			free: true,
			// Папка от предыдущей ноды — списком, перед собственными частями.
			input: true,
			linkList: true,
			required: true,
		},
		{
			id: 'searchType',
			kind: 'select',
			label: { ru: 'Что искать', en: 'searchType' },
			hint: {
				ru:
					'Что взять из папки. Только одно значение:<br>тип файла — только файлы этого типа;<br><font color="#ffff00">files</font> — все файлы любого типа;' +
					'<br><font color="#ffff00">all</font> — всё подряд: и файлы, и подпапки;<br><font color="#ffff00">folders</font> — только подпапки.',
				en: 'A file kind, files (any file), all (files and subfolders) or folders.',
			},
			default: DEFAULT_SEARCH,
			optionsFrom: 'fileKinds',
			options: [
				{ value: 'files', label: { ru: 'все файлы', en: 'files' } },
				{ value: 'all', label: { ru: 'файлы и подпапки', en: 'all' } },
				{ value: 'folders', label: { ru: 'подпапки', en: 'folders' } },
			],
		},
		{
			id: 'searchInRandomFolder',
			kind: 'checkbox',
			label: { ru: 'Искать в случайной подпапке', en: 'Search in Random Folder' },
			hint: {
				ru: 'Перед поиском зайти в случайную подпапку выбранной папки. Нет подпапок — ищем в самой папке. Это не относится к рекурсивному поиску.',
				en: 'Search inside a random subfolder of the folder.',
			},
			default: false,
		},
		{
			id: 'recursiveSearch',
			kind: 'checkbox',
			label: { ru: 'Искать в подпапках', en: 'Recursive Search' },
			hint: { ru: 'Рекурсивный поиск по подпапкам. Начало поиска будет зависить от предыдущих выборов.', en: 'Search subfolders too.' },
			default: false,
		},
		{
			id: 'oneRandomeFile',
			kind: 'checkbox',
			label: { ru: 'Один случайный', en: 'Get One Random File' },
			hint: { ru: 'Вернем только один рандомный файл, а не весь список файлов', en: 'Output one random item instead of all.' },
			default: false,
		},
		{
			id: 'countRange',
			kind: 'range',
			label: { ru: 'Сколько взять', en: 'File Count Range' },
			hint: {
				ru:
					'Диапазон количества файлов для возврата. Оба значения 0 — вернём все файлы. Случайное целое число в пределах диапазона. ' +
					'Если файлов меньше — берём максимум без повторений.',
				en: 'How many random items to output; 0–0 — all.',
			},
			format: 'integer',
			min: 0,
			max: 10,
			step: 1,
			default: [0, 0],
			input: true,
		},
	],
});

function strings(value: unknown): string[] | undefined {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	if (typeof value === 'string') return value === '' ? [] : [value];
	return undefined;
}

/** Непустой список: пустое значение одного поля не должно перекрывать значение другого. */
function firstNonEmpty(...lists: (string[] | undefined)[]): string[] {
	return lists.find((list) => list && list.length > 0) ?? [];
}

function range(value: unknown): [number, number] | undefined {
	if (!Array.isArray(value) || value.length !== 2) return undefined;
	const [a, b] = value.map((v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN));
	return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : undefined;
}

/**
 * Перевод настроек с линии 0.1:
 *   - `inputFolder` — по-прежнему выбор папки (тот же id; связь графа тоже на нём);
 *     у промежуточной сборки 0.2 папка была в `folderMask` — переносим и её;
 *   - `searchType` — одно значение вместо списка из одного; пусто — «files»;
 *   - галочки — true/false, `countRange` — пара чисел, иначе [0, 0].
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { inputFolder, folderMask, searchType, searchInRandomFolder, recursiveSearch, oneRandomeFile, countRange, ...rest } = params;
	const kind = Array.isArray(searchType) ? searchType[0] : searchType;
	return {
		...rest,
		// Папка 0.1 лежала в `inputFolder`; в промежуточной сборке 0.2 — в `folderMask`.
		inputFolder: firstNonEmpty(strings(inputFolder), strings(folderMask)),
		searchType: typeof kind === 'string' && kind.trim() !== '' ? kind.trim() : DEFAULT_SEARCH,
		searchInRandomFolder: Boolean(searchInRandomFolder),
		recursiveSearch: Boolean(recursiveSearch),
		oneRandomeFile: Boolean(oneRandomeFile),
		countRange: range(countRange) ?? [0, 0],
	};
}
