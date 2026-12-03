import { complimentColor } from '@/NODE_WIN/utils/complimentColor';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { cn } from '@kit/ui/cn';
import { memo, useMemo, type HTMLAttributes } from 'react';
import { CustomNodeData } from '../definitions/types';
import { getMultiVersionPlugins } from '../definitions';

interface SideNodeProps extends HTMLAttributes<HTMLDivElement> {
	nodeData: CustomNodeData;
}

const SideNode = ({ nodeData, ...props }: SideNodeProps) => {
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const curColor = colorTypes[nodeData.colorType] || colorTypes.default;
	const textColor: string = complimentColor(curColor as string);

	const showVersion = useMemo(() => {
		if (!nodeData.pluginId || !nodeData.pluginVersion) return null;
		const multi = getMultiVersionPlugins();
		return multi.has(nodeData.pluginId) ? nodeData.pluginVersion : null;
	}, [nodeData.pluginId, nodeData.pluginVersion]);

	// Цвета — из словаря групп (colorTypes_store), поэтому инлайн-стилем.
	// `style` после `{...props}` — как прежний `sx`: переданный снаружи стиль им перекрывается.
	return (
		<div
			{...props}
			className={cn('relative h-[30px] rounded', props.draggable ? 'cursor-pointer' : 'cursor-not-allowed')}
			style={{ backgroundColor: (props.draggable ? curColor : colorTypes.default) as string }}
		>
			{showVersion && (
				<span
					className='absolute left-1.5 top-1/2 -translate-y-1/2 select-none text-[0.625rem] font-semibold leading-none opacity-35'
					style={{ color: textColor }}
				>
					{showVersion}
				</span>
			)}
			<p className='text-center text-base font-medium leading-[30px]' style={{ color: textColor }}>
				{nodeData.label}
			</p>
		</div>
	);
};

export default memo(SideNode);
