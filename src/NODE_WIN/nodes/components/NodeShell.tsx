import { blueColor, greenColor, redColor } from '@/Store/Color/grayColor';
import { useProcessingStatus_store } from '@/Store/Node/useProcessingStatus_store';
import { cn } from '@kit/ui/cn';
import { useNodesData } from '@xyflow/react';
import { memo, PropsWithChildren } from 'react';

interface NodeShellProps extends PropsWithChildren {
	/** Стили внутренней колонки. Имя `sx` осталось от MUI; теперь это обычный `style`. */
	sx?: React.CSSProperties;
	nodeId?: string;
}

function NodeShell({ children, sx, nodeId }: NodeShellProps) {
	const activeNodeId = useProcessingStatus_store((s) => s.activeNodeId);
	const status = useProcessingStatus_store((s) => (nodeId ? s.nodeStatuses[nodeId] : undefined));

	const nodeData = useNodesData(nodeId ?? '');
	const isLoop = (nodeData?.data as any)?.executionType === 'loop';
	const isDisabled = !!(nodeData?.data as any)?.disabled;

	const isActive = !!nodeId && activeNodeId === nodeId;
	const isError = status === 'error';
	const isDone = status === 'done';

	const getShadow = () => {
		if (isError) return `0 0 16px 4px ${redColor(20)}`;
		if (isActive) return `0 0 20px 6px ${blueColor(40)}`;
		if (isDone) return `0 0 20px -2px ${greenColor(40, 40)}`;
		return undefined;
	};

	return (
		<div
			// Класс `node-shell` обязателен: на нём правило против мерцания в node-win.css
			// и признак «нода по содержимому» в nodes/index.css.
			className={cn(
				'node-shell rounded-[14px] border border-border text-ws-1',
				// Статусы этапа: к свечению оболочки добавляется цветная рамка.
				isError ? 'border-destructive' : isActive ? 'border-info' : isDone ? 'border-success/55' : null,
			)}
			data-status={isError ? 'error' : isActive ? 'active' : isDone ? 'done' : undefined}
			// Свечение, пульс и затемнение выключенной ноды — инлайн-стилем: это сама оболочка,
			// под правило node-win.css она не попадает (там гасится всё ВНУТРИ неё).
			style={
				{
					boxShadow: getShadow(),
					transition: 'box-shadow 0.3s ease, opacity 0.2s ease, filter 0.2s ease',
					opacity: isDisabled ? 0.4 : 1,
					filter: isDisabled ? 'grayscale(0.6)' : 'none',
					animation: isActive ? 'nodePulse 1.2s ease-in-out infinite' : 'none',
					// Кадры пульса — в nodes/index.css (@keyframes nodePulse).
					'--node-pulse-from': blueColor(25),
					'--node-pulse-to': blueColor(35, 85),
				} as React.CSSProperties
			}
		>
			<div
				className='flex flex-col gap-4 overflow-hidden'
				style={{
					...sx,
					...(isLoop ? { height: '100%' } : {}),
				}}
			>
				{children}
			</div>
		</div>
	);
}

export default memo(NodeShell);
