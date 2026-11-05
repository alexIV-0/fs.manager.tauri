// elementFromArray — выбирает элемент(ы) из входного массива по правилу
// (фильтр по типу и тексту в имени, затем All/First/Last/Random). Tauri-port: fs.existsSync/statSync убраны,
// проверка через @plugin-api/tauri helper.

import path from 'path';
import type { PluginContext } from '../../src/PluginAPI/host';
import { getRandomInt } from '../../src/Utils/getRandomInt';

// Строка из поля или имя связанного файла → набор слов для поиска. Старые ноды хранили
// поле строкой «слово, слово», новые — массивом чипов; разбор по запятой покрывает оба.
// `fs` приходит параметром, а не импортом: host-сервисы теперь передаются в ctx
// (третий аргумент точки входа), поэтому у модуля не остаётся состояния и
// загрузчик кэширует его вместо пересоздания на каждый вызов.
async function resolveSearchWords(raw: string[], fs: any): Promise<string[]> {
	const words: string[] = [];
	for (const item of raw) {
		const text = String(item ?? '').trim();
		if (!text) continue;
		if (await fs.existsFile(text)) {
			words.push(path.parse(text).name.toLowerCase());
			continue;
		}
		for (const w of text.split(',')) if (w.trim()) words.push(w.trim().toLowerCase());
	}
	return words;
}

function nameMatches(filePath: string, words: string[]): boolean {
	const fname = path.parse(filePath).name.toLowerCase();
	return words.some((w) => fname.includes(w));
}

function filterByType(files: string[], type: string, typeOfFile: Record<string, string[]>): string[] {
	if (!type) return files;
	const exts = (typeOfFile[type] ?? []).map((e) => e.toLowerCase().replace(/^\./, ''));
	if (exts.length === 0) {
		// Тип выбран, но в настройках его нет — молча отдать всё или ничего было бы неправдой.
		throw new Error(`[elementFromArray] Тип «${type}» не найден в настройках типов файлов`);
	}
	return files.filter((f) => exts.includes(path.extname(f).slice(1).toLowerCase()));
}

export async function elementFromArrayFunc(_item: any, _description: any, ctx: PluginContext): Promise<string[]> {
	const { fs, sendToMW } = ctx;
	// Фильтр по типу файла: пусто — участвуют все. Выбор режима идёт уже среди отфильтрованных.
	const fileType: string = (Array.isArray(_item.fileType) ? _item.fileType[0] : _item.fileType) ?? '';
	const inputArr = filterByType(_item.import?.inputFile ?? [], fileType, _description.typeOfFile ?? {});

	// Старые ноды: текстовый поиск был режимом выбора. Переводим в новую схему —
	// текстовый фильтр + «All».
	let exclude: boolean = _item.excludeText === true;
	let mode: string = _item.ddm ?? 'All';
	if (mode === 'Text In fName') [exclude, mode] = [false, 'All'];
	else if (mode === 'Exept text in fName') [exclude, mode] = [true, 'All'];

	const importedText: any[] = _item.import?.textInFName ?? [];
	const fieldText = _item.textInFName;
	const rawText: string[] =
		importedText.length > 0 ? importedText : Array.isArray(fieldText) ? fieldText : fieldText ? [fieldText] : [];
	const words = await resolveSearchWords(rawText, fs);

	// Пустой фильтр не отсеивает ничего: нода тогда работает только выбором по позиции.
	const filtered =
		words.length === 0
			? inputArr
			: inputArr.filter((f) => nameMatches(f, words) !== exclude);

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

	sendToMW('statusbar', {
		text: `${_description.infoText}: [${mode}]\n ${_description.curItem}`,
	});
	sendToMW('log', {
		level: 'info',
		text: `Filter: type=${fileType || '—'}, text=${words.length ? words.join(' | ') : '—'}${exclude ? ' (except)' : ''}, ${mode}`,
	});
	sendToMW('log', { level: 'info', text: `Result:\n${finalFile.join('\n')}` });
	return finalFile;
}
