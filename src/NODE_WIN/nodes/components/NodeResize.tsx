import { NodeResizeControl, useStore } from '@xyflow/react';
import { SquareArrowOutDownRight } from 'lucide-react';
import { memo } from 'react';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useNodesData } from '@xyflow/react';

const controlStyle = {
	background: 'transparent',
	border: 'none',
	zIndex: 100,
};

/** `followSkin` — высота обычной ноды по содержимому, тянется только ширина: холст NODE_WIN, превью билдера, документация. */
function NodeResize({ followSkin = false }: { followSkin?: boolean }) {
	// useViewport() подписывает на весь viewport-объект (x, y, zoom) — ре-рендер
	// на каждый пиксель pan'а. Селектор ниже подписывает только на zoom.
	const zoom = useStore((s) => s.transform[2]);
	const clamp = (num: number, min: number, max: number) => Math.min(Math.max(num, min), max);
	const size = Math.round(clamp(zoom, 0, 1) * 15);

	// На холсте высота обычной ноды = по содержимому, тянем только ширину. Класс
	// node-autoheight на ручке — признак для правила высоты в nodes/index.css.
	const nodeId = useNodeContext();
	const nodeData = useNodesData(nodeId);
	const isLoop = (nodeData?.data as any)?.executionType === 'loop';
	const widthOnly = followSkin && !isLoop;

	return (
		<NodeResizeControl
			className={widthOnly ? 'node-autoheight' : undefined}
			style={controlStyle}
			minWidth={100}
			minHeight={50}
			resizeDirection={widthOnly ? 'horizontal' : undefined}
		>
			<div
				className='absolute flex origin-bottom-right text-ws-1'
				style={{ transform: `translate(-100%, -100%)` }}
			>
				<SquareArrowOutDownRight size={size} strokeWidth={1.25} />
			</div>
		</NodeResizeControl>
	);
}

export default memo(NodeResize);
