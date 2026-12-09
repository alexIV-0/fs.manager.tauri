// Лог постинга: {project}/options/_post/$MM.$YYYY.jsonl (append-only).
// Общая реализация — kit/posting/postLog.ts; здесь только подстановка хранилища
// программы (commands/storageSeam). Плагины v2 используют machinePostLogIO(ctx.machine).

import { commands, unwrap } from '@/Utils/specta';
import { ensureLocal, listFolder } from '@/Utils/storageSeam';
import {
	appendRecord as appendRecordCore,
	lastPublishedAt,
	postedFileSet,
	readAllRecords as readAllRecordsCore,
	readCooldownUntil as readCooldownUntilCore,
	writeCooldown as writeCooldownCore,
	type PostLogIO,
	type PostRecord,
} from '../../../kit/posting/postLog';

const io: PostLogIO = {
	list: async (dir) => {
		const res = await listFolder(dir, [{ type: 'jsonl', ext: ['jsonl'] }]);
		return Array.isArray(res?.jsonl) ? res.jsonl : [];
	},
	read: async (path) => String(unwrap(await commands.readFileSync(await ensureLocal(path)))),
	append: async (filePath, content) => {
		unwrap(await commands.appendFile(filePath, content));
	},
	exists: async (path) => Boolean(unwrap(await commands.checkFilePath(path, null))),
	writeAtomic: async (filePath, content) => {
		unwrap(await commands.writeFileAtomic(filePath, content));
	},
};

export { lastPublishedAt, postedFileSet };

/** Все записи из всех месячных файлов проекта. */
export function readAllRecords(projectPath: string): Promise<PostRecord[]> {
	return readAllRecordsCore(projectPath, io);
}

export function readCooldownUntil(projectPath: string, account: string): Promise<number> {
	return readCooldownUntilCore(projectPath, account, io);
}

export function writeCooldown(projectPath: string, account: string, until: number, code: number, msg: string): Promise<void> {
	return writeCooldownCore(projectPath, account, until, code, msg, io);
}

export function appendRecord(projectPath: string, rec: PostRecord): Promise<void> {
	return appendRecordCore(projectPath, rec, io);
}
