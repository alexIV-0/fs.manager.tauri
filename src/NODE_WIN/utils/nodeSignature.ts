// Подпись ноды для запомненного результата тестового запуска.
//
// Подпись = настройки ноды + версия плагина + подписи нод на её входах (по активным
// рёбрам, сквозь spy) + для mainSearch — путь взятого файла. Поменяли что-то выше по
// цепочке — меняется подпись всех нод ниже, и их результат перестаёт быть «свежим».
// Считается одинаково в редакторе (значок на ноде) и в `runNodeTest` (что пересчитывать).

import { PREVIEW_TYPE } from './previewNode';

type AnyNode = { id: string; type?: string; data?: any };
type AnyEdge = { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; data?: any };

const MAIN_SEARCH = 'mainsearch';

function fnv1a(str: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < str.length; i++) {
		h ^= str.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

function ownPart(node: AnyNode): string {
	const props = Array.isArray(node.data?.properties) ? node.data.properties : [];
	return JSON.stringify([
		node.type,
		node.data?.pluginVersion ?? '',
		props.map((p: any) => [p.id, p.controlProps?.label ?? '', p.controlProps?.value ?? null]),
	]);
}

/** Подписи всех нод графа. `sourceItem` — путь файла, взятого из IN. */
export function computeSignatures(nodes: AnyNode[], edges: AnyEdge[], sourceItem: string): Map<string, string> {
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const active = edges.filter((e) => e.data?.active !== false && byId.get(e.target)?.type !== PREVIEW_TYPE);
	const memo = new Map<string, string>();
	const visiting = new Set<string>();

	const sig = (id: string): string => {
		const cached = memo.get(id);
		if (cached) return cached;
		const node = byId.get(id);
		if (!node || visiting.has(id)) return 'x';
		visiting.add(id);
		const inputs = active
			.filter((e) => e.target === id)
			.map((e) => `${e.targetHandle ?? ''}<${e.sourceHandle ?? ''}:${sig(e.source)}`)
			.sort();
		const extra = id.toLowerCase() === MAIN_SEARCH ? sourceItem : '';
		const out = fnv1a(ownPart(node) + '|' + inputs.join(',') + '|' + extra);
		visiting.delete(id);
		memo.set(id, out);
		return out;
	};

	for (const n of nodes) sig(n.id);
	return memo;
}
