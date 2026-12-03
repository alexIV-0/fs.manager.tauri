// saveFileOnGD 0.2 — исполнение (формат v2, только машина).
// Копирует каждый вход в OUT проекта на GD (`fs.copyFromCloud`: сначала актуальность по
// индексу, качает только устаревшее). У ФИНАЛЬНОЙ ноды (`ctx.isTerminal`) видео копируется
// ffmpeg-ом с метаданными { department, modification, project, contact } из ctx.description —
// штамп поставки, как у 0.1. При коллизии имени — числовой суффикс _1, _2…
//
// ПУТЬ — НЕ ctx.output, сознательно: у 0.1 без связи префикс «$mainFolderPath/$projectName/OUT»
// (GD-сторона), а ctx.output без связи ставит РАБОЧУЮ папку ($localFolder/…) и своё запасное
// имя; связь у 0.1 замещает префикс, а не встаёт перед ним. Поэтому путь собирается здесь
// движком масок ХОЗЯИНА — ctx.machine.masks.format({ strict: true }) + normalizePath: это
// ровно createPathForFileByPattern 0.1 (strict, то же описание шага, расширение от входа).
// Части — поле «pathParts», папка со связи — вход «path» (видна в run, как import.path у 0.1).
// overwriteOldest у 0.1 не было среди свойств ноды — всегда false, сохранено.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/saveFileOnGD.mjs):
//   - вход не принимает папки (folders) и «all»: у портов v2 таких типов нет;
//   - пустой вход — пустой выход (у 0.1 первый вход разбирался без проверки наличия);
//   - временная папка шага создаётся и убирается хозяином.
// У НОВЫХ нод isFinal по умолчанию включён, как у 0.1; upgrade сохраняет флаг старого графа.
// Строки статуса и журнал — прежние (infoText/curItem доступны в ctx.description).

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName, extName, fileKindByExt } from '../../kit/utils/fileName';
import { normalizePath } from '../../kit/utils/filePath';

/** Папка пути без завершающего делителя (path.dirname у 0.1). */
function dirOf(p: string): string {
	return p.slice(0, p.length - baseName(p).length).replace(/[\\/]+$/, '');
}

/** Тот же путь с другим именем файла. */
function withName(p: string, name: string): string {
	return p.slice(0, p.length - baseName(p).length) + name;
}

/** Лежит ли `target` внутри `root` (или равен ему) — по сегментам, регистр не важен (как 0.1). */
function isInsideRoot(root: string, target: string): boolean {
	const norm = (p: string) => normalizePath(p).replace(/[\\/]+$/, '').toLowerCase().split(/[\\/]/);
	const rootSeg = norm(root);
	const targetSeg = norm(target);
	if (targetSeg.length < rootSeg.length) return false;
	return rootSeg.every((seg, i) => seg === targetSeg[i]);
}

/** Аналог copyFileWithAddMetadata: видео копируется ffmpeg-ом с -metadata description=… */
async function copyVideoWithMetadata(fileFrom: string, fileTo: string, ctx: MachineContext): Promise<void> {
	const { fs, ffmpeg, sendToMW } = ctx.machine;
	const description = ctx.description;
	const metadata = {
		department: 'inovationHub',
		modification: description.automationType,
		project: description.projectName,
		contact: description.contact,
	};
	const jsonStr = JSON.stringify(metadata);

	// Длительность для прогресса (не критично — если упадёт, прогресса просто не будет).
	let durationSec: number | undefined;
	try {
		const streams = await ffmpeg.probe(fileFrom);
		const v = ffmpeg.pickVideo(streams);
		if (v?.duration) durationSec = Number(v.duration);
	} catch {}

	const dir = dirOf(fileTo);
	const dirExists = await fs.exists(dir);
	const args = ['-y', '-i', fileFrom, '-metadata', `description=${jsonStr}`, '-c', 'copy', fileTo];
	ctx.log(
		'info',
		`[saveFileOnGD DIAG]\n  fileFrom: ${fileFrom}\n  fileTo:   ${fileTo}\n  dir:      ${dir}\n  dirExists (after mkdir): ${dirExists}\n  ffmpeg args: ${JSON.stringify(args)}`,
	);

	const result = await ffmpeg.exec(args, {
		durationSec,
		nodeId: ctx.machine.stepId,
		statusText: `${description.infoText}: [copy file with add metadata] ${baseName(fileFrom)} → ${baseName(fileTo)}`,
	});

	if (result.exit_code !== 0) {
		throw new Error(`[saveFileOnGD] ffmpeg copy-with-metadata failed (exit ${result.exit_code}): ${result.stderr.slice(-400)}`);
	}
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, sendToMW } = ctx.machine;
	const description = ctx.description;
	const finalFile: string[] = [];

	const inputFiles = inputs.inputFile ?? [];
	// Вид проверяется по ПЕРВОМУ входу — как у 0.1 (getFileTypeByExt от import.inputFile[0]).
	const fileType = inputFiles.length ? fileKindByExt(inputFiles[0], ctx.fileKinds) : 'files';

	// Части пути — как у 0.1: пусто → запасное имя; связь → вместо префикса OUT, иначе OUT.
	const parts = Array.isArray(params.pathParts) ? params.pathParts.filter((s): s is string => typeof s === 'string') : [];
	const links = inputs.path ?? [];
	const curPath: string[] = parts.length === 0 ? ['[$id]_$findTime-$clearName ($random(3))'] : [...parts];
	if (links.length) curPath.unshift(...links);
	else curPath.unshift('$mainFolderPath', '$projectName', 'OUT');

	for (const fileFrom of inputFiles) {
		ctx.signal.throwIfAborted();
		// createPathForFileByPattern 0.1: strict-маски от файла + его расширение + normalize.
		const formatted = ctx.machine.masks.format({ string: curPath.filter((s) => s !== '').join('/'), file: fileFrom, strict: true });
		let fileTo = normalizePath(formatted + extName(fileFrom));

		// Предел подъёма по ../ — главная папка (цепочки проектов), как у 0.1.
		const mainRoot = description.mainFolderPath;
		if (mainRoot && !isInsideRoot(mainRoot, fileTo)) {
			throw new Error(
				`[saveFileOnGD] Путь сохранения выходит за пределы главной папки.\n` +
					`  получилось: ${fileTo}\n` +
					`  предел:     ${mainRoot}\n` +
					`Подниматься через '../' можно только до главной папки — соседний проект указывайте как '../../<проект>/IN'.`,
			);
		}

		// При коллизии (на диске или среди уже зарезервированных) — добавляем индекс.
		if ((await fs.exists(fileTo)) || finalFile.includes(fileTo)) {
			const fileDir = dirOf(fileTo);
			const fileExt = extName(fileTo);
			const fileName = baseName(fileTo, fileExt);
			let i = 1;
			let candidate: string;
			do {
				candidate = `${fileDir}/${fileName}_${i}${fileExt}`;
				i++;
			} while ((await fs.exists(candidate)) || finalFile.includes(candidate));
			fileTo = candidate;
		}

		sendToMW('statusbar', { text: `${description.infoText}: [save file on GD] ${baseName(fileFrom)} → ${baseName(fileTo)}` });

		const targetDir = dirOf(fileTo);
		const existedBefore = await fs.exists(targetDir);
		try {
			await fs.mkdir(targetDir);
		} catch (e: any) {
			ctx.log('error', `[saveFileOnGD DIAG] mkdir THREW: ${targetDir}\n  error: ${e?.message ?? e}`);
			throw e;
		}
		const existsAfter = await fs.exists(targetDir);
		ctx.log('info', `[saveFileOnGD DIAG] mkdir target=${targetDir}\n  existedBefore=${existedBefore} existsAfter=${existsAfter}`);

		if (fileType === 'video' && ctx.isTerminal) {
			await copyVideoWithMetadata(fileFrom, fileTo, ctx);
		} else {
			const res = await fs.copyFromCloud(fileFrom, fileTo, false);
			// Прежнее поведение: цель на месте, а перезапись не разрешена — ошибка ноды.
			if (res.action === 'skippedExists') {
				throw new Error(`Destination already exists: ${fileTo}`);
			}
			if (!(await fs.existsFile(fileTo))) {
				throw new Error(`[saveFileOnGD] Copy failed: ${baseName(fileFrom)} → ${baseName(fileTo)}`);
			}
		}

		finalFile.push(fileTo);
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { saved: finalFile };
});
