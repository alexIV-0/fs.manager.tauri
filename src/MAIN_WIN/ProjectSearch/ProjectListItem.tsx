import { badgeVariants } from '@kit/ui/badge';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { cn } from '@kit/ui/cn';
import { memo } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';
import { complimentColor } from '@/NODE_WIN/utils/complimentColor';
import { withAlpha } from '@/Utils/color';
import type { PluginInfo } from '../hooks/useProjectPlugins';
import type { ColorTypesMap } from '@/Store/Color/colorTypes_store';

/** Фокус чипа: кольцо только с клавиатуры, не после щелчка мышью. */
const CHIP_FOCUS = 'focus:ring-0 focus:ring-offset-0 focus-visible:ring-2 focus-visible:ring-offset-1';

/** Состояние чтения `options.json` конкретного проекта. */
export type RowState = 'loading' | 'ok' | 'error';

// Строка списка НИЧЕГО не грузит и ничего не прячет — она только рисует то, что ей
// дали. Так было не всегда: до 2026-09-17 каждая строка сама читала `options.json`
// в собственном `useEffect` и сама же возвращала `null`, если набор плагинов не
// подошёл под фильтр. Отсюда росли обе болезни модалки:
//   1. родитель считал строку найденной, а она на экране отсутствовала — счётчик и
//      заглушка «Проекты не найдены» говорили неправду;
//   2. `useEffect` зависел от `selectedPlugins`, поэтому клик по ОДНОМУ чипу
//      перечитывал `options.json` у ВСЕХ проектов заново.
// Оба лечатся одним движением: решение «показывать или нет» принимает тот, кто
// владеет списком.

interface ProjectListItemProps {
	projectName: string;
	/** Проект включён в обработку (галочка). Только показ — правят в колонке проектов. */
	isActive: boolean;
	plugins: PluginInfo[];
	state: RowState;
	selectedPlugins: string[];
	colorTypes: ColorTypesMap;
	onOpen: () => void;
	onTogglePlugin: (pluginId: string) => void;
	onRetry: () => void;
}

export const ProjectListItem = memo(function ProjectListItem({
	projectName,
	isActive,
	plugins,
	state,
	selectedPlugins,
	colorTypes,
	onOpen,
	onTogglePlugin,
	onRetry,
}: ProjectListItemProps) {
	return (
		<li
			onClick={onOpen}
			className='relative flex w-full cursor-pointer items-start gap-2 border-b border-border py-2 text-left last:border-b-0 hover:bg-black/25'
		>
			{/* Галочка только показывает: щелчок по ней ничего не меняет (правят в колонке проектов). */}
			<Checkbox checked={isActive} onClick={(e) => e.stopPropagation()} className='ml-3 mr-1 mt-1 shrink-0' />

			{/* Левая часть — имя папки */}
			<div className='min-w-[250px] max-w-[350px] shrink-0'>
				<div className='truncate text-sm'>{projectName}</div>
			</div>

			{/* Правая часть — плагины проекта на всю оставшуюся ширину */}
			<div className='flex min-h-[24px] flex-1 flex-wrap content-start items-center gap-1' onClick={(e) => e.stopPropagation()}>
				{state === 'loading' ? (
					<div className='text-[0.6875rem] text-ws-5'>загрузка...</div>
				) : state === 'error' ? (
					<div className='flex items-center gap-1'>
						<AlertCircle size={16} className='text-warning' />
						<div className='text-[0.6875rem] text-ws-5'>ошибка загрузки</div>
						<Button
							variant='ghost'
							size='icon'
							onClick={(e) => {
								e.stopPropagation();
								onRetry();
							}}
							className='h-auto w-auto rounded-full p-0.5 text-ws-5 hover:bg-ws-1/10 hover:text-ws-3 [&_svg]:size-auto'
						>
							<RotateCcw size={14} />
						</Button>
					</div>
				) : (
					plugins.map((plugin) => {
						const isSelected = selectedPlugins.includes(plugin.id);
						const bgColor = colorTypes[plugin.colorType] || '#666666';
						return (
							// Чип — кнопка с видом Badge: как MUI Chip, доступен с клавиатуры.
							<button
								type='button'
								key={plugin.id}
								onClick={() => onTogglePlugin(plugin.id)}
								className={cn(
									badgeVariants({ variant: 'outline' }),
									CHIP_FOCUS,
									'h-6 cursor-pointer border-none px-1.5 py-0 text-[0.6875rem] hover:opacity-90',
									isSelected ? 'font-semibold' : 'font-normal',
								)}
								// Цвет чипа — цвет типа плагина из словаря.
								style={{
									backgroundColor: isSelected ? bgColor : withAlpha(bgColor, 0.25),
									color: complimentColor(bgColor),
								}}
							>
								{plugin.id}
							</button>
						);
					})
				)}
			</div>
		</li>
	);
});
