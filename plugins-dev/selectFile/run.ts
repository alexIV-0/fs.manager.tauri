// selectFile 0.2 — исполнение (формат v2, только машина).
//
// Как у 0.1: пути со входа (все, кроме пустых) приоритетнее выбранного в ноде; выбранный
// относительный путь хозяин уже развернул от папки проекта (поле `path`). Папки
// разворачиваются в файлы рекурсивно по каталогу зеркала, каждый файл докачивается
// (`fs.local` — для скачанного и необлачного это пустая операция). Наружу — ровно то, что
// указано: папка остаётся папкой, файл — файлом. Тип выхода — по расширению пути через
// `typeFrom`, как у 0.1.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/selectFile.mjs):
//   - связь и выбор — разные строки ноды: вход `pathNavigator` и поле `filePath` (у 0.1 — одно свойство);
//   - вход принимает файлы, путь и текст, но не тип `folders` и не «всё» (у портов v2 таких нет);
//   - строка статуса — `<infoText>: [selectFile] sync n/N <файл>` (у 0.1 — `[sync n/N]`).

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { joinPath } from '../../kit/utils/filePath';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs } = ctx.machine;

	// Вход приоритетнее выбора: связь — явное намерение (например, файл от getFileFromFolder),
	// а путь в ноде — запасной и переживает отключение связи.
	const incoming = (inputs.pathNavigator ?? []).filter(Boolean);
	const chosen = typeof params.filePath === 'string' ? params.filePath : '';
	const targets = incoming.length ? incoming : chosen ? [chosen] : [];

	if (!targets.length) {
		throw new Error('selectFile: не указан ни путь в контроле, ни вход');
	}

	// Папки — в файлы рекурсивно; листинг по каталогу зеркала видит облачную папку до скачивания.
	const files: string[] = [];
	for (const target of targets) {
		const stat = await fs.stat(target);
		if (stat.isDir) {
			// recursiveFind отдаёт имена ОТНОСИТЕЛЬНО папки (`sub/file.ext`), не полные пути.
			const found = await fs.recursiveFind(target, [{ type: 'files', ext: [] }]);
			files.push(...(found?.files ?? []).map((name) => joinPath(target, name)));
		} else {
			files.push(target);
		}
	}

	// `fs.local` качает облачный файл и ДОЖИДАЕТСЯ байтов.
	let done = 0;
	for (const file of files) {
		ctx.signal.throwIfAborted();
		await fs.local(file);
		done++;
		ctx.progress(`sync ${done}/${files.length} ${file}`);
	}

	ctx.log('info', `Synced ${files.length} file(s):\n${targets.join('\n')}`);
	return { files: targets };
});
