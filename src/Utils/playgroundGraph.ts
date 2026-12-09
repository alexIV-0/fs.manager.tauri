// playgroundGraph.ts — граф окна нод ↔ граф «Плейграунда» сайта (openspec/changes/add-preset-library,
// design Д2). Пресет в «Библиотеке» сайта хранится в формате «Плейграунда»; программа переводит
// граф при записи и чтении. Чистый модуль: без сторов, IPC и React — его гоняет и проверка
// вне программы (scripts/plugin-cases/playground-graph.mjs).
//
// Переносятся только ноды плагинов v2, для линии которых есть описание (`descriptions`), и связи
// между ними. Остальное — в отчёт: ноды не v2 (`mainSearch`, `description`, `loop`, плагины v1),
// ноды без установленной сборки, ноды с именованными «+»-входами (`customInputs` — на сайте их
// нет), на обратном пути — ноды сайта без плагина («Старт», «Сохранить», «Текст», сервисы).
//
// Соответствие (сайт — innovation-hub/lib/plugins/node-manifest.ts, lib/playground/types.ts):
//   нода       программа `type` = id плагина, `data.pluginVersion` — линия  ↔ сайт `plugin:<id>` + `line`
//   поля       `controlProps.value` свойства с id поля                       ↔ `params[id]` (список, пара,
//              объект окна — строкой JSON; таймкод — числом секунд)
//   выход      `data.output.sourceProperty`                                    ↔ id первого выхода описания
//   вход поля  свойство с id поля                                              ↔ `param:<id>`
//   копии      свойства-связи между `<порт>` и `<порт>__add`                  ↔ `<порт>#copies` и `<порт>#n`
//   locks      `data.playgroundLocks` (в программе смысла нет, хранится для круга) ↔ `locks`

import type { NodeDescription, NodeField } from '../../kit/plugin/contract';
import { localText } from '../../kit/plugin/contract';
import { fieldValuesOf } from '@/PROCESSING/runPluginV2';
import { getNeededPropsFromNode } from '@/PROCESSING/utils/getNeededPropsFromNode';
import { applyParams } from '@/NODE_WIN/utils/upgradeNode';
import { linkCopy } from '@/NODE_WIN/utils/repeatCopy';
import { repeatAddId, uiNodeFromDescription } from '@/Utils/pluginNodeV2';

// ─── Граф «Плейграунда» (копия типов сайта, lib/playground/types.ts) ────────────

export type PlaygroundParam = string | number | boolean;

export interface PlaygroundNode {
	id: string;
	type: string;
	line?: string;
	position: { x: number; y: number };
	width?: number;
	height?: number;
	params: Record<string, PlaygroundParam>;
	locks: Record<string, 'open' | 'limited'>;
	disabled?: boolean;
	title?: string;
}

export interface PlaygroundEdge {
	id: string;
	source: string;
	sourceHandle: string;
	target: string;
	targetHandle: string;
}

export interface PlaygroundGraph {
	nodes: PlaygroundNode[];
	edges: PlaygroundEdge[];
}

// ─── Граф окна нод (то, что нужно модулю) ──────────────────────────────────────

export interface FlowProperty {
	id: string;
	controlType: string;
	controlProps?: Record<string, unknown>;
	isInput?: boolean;
	[key: string]: unknown;
}

export interface FlowNode {
	id: string;
	type?: string;
	position: { x: number; y: number };
	width?: number;
	height?: number;
	data: { label?: string; pluginId?: string; pluginVersion?: string; properties?: FlowProperty[]; output?: { sourceProperty?: string }; disabled?: boolean; [key: string]: unknown };
	[key: string]: unknown;
}

export interface FlowEdge {
	id: string;
	source: string;
	target: string;
	sourceHandle?: string | null;
	targetHandle?: string | null;
	[key: string]: unknown;
}

export interface FlowGraph {
	nodes: FlowNode[];
	edges: FlowEdge[];
}

/** Описания установленных сборок по `id@line` (их уже читает окно нод через resolver). */
export type DescriptionLookup = (id: string, line: string) => (NodeDescription & { colorType?: string }) | undefined;

export type ReportReason = 'not-v2' | 'no-build' | 'custom-inputs' | 'site-only';

/** Что не перенеслось: нода и почему; `fields` — поля, значение которых снято (пути машины). */
export interface GraphReport {
	nodes: { nodeId: string; title: string; reason: ReportReason }[];
	clearedFields: { nodeId: string; fieldId: string }[];
	droppedEdges: number;
}

const PARAM_PORT = 'param:';
const PLUGIN_PREFIX = 'plugin:';
const repeatParamId = (port: string) => `${port}#copies`;
const repeatHandle = (port: string, copy: number) => (copy === 1 ? port : `${port}#${copy}`);
const WIDTH_MIN = 200;
const WIDTH_MAX = 1600;

const emptyReport = (): GraphReport => ({ nodes: [], clearedFields: [], droppedEdges: 0 });

/** Путь машины в поле — абсолютный (POSIX, Windows, UNC). Такие в пресет не уходят. */
function isAbsolutePath(value: string): boolean {
	return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\');
}

/** Значение поля программы → значение графа «Плейграунда» (`graphValue` сайта). */
function toParam(field: NodeField, value: unknown): PlaygroundParam | undefined {
	if (value === undefined || value === null) return undefined;
	if (field.kind === 'window') return JSON.stringify(value && typeof value === 'object' ? value : {});
	if (field.kind === 'tags') return JSON.stringify(Array.isArray(value) ? value.map(String) : [String(value)]);
	if (field.kind === 'range') return Array.isArray(value) ? JSON.stringify(value.slice(0, 2)) : undefined;
	if (field.kind === 'saveTo') return JSON.stringify(Array.isArray(value) ? value.map(String) : [String(value)]);
	if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
	return JSON.stringify(value);
}

/** Значение графа «Плейграунда» → значение поля программы (обратно к `toParam`). */
function fromParam(field: NodeField, value: PlaygroundParam): unknown {
	if (field.kind === 'window' || field.kind === 'tags' || field.kind === 'range' || field.kind === 'saveTo') {
		if (typeof value !== 'string') return value;
		try {
			return JSON.parse(value);
		} catch {
			return field.kind === 'tags' || field.kind === 'saveTo' ? [value] : undefined;
		}
	}
	return value;
}

/** Копии повторяемых входов ноды: id копий-свойств между `<порт>` и `<порт>__add`. */
function repeatCopyIds(properties: readonly FlowProperty[], desc: NodeDescription): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const port of desc.inputs.filter((p) => p.repeat)) {
		const from = properties.findIndex((p) => p.id === port.id);
		const to = properties.findIndex((p) => p.id === repeatAddId(port.id));
		out.set(port.id, from >= 0 && to > from ? properties.slice(from + 1, to).filter((p) => p.controlType === 'link' && p.isInput).map((p) => p.id) : []);
	}
	return out;
}

const ownTitle = (desc: NodeDescription, label: unknown): string | undefined => {
	if (typeof label !== 'string' || !label.trim()) return undefined;
	const titles = [localText(desc.title, 'en'), localText(desc.title, 'ru')];
	return titles.includes(label) ? undefined : label.trim().slice(0, 80);
};

/**
 * Программа → «Плейграунд». `descriptions` — описание установленной сборки по `id@line`.
 * Значения полей — `fieldValuesOf` (тот же разбор, что при запуске), без связей.
 */
export function toPlaygroundGraph(flow: FlowGraph, descriptions: DescriptionLookup): { graph: PlaygroundGraph; report: GraphReport } {
	const report = emptyReport();
	const nodes: PlaygroundNode[] = [];
	const nodeById = new Map<string, { desc: NodeDescription; copies: Map<string, string[]>; flow: FlowNode }>();

	for (const node of flow.nodes) {
		const pluginId = node.data?.pluginId ?? node.type ?? '';
		const line = node.data?.pluginVersion;
		const title = String(node.data?.label ?? node.type ?? node.id);
		const desc = pluginId && line ? descriptions(pluginId, line) : undefined;
		if (!desc) {
			report.nodes.push({ nodeId: node.id, title, reason: node.data?.apiVersion === 2 ? 'no-build' : 'not-v2' });
			continue;
		}
		if (desc.customInputs?.length) {
			report.nodes.push({ nodeId: node.id, title, reason: 'custom-inputs' });
			continue;
		}
		const properties = node.data.properties ?? [];
		const values = fieldValuesOf(getNeededPropsFromNode(node), desc, {});
		const params: Record<string, PlaygroundParam> = {};
		for (const field of desc.fields) {
			let value: unknown = values[field.id];
			if (field.kind === 'path' && typeof value === 'string' && isAbsolutePath(value)) {
				report.clearedFields.push({ nodeId: node.id, fieldId: field.id });
				value = '';
			}
			if (field.kind === 'saveTo' && Array.isArray(value) && value.some((part) => typeof part === 'string' && isAbsolutePath(part))) {
				report.clearedFields.push({ nodeId: node.id, fieldId: field.id });
				value = undefined;
			}
			const param = toParam(field, value);
			if (param !== undefined) params[field.id] = param;
		}
		const copies = repeatCopyIds(properties, desc);
		for (const [port, ids] of copies) if (ids.length) params[repeatParamId(port)] = ids.length + 1;
		const width = typeof node.width === 'number' ? Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, node.width)) : undefined;
		const locks = (node.data.playgroundLocks && typeof node.data.playgroundLocks === 'object' ? node.data.playgroundLocks : {}) as Record<string, 'open' | 'limited'>;
		const own = ownTitle(desc, node.data.label);
		nodes.push({
			id: node.id,
			type: `${PLUGIN_PREFIX}${desc.id}`,
			line: desc.line,
			position: { x: node.position.x, y: node.position.y },
			...(width !== undefined ? { width } : {}),
			params,
			locks,
			...(node.data.disabled ? { disabled: true } : {}),
			...(own ? { title: own } : {}),
		});
		nodeById.set(node.id, { desc, copies, flow: node });
	}

	const edges: PlaygroundEdge[] = [];
	for (const edge of flow.edges) {
		const source = nodeById.get(edge.source);
		const target = nodeById.get(edge.target);
		if (!source || !target) {
			report.droppedEdges += 1;
			continue;
		}
		const output = source.desc.outputs[0];
		const targetHandle = siteTargetHandle(target.desc, target.copies, edge.targetHandle ?? '');
		if (!output || !targetHandle) {
			report.droppedEdges += 1;
			continue;
		}
		edges.push({
			id: `e-${edge.source}-${output.id}-${edge.target}-${targetHandle}`.slice(0, 256),
			source: edge.source,
			sourceHandle: output.id,
			target: edge.target,
			targetHandle,
		});
	}
	return { graph: { nodes, edges }, report };
}

function siteTargetHandle(desc: NodeDescription, copies: Map<string, string[]>, handle: string): string | null {
	if (desc.inputs.some((p) => p.id === handle)) return handle;
	const field = desc.fields.find((f) => f.id === handle);
	if (field) return field.input ? `${PARAM_PORT}${field.id}` : null;
	for (const [port, ids] of copies) {
		const index = ids.indexOf(handle);
		if (index >= 0) return repeatHandle(port, index + 2);
	}
	return null;
}

/**
 * «Плейграунд» → программа. Нода плагина с установленной сборкой линии строится из описания
 * (`uiNodeFromDescription`), значения — `applyParams`; id нод сохраняются, `locks` — в
 * `data.playgroundLocks`, чтобы обратная запись их не потеряла.
 */
export function fromPlaygroundGraph(graph: PlaygroundGraph, descriptions: DescriptionLookup): { flow: FlowGraph; report: GraphReport } {
	const report = emptyReport();
	const nodes: FlowNode[] = [];
	const built = new Map<string, { desc: NodeDescription; node: FlowNode }>();

	for (const node of graph.nodes) {
		const title = node.title ?? node.type;
		if (!node.type.startsWith(PLUGIN_PREFIX)) {
			report.nodes.push({ nodeId: node.id, title, reason: 'site-only' });
			continue;
		}
		const pluginId = node.type.slice(PLUGIN_PREFIX.length);
		const desc = node.line ? descriptions(pluginId, node.line) : undefined;
		if (!desc) {
			report.nodes.push({ nodeId: node.id, title, reason: 'no-build' });
			continue;
		}
		if (desc.customInputs?.length) {
			report.nodes.push({ nodeId: node.id, title, reason: 'custom-inputs' });
			continue;
		}
		const ui = uiNodeFromDescription(desc, { colorType: desc.colorType });
		const values: Record<string, unknown> = {};
		for (const field of desc.fields) {
			if (node.params[field.id] === undefined) continue;
			const value = fromParam(field, node.params[field.id]);
			if (value !== undefined) values[field.id] = value;
		}
		let properties = applyParams(ui.data.properties as never, values) as unknown as FlowProperty[];
		// Копии повторяемых входов: `<порт>#copies` — их число вместе с самим входом.
		for (const port of desc.inputs.filter((p) => p.repeat)) {
			const count = Math.min(12, Math.max(1, Math.round(Number(node.params[repeatParamId(port.id)] ?? 1)) || 1));
			if (count <= 1) continue;
			const add = properties.findIndex((p) => p.id === repeatAddId(port.id));
			if (add < 0) continue;
			const types = (properties.find((p) => p.id === port.id)?.acceptedTypes as string[] | undefined) ?? ['all'];
			const extra = Array.from({ length: count - 1 }, (_, i) => linkCopy(copyId(port.id, i + 2), `New Link ${i + 1}`, types) as unknown as FlowProperty);
			properties = [...properties.slice(0, add), ...extra, ...properties.slice(add)];
		}
		const flowNode: FlowNode = {
			id: node.id,
			type: ui.type,
			position: { x: node.position.x, y: node.position.y },
			width: node.width ?? ui.width,
			height: ui.height,
			data: {
				...ui.data,
				label: node.title ?? ui.data.label,
				pluginId: desc.id,
				pluginVersion: desc.line,
				properties,
				...(node.disabled ? { disabled: true } : {}),
				...(Object.keys(node.locks ?? {}).length ? { playgroundLocks: { ...node.locks } } : {}),
			},
		};
		nodes.push(flowNode);
		built.set(node.id, { desc, node: flowNode });
	}

	const edges: FlowEdge[] = [];
	for (const edge of graph.edges) {
		const source = built.get(edge.source);
		const target = built.get(edge.target);
		const sourceHandle = source?.node.data.output?.sourceProperty;
		const targetHandle = target ? programTargetHandle(target.desc, edge.targetHandle) : null;
		if (!source || !target || !sourceHandle || !targetHandle) {
			report.droppedEdges += 1;
			continue;
		}
		edges.push({ id: `xy-edge__${edge.source}${sourceHandle}-${edge.target}${targetHandle}`, source: edge.source, sourceHandle, target: edge.target, targetHandle });
	}
	return { flow: { nodes, edges }, report };
}

/** Id копии входа, восстановленной из графа «Плейграунда» (n — номер копии с 2). */
const copyId = (port: string, n: number) => `dynLink_${port}_${n}`;

function programTargetHandle(desc: NodeDescription, handle: string): string | null {
	if (handle.startsWith(PARAM_PORT)) {
		const id = handle.slice(PARAM_PORT.length);
		return desc.fields.some((f) => f.id === id && f.input) ? id : null;
	}
	if (desc.inputs.some((p) => p.id === handle)) return handle;
	const match = /^(.+)#(\d+)$/.exec(handle);
	if (match && desc.inputs.some((p) => p.id === match[1] && p.repeat)) return copyId(match[1], Number(match[2]));
	return null;
}
