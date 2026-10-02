// checkFolder — проверяет состав папки и пропускает её дальше без изменений.
//
// Зачем: обработка начинается с одного элемента в IN, поэтому набор файлов
// собирают в папку с дефисом в начале имени (такие mainSearch пропускает) и
// наполняют постепенно. Правильность набора при этом держится только на том, кто
// наполняет. Эта нода делает набор проверяемым: объявляет, чего и сколько должно
// лежать в папке, а сайт по тому же объявлению строит форму сбора.
//
// Провал = исключение. Дальше работает ядро: шаг помечается неуспешным, и
// `markFolderAsError` (src/PROCESSING/processItem.ts) возвращает папке дефис в
// начало имени — повторно в обработку она не пойдёт, пока человек не разберётся.
// Поэтому здесь важен ТЕКСТ ошибки: он единственное, что объяснит, чего не хватило.

import path from 'path';
import type { PluginContext } from '../../src/PluginAPI/host';

/** Строка требования из `controlType: 'folderRequirements'` (см. definitions/types.ts). */
interface RequirementRow {
	id: string;
	label?: string;
	/** Подходит файл любого из типов; подпапка — ровно `['folder']`. */
	types?: string[];
	/** Формат старых графов: один тип. Читается как `[type]`. */
	type?: string;
	op: '=' | '>=';
	count: number;
	children?: RequirementRow[];
}

const FOLDER_TYPE = 'folder';

/** Типы строки с учётом старого формата (двойник `rowTypes` из definitions/types.ts — плагин собирается отдельно). */
function rowTypes(row: RequirementRow): string[] {
	const raw = Array.isArray(row.types) ? row.types : typeof row.type === 'string' ? [row.type] : [];
	return [...new Set(raw.filter((t) => typeof t === 'string' && t !== ''))];
}

function opHolds(actual: number, op: RequirementRow['op'], expected: number): boolean {
	return op === '=' ? actual === expected : actual >= expected;
}

/** Человекочитаемое имя строки для текста ошибки. */
function rowName(row: RequirementRow): string {
	const types = rowTypes(row).join(' | ');
	return row.label?.trim() ? `${row.label} (${types})` : types;
}

/**
 * Проверяет один уровень. Возвращает список претензий — пустой, если всё сошлось.
 * `where` — путь для текста ошибки, чтобы во вложенных папках было видно, где именно.
 */
async function checkLevel(
	folder: string,
	rows: RequirementRow[],
	typeOfFile: Record<string, string[]>,
	fs: PluginContext['fs'],
	where: string,
): Promise<string[]> {
	const problems: string[] = [];

	for (const row of rows) {
		const types = rowTypes(row);
		if (types.length === 0) {
			problems.push(`${where}: у требования «${row.label || row.id}» не задан тип`);
			continue;
		}
		if (types.includes(FOLDER_TYPE) && types.length > 1) {
			problems.push(`${where}: требование «${rowName(row)}» смешивает папку с типами файлов — слот либо файл, либо папка`);
			continue;
		}
		if (types[0] === FOLDER_TYPE) {
			// Подпапка считается подходящей, только если её собственные требования
			// выполнены целиком. Иначе «2 подпапки» проходило бы при двух пустых.
			const names = await fs.folders(folder);
			const children = row.children ?? [];

			let matching = 0;
			for (const name of names) {
				const sub = path.join(folder, name);
				if (children.length === 0) {
					matching++;
					continue;
				}
				const subProblems = await checkLevel(sub, children, typeOfFile, fs, `${where}/${name}`);
				if (subProblems.length === 0) matching++;
			}

			if (!opHolds(matching, row.op, row.count)) {
				problems.push(
					`${where}: подходящих подпапок «${rowName(row)}» — ${matching}, нужно ${row.op} ${row.count}` +
						(children.length > 0 ? ' (подпапка считается подходящей, только если её содержимое тоже сошлось)' : ''),
				);
			}
			continue;
		}

		// Файл подходит, если его расширение есть у ЛЮБОГО из типов строки.
		const missing = types.filter((t) => (typeOfFile?.[t] ?? []).length === 0);
		if (missing.length > 0) {
			// Тип есть в требовании, но не в настройках проекта — расширений нет, и
			// подошло бы что угодно или ничто. Молчать тут нельзя: это рассинхрон
			// словаря типов, а не «файлов не хватило».
			problems.push(`${where}: тип «${missing.join('», «')}» не найден в настройках типов файлов — проверить его нечем`);
			continue;
		}
		const exts = [...new Set(types.flatMap((t) => typeOfFile[t]))];

		const files = await fs.filesByExt(folder, exts, false);
		if (!opHolds(files.length, row.op, row.count)) {
			problems.push(`${where}: файлов «${rowName(row)}» — ${files.length}, нужно ${row.op} ${row.count}`);
		}
	}

	return problems;
}

export async function checkFolder(_item: any, _description: any, ctx: PluginContext): Promise<string[]> {
	const { fs, sendToMW } = ctx;

	const folders: string[] = _item.import?.inputFolder ?? [];
	if (folders.length === 0) {
		throw new Error('[checkFolder] На вход не пришло ни одной папки');
	}

	const rows: RequirementRow[] = _item.requirements?.rows ?? [];
	if (rows.length === 0) {
		throw new Error('[checkFolder] Не задано ни одного требования — проверять нечего');
	}

	const typeOfFile = (_description.typeOfFile ?? {}) as Record<string, string[]>;
	const allProblems: string[] = [];

	for (const folder of folders) {
		sendToMW('statusbar', { text: `${_description.infoText}: [check folder]\n${path.basename(folder)}` });

		if (!(await fs.existsFolder(folder))) {
			allProblems.push(`${path.basename(folder)}: это не папка (или её нет)`);
			continue;
		}
		allProblems.push(...(await checkLevel(folder, rows, typeOfFile, fs, path.basename(folder))));
	}

	if (allProblems.length > 0) {
		throw new Error(`[checkFolder] Папка укомплектована не полностью:\n${allProblems.map((p) => `• ${p}`).join('\n')}`);
	}

	sendToMW('log', { level: 'info', text: `[checkFolder] Состав папки сошёлся: ${folders.map((f) => path.basename(f)).join(', ')}` });

	// Пропускаем вход дальше как есть — нода ничего в папке не меняет.
	return [...folders];
}
