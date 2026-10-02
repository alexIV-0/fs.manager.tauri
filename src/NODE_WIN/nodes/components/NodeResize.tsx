import { Box } from '@mui/material';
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

/** `followSkin` — только для холста NODE_WIN: CSS скина живёт там, в превью билдера/доках его нет. */
function NodeResize({ followSkin = false }: { followSkin?: boolean }) {
	// useViewport() подписывает на весь viewport-объект (x, y, zoom) — ре-рендер
	// на каждый пиксель pan'а. Селектор ниже подписывает только на zoom.
	const zoom = useStore((s) => s.transform[2]);
	const clamp = (num: number, min: number, max: number) => Math.min(Math.max(num, min), max);
	const size = Math.round(clamp(zoom, 0, 1) * 15);

	// На холсте высота обычной ноды = по содержимому (skinSite.css), тянем только ширину.
	const nodeId = useNodeContext();
	const nodeData = useNodesData(nodeId);
	const isLoop = (nodeData?.data as any)?.executionType === 'loop';
	const widthOnly = followSkin && !isLoop;

	return (
		<NodeResizeControl style={controlStyle} minWidth={100} minHeight={50} resizeDirection={widthOnly ? 'horizontal' : undefined}>
			<Box
				sx={{
					position: 'absolute',
					color: 'white',
					display: 'flex',
					transform: `translate(-100%, -100%)`,
					transformOrigin: 'bottom right',
				}}
			>
				<SquareArrowOutDownRight size={size} strokeWidth={1.25} />
			</Box>
		</NodeResizeControl>
	);
}

export default memo(NodeResize);
