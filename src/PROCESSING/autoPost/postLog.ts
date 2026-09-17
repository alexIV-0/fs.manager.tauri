// Лог постинга: {project}/options/_post/$MM.$YYYY.jsonl (append-only).
// ЕДИНСТВЕННАЯ реализация: её зовут и драйвер автопостинга, и ноды-постеры
// (autoPostVK/TG/YT импортируют этот файл напрямую — esbuild бандлит src/ в плагин).
// До 2026-08-11 у каждого постера была своя копия, и они разъехались.
// Источник истины: последняя запись → время последнего поста (интервал) + дедуп по file.

import { commands, unwrap } from '@/Utils/specta';
import { ensureLocal, listFolder } from '@/Utils/storageSeam';
import { joinPath } from '@/Utils/joinPath';
import type { PostRecord } from './types';

function postDir(projectPath: string): string {
	return joinPath(projectPath, 'options', '_post');
}

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

function monthFile(projectPath: string, when = new Date()): string {
	return joinPath(postDir(projectPath), `${pad2(when.getMonth() + 1)}.${when.getFullYear()}.jsonl`);
}

/** Все записи из всех месячных файлов проекта. */
export async function readAllRecords(projectPath: string): Promise<PostRecord[]> {
	const dir = postDir(projectPath);
	const out: PostRecord[] = [];
	try {
		// Гейта «есть ли папка на диске» здесь больше нет: журнал живёт в облаке,
		// и на этой машине его локальной копии может не быть. Нет папки нигде —
		// `listFolder` бросит, и мы вернём пустой журнал тем же путём, что и раньше.
		const res = await listFolder(dir, [{ type: 'jsonl', ext: ['jsonl'] }]);
		const names: string[] = Array.isArray(res?.jsonl) ? res.jsonl : [];
		for (const name of names) {
			try {
				// Здесь нужны БАЙТЫ — читаем содержимое, значит гидратируем.
				const content = unwrap(await commands.readFileSync(await ensureLocal(joinPath(dir, name))));
				let broken = 0;
				for (const line of String(content).split('\n')) {
					const t = line.trim();
					if (!t) continue;
					try {
						out.push(JSON.parse(t));
					} catch {
						// Битая строка журнала: считаем, а жалуемся один раз на файл —
						// иначе один порванный файл забьёт консоль тысячей сообщений.
						broken++;
					}
				}
				if (broken) console.warn(`[postLog] ${name}: строк не разобрано — ${broken}, эти посты в дедуп не попадут`);
			} catch (e) {
				// Молчать нельзя: непрочитанный файл = потерянный месяц журнала. Дедуп
				// решит, что файл ещё не постился, а интервал — что пауза давно вышла,
				// и повтор уедет в соцсеть без единого следа, почему так вышло.
				console.warn(`[postLog] месячный файл журнала не прочитан, его записи потеряны: ${name}`, e);
			}
		}
	} catch {
		/* папки нет / не прочиталась — пустой лог */
	}
	return out;
}

/** Время (unix sec) последнего успешного поста для платформы+аккаунта. 0 — не было. */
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

/** Множество уже запощенных имён файлов ДЛЯ КОНКРЕТНОЙ ПЛАТФОРМЫ (дедуп).
 *  Один файл может быть запощен в разные площадки независимо — поэтому ключ = file+platform. */
export function postedFileSet(records: PostRecord[], platform: string): Set<string> {
	return new Set(records.filter((r) => r.status === 'published' && r.platform === platform).map((r) => r.file));
}

/** Пауза аккаунта (unix sec until) после жёсткой ошибки VK (лимит/капча/флуд). 0 — паузы нет.
 *  Файл `_post/_cooldown.json` пишет нода Poster; драйвер уважает и пропускает аккаунт. */
export async function readCooldownUntil(projectPath: string, account: string): Promise<number> {
	try {
		const p = joinPath(postDir(projectPath), '_cooldown.json');
		if (!unwrap(await commands.checkFilePath(p, null))) return 0;
		const obj = JSON.parse(String(unwrap(await commands.readFileSync(p))));
		const e = obj?.[account];
		return e && typeof e.until === 'number' ? e.until : 0;
	} catch {
		return 0;
	}
}

/** Поставить аккаунт на паузу после жёсткой ошибки площадки (лимит/капча/флуд/квота).
 *  Пишут ноды-постеры (VK, YouTube), читает `readCooldownUntil` выше — драйвер не
 *  постит с этого аккаунта до `until`. Ключ = имя аккаунта. */
export async function writeCooldown(
	projectPath: string,
	account: string,
	until: number,
	code: number,
	msg: string,
): Promise<void> {
	const dir = postDir(projectPath);
	const file = joinPath(dir, '_cooldown.json');

	let obj: Record<string, any> = {};
	try {
		if (unwrap(await commands.checkFilePath(file, null))) {
			obj = JSON.parse(String(unwrap(await commands.readFileSync(file)))) || {};
		}
	} catch {
		// битый файл паузы — перезапишем целиком, потеря здесь безобидна
	}

	obj[account] = { until, code, msg };
	// Атомарно: файл читают на каждом витке постинга, и обрыв записи посреди
	// оставил бы нечитаемый JSON — то есть паузу, про которую драйвер не узнает.
	unwrap(await commands.writeFileAtomic(file, JSON.stringify(obj, null, 2)));
}

/** Дописать запись в файл текущего месяца настоящим append'ом (O_APPEND).
 *  Файл не перезаписывается: краш посреди записи оставит максимум оборванную последнюю
 *  строку (её пропустит парсер readAllRecords), а не потеряет весь месячный файл.
 *  append_file на Rust-стороне сам создаёт файл и родительские папки. */
export async function appendRecord(projectPath: string, rec: PostRecord): Promise<void> {
	const file = monthFile(projectPath);
	unwrap(await commands.appendFile(file, JSON.stringify(rec) + '\n'));
}
