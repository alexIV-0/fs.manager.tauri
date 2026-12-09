// Исполнение одной задачи из очереди: онлайн-описание → локальный элемент → processItem.
//
// Задача от сайта намеренно не содержит ни путей, ни ссылок (`PIPELINE.md` §5): presigned
// URL живёт минуты, а задача может простоять в очереди часы и переретраиться завтра. В ней
// лежит ИДЕНТИЧНОСТЬ файла (`fileId`, `s3Key`, `folderPath`, `name`) — превратить её в
// локальный путь обязана машина, и делается это здесь.
//
// ГДЕ МАТЕРИАЛИЗУЕТСЯ: в зеркале, не в отдельном scratch. Рассматривали `/tmp/job-XXXX/` и
// отказались — половина работы уже сделана: гидрация по требованию живёт в host-сервисах
// (`fs.read`/`fs.copy` сами тянут байты), заливка результата — watcher зеркала плюс демон,
// вытеснение скачанного — TTL и лимит размера. Со scratch пришлось бы писать заливку,
// чистку и вытеснение заново.
//
// Исполняет ОБЩИЙ движок `processItem` — тот же, что гоняет локальный прогон и постинг.
// Здесь только сборка элемента и отчёт наверх.

import { commands, unwrap } from '@/Utils/specta';
import { basename, dirname } from '@/Utils/path';
import { projectNamesFor } from '../utils/projectNames';
import { joinPath } from '@/Utils/joinPath';
import { makeRunStampInfo } from '@kit/utils/timeStamp';
import { ensureLocal, ensureLocalStrict, listFolderNames, pathInfo } from '@/Utils/storageSeam';
import { clearFileNameAndID } from '../utils/clearFileNameAndID';
import { injectMachineLocals } from '../utils/machineLocals';
import { sendFindItemToRegistrationProcessDatabase } from '../utils/sendFindItemToRegistrationProcessDatabase';
import { checkRequiredAccounts, collectRequiredAccountsFromPayload, collectRequiredAccountsFromPlaygroundPayload, describeProblem } from '../utils/vendorAccountsGate';
import { processItem } from '../processItem';
import { RUN_WORKER } from '../runLanes';
import { showTaskInColumns } from './showTaskInColumns';
import { catchUpProject, holdTaskSet, leaseSecondsOf, logicalOutFiles, mirrorPathWithRetry, projectRootFromFile, releaseTaskSet, startLeaseRenewal, waitUploads, type TaskOutcome } from './taskFrame';
import { parsePlaygroundPayload, taskKindOf } from './playgroundTask';
import { runPlaygroundTask } from './runPlaygroundTask';

export type { TaskOutcome } from './taskFrame';

type SourceIdentity = {
	fileId?: string | null;
	s3Key?: string;
	name?: string;
	folderPath?: string;
	sizeBytes?: number;
	isFolder?: boolean;
};

/**
 * Мост «шаги пайплайна → отчёты в очередь».
 *
 * ── Почему через шину событий ─────────────────────────────────────────────────
 * `processItem` уже рассылает `node:start` / `node:done` / `node:error` в локальную шину
 * `processing:event` (её слушает и окно логов, и граф в NODE_WIN). Отдельный колбэк в
 * движок означал бы второй, параллельный способ узнать одно и то же — и обязанность
 * поддерживать их согласованными. Воркер живёт в том же realm'е, что `processItem`,
 * поэтому шина ему доступна как есть.
 *
 * ── Почему `graphNodeId` ──────────────────────────────────────────────────────
 * Сайт сопоставляет отчёты со шагами по тем id, которые сам положил в
 * `payload.processingQueue` (`mainSearch`, `MQx1_`, `W4eDu`, …). Мы раньше слали
 * синтетические `start`/`running` — они не совпадали ни с чем, сайт принимал их молча, и
 * все шаги оставались `queued` при работающей обработке. У саб-шагов `loop` `nodeId`
 * суффиксирован (`X#3`), а `graphNodeId` — исходный id ноды; в очередь идёт он.
 *
 * ── Фильтр по элементу ────────────────────────────────────────────────────────
 * Шина глобальная, поэтому берём только события своего элемента: `itemId` у элемента
 * воркера равен `taskId` (`description.dbItemId`, см. `processItem`). Это же и
 * разделяет два одновременных раннера: события локальной обработки идут по той же
 * шине, но с чужими `itemId`, и в очередь сайта не попадают.
 *
 * ── `node:wait` = шаг уже наш ─────────────────────────────────────────────────
 * Семафоры пулов общие с локальным прогоном, поэтому шаг воркера может ждать слот
 * (`local: 1` — один After Effects на машину) сколько угодно долго. Ожидание — это
 * работа над задачей, и аренду в это время держать обязаны: без отметки «шаг идёт»
 * она протухнет через пятнадцать минут, и ту же задачу возьмёт другая машина, пока
 * эта стоит в очереди за слотом. Поэтому `current` ставится на `node:wait`, а не на
 * `node:start`; наружу до реального старта уходит `running` с пояснением, чего ждём.
 */
function reportSteps(
	taskId: string,
	queue: { progress: (t: string, s: string, st: any, m?: string) => Promise<void> },
	log: (level: 'info' | 'warn' | 'error', text: string) => void,
) {
	let current: { id: string; since: number; waiting: boolean } | null = null;

	// Отчёт не должен ронять обработку: сайт может лежать, а работа уже сделана и её
	// надо довести. Поэтому промис никогда не отклоняется — неудача уходит в лог и
	// возвращается `false`, а ждать его никто не обязан. Единственный, кому исход
	// нужен, — пульс аренды (`LEASE_RENEW_MS`): продление в статусбаре отражаем,
	// только если отчёт реально дошёл.
	const report = (stepId: string, status: 'running' | 'done' | 'error', message?: string): Promise<boolean> =>
		queue.progress(taskId, stepId, status, message).then(
			() => true,
			(e: any) => {
				log('warn', `[worker] отчёт о шаге ${stepId} не ушёл: ${e?.message ?? e}`);
				return false;
			},
		);

	const onEvent = (ev: Event) => {
		const detail = (ev as CustomEvent).detail ?? {};
		const { type, payload } = detail;
		if (!payload || payload.itemId !== taskId) return;

		const stepId: string | undefined = payload.graphNodeId ?? payload.nodeId;
		if (!stepId) return;

		if (type === 'node:wait') {
			// Только отмечаем, за какой шаг держимся: отчёт отсюда НЕ шлём. Слот почти
			// всегда свободен, и лишний `running` на каждый шаг удвоил бы разговор с
			// сайтом ни за чем. Если ожидание затянется — его подхватит пульс аренды
			// (`LEASE_RENEW_MS`), а он и есть единственное, ради чего эта отметка нужна.
			current = { id: stepId, since: Date.now(), waiting: true };
		} else if (type === 'node:start') {
			current = { id: stepId, since: Date.now(), waiting: false };
			report(stepId, 'running');
		} else if (type === 'node:done') {
			if (current?.id === stepId) current = null;
			report(stepId, 'done');
		} else if (type === 'node:error') {
			if (current?.id === stepId) current = null;
			report(stepId, 'error', payload.message ?? 'шаг упал');
		}
	};

	window.addEventListener('processing:event', onEvent);

	return {
		report,
		/** Какой шаг идёт прямо сейчас — по нему продлевается аренда. */
		current: () => current,
		stop: () => window.removeEventListener('processing:event', onEvent),
	};
}

export async function runTask(
	task: { taskId: string; projectId: string; payload: any; leaseExpiresAt?: string | null; pluginSet?: number | null },
	queue: { progress: (t: string, s: string, st: any, m?: string) => Promise<void> },
	signal: AbortSignal,
	log: (level: 'info' | 'warn' | 'error', text: string) => void,
): Promise<TaskOutcome> {
	try {
		return await runTaskInner(task, queue, signal, log);
	} finally {
		// done, error, released и ранние отказы проходят одну дверь: копия сайта не
		// переживает задачу. Ошибка уборки не меняет уже известный исход, но видна в логе.
		try {
			const result = await commands.vaultForgetTask(task.taskId);
			if (result.status === 'error') log('warn', `[worker] ключи задачи ${task.taskId} не стёрты: ${result.error}`);
		} catch (e) {
			log('warn', `[worker] ключи задачи ${task.taskId} не стёрты: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
}

async function runTaskInner(
	task: { taskId: string; projectId: string; payload: any; leaseExpiresAt?: string | null; pluginSet?: number | null },
	queue: { progress: (t: string, s: string, st: any, m?: string) => Promise<void> },
	signal: AbortSignal,
	log: (level: 'info' | 'warn' | 'error', text: string) => void,
): Promise<TaskOutcome> {
	// Вид задачи (add-playground-machine-steps, design Д1): нет `kind` — конвейер, как раньше;
	// `playground` — шаги плагинов сценария сайта; чужой вид — ошибка, а не угадывание.
	const kind = taskKindOf(task.payload);
	if ('error' in kind) return { status: 'error', outFiles: [], outFilesByNode: [], totalCost: 0, error: kind.error };
	if (kind.kind === 'playground') return runPlaygroundBranch(task, queue, signal, log);

	const payload = structuredClone(task.payload ?? {});
	const source: SourceIdentity = payload?.mainSearch?.output?.[0] ?? {};

	// Адрес источника: у файла — `fileId`, у папки — логический путь (`folderPath` +
	// `name`). Папка в `IN` в каталоге не значится, записи и `fileId` у неё нет, и сайт
	// присылает задачу на неё без него. Нет ни того, ни другого — задачу собрал сайт
	// неправильно, а не сбой машины: сообщаем внятно, а не падаем внутри processItem.
	const byLocation = !source.fileId && Boolean(source.name);
	if (!source.fileId && !byLocation) {
		// В текст кладём то, что пришло вместо идентичности: без этого по одной строке
		// не понять, пуст ли `mainSearch.output` целиком или источник другой формы.
		const got = payload?.mainSearch?.output;
		const what = !Array.isArray(got) || got.length === 0
			? 'mainSearch.output пуст'
			: `источник: ${JSON.stringify(got[0]).slice(0, 300)}`;
		log('error', `[worker] задача ${task.taskId}: нет ни fileId, ни имени источника, ${what}`);
		return { status: 'error', outFiles: [], outFilesByNode: [], totalCost: 0, error: `в задаче нет ни fileId, ни имени источника (${what})` };
	}

	// 0. Гейт учёток внешних сервисов — ДО скачивания файла и любой другой работы.
	//
	// Тот же смысл, что у `vendorAccountsGate.ts` для локального прогона (VENDOR_KEYS_CONTRACT.md
	// §6.6): плагин упал бы тоже, но посреди работы, с наполовину скачанным файлом и
	// начатым рендером. Здесь же ключей может не быть ПРОСТО ПОТОМУ, что программу только
	// что перезапустили — они живут в памяти процесса и после старта их ещё не спрашивали.
	// Поэтому сперва идём на сайт за нужными сервисами (внутри `checkRequiredAccounts`),
	// и только если ключа нет и там — отдаём задачу как проваленную.
	// 0.5 Набор нужен до гейта: поля v2 читаются из node.json закреплённой сборки.
	const notHeld = await holdTaskSet(task, log);
	if (notHeld) return notHeld;

	const accountProblems = await checkRequiredAccounts(await collectRequiredAccountsFromPayload(payload), task.taskId);
	if (accountProblems.length > 0) {
		const reason = accountProblems.map(describeProblem).join('; ');
		await releaseTaskSet(task);
		return { status: 'error', outFiles: [], outFilesByNode: [], totalCost: 0, error: reason };
	}

	// 1. Каталог проекта в локальном индексе. Без этого `mirror_path_for` не знает, где
	//    лежит файл: проект мог вообще ни разу не открываться на этой машине.
	await catchUpProject(task.projectId);

	// 2. Идентичность → путь в зеркале → байты на диске.
	//
	// Раскладку `<владелец>/<проект>` строит карта из ответа `/projects`, а обновляет её
	// демон раз в пару минут. Проект, созданный на сайте только что, в локальной карте
	// ещё не значится — и первая задача по нему падала бы на «проект не найден в
	// раскладке зеркала», хотя всё остальное на месте. Поэтому один раз пересобираем
	// карту и пробуем снова.
	const resolvePath = async () =>
		byLocation
			? unwrap(await commands.storageMirrorPathAt(task.projectId, source.folderPath ?? '', source.name ?? ''))
			: unwrap(await commands.storageMirrorPath(source.fileId!));
	const filePath = await mirrorPathWithRetry(resolvePath, log);

	// Папка — скачиваем всё содержимое ДО обработки, файл — только его. Ноды внутри
	// папки ищут свои типы обычным обходом диска и чужих путей не гидрируют, поэтому
	// недокачанный файл для них выглядел бы просто отсутствующим. Строго: партия,
	// обработанная без части файлов, хуже проваленной задачи.
	const srcInfo = await pathInfo(filePath);
	// Адрес без `fileId` — это папка: у файла `fileId` есть всегда. Сведений о пути может
	// не быть (папка только в каталоге), поэтому пустой ответ `pathInfo` тут не приговор.
	if (srcInfo?.isFolder || source.isFolder || (byLocation && !srcInfo)) {
		const { files } = await listFolderNames(filePath, true);
		if (files.length === 0) {
			// Пустая папка обработку не даст, а отсутствующая — тем более: отвечаем сразу,
			// а не пустым прогоном, который сайт засчитал бы успехом.
			return { status: 'error', outFiles: [], outFilesByNode: [], totalCost: 0, error: `папка источника пуста или её нет в каталоге: ${source.folderPath ?? ''}/${source.name ?? basename(filePath)}` };
		}
		for (const name of files) {
			if (signal.aborted) break;
			await ensureLocalStrict(joinPath(filePath, name));
		}
		log('info', `[worker] папка источника на диске: ${basename(filePath)}, файлов ${files.length}`);
	} else {
		await ensureLocal(filePath);
	}

	const projectPath = projectRootFromFile(filePath, source.folderPath ?? '');
	const projectDirName = basename(projectPath);
	const mainFolderPath = dirname(projectPath);
	// Имя проекта — чистое, с сайта; каталог может нести метку создателя.
	const { projectName, projectDir, mainFolderName } = await projectNamesFor(projectPath);

	// 2.1. Пользователь и его проекты — в колонки. Не ждём конца обработки: смотреть,
	//      что машина делает прямо сейчас, надо во время работы, а не после.
	await showTaskInColumns(mainFolderPath, projectDirName, log);

	// 3. Описание: то, что прислал сайт, плюс машинно-локальное и координаты элемента.
	const description = { ...(payload.description ?? {}) };

	// ── Метку прогона ставит МАШИНА, в момент взятия задачи ───────────────────
	//
	// МОМЕНТ берём свой, а не присланный сайтом. В поле `findTime` сайт кладёт
	// `collectedAt` — когда его обход нашёл файл; задача может простоять в очереди
	// часы, так что это время отвечает на другой вопрос, а маска в имени результата
	// должна говорить «когда обработали». Плюс приезжает оно сырой ISO-строкой, и
	// результат назывался `2026-08-17T20:42:18.165Z_…` — двоеточия хранилище отвергает.
	//
	// ПОЯС при этом машинный НЕ используется: `makeRunStampInfo` печатает момент в
	// опорном поясе из настроек (`time.zone`). Иначе воркер в другом часовом поясе
	// раскладывал бы ту же партию по папке `17.08-09.42` вместо `17.08-20.42`, и по
	// именам было бы не видно, что это один прогон.
	//
	// Ставим здесь один раз на всю задачу и кладём в description сам момент со
	// смещением: `findTime`, `$YYYY`, `$HH` и остальные считаются из него, поэтому
	// имя файла и папка, в которую он лёг, разойтись уже не могут.
	description.collectedAt = description.findTime; // сырое время обхода — для сверки с очередью
	const runStamp = makeRunStampInfo();
	description.findTime = runStamp.findTime;
	description.year = description.year || runStamp.year;
	description.stampedAt = runStamp.stampedAt;
	description.tzOffsetMin = runStamp.tzOffsetMin;
	description.tz = runStamp.tz;
	description.projectName = description.projectName || projectName;
	description.projectPathGD = projectPath;
	description.mainFolderPath = mainFolderPath;
	description.mainFolderName = mainFolderName;
	description.infoText = `${mainFolderName}/${projectName}`;

	// Пути к программам, папки данных, алиасы, словарь типов, локальный корень.
	const locals = injectMachineLocals(description);

	// ЛОГИЧЕСКОЕ имя — из пути в зеркале, а не из задачи.
	//
	// Путь построен каталогом (`folder_path` + `name`), поэтому его последний сегмент —
	// то самое имя, которое человек видит в папке. А `source.name` в задаче сейчас
	// ФИЗИЧЕСКОЕ: сайт выводит его из ключа R2 (`resolveInEntry` в `lib/pipeline/scan.ts`
	// режет `s3Key`), и в него входит uuid, которым бэкенд разводит объекты. Технические
	// имена не должны доходить до имён результатов вообще: `$curItemName` и `$clearName`
	// идут прямо в файл на диске.
	//
	// `source.name` оставлен фолбэком на случай, когда путь построить не удалось.
	const curItemName = basename(filePath) || source.name || '';
	const cloud = await pathInfo(filePath);
	const isFolder = Boolean(cloud?.isFolder);
	const { id, clearName } = clearFileNameAndID(curItemName, isFolder);

	description.curItem = curItemName;
	description.isFolder = isFolder;
	description.id = id;
	description.clearName = clearName;
	description.pathForDelete = filePath;
	description.size = isFolder ? 0 : (cloud?.size ?? source.sizeBytes ?? 0);
	description.mainWorkFolder = joinPath(locals.localFolder, mainFolderName, projectDir);

	// Сквозной идентификатор: запись в архиве статистики должна ссылаться на ЗАДАЧУ, а не
	// на локальный путь, — иначе связать её с очередью можно только гаданием по совпадению
	// «проект + имя файла + время» (см. SITE_STATS_LINK_PLAN.md).
	description.dbItemId = task.taskId;

	payload.description = description;
	payload.mainSearch = { ...(payload.mainSearch ?? {}), output: [filePath] };

	// 3.1. Регистрация элемента — без неё нет статистики.
	//
	// Локальный прогон делает это в `findFilesForSingleFolder`, а воркер собирает элемент
	// сам и мимо той ветки проходил целиком: `write_analytics` на финише искал запись по
	// `itemId` в `DbState`, не находил и выходил первой же строкой. Наружу это выглядело
	// так, будто настройка архива не работает, — а работа просто не регистрировалась.
	//
	// Ключом ложится `dbItemId`, то есть `taskId`: именно с ним придёт `item:end`, и
	// именно он должен оказаться в `_stats`, чтобы строка сшивалась с задачей на сайте.
	await sendFindItemToRegistrationProcessDatabase(payload);

	// 4. Отчёты о шагах. Подписываемся ДО запуска обработки, иначе первый шаг успеет
	//    начаться молча.
	const steps = reportSteps(task.taskId, queue, log);

	// Срок аренды выводим из ответа claim, а не константой: TTL задаёт сервер, и
	// зашитые 15 минут начали бы врать, когда он его поменяет. Ответ `progress`
	// срок не возвращает (Rust его разбирает и выбрасывает), поэтому продление
	// считаем тем же TTL, с которым задача была взята. Нужен только для отражения
	// продления в статусбаре (шаг 5).
	const leaseSec = leaseSecondsOf(task.leaseExpiresAt);

	// Шаг-источник закрываем сами: `processItem` идёт по очереди с ВТОРОГО элемента
	// (первый — `mainSearch`, его выход подставляется до входа в движок). Без этого отчёта
	// шаг остался бы `queued` навсегда, и полоса прогресса на сайте не дошла бы до конца
	// даже у полностью успешной задачи. Отчёт правдив: идентичность разобрана, байты на
	// диске — это и есть вся работа `mainSearch` здесь.
	const mainSearchId = Array.isArray(payload.processingQueue) ? payload.processingQueue[0] : null;
	if (typeof mainSearchId === 'string' && mainSearchId) {
		steps.report(mainSearchId, 'done', `источник получен: ${curItemName}`);
	}

	// 5. Продление аренды — только пока реально идёт шаг (см. `LEASE_RENEW_MS`).
	//
	// Дошедшее продление отражаем в статусбаре (`leaseUntil`): иначе локальный отсчёт
	// честно доходит до 00:00 на любом шаге длиннее срока аренды, хотя сервер её
	// продлевает, — и «в работе» по счётчику неотличимо от «завис». А вот НЕдошедшее
	// отражать нельзя: тогда 00:00 — правда, отчёты до сайта не идут, и задача
	// действительно может уйти другой машине по протуханию.
	const stopRenew = startLeaseRenewal({ current: steps.current, report: steps.report, leaseSec });

	try {
		const result = await processItem(payload, signal, RUN_WORKER, undefined, { pluginSet: task.pluginSet ?? null });

		if (result.status !== 'done') {
			return {
				status: 'error',
				...(await logicalOutFiles(result.outFiles, result.outFilesByNode, projectPath, log)),
				totalCost: result.totalCost ?? 0,
				error: 'обработка завершилась с ошибкой',
			};
		}

		// 6. Отчитываться можно только после того, как результат реально уехал. Иначе сайт
		//    отметит задачу готовой раньше, чем увидит файлы, и следующий шаг конвейера
		//    пойдёт по пустой папке.
		const uploaded = await waitUploads(projectPath, signal, log);
		if (!uploaded) log('warn', '[worker] заливка не завершилась в отведённое время — отчитываемся как есть');

		return {
			status: 'done',
			...(await logicalOutFiles(result.outFiles, result.outFilesByNode, projectPath, log)),
			totalCost: result.totalCost ?? 0,
		};
	} finally {
		stopRenew();
		steps.stop();
		// Удержание набора снимается вместе с задачей: дальше — обычные правила уборки.
		await releaseTaskSet(task);
	}
}

/**
 * Ветка «Плейграунда»: набор задачи, затем гейт учёток по node.json его сборок,
 * выдача с taskId и шаги плагинов. Копии стирает внешний finally runTask.
 */
async function runPlaygroundBranch(
	task: { taskId: string; projectId: string; payload: any; leaseExpiresAt?: string | null; pluginSet?: number | null },
	queue: { progress: (t: string, s: string, st: any, m?: string) => Promise<void> },
	signal: AbortSignal,
	log: (level: 'info' | 'warn' | 'error', text: string) => void,
): Promise<TaskOutcome> {
	const parsed = parsePlaygroundPayload(task.payload);
	if (!parsed.ok) return { status: 'error', outFiles: [], outFilesByNode: [], totalCost: 0, error: parsed.error };
	const notHeld = await holdTaskSet(task, log);
	if (notHeld) return notHeld;
	try {
		const required = await collectRequiredAccountsFromPlaygroundPayload(parsed.payload, task.pluginSet ?? null);
		const problems = await checkRequiredAccounts(required, task.taskId);
		if (problems.length > 0) {
			return { status: 'error', outFiles: [], outFilesByNode: [], totalCost: 0, error: problems.map(describeProblem).join('; ') };
		}
		return await runPlaygroundTask(task, parsed.payload, queue, signal, log);
	} finally {
		await releaseTaskSet(task);
	}
}
