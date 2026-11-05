// Имена проекта для описания обработки (`TEAM_FOLDERS_DESKTOP.md`, пункт 7).
//
// У облачного проекта имя каталога и имя проекта — разные вещи: сайт называет
// проект `test`, а каталог может нести подписи (метка создателя срезается в
// раскладке с 2026-11-05, но одноимённые проекты команда всё равно разводит
// суффиксом). В `description.projectName` (а значит в маски и имена результатов)
// идёт чистое имя, а рабочая папка повторяет зеркало —
// `<localFolder>/<владелец>/<каталог>`, — иначе два проекта `test` одной команды
// делили бы одну рабочую папку.
//
// Вне зеркала — как было: всё из имён папок, без единого лишнего вызова.

import { basename, dirname } from '@/Utils/path';
import { cloudProjectInfo } from '@/Utils/storageSeam';

export interface ProjectNames {
	/** Имя проекта для людей и масок: на сайте — чистое, локально — имя папки. */
	projectName: string;
	/** Имя каталога проекта на диске. */
	projectDir: string;
	/** Имя каталога владельца (главной папки). */
	mainFolderName: string;
}

export async function projectNamesFor(projectPath: string): Promise<ProjectNames> {
	const byPath: ProjectNames = {
		projectName: basename(projectPath),
		projectDir: basename(projectPath),
		mainFolderName: basename(dirname(projectPath)),
	};
	const info = await cloudProjectInfo(projectPath);
	if (!info) return byPath;
	return {
		projectName: info.name || byPath.projectName,
		projectDir: info.projectDir || byPath.projectDir,
		mainFolderName: info.ownerDir || byPath.mainFolderName,
	};
}
