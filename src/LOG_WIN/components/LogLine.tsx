import React from 'react';
import { cn } from '@kit/ui/cn';
import type { LogEntry } from '../types';
import { LEVEL_COLOR, fmtTime } from '../utils';

export const LogLine = React.memo(function LogLine({ entry }: { entry: LogEntry }) {
	const color = LEVEL_COLOR[entry.level]?.text ?? 'text-ws-2';
	return (
		<div
			className={cn(
				'flex items-baseline gap-1.5 rounded-2 px-2 py-0.5 font-mono text-[0.6875rem] leading-normal hover:bg-ws-hover',
				entry.level === 'error' && 'bg-destructive/[0.08]',
			)}
		>
			<span className='min-w-[60px] shrink-0 text-ws-4'>{fmtTime(entry.timestamp)}</span>
			<span className={cn('min-w-[38px] shrink-0 text-[0.625rem] font-bold uppercase', color)}>{entry.level}</span>
			{entry.source === 'renderer' && <span className='shrink-0 text-[0.625rem] text-ws-4'>[rend]</span>}
			<span className='flex-1 whitespace-pre-wrap break-all text-foreground'>
				{entry.message}
				{entry.meta && (
					<span className='ml-2 text-[0.625rem] text-ws-3'>
						{typeof entry.meta === 'object' ? JSON.stringify(entry.meta) : String(entry.meta)}
					</span>
				)}
			</span>
		</div>
	);
});
