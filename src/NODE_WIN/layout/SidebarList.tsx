import { complimentColor } from '@/NODE_WIN/utils/complimentColor';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { cn } from '@kit/ui/cn';
import { memo, useMemo, type HTMLAttributes } from 'react';
import { CustomNodeData } from '../definitions/types';
import { getMultiVersionPlugins } from '../definitions';
import { usePluginBuild, usePluginBuilds_store } from '@/Store/Node/usePluginBuilds_store';
import { buildTitle } from '@/Utils/pluginBuildText';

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

	// Сборка, на которой нода выполнится (use-plugin-catalog, 5.6): номер и источник — в
	// подсказке, ручная сборка — заметной меткой: она перекрывает каталог, пока её не снимут.
	const build = usePluginBuild(nodeData.pluginId, nodeData.pluginVersion);
	const currentSet = usePluginBuilds_store((s) => s.currentSet);
	const starterSet = usePluginBuilds_store((s) => s.starterSet);
	const title = build ? `${nodeData.label} — ${buildTitle(build, { currentSet, starterSet })}` : undefined;
	const manual = build?.source === 'manual';

	// Цвета — из словаря групп (colorTypes_store), поэтому инлайн-стилем.
	// `style` после `{...props}` — как прежний `sx`: переданный снаружи стиль им перекрывается.
	return (
		<div
			title={title}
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
			{manual && (
				<span
					className='absolute right-1.5 top-1/2 -translate-y-1/2 select-none rounded-sm border px-1 py-px text-[0.5625rem] font-semibold leading-none opacity-80'
					style={{ color: textColor, borderColor: textColor }}
				>
					вручную
				</span>
			)}
		</div>
	);
};

export default memo(SideNode);
