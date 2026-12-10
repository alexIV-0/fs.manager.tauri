// Связи, которые стали недопустимы, потому что у ноды СМЕНИЛСЯ тип выхода.
//
// Связь проверяется при соединении (`validateConnection`), но тип выхода может поменяться
// потом: человек выбрал другие «Виды файлов» у mergeToArray, другой «Что искать» у
// getFileFromFolder, другой формат у конвертации. Раньше связь оставалась, и вход получал
// файлы, которых не принимает. Теперь такие связи снимаются с сообщением.
//
// Только при СМЕНЕ типа: старый тип известен, новый известен и другой. Связи, которые уже
// лежат в графе с несовпадающим типом и тип которых не менялся, не трогаем — открытие
// старого графа и правки в стороне от них ничего не снимают. Неизвестный тип (нода ещё
// не валидна) — не повод снимать: проверка будет, когда тип появится и сменится.

import type { Edge } from '@xyflow/react';
import { acceptsTypes, outputTypesOf, type OutputTypeInfo } from './selectedTypeOf';
import { PREVIEW_TYPE } from './previewNode';

const LOOP_HANDLES: ReadonlySet<string> = new Set(['loopInput', 'inputInLoop', 'outputInLoop', 'loopResult']);

type NodeLike = {
	id: string;
	type?: string;
	data?: {
		label?: unknown;
		executionType?: unknown;
		properties?: { id: string; acceptedTypes?: string[]; controlProps?: { label?: string } }[];
	};
};
type OutputMap = Record<string, OutputTypeInfo> | null | undefined;

export interface TypeBrokenEdge {
	edge: Edge;
	/** Новые типы выхода. */
	types: string[];
	/** Те из них, которых нет у входа. */
	missing: string[];
}

function sameTypes(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((t) => b.includes(t));
}

/** Исходящие связи `nodeId`, которые новый тип выхода делает недопустимыми. */
export function edgesBrokenByTypeChange(
	nodeId: string,
	before: OutputMap,
	after: OutputMap,
	edges: readonly Edge[],
	nodeById: (id: string) => NodeLike | undefined,
): TypeBrokenEdge[] {
	const broken: TypeBrokenEdge[] = [];
	for (const edge of edges) {
		if (edge.source !== nodeId) continue;
		const handle = edge.sourceHandle ?? '';
		if (LOOP_HANDLES.has(handle) || LOOP_HANDLES.has(edge.targetHandle ?? '')) continue;
		const oldTypes = outputTypesOf(before?.[handle]);
		const newTypes = outputTypesOf(after?.[handle]);
		if (oldTypes.length === 0 || newTypes.length === 0 || sameTypes(oldTypes, newTypes)) continue;

		const target = nodeById(edge.target);
		if (!target) continue;
		// Spy принимает что угодно (и передаёт дальше — там проверится уже его выход), Preview — тоже.
		if (target.type === 'spy' || target.type === PREVIEW_TYPE) continue;
		if (target.data?.executionType === 'loop') continue;
		const prop = target.data?.properties?.find((p) => p.id === edge.targetHandle);
		if (!prop) continue;
		if (acceptsTypes(prop.acceptedTypes, newTypes)) continue;
		broken.push({ edge, types: newTypes, missing: newTypes.filter((t) => !prop.acceptedTypes?.includes(t)) });
	}
	return broken;
}

/** Сообщение — по строке на связь: «Merge 2 Array» → «Overlay», вход «FG»: не принимает audio. */
export function describeTypeBrokenEdges(broken: readonly TypeBrokenEdge[], nodeById: (id: string) => NodeLike | undefined): string {
	const nodeLabel = (id: string) => {
		const label = nodeById(id)?.data?.label;
		return `«${typeof label === 'string' && label ? label : id}»`;
	};
	const inputLabel = (nodeId: string, propId: string | null | undefined) =>
		nodeById(nodeId)?.data?.properties?.find((p) => p.id === propId)?.controlProps?.label || propId || '?';
	return broken
		.map(({ edge, missing }) => `• ${nodeLabel(edge.source)} → ${nodeLabel(edge.target)}, вход «${inputLabel(edge.target, edge.targetHandle)}»: не принимает ${missing.join(', ')}`)
		.join('\n');
}
