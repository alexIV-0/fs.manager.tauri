// PluginTypeAccordion.tsx
//
// Аккордеон одного типа нод в списке плагинов. Оформление намеренно
// повторяет заголовки групп в боковой панели нодового редактора
// (`NODE_WIN/layout/SidebarAccordion.tsx`): цветная плашка, полоса слева,
// имя типа капсом и счётчик справа.

import React from 'react';
import { Collapsible, CollapsibleContent } from '@kit/ui/collapsible';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { withAlpha } from '@/Utils/color';

/** Полупрозрачная плашка от цвета типа. Цвета в typeOfNodes_store хранятся как
 *  `#rrggbbaa` или `rgb(...)` — простая склейка с '33' на них не работает. */
const tint = (color: string, value: number): string => {
	try {
		return withAlpha(color, value);
	} catch {
		return 'transparent';
	}
};

interface Props {
	nodeType: string;
	color: string;
	/** Сколько плагинов внутри (версии одного плагина считаются за один). */
	count: number;
	open: boolean;
	onToggle: () => void;
	children: React.ReactNode;
}

export const PluginTypeAccordion: React.FC<Props> = ({ nodeType, color, count, open, onToggle, children }) => (
	<div>
		{/* Заголовок типа. Цвет типа — из словаря, фон и наведение — его прозрачные оттенки. */}
		<div
			className='flex cursor-pointer select-none flex-row items-center gap-1 rounded px-2 py-1 [background-color:var(--type-bg)] hover:[background-color:var(--type-hover)]'
			style={
				{
					'--type-bg': tint(color, 0.2),
					'--type-hover': tint(color, 0.33),
					borderLeft: `3px solid ${color}`,
				} as React.CSSProperties
			}
			onClick={onToggle}
		>
			{open ? <ChevronDown size={16} color={color} /> : <ChevronRight size={16} color={color} />}
			<span className='text-xs font-semibold uppercase' style={{ color }}>
				{nodeType}
			</span>
			<span className='ml-auto text-[0.6875rem] opacity-50'>{count}</span>
		</div>

		{/* Плагины типа */}
		<Collapsible open={open}>
			<CollapsibleContent>
				<div className='flex flex-col gap-px py-1 pl-1'>{children}</div>
			</CollapsibleContent>
		</Collapsible>
	</div>
);
