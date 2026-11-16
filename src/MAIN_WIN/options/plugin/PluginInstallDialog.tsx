// Окно хода установки плагинов (.fsmplug) из настроек → Plugins.
// Раньше установка шла молча, ошибки уходили только в консоль — особенно непонятно
// при установке из облачной папки, где файл сначала надо скачать синхронизатором.

import { greyColor } from '@/Store/Color/grayColor';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Typography } from '@mui/material';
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
	if (stage === 'done') return <Check size={size} color='#66bb6a' />;
	if (stage === 'error') return <CircleAlert size={size} color='#f0524f' />;
	if (stage === 'downloading') return <CloudDownload size={size} color='#4aa8ff' />;
	if (stage === 'installing') return <Loader size={size} color='#4aa8ff' />;
	return <Clock size={size} color={greyColor(45)} />;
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
		<Dialog open={total > 0} onClose={finished ? onClose : undefined} fullWidth maxWidth='sm'>
			<DialogTitle sx={{ fontSize: 16 }}>
				{finished ? (failed ? 'Установка завершена с ошибками' : 'Готово') : 'Установка плагинов'}
			</DialogTitle>
			<DialogContent>
				<Typography sx={{ fontSize: 13, color: greyColor(65), mb: 1 }}>
					Выбрано: {total} · установлено: {done}
					{failed > 0 && ` · ошибок: ${failed}`}
				</Typography>
				<LinearProgress
					variant='determinate'
					value={total ? ((done + failed) / total) * 100 : 0}
					color={failed ? 'warning' : 'success'}
					sx={{ mb: 2, height: 6, borderRadius: 3 }}
				/>
				<Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: '50vh', overflow: 'auto' }}>
					{rows.map((r) => (
						<Box key={r.path} sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
							<Box sx={{ pt: '2px', flexShrink: 0 }}>
								<StageIcon stage={r.stage} />
							</Box>
							<Box sx={{ minWidth: 0 }}>
								<Typography sx={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
									{r.path.split(/[\\/]/).pop()}
								</Typography>
								<Typography
									sx={{ fontSize: 12, color: r.stage === 'error' ? '#f0524f' : greyColor(50), wordBreak: 'break-word' }}
								>
									{STAGE_LABEL[r.stage]}
									{r.message ? ` — ${r.message}` : ''}
								</Typography>
							</Box>
						</Box>
					))}
				</Box>
			</DialogContent>
			<DialogActions>
				<Button onClick={onClose} disabled={!finished}>
					{finished ? 'Закрыть' : 'Идёт установка…'}
				</Button>
			</DialogActions>
		</Dialog>
	);
}
