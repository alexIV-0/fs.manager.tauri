// Рабочая папка обработки едет за каталогом облачного проекта
// (`TEAM_FOLDERS_DESKTOP.md`, пункт 7).
//
// Рабочая папка повторяет зеркало: `<localFolder>/<владелец>/<каталог проекта>`
// (`utils/projectNames.ts`). Каталог проекта переезжает — его двигает Rust
// (`relocate.rs`), а `localFolder` — настройка фронта, и про него Rust не знает.
// Поэтому здесь запоминаем, где был каждый проект (`projectId → [владелец, каталог]`),
// и при смене переносим рабочую папку одним `rename`.
//
// Пары берём у Rust из `project_dirs` — где каталог РЕАЛЬНО лежит, а не где должен:
// пока каталог в зеркале не переехал (идёт передача, место занято), не едет и рабочая
// папка.
//
// Первый запуск только запоминает пути: на этапе A имена каталогов совпадают с
// прежними `<владелец>/<проект>`, и переносить нечего. Обе папки есть — не сливаем:
// пишем в журнал и пробуем снова на следующем изменении списка проектов.
//
// Рабочие папки локальной обработки не трогаем: в `project_dirs` их нет.

import { commands, unwrap } from '@/Utils/specta';
import { joinPath } from '@/Utils/joinPath';
import { loadFromLocalStorage, saveToLocalStorage } from '@/Utils/loadSaveToLS';
import { localFolders_stor } from '@/Store/MainWin/localFolders_store';

const KEY = 'workFolderDirs';
type Dirs = Record<string, [string, string]>;

const exists = async (p: string) => unwrap(await commands.checkFilePath(p, null)) !== '';
const log = (level: 'info' | 'error', text: string) => void commands.sendLog(level, `[рабочая папка] ${text}`).catch(() => {});

let running: Promise<void> | null = null;

export function moveWorkFolders(): Promise<void> {
	// Список проектов меняется пачкой событий — второй проход ждёт первый, а не
	// переносит ту же папку параллельно.
	running = (running ?? Promise.resolve()).then(run, run);
	return running;
}

async function run(): Promise<void> {
	const { localFolder } = localFolders_stor.getState();
	if (!localFolder) return;
	let rows;
	try {
		rows = unwrap(await commands.storageProjectDirs());
	} catch {
		return; // облако не подключено
	}

	const prev: Dirs | null = loadFromLocalStorage(KEY);
	const next: Dirs = { ...(prev ?? {}) };
	for (const r of rows) {
		const cur: [string, string] = [r.ownerDir, r.projectDir];
		const was = prev?.[r.projectId];
		if (!was || (was[0] === cur[0] && was[1] === cur[1])) {
			next[r.projectId] = cur;
			continue;
		}
		const from = joinPath(localFolder, was[0], was[1]);
		const to = joinPath(localFolder, cur[0], cur[1]);
		try {
			if (!(await exists(from))) {
				next[r.projectId] = cur;
				continue;
			}
			if (await exists(to)) {
				log('error', `не перенесена: ${from} → ${to} — на новом месте уже есть папка, сливать не будем`);
				continue;
			}
			const ownerDir = joinPath(localFolder, cur[0]);
			if (!(await exists(ownerDir))) unwrap(await commands.createFolder(ownerDir));
			unwrap(await commands.renameFolder(from, to));
			next[r.projectId] = cur;
			log('info', `перенесена: ${from} → ${to}`);
		} catch (e) {
			log('error', `не перенесена: ${from} → ${to}: ${String(e)}`);
		}
	}
	saveToLocalStorage(KEY, next);
}
