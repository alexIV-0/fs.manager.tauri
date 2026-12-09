// scenarioDrafts.ts — черновики сценариев (openspec/changes/add-preset-library, design Д3).
//
// Черновик — обычная папка проекта окна нод в данных программы, ВНЕ зеркала облака:
//   <userData>/scenario-drafts/<id>/options/options.json      — граф окна нод
//   <userData>/scenario-drafts/<id>/options/preset-source.json — откуда пришёл (или пусто)
// На нём работает Play и сохранение, как на любом проекте, но ничего не уезжает в облако:
// в библиотеку сайта уходит только то, что человек сам отправил кнопкой «В библиотеку».
//
// Новой IPC не нужно: папки и файлы — существующими командами, граф пишет та же
// `saveFlowToOptionsFolder`, что и окно нод.

import { nanoid } from 'nanoid';
import { commands, unwrap } from '@/Utils/specta';
import { joinPath } from '@/Utils/joinPath';

const DRAFTS_DIR = 'scenario-drafts';
const SOURCE_FILE = 'preset-source.json';

/** Откуда черновик: пресет библиотеки (`scope`/`presetId`/`version`) или новый (`presetId` пустой). */
export interface DraftSource {
	name: string;
	scope: string | null;
	presetId: string | null;
	version: number | null;
	createdAt: string;
}

export interface DraftInfo {
	path: string;
	source: DraftSource;
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');

export async function draftsRoot(): Promise<string> {
	const userData = unwrap(await commands.getUserDataPath());
	const dir = joinPath(userData, DRAFTS_DIR);
	unwrap(await commands.testAndCreateFolder(dir));
	return dir;
}

/** Черновик ли это — по пути (папка прямо в `scenario-drafts`). Чистая проверка для случая. */
export function draftPathMatches(root: string, path: string): boolean {
	if (!path) return false;
	const base = norm(root);
	const p = norm(path);
	if (!p.startsWith(`${base}/`)) return false;
	const name = p.slice(base.length + 1);
	// Только непосредственная папка сгенерированного черновика; «.» и «..» не считаются
	// именем: иначе deleteDraft мог бы удалить сам корень черновиков или его родителя.
	return Boolean(name) && name !== '.' && name !== '..' && !name.includes('/');
}

export async function isDraftPath(path: string): Promise<boolean> {
	return draftPathMatches(await draftsRoot(), path);
}

/**
 * Папка не под зеркалом облака. В данных программы это так по построению; проверка — защита
 * от того, что корень зеркала когда-нибудь окажется в тех же данных: тогда черновик ушёл бы
 * в синхронизацию.
 */
async function assertOutsideMirror(path: string): Promise<void> {
	const status = await commands.storageStatus();
	const mirrorRoot = status.status === 'ok' ? norm(status.data.mirrorRoot ?? '') : '';
	if (mirrorRoot && (norm(path) === mirrorRoot || norm(path).startsWith(`${mirrorRoot}/`))) {
		throw new Error('Папка черновиков оказалась внутри зеркала облака — черновик не создан');
	}
}

export async function readDraftSource(path: string): Promise<DraftSource | null> {
	try {
		const raw = unwrap(await commands.readFileSync(joinPath(path, 'options', SOURCE_FILE)));
		const value = JSON.parse(raw) as Partial<DraftSource>;
		return {
			name: typeof value.name === 'string' && value.name.trim() ? value.name : 'Без названия',
			scope: typeof value.scope === 'string' ? value.scope : null,
			presetId: typeof value.presetId === 'string' ? value.presetId : null,
			version: typeof value.version === 'number' ? value.version : null,
			createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
		};
	} catch {
		return null;
	}
}

export async function writeDraftSource(path: string, source: DraftSource): Promise<void> {
	unwrap(await commands.testAndCreateFolder(joinPath(path, 'options')));
	unwrap(await commands.writeFileAtomic(joinPath(path, 'options', SOURCE_FILE), JSON.stringify(source, null, 2)));
}

/** Новый черновик с графом окна нод `flow`. Возвращает путь папки черновика. */
export async function createDraft(flow: { nodes: unknown[]; edges: unknown[]; viewport?: unknown }, source: Omit<DraftSource, 'createdAt'>): Promise<string> {
	const root = await draftsRoot();
	const path = joinPath(root, nanoid(10));
	await assertOutsideMirror(path);
	unwrap(await commands.testAndCreateFolder(joinPath(path, 'options')));
	unwrap(await commands.saveFlowToOptionsFolder(path, { nodes: flow.nodes, edges: flow.edges, viewport: flow.viewport ?? { x: 0, y: 0, zoom: 1 } } as never));
	await writeDraftSource(path, { ...source, createdAt: new Date().toISOString() });
	return path;
}

export async function listDrafts(): Promise<DraftInfo[]> {
	const root = await draftsRoot();
	let names: string[] = [];
	try {
		const found = unwrap(await commands.getSomeFromFolder(root, [{ type: 'folders', ext: [] }])) as { folders?: string[] };
		names = found.folders ?? [];
	} catch {
		return [];
	}
	const drafts: DraftInfo[] = [];
	for (const name of names) {
		const path = joinPath(root, name);
		const source = await readDraftSource(path);
		if (source) drafts.push({ path, source });
	}
	return drafts.sort((a, b) => b.source.createdAt.localeCompare(a.source.createdAt));
}

export async function deleteDraft(path: string): Promise<void> {
	if (!(await isDraftPath(path))) throw new Error('Это не папка черновика');
	unwrap(await commands.deleteItem(path));
}
