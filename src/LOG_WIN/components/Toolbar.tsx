import { Badge, badgeVariants } from '@kit/ui/badge';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { Separator } from '@kit/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { commands } from '@/Utils/specta';
import { AlertTriangle, Download, RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SourceFilter, TabKey } from '../types';
import { LEVELS } from '../utils';

interface ToolbarProps {
	stats: { total: number; running: number; errorItems: number };
	sourceFilter: SourceFilter;
	setSourceFilter: (s: SourceFilter) => void;
	levelFilter: Set<string>;
	onToggleLevel: (key: string) => void;
	search: string;
	setSearch: (s: string) => void;
	errorsOnly: boolean;
	setErrorsOnly: (v: boolean | ((prev: boolean) => boolean)) => void;
	tab: TabKey;
	onLoadArchiveDays: () => void;
	onClearArchive: () => void;
}

// Чип панели (бывший Chip size='small' высотой 22).
const CHIP = 'h-[22px] shrink-0 px-2 py-0 text-[0.6875rem] font-normal';
// Кнопка-иконка панели (бывший IconButton size='small'); цвет — снаружи.
const ICON_BUTTON = 'h-7 w-7 shrink-0 hover:bg-ws-hover hover:text-ws-1 [&_svg]:size-[15px]';

function ToolbarSeparator() {
	return <Separator orientation='vertical' className='mx-0.5 h-4 shrink-0' />;
}

function IconAction({ title, onClick, className, children }: { title: string; onClick: () => void; className?: string; children: ReactNode }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button variant='ghost' size='icon' aria-label={title} onClick={onClick} className={cn(ICON_BUTTON, 'text-ws-3', className)}>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent className='text-xs'>{title}</TooltipContent>
		</Tooltip>
	);
}

export function Toolbar({
	stats,
	sourceFilter,
	setSourceFilter,
	levelFilter,
	onToggleLevel,
	search,
	setSearch,
	errorsOnly,
	setErrorsOnly,
	tab,
	onLoadArchiveDays,
	onClearArchive,
}: ToolbarProps) {
	return (
		<div className='shrink-0 border-b bg-ws-panel px-3 py-1.5'>
			<div className='flex flex-nowrap items-center gap-1.5'>
				<Badge variant='outline' className={cn(CHIP, 'text-ws-2')}>{`Всего: ${stats.total}`}</Badge>
				{stats.running > 0 && (
					<Badge variant='secondary' className={cn(CHIP, 'bg-info/15 text-info hover:bg-info/15')}>{`▶ ${stats.running}`}</Badge>
				)}
				{stats.errorItems > 0 && (
					<Badge variant='secondary' className={cn(CHIP, 'bg-destructive/15 text-destructive hover:bg-destructive/15')}>
						{`✕ ${stats.errorItems}`}
					</Badge>
				)}

				<ToolbarSeparator />

				{/* Источник: выбранный — залитый чип, остальные — контурные */}
				{(['all', 'main', 'renderer'] as const).map((s) => (
					<button
						type='button'
						key={s}
						onClick={() => setSourceFilter(s)}
						className={cn(
							badgeVariants({ variant: sourceFilter === s ? 'secondary' : 'outline' }),
							CHIP,
							'cursor-pointer',
							sourceFilter === s ? 'border-transparent' : 'text-ws-2 hover:bg-ws-hover',
						)}
					>
						{s === 'all' ? 'Все' : s}
					</button>
				))}

				<ToolbarSeparator />

				{/* Уровни: включённый — с подложкой своего цвета, выключенный — прозрачный и бледный */}
				{LEVELS.map(({ key, label, color }) => (
					<button
						type='button'
						key={key}
						onClick={() => onToggleLevel(key)}
						className={cn(
							badgeVariants({ variant: 'outline' }),
							CHIP,
							'cursor-pointer',
							color.text,
							color.border,
							levelFilter.has(key) ? color.bg : 'bg-transparent opacity-30',
						)}
					>
						{label}
					</button>
				))}

				<div className='relative flex min-w-[100px] flex-1 items-center'>
					<Search size={13} className='pointer-events-none absolute left-1 text-ws-3' />
					<Input
						placeholder='Поиск...'
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						className={cn('h-7 pl-6 text-xs md:text-xs', search && 'pr-6')}
					/>
					{search ? (
						<button
							type='button'
							aria-label='Очистить поиск'
							onClick={() => setSearch('')}
							className='absolute right-0.5 flex h-5 w-5 items-center justify-center rounded-full text-ws-3 hover:bg-ws-hover hover:text-ws-1'
						>
							<X size={11} />
						</button>
					) : null}
				</div>

				<ToolbarSeparator />

				<IconAction title='Только с ошибками' onClick={() => setErrorsOnly((v) => !v)} className={errorsOnly ? 'text-destructive hover:text-destructive' : undefined}>
					<AlertTriangle size={15} />
				</IconAction>
				<IconAction title='Экспорт TXT' onClick={() => commands.logWindowExport('txt')}>
					<Download size={15} />
				</IconAction>
				<IconAction title='Экспорт JSON' onClick={() => commands.logWindowExport('json')}>
					<Download size={15} />
				</IconAction>
				{tab === 'live' ? (
					<IconAction title='Очистить текущие' onClick={() => commands.logWindowClear()}>
						<Trash2 size={15} />
					</IconAction>
				) : (
					<>
						<IconAction title='Обновить список дней' onClick={onLoadArchiveDays}>
							<RefreshCw size={15} />
						</IconAction>
						<IconAction title='Очистить весь архив' onClick={onClearArchive}>
							<Trash2 size={15} />
						</IconAction>
					</>
				)}
			</div>
		</div>
	);
}
