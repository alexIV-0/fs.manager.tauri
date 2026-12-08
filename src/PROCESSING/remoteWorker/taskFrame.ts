// Общая обвязка задачи очереди — для обеих веток `runTask`: конвейера (элемент IN →
// processItem) и «Плейграунда» (шаги плагинов, runPlaygroundTask.ts, openspec/changes/
// add-playground-machine-steps, design Д1). Вынесено из runTask.ts без изменения поведения:
// каталог проекта и путь в зеркале с повтором раскладки, продление аренды по шагу,
// ожидание заливки, логические пути результата.

import { commands, unwrap } from '@/Utils/specta';
import { dirname } from '@/Utils/path';
import { flushUploads, listFolderNames, pathInfo } from '@/Utils/storageSeam';
import { toLogicalPath } from './logicalPath';
import { refreshMirrorLayout } from './showTaskInColumns';
import { useWorker_store } from '@/Store/Processing/useWorker_store';

export type WorkerLog = (level: 'info' | 'warn' | 'error', text: string) => void;

export interface TaskOutcome {
	status: 'done' | 'error' | 'released';
	outFiles: string[];
	/**
	 * `outFiles` с привязкой к терминальной ноде графа (`outFilesByNode` в `done`).
	 * Пути — в той же логической форме, каждый есть в `outFiles`; файлы из папки-результата
	 * получают id ноды, выдавшей папку.
	 */
	outFilesByNode: { nodeId: string; path: string }[];
	totalCost: number;
	error?: string;
	/** Для `status: 'released'` — причина возврата в очередь (набор плагинов и т.п.). */
	reason?: string;
}

/**
 * Набор плагинов задачи (use-plugin-catalog, решение 3): обеспечить ЦЕЛИКОМ до запуска и
 * держать до конца. Неполный или чужой номер — задача возвращается в очередь с причиной, а НЕ
 * выполняется на текущем/стартовом наборе. `null` — набор удержан (или задача без набора).
 */
export async function holdTaskSet(task: { taskId: string; pluginSet?: number | null }, log: WorkerLog): Promise<TaskOutcome | null> {
	if (task.pluginSet == null) return null;
	const ensured = await commands.pluginEnsureSet(task.pluginSet);
	if (ensured.status === 'error') {
		const reason = `набор плагинов ${task.pluginSet}: ${ensured.error}`;
		log('warn', `[worker] задача ${task.taskId} возвращена: ${reason}`);
		return { status: 'released', outFiles: [], outFilesByNode: [], totalCost: 0, reason };
	}
	const held = await commands.pluginHoldSet(task.taskId, task.pluginSet);
	if (held.status === 'error') {
		const reason = `удержание набора ${task.pluginSet}: ${held.error}`;
		log('warn', `[worker] задача ${task.taskId} возвращена: ${reason}`);
		return { status: 'released', outFiles: [], outFilesByNode: [], totalCost: 0, reason };
	}
	return null;
}

/** Удержание набора снимается вместе с задачей: дальше — обычные правила уборки. */
export async function releaseTaskSet(task: { taskId: string; pluginSet?: number | null }): Promise<void> {
	if (task.pluginSet != null) await commands.pluginReleaseTask(task.taskId).catch(() => {});
}

/**
 * Как часто продлеваем аренду, пока ИДЁТ ШАГ.
 *
 * Продление привязано к текущему шагу, а не к тому, что задача ещё не вернулась, — и
 * это не деталь. Прежний пульс шёл по таймеру всегда: обработка кончилась в 08:30, а в
 * 08:34 уходило очередное «обработка идёт», аренда сдвигалась ещё на 15 минут, и
 * сборщик протухших аренд такую задачу не подобрал бы никогда. Пока шаг реально идёт
 * (рендер AE — это сорок минут), продлевать обязаны, иначе задачу заберёт другая машина
 * посреди работы.
 *
 * «Машина жива» через это НЕ сообщается: `ping` шлёт демон синхронизации сам, раз в
 * пульс, независимо от режима воркера (`storage/daemon.rs`).
 */
export const LEASE_RENEW_MS = 5 * 60 * 1000;
/** Сколько ждём, пока заливка результата опустеет, прежде чем отчитаться. */
const UPLOAD_WAIT_MS = 10 * 60 * 1000;

/**
 * Корень проекта из пути файла: снимаем `folderPath` и имя.
 *
 * Считаем от известного числа сегментов, а не поиском «IN» в пути: имя папки проекта
 * тоже может быть `IN`, и поиск сработал бы не на том уровне.
 */
export function projectRootFromFile(filePath: string, folderPath: string): string {
	const depth = String(folderPath ?? '')
		.split('/')
		.filter(Boolean).length;
	let root = dirname(filePath); // сняли имя файла
	for (let i = 0; i < depth; i++) root = dirname(root);
	return root;
}

/**
 * Каталог проекта в локальном индексе. Без этого `mirror_path_for` не знает, где
 * лежит файл: проект мог вообще ни разу не открываться на этой машине.
 */
export async function catchUpProject(projectId: string): Promise<void> {
	await commands.storageCatchUp(projectId).catch((e: any) => {
		throw new Error(`каталог проекта не обновился: ${e?.message ?? e}`);
	});
}

/**
 * Идентичность → путь в зеркале.
 *
 * Раскладку `<владелец>/<проект>` строит карта из ответа `/projects`, а обновляет её
 * демон раз в пару минут. Проект, созданный на сайте только что, в локальной карте
 * ещё не значится — и первая задача по нему падала бы на «проект не найден в
 * раскладке зеркала», хотя всё остальное на месте. Поэтому один раз пересобираем
 * карту и пробуем снова.
 */
export async function mirrorPathWithRetry(resolvePath: () => Promise<string>, log: WorkerLog): Promise<string> {
	try {
		return await resolvePath();
	} catch (e: any) {
		log('info', `[worker] проекта нет в раскладке зеркала (${e?.message ?? e}) — обновляем список проектов`);
		await refreshMirrorLayout();
		return resolvePath();
	}
}

/** Путь в зеркале по логическому адресу: проект + папка + имя (или сама папка, если имени нет). */
export async function mirrorPathAt(projectId: string, folderPath: string, name: string): Promise<string> {
	return unwrap(await commands.storageMirrorPathAt(projectId, folderPath, name));
}

/**
 * Ждём, пока не останется неотправленного **по этому проекту**.
 *
 * Фильтр по проекту обязателен: `storageNotUploaded` отдаёт весь список зеркала, а в нём
 * может годами лежать чужой файл, который не заливается вовсе (заливку остановили
 * руками, имя не принимает хранилище). Без фильтра каждая задача упиралась бы в чужой
 * мусор и висела все десять минут вместо того, чтобы отчитаться, — ровно это и
 * выглядело как «задача навсегда в работе».
 *
 * Файлы с `reason: 'stopped'` не ждём: остановленная вручную заливка сама не
 * возобновится, ждать её — значит гарантированно проесть весь таймаут. Пишем их в лог,
 * чтобы «отчитались, а файла в облаке нет» не было загадкой.
 */
export async function waitUploads(projectPath: string, signal: AbortSignal, log: WorkerLog): Promise<boolean> {
	// Заливка идёт своей очередью и о завершении шага знает раннер, поэтому сначала
	// объявляем всё готовым, а потом ждём, пока демон разгребёт.
	await flushUploads();

	const mine = (rows: any[]) => rows.filter((r) => typeof r?.path === 'string' && toLogicalPath(projectPath, r.path) !== null);

	const until = Date.now() + UPLOAD_WAIT_MS;
	let told = false;
	while (Date.now() < until) {
		if (signal.aborted) return false;
		const all = unwrap(await commands.storageNotUploaded(500));
		const rest = mine(Array.isArray(all) ? all : []);
		const stopped = rest.filter((r) => r.reason === 'stopped');
		if (rest.length === stopped.length) {
			if (stopped.length > 0) {
				log('warn', `[worker] заливка остановлена вручную, эти файлы в облако не уехали: ${stopped.map((r) => r.name).join(', ')}`);
			}
			return true;
		}
		// Сказать, ЧЕГО ждём, — один раз и не сразу (пара секунд ожидания это норма).
		// Без этой строки затянувшееся ожидание выглядит как «задача зависла на сайте», и
		// искать причину приходится в отчётности, хотя дело в конкретном файле.
		if (!told && Date.now() - (until - UPLOAD_WAIT_MS) > 10_000) {
			told = true;
			log('info', `[worker] ждём заливки: ${rest.map((r) => `${r.name} (${r.reason})`).join(', ')}`);
		}
		await new Promise((r) => setTimeout(r, 2000));
	}
	log('warn', '[worker] ждать заливку больше не будем — таймаут. Отчитываемся, но в облаке может быть не всё');
	return false;
}

/**
 * Локальные пути результата → логические, относительно корня проекта.
 *
 * В `taskDone` нельзя слать `/Users/имя/Desktop/r2cloud/…` — это машинно-локальное, а
 * контракт очереди про него ничего не знает (`PIPELINE.md` §5: ни путей, ни ссылок).
 * Сайт кладёт присланное в `tasks.payload`, и с абсолютным путём чужой машины он не
 * сделает ничего: сопоставить с каталогом можно только по `folder_path` + `name`.
 * Поэтому отдаём `OUT/08 August/18.08-01.30_123.mp4`.
 *
 * Файлы вне папки проекта не отдаём вовсе: их нет в облаке (например, промежуточное в
 * локальной рабочей папке), и ссылаться на них сайту не на что. Молчать об этом нельзя —
 * пишем в лог, иначе «результат есть, а в отчёте пусто» превращается в загадку.
 */
export async function logicalOutFiles(
	outFiles: string[],
	outFilesByNode: { nodeId: string; path: string }[],
	projectPath: string,
	log: WorkerLog,
): Promise<{ outFiles: string[]; outFilesByNode: { nodeId: string; path: string }[] }> {
	const inside: string[] = [];
	const outside: string[] = [];
	// Логические пути каждого машинного пути: одна папка раскрывается один раз, и
	// `outFilesByNode` гарантированно состоит из тех же строк, что и `outFiles`.
	const expanded = new Map<string, string[]>();

	for (const p of outFiles) {
		if (typeof p !== 'string' || !p) continue;
		if (expanded.has(p)) {
			inside.push(...expanded.get(p)!);
			continue;
		}
		const mine: string[] = [];
		expanded.set(p, mine);
		const rel = toLogicalPath(projectPath, p);
		if (rel === null) {
			outside.push(p);
			continue;
		}
		// Сайт сопоставляет по `folder_path` + `name` — только файлы. Терминальный шаг,
		// вернувший папку, раскрываем в её файлы.
		const info = await pathInfo(p);
		if (info?.isFolder) {
			try {
				const { files } = await listFolderNames(p, true);
				for (const name of files) {
					const n = name.replace(/\\/g, '/');
					mine.push(rel ? `${rel}/${n}` : n);
				}
			} catch (e) {
				log('warn', `[worker] папка результата не прочитана, в отчёт не попала: ${p} (${e})`);
			}
		} else if (rel) {
			mine.push(rel);
		}
		inside.push(...mine);
	}

	if (outside.length > 0) {
		log('warn', `[worker] в отчёт не попали файлы вне папки проекта (их нет в облаке): ${outside.join(', ')}`);
	}

	// Пара на (нода, путь) — одна; один файл от двух финальных нод даст две пары.
	const seen = new Set<string>();
	const byNode: { nodeId: string; path: string }[] = [];
	for (const { nodeId, path } of outFilesByNode) {
		if (!nodeId || nodeId.length > 200) continue;
		for (const lp of expanded.get(path) ?? []) {
			const key = `${nodeId}\u0000${lp}`;
			if (seen.has(key)) continue;
			seen.add(key);
			byNode.push({ nodeId, path: lp });
		}
	}
	if (byNode.length > 500) {
		log('warn', `[worker] привязка файлов к нодам обрезана до 500 из ${byNode.length}`);
		byNode.length = 500;
	}
	return { outFiles: [...new Set(inside)], outFilesByNode: byNode };
}

/** Какой шаг идёт прямо сейчас — по нему продлевается аренда. */
export type CurrentStep = { id: string; since: number; waiting: boolean } | null;

/**
 * Продление аренды — только пока реально идёт шаг (см. `LEASE_RENEW_MS`).
 *
 * Дошедшее продление отражаем в статусбаре (`leaseUntil`): иначе локальный отсчёт
 * честно доходит до 00:00 на любом шаге длиннее срока аренды, хотя сервер её
 * продлевает, — и «в работе» по счётчику неотличимо от «завис». А вот НЕдошедшее
 * отражать нельзя: тогда 00:00 — правда, отчёты до сайта не идут, и задача
 * действительно может уйти другой машине по протуханию.
 *
 * `leaseSec` — срок аренды из ответа claim (TTL задаёт сервер). Возвращает остановку.
 */
export function startLeaseRenewal(input: {
	current: () => CurrentStep;
	report: (stepId: string, status: 'running', message: string) => Promise<boolean>;
	leaseSec: number | null;
}): () => void {
	let renewBusy = false;
	const renew = setInterval(() => {
		const cur = input.current();
		if (!cur || renewBusy) return; // между шагами и на ожидании заливки аренду не двигаем
		const mins = Math.round((Date.now() - cur.since) / 60000);
		renewBusy = true;
		void input
			.report(cur.id, 'running', cur.waiting ? `ждёт свободный слот ${mins} мин` : `шаг идёт ${mins} мин`)
			.then((ok) => {
				if (ok && input.leaseSec && input.leaseSec > 0) {
					useWorker_store.getState().setStatus({ leaseUntil: Math.floor(Date.now() / 1000) + input.leaseSec });
				}
			})
			.finally(() => {
				renewBusy = false;
			});
	}, LEASE_RENEW_MS);
	return () => clearInterval(renew);
}

/** Срок аренды из ответа claim — им же считаем продление (ответ `progress` срок не возвращает). */
export function leaseSecondsOf(leaseExpiresAt: string | null | undefined): number | null {
	return leaseExpiresAt ? Math.floor((new Date(leaseExpiresAt).getTime() - Date.now()) / 1000) : null;
}
