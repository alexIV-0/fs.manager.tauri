// saveFileOnGD — копирует файл на «GD»-сторону (mainFolderPath/projectName/OUT/...).
// Видео-файлы копируются ffmpeg-ом с записью метаданных (department, project, contact) —
// но ТОЛЬКО когда нода помечена финальной. Метаданные это штамп поставки: промежуточному
// файлу, который дальше подхватит другая нода, он не нужен, а ремукс через ffmpeg (пусть и
// `-c copy`, без перекодирования) всё равно заметно дороже обычного копирования.
// При коллизии имени — добавляется числовой суффикс.
// Tauri-port: fs / ffmpeg / mkdir — через @plugin-api/tauri helper.

import path from 'path';
import type { PluginContext } from '../../src/PluginAPI/host';
import { getFileTypeByExt } from '../../src/Utils/getFileTypeByExt';
import { createPathForFileByPattern } from '../../src/Utils/createPathForFileByPattern';


/** Аналог copyFileWithAddMetadata из Electron — копирует видео через ffmpeg с -metadata description=...
 *  Раньше использовал spawnFFmpegCommand из main; здесь — helper.ffmpeg.exec. */
// ctx перед необязательным nodeId: host-сервисы приходят из него, поэтому у
// модуля не остаётся состояния и загрузчик его кэширует.
async function copyVideoWithMetadata(
	fileFrom: string,
	fileTo: string,
	description: any,
	ctx: PluginContext,
	nodeId?: string,
): Promise<void> {
	const { fs, ffmpeg, sendToMW } = ctx;
	const metadata = {
		department: 'inovationHub',
		modification: description.automationType,
		project: description.projectName,
		contact: description.contact,
	};
	const jsonStr = JSON.stringify(metadata);

	// Пробуем достать длительность для прогресса (не критично — если упадёт, прогресс просто не будет показан).
	let durationSec: number | undefined;
	try {
		const streams = await ffmpeg.probe(fileFrom);
		const v = ffmpeg.pickVideo(streams);
		if (v?.duration) durationSec = Number(v.duration);
	} catch {}

	// DIAG: проверяем что папка реально существует прямо перед запуском ffmpeg.
	const dir = path.dirname(fileTo);
	const dirExists = await fs.exists(dir);
	const args = ['-y', '-i', fileFrom, '-metadata', `description=${jsonStr}`, '-c', 'copy', fileTo];
	sendToMW('log', {
		level: 'info',
		text:
			`[saveFileOnGD DIAG]\n  fileFrom: ${fileFrom}\n  fileTo:   ${fileTo}\n  dir:      ${dir}\n  dirExists (after mkdir): ${dirExists}\n  ffmpeg args: ${JSON.stringify(args)}`,
	});

	const result = await ffmpeg.exec(args, {
		durationSec,
		nodeId,
		statusText: `${description.infoText}: [copy file with add metadata] ${path.basename(fileFrom)} → ${path.basename(fileTo)}`,
	});

	if (result.exit_code !== 0) {
		throw new Error(`[saveFileOnGD] ffmpeg copy-with-metadata failed (exit ${result.exit_code}): ${result.stderr.slice(-400)}`);
	}
}

/** Лежит ли `target` внутри `root` (или равен ему).
 *
 * Сравнение по сегментам, а не по префиксу строки: `startsWith` считает, что
 * `/work/reels2/OUT` лежит внутри `/work/reels`, — то есть соседняя папка с похожим
 * именем прошла бы гейт. Регистр игнорируем: на macOS и Windows ФС регистронезависимы,
 * и `/Work/...` — тот же путь.
 *
 * НЕ экспортируется: раннер резолвит точку входа как первую экспортированную функцию
 * (`resolveCallable`), и экспортированный хелпер тихо стал бы точкой входа плагина.
 */
function isInsideRoot(root: string, target: string): boolean {
	const norm = (p: string) =>
		path
			.normalize(p)
			.replace(/[\\/]+$/, '')
			.toLowerCase()
			.split(/[\\/]/);
	const rootSeg = norm(root);
	const targetSeg = norm(target);
	if (targetSeg.length < rootSeg.length) return false;
	return rootSeg.every((seg, i) => seg === targetSeg[i]);
}

export async function saveFileOnGDFunc(_item: any, _description: any, ctx: PluginContext): Promise<string[]> {
	const { fs, sendToMW } = ctx;
	const finalFile: string[] = [];

	const fileType = getFileTypeByExt(_item.import.inputFile[0], _description.typeOfFile);

	let curPath: string[] = _item.path.length === 0 ? ['[$id]_$findTime-$clearName ($random(3))'] : [..._item.path];
	if (_item.import.path) {
		curPath.unshift(..._item.import.path);
	} else {
		curPath.unshift('$mainFolderPath', '$projectName', 'OUT');
	}

	for (const fileFrom of _item.import.inputFile as string[]) {
		let fileTo = createPathForFileByPattern(curPath, _description, fileFrom);

		// Путь может подниматься выше OUT ('../../srtEdit/IN') — так строятся цепочки проектов:
		// результат одного проекта кладётся во входную папку соседнего, и тот подхватит его
		// своим сканом. Предел — главная папка (та, где лежат все проекты пользователя):
		// выше начинается другая главная папка с другим облачным префиксом, и адресация
		// outFiles/заливки не сойдётся. См. ideasAndTest/PROJECT_CHAINS_LOCAL_PLAN.md §2.
		const mainRoot = _description.mainFolderPath;
		if (mainRoot && !isInsideRoot(mainRoot, fileTo)) {
			throw new Error(
				`[saveFileOnGD] Путь сохранения выходит за пределы главной папки.\n` +
					`  получилось: ${fileTo}\n  предел:     ${mainRoot}\n` +
					`Подниматься через '../' можно только до главной папки — соседний проект указывайте как '../../<проект>/IN'.`,
			);
		}

		// При коллизии (на диске или среди уже зарезервированных) — добавляем индекс.
		if ((await fs.exists(fileTo)) || finalFile.includes(fileTo)) {
			const fileDir = path.dirname(fileTo);
			const fileExt = path.extname(fileTo);
			const fileName = path.basename(fileTo, fileExt);
			let i = 1;
			let candidate: string;
			do {
				candidate = path.join(fileDir, `${fileName}_${i}${fileExt}`);
				i++;
			} while ((await fs.exists(candidate)) || finalFile.includes(candidate));
			fileTo = candidate;
		}

		sendToMW('statusbar', {
			text: `${_description.infoText}: [save file on GD] ${path.basename(fileFrom)} → ${path.basename(fileTo)}`,
		});

		// DIAG: запоминаем целевую папку до и после mkdir.
		const targetDir = path.dirname(fileTo);
		const existedBefore = await fs.exists(targetDir);
		try {
			await fs.mkdir(targetDir);
		} catch (e: any) {
			sendToMW('log', { level: 'error', text: `[saveFileOnGD DIAG] mkdir THREW: ${targetDir}\n  error: ${e?.message ?? e}` });
			throw e;
		}
		const existsAfter = await fs.exists(targetDir);
		sendToMW('log', {
			level: 'info',
			text: `[saveFileOnGD DIAG] mkdir target=${targetDir}\n  existedBefore=${existedBefore} existsAfter=${existsAfter}`,
		});

		// `_item` — это execution-объект из createProcessQueue (processItem.ts:619),
		// поэтому флаг финальности ноды доступен здесь как есть.
		if (fileType === 'video' && _item.isTerminal) {
			await copyVideoWithMetadata(fileFrom, fileTo, _description, ctx, _item.id);
		} else {
			// `copyFromCloud`, а не `copy`: тот гидратирует ВСЕГДА, то есть качает
			// исходник даже когда копировать его не нужно. Здесь сначала сравнивается
			// версия источника по локальному индексу (0 запросов, 0 байт), и качаем
			// только при `Stale`/`Missing`. Вне зеркала — сравнение по mtime, как было.
			const res = await fs.copyFromCloud(fileFrom, fileTo, Boolean(_item.overwriteOldest));
			// Прежнее поведение `copy_item`: цель на месте, а перезапись не разрешена —
			// это ошибка ноды, а не тихий пропуск. `copyFromCloud` сам не бросает.
			if (res.action === 'skippedExists') {
				throw new Error(`Destination already exists: ${fileTo}`);
			}
			// верификация копии
			if (!(await fs.existsFile(fileTo))) {
				throw new Error(`[saveFileOnGD] Copy failed: ${path.basename(fileFrom)} → ${path.basename(fileTo)}`);
			}
		}

		finalFile.push(fileTo);
	}

	sendToMW('log', { level: 'info', text: `Result:\n${finalFile.join('\n')}` });
	return finalFile;
}
