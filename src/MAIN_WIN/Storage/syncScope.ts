/*
	syncScope — охват синхронизации: какие папки зеркала программа вообще проверяет.

	Только облачные папки первой колонки — добавленные «+ из облака» (или воркером,
	`showTaskInColumns`). Галочка не важна: снятая выключает обработку, а не
	синхронизацию. Остальное содержимое зеркала программа не трогает: в нём могут
	лежать папки другой программы на этой машине (основная и тестовая сборка на
	одном зеркале), и каталог ЭТОЙ программы о них не знает — без охвата каждый их
	файл выглядел новым и уезжал в облако заново («conflict: already exists»).

	Сам охват живёт в Rust (`StorageService::scope`), список первой колонки — здесь,
	в сторе главного окна. Поэтому окно присылает его целиком: при запуске (до
	подключения хранилища, чтобы первый обход уже знал границы) и на каждое
	изменение. Только из главного окна: в других окнах свой экземпляр стора, и
	устаревший список оттуда перетёр бы настоящий.
*/

import { mainFolders_stor, type FolderInMainStore } from '@/Store/MainWin/mainFolders_store';
import { commands } from '@/Utils/specta';

function scopePaths(folders: FolderInMainStore[]): string[] {
	return folders.filter((f) => f.online && f.path).map((f) => f.path);
}

let lastSent: string | null = null;

async function push(paths: string[]): Promise<void> {
	const key = JSON.stringify(paths);
	if (key === lastSent) return;
	lastSent = key;
	try {
		await commands.storageSetScope(paths);
	} catch (e) {
		// Не дошло — пусть следующее изменение пришлёт заново.
		lastSent = null;
		console.error('[storage] охват синхронизации не передан', e);
	}
}

/** Передать охват сейчас. Звать до подключения хранилища. */
export function pushSyncScope(): Promise<void> {
	return push(scopePaths(mainFolders_stor.getState().mainFolderArr));
}

/** Следить за первой колонкой и передавать охват на каждое изменение. Возвращает отписку. */
export function watchSyncScope(): () => void {
	return mainFolders_stor.subscribe((s) => void push(scopePaths(s.mainFolderArr)));
}
