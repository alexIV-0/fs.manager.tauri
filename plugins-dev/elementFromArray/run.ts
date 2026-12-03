// elementFromArray 0.2 — исполнение (формат v2). Один и тот же run.js выполняют программа на
// машине и сервер сайта.
//
// Где выполняется — машина и сайт: логика над списком путей. Вид файла — по словарю хозяина
// (`ctx.fileKinds`), «файл ли это» — `ctx.files.kind`, случайный — `kit/utils/random`.
//
// Поведение — как у 0.1 (сверяет plugins:check, scripts/plugin-cases/elementFromArray.mjs):
//   1. вид файлов выбран — остаются только файлы этого вида (вида нет в словаре — ошибка);
//   2. текст в имени: пришёл на вход — он (файл — его имя без расширения), иначе чипы; каждое
//      значение режется по запятой; файл проходит, если в имени есть хоть одно слово (с галочкой
//      «Кроме» — наоборот); пусто — фильтра нет;
//   3. из оставшихся — все, первый, последний, кроме первого или последнего, случайный.
// Отличия от 0.1:
//   - чипы — в поле «nameText», а не в «textInFName» (переводит upgrade, вход «textInFName»
//     остался); старые режимы-поиски «Text In fName» / «Exept text in fName» переводит upgrade;
//   - режим не из списка (из интерфейса не выбрать): у 0.1 — пустой выход, у 0.2 — «All»;
//   - на сайте «файл ли это» спрашивается у `ctx.files.kind`, а он пускает только входы и
//     временную папку: строка, похожая на путь вне неё, — текст;
//   - тип выхода в NODE_WIN — «файлы» (`files`), а у 0.1 — тип входа или выбранный вид
//     (`accepted` + `typeFromProperty`): в договоре нет выхода «того же типа, что вход».
//     В исполнении разницы нет.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';
import { getRandomInt } from '../../kit/utils/random';

/** Имя файла без расширения, как `path.parse(p).name`. */
const stem = (p: string): string => baseName(p, extName(p));

function filterByType(files: string[], type: string, kinds: Record<string, string[]>): string[] {
	if (!type) return files;
	const exts = (kinds[type] ?? []).map((e) => e.toLowerCase().replace(/^\./, ''));
	if (exts.length === 0) {
		// Вид выбран, но его нет в словаре — молча отдать всё или ничего было бы неправдой.
		throw new Error(`[elementFromArray] Тип «${type}» не найден в настройках типов файлов`);
	}
	return files.filter((f) => exts.includes(extName(f).slice(1).toLowerCase()));
}

function chips(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	/** Есть ли такой файл. Сайт на путь вне своей папки отвечает ошибкой — значит, это текст. */
	const isFile = async (value: string): Promise<boolean> => {
		try {
			return (await ctx.files.kind(value)) === 'file';
		} catch {
			return false;
		}
	};

	// 1. Вид файлов: пусто — участвуют все.
	const fileType = typeof params.fileType === 'string' ? params.fileType : '';
	const inputArr = filterByType(inputs.inputFile ?? [], fileType, ctx.fileKinds);

	// 2. Текст в имени: со связи — он, иначе чипы. Файл — его имя, строка — слова через запятую.
	const exclude = params.excludeText === true;
	const mode = typeof params.ddm === 'string' ? params.ddm : 'All';
	const linked = inputs.textInFName ?? [];
	const raw = linked.length > 0 ? linked : chips(params.nameText);
	const words: string[] = [];
	for (const item of raw) {
		const text = String(item ?? '').trim();
		if (!text) continue;
		if (await isFile(text)) {
			words.push(stem(text).toLowerCase());
			continue;
		}
		for (const w of text.split(',')) if (w.trim()) words.push(w.trim().toLowerCase());
	}
	// Пустой фильтр не отсеивает ничего: тогда нода работает только выбором по позиции.
	const filtered = words.length === 0 ? inputArr : inputArr.filter((f) => words.some((w) => stem(f).toLowerCase().includes(w)) !== exclude);

	// 3. Что отдать.
	let finalFile: string[] = [];
	switch (mode) {
		case 'All':
			finalFile = filtered.slice();
			break;
		case 'First':
			finalFile = filtered.slice(0, 1);
			break;
		case 'Last':
			finalFile = filtered.slice(-1);
			break;
		case 'Except First':
			finalFile = filtered.slice(1);
			break;
		case 'Except Last':
			finalFile = filtered.slice(0, -1);
			break;
		case 'Random':
			if (filtered.length > 0) finalFile = [filtered[getRandomInt(filtered.length - 1)]];
			break;
	}

	ctx.progress(mode);
	ctx.log('info', `Filter: type=${fileType || '—'}, text=${words.length ? words.join(' | ') : '—'}${exclude ? ' (except)' : ''}, ${mode}`);
	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { files: finalFile };
});
