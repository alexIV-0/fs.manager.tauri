import { CustomNode } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { complimentColor } from '@/NODE_WIN/utils/complimentColor';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { useEditableField } from '@/hooks/useEditableField';
import { Input } from '@kit/ui/input';
import { useNodesData, useReactFlow } from '@xyflow/react';

export const NodeName = () => {
	const nodeId = useNodeContext();
	const node = useNodesData(nodeId) as CustomNode;
	const { updateNode } = useReactFlow();
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const curColor = colorTypes[node.data.colorType] || colorTypes.default;
	const textColor = complimentColor(curColor as string);

	const { isEditing, startEditing, inputProps } = useEditableField({
		initialValue: node.data.label,
		onSave: (newLabel) => {
			updateNode(nodeId, (n) => ({ ...n, data: { ...n.data, label: newLabel } }));
		},
	});

	return isEditing ? (
		<Input
			{...inputProps}
			className='nodrag h-auto min-w-0 flex-1 p-0 text-[1.3rem] font-medium md:text-[1.3rem]'
			// Линия снизу и текст — цветом, контрастным к шапке.
			style={{ color: textColor, borderBottomColor: textColor }}
		/>
	) : (
		<span
			onDoubleClick={(e) => {
				e.stopPropagation();
				e.preventDefault();
				startEditing();
			}}
			className='cursor-text text-[1.3rem] font-semibold'
			style={{ color: textColor }}
		>
			{node.data.label}
		</span>
	);
};
