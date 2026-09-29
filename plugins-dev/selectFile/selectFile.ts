import path from 'path';
import type { PluginContext } from '../../src/PluginAPI/host';

export async function selectFileFunc(_item: any, _description: any, ctx: PluginContext) {
	const { fs, sendToMW } = ctx;

	// Вход приоритетнее ручного выбора: связь — явное намерение (например, файл,
	// выбранный getFileFromFolder), а путь в контроле остаётся запасным значением
	// и переживает отключение связи.
	const incoming: string[] = Array.isArray(_item.import?.pathNavigator) ? _item.import.pathNavigator.filter(Boolean) : [];

	let targets: string[];
	if (incoming.length) {
		targets = incoming;
	} else {
		const raw: string = _item.pathNavigator ?? '';
		// Относительный путь резолвим от папки проекта, не от рабочей папки.
		targets = raw ? [path.isAbsolute(raw) ? raw : path.join(_description.projectPathGD, raw)] : [];
	}

	if (!targets.length) {
		throw new Error('selectFile: не указан ни путь в контроле, ни вход');
	}

	// Разворачиваем папки в файлы рекурсивно. Листинг идёт через каталог зеркала,
	// поэтому содержимое облачной папки видно и до того, как скачан хоть один байт.
	const files: string[] = [];
	for (const target of targets) {
		const stat = await fs.stat(target);
		if (stat.isDir) {
			// recursiveFind отдаёт имена ОТНОСИТЕЛЬНО папки (`sub/file.ext`), не полные
			// пути. Голое имя `fs.local` не узнаёт как путь зеркала и молча пропускает.
			const found = await fs.recursiveFind(target, [{ type: 'files', ext: [] }]);
			files.push(...(found?.files ?? []).map((name) => path.join(target, name)));
		} else {
			files.push(target);
		}
	}

	// Собственно синхронизация. `fs.local` качает облачный файл и ДОЖИДАЕТСЯ байтов;
	// для уже скачанного и для нооблачного проекта это no-op, поэтому отдельной ветки
	// «локальный путь» здесь не нужно — она получилась бы пустой.
	let done = 0;
	for (const file of files) {
		await fs.local(file);
		done++;
		sendToMW('statusbar', {
			text: `${_description.infoText}: [sync ${done}/${files.length}]\n ${file}`,
		});
	}

	sendToMW('log', { level: 'info', text: `Synced ${files.length} file(s):\n${targets.join('\n')}` });

	// Наружу отдаём ровно то, что было указано: папка остаётся папкой, файл — файлом.
	// Байты по этим путям к этому моменту уже на диске.
	return targets;
}
