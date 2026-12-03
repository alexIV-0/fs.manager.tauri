/**
 * Строка состояния синхронизации словарей (план §5.6).
 *
 * Показывает ровно те три состояния, которые различает механизм, — потому что
 * «не подключено» и «нет связи» это разные вещи: первое настройка, второе сбой.
 * Без явной строки человек не может понять, почему одни настройки уезжают на
 * сервер, а соседние (пути к ffmpeg/AE) — нет.
 */

import { Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { settingsSync_store } from '@/Store/MainWin/settingsSync_store';

export function SettingsSyncRow() {
	const { configured, revision, dirty, busy, lastError, sync } = settingsSync_store();

	const text = !configured
		? 'не подключено — словари только на этой машине'
		: lastError
			? `нет связи${dirty > 0 ? `, локальных правок: ${dirty}` : ''}`
			: dirty > 0
				? `локальных правок: ${dirty}`
				: revision != null
					? `синхронизировано, ревизия ${revision}`
					: 'подключено';

	return (
		<div className='flex items-center gap-2 px-2 py-1'>
			<p className={cn('font-mono text-[0.6875rem]', lastError ? 'text-destructive' : 'text-ws-4')}>словари: {text}</p>

			{configured ? (
				<Tooltip>
					<TooltipTrigger asChild>
						<span>
							<Button
								variant='ghost'
								size='sm'
								disabled={busy}
								onClick={() => void sync()}
								className='h-auto gap-1 px-1.5 py-1 text-[0.6875rem] font-normal text-ws-3 [&_svg]:size-auto'
							>
								{busy ? <Loader2 size={12} className='animate-spin text-primary' /> : <RefreshCw size={13} />}
								синхронизировать
							</Button>
						</span>
					</TooltipTrigger>
					<TooltipContent side='bottom' className='text-xs'>
						{lastError ?? 'Синхронизировать словари с сайтом'}
					</TooltipContent>
				</Tooltip>
			) : null}
		</div>
	);
}

/** Пометка «этот словарь никуда не уезжает» — рядом с машинно-локальными секциями. */
export function LocalOnlyNote({ why }: { why: string }) {
	return (
		<p className='px-2 font-mono text-[0.625rem] text-ws-5'>только на этой машине — {why}</p>
	);
}

export default SettingsSyncRow;
