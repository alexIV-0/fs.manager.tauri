import { Button } from '@kit/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { SyncStatusButton } from './Storage/SyncStatusButton';
import { commands } from '@/Utils/specta';
import { AlertTriangle, Blocks, BookOpen, FileText, Hammer, Settings, Wrench, Search } from 'lucide-react';
import OptionsPopover from './options/Options.Popover';
import { PluginBuilderModal } from './options/plugin/PluginBuilderModal';
import { useState, useEffect } from 'react';
import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { plugin_Store } from '@/Store/MainWin/plugin_store';
import DocModal from '@/NODE_WIN/layout/DocModal';
import { buildNodeDefinitions, isNodeDefinitionsInitialized } from '@/NODE_WIN/definitions';
import { loadAllUINodes } from '@/Utils/loadAllUINodes';
import { useProcessingStats_store } from '@/Store/Processing/useProcessingStats_store';
import { ProjectSearchModal } from './ProjectSearch/ProjectSearchModal';
import { useProjectSearch_store } from '@/Store/MainWin/projectSearch_store';
import { ProjectDescriptionModal } from '@/components/ProjectDescriptionModal';
import { setActiveFolders_store } from '@/Store/MainWin/activeFolder_store';
import { mainFolders_stor } from '@/Store/MainWin/mainFolders_store';
import { joinPath } from '@/Utils/joinPath';
import { StreamProtoDevButton } from './StreamProtoDevButton';

/** Иконка-кнопка панели: без подложки, светлеет при наведении; размер иконки — 24. */
const ICON_BTN = 'mx-2.5 h-auto w-auto rounded-full p-0 text-ws-3 hover:bg-transparent hover:text-ws-1 [&_svg]:size-6';

export function MainTopPanel() {
	const { isScanning } = isScanningStore();
	const [open, setOpen] = useState(false);
	const [builderOpen, setBuilderOpen] = useState(false);
	const [docOpen, setDocOpen] = useState(false);
	const [descOpen, setDescOpen] = useState(false);
	const [isDev, setIsDev] = useState(false);
	const { getFilteredGroups } = plugin_Store();
	const { iterationCount, successCount, errorItemsCount } = useProcessingStats_store();
	const { isOpen: projectSearchOpen, setIsOpen: setProjectSearchOpen } = useProjectSearch_store();

	// Описание принадлежит проекту, а панель общая — поэтому кнопка живёт только
	// пока проект выбран. Путь собираем из активной главной папки и имени проекта.
	const activeMainFolder = setActiveFolders_store((s) => s.activeMainFolder);
	const activeProjectFolder = setActiveFolders_store((s) => s.activeProjectFolder);
	const mainFolderArr = mainFolders_stor((s) => s.mainFolderArr);
	const activeMain = mainFolderArr.find((f) => f.id === activeMainFolder);
	const projectPath = activeMain && activeProjectFolder ? joinPath(activeMain.path, activeProjectFolder) : null;

	useEffect(() => {
		window.plugins.getState().then((s) => setIsDev(s.isDev));
	}, []);

	const handleOpenDoc = async () => {
		if (!isNodeDefinitionsInitialized()) {
			try {
				const nodes = await loadAllUINodes();
				buildNodeDefinitions(nodes);
			} catch (err) {
				console.error('[MainTopPanel] Failed to init node definitions for docs:', err);
				buildNodeDefinitions([]);
			}
		}
		setDocOpen(true);
	};

	const openDevTools = () => window.tauriAPI.openDevTools();
	const openLogWindow = () => commands.logWindowOpen();

	const hasMissingPlugins = getFilteredGroups().some((group) => group.plugins.some((p) => !p.exists));

	return (
		<div className='relative z-[1] mb-1.5 flex h-[38px] shrink-0 items-center justify-between border-b border-border'>
			{/* Левая группа кнопок */}
			<div className='flex items-center'>
				<Button variant='ghost' size='icon' className={ICON_BTN} onClick={() => setOpen(true)} disabled={isScanning}>
					<Settings strokeWidth={1} />
				</Button>

				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant='ghost' size='icon' className={ICON_BTN} onClick={handleOpenDoc}>
							<BookOpen strokeWidth={1} />
						</Button>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>Документация</TooltipContent>
				</Tooltip>

				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant='ghost' size='icon' className={ICON_BTN} onClick={() => setProjectSearchOpen(true)}>
							<Search strokeWidth={1} />
						</Button>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>Поиск проектов</TooltipContent>
				</Tooltip>

				<Tooltip>
					<TooltipTrigger asChild>
						{/* span — чтобы подсказка показывалась и у выключенной кнопки */}
						<span className='inline-flex'>
							<Button variant='ghost' size='icon' className={ICON_BTN} disabled={!projectPath} onClick={() => setDescOpen(true)}>
								<FileText strokeWidth={1} />
							</Button>
						</span>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>
						{projectPath ? `Описание проекта «${activeProjectFolder}»` : 'Описание проекта — сначала выберите проект'}
					</TooltipContent>
				</Tooltip>

				{hasMissingPlugins && (
					<div className='mr-2 flex items-center text-warning' title='В группе есть отсутствующие плагины'>
						<AlertTriangle size={18} strokeWidth={2} />
					</div>
				)}
			</div>

			{/* Правая группа кнопок */}
			<div className='flex items-center'>
				{/* Синхронизация — перед счётчиком итераций: сначала «что происходит
				    с файлами», потом «что происходит с обработкой». */}
				<SyncStatusButton />

				<Tooltip>
					<TooltipTrigger asChild>
						<div
							onClick={openLogWindow}
							className={cn(
								'mr-2.5 flex cursor-pointer select-none items-center rounded-[3px] border-[0.5px] bg-ws-well/60 px-2.5 py-0.5 font-mono text-[0.9375rem] font-bold hover:opacity-75',
								errorItemsCount > 0 ? 'border-destructive' : 'border-ws-4',
							)}
						>
							<span className='text-warning'>{iterationCount}</span>
							<span className='mx-1 text-ws-4'>/</span>
							<span className='text-success'>{successCount}</span>
							<span className='mx-1 text-ws-4'>/</span>
							<span className='text-destructive'>{errorItemsCount}</span>
						</div>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>iterations / success / errors</TooltipContent>
				</Tooltip>
				{isDev && (
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								variant='ghost'
								size='icon'
								className={cn(ICON_BTN, 'opacity-70 hover:opacity-100 [&_svg]:size-5')}
								onClick={() => setBuilderOpen(true)}
							>
								<Blocks strokeWidth={1} size={20} />
							</Button>
						</TooltipTrigger>
						<TooltipContent className='text-xs'>Билдер плагинов (dev)</TooltipContent>
					</Tooltip>
				)}
				{/* Прототип эфира (add-stream-runner, задачи 1.3–1.4) — временная, до задачи 7.2. */}
				{isDev && <StreamProtoDevButton className={cn(ICON_BTN, 'opacity-70 hover:opacity-100 [&_svg]:size-5')} />}
				{/*
				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant='ghost' size='icon' className={cn(ICON_BTN, 'opacity-70 hover:opacity-100')} onClick={openDevTools}>
							<Wrench strokeWidth={1} />
						</Button>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>Open devTools</TooltipContent>
				</Tooltip>
				<Tooltip>
					<TooltipTrigger asChild>
						<Button variant='ghost' size='icon' className={cn(ICON_BTN, 'opacity-70 hover:opacity-100')} onClick={openLogWindow}>
							<Hammer strokeWidth={1} />
						</Button>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>Open logWindows</TooltipContent>
				</Tooltip>
				*/}
			</div>

			<OptionsPopover open={open} handleClose={() => setOpen(false)} />
			{isDev && <PluginBuilderModal open={builderOpen} onClose={() => setBuilderOpen(false)} />}
			<DocModal open={docOpen} onClose={() => setDocOpen(false)} />
			<ProjectSearchModal open={projectSearchOpen} onClose={() => setProjectSearchOpen(false)} />
			{projectPath && (
				<ProjectDescriptionModal
					open={descOpen}
					onClose={() => setDescOpen(false)}
					projectName={activeProjectFolder ?? ''}
					projectPath={projectPath}
				/>
			)}
		</div>
	);
}
