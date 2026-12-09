// sortByType 0.2 — исполнение (формат v2).
//
// Где выполняется — только машина (`hosts: ['machine']`): сортировка «Date» берёт время
// изменения файла через `ctx.machine.fs.stat`, а у сайта в договоре нет сведений о файле
// (только `files.kind`). Да и время файла, скачанного сайтом во временную папку, — время
// скачивания, не исходника. Остальные способы — чистая логика над именами: если сайту
// понадобится сортировка, её можно отдать без «Date» отдельной нодой или добавить `stat`
// в договор (изменение договора с обеих сторон).
//
// Поведение — как у 0.1 (сверяет plugins:check, scripts/plugin-cases/sortByType.mjs): тот же
// порядок на тех же входах; нет числа в имени — 0; файл без сведений — 0; сортировка
// устойчивая, по убыванию — тот же список задом наперёд.
// Отличия от 0.1:
//   - «Size» (его знал код 0.1, но не было в списке) — нет; незнакомый способ upgrade
//     переводит в «Name», как его понимал 0.1;
//   - тип выхода в NODE_WIN — «файлы» (`files`), а у 0.1 — тип входа (`accepted`): в договоре
//     нет выхода «того же типа, что вход». В исполнении разницы нет.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';

type SortMethod = 'StartNumber' | 'EndNumber' | 'Name' | 'Date';
const METHODS: readonly SortMethod[] = ['StartNumber', 'EndNumber', 'Name', 'Date'];

function numberAtStart(filePath: string): number {
	const match = baseName(filePath).match(/^\d+/);
	return match ? parseInt(match[0], 10) : 0;
}

function numberAtEnd(filePath: string): number {
	const match = baseName(filePath, extName(filePath)).match(/\d+$/);
	return match ? parseInt(match[0], 10) : 0;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const files = inputs.inputFile ?? [];
	if (files.length === 0) {
		ctx.log('warn', '[sortByType] inputFile is empty');
		return { files: [] };
	}

	const method: SortMethod = METHODS.includes(params.sortBy as SortMethod) ? (params.sortBy as SortMethod) : 'Name';
	// Выключено только явное false — как у 0.1 (по умолчанию — по возрастанию).
	const ascending = params.sortDirection !== false;
	const arrow = ascending ? '↑' : '↓';
	ctx.progress(`sorting ${method} ${arrow}`);

	let sorted: string[];
	if (method === 'Name') {
		sorted = [...files].sort((a, b) => baseName(a).toLowerCase().localeCompare(baseName(b).toLowerCase()));
	} else {
		// Ключ — заранее: время изменения спрашивается у программы асинхронно.
		const keys = new Map<string, number>();
		if (method === 'Date') {
			const stats = await Promise.all(files.map((f) => ctx.machine.fs.stat(f).catch(() => null)));
			files.forEach((f, i) => keys.set(f, stats[i]?.mtimeMs ?? 0));
		} else {
			for (const f of files) keys.set(f, method === 'StartNumber' ? numberAtStart(f) : numberAtEnd(f));
		}
		sorted = [...files].sort((a, b) => (keys.get(a) ?? 0) - (keys.get(b) ?? 0));
	}
	if (!ascending) sorted.reverse();

	ctx.log('info', `Result (${method} ${ascending ? 'asc' : 'desc'}):\n${sorted.join('\n')}`);
	return { files: sorted };
});
