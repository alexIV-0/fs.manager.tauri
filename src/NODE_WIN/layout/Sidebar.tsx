// src/NODE_WIN/components/Sidebar/Sidebar.tsx
import { memo } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@kit/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';

import SidebarAccordion from './SidebarAccordion';
import { useSidebar, PEEK_WIDTH } from '../hooks/useSidebar';

/** Кнопка режима: сегмент общей рамки (как ToggleButtonGroup), выбранная — подсвечена. */
const MODE_ITEM =
	'h-6 min-w-0 rounded-none border-l border-border px-3 text-[0.6875rem] font-medium text-ws-3 first:border-l-0 hover:bg-ws-1/10 hover:text-ws-2 data-[state=on]:bg-ws-1/15 data-[state=on]:text-ws-1';

function Sidebar() {
	const { mode, setMode, width, isVisible, onResizeStart, onPeekEnter, onPeekLeave, onPeekClick, sidebarRef } = useSidebar();

	return (
		<>
			{/* Полоска — всегда видна, НЕ внутри сайдбара */}
			<div
				onMouseEnter={onPeekEnter}
				onMouseLeave={onPeekLeave}
				onClick={onPeekClick}
				className={cn(
					// z выше сайдбара, ниже верхней панели и окон kit/ui (z-50)
					'fixed bottom-0 right-0 top-[30px] z-[31] items-center justify-center',
					"after:block after:h-10 after:w-[3px] after:rounded-[2px] after:bg-ws-1/[0.13] after:transition-colors after:content-[''] hover:after:bg-ws-1/30",
					mode === 'off' ? 'cursor-pointer' : mode === 'auto' ? 'cursor-e-resize' : 'cursor-default',
					isVisible && mode !== 'off' ? 'hidden' : 'flex', // прячем когда сайдбар открыт (кроме off)
				)}
				style={{ width: `${PEEK_WIDTH}px` }}
			/>

			{/* Сам сайдбар; top — под TopPanel */}
			<div
				ref={sidebarRef}
				onMouseEnter={onPeekEnter}
				onMouseLeave={onPeekLeave}
				className='fixed bottom-0 right-0 top-[30px] z-30 flex select-none flex-col border-l border-border bg-ws-panel transition-transform [transition-duration:250ms] [transition-timing-function:ease]'
				style={{
					width: `${width}px`,
					transform: isVisible ? 'translateX(0)' : `translateX(${width - PEEK_WIDTH}px)`,
				}}
			>
				{/* Ручка для resize — левый край */}
				<div
					onMouseDown={onResizeStart}
					className='absolute bottom-0 left-0 top-0 z-10 w-[5px] cursor-ew-resize transition-colors hover:bg-ws-1/[0.08]'
				/>

				{/* Контент */}
				<div className='flex-1 overflow-hidden pt-1'>
					<SidebarAccordion />
				</div>

				{/* Кнопки режима внизу */}
				<div className='flex flex-col items-center border-t border-border py-2'>
					<ToggleGroup
						type='single'
						value={mode}
						onValueChange={(val) => {
							if (val) setMode(val as typeof mode);
						}}
						className='gap-0 overflow-hidden rounded-md border border-border'
					>
						<Tooltip>
							<TooltipTrigger asChild>
								<ToggleGroupItem value='on' className={MODE_ITEM}>
									ON
								</ToggleGroupItem>
							</TooltipTrigger>
							<TooltipContent className='text-xs'>Always visible</TooltipContent>
						</Tooltip>
						<Tooltip>
							<TooltipTrigger asChild>
								<ToggleGroupItem value='off' className={MODE_ITEM}>
									OFF
								</ToggleGroupItem>
							</TooltipTrigger>
							<TooltipContent className='text-xs'>Hidden, click strip to toggle</TooltipContent>
						</Tooltip>
						<Tooltip>
							<TooltipTrigger asChild>
								<ToggleGroupItem value='auto' className={MODE_ITEM}>
									AUTO
								</ToggleGroupItem>
							</TooltipTrigger>
							<TooltipContent className='text-xs'>Show on hover</TooltipContent>
						</Tooltip>
					</ToggleGroup>
				</div>
			</div>
		</>
	);
}

export default memo(Sidebar);
