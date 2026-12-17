import { runProcessing } from '@/PROCESSING/runProcessing';
import { abortNow } from '@/PROCESSING/utils/processingAbort';
import { RUN_PROCESSING } from '@/PROCESSING/runLanes';
import { clearPluginCache } from '@/PluginAPI/loader';
import { startPostScheduler, stopPostScheduler } from '@/PROCESSING/autoPost/scheduler';
import { usePostingAvailable } from '@/PROCESSING/autoPost/usePostingAvailable';
import { usePosting_store } from '@/Store/Processing/usePosting_store';
import { startWorker, stopWorkerNow, stopWorkerSoft } from '@/PROCESSING/remoteWorker/runner';
import { useWorkerAvailable } from '@/PROCESSING/remoteWorker/useWorkerAvailable';
import { useWorker_store } from '@/Store/Processing/useWorker_store';
import { startMachinePassport } from './passport/machinePassport';
import { commands } from '@/Utils/specta';
import { setActiveFolders_store } from '@/Store/MainWin/activeFolder_store';
import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { mainFolders_stor } from '@/Store/MainWin/mainFolders_store';
import { pathPattern_store, programPathPattern_store, typeOfFile_store, typeOfNodes_store } from '@/Store/MainWin/pathPattern_store';
import { appSettings_client } from '@/Store/Settings/appSettings_client';
import { Button } from '@kit/ui/button';
import { TooltipProvider } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { RotateCw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import { CurentProjectFolder } from './ProjectFolderColumn/CurentProjectFolder';
import { storage_store } from '@/Store/MainWin/storage_store';
import { useStorageChanged } from './Storage/useStorageChanged';
import { pushSyncScope, watchSyncScope } from './Storage/syncScope';
import { HydrateGateOverlay } from './Storage/HydrateGateOverlay';
import { useSettingsSync } from './Storage/useSettingsSync';

import { MainTopPanel } from './MainTopPanel';
import { ProjectFolderColumn } from './ProjectFolderColumn/ProjectFolderColumn';
import { GlobalMenuProvider } from './FileExplorerColumn/ContextMenu/GlobalMenuContext';

import StatusBar from './statusBar';
import { rebuildColorTypes } from '@/Store/Color/buildColorTypes';
import { useStatusBar_Store } from '@/Store/Processing/useStatusBar_Store';
// 🔥 ОБНОВЛЕННЫЙ ИМПОРТ - добавьте initializePlugins
import { initializePlugins } from '@/Store/MainWin/plugin_store';
import { MainFolderColumn } from './MainFolderColumn/MainFolderColumn';
import PostingStatusLine from './PostingStatusLine';
import WorkerStatusLine from './WorkerStatusLine';
import MyDivider from '@/components/myDivider';
import { useColumnTabNavigation } from './hooks/useColumnTabNavigation';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';

// ── Нижняя панель раннеров ──────────────────────────────────────────────────
// Три раннера (обработка, воркер, постинг) — три одинаковые строки и одинаковые кнопки.
// Стили собраны здесь, чтобы строки не расходились: раньше у обработки не было приглушения
// в простое, и это читалось как «другой шрифт», хотя размер везде одинаковый.

/** Кнопка раннера: тянется на всю доступную ширину, текст в одну строку с многоточием. */
const RUN_BTN = 'h-9 min-w-0 flex-1 px-3';
/** «Идёт / остановка запрошена»: зелёная и серо-стальная подложки кнопок остановки. */
const RUN_BTN_GREEN = 'bg-success text-primary-foreground hover:bg-success/80';
const RUN_BTN_STEEL = 'bg-ws-4 text-primary-foreground hover:bg-ws-3';

function RunButton({ text, onClick, disabled, className }: { text: string; onClick: () => void; disabled?: boolean; className?: string }) {
	return (
		<Button className={cn(RUN_BTN, className)} onClick={onClick} disabled={disabled}>
			<span className='truncate'>{text}</span>
		</Button>
	);
}

/** Одна строка нижней панели: подпись раннера слева, его статус справа, `trailing` — правый край. */
function RunnerRow({ label, children, trailing }: { label: string; children: ReactNode; trailing?: ReactNode }) {
	return (
		<div className='flex min-w-0 items-center gap-2 overflow-hidden px-2.5 py-0.5'>
			<span className='shrink-0 text-[0.7rem] font-bold uppercase tracking-[0.5px] text-ws-4'>{label}</span>
			<div className='min-w-0 flex-1 overflow-hidden'>{children}</div>
			{trailing}
		</div>
	);
}

export default function AppMain() {
	const isRunningRef = useRef(false);

	// Поднимаем хранилище тем же способом, что и в прошлый раз (демо или живое).
	// Без этого после перезапуска облачная папка молча выглядит обычной локальной:
	// колонка читает диск, значков нет, синхронизатор простаивает.
	//
	// Охват синхронизации (облачные папки первой колонки) — ДО подключения: иначе
	// первый обход зеркала не знал бы, какие папки наши (`syncScope.ts`).
	useEffect(() => {
		const stop = watchSyncScope();
		void (async () => {
			await pushSyncScope();
			await storage_store.getState().autoConnect();
		})();
		return stop;
	}, []);

	// Tab / Shift+Tab — переключение фокуса между колонками
	useColumnTabNavigation();

	// F12 toggles this window's DevTools (dev/devtools builds). Mirrors PreviewApp.
	useKeyboardShortcut({ key: 'F12', skipOnInput: false, callback: () => window.tauriAPI.openDevTools() });

	const { setMainFolderId } = setActiveFolders_store();
	const { mainFolderArr } = mainFolders_stor();
	const { isScanning, isScanningProcess, mainFolderIndex, setIsScanning, setIsScanningProcess, setMainFolderIndex } = isScanningStore();
	const { isPosting } = usePosting_store();
	// Постинг показываем/разрешаем только когда есть чем собрать пайплайн finder → poster
	// (плагин-источник `finder` + хотя бы один постер). Иначе прячем весь UI постинга.
	const postingReady = usePostingAvailable();

	// Режим воркера: есть плагин-адаптер очереди — показываем кнопки, нет — прячем.
	const workerReady = useWorkerAvailable();
	const { isWorking, stopRequested } = useWorker_store();

	// 🔥 состояние загрузки плагинов
	const [pluginsLoaded, setPluginsLoaded] = useState(false);

	// ========================
	// Загрузка плагинов при старте - УПРОЩЕННАЯ ВЕРСИЯ
	// ========================
	useEffect(() => {
		const loadAllPlugins = async () => {
			try {
				// Используем готовую утилиту инициализации
				await initializePlugins();

				// console.log('[UI Nodes Loaded]', state.getUINodes().length, 'UI nodes');

				// Выводим детальную информацию
				// state.plugins.forEach((plugin) => {
				// 	console.log(`Plugin: ${plugin.name}@${plugin.version}`, plugin);
				// 	// console.log(`Plugin: ${plugin.name}@${plugin.version}`, {
				// 	// 	enabled: plugin.enable,
				// 	// 	hasUI: plugin.hasUI,
				// 	// 	types: plugin.type,
				// 	// 	path: plugin.path,
				// 	// });
				// });
			} catch (err) {
				console.error('Ошибка при загрузке плагинов:', err);
			} finally {
				setPluginsLoaded(true);
			}
		};

		loadAllPlugins();
	}, []);

	// Значки зеркала после фоновой передачи: скачали префетчем, залил демон,
	// вытеснили по таймеру — интерфейс об этом иначе не узнаёт.
	useStorageChanged();

	// Общие словари: читаем при подключении и на изменение ревизии (её приносит
	// `/delta`, отдельного поллинга нет).
	useSettingsSync();

	// Живое обновление списка плагинов после сборки/загрузки из PluginBuilder
	// и после установки/смены набора каталога (use-plugin-catalog): кеш разрешений
	// линий гасим, чтобы новый прогон взял сборку нового набора.
	useEffect(() => {
		const unlistenP = listen('plugins-changed', () => {
			clearPluginCache();
			initializePlugins().catch((err) => console.error('plugins-changed reinit failed:', err));
		});
		return () => {
			unlistenP.then((un) => un());
		};
	}, []);

	// ========================
	// ЗАПУСКАЕТСЯ ОСНОВНОЙ ПРОЦЕСС ОБРАБОТКИ
	// ========================
	const startButtClick = () => {
		if (isRunningRef.current) return;
		isRunningRef.current = true;
		setIsScanning(true);
		setIsScanningProcess(true);
		setMainFolderIndex(-1);

		const process = async () => {
			try {
				await runProcessing();
			} catch (e: any) {
				// Прогон обязан заканчиваться только кнопкой. Если он всё-таки упал,
				// человек должен узнать об этом здесь, а не гадать, почему START вернулся
				// сам собой: без этого catch'а ошибка уходила в необработанный отказ
				// промиса и оставалась только в консоли devtools.
				console.error('[runProcessing] прогон остановлен ошибкой:', e);
				void commands.sendLog('error', `[прогон] остановлен ошибкой: ${e?.message ?? e}`).catch(() => {});
			} finally {
				isRunningRef.current = false;
				setIsScanning(false);
			}
		};
		process();
	};

	const stopButtNowClick = () => {
		if (!isRunningRef.current) return;
		abortNow();
		// Полоса обработки: у постинга своя, его ffmpeg этот стоп больше не убивает.
		commands.abortProcessing(RUN_PROCESSING);
		setIsScanning(false);
		useStatusBar_Store.getState().setStatusBarState('waiting starting');
	};

	const stopAfterProcessButtClick = () => {
		setIsScanningProcess(!isScanningProcess);
	};

	// ========================
	// ОТДЕЛЬНЫЙ ПРОЦЕСС АВТОПОСТИНГА (независим от обработки)
	// ========================
	const startPostingClick = () => startPostScheduler();
	const stopPostingClick = () => stopPostScheduler();

	// Если постинг крутится, а нужный плагин (finder или все постеры) выключили/удалили
	// на лету — гасим раннер: без finder → poster он всё равно не соберёт маршрут.
	useEffect(() => {
		if (!postingReady && isPosting) stopPostScheduler();
	}, [postingReady, isPosting]);

	// То же для воркера: снесли плагин-адаптер на ходу — очередь спрашивать нечем.
	// Гасим аварийно, чтобы взятая задача вернулась в очередь, а не висела до
	// протухания аренды.
	useEffect(() => {
		if (!workerReady && isWorking) stopWorkerNow();
	}, [workerReady, isWorking]);

	const reLoadExtension = () => {
		window.location.reload();
	};

	// ========================
	// Инициализация сторов
	// ========================
	useEffect(() => {
		rebuildColorTypes();

		// Подтягиваем AppSettings + ColorTypes из main при старте —
		// дальше MAX_PARALLEL и runProcessing-интервалы читают из кэша.
		appSettings_client.getState().load();

		// Загружаем Tauri-backed сторы из JSON-файлов (fileTypes.json, programPaths.json).
		// localStorage остаётся как быстрый кэш при старте; Tauri — source of truth.
		typeOfFile_store.getState().loadFromTauri();
		programPathPattern_store.getState().loadFromTauri();

		if (mainFolderArr.length == 0) {
			setMainFolderId(null);
			return;
		}
		setMainFolderId(mainFolderArr[0].id);

		pathPattern_store.getState();
		programPathPattern_store.getState();
		typeOfFile_store.getState();
		typeOfNodes_store.getState();
	}, []);

	// Паспорт машины (add-machine-passport): что стоит на машине и тянет ли она стрим.
	// После загрузки плагинов — не соперничать со стартом; проверка стрима — только в простое.
	useEffect(() => {
		if (!pluginsLoaded) return;
		return startMachinePassport();
	}, [pluginsLoaded]);

	// 🔥 пока плагины не загрузились, не рендерим интерфейс
	if (!pluginsLoaded) {
		return (
			<div className='flex h-screen w-screen flex-col items-center justify-center bg-ws-well text-ws-1'>
				<div className='mb-5 text-lg'>Loading plugins...</div>
				{/* Можно добавить индикатор загрузки */}
				<div className='h-1 w-[200px] rounded-[2px] bg-ws-control'>
					<div className='h-full w-full animate-pulse rounded-[2px] bg-success' />
				</div>
			</div>
		);
	}

	return (
		// Один TooltipProvider на всё главное окно — подсказки kit/ui без него не работают.
		<TooltipProvider delayDuration={300}>
			<div className='flex h-screen w-screen flex-col bg-ws-panel text-ws-1'>
				<MainTopPanel />
				<div className='flex min-h-0 flex-1 flex-row overflow-hidden'>
					<GlobalMenuProvider>
						<MainFolderColumn />
						{/* Колонки одни и те же для локальных и облачных папок. Раньше
						    здесь стояла подмена на отдельные онлайн-колонки — она и
						    порождала «другой» вид проектов, неменяющиеся заголовки и
						    пропадающую нижнюю панель. Облачная папка отличается только
						    источником листинга (каталог вместо диска), а это спрятано
						    в `readDirContent`. */}
						<ProjectFolderColumn />
						<CurentProjectFolder />
					</GlobalMenuProvider>
				</div>
				{/* Пауза перед копированием облачного: окно одно на всю программу, потому
				    что копирование зовут из меню файла, меню папки, Ctrl+V и дропа. */}
				<HydrateGateOverlay />
				<div className='z-10 mt-1'>
					<MyDivider disablePadding />
					{/* Три раннера — три одинаковые строки. Общий RunnerRow, чтобы они не расходились
					    по стилю: раньше у обработки не было приглушения в простое, и это читалось как
					    «другой шрифт», хотя размер везде одинаковый. */}
					<RunnerRow
						label='обработка'
						trailing={
							<Button
								variant='ghost'
								size='icon'
								className='rounded-full text-ws-3 hover:bg-ws-1/10 hover:text-ws-1 [&_svg]:size-6'
								onClick={reLoadExtension}
							>
								<RotateCw />
							</Button>
						}
					>
						<StatusBar />
					</RunnerRow>
					<MyDivider disablePadding />
					{/* ── Воркер: виден только когда есть плагин очереди ── */}
					{workerReady && (
						<>
							<RunnerRow label='воркер'>
								<WorkerStatusLine />
							</RunnerRow>
							<MyDivider disablePadding />
						</>
					)}
					{/* ── Постинг: виден только когда есть finder + постер ── */}
					{postingReady && (
						<>
							<RunnerRow label='постинг'>
								<PostingStatusLine />
							</RunnerRow>
							<MyDivider disablePadding />
						</>
					)}
					<div className='flex gap-1 overflow-hidden p-1'>
						{!isScanning ? (
							// Локальный прогон и режим воркера работают одновременно: полосы разные
							// (стоп одного не трогает процессы другого), а семафоры пулов общие —
							// тяжёлые шаги встают в общую очередь, и `local: 1` остаётся единицей на
							// машину. Области тоже не пересекаются: локальный скан пропускает
							// зеркальные папки, воркер берёт только задачи очереди.
							<RunButton onClick={startButtClick} text={'START LOCAL PROCESS'} />
						) : (
							<div className='flex flex-[20] flex-row gap-1'>
								<RunButton className={RUN_BTN_GREEN} onClick={stopButtNowClick} text={'Stop at current plugin'} />
								<RunButton
									className={isScanningProcess ? RUN_BTN_GREEN : RUN_BTN_STEEL}
									onClick={stopAfterProcessButtClick}
									text={isScanningProcess ? 'Stop after current block' : 'Stop scheduled — click to cancel'}
								/>
							</div>
						)}
					</div>
					{workerReady && (
						<div className='flex gap-1 overflow-hidden px-1 pb-1'>
							{!isWorking ? (
								<RunButton onClick={startWorker} text={'START ONLINE WORKER'} />
							) : (
								<div className='flex flex-[20] flex-row gap-1'>
									<RunButton
										className={RUN_BTN_GREEN}
										onClick={stopWorkerNow}
										// Аварийная: рвёт обработку и возвращает задачу в очередь, чтобы
										// её не ждали 15 минут до протухания аренды.
										text={'Stop now and release task'}
									/>
									<RunButton
										className={stopRequested ? RUN_BTN_STEEL : RUN_BTN_GREEN}
										onClick={stopWorkerSoft}
										text={stopRequested ? 'Finishing current task…' : 'Stop after current task'}
										disabled={stopRequested}
									/>
								</div>
							)}
						</div>
					)}
					{postingReady && (
						<div className='flex gap-1 overflow-hidden px-1 pb-1'>
							{!isPosting ? (
								<RunButton onClick={startPostingClick} text={'START POSTING'} />
							) : (
								<RunButton className={RUN_BTN_GREEN} onClick={stopPostingClick} text={'Stop posting'} />
							)}
						</div>
					)}
				</div>
			</div>
		</TooltipProvider>
	);
}
