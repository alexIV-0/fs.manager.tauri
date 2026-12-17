// elementFromArray 0.3 — описание ноды (формат v2, openspec/changes/plugin-list-by-reference).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входов и полей — как у 0.1 и 0.2 (по ним идут связи графа).
//
// Одна нода вместо «Отбора» сайта и «Выбора из списка» 0.2 — у обоих хозяев одинаково:
//   вход «inputFile» — ПО ССЫЛКЕ (`ref`): хозяин файлы не скачивает, выбранные уходят дальше
//        теми же файлами (на сайте — с подписью и связью с библиотекой);
//   поле «textInFName» — текст со связью НА САМОМ ПОЛЕ (`fromFile: 'name'`): пришёл файл —
//        хозяин подставит его имя без расширения, текст — как есть. У 0.2 это был отдельный
//        вход с тем же id, а чипы — поле «nameText»: upgrade склеивает чипы в строку, связь
//        старого графа переходит на поле (тот же id);
//   «Что взять» — режимы 0.2 плюс «Все, перемешать», у «Случайные» — число перед выбором
//        («[ 3 ] [Случайных ▾]», поле «count» с `inlineBefore`);
//   «Конкретный» (add-number-pick-plugins, решение владельца 2026-12-17) — элемент с номером
//        «index» (с 0, как в массиве); у номера вход: номер может прийти от «Числа» (numberValue).
//        Новый вариант и поле не меняют прежние настройки — линия та же.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

/** Что взять — значения 0.1/0.2 как есть плюс «Shuffle». Подписи — как у «Отбора» сайта. */
const MODES: readonly (readonly [string, string, string])[] = [
	['All', 'Все', 'All'],
	['First', 'Первый', 'First'],
	['Last', 'Последний', 'Last'],
	['Except First', 'Все, кроме первого', 'All but first'],
	['Except Last', 'Все, кроме последнего', 'All but last'],
	['Random', 'Случайные', 'Random'],
	['Shuffle', 'Все, перемешать', 'All, shuffled'],
	['Index', 'Конкретный', 'Specific'],
];

const DEFAULT_MODE = 'All';
const RANDOM = 'Random';
const INDEX = 'Index';

/** Сколько случайных — как `count` у «Отбора»: целое 1…100 (те же границы — в run.ts). */
const COUNT_MIN = 1;
const COUNT_MAX = 100;

export default defineNode({
	hosts: ['machine', 'site'],
	title: { ru: 'Выбор из списка', en: 'Array works' },
	description: {
		ru: 'Отбирает из списка файлы по виду и по тексту в подписи или имени и отдаёт все, первый, последний, все кроме первого или последнего, несколько случайных или все вперемешку. Файлы не скачивает: выбранные уходят дальше теми же файлами.',
		en: 'Picks files from a list by kind and by text in the label or name, then gives all, first, last, all but first or last, several random or all shuffled. Files are passed on by reference, not copied.',
	},
	colorType: 'helpers',
	inputs: [{ id: 'inputFile', type: 'file', label: { ru: 'Файлы', en: 'Input Array' }, required: true, list: true, ref: true }],
	outputs: [{ id: 'files', type: 'file', label: { ru: 'Выбранные файлы', en: 'Files' }, list: true }],
	fields: [
		{
			id: 'fileType',
			kind: 'select',
			label: { ru: 'Вид файлов', en: 'File type' },
			hint: {
				ru: 'Берём из списка только файлы этого вида, остальные отбрасываем — выбор («Первый», «Случайные» и т.д.) идёт уже среди них. Пусто — участвуют все виды.',
				en: 'Only files of this kind take part. Empty — all kinds.',
			},
			default: '',
			optionsFrom: 'fileKinds',
		},
		{
			id: 'textInFName',
			kind: 'text',
			label: { ru: 'Подпись или имя содержит', en: 'Label or name contains' },
			hint: {
				ru:
					'Слова через запятую: файл проходит, если его подпись или имя (без расширения) содержит хоть одно. Регистр не важен. ' +
					'Сюда можно подключить связь: текст — как есть, файл — его имя без расширения. Пусто — фильтра нет.',
				en: 'Comma-separated words: a file passes if its label or name contains any of them. Case-insensitive. A linked file gives its name. Empty — no filter.',
			},
			default: '',
			input: true,
			fromFile: 'name',
		},
		{
			id: 'excludeText',
			kind: 'checkbox',
			label: { ru: 'Наоборот — без этого текста', en: 'Reverse — without this text' },
			hint: {
				ru: 'Выключено — оставить файлы, в подписи или имени которых текст есть. Включено — наоборот, файлы, где его нет.',
				en: 'On — keep files whose label and name do not contain the text.',
			},
			default: false,
		},
		{
			id: 'ddm',
			kind: 'select',
			label: { ru: 'Что взять', en: 'What to take' },
			hint: {
				ru: 'Что отдать из файлов, оставшихся после фильтров по виду и тексту. «Случайные» — без повторов, число — перед выбором. «Конкретный» — файл с этим номером, считая с 0; номер может прийти связью, например от «Числа».',
				en: 'What to give from the files left after the filters. Random — without repeats, the number is before the choice. Specific — the file with this number, counting from 0; the number can come by a link, e.g. from “Number”.',
			},
			default: DEFAULT_MODE,
			options: MODES.map(([value, ru, en]) =>
				value === RANDOM
					? { value, label: { ru, en }, countLabel: { one: { ru: 'Случайный', en: 'Random' }, many: { ru: 'Случайных', en: 'Random' } } }
					: { value, label: { ru, en } },
			),
		},
		// Число — в строке «Что взять», перед выбором: «[ 3 ] [Случайных ▾]».
		{
			id: 'count',
			kind: 'number',
			label: { ru: 'Сколько случайных', en: 'How many random' },
			default: 1,
			min: COUNT_MIN,
			max: COUNT_MAX,
			step: 1,
			format: 'integer',
			showIf: { param: 'ddm', in: [RANDOM] },
			inlineBefore: 'ddm',
		},
		// Номер «Конкретного» — в той же строке, со связью: «[ 0 ] [Конкретный ▾]».
		{
			id: 'index',
			kind: 'number',
			label: { ru: 'Номер', en: 'Number' },
			hint: {
				ru: 'Какой файл взять, считая с 0 (первый — 0). Сюда подключается «Число». Номер за концом списка — нода остановится с ошибкой.',
				en: 'Which file to take, counting from 0 (the first is 0). Connect “Number” here. A number past the end of the list stops the node with an error.',
			},
			default: 0,
			min: 0,
			step: 1,
			format: 'integer',
			showIf: { param: 'ddm', in: [INDEX] },
			inlineBefore: 'ddm',
			input: true,
		},
	],
});

const VALUES = new Set(MODES.map(([value]) => value));

/** Чипы 0.1/0.2: список или строка «слово, слово» (старые ноды) — списком строк. */
function chips(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * 0.1 → 0.2, как делал upgrade 0.2:
 *   - чипы «textInFName» → поле «nameText»;
 *   - старые режимы-поиски «Text In fName» / «Exept text in fName» → «All» и галочка
 *     «Кроме текста» (так их понимал и 0.1);
 *   - вид файлов списком → первый; режим не из списка → «All».
 */
function from01(params: RunParams): RunParams {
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

/**
 * 0.2 → 0.3:
 *   - чипы «nameText» → строка через «, » в поле «textInFName» (слова и так режутся по
 *     запятой — смысл тот же); «nameText» убирается. Связь старого входа «textInFName»
 *     программа и сайт переводят на поле с тем же id;
 *   - «count» — 1: прежний «Random» отдавал один файл;
 *   - вид файлов списком → первый; режим не из списка → «All».
 */
function from02(params: RunParams): RunParams {
	const { nameText, ...rest } = params;
	const out: RunParams = { ...rest };
	const words = chips(nameText)
		.map((w) => w.trim())
		.filter(Boolean);
	out.textInFName = words.length ? words.join(', ') : typeof rest.textInFName === 'string' ? rest.textInFName : '';

	const type = Array.isArray(params.fileType) ? params.fileType[0] : params.fileType;
	out.fileType = typeof type === 'string' ? type : '';
	out.excludeText = params.excludeText === true;
	out.ddm = typeof params.ddm === 'string' && VALUES.has(params.ddm) ? params.ddm : DEFAULT_MODE;
	out.count = 1;
	return out;
}

/**
 * Перевод настроек: с 0.1 — сначала как это делал 0.2, затем 0.2 → 0.3 (сборки 0.2 может не
 * быть у хозяина — тогда цепочка начинается прямо с 0.3); с 0.2 — 0.2 → 0.3. Уже новые
 * настройки — как есть.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine === '0.1') return from02(from01(params));
	if (fromLine === '0.2') return from02(params);
	return params;
}
