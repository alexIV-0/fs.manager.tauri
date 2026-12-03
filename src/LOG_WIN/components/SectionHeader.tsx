import React from 'react';
import { Badge } from '@kit/ui/badge';
import { Inbox } from 'lucide-react';

/** Маленький чип-счётчик (бывший Chip size='small' высотой 16): серый, без реакции на наведение. */
export const COUNT_BADGE = 'h-4 shrink-0 px-1.5 py-0 text-[0.625rem] font-normal hover:bg-secondary';

export function SectionHeader({ icon, title, count }: { icon: React.ReactNode; title: string; count: number }) {
	return (
		<div className='flex items-center gap-1.5 border-b bg-ws-panel px-4 py-1.5'>
			{icon}
			<span className='text-xs font-bold uppercase tracking-[0.5px] text-ws-3'>{title}</span>
			<Badge variant='secondary' className={COUNT_BADGE}>
				{count}
			</Badge>
		</div>
	);
}

export function EmptyState({ text }: { text: string }) {
	return (
		<div className='flex items-center gap-2 px-4 py-3 text-ws-4'>
			<Inbox size={14} />
			<span className='text-xs'>{text}</span>
		</div>
	);
}
