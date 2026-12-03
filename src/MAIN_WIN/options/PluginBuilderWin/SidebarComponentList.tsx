// Левая панель вкладки полей: типы контролов, которые перетаскивают в ноду.
// Цвет типа — из реестра CONTROL_TYPE_REGISTRY (types.ts), задаётся инлайн-стилем.
import { useDraggable } from '@dnd-kit/core';
import { CONTROL_TYPES_LIST, CONTROL_TYPE_COLORS } from './types';

function SidebarItem({ controlType, label }: { controlType: string; label: string }) {
	const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
		id: `template-${controlType}`,
		data: { type: 'template', controlType },
	});
	const color = CONTROL_TYPE_COLORS[controlType] ?? '#aaa';

	return (
		<div
			ref={setNodeRef}
			{...attributes}
			{...listeners}
			className='flex cursor-grab items-center gap-2 rounded border-l-[3px] px-3 py-1.5 transition-colors hover:brightness-125'
			style={{ backgroundColor: `${color}12`, borderLeftColor: color, opacity: isDragging ? 0.35 : 1 }}
		>
			<span className='h-2 w-2 shrink-0 rounded-full' style={{ backgroundColor: color }} />
			<span className='select-none text-[0.8125rem] font-medium' style={{ color }}>
				{label}
			</span>
		</div>
	);
}

export function SidebarComponentList() {
	return (
		<div className='flex h-full flex-col'>
			<div className='border-b border-border px-3 py-2'>
				<span className='text-[0.6875rem] font-semibold text-ws-3'>Компоненты</span>
			</div>
			<div className='flex flex-1 flex-col gap-1 overflow-auto p-2'>
				{CONTROL_TYPES_LIST.map(({ controlType, label }) => (
					<SidebarItem key={controlType} controlType={controlType} label={label} />
				))}
			</div>
			<div className='border-t border-border px-3 py-2'>
				<span className='text-[0.625rem] text-ws-4'>Перетащи компонент в ноду</span>
			</div>
		</div>
	);
}
