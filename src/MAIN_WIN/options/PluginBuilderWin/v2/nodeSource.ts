// Обмен с node-скриптом `plugins-dev/_packScripts/node-source.mjs` через команду `plugin_node_source`
// (протокол — openspec/changes/add-v2-plugin-builder/design.md, §1) и загрузка плагина v2.
//
// Ответ скрипта — одна строка JSON в stdout (берём последнюю непустую). Ожидаемый отказ —
// `{ ok: false, errors }`; `success: false` — скрипт упал, тогда показываем error/stderr.

import { joinPath } from '@/Utils/joinPath';
import { commands, unwrap } from '@/Utils/specta';
import type { NodeBody, V2Manifest, V2Plugin } from './model';

type Refusal = { ok: false; errors: string[] };

async function callNodeSource<T extends { ok: true }>(pluginId: string, action: 'read' | 'write' | 'create', payload: unknown): Promise<T | Refusal> {
	const res = unwrap(await commands.pluginNodeSource(pluginId, action, payload === undefined ? null : JSON.stringify(payload)));
	const line = res.stdout
		.split(/\r?\n/)
		.map((s) => s.trim())
		.filter(Boolean)
		.pop();
	let parsed: unknown = undefined;
	if (line) {
		try {
			parsed = JSON.parse(line);
		} catch {
			/* не JSON — ниже ошибка */
		}
	}
	const refusal = asRefusal(parsed);
	if (!res.success) {
		// Скрипт упал; если он всё же успел ответить отказом — покажем его.
		if (refusal) return refusal;
		throw new Error(`node-source ${action}: ${res.error || res.stderr.trim() || 'скрипт упал без сообщения'}`);
	}
	if (parsed && typeof parsed === 'object' && (parsed as { ok?: unknown }).ok === true) return parsed as T;
	if (refusal) return refusal;
	throw new Error(`node-source ${action}: непонятный ответ${line ? `: ${line.slice(0, 300)}` : ' (stdout пуст)'}${res.stderr.trim() ? `\n${res.stderr.trim()}` : ''}`);
}

/** Ответ-отказ `{ ok: false, errors }` (errors приводятся к строкам) или null. */
function asRefusal(v: unknown): Refusal | null {
	if (!v || typeof v !== 'object' || (v as { ok?: unknown }).ok !== false) return null;
	const errors = (v as { errors?: unknown }).errors;
	return { ok: false, errors: Array.isArray(errors) && errors.length ? errors.map(String) : ['отказ без описания'] };
}

export function refusalText(r: Refusal): string {
	return r.errors.join('; ');
}

/** `read`: описание из выполненного node.ts, закрытые пути и есть ли upgrade. */
export async function readNodeSource(pluginId: string) {
	return callNodeSource<{ ok: true; manifest: V2Manifest; node: NodeBody; hasUpgrade: boolean; locked: string[] }>(pluginId, 'read', undefined);
}

/** `write`: точечная правка node.ts. Описание — без id и line. */
export async function writeNodeSource(pluginId: string, node: NodeBody) {
	return callNodeSource<{ ok: true; changed: boolean }>(pluginId, 'write', { node });
}

/** `create`: новый плагин v2 из plugins-dev/_template вместе со случаем проверки. */
export async function createPluginV2(id: string, name: string) {
	return callNodeSource<{ ok: true }>(id, 'create', { id, name });
}

/** Id нового плагина — как проверяет node-source. */
export const PLUGIN_ID_RE = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Формат плагина по его plugin.json: `apiVersion: 2` — v2, иначе v1. */
export function formatOf(pluginJson: unknown): 1 | 2 {
	return pluginJson && typeof pluginJson === 'object' && (pluginJson as { apiVersion?: unknown }).apiVersion === 2 ? 2 : 1;
}

/** Загрузить плагин v2 из plugins-dev: описание через `read`, run.ts — файлом. */
export async function loadPluginV2(folderName: string): Promise<V2Plugin> {
	const devPath = unwrap(await commands.getPluginsDevPath());
	const folderPath = joinPath(devPath, folderName);
	const read = await readNodeSource(folderName);
	if (!read.ok) throw new Error(`node.ts не прочитан: ${refusalText(read)}`);
	const node = read.node as Partial<NodeBody> | undefined;
	const missing = (['hosts', 'inputs', 'outputs', 'fields'] as const).filter((k) => !Array.isArray(node?.[k]));
	if (!read.manifest || typeof read.manifest.id !== 'string' || missing.length) {
		throw new Error(`node-source read: неполный ответ${missing.length ? ` — в описании нет ${missing.join(', ')}` : ' — нет manifest'}`);
	}
	let runTs: string | null = null;
	try {
		runTs = unwrap(await commands.readFileSync(joinPath(folderPath, 'run.ts')));
	} catch {
		/* run.ts нет — вкладка «Код» создаст его при сохранении */
	}
	return { folderPath, manifest: read.manifest, node: read.node, hasUpgrade: read.hasUpgrade === true, locked: Array.isArray(read.locked) ? read.locked : [], runTs };
}
