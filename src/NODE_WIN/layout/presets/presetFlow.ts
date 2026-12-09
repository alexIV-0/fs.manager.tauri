// Общие действия окна «Пресеты» с графом из библиотеки или файла сайта
// (openspec/changes/add-preset-library, design Д1–Д2). Граф уже переведён в вид окна нод
// (`fromPlaygroundGraph`); здесь — как он ложится на холст.

import type { ReactFlowInstance } from '@xyflow/react';
import { nanoid } from 'nanoid';
import type { FlowGraph, GraphReport } from '@/Utils/playgroundGraph';
import { REPORT_REASON_TEXT } from '@/Utils/presetApi';

/** Служебные ноды проекта: «Применить» их не заменяет — в пресете сайта их нет вовсе. */
const PROJECT_NODES = new Set(['mainSearch', 'description']);

/**
 * «Применить»: ноды проекта (`mainSearch`, `description`) остаются, остальное заменяется
 * графом пресета. Иначе пресет из библиотеки (в нём только ноды плагинов) оставил бы проект
 * без поиска файлов.
 */
export function applyFlowKeepingProject(reactFlow: ReactFlowInstance, flow: FlowGraph) {
	const keep = reactFlow.getNodes().filter((n) => PROJECT_NODES.has(n.type ?? ''));
	const keepIds = new Set(keep.map((n) => n.id));
	reactFlow.setNodes([...keep.map((n) => ({ ...n, selected: false })), ...(flow.nodes as never[]).filter((n: { id: string }) => !keepIds.has(n.id))]);
	reactFlow.setEdges(flow.edges as never[]);
}

/** «Добавить»: ноды и связи пресета — к текущему графу, с новыми id, выделенными. */
export function addFlow(reactFlow: ReactFlowInstance, flow: FlowGraph) {
	const idMap = new Map<string, string>();
	for (const node of flow.nodes) idMap.set(node.id, `n_${nanoid(6)}`);
	const nodes = flow.nodes.map((n) => ({ ...n, id: idMap.get(n.id)!, selected: true }));
	const edges = flow.edges
		.filter((e) => idMap.has(e.source) && idMap.has(e.target))
		.map((e) => ({ ...e, id: `e_${nanoid(6)}`, source: idMap.get(e.source)!, target: idMap.get(e.target)!, selected: true }));
	reactFlow.setNodes((curr) => [...curr.map((n) => ({ ...n, selected: false })), ...(nodes as never[])]);
	reactFlow.setEdges((curr) => [...curr.map((e) => ({ ...e, selected: false })), ...(edges as never[])]);
}

export const reportIsEmpty = (report: GraphReport) => report.nodes.length === 0 && report.clearedFields.length === 0 && report.droppedEdges === 0;

/** Строки отчёта для показа: какие ноды не перенеслись и почему, какие поля очищены. */
export function reportLines(report: GraphReport): string[] {
	const lines = report.nodes.map((n) => `«${n.title}» — ${REPORT_REASON_TEXT[n.reason] ?? n.reason}`);
	for (const f of report.clearedFields) lines.push(`Поле «${f.fieldId}» ноды ${f.nodeId}: путь этого компьютера снят`);
	if (report.droppedEdges > 0) lines.push(`Связей без пары: ${report.droppedEdges}`);
	return lines;
}
