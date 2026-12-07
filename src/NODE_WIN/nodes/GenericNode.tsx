import type { Property } from '@/NODE_WIN/definitions/types';
import { NodeContextProvider } from '@/NODE_WIN/hooks/useNodeContext';
import { inlineLayout } from '@/Utils/pluginNodeV2';
import { NodeProps } from '@xyflow/react';
import { memo, useMemo } from 'react';
import { Comment, GenericProperty, NodeHeader, NodeResize, NodeShell, OutputHandle } from './components';
import NodeOutdatedLine from './components/NodeOutdatedLine';
import './index.css';

function GenericNode(props: NodeProps) {
	const properties = props.data.properties as Property[];
	// Поле в строке другого (`inlineBefore`, плагины v2) рисуется вместе с ним, а не своей строкой.
	const { rows, inlineOf } = useMemo(() => inlineLayout(properties), [properties]);
	return (
		<NodeContextProvider nodeId={props.id}>
			<NodeShell nodeId={props.id} sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
				<NodeHeader />
				{/* Линия плагина устарела — пометка и кнопка «Обновить» (иначе ничего). */}
				<NodeOutdatedLine />
				{rows.map((property) => {
					return <GenericProperty key={property.id} property={property} inline={inlineOf.get(property.id)} />;
				})}
				<Comment />
				<div className='nodrag output-handlers'>
					<OutputHandle />
				</div>
				<NodeResize followSkin />
			</NodeShell>
		</NodeContextProvider>
	);
}

export default memo(GenericNode);
