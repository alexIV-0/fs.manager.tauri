// Окно хода установки плагинов (.fsmplug) из настроек → Plugins.
// Раньше установка шла молча, ошибки уходили только в консоль — особенно непонятно
// при установке из облачной папки, где файл сначала надо скачать синхронизатором.

import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Check, CircleAlert, Clock, CloudDownload, Loader } from 'lucide-react';

export type InstallStage = 'queued' | 'downloading' | 'installing' | 'done' | 'error';

export interface InstallRow {
	path: string;
	stage: InstallStage;
	/** done — `id@version`, error — текст ошибки. */
	message?: string;
}

const STAGE_LABEL: Record<InstallStage, string> = {
	queued: 'в очереди',
	downloading: 'скачивание из облака…',
	installing: 'установка…',
	done: 'установлен',
	error: 'ошибка',
};

function StageIcon({ stage }: { stage: InstallStage }) {
	const size = 16;
	if (stage === 'done') return <Check size={size} className='text-success' />;
	if (stage === 'error') return <CircleAlert size={size} className='text-destructive' />;
	if (stage === 'downloading') return <CloudDownload size={size} className='text-info' />;
	if (stage === 'installing') return <Loader size={size} className='text-info' />;
	return <Clock size={size} className='text-ws-5' />;
}

interface Props {
	rows: InstallRow[];
	onClose: () => void;
}

export function PluginInstallDialog({ rows, onClose }: Props) {
	const total = rows.length;
	const done = rows.filter((r) => r.stage === 'done').length;
	const failed = rows.filter((r) => r.stage === 'error').length;
	const finished = done + failed === total;

	return (
		<Dialog
			open={total > 0}
			onOpenChange={(next) => {
				// Закрыть (Esc, щелчок мимо) можно только после окончания установки.
				if (!next && finished) onClose();
			}}
		>
			<DialogContent showClose={false} aria-describedby={undefined} className='max-w-xl gap-0 p-0'>
				<DialogHeader className='px-6 pb-2 pt-5'>
					<DialogTitle className='text-base'>
						{finished ? (failed ? 'Установка завершена с ошибками' : 'Готово') : 'Установка плагинов'}
					</DialogTitle>
				</DialogHeader>
				<div className='px-6 pb-2'>
					<p className='mb-2 text-[0.8125rem] text-ws-3'>
						Выбрано: {total} · установлено: {done}
						{failed > 0 && ` · ошибок: ${failed}`}
					</p>
					<div className='mb-4 h-1.5 w-full overflow-hidden rounded-full bg-secondary'>
						<div
							className={cn('h-full rounded-full transition-[width]', failed ? 'bg-warning' : 'bg-success')}
							style={{ width: `${total ? ((done + failed) / total) * 100 : 0}%` }}
						/>
					</div>
					<div className='flex max-h-[50vh] flex-col gap-2 overflow-auto'>
						{rows.map((r) => (
							<div key={r.path} className='flex items-start gap-2'>
								<div className='shrink-0 pt-0.5'>
									<StageIcon stage={r.stage} />
								</div>
								<div className='min-w-0'>
									<div className='truncate text-[0.8125rem]'>{r.path.split(/[\\/]/).pop()}</div>
									<div className={cn('break-words text-xs', r.stage === 'error' ? 'text-destructive' : 'text-ws-4')}>
										{STAGE_LABEL[r.stage]}
										{r.message ? ` — ${r.message}` : ''}
									</div>
								</div>
							</div>
						))}
					</div>
				</div>
				<DialogFooter className='px-4 pb-3 pt-2'>
					<Button variant='ghost' size='sm' onClick={onClose} disabled={!finished} className='h-8 text-primary hover:bg-primary/10 hover:text-primary'>
						{finished ? 'Закрыть' : 'Идёт установка…'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
