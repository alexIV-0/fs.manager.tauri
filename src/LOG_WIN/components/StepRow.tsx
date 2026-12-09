import { useState } from 'react';
import { cn } from '@kit/ui/cn';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { SourceFilter, StepInfo } from '../types';
import { STEP_COLOR, elapsed, fmtCost } from '../utils';
import { LogLine } from './LogLine';
import { StepSquare } from './StepSquare';

interface StepRowProps {
	step: StepInfo;
	levelFilter: Set<string>;
	sourceFilter: SourceFilter;
	search: string;
}

export function StepRow({ step, levelFilter, sourceFilter, search }: StepRowProps) {
	const [open, setOpen] = useState(false);
	const color = STEP_COLOR[step.status];

	const filteredLogs = step.logs.filter(
		(e) =>
			levelFilter.has(e.level) &&
			(sourceFilter === 'all' || e.source === sourceFilter) &&
			(!search || e.message.toLowerCase().includes(search.toLowerCase())),
	);

	const subSteps = step.subSteps ?? [];
	const hasSubSteps = subSteps.length > 0;
	const expandable = filteredLogs.length > 0 || hasSubSteps;

	const stepElapsed = step.startTime ? elapsed(step.startTime, step.endTime) : null;

	return (
		<div className={cn('mb-px ml-3 border-l-2', color.border)}>
			<div
				onClick={() => expandable && setOpen((v) => !v)}
				className={cn('flex items-center gap-1.5 rounded-2 px-2 py-1', expandable ? 'cursor-pointer hover:bg-ws-hover' : 'cursor-default')}
			>
				{expandable ? (
					open ? (
						<ChevronDown size={12} className='shrink-0 text-ws-5' />
					) : (
						<ChevronRight size={12} className='shrink-0 text-ws-5' />
					)
				) : (
					<span className='w-3 shrink-0' />
				)}

				<StepSquare status={step.status} />

				<span className='flex-1 font-mono text-xs text-foreground'>
					{step.label}
					{step.pluginId && step.pluginId !== step.label && <span className='ml-1 text-[0.625rem] text-ws-4'>({step.pluginId})</span>}
				</span>

				{step.errorCount > 0 && <span className='mr-1 text-[0.625rem] text-destructive'>{step.errorCount} err</span>}

				{stepElapsed && (
					<span className='font-mono text-[0.625rem] text-ws-4'>
						{stepElapsed}
						{step.finalCost !== undefined && <span className='ml-1 text-success'>/ {fmtCost(step.finalCost)}</span>}
					</span>
				)}

				<span className={cn('ml-1 min-w-[48px] text-right text-[0.625rem] font-semibold uppercase', color.text)}>{step.status}</span>
			</div>

			{open && (filteredLogs.length > 0 || hasSubSteps) && (
				<div className='pb-1 pl-5'>
					{filteredLogs.map((e) => (
						<LogLine key={e.id} entry={e} />
					))}
					{subSteps.map((sub) => (
						<StepRow key={sub.stepId} step={sub} levelFilter={levelFilter} sourceFilter={sourceFilter} search={search} />
					))}
				</div>
			)}
		</div>
	);
}
