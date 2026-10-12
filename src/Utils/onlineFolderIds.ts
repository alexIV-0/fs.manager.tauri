/*
	onlineFolderIds — облачные главные папки и их проекты привязаны к ID, а не к пути.

	Каталоги зеркала переезжают: проект переименовали на сайте, папка перешла к
	команде, сайт назначил другой `mirrorName` (`TEAM_FOLDERS_DESKTOP.md`, пункт 6).
	Rust двигает каталог на диске сам (`relocate.rs`), а здесь за ним едут настройки
	интерфейса — иначе главная папка указывала бы в пустоту, а выключенный проект и его
	активность терялись бы как «удалённые».

	- Главная онлайн-папка хранит `ownerId`, путь вычисляется из листинга корня
	  зеркала (у каждой папки владельца `fileId` = id владельца).
	- Off-список и активность остаются в прежнем формате (по имени каталога: это
	  горячий цикл, и формат LS не меняем — см. `folderState.ts`). Зато рядом лежит
	  карта `projectId → имя каталога`, и при переезде записи переносятся на новое
	  имя до того, как чистка решит, что проект удалён.

	Локальные главные папки и рабочие папки локальной обработки не трогаем.
*/

import { browseMirror } from './storageSeam';
import { loadFromLocalStorage, saveToLocalStorage } from './loadSaveToLS';
import { renameActivity } from './projectActivityLS';
import { mainFolders_stor } from '@/Store/MainWin/mainFolders_store';

const idsKey = (mainFolderId: string) => `${mainFolderId}::projectIds`;
const norm = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase();

/**
 * Найти каждой онлайн-папке её владельца и выправить путь.
 *
 * Миграция старых записей: `ownerId` нет — ищем владельца по нынешнему пути. Путь
 * ещё указывает туда, где папка лежала, и именно на этом шаге id запоминается;
 * дальше путь вычисляется уже из id.
 */
export async function resolveOnlineFolders(mirrorRoot: string | null | undefined): Promise<void> {
	if (!mirrorRoot) return;
	const { mainFolderArr, updateParameters } = mainFolders_stor.getState();
	if (!mainFolderArr.some((f) => f.online)) return;

	const owners = await browseMirror(mirrorRoot);
	if (!owners) return;
	const dirs = owners.filter((o) => o.isDir && o.storage?.fileId);

	for (const f of mainFolderArr) {
		if (!f.online) continue;
		const ownerId = f.ownerId ?? dirs.find((o) => norm(o.path) === norm(f.path))?.storage?.fileId;
		if (!ownerId) continue;
		const now = dirs.find((o) => o.storage?.fileId === ownerId);
		// Владельца в листинге нет (доступ отозван, сайт недоступен) — путь не трогаем:
		// лучше старый путь, чем пустой.
		const path = now ? now.path : f.path;
		if (ownerId !== f.ownerId || path !== f.path) {
			updateParameters({ id: f.id, ownerId, path });
		}
	}
}

/**
 * Перенести записи проектов, чьи каталоги переехали, со старых имён на новые.
 *
 * `rows` — листинг главной папки из зеркала: имя каталога и `fileId` = id проекта.
 * Возвращает `projectFolders` с переименованными записями — порядок в колонке
 * сохраняется, проект не уезжает в конец как новый.
 */
export function rekeyMovedProjects(
	mainFolderId: string,
	rows: { name: string; isDir: boolean; storage?: { fileId?: string | null } | null }[],
	projectFolders: string[],
): string[] {
	const prev: Record<string, string> = loadFromLocalStorage(idsKey(mainFolderId)) || {};
	const next: Record<string, string> = {};
	const renames = new Map<string, string>();
	for (const r of rows) {
		const id = r.storage?.fileId;
		if (!r.isDir || !id) continue;
		next[id] = r.name;
		if (prev[id] && prev[id] !== r.name) renames.set(prev[id], r.name);
	}
	saveToLocalStorage(idsKey(mainFolderId), next);
	if (renames.size === 0) return projectFolders;

	const offList: string[] = loadFromLocalStorage(mainFolderId) || [];
	if (offList.some((n) => renames.has(n))) {
		saveToLocalStorage(
			mainFolderId,
			offList.map((n) => renames.get(n) ?? n),
		);
		window.dispatchEvent(new CustomEvent('folders-off-list-changed', { detail: { key: mainFolderId } }));
	}
	renameActivity(mainFolderId, renames);
	return projectFolders.map((n) => renames.get(n) ?? n);
}

