// getFileFromFolder 0.2 — исполнение (формат v2, только машина).
//
// Как у 0.1:
//   1. папка — ОДНА строка ноды `inputFolder` (поле с `input` + `linkList`): собственные
//      части — в `params.inputFolder`, папка от предыдущей ноды — списком в
//      `inputs.inputFolder`; связь идёт ПЕРЕД частями, без неё — `$projectPathGD` (кроме
//      абсолютной папки — см. отличия); маски раскрывает движок программы
//      (`ctx.machine.masks`, не строго), затем нормализация (`..` — против настоящего пути);
//   2. «случайная подпапка» — заходим в случайную подпапку (если есть);
//   3. что искать: `folders` — подпапки, `files` — любые файлы, `all` — и то и другое, иначе —
//      файлы вида из словаря (`ctx.fileKinds`); имена — в полные пути;
//   4. сколько вернуть: «один случайный» → 1; `countRange` с max > 0 → случайное N без
//      повторов; иначе всё.
// Листинг — файловая система программы (`ctx.machine.fs`): облачная папка видна по каталогу
// зеркала. Тип выхода в NODE_WIN — выбранный вид («Что искать») через `typeFrom`, как у 0.1.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/getFileFromFolder.mjs):
//   - ИСПРАВЛЕНО: абсолютная папка без связи (Custom Folder..., алиас-путь) — как есть. У 0.1 перед
//     ней вставал `$projectPathGD`, и `/a/b` превращалась в `<папка проекта>/a/b` — несуществующую;
//   - нет ветки «подпапка по тегу из имени элемента» (`searchInFolder`): у 0.1 свойства с таким
//     id не было ни в одной версии `ui.json`, ветка не исполнялась;
//   - строка статуса — `<infoText>: [getFileFromFolder] <папка>` (у 0.1 — `[get File from Folder]`);
//   - вид файлов — из `ctx.fileKinds` (расширения без точки, в нижнем регистре) — `filesByExt`
//     сравнивает так же, результат тот же.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { isAbsolutePath, joinPath, normalizePath } from '../../kit/utils/filePath';
import { getRandomInt } from '../../kit/utils/random';

function strings(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

function countRangeOf(value: unknown): [number, number] {
	return Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'number') ? [value[0], value[1]] : [0, 0];
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, masks } = ctx.machine;

	// Папка — одна строка ноды: собственные части и путь со связи (списком) под одним id.
	const own = strings(params.inputFolder);
	const linked = inputs.inputFolder ?? [];
	let cur: string[];
	if (linked.length > 0) cur = [...linked, ...own];
	// Абсолютная папка (своя или алиас) — как есть, а не внутри папки проекта (у 0.1 — ошибка).
	else if (own.length > 0 && isAbsolutePath(masks.format({ string: own[0] }))) cur = own;
	else cur = ['$projectPathGD', ...own];

	// Простым '/', не joinPath: иначе '..' схлопнулся бы против нераскрытой маски. Сначала маски, затем нормализация.
	let folder = normalizePath(masks.format({ string: cur.filter((s) => s != null && s !== '').join('/') }));
	ctx.progress(folder);

	if (params.searchInRandomFolder === true) {
		const subfolders = await fs.folders(folder);
		if (subfolders.length > 0) folder = joinPath(folder, subfolders[getRandomInt(subfolders.length - 1)]);
	}

	const searchType = typeof params.searchType === 'string' ? params.searchType : '';
	const recursive = params.recursiveSearch === true;

	let items: string[];
	if (searchType === 'folders') {
		items = await fs.folders(folder, recursive);
	} else if (searchType === 'files') {
		items = await fs.filesByExt(folder, [], recursive);
	} else if (searchType === 'all') {
		items = [...(await fs.filesByExt(folder, [], recursive)), ...(await fs.folders(folder, recursive))];
	} else {
		const exts = ctx.fileKinds[searchType] ?? [];
		// Пустой список расширений у filesByExt значит «без фильтра» — неизвестный вид молча
		// отдал бы все файлы подряд.
		if (exts.length === 0) throw new Error(`[getFileFromFolder] Тип «${searchType}» не найден в настройках типов файлов`);
		items = await fs.filesByExt(folder, exts, recursive);
	}

	// Полные пути (листинг отдаёт имена относительно папки).
	items = items.map((item) => (isAbsolutePath(item) ? item : joinPath(folder, item)));

	const [rangeMin, rangeMax] = countRangeOf(params.countRange);
	const found: string[] = [];
	if (params.oneRandomeFile === true && items.length > 0) {
		// Старая галочка — первой, чтобы прежние графы работали как раньше.
		found.push(items[getRandomInt(items.length - 1)]);
	} else if (rangeMax > 0 && items.length > 0) {
		const minN = Math.max(1, rangeMin);
		const maxN = Math.max(minN, rangeMax);
		const count = Math.min(getRandomInt(minN, maxN), items.length);
		// count случайных без повторов.
		const pool = [...items];
		for (let i = 0; i < count && pool.length > 0; i++) {
			found.push(pool.splice(getRandomInt(pool.length - 1), 1)[0]);
		}
	} else {
		found.push(...items);
	}

	ctx.log('info', `Result:\n${found.join('\n')}`);
	return { files: found };
});
