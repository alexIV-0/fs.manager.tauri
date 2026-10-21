// elementFromArray — выбирает элемент(ы) из входного массива по правилу
// (First/Last/Random/Text-match). Tauri-port: fs.existsSync/statSync убраны,
// проверка через @plugin-api/tauri helper.

import path from 'path';
import type { PluginContext } from '../../src/PluginAPI/host';
import { getRandomInt } from '../../src/Utils/getRandomInt';

// `fs` приходит параметром, а не импортом: host-сервисы теперь передаются в ctx
// (третий аргумент точки входа), поэтому у модуля не остаётся состояния и
// загрузчик кэширует его вместо пересоздания на каждый вызов.
async function resolveSearchText(raw: string, fs: any): Promise<string> {
	if (!raw) return '';
	if (await fs.existsFile(raw)) {
		return path.parse(raw).name;
	}
	return raw;
}

function splitWords(text: string): string[] {
	return text
		.split(',')
		.map((w) => w.trim().toLowerCase())
		.filter(Boolean);
}

function countMatches(filePath: string, words: string[]): number {
	const fname = path.parse(filePath).name.toLowerCase();
	let count = 0;
	for (const w of words) if (fname.includes(w)) count++;
	return count;
}

function findBestMatchIndex(inputArr: string[], words: string[]): number {
	let bestIdx = -1;
	let bestCount = 0;
	for (let i = 0; i < inputArr.length; i++) {
		const c = countMatches(inputArr[i], words);
		if (c > bestCount) {
			bestCount = c;
			bestIdx = i;
		}
	}
	return bestIdx;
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
	const mode: string = _item.ddm ?? 'First';

	const importedText: any[] = _item.import?.textInFName ?? [];
	const rawText: string = importedText.length > 0 ? String(importedText[0] ?? '') : String(_item.textInFName ?? '');
	const searchText = await resolveSearchText(rawText, fs);
	const words = splitWords(searchText);

	let finalFile: string[] = [];

	switch (mode) {
		case 'First':
			finalFile = inputArr.slice(0, 1);
			break;
		case 'Last':
			finalFile = inputArr.slice(-1);
			break;
		case 'Except First':
			finalFile = inputArr.slice(1);
			break;
		case 'Except Last':
			finalFile = inputArr.slice(0, -1);
			break;
		case 'Random':
			if (inputArr.length > 0) finalFile = [inputArr[getRandomInt(inputArr.length - 1)]];
			break;
		case 'Text In fName': {
			if (words.length === 0 || inputArr.length === 0) {
				finalFile = [];
				break;
			}
			const idx = findBestMatchIndex(inputArr, words);
			finalFile = idx === -1 ? [] : [inputArr[idx]];
			break;
		}
		case 'Exept text in fName': {
			if (words.length === 0 || inputArr.length === 0) {
				finalFile = inputArr.slice();
				break;
			}
			const idx = findBestMatchIndex(inputArr, words);
			finalFile = idx === -1 ? inputArr.slice() : inputArr.filter((_, i) => i !== idx);
			break;
		}
	}

	sendToMW('statusbar', {
		text: `${_description.infoText}: [${mode}]\n ${_description.curItem}`,
	});
	sendToMW('log', { level: 'info', text: `Result:\n${finalFile.join('\n')}` });
	return finalFile;
}
