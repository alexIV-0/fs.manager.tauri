import { commands } from '@/Utils/specta';
import { usePathStore } from '@/Store/Node/usePathStore';
import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { runProcessingForSingleFolder } from '@/PROCESSING/runProcessingForSingleFolder';
import { abortNow } from '@/PROCESSING/utils/processingAbort';
import { RUN_PROCESSING } from '@/PROCESSING/runLanes';
import { Button } from '@kit/ui/button';
import { Separator } from '@kit/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { useReactFlow } from '@xyflow/react';
import { FileText, Play, Square } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';
import { isDraftPath, readDraftSource } from '@/Utils/scenarioDrafts';
import PresetsModal from './PresetsModal';
import DocModal from './DocModal';
import { saveFlow } from '@/NODE_WIN/utils/saveFlow';
import { ProjectDescriptionModal } from '@/components/ProjectDescriptionModal';

interface TopPanelProps {
	title: string | null;
}

function TopPanel({ title }: TopPanelProps) {
	const platform = window.navigator.userAgent;
	const isWindows = platform.includes('Windows');
	const folderName = title?.split(isWindows ? '\\' : '/').pop();

	const [presetsOpen, setPresetsOpen] = useState(false);
	const [docOpen, setDocOpen] = useState(false);
	const [descOpen, setDescOpen] = useState(false);

	const reactFlow = useReactFlow();
	const { path } = usePathStore();
	const { isScanningProcess } = isScanningStore();

	// Черновик сценария (add-preset-library, design Д3): в заголовке — его имя, а не id папки.
	const [draftName, setDraftName] = useState<string | null>(null);
	useEffect(() => {
		let alive = true;
		setDraftName(null);
		if (!path) return;
		void (async () => {
			if (!(await isDraftPath(path))) return;
			const source = await readDraftSource(path);
			if (alive) setDraftName(source?.name ?? 'Без названия');
		})();
		return () => {
			alive = false;
		};
	}, [path]);

	const handleStart = useCallback(async () => {
		if (!path || isScanningProcess) return;

		// Сначала сохраняем текущее состояние нод. Если сохранить не удалось —
		// обработку НЕ запускаем (она читает граф из options.json, то есть взяла бы
		// прежнюю версию), но и не молчим: раньше бросок отсюда просто гасил Play.
		try {
			await saveFlow(path, reactFlow.toObject());
		} catch (e) {
			console.error('[TopPanel] граф не сохранён, обработка не запущена:', e);
			return;
		}

		// Запускаем обработку только для этой папки
		await runProcessingForSingleFolder(path);
	}, [path, reactFlow, isScanningProcess]);

	const handleStop = useCallback(() => {
		abortNow();
		// Полоса обработки: постинг — отдельный прогон, его процессы этот стоп не касается.
		commands.abortProcessing(RUN_PROCESSING);
		const { setIsScanning, setIsScanningProcess } = isScanningStore.getState();
		setIsScanningProcess(false);
		setIsScanning(false);
	}, []);

	return (
		<>
			{/* z-40: под окнами kit/ui (z-50), над холстом. */}
			<div className='fixed left-0 right-0 top-0 z-40 flex h-10 flex-row items-center border-b border-border bg-ws-panel'>
				{/* Левая часть — название папки */}
				<span className='px-4 text-sm opacity-60'>{draftName !== null ? `Черновик: ${draftName}` : folderName}</span>
				<Separator orientation='vertical' />

				{/* Описание проекта — размер и толщина как у иконок главного окна */}
				<Tooltip>
					<TooltipTrigger asChild>
						<span className='inline-flex'>
							<Button
								variant='ghost'
								size='icon'
								disabled={!path}
								onClick={() => setDescOpen(true)}
								className='mx-3 h-auto w-auto rounded-full p-0 text-ws-3 hover:bg-transparent hover:text-ws-1 [&_svg]:size-6'
							>
								<FileText strokeWidth={1} />
							</Button>
						</span>
					</TooltipTrigger>
					<TooltipContent className='text-xs'>Описание проекта</TooltipContent>
				</Tooltip>

				{/* Центр — кнопки запуска/остановки */}
				<div className='absolute left-1/2 flex -translate-x-1/2 items-center gap-4'>
					<Button
						variant='ghost'
						size='icon'
						onClick={handleStart}
						disabled={isScanningProcess}
						className={cn(
							'h-[35px] w-[35px] rounded-full hover:bg-ws-1/10 [&_svg]:size-[25px]',
							isScanningProcess ? 'text-ws-5' : 'text-success hover:text-success',
						)}
					>
						<Play size={25} strokeWidth={2} />
					</Button>

					<Button
						variant='ghost'
						size='icon'
						onClick={handleStop}
						disabled={!isScanningProcess}
						className={cn(
							'h-[35px] w-[35px] rounded-full hover:bg-ws-1/10 [&_svg]:size-[25px]',
							!isScanningProcess ? 'text-ws-5' : 'text-destructive hover:text-destructive',
						)}
					>
						<Square size={25} strokeWidth={2} />
					</Button>
				</div>

				{/* Правая часть — прибита к правому краю */}
				<div className='ml-auto flex h-full items-center gap-1 px-2'>
					<Separator orientation='vertical' />
					<Button
						variant='ghost'
						className='h-[22px] min-w-0 px-2 py-0 text-xs uppercase text-primary hover:bg-primary/10 hover:text-primary'
						onClick={() => setPresetsOpen(true)}
					>
						Presets
					</Button>
					<Button
						variant='ghost'
						className='h-[22px] min-w-0 px-2 py-0 text-xs uppercase text-primary hover:bg-primary/10 hover:text-primary'
						onClick={() => setDocOpen(true)}
					>
						Doc
					</Button>
				</div>
			</div>

			{/* Modal: Presets */}
			<PresetsModal open={presetsOpen} onClose={() => setPresetsOpen(false)} />

			{/* Modal: Documentation */}
			<DocModal open={docOpen} onClose={() => setDocOpen(false)} />

			{/* Modal: описание проекта — здесь проект уже открыт, путь под рукой */}
			{path && (
				<ProjectDescriptionModal
					open={descOpen}
					onClose={() => setDescOpen(false)}
					projectName={folderName ?? ''}
					projectPath={path}
				/>
			)}
		</>
	);
}

export default memo(TopPanel);
