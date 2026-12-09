// presetFile.ts — файл пресета `yuver-preset` v1 (openspec/changes/add-preset-library, design Д6).
//
// Договор с сайтом: innovation-hub/lib/playground/preset-file.ts и docs/PLAYGROUND_PRESET_FILE.md.
// Формат меняется в обоих местах одним изменением, с новой `version`. Здесь — та же логика без
// zod (в программе его нет): поля проверяются вручную по тем же пределам, что `graphSchema`.
//
// В файле нет учёток и ссылок на данные команды: у «Карточки библиотеки» снимаются section/card/
// cardTitle, у «Старта» — source. Пути машины программа снимает раньше, при переводе графа
// (`toPlaygroundGraph`, отчёт `clearedFields`).

import type { PlaygroundEdge, PlaygroundGraph, PlaygroundNode, PlaygroundParam } from './playgroundGraph';

export const PRESET_FILE_FORMAT = 'yuver-preset';
export const PRESET_FILE_VERSION = 1;
export const PRESET_FILE_SUFFIX = '.yuver-preset.json';
export const PRESET_FILE_MAX_BYTES = 2 * 1024 * 1024;

export type PresetFilePlugin = { id: string; line: string };

export interface PresetFile {
	format: typeof PRESET_FILE_FORMAT;
	version: typeof PRESET_FILE_VERSION;
	name: string;
	description: string;
	graph: PlaygroundGraph;
	plugins: PresetFilePlugin[];
	exportedAt: string;
}

const LIBRARY_CARD_NODE = 'library-card';
const START_NODE = 'start';
const TEAM_REFS: Record<string, Record<string, string>> = {
	[LIBRARY_CARD_NODE]: { section: '', card: '', cardTitle: '' },
	[START_NODE]: { source: '' },
};

export function presetPlugins(graph: PlaygroundGraph): PresetFilePlugin[] {
	const seen = new Map<string, PresetFilePlugin>();
	for (const node of graph.nodes) {
		if (!node.type.startsWith('plugin:') || !node.line) continue;
		const id = node.type.slice('plugin:'.length);
		seen.set(`${id}@${node.line}`, { id, line: node.line });
	}
	return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id) || a.line.localeCompare(b.line));
}

export function stripTeamRefs(graph: PlaygroundGraph): { graph: PlaygroundGraph; stripped: string[] } {
	const stripped: string[] = [];
	const nodes = graph.nodes.map((node) => {
		const params = { ...node.params };
		const refs = TEAM_REFS[node.type];
		if (refs) {
			let changed = false;
			for (const [key, empty] of Object.entries(refs)) {
				if (params[key] !== undefined && params[key] !== empty) {
					params[key] = empty;
					changed = true;
				}
			}
			if (changed) stripped.push(node.id);
		}
		return { ...node, params, locks: { ...node.locks }, position: { ...node.position } };
	});
	return { graph: { nodes, edges: graph.edges.map((edge) => ({ ...edge })) }, stripped };
}

export function buildPresetFile(preset: { name: string; description: string; graph: PlaygroundGraph }, now = new Date()): PresetFile {
	const { graph } = stripTeamRefs(preset.graph);
	return {
		format: PRESET_FILE_FORMAT,
		version: PRESET_FILE_VERSION,
		name: preset.name,
		description: preset.description,
		graph,
		plugins: presetPlugins(graph),
		exportedAt: now.toISOString(),
	};
}

export function presetFileName(name: string): string {
	const safe =
		name
			.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 100) || 'preset';
	return `${safe}${PRESET_FILE_SUFFIX}`;
}

export type PresetFileProblem = 'not-json' | 'not-preset' | 'newer-version' | 'bad-graph';
export type ParsedPresetFile = { ok: true; file: PresetFile; stripped: string[] } | { ok: false; problem: PresetFileProblem };

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isId = (v: unknown, max = 64) => typeof v === 'string' && v.length >= 1 && v.length <= max;
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Граф — те же пределы, что `graphSchema` сайта (lib/playground/types.ts). */
function readGraph(value: unknown): PlaygroundGraph | null {
	if (!isObject(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) return null;
	if (value.nodes.length > 500 || value.edges.length > 2000) return null;
	const nodes: PlaygroundNode[] = [];
	for (const raw of value.nodes) {
		if (!isObject(raw) || !isId(raw.id) || !isId(raw.type)) return null;
		if (raw.line !== undefined && !isId(raw.line, 32)) return null;
		if (!isObject(raw.position) || !isNum(raw.position.x) || !isNum(raw.position.y)) return null;
		if (raw.width !== undefined && !(isNum(raw.width) && (raw.width as number) >= 200 && (raw.width as number) <= 1600)) return null;
		if (raw.height !== undefined && !(isNum(raw.height) && (raw.height as number) >= 80 && (raw.height as number) <= 3000)) return null;
		const params: Record<string, PlaygroundParam> = {};
		if (raw.params !== undefined) {
			if (!isObject(raw.params)) return null;
			for (const [key, v] of Object.entries(raw.params)) {
				if (typeof v === 'string' ? v.length > 20000 : !(isNum(v) || typeof v === 'boolean')) return null;
				params[key] = v as PlaygroundParam;
			}
		}
		const locks: Record<string, 'open' | 'limited'> = {};
		if (raw.locks !== undefined) {
			if (!isObject(raw.locks)) return null;
			for (const [key, v] of Object.entries(raw.locks)) {
				if (v !== 'open' && v !== 'limited') return null;
				locks[key] = v;
			}
		}
		const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 80).trim() || undefined : undefined;
		nodes.push({
			id: raw.id as string,
			type: raw.type as string,
			...(raw.line !== undefined ? { line: raw.line as string } : {}),
			position: { x: raw.position.x as number, y: raw.position.y as number },
			...(raw.width !== undefined ? { width: raw.width as number } : {}),
			...(raw.height !== undefined ? { height: raw.height as number } : {}),
			params,
			locks,
			...(raw.disabled !== undefined ? { disabled: Boolean(raw.disabled) } : {}),
			...(title ? { title } : {}),
		});
	}
	const edges: PlaygroundEdge[] = [];
	for (const raw of value.edges) {
		if (!isObject(raw) || !isId(raw.id, 256) || !isId(raw.source) || !isId(raw.sourceHandle) || !isId(raw.target) || !isId(raw.targetHandle)) return null;
		edges.push({ id: raw.id as string, source: raw.source as string, sourceHandle: raw.sourceHandle as string, target: raw.target as string, targetHandle: raw.targetHandle as string });
	}
	return { nodes, edges };
}

/** Разбор файла: формат, версия, граф; ссылки на данные команды снимаются (`stripped`). */
export function parsePresetFile(input: unknown): ParsedPresetFile {
	let value = input;
	if (typeof input === 'string') {
		try {
			value = JSON.parse(input);
		} catch {
			return { ok: false, problem: 'not-json' };
		}
	}
	if (!isObject(value) || value.format !== PRESET_FILE_FORMAT) return { ok: false, problem: 'not-preset' };
	if (typeof value.version === 'number' && value.version > PRESET_FILE_VERSION) return { ok: false, problem: 'newer-version' };
	const graph = readGraph(value.graph);
	if (!graph) return { ok: false, problem: 'bad-graph' };
	const name = typeof value.name === 'string' ? value.name.trim() : '';
	const description = value.description === undefined ? '' : value.description;
	if (value.version !== PRESET_FILE_VERSION || !name || name.length > 120 || typeof description !== 'string' || description.length > 2000) {
		return { ok: false, problem: 'not-preset' };
	}
	const { graph: clean, stripped } = stripTeamRefs(graph);
	return {
		ok: true,
		file: {
			format: PRESET_FILE_FORMAT,
			version: PRESET_FILE_VERSION,
			name,
			description,
			graph: clean,
			plugins: presetPlugins(clean),
			exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt.slice(0, 64) : '',
		},
		stripped,
	};
}
