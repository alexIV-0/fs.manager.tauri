import { edgeTypes, getNodeTypes } from '@/NODE_WIN/hooks/useFlowTypes';
import { ReactFlow, SelectionMode } from '@xyflow/react';
import { useConnection, useDragAndDrop, useFlowActions } from '../hooks';
import FlowBackground from './FlowBackground';

import { useMemo, useRef } from 'react';
import { useNodeDefinitionsRevision } from '../definitions';
import { greyColor, steelColor } from '@/Store/Color/grayColor';
import { useQuickAdd } from '../hooks/useQuickAdd';
import { useCopyPaste } from '../hooks/useCopyPaste';
import QuickAddModal from './QuickAddModal';
import NodeWarningDialog from './NodeWarningDialog';
import FlowIssuesPanel from './FlowIssuesPanel';
// import { getAllNodes } from '@/NODE_WIN/definitions';

export default function NodeView() {
	const { nodes, edges, onNodesChange, onEdgesChange, onNodeDragStop, onBeforeDelete, onInit } = useFlowActions();
	const { onDragOver, onDrop } = useDragAndDrop();
	const { validateConnection, onConnect } = useConnection();
	const { open, modalPos, mode, connectTypes, addNodeToCanvas, close, openFromContextMenu, onConnectEnd } = useQuickAdd();

	// Ctrl+C / Ctrl+V для нод (с учётом вставки внутрь Loop).
	useCopyPaste();

	// ✅ ВЫЗЫВАЕМ ПОСЛЕ ТОГО, КАК КОМПОНЕНТ ОТРЕНДЕРИЛСЯ (А ЗНАЧИТ НОДЫ УЖЕ ЗАГРУЖЕНЫ)
	// После `plugins-changed` (use-plugin-catalog): типы нового плагина добавляются, чтобы
	// его ноду из палитры можно было поставить без перезапуска окна. Пропавшие типы НЕ
	// убираются: нода снятого плагина рисуется как раньше, а об отсутствии говорит
	// проверка графа — иначе React Flow подменил бы её пустой нодой по умолчанию.
	const definitionsRevision = useNodeDefinitionsRevision();
	const knownTypes = useRef<Record<string, any>>({});
	const nodeTypes = useMemo(() => {
		const next = getNodeTypes();
		const added = Object.keys(next).some((type) => knownTypes.current[type] !== next[type]);
		if (added) knownTypes.current = { ...knownTypes.current, ...next };
		return knownTypes.current;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [definitionsRevision]);

	return (
		<>
			<ReactFlow
				nodes={nodes}
				edges={edges}
				nodeTypes={nodeTypes} // теперь безопасно
				edgeTypes={edgeTypes}
				onNodesChange={onNodesChange}
				onEdgesChange={onEdgesChange}
				onNodeDragStop={onNodeDragStop}
				onBeforeDelete={onBeforeDelete}
				onDragOver={onDragOver}
				onDrop={onDrop}
				selectionMode={SelectionMode.Partial}
				selectionOnDrag={true}
				panOnDrag={[1]}
				deleteKeyCode={'Delete'}
				onConnect={onConnect}
				isValidConnection={validateConnection}
				// Правая кнопка по пустому холсту — меню всех нод по группам (как Tab).
				onPaneContextMenu={openFromContextMenu}
				// Связь с выхода, отпущенная в пустоту, — то же меню, только подходящие ноды.
				onConnectEnd={onConnectEnd}
				onInit={onInit}
				onlyRenderVisibleElements
				proOptions={{ hideAttribution: true }}
				// onClick={() => {

				// }}
				// style={{
				// 	backgroundColor: greyColor(17),
				// }}
				minZoom={0.1}
				maxZoom={3}
			>
				<FlowBackground />
				<FlowIssuesPanel />
			</ReactFlow>
			<QuickAddModal open={open} position={modalPos} mode={mode} connectTypes={connectTypes} onClose={close} onAddNode={addNodeToCanvas} />
			{/* Одна на весь редактор: отказы вставки говорят через неё, а не в консоль. */}
			<NodeWarningDialog />
		</>
	);
}
