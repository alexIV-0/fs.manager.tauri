import { useState } from 'react';
import { Badge } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import { ChevronDown, ChevronRight, Folder, Loader } from 'lucide-react';
import type { ProcessingItemGroup, SourceFilter } from '../types';
import { effectiveCounts } from '../utils';
import { ProjectGroup } from './ProjectGroup';
import { COUNT_BADGE } from './SectionHeader';

interface MainFolderGroupProps {
	mainFolderName: string;
	projects: Map<string, ProcessingItemGroup[]>;
	expandedItems: Set<string>;
	onToggleItem: (id: string) => void;
	levelFilter: Set<string>;
	sourceFilter: SourceFilter;
	search: string;
}

export function MainFolderGroup({ mainFolderName, projects, expandedItems, onToggleItem, levelFilter, sourceFilter, search }: MainFolderGroupProps) {
	const [open, setOpen] = useState(true);
	const allItems = Array.from(projects.values()).flat();
	const hasError = allItems.some((g) => effectiveCounts(g).errors > 0);
	const isRunning = allItems.some((g) => g.status === 'running');
	const total = allItems.length;
	// Иконка папки: контур и заливка одним цветом (currentColor).
	const colorFill = isRunning ? 'text-info' : hasError ? 'text-destructive' : 'text-warning';

	return (
		<div className='mb-1 overflow-hidden rounded-2 border'>
			{/* Заголовок главной папки */}
			<div
				onClick={() => setOpen((v) => !v)}
				className='flex cursor-pointer items-center gap-1.5 bg-ws-panel py-1 pl-2 pr-1.5 hover:bg-ws-hover'
			>
				<Folder size={16} strokeWidth={1} fill='currentColor' className={cn('shrink-0', colorFill)} />
				<span className='flex-1 font-mono text-base font-bold text-foreground'>{mainFolderName || '—'}</span>
				<Badge variant='secondary' className={COUNT_BADGE}>{`${total} файл${total === 1 ? '' : 'а'}`}</Badge>
				{isRunning && <Loader size={12} className='shrink-0 animate-spin text-info' />}
				{open ? <ChevronDown size={13} className='text-ws-4' /> : <ChevronRight size={13} className='text-ws-4' />}
			</div>

			{open && (
				<div>
					{Array.from(projects.entries()).map(([proj, items]) => (
						<ProjectGroup
							key={proj}
							projectName={proj}
							items={items}
							expandedItems={expandedItems}
							onToggleItem={onToggleItem}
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
