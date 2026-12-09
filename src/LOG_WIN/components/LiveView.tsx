import { cn } from '@kit/ui/cn';
import { Inbox, Loader, Zap } from 'lucide-react';
import type { ProcessingItemGroup, SourceFilter } from '../types';
import { MainFolderGroup } from './MainFolderGroup';
import { EmptyState, SectionHeader } from './SectionHeader';

interface LiveViewProps {
	items: ProcessingItemGroup[];
	activeItems: ProcessingItemGroup[];
	sessionDoneItems: ProcessingItemGroup[];
	activeHierarchy: Map<string, Map<string, ProcessingItemGroup[]>>;
	sessionDoneHierarchy: Map<string, Map<string, ProcessingItemGroup[]>>;
	expanded: Set<string>;
	onToggleExpand: (id: string) => void;
	levelFilter: Set<string>;
	sourceFilter: SourceFilter;
	search: string;
}

export function LiveView({
	items,
	activeItems,
	sessionDoneItems,
	activeHierarchy,
	sessionDoneHierarchy,
	expanded,
	onToggleExpand,
	levelFilter,
	sourceFilter,
	search,
}: LiveViewProps) {
	if (items.length === 0) {
		return (
			<div className='flex h-full flex-col items-center justify-center gap-2 text-ws-4'>
				<Zap size={36} className='opacity-20' />
				<span className='text-sm'>Запустите обработку — логи появятся здесь</span>
			</div>
		);
	}

	const renderHierarchy = (hierarchy: Map<string, Map<string, ProcessingItemGroup[]>>) =>
		Array.from(hierarchy.entries()).map(([mf, projects]) => (
			<MainFolderGroup
				key={mf}
				mainFolderName={mf}
				projects={projects}
				expandedItems={expanded}
				onToggleItem={onToggleExpand}
				levelFilter={levelFilter}
				sourceFilter={sourceFilter}
				search={search}
			/>
		));

	return (
		<div className='p-2'>
			<SectionHeader
				icon={<Loader size={13} className={cn('text-info', activeItems.length > 0 && 'animate-spin')} />}
				title='В обработке'
				count={activeItems.length}
			/>
			{activeItems.length === 0 ? (
				<EmptyState text='Нет активных задач' />
			) : (
				<div className='mb-2 mt-1'>{renderHierarchy(activeHierarchy)}</div>
			)}

			<SectionHeader icon={<Inbox size={13} className='text-ws-3' />} title='Завершено (сессия)' count={sessionDoneItems.length} />
			{sessionDoneItems.length === 0 ? (
				<EmptyState text='Завершённые задачи появятся здесь, полная история — во вкладке «Архив»' />
			) : (
				<div className='mt-1'>{renderHierarchy(sessionDoneHierarchy)}</div>
			)}
		</div>
	);
}
