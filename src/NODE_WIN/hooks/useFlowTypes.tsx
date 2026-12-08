// useFlowTypes.ts
import GenericEdge from '@/NODE_WIN/edges/CustomEdge';
import { isNodeDefinitionsInitialized, getNodeDefinitions } from '../definitions';
import GenericNode from '../nodes/GenericNode';
import SpyNode from '../nodes/SpyNode';
import PreviewNode from '../nodes/PreviewNode';
import { legacyTypesToRegister } from '../utils/legacyNodeTypes';

export const edgeTypes = {
	default: GenericEdge,
};

// Кастомные рендереры по type. Для всего остального — GenericNode.
const CUSTOM_NODE_RENDERERS: Record<string, any> = {
	spy: SpyNode,
	preview: PreviewNode,
};

// Функция, которая ВСЕГДА берет актуальные ноды
export function getNodeTypes() {
	// Проверяем, инициализированы ли ноды
	if (!isNodeDefinitionsInitialized()) {
		// console.log('[nodeTypes] Node definitions not ready yet, returning empty');
		return {};
	}

	const nodes = getNodeDefinitions();
	// console.log('[nodeTypes] Building nodeTypes from', nodes.length, 'nodes');

	const types = nodes.reduce(
		(acc, node) => {
			if (node.type) {
				acc[node.type] = CUSTOM_NODE_RENDERERS[node.type] ?? GenericNode;
			}
			return acc;
		},
		{} as Record<string, any>,
	);
	// Старый тип v1 (`copyItem` у `copyFile` 0.1), чьей линии нет, а новая линия плагина
	// стоит: нода рисуется обычной нодой с пометкой «Устаревшая версия» и «Обновить»,
	// а не пустой нодой React Flow (utils/legacyNodeTypes.ts).
	for (const type of legacyTypesToRegister(nodes as { type?: string; pluginId?: string }[])) {
		types[type] = GenericNode;
	}
	return types;
}
