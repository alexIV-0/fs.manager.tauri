import { localFolders_stor } from '@/Store/MainWin/localFolders_store';
import { useWorkProject_Store } from '@/Store/Processing/useWorkProject_Store';
import { findItemAndCreateProps } from './findItemAndCreateProps';
import { createProcessQueue } from './utils/createProcessQueue';
import { getSignal } from './utils/processingAbort';
import { sendFindItemToRegistrationProcessDatabase } from './utils/sendFindItemToRegistrationProcessDatabase';
import { basename } from '@/Utils/path';
import { commands, unwrap } from '@/Utils/specta';
import type { RunStampInfo } from '@kit/utils/timeStamp';
import { ensureLocal } from '@/Utils/storageSeam';
import { joinPath } from '@/Utils/joinPath';
import { buildProjectDescription, fillItemDescription, listInFolder, selectFolderForScan } from './utils/singleFolderScan';
import { checkVendorAccounts, describeProblem } from './utils/vendorAccountsGate';

/**
 * `runStamp` — метка прогона, снятая ОДИН раз в точке входа (`makeRunStampInfo`).
 * Раньше сюда ехали два готовых куска строки (`year`, `findDateName`), а остальные
 * временные маски считали время сами при каждом раскрытии. Теперь в description
 * уезжает сам момент и смещение опорного пояса — и все маски элемента считаются
 * от них, одинаково на любой машине.
 */
export async function findFilesForSingleFolder(
	projectPathOnGD: string,
	mainFolderPath: string,
	runStamp: RunStampInfo,
) {
	const { localFolder } = localFolders_stor.getState();
	const signal = getSignal();

	const projectName = basename(projectPathOnGD);

	if (!selectFolderForScan(projectPathOnGD, mainFolderPath)) return;

	// Пусто или только «-» — нет смысла читать options.json и идти дальше.
	const inList = await listInFolder(projectPathOnGD);
	if (!inList) return;
	const { files: validFiles, folders: validFolders } = inList;

	// ====== проверяем options.json =======
	// Проект может лежать в облаке — тогда конфиг надо сначала получить. Это
	// нужны БАЙТЫ, поэтому здесь гидрация. Вне зеркала вызов — no-op.
	const optionsFile = await ensureLocal(joinPath(projectPathOnGD, 'options', 'options.json'));
	if (unwrap(await commands.checkFilePath(optionsFile, null)) == '') {
		console.log('--- no "options.json" file:\n', optionsFile);
		return;
	}
	const nodesProps = JSON.parse(unwrap(await commands.readFileSync(optionsFile)));
	if (!nodesProps) {
		console.log('--- no "options.json" file:\n', optionsFile);
		return;
	}

	// ищем необходимые файлы в папке IN и создаем объект для обработки.
	// Передаём уже отсканированный top-level список — collectFilesFromFolderFunc
	// отфильтрует его в памяти по нужному searchType (без второго IPC).
	const currentAutomationProps = await findItemAndCreateProps(nodesProps, { files: validFiles, folders: validFolders });
	if (!currentAutomationProps) {
		return;
	}

	// преобразуем ноды в очередь процессов
	// Цикл в графе означает, что часть нод молча не выполнится — говорим об этом
	// вслух, уровнем error: это не шум, а причина «пайплайн не сработал».
	const processArr = createProcessQueue(nodesProps, 'mainSearch', (message) => {
		console.warn('[createProcessQueue]', message);
		void commands.sendLog('error', `[${projectName}] ${message}`).catch(() => {});
	});

	// ── Гейт учёток внешних сервисов ─────────────────────────────────────────
	//
	// Здесь, а не глубже: очередь уже построена (значит известно, какие ноды реально
	// исполнятся), но ни один файл ещё не тронут. Нет ключа — проект в этом витке
	// просто не стартует, с причиной в логе. Плагин упал бы тоже, но уже посреди
	// работы, оставив недоделанный ролик в OUT.
	const accountProblems = await checkVendorAccounts(nodesProps, processArr);
	if (accountProblems.length > 0) {
		for (const problem of accountProblems) {
			void commands
				.sendLog('error', `[${projectName}] ${describeProblem(problem)}`)
				.catch(() => {});
		}
		console.warn('[findFilesForSingleFolder] проект пропущен, нет учёток:', projectName, accountProblems);
		return;
	}

	const { description, names } = await buildProjectDescription(nodesProps, projectPathOnGD, mainFolderPath, runStamp);

	const templateObj: any = {
		processingQueue: [],
	};

	processArr.forEach((process: any) => {
		const key = process.id;
		templateObj.processingQueue.push(key);
		templateObj[key] = process;
	});

	// разделяем каждый найденный item на отдельные процессы
	const findedItems = [...currentAutomationProps.output];
	for (let item of findedItems) {
		if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

		// Защита: если item это массив, взять первый элемент
		if (Array.isArray(item)) {
			console.warn('[findFilesForSingleFolder] Item is an array, extracting first element:', item);
			item = item[0];
		}

		if (!(await fillItemDescription(description, item, localFolder, names))) continue;

		templateObj.mainSearch.output = [item];

		const objForProcessing = structuredClone(templateObj);
		objForProcessing.mainSearch.output = [item];
		objForProcessing.description = structuredClone(description);

		await sendFindItemToRegistrationProcessDatabase(objForProcessing);
		useWorkProject_Store.getState().addWorkProjectState(objForProcessing);

		// Сразу сообщаем окну логов про queued-item, чтобы оно показало все найденные файлы,
		// а не только те (MAX_PARALLEL), что ушли в обработку прямо сейчас.
		const queuedSteps = (objForProcessing.processingQueue as string[]).slice(1).map((key: string) => {
			const s = objForProcessing[key] ?? {};
			return {
				stepId: key,
				label: s.nodeLabel || s.pluginId || key,
				pluginId: s.pluginId,
				pluginVersion: s.pluginVersion,
				nodeType: s.nodeType ?? 'default',
				cost: String(s.cost ?? '0'),
				costUnit: s.costUnit ?? 'run',
				isTerminal: Boolean(s.isTerminal),
			};
		});

		const findTime: string | undefined = objForProcessing.description?.findTime;
		const queuedItemId: string =
			objForProcessing.description?.dbItemId ??
			(objForProcessing.description?.pathForDelete && findTime ? `${objForProcessing.description.pathForDelete}:${findTime}` : undefined) ??
			objForProcessing.description?.pathForDelete ??
			objForProcessing.description?.id ??
			String(Date.now());

		const curItem: string = objForProcessing.description?.curItem ?? queuedItemId;
		const displayName = findTime ? `[${findTime}] ${curItem}` : curItem;

		commands
			.logWindowEmitItemQueued({
				itemId: queuedItemId,
				itemName: displayName,
				mainFolderName: objForProcessing.description?.mainFolderName ?? '',
				projectName: objForProcessing.description?.projectName ?? '',
				steps: queuedSteps,
				dbItemId: objForProcessing.description?.dbItemId,
			})
			.catch(() => {});
	}
}
