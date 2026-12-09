// presetApi.ts — пресеты «Плейграунда» в библиотеке сайта для окна «Пресеты» (openspec/changes/
// add-preset-library, design Д1, Д4, Д5).
//
// Запросы делает Rust (`storage_presets_*`, `src-tauri/src/commands/preset_commands.rs`): токен
// программы окно не видит, получает только статус и тело ответа. Здесь — типы ответов сайта
// (`innovation-hub/lib/playground/preset-machine.ts`) и перевод отказов в понятный вид: договор
// машинного API живёт рядом с преобразованием графа (`playgroundGraph.ts`), а не в Rust.

import { commands } from '@/Utils/specta';
import type { JsonValue, PresetHttp } from '@/bindings';
import type { DescriptionLookup, PlaygroundGraph } from './playgroundGraph';
import type { NodeDescription } from '../../kit/plugin/contract';
import { PLUGIN_API_V2 } from './pluginNodeV2';

/** Библиотека, доступная токену: команда или сайт. `key` — то, что ждут остальные запросы. */
export type PresetScope = { key: string; kind: 'site' } | { key: string; kind: 'team'; teamId: string; name: string };

/** Папка пресетов — раздел «Библиотеки» с назначением «пресеты» (дерево по `parentId`). */
export interface PresetFolder {
	id: string;
	parentId: string | null;
	title: string;
	position: number;
}

export type PresetVisibility = 'owner' | 'team';

/** Пресет без графа — строка списка. */
export interface PresetMeta {
	id: string;
	name: string;
	description: string;
	folderId: string | null;
	visibility: PresetVisibility;
	ownerUserId: string | null;
	currentVersion: number;
	updatedAt: string;
	/** Пресет целиком (есть «Старт») или выделенные ноды. */
	full: boolean;
	nodeTypes: string[];
	plugins: { id: string; line: string }[];
}

export interface PresetFull extends PresetMeta {
	graph: PlaygroundGraph;
	accounts: Record<string, unknown>;
	contract: Record<string, unknown>;
}

/**
 * Почему не вышло — словами для окна:
 * - `offline` — программа не подключена к сайту или нет сети;
 * - `unsupported` — сайт без машинного API пресетов (старая версия сайта, демо-режим);
 * - `not-found` — пресета или библиотеки нет либо они не видны этому токену;
 * - `forbidden` — видимость меняют только автор и владелец команды;
 * - `invalid-account` — ноды на учётках, которых нет у команды/сайта (локальные учётки программы);
 * - `rejected` — прочий отказ сайта (проверка графа, название занято…), текст — в `message`.
 */
export type PresetProblem = 'offline' | 'unsupported' | 'not-found' | 'forbidden' | 'invalid-account' | 'rejected';
export type PresetResult<T> = { ok: true; data: T } | { ok: false; problem: PresetProblem; message: string };

const messageOf = (body: unknown): string => {
	if (typeof body === 'string') return body;
	if (body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string') return (body as { message: string }).message;
	return '';
};

const codeOf = (body: unknown): string | undefined =>
	body && typeof body === 'object' && typeof (body as { code?: unknown }).code === 'string' ? (body as { code: string }).code : undefined;

/**
 * Ответ Rust → результат. `notFoundMeans` — что значит 404 у этой ручки: у `scopes` — сайт без
 * пресетов вовсе, у остальных — нет пресета/библиотеки.
 */
export function readPresetHttp<T>(
	result: { status: 'ok'; data: PresetHttp } | { status: 'error'; error: string },
	pick: (body: any) => T | undefined,
	notFoundMeans: PresetProblem = 'not-found',
): PresetResult<T> {
	if (result.status === 'error') return { ok: false, problem: 'offline', message: String(result.error) };
	const { status, body } = result.data;
	const message = messageOf(body);
	if (status >= 200 && status < 300) {
		const data = pick(body);
		return data === undefined ? { ok: false, problem: 'rejected', message: 'Сайт ответил в неизвестном формате' } : { ok: true, data };
	}
	if (status === 404) return { ok: false, problem: notFoundMeans, message };
	if (status === 403) return { ok: false, problem: codeOf(body) === 'forbidden' ? 'forbidden' : 'not-found', message };
	if (codeOf(body) === 'invalid-account') return { ok: false, problem: 'invalid-account', message };
	return { ok: false, problem: 'rejected', message: message || `Сайт ответил ${status}` };
}

const arrayOr = <T,>(value: unknown): T[] | undefined => (Array.isArray(value) ? (value as T[]) : undefined);

/** Тело записи: обычный объект JSON (граф и учётки — данные, классов в них нет). */
const json = (value: object): JsonValue => value as unknown as JsonValue;

export async function presetScopes(): Promise<PresetResult<PresetScope[]>> {
	return readPresetHttp(await commands.storagePresetsScopes(), (body) => arrayOr<PresetScope>(body?.scopes), 'unsupported');
}

export async function presetList(scope: string): Promise<PresetResult<{ folders: PresetFolder[]; presets: PresetMeta[] }>> {
	return readPresetHttp(await commands.storagePresetsList(scope), (body) => {
		const folders = arrayOr<PresetFolder>(body?.folders);
		const presets = arrayOr<PresetMeta>(body?.presets);
		return folders && presets ? { folders, presets } : undefined;
	});
}

export async function presetGet(id: string): Promise<PresetResult<{ scope: string; preset: PresetFull }>> {
	return readPresetHttp(await commands.storagePresetsGet(id), (body) =>
		body?.preset && typeof body.preset === 'object' && body.preset.graph ? { scope: String(body.scope ?? ''), preset: body.preset as PresetFull } : undefined,
	);
}

export interface PresetCreateInput {
	scope: string;
	folderId: string | null;
	name: string;
	description: string;
	graph: PlaygroundGraph;
	accounts: Record<string, unknown>;
	visibility: PresetVisibility;
}

export async function presetCreate(input: PresetCreateInput): Promise<PresetResult<PresetMeta>> {
	return readPresetHttp(await commands.storagePresetsCreate(json(input)), (body) => body?.preset as PresetMeta | undefined);
}

export async function presetSaveVersion(id: string, graph: PlaygroundGraph, accounts: Record<string, unknown>): Promise<PresetResult<PresetMeta>> {
	return readPresetHttp(await commands.storagePresetsVersion(id, json({ graph, accounts })), (body) => body?.preset as PresetMeta | undefined);
}

export async function presetUpdate(
	id: string,
	patch: Partial<{ name: string; description: string; folderId: string | null; visibility: PresetVisibility }>,
): Promise<PresetResult<PresetMeta>> {
	return readPresetHttp(await commands.storagePresetsUpdate(id, json(patch)), (body) => body?.preset as PresetMeta | undefined);
}

/** Слова для окна по проблеме; `message` сайта добавляется, если он есть. */
export function presetProblemText(problem: PresetProblem, message: string): string {
	const base: Record<PresetProblem, string> = {
		offline: 'Нет связи с сайтом — подключите программу в «Настройки → Хранилище»',
		unsupported: 'Сайт пока не поддерживает пресеты библиотеки',
		'not-found': 'Пресет или библиотека не найдены или недоступны этому токену',
		forbidden: 'Видимость меняют только автор и владелец команды',
		'invalid-account': 'Ноды на учётках, которых нет у команды или сайта — выберите учётку сайта/команды',
		rejected: 'Сайт отклонил запрос',
	};
	return message && problem !== 'offline' ? `${base[problem]}: ${message}` : base[problem];
}

/** Дерево папок для показа: дети по `parentId`, порядок — `position`, затем название. */
export function folderTree(folders: readonly PresetFolder[]): { folder: PresetFolder; depth: number }[] {
	const byParent = new Map<string | null, PresetFolder[]>();
	const ids = new Set(folders.map((f) => f.id));
	for (const folder of folders) {
		const parent = folder.parentId && ids.has(folder.parentId) ? folder.parentId : null;
		byParent.set(parent, [...(byParent.get(parent) ?? []), folder]);
	}
	const out: { folder: PresetFolder; depth: number }[] = [];
	const seen = new Set<string>();
	const walk = (parent: string | null, depth: number) => {
		const kids = (byParent.get(parent) ?? []).slice().sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
		for (const folder of kids) {
			if (seen.has(folder.id)) continue;
			seen.add(folder.id);
			out.push({ folder, depth });
			walk(folder.id, depth + 1);
		}
	};
	walk(null, 0);
	return out;
}

/**
 * Описания установленных сборок v2 по `id@line` — для перевода графа (`playgroundGraph.ts`).
 * Источник тот же, что у палитры окна нод (`plugins:get-all-ui-nodes`, сырой `node.json` в
 * `data.node`); `node.json` не несёт id и линию — их добавляем из строки плагина.
 */
export async function loadPluginDescriptions(): Promise<DescriptionLookup> {
	type RawNode = { plugin_id?: string; plugin_version?: string; ui_type?: string | null; data?: { apiVersion?: number; node?: NodeDescription; colorType?: string } };
	const raw = ((await window.tauriAPI.invoke<RawNode[]>('plugins:get-all-ui-nodes')) ?? []) as RawNode[];
	const byKey = new Map<string, NodeDescription & { colorType?: string }>();
	for (const node of raw) {
		if (node.data?.apiVersion !== PLUGIN_API_V2 || !node.data.node || !node.plugin_id || !node.plugin_version) continue;
		byKey.set(`${node.plugin_id}@${node.plugin_version}`, {
			...node.data.node,
			id: node.plugin_id,
			line: node.plugin_version,
			colorType: node.ui_type ?? node.data.colorType ?? node.data.node.colorType,
		} as NodeDescription & { colorType?: string });
	}
	return (id, line) => byKey.get(`${id}@${line}`);
}

/** Причина в отчёте перевода — словами. */
export const REPORT_REASON_TEXT: Record<string, string> = {
	'not-v2': 'не плагин v2 — на сайт не переносится',
	'no-build': 'на этом компьютере нет сборки этой линии',
	'custom-inputs': 'именованные «+»-входы — на сайте их нет',
	'site-only': 'нода сайта — в программе её нет',
};
