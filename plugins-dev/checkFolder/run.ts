// checkFolder 0.2 — проверка состава папки и pass-through исходного пути.
// Только машина: файлы и подпапки читает ctx.machine.fs (включая облачный каталог).
// Алгоритм, вложенность и тексты ошибок перенесены из 0.1 без изменений; словарь типов
// приходит через ctx.fileKinds из того же description.typeOfFile.
//
// Отличия 0.2:
//   - статус — «<infoText>: [checkFolder] <папка>» одной строкой, у 0.1 — [check folder]
//     с переносом; журнал и ошибки прежние;
//   - вход all и выход accepted повторяют 0.1: связь folders сохраняется, фактический тип входа
//     передаётся дальше; required у requirements восстанавливает прежнюю раннюю проверку;

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { joinPath } from '../../kit/utils/filePath';
import { FOLDER_TYPE, normalizeRequirements, opHolds, rowName, rowTypes, type RequirementRow } from './settings';

/** Проверяет один уровень. Пустой список претензий означает, что всё сошлось. */
async function checkLevel(
	folder: string,
	rows: RequirementRow[],
	typeOfFile: Record<string, string[]>,
	fs: MachineContext['machine']['fs'],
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
			const names = await fs.folders(folder);
			const children = row.children ?? [];
			let matching = 0;
			for (const name of names) {
				const sub = joinPath(folder, name);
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

		const missing = types.filter((t) => (typeOfFile?.[t] ?? []).length === 0);
		if (missing.length > 0) {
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

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs } = ctx.machine;
	const folders = inputs.inputFolder ?? [];
	if (folders.length === 0) throw new Error('[checkFolder] На вход не пришло ни одной папки');

	const rows = normalizeRequirements(params.requirements).rows;
	if (rows.length === 0) throw new Error('[checkFolder] Не задано ни одного требования — проверять нечего');

	const typeOfFile = ctx.fileKinds;
	const allProblems: string[] = [];
	for (const folder of folders) {
		ctx.signal.throwIfAborted();
		ctx.progress(baseName(folder));
		if (!(await fs.existsFolder(folder))) {
			allProblems.push(`${baseName(folder)}: это не папка (или её нет)`);
			continue;
		}
		allProblems.push(...(await checkLevel(folder, rows, typeOfFile, fs, baseName(folder))));
	}

	if (allProblems.length > 0) {
		throw new Error(`[checkFolder] Папка укомплектована не полностью:\n${allProblems.map((p) => `• ${p}`).join('\n')}`);
	}

	ctx.log('info', `[checkFolder] Состав папки сошёлся: ${folders.map((f) => baseName(f)).join(', ')}`);
	return { output: [...folders] };
});
