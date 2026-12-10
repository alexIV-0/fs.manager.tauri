import { CustomNode, Property } from '@/NODE_WIN/definitions/types';
import { isEdgeActive } from '@/NODE_WIN/utils/edgeActive';
import { afterFlowCommit } from '@/NODE_WIN/utils/afterFlowCommit';
import type { Connection, Edge } from '@xyflow/react';
import { addEdge, useReactFlow } from '@xyflow/react';
import { useCallback } from 'react';
import { useCascadeValidation } from './useCascadeValidation';
import { PREVIEW_TYPE } from '@/NODE_WIN/utils/previewNode';
import { acceptsTypes, outputTypesOf } from '@/NODE_WIN/utils/selectedTypeOf';

// Хелпер: новые edges создаются всегда активными.
function withActive(connection: Connection): Connection & { data: { active: true } } {
	return { ...connection, data: { active: true } } as any;
}

// Хэндлеры Loop ноды — не описаны в data.properties, обрабатываем отдельно
const LOOP_HANDLES = new Set(['loopInput', 'inputInLoop', 'outputInLoop', 'loopResult']);

function isLoopNode(node: CustomNode): boolean {
	return node.data?.executionType === 'loop';
}

function isSpyNode(node: CustomNode): boolean {
	return node.type === 'spy';
}

function isPreviewNode(node: CustomNode): boolean {
	return node.type === PREVIEW_TYPE;
}

export const useConnection = () => {
	const reactFlow = useReactFlow();
	const { handleEdgeAdd } = useCascadeValidation();

	const onConnect = useCallback(
		(connection: Connection) => {
			const targetNode = reactFlow.getNode(connection.target) as CustomNode;
			const sourceNode = reactFlow.getNode(connection.source) as CustomNode;

			if (!targetNode || !sourceNode) return;

			// Если один из участников — Loop нода, пропускаем проверку properties
			// и сразу добавляем edge (валидация типов для loop хэндлеров не нужна)
			const targetIsLoop = isLoopNode(targetNode) && LOOP_HANDLES.has(connection.targetHandle ?? '');
			const sourceIsLoop = isLoopNode(sourceNode) && LOOP_HANDLES.has(connection.sourceHandle ?? '');

			if (targetIsLoop || sourceIsLoop) {
				reactFlow.setEdges((edges) => addEdge(withActive(connection), edges));

				// Каскад с connection.target покрывает оба случая:
				//  • targetIsLoop (loopInput/outputInLoop) → target = Loop-нода: пересчитываем
				//    её computedOutput/isValid и пробрасываем тип в тело и наружу.
				//  • sourceIsLoop (inputInLoop → первая нода тела) → target = дочерняя нода.
				if (connection.target) {
					afterFlowCommit(() => handleEdgeAdd(connection.target!));
				}
				return;
			}

			// Preview принимает любой выход и ни на что не влияет — каскад не нужен.
			if (isPreviewNode(targetNode)) {
				reactFlow.setEdges((edges) => addEdge(withActive(connection), edges));
				return;
			}
			if (isPreviewNode(sourceNode)) return;

			// Spy-нода не имеет properties — пропускаем стандартную проверку и
			// добавляем edge напрямую. Тип пробрасывается через cascade validation.
			if (isSpyNode(targetNode) || isSpyNode(sourceNode)) {
				reactFlow.setEdges((edges) => addEdge(withActive(connection), edges));
				afterFlowCommit(() => {
					if (connection.target) handleEdgeAdd(connection.target);
				});
				return;
			}

			// Стандартная проверка для обычных нод
			const targetProperty = targetNode.data.properties.find((p: Property) => p.id === connection.targetHandle);
			const sourceProperty = sourceNode.data.properties.find((p: Property) => p.id === connection.sourceHandle);

			if (!targetProperty || !sourceProperty) return;

			reactFlow.setEdges((edges) => addEdge(withActive(connection), edges));

			afterFlowCommit(() => handleEdgeAdd(connection.target));
		},
		[handleEdgeAdd, reactFlow],
	);

	const validateConnection = useCallback(
		(connection: Connection | Edge) => {
			const targetNode = reactFlow.getNode(connection.target) as CustomNode;
			const sourceNode = reactFlow.getNode(connection.source) as CustomNode;

			if (!targetNode || !sourceNode) return false;

			// Слот target-хендлера занят активным коннектором — отклоняем.
			// Inactive (от выключенных нод) не блокируют слот — можно подменить источник.
			const existingActive = reactFlow.getEdges().some((e) =>
				e.target === connection.target &&
				e.targetHandle === connection.targetHandle &&
				isEdgeActive(e)
			);
			if (existingActive) return false;

			// Preview: любой выход → её 'in'; выхода у неё нет. Цикла она замкнуть не может.
			if (isPreviewNode(sourceNode)) return false;
			if (isPreviewNode(targetNode)) return connection.targetHandle === 'in';

			// Если один из участников — Loop нода с loop хэндлером — разрешаем.
			//
			// ВАЖНО: проверять на цикл эти рёбра нельзя. Loop-нода соединяется со своими
			// детьми в обе стороны (`inputInLoop` → первый ребёнок, последний ребёнок →
			// `outputInLoop`), то есть по рёбрам L→…→L замкнуто ЗАКОННО. Сборка очереди
			// этого не видит, потому что Kahn там работает только по нодам одного уровня
			// (у детей есть parentId, и такие рёбра из графа верхнего уровня исключены).
			const targetIsLoop = isLoopNode(targetNode) && LOOP_HANDLES.has(connection.targetHandle ?? '');
			const sourceIsLoop = isLoopNode(sourceNode) && LOOP_HANDLES.has(connection.sourceHandle ?? '');

			if (targetIsLoop || sourceIsLoop) return true;

			// ── Цикл ────────────────────────────────────────────────────────
			// Замыкать цикл нельзя: в очереди исполнения узел, входящий в цикл, не
			// доходит до нулевой входящей степени и просто выпадает — граф исполнялся
			// частично и МОЛЧА. Проверяем только рёбра ОДНОГО уровня (тот же parentId),
			// ровно как их видит сборщик очереди, и только активные — выключенные в
			// исполнение не попадают.
			if ((sourceNode.parentId ?? null) === (targetNode.parentId ?? null)) {
				const level = sourceNode.parentId ?? null;
				const edges = reactFlow.getEdges().filter((e) => {
					if (!isEdgeActive(e)) return false;
					const s = reactFlow.getNode(e.source);
					const t = reactFlow.getNode(e.target);
					return (s?.parentId ?? null) === level && (t?.parentId ?? null) === level;
				});

				// Есть ли путь target → … → source? Если есть, новое ребро source→target
				// его замкнёт.
				const seen = new Set<string>();
				const stack = [connection.target];
				while (stack.length) {
					const id = stack.pop()!;
					if (id === connection.source) return false;
					if (seen.has(id)) continue;
					seen.add(id);
					for (const e of edges) if (e.source === id) stack.push(e.target);
				}
			}

			// ── SPY как target: принимает любой тип на 'in' ──────────────────
			if (isSpyNode(targetNode) && connection.targetHandle === 'in') return true;

			// ── SPY как source ('out'): проверяем тип downstream-цели против
			// computedOutput.out у spy (он зеркалит upstream-тип). Если spy ещё
			// не получил вход — разрешаем (тип проверится после cascade).
			if (isSpyNode(sourceNode) && connection.sourceHandle === 'out') {
				const targetProperty = targetNode.data.properties.find((p: Property) => p.id === connection.targetHandle);
				if (!targetProperty?.acceptedTypes) return true;
				if (targetProperty.acceptedTypes.includes('all')) return true;
				const co = sourceNode.data.computedOutput as Record<string, { value: any; type: string; types?: string[] }> | null;
				// Ещё не определился — разрешаем; несколько типов — вход должен принимать каждый.
				return acceptsTypes(targetProperty.acceptedTypes, outputTypesOf(co?.['out']));
			}

			// Стандартная валидация для обычных нод
			const targetProperty = targetNode.data.properties.find((p: Property) => p.id === connection.targetHandle);
			const sourceProperty = sourceNode.data.properties.find((p: Property) => p.id === connection.sourceHandle);

			if (!targetProperty || !sourceProperty) return false;

			if (!targetProperty.acceptedTypes) return true;

			// ✅ если acceptedTypes содержит "all" — разрешаем любое соединение
			if (targetProperty.acceptedTypes.includes('all')) return true;

			// Проверяем реальный тип из computedOutput
			// Выход нескольких типов (mergeToArray: video + audio) вход принимает, только если
			// у него есть каждый из них. Тип не определён (computedOutput = null или тип ещё не
			// вычислен) — разрешаем: проверка будет в каскадной валидации после соединения.
			const sourceOutput = sourceNode.data.computedOutput as Record<string, { value: any; type: string; types?: string[] }> | null;
			const sourceHandle = connection.sourceHandle as string;
			return acceptsTypes(targetProperty.acceptedTypes, outputTypesOf(sourceOutput?.[sourceHandle]));
		},
		[reactFlow],
	);

	return { onConnect, validateConnection };
};
