/*
	Главный цикл обработки (sequential live-queue):
	1. Полный скан всех вкл. папок → заполняет очередь
	2. Параллельная обработка items из очереди (startProcessing)
	3. Ждём интервал: max(minScanWait, maxScanWait − elapsed)
	4. Повторяем скан, пока пользователь не нажмёт Stop
*/

import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { useWorkProject_Store } from '@/Store/Processing/useWorkProject_Store';
import { commands } from '@/Utils/specta';
import { findAllFilesForProcess } from './findAllFilesForProcess';
import { finallyWaiting } from './utils/finallyWaiting';
import { startProcessing } from './startProcessing';
import { startProcessContext, getSignal } from './utils/processingAbort';
import { runTgCollect } from './tgCollect';
import { getAppSettings } from '@/Store/Settings/appSettings_client';
import { localFolders_stor } from '@/Store/MainWin/localFolders_store';
import { useWorker_store } from '@/Store/Processing/useWorker_store';
import { flushUploads } from '@/Utils/storageSeam';
import { resetPrefetch } from './utils/prefetchSources';

// Значения подтягиваются из AppSettings при старте runProcessing.
// Экспорт ради обратной совместимости с местами, которые читают timeToWait.folders.
export let timeToWait = {
	maxWait: 900_000, // максимум между сканами
	minWait: 180_000, // минимум между сканами (floor когда скан был долгим)
	folders: 200, // задержка между папками внутри скана
};

function triggerCleanup(): Promise<unknown> {
	// Чистим архив логов (файлы старше logs.retentionDays) в том же безопасном окне,
	// что и автоудаление папок — когда очередь обработки пуста.
	const logsCleanup = commands.logArchiveCleanup().catch(() => {});
	const localFolder = localFolders_stor.getState().localFolder;
	if (!localFolder) return logsCleanup;

	// Удаление папок безопасно ровно потому, что очередь обработки пуста: в окне
	// ожидания в локальное дерево никто не пишет. С режимом воркера это перестало быть
	// правдой — взятая из очереди задача работает в том же
	// `<localFolder>/<главная>/<проект>` (`remoteWorker/runTask.ts`) и по СВОИМ часам,
	// а чистка сносит пустые папки проекта независимо от их возраста. Папку, только что
	// заведённую под задачу, она унесла бы у воркера из-под рук.
	//
	// Единственное настоящее пересечение двух раннеров — и закрывается пропуском:
	// findTime-папки живут неделями, пропущенный заход чистки не стоит ничего.
	if (useWorker_store.getState().isWorking) return logsCleanup;

	const foldersCleanup = commands.cleanupAutoDelete(localFolder).catch(() => {});
	return Promise.all([logsCleanup, foldersCleanup]);
}

/** Прерывание — команда человека, а не сбой: оно обязано закончить прогон. */
function isAbort(e: any): boolean {
	return e?.name === 'AbortError';
}

/**
 * Сбой ВИТКА — запись в лог, а не конец прогона.
 *
 * Прогон задуман бесконечным: скан → волна → пауза → скан. Но исключение из скана или
 * из волны раньше вылетало наружу через `catch (e) { ... throw e }`, и прогон
 * заканчивался молча — кнопка возвращалась в START, найденные элементы оставались
 * необработанными, ожидания следующего захода не наступало вовсе. Симптом «прошлись
 * один раз по всем папкам и выключились» — это он и есть.
 *
 * Живучесть важнее чистоты: раннер работает ночами без человека, и единственная
 * причина ему остановиться — нажатая кнопка. Сорвавшийся виток пишем в лог и идём
 * дальше по расписанию: следующий заход либо повторит ошибку (и её будет видно), либо
 * пройдёт — папка могла быть занята чужим копированием.
 */
function reportCycleError(stage: string, e: any): void {
	const msg = String(e?.message ?? e);
	console.error(`[runProcessing] ${stage} сорвался: ${msg}`, e);
	void commands
		.sendLog('error', `[прогон] ${stage} сорвался: ${msg} — прогон продолжается, следующий заход по расписанию`)
		.catch(() => {});
}

export async function runProcessing() {
	const { clearWorkProjectState } = useWorkProject_Store.getState();
	const { setMainFolderIndex } = isScanningStore.getState();
	clearWorkProjectState();
	resetPrefetch();
	startProcessContext();

	// Применяем свежие значения из настроек перед стартом цикла.
	const { minScanWaitMin, maxScanWaitMin, foldersDelayMs } = getAppSettings().scanSchedule;
	timeToWait = {
		maxWait: Math.max(0, maxScanWaitMin) * 60 * 1000,
		minWait: Math.max(0, minScanWaitMin) * 60 * 1000,
		folders: Math.max(0, foldersDelayMs),
	};

	try {
		// ── Первый полный скан ───────────────────────────────────────────
		// Под своим catch'ем: сорванный скан обязан оставить прогон живым — пауза и
		// следующий заход по расписанию, а не тихая остановка.
		try {
			await findAllFilesForProcess(true);
		} catch (e: any) {
			if (isAbort(e)) throw e;
			reportCycleError('первый скан', e);
		}

		const processArr = useWorkProject_Store.getState().workProject;
		if (processArr.length !== 0) {
			console.groupCollapsed(`%c===find files for process: ${processArr.length}`, 'color: yellow');
			console.log(processArr);
			console.groupEnd();
		}

		// ── Главный цикл: process → wait → scan → process → ... ──────────
		// Цикл выходит ТОЛЬКО когда пользователь нажимает Stop (полный или мягкий).
		// startProcessing внутри сам выходит, когда очередь пустая — это значит,
		// что текущая «волна» обработана, можно ждать паузу до следующего скана.
		while (isScanningStore.getState().isScanning) {
			const cycleStart = Date.now();

			// ТГ-сбор крутится параллельно обработке И ожиданию (скачивание сетевое, не мешает).
			// Дожидаемся перед новым сканом (ниже) — докачанные файлы уже будут в IN.
			// Безопасен во время обработки: только ДОБАВЛЯЕТ файлы атомарным move (в отличие от
			// destructive-triggerCleanup, который потому и живёт только в окне ожидания).
			// `.catch` вешаем сразу: результат ждём только в конце витка, а до тех пор
			// сорвавшийся сбор всплыл бы необработанным отказом промиса.
			const tgCollectPromise = runTgCollect(getSignal()).catch((e) => {
				if (!isAbort(e)) console.warn('[tgCollect] сбор не удался:', e);
			});

			// Обрабатываем всё что есть в очереди.
			// Возвращается, когда очередь пуста + ничего не запущено,
			// либо при мягкой остановке (она внутри startProcessing ставит isScanning=false).
			try {
				await startProcessing();
			} catch (e: any) {
				if (isAbort(e)) throw e;
				reportCycleError('обработка волны', e);
			}

			if (!isScanningStore.getState().isScanning) break;

			// Волна обработана — досылаем в облако всё, о готовности чего сообщить
			// было некому. Главный случай — месячный JSONL статистики: он
			// дописывается на каждый элемент, и заливать его после каждого значило
			// бы за месяц прогнать один и тот же файл в облако тысячу раз (в R2
			// дописывания в конец нет, каждая строка = перезалив целиком).
			// Вне зеркала — no-op.
			void flushUploads();

			// Автоудаление старых findTime-папок запускаем ПАРАЛЛЕЛЬНО с ожиданием
			// следующего скана. Очередь обработки уже пуста (startProcessing вышел),
			// а новый скан стартует только после finallyWaiting + await cleanupPromise
			// ниже — поэтому Rust-сторона свободно может удалять пути, не мешая
			// сканеру и обработчику. Это окно — единственное безопасное место для
			// cleanup; в Electron-версии его дёргали сразу после скана, когда пути
			// уже лежали в очереди обработки, и это ломало процессинг.
			const cleanupPromise = triggerCleanup();

			// Пауза до следующего скана:
			// если cycleStart→now было быстрым — ждём maxWait целиком,
			// если волна обрабатывалась дольше maxWait — ждём минимум minWait (не моментально).
			const elapsed = Date.now() - cycleStart;
			const waitTime = Math.max(timeToWait.minWait, timeToWait.maxWait - elapsed);

			// Ждём; полный Stop кинет AbortError из finallyWaiting.
			await finallyWaiting(waitTime);

			if (!isScanningStore.getState().isScanning) break;

			// Мягкая остановка (пользователь нажал «Stop after current block» во время ожидания):
			// isScanningProcess стал false пока мы ждали — завершаем цикл.
			if (!isScanningStore.getState().isScanningProcess) {
				isScanningStore.getState().setIsScanning(false);
				break;
			}

			// Дожидаемся завершения cleanup, если он вдруг затянулся дольше wait,
			// чтобы новый скан не наступал на одновременно удаляющиеся папки.
			await cleanupPromise;
			await tgCollectPromise; // докачки доехали → новый скан их подхватит

			// К этому моменту очередь гарантированно пуста (startProcessing всё обработал),
			// поэтому сбрасываем registeredPaths чтобы повторно найти файлы в папках.
			try {
				await findAllFilesForProcess(true);
			} catch (e: any) {
				if (isAbort(e)) throw e;
				reportCycleError('скан', e);
			}
		}
	} catch (e: any) {
		if (e.name === 'AbortError') {
			console.log('⛔ HARD STOP');
			clearWorkProjectState();
		} else {
			throw e;
		}
	} finally {
		setMainFolderIndex(-1);
		clearWorkProjectState();
	}
}
