// Нода «Preview» только показывает результат той ноды, к которой подключена.
// В обработке не участвует: движок, валидация флоу и правило финальности
// её и рёбра в неё не видят (ideasAndTest/NODE_PREVIEW_AND_SINGLE_RUN_PLAN.md).

export const PREVIEW_TYPE = 'preview';

type AnyNode = { id: string; type?: string };
type AnyEdge = { source: string; target: string };

/** Граф без preview-нод и рёбер в них — то, что видят движок и валидация. */
export function stripPreviewNodes<N extends AnyNode, E extends AnyEdge>(nodes: N[], edges: E[]): { nodes: N[]; edges: E[] } {
	const previewIds = new Set(nodes.filter((n) => n.type === PREVIEW_TYPE).map((n) => n.id));
	if (previewIds.size === 0) return { nodes, edges };
	return {
		nodes: nodes.filter((n) => !previewIds.has(n.id)),
		edges: edges.filter((e) => !previewIds.has(e.target) && !previewIds.has(e.source)),
	};
}

/** Spy не исполняется и выхода не шлёт — идём вверх по цепочке spy до реальной ноды. */
export function resolveSpySourceId(
	sourceId: string,
	getNode: (id: string) => { type?: string } | undefined,
	edges: Array<{ source: string; target: string; targetHandle?: string | null }>,
): string {
	const seen = new Set<string>();
	let id = sourceId;
	while (getNode(id)?.type === 'spy' && !seen.has(id)) {
		seen.add(id);
		const e = edges.find((x) => x.target === id && x.targetHandle === 'in');
		if (!e) break;
		id = e.source;
	}
	return id;
}
