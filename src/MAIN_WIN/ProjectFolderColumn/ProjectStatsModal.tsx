import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { X, BarChart3 } from 'lucide-react';

// Модалка статистики проекта. Пока — пустой каркас; в будущем это отдельный
// большой раздел (метрики обработки, автопостинга и т.д.) для конкретного проекта.
interface ProjectStatsModalProps {
	open: boolean;
	onClose: () => void;
	projectName: string;
	projectPath: string;
}

export function ProjectStatsModal({ open, onClose, projectName, projectPath }: ProjectStatsModalProps) {
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				// Щелчок мимо окна и Esc — как прежний onClose модалки.
				if (!next) onClose();
			}}
		>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				className='flex h-[70%] w-[70%] max-w-none flex-col gap-0 overflow-hidden rounded border-2 border-border bg-popover p-0 sm:rounded'
			>
				{/* Заголовок */}
				<div className='flex shrink-0 items-center justify-between border-b border-border p-4'>
					<div className='flex items-center gap-2'>
						<BarChart3 size={20} />
						<DialogTitle className='text-lg font-semibold leading-normal tracking-normal'>Статистика — {projectName}</DialogTitle>
					</div>
					<button type='button' onClick={onClose} className='flex items-center p-1 hover:opacity-70'>
						<X size={20} />
					</button>
				</div>

				{/* Контент — заглушка */}
				<div className='flex flex-1 flex-col items-center justify-center gap-2 p-4'>
					<p className='text-base text-ws-4'>Статистика проекта появится здесь</p>
					<p className='text-xs text-ws-4 opacity-60'>{projectPath}</p>
				</div>
			</DialogContent>
		</Dialog>
	);
}
