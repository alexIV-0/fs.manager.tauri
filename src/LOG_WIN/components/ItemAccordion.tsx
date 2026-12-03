import React from 'react';
import { Badge } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@kit/ui/collapsible';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { AlertCircle, CheckCircle, ChevronDown, Clock, Loader, X } from 'lucide-react';
import type { ProcessingItemGroup, SourceFilter } from '../types';
import { effectiveCounts, fmtCost, progress } from '../utils';
import { useStepElapsed } from '../hooks';
import { LogLine } from './LogLine';
import { COUNT_BADGE } from './SectionHeader';
import { StepRow } from './StepRow';
import { StepSquare } from './StepSquare';

interface ItemAccordionProps {
	group: ProcessingItemGroup;
	expanded: boolean;
	onToggle: () => void;
	levelFilter: Set<string>;
	sourceFilter: SourceFilter;
	search: string;
}

export const ItemAccordion = React.memo(function ItemAccordion({
	group,
	expanded,
	onToggle,
	levelFilter,
	sourceFilter,
	search,
}: ItemAccordionProps) {
	const isRunning = group.status === 'running';
	const isQueued = group.status === 'queued';
	const pct = progress(group.steps);
	const time = useStepElapsed(group.steps, isRunning);

	const { errors: effErrors, warns: effWarns } = effectiveCounts(group);
	const hasError = effErrors > 0;
	const borderColor = hasError ? 'border-destructive/40' : isRunning ? 'border-info/25' : isQueued ? 'border-ws-3/25' : 'border-border';

	const stepSquares = group.steps.map((s) => (
		<Tooltip key={s.stepId}>
			<TooltipTrigger asChild>
				<span className='flex cursor-default'>
					<StepSquare status={s.status} />
				</span>
			</TooltipTrigger>
			<TooltipContent className='text-xs'>{`${s.label}: ${s.status}`}</TooltipContent>
		</Tooltip>
	));

	// логи item-уровня без stepId
	const itemLevelLogs = (group.itemLogs ?? []).filter(
		(e) =>
			levelFilter.has(e.level) &&
			(sourceFilter === 'all' || e.source === sourceFilter) &&
			(!search || e.message.toLowerCase().includes(search.toLowerCase())),
	);

	return (
		<Collapsible
			open={expanded}
			onOpenChange={onToggle}
			// Содержимое свёрнутого item'а не монтируется (CollapsibleContent без forceMount): его логи
			// НЕ висят в DOM. Это главное лекарство от зависания — рендерятся только строки логов
			// раскрытых элементов (раньше — unmountOnExit у Accordion MUI).
			className={cn('border bg-ws-panel [&:not(:last-child)]:border-b-0', borderColor)}
		>
			{/* Шапка: стрелка слева, дальше статус, имя, шаги, прогресс, время, стоимость, счётчики. */}
			<CollapsibleTrigger
				className={cn(
					'flex min-h-[34px] w-full items-center px-4 text-left',
					hasError ? 'bg-destructive/[0.06]' : isRunning ? 'bg-info/[0.04]' : isQueued ? 'bg-ws-3/[0.04]' : 'bg-ws-panel',
				)}
			>
				<ChevronDown size={14} className={cn('shrink-0 text-ws-3 transition-transform', expanded && 'rotate-180')} />

				<span className='ml-1.5 flex min-w-0 flex-1 items-center gap-2 overflow-hidden'>
					{isRunning ? (
						<Loader size={13} className='shrink-0 animate-spin text-info' />
					) : isQueued ? (
						<Clock size={13} className='shrink-0 text-ws-3' />
					) : hasError ? (
						<AlertCircle size={13} className='shrink-0 text-destructive' />
					) : group.status === 'aborted' ? (
						<X size={13} className='shrink-0 text-ws-3' />
					) : (
						<CheckCircle size={13} className='shrink-0 text-success' />
					)}

					<span className='min-w-0 flex-1 truncate font-mono text-xs font-semibold'>{group.itemName}</span>

					<span className='flex shrink-0 gap-0.5'>{stepSquares}</span>

					{group.steps.length > 0 && (
						<span className='block h-1 w-[60px] shrink-0 overflow-hidden rounded-full bg-foreground/[0.08]'>
							<span
								className={cn('block h-full rounded-full', hasError ? 'bg-destructive' : isRunning ? 'bg-info' : 'bg-success')}
								style={{ width: `${pct}%` }}
							/>
						</span>
					)}

					{group.steps.length > 0 && <span className='min-w-[28px] text-right text-[0.625rem] text-ws-4'>{pct}%</span>}

					<span className='flex shrink-0 items-center gap-0.5 text-ws-4'>
						<Clock size={10} />
						<span className='font-mono text-[0.625rem]'>{time}</span>
					</span>

					{group.totalCost !== undefined && (
						<span className='flex shrink-0 items-center'>
							<span className='font-mono text-[0.625rem] font-semibold text-success'>{fmtCost(group.totalCost)}</span>
						</span>
					)}

					{hasError && (
						<Badge variant='secondary' className={cn(COUNT_BADGE, 'bg-destructive/20 text-destructive hover:bg-destructive/20')}>
							{effErrors}
						</Badge>
					)}
					{effWarns > 0 && (
						<Badge variant='secondary' className={cn(COUNT_BADGE, 'bg-warning/20 text-warning hover:bg-warning/20')}>
							{effWarns}
						</Badge>
					)}
				</span>
			</CollapsibleTrigger>

			<CollapsibleContent className='border-t bg-background px-2 py-1.5'>
				{/* Логи item-уровня (без stepId) */}
				{itemLevelLogs.length > 0 && (
					<div className='mb-1'>
						{itemLevelLogs.map((e) => (
							<LogLine key={e.id} entry={e} />
						))}
					</div>
				)}

				{group.steps.length === 0 ? (
					<span className='text-xs text-ws-4'>Шаги не определены</span>
				) : (
					group.steps.map((step) => (
						<StepRow key={step.stepId} step={step} levelFilter={levelFilter} sourceFilter={sourceFilter} search={search} />
					))
				)}
			</CollapsibleContent>
		</Collapsible>
	);
});
