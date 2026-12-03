import type { Property } from '@/NODE_WIN/definitions/types';
import { NodeContextProvider } from '@/NODE_WIN/hooks/useNodeContext';
import { NodeProps } from '@xyflow/react';
import { memo } from 'react';
import { Comment, GenericProperty, NodeHeader, NodeResize, NodeShell, OutputHandle } from './components';
import NodeOutdatedLine from './components/NodeOutdatedLine';
import './index.css';

function GenericNode(props: NodeProps) {
	const properties = props.data.properties as Property[];
	return (
		<NodeContextProvider nodeId={props.id}>
			<NodeShell nodeId={props.id} sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
				<NodeHeader />
				{/* Линия плагина устарела — пометка и кнопка «Обновить» (иначе ничего). */}
				<NodeOutdatedLine />
				{properties.map((property) => {
					return <GenericProperty key={property.id} property={property} />;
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
