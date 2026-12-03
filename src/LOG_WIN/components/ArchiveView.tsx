import { badgeVariants } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import { Archive, CalendarDays } from 'lucide-react';
import type { ArchiveDay, ProcessingItemGroup, SourceFilter } from '../types';
import { fmtBytes } from '../utils';
import { MainFolderGroup } from './MainFolderGroup';
import { EmptyState } from './SectionHeader';

interface ArchiveViewProps {
	archiveDays: ArchiveDay[];
	archiveDate: string | null;
	archiveLoading: boolean;
	archiveVisibleItems: ProcessingItemGroup[];
	archiveFileHierarchy: Map<string, Map<string, ProcessingItemGroup[]>>;
	archiveExpanded: Set<string>;
	onOpenDay: (date: string) => void;
	onToggleExpand: (id: string) => void;
	levelFilter: Set<string>;
	sourceFilter: SourceFilter;
	search: string;
}

export function ArchiveView({
	archiveDays,
	archiveDate,
	archiveLoading,
	archiveVisibleItems,
	archiveFileHierarchy,
	archiveExpanded,
	onOpenDay,
	onToggleExpand,
	levelFilter,
	sourceFilter,
	search,
}: ArchiveViewProps) {
	if (archiveDays.length === 0) {
		return (
			<div className='p-2'>
				<div className='flex flex-col items-center justify-center gap-2 py-12 text-ws-4'>
					<Archive size={36} className='opacity-20' />
					<span className='text-sm'>Архив пуст — завершённые обработки сохраняются сюда по дням</span>
				</div>
			</div>
		);
	}

	return (
		<div className='p-2'>
			{/* Список дней: выбранный — залитый чип, остальные — контурные */}
			<div className='mb-2 flex flex-wrap gap-1.5'>
				{archiveDays.map((d) => (
					<button
						type='button'
						key={d.date}
						onClick={() => onOpenDay(d.date)}
						className={cn(
							badgeVariants({ variant: archiveDate === d.date ? 'secondary' : 'outline' }),
							'h-6 cursor-pointer gap-1 px-2 py-0 text-[0.6875rem] font-normal',
							archiveDate === d.date ? 'border-transparent' : 'text-ws-2 hover:bg-ws-hover',
						)}
					>
						<CalendarDays size={13} />
						{`${d.date} · ${d.items} · ${fmtBytes(d.bytes)}`}
					</button>
				))}
			</div>

			{archiveLoading ? (
				<div className='px-2'>
					{/* Неопределённый прогресс: день грузится */}
					<div className='h-[3px] w-full animate-pulse rounded-full bg-primary/60' />
				</div>
			) : archiveDate == null ? (
				<EmptyState text='Выберите день, чтобы открыть логи' />
			) : archiveVisibleItems.length === 0 ? (
				<EmptyState text='За этот день записей нет' />
			) : (
				<div className='mt-1'>
					{Array.from(archiveFileHierarchy.entries()).map(([mf, projects]) => (
						<MainFolderGroup
							key={mf}
							mainFolderName={mf}
							projects={projects}
							expandedItems={archiveExpanded}
							onToggleItem={onToggleExpand}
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
