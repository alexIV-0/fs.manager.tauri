// Общие шаги прогона одной папки: выбор папки в сторе, список IN, описание проекта и
// элемента. Вынесены из `findFilesForSingleFolder`, чтобы тестовый запуск ноды
// (`runNodeTest`) собирал элемент РОВНО так же, как обычный прогон.

import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { mainFolders_stor } from '@/Store/MainWin/mainFolders_store';
import { joinPath } from '@/Utils/joinPath';
import { basename } from '@/Utils/path';
import { commands, unwrap } from '@/Utils/specta';
import { listFolderNames, pathInfo } from '@/Utils/storageSeam';
import type { RunStampInfo } from '@kit/utils/timeStamp';
import { clearFileNameAndID } from './clearFileNameAndID';
import { getDescription } from './getDescription';
import { injectMachineLocals } from './machineLocals';
import { projectNamesFor } from './projectNames';

export type ProjectNames = Awaited<ReturnType<typeof projectNamesFor>>;

/**
 * Выставляет mainFolderIndex и curentFolderIndex: collectFilesFromFolderFunc читает их
 * из isScanningStore напрямую, поэтому до `findItemAndCreateProps`. `false` — главной
 * папки нет в сторе.
 */
export function selectFolderForScan(projectPathOnGD: string, mainFolderPath: string): boolean {
	const projectName = basename(projectPathOnGD);
	const { mainFolderArr } = mainFolders_stor.getState();
	const { setMainFolderIndex, setCurentFolderIndex } = isScanningStore.getState();

	const mainFolderIdx = mainFolderArr.findIndex((f) => f.path === mainFolderPath);
	if (mainFolderIdx === -1) {
		console.warn('selectFolderForScan: mainFolder not found in store for path:', mainFolderPath);
		return false;
	}

	const folderIdx = mainFolderArr[mainFolderIdx].projectFolders.findIndex((f) => f === projectName);
	setMainFolderIndex(mainFolderIdx);
	setCurentFolderIndex(folderIdx !== -1 ? folderIdx : 0);
	return true;
}

/**
 * Top-level содержимое IN без «забаненных» дефисом. `null` — IN нет или в ней пусто.
 *
 * Через шов состава: в облачном проекте IN живёт в каталоге, и на диске её может не быть
 * вовсе. Дефис в начале имени — «мягкий бан»: объект остаётся на виду в IN, но на
 * обработку больше не идёт (для файлов — с 2026-09-23, `markSkippedWithDash` в
 * processItem.ts; ту же конвенцию читает `isHeldBack` в innovation-hub/lib/pipeline/scan.ts).
 */
export async function listInFolder(projectPathOnGD: string): Promise<{ files: string[]; folders: string[] } | null> {
	let inItems: { files: string[]; folders: string[] } | null = null;
	try {
		inItems = await listFolderNames(joinPath(projectPathOnGD, 'IN'));
	} catch {
		return null;
	}
	const notBanned = (name: string) => !name.trim().startsWith('-');
	const folders = (inItems?.folders ?? []).filter(notBanned);
	const files = (inItems?.files ?? []).filter(notBanned);
	if (files.length === 0 && folders.length === 0) return null;
	return { files, folders };
}

/** Описание проекта — общая часть для всех элементов витка. */
export async function buildProjectDescription(
	nodesProps: any,
	projectPathOnGD: string,
	mainFolderPath: string,
	runStamp: RunStampInfo,
): Promise<{ description: Record<string, any>; names: ProjectNames }> {
	const description = getDescription(nodesProps);
	description.year = runStamp.year;
	description.findTime = runStamp.findTime;
	description.stampedAt = runStamp.stampedAt;
	description.tzOffsetMin = runStamp.tzOffsetMin;
	description.tz = runStamp.tz;
	// У облачного проекта имя каталога может нести метку создателя — в описание идёт
	// чистое имя, а рабочая папка повторяет зеркало (`utils/projectNames.ts`).
	const names = await projectNamesFor(projectPathOnGD);
	description.projectName = names.projectName;
	description.projectPathGD = projectPathOnGD;
	description.mainFolderName = names.mainFolderName;
	description.mainFolderPath = mainFolderPath;
	description.infoText = `${names.mainFolderName}/${names.projectName}`;

	// Пути к программам, папки данных, алиасы масок, словарь типов, локальный корень —
	// всё, что у каждой машины своё. Общая функция с режимом воркера: задача от сайта
	// этих полей не несёт, и подставлять их обязаны обе точки входа одинаково.
	injectMachineLocals(description);
	return { description, names };
}

/**
 * Дописывает в `description` поля конкретного элемента. `false` — элемент забанен
 * дефисом (рекурсивный обход приходит со своими именами, мимо фильтра `listInFolder`).
 */
export async function fillItemDescription(
	description: Record<string, any>,
	item: string,
	localFolder: string,
	names: ProjectNames,
): Promise<boolean> {
	// МЕТАДАННЫЕ, а не байты: гидратировать здесь нельзя. Этот вызов идёт на
	// КАЖДЫЙ найденный файл, и скачивание тут означало бы выкачивание всего
	// архива при первом же обходе проекта.
	const cloud = await pathInfo(item);
	const fileInfo: any = cloud
		? { size: cloud.size ?? 0, is_dir: cloud.isFolder, is_file: !cloud.isFolder }
		: unwrap(await commands.getFileInfo(item));
	const curItemName = basename(item);

	// Rust FileInfo сериализуется как snake_case (is_dir/is_file). Раньше тут читали
	// fileInfo.isDirectory (Electron-имя) — поле было undefined, и папки определялись
	// как файлы. Это и ломало postProcess для папок (deleteAfter+folder не отрабатывал).
	const isDir: boolean = Boolean(fileInfo?.is_dir ?? fileInfo?.isDirectory);
	const isFile: boolean = Boolean(fileInfo?.is_file ?? fileInfo?.isFile);

	if (curItemName.trim().startsWith('-')) return false;

	const clearNameAndId = clearFileNameAndID(curItemName, isDir);

	description.mainWorkFolder = joinPath(localFolder, names.mainFolderName, names.projectDir);
	description.isFolder = isDir;
	description.curItem = curItemName;
	description.id = clearNameAndId.id;
	description.clearName = clearNameAndId.clearName;
	description.pathForDelete = item;
	description.size = isFile ? fileInfo.size : 0;
	return true;
}
