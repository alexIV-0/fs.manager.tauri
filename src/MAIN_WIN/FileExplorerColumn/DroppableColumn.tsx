// components/DroppableColumn.tsx
import { useDroppable } from '@dnd-kit/core';
import { cn } from '@kit/ui/cn';

interface DroppableColumnProps {
	id: string;
	path: string;
	source: 'gd' | 'local';
	children: React.ReactNode;
	className?: string;
}

export function DroppableColumn({ id, path, source, children, className }: DroppableColumnProps) {
	const { isOver, setNodeRef } = useDroppable({
		id,
		data: {
			targetPath: path,
			targetSource: source,
		},
	});

	return (
		<div ref={setNodeRef} className={cn('relative flex h-full flex-col', className)}>
			{children}
			{/* Overlay для визуального выделения */}
			{isOver && (
				<div
					// pointer-events-none — чтобы не мешал взаимодействию; z-10 — выше основного контента
					className='pointer-events-none absolute inset-0 z-10 rounded border-2 border-primary bg-primary/[0.03]'
				/>
			)}
		</div>
	);
}
