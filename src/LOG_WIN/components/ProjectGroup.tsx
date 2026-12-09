import { useState } from 'react';
import { Badge } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import type { ProcessingItemGroup, SourceFilter } from '../types';
import { effectiveCounts } from '../utils';
import { ItemAccordion } from './ItemAccordion';
import { COUNT_BADGE } from './SectionHeader';

interface ProjectGroupProps {
	projectName: string;
	items: ProcessingItemGroup[];
	expandedItems: Set<string>;
	onToggleItem: (id: string) => void;
	levelFilter: Set<string>;
	sourceFilter: SourceFilter;
	search: string;
}

export function ProjectGroup({ projectName, items, expandedItems, onToggleItem, levelFilter, sourceFilter, search }: ProjectGroupProps) {
	const [open, setOpen] = useState(true);
	const itemsWithErrors = items.filter((g) => effectiveCounts(g).errors > 0);
	const hasError = itemsWithErrors.length > 0;
	const isRunning = items.some((g) => g.status === 'running');

	return (
		<div className='mb-px'>
			{/* Заголовок проекта */}
			<div
				onClick={() => setOpen((v) => !v)}
				className='flex cursor-pointer items-center gap-1.5 border-b bg-foreground/[0.03] py-1.5 pl-2.5 pr-1 hover:bg-foreground/[0.06]'
			>
				{' '}
				├
				<Folder size={14} className={cn('shrink-0', isRunning ? 'text-info' : hasError ? 'text-destructive' : 'text-ws-3')} />
				<span className='flex-1 font-mono text-[0.9375rem] font-semibold text-ws-3'>{projectName}</span>
				<Badge variant='secondary' className={COUNT_BADGE}>
					{items.length}
				</Badge>
				{hasError && (
					<Badge variant='secondary' className={cn(COUNT_BADGE, 'bg-destructive/20 text-destructive hover:bg-destructive/20')}>
						{`${itemsWithErrors.length} err`}
					</Badge>
				)}
				{open ? <ChevronDown size={12} className='shrink-0 text-ws-5' /> : <ChevronRight size={12} className='shrink-0 text-ws-5' />}
			</div>

			{open && (
				<div className='pl-4'>
					{items.map((g) => (
						<ItemAccordion
							key={g.itemId}
							group={g}
							expanded={expandedItems.has(g.itemId)}
							onToggle={() => onToggleItem(g.itemId)}
							levelFilter={levelFilter}
							sourceFilter={sourceFilter}
							search={search}
						/>
					))}
				</div>
			)}
		</div>
	);
}
