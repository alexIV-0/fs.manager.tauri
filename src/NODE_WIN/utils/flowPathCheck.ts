// flowPathCheck — асинхронная часть подсказок: существуют ли файлы и папки, на которые
// ссылаются ноды (скрипт aeProcess, workflow ComfyUI и т.п.). Синхронные правила —
// `flowValidation.ts`, показывает обе части `layout/FlowIssuesPanel.tsx`.
//
// Пути ищем по ВИДУ значения, а не по списку плагинов — так проверка сама подхватит
// любую новую ноду:
//   - `pathNavigator` — значение всегда путь (относительный к проекту или абсолютный);
//   - в остальных свойствах — строки, похожие на абсолютный путь (Custom File/Folder…).
// Вход, к которому подключено ребро, не проверяем: значение придёт по ребру в прогоне.
//
// Путь с маской (`$runName`…) до прогона не разрешить — проверяем статическую часть
// до первого сегмента с `$`. Токены опций (`#filePattern`) — не пути, пропускаем.
//
// Облачный проект: нескачанный файл на диске отсутствует, но существует в каталоге
// зеркала. Поэтому промах по диску досматриваем через `browseMirror` родителя.

import type { Edge, Node } from '@xyflow/react';
import type { CustomNodeData, Property } from '../definitions/types';
import { commands } from '@/Utils/specta';
import { browseMirror } from '@/Utils/storageSeam';
import { toAbsolutePath } from '@/Utils/projectPath';
import { isEdgeActive } from './edgeActive';
import type { FlowIssue } from './flowValidation';

export interface PathRef {
	nodeId: string;
	nodeLabel: string;
	propertyLabel: string;
	/** Абсолютный путь, который проверяем (при маске — её статический префикс). */
	path: string;
	/** Путь обрезан до маски — проверена только папка-префикс. */
	masked: boolean;
}

const isAbs = (p: string) => p.startsWith('/') || p.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(p);

function strings(v: unknown): string[] {
	if (typeof v === 'string') return [v];
	if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
	return [];
}

/** Статическая часть пути до первого сегмента с маской. `null` — проверять нечего. */
function staticPart(p: string): { path: string; masked: boolean } | null {
	if (!p.includes('$')) return { path: p, masked: false };
	const segs = p.split(/[\\/]/);
	const i = segs.findIndex((s) => s.includes('$'));
	const head = segs.slice(0, i).join('/');
	return head && head !== '' ? { path: head, masked: true } : null;
}

export function collectPathRefs(nodes: Node<CustomNodeData>[], edges: Edge[], projectPath: string): PathRef[] {
	const refs: PathRef[] = [];
	for (const n of nodes) {
		if (n.data?.disabled === true) continue;
		const props: Property[] = Array.isArray(n.data?.properties) ? n.data.properties : [];
		for (const p of props) {
			const wired = edges.some((e) => e.target === n.id && e.targetHandle === p.id && isEdgeActive(e));
			if (wired) continue;
			const cp = p.controlProps as { value?: unknown; label?: string } | undefined;
			const isNavigator = p.controlType === 'pathNavigator';
			for (const raw of strings(cp?.value)) {
				const v = raw.trim();
				if (!v || v.startsWith('#')) continue;
				if (!isNavigator && !isAbs(v)) continue;
				const part = staticPart(isNavigator ? toAbsolutePath(v, projectPath) : v);
				if (!part || !isAbs(part.path)) continue;
				refs.push({
					nodeId: n.id,
					nodeLabel: n.data?.label || n.type || n.id,
					propertyLabel: cp?.label || p.id,
					path: part.path,
					masked: part.masked,
				});
			}
		}
	}
	return refs;
}

/** Стабильная подпись набора путей: пересчитываем, только когда она поменялась. */
export const pathRefsSignature = (refs: PathRef[]) => refs.map((r) => `${r.nodeId}|${r.path}`).join('\n');

async function exists(p: string): Promise<boolean> {
	const r = await commands.pathExists(p);
	if (r.status === 'ok' && r.data) return true;
	const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
	const cut = norm.lastIndexOf('/');
	if (cut <= 0) return false;
	const listing = await browseMirror(norm.slice(0, cut));
	return !!listing?.some((i) => i.name === norm.slice(cut + 1));
}

export async function checkPathRefs(refs: PathRef[]): Promise<FlowIssue[]> {
	const unique = [...new Set(refs.map((r) => r.path))];
	const found = new Map<string, boolean>();
	await Promise.all(
		unique.map(async (p) => {
			try {
				found.set(p, await exists(p));
			} catch {
				// Не смогли спросить — не повод кричать «нет файла».
				found.set(p, true);
			}
		}),
	);
	return refs
		.filter((r) => !found.get(r.path))
		.map((r) => ({
			key: `path-missing:${r.nodeId}:${r.propertyLabel}:${r.path}`,
			code: 'path-missing' as const,
			level: 'warning' as const,
			nodeId: r.nodeId,
			message: r.masked
				? `«${r.nodeLabel}» → «${r.propertyLabel}»: нет папки ${r.path} (путь дальше с маской).`
				: `«${r.nodeLabel}» → «${r.propertyLabel}»: нет на диске ${r.path}`,
		}));
}
