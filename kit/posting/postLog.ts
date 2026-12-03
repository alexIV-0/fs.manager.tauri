// Журнал автопостинга: {project}/options/_post/$MM.$YYYY.jsonl (append-only).
// Общая реализация для драйвера программы и плагинов v2. Хранилище приходит через
// PostLogIO: программа подставляет commands/storageSeam, машинный плагин — ctx.machine.

import type { MachineContext } from '../plugin/define';
import { joinPath } from '../utils/filePath';

/** Запись журнала, общая для всех площадок. */
export interface PostRecord {
	ts: number;
	publishedAt: number;
	project?: string;
	platform: string;
	account: string;
	file: string;
	mode: string;
	ownerId?: number;
	videoId?: number | string;
	postId?: number;
	chatId?: string | number;
	channel?: string;
	messageId?: number;
	permalink: string;
	status: string;
	error?: string;
}

/** Операции хранилища, нужные журналу; секретов и сервисов площадок здесь нет. */
export interface PostLogIO {
	/** Имена месячных jsonl-файлов в папке. */
	list(dir: string): Promise<string[]>;
	read(path: string): Promise<string>;
	append(path: string, content: string): Promise<void>;
	exists(path: string): Promise<boolean>;
	writeAtomic(path: string, content: string): Promise<void>;
}

function postDir(projectPath: string): string {
	return joinPath(projectPath, 'options', '_post');
}

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

function monthFile(projectPath: string, when = new Date()): string {
	return joinPath(postDir(projectPath), `${pad2(when.getMonth() + 1)}.${when.getFullYear()}.jsonl`);
}

/** Все записи из всех месячных файлов проекта. Непрочитанный файл не исчезает молча. */
export async function readAllRecords(projectPath: string, io: PostLogIO): Promise<PostRecord[]> {
	const dir = postDir(projectPath);
	const out: PostRecord[] = [];
	try {
		const names = await io.list(dir);
		for (const name of names) {
			try {
				// Нужны байты: машинная fs.read перед чтением гидратирует облачный файл.
				const content = await io.read(joinPath(dir, name));
				let broken = 0;
				for (const line of String(content).split('\n')) {
					const text = line.trim();
					if (!text) continue;
					try {
						out.push(JSON.parse(text));
					} catch {
						broken++;
					}
				}
				if (broken) console.warn(`[postLog] ${name}: строк не разобрано — ${broken}, эти посты в дедуп не попадут`);
			} catch (e) {
				console.warn(`[postLog] месячный файл журнала не прочитан, его записи потеряны: ${name}`, e);
			}
		}
	} catch {
		// Папки нет / не прочиталась — пустой журнал, как у прежней реализации.
	}
	return out;
}

/** Unix-секунды последнего успешного поста платформы+аккаунта; 0 — не было. */
export function lastPublishedAt(records: PostRecord[], platform: string, account: string): number {
	let max = 0;
	for (const r of records) {
		if (r.platform === platform && r.account === account && r.status === 'published') {
			const at = r.publishedAt || r.ts || 0;
			if (at > max) max = at;
		}
	}
	return max;
}

/** Имена уже опубликованных файлов конкретной платформы. */
export function postedFileSet(records: PostRecord[], platform: string): Set<string> {
	return new Set(records.filter((r) => r.status === 'published' && r.platform === platform).map((r) => r.file));
}

/** Пауза аккаунта после жёсткой ошибки площадки; 0 — паузы нет. */
export async function readCooldownUntil(projectPath: string, account: string, io: PostLogIO): Promise<number> {
	try {
		const p = joinPath(postDir(projectPath), '_cooldown.json');
		if (!(await io.exists(p))) return 0;
		const obj = JSON.parse(await io.read(p));
		const e = obj?.[account];
		return e && typeof e.until === 'number' ? e.until : 0;
	} catch {
		return 0;
	}
}

/** Поставить аккаунт на паузу после лимита/капчи/флуда/квоты. */
export async function writeCooldown(
	projectPath: string,
	account: string,
	until: number,
	code: number,
	msg: string,
	io: PostLogIO,
): Promise<void> {
	const file = joinPath(postDir(projectPath), '_cooldown.json');
	let obj: Record<string, any> = {};
	try {
		if (await io.exists(file)) obj = JSON.parse(await io.read(file)) || {};
	} catch {
		// Битый файл паузы перезаписываем целиком, как и раньше.
	}
	obj[account] = { until, code, msg };
	await io.writeAtomic(file, JSON.stringify(obj, null, 2));
}

/** Дописать запись текущего месяца настоящим append'ом (O_APPEND у машинной fs). */
export async function appendRecord(projectPath: string, rec: PostRecord, io: PostLogIO): Promise<void> {
	await io.append(monthFile(projectPath), JSON.stringify(rec) + '\n');
}

/** PostLogIO поверх полного машинного ctx плагина v2 (те же host-сервисы, что у v1). */
export function machinePostLogIO(machine: Pick<MachineContext['machine'], 'fs' | 'invoke'>): PostLogIO {
	const { fs, invoke } = machine;
	return {
		list: async (dir) => {
			// У listFolder ключ результата равен type фильтра — поэтому jsonl, а не files.
			const res = (await fs.someFromFolder(dir, [{ type: 'jsonl', ext: ['jsonl'] } as any])) as unknown as Record<string, string[]>;
			if (Array.isArray(res?.jsonl)) return res.jsonl;
			return (Array.isArray(res?.files) ? res.files : []).filter((name) => name.toLowerCase().endsWith('.jsonl'));
		},
		read: (path) => fs.read(path),
		append: async (path, content) => {
			await fs.append(path, content);
		},
		exists: async (path) => Boolean(await invoke('check_file_path', { path, name: null })),
		writeAtomic: async (filePath, content) => {
			await invoke('write_file_atomic', { filePath, content });
		},
	};
}
