// flowValidation — подсказки при сборке флоу: ошибки и предупреждения по графу.
//
// Чистая функция `validateFlow(nodes, edges)` → список проблем; показывает его
// `layout/FlowIssuesPanel.tsx`. Ничего не блокирует — ни сохранение, ни прогон:
// иногда флоу намеренно собирают «с ошибкой», чтобы проверить вариант.
//
// Уровни: `error` — флоу заведомо собран не так; `warning` — скорее всего забыто,
// но в процессе сборки и тестов это нормальное состояние (нет финальной ноды).
//
// Чего здесь сознательно НЕТ:
//   - циклов — они допустимы, в том числе «глухие», из которых наружу ничего не выходит;
//   - нескольких рёбер в один вход — `useConnection` не даёт их создать, вход принимает одно.
//
// Источник ветки — не только `mainSearch`. В автопостинге из папки цепочка начинается
// с `finder`, а `mainSearch` выключают, чтобы не создавалась папка IN
// (`ensureProjectFolders`). Поэтому корень = любая ВКЛЮЧЁННАЯ нода без входов, у
// которой есть выход. Связанной считается и нода, которая через цепочку ПИТАЕТ
// основную ветку (подаёт на вход доп. материал), — даже если сама от корня не
// достижима. Висячей остаётся только нода, у которой нет пути ни от корня, ни к
// основной ветке. Нода без входов и без выходов (`description`) — отдельностоящая,
// в ветки не входит и правилом связности не проверяется.

import { stripPreviewNodes } from './previewNode';
import type { Edge, Node } from '@xyflow/react';
import type { CustomNodeData, Property } from '../definitions/types';
import { getNodeDefinitions, isNodeDefinitionsInitialized } from '../definitions';
import { isEdgeActive } from './edgeActive';
import { validateNodeSettings } from './flowNodeRules';
import { legacyTypesToRegister, pluginIdOfNode } from './legacyNodeTypes';
import { commands } from '@/Utils/specta';

export type FlowIssueLevel = 'error' | 'warning';

export interface FlowIssue {
	/** Стабильный ключ: по нему React держит строки и по нему же можно глушить правило. */
	key: string;
	code: FlowIssueCode;
	level: FlowIssueLevel;
	message: string;
	/** Нода, к которой ведёт клик по строке. Нет — проблема всего флоу. */
	nodeId?: string;
}

export type FlowIssueCode =
	| 'no-main-search'
	| 'many-main-search'
	| 'no-description'
	| 'many-description'
	| 'detached-node'
	| 'cut-by-disabled'
	| 'no-final'
	| 'required-empty'
	| 'site-empty'
	| 'unknown-mask'
	| 'code-syntax'
	| 'final-same-path'
	| 'plugin-missing'
	| 'plugin-version-missing'
	// Асинхронные правила: `flowPathCheck.ts` и `flowServiceCheck.ts`.
	| 'path-missing'
	| 'service-account'
	| 'service-down'
	| 'whisper-missing'
	| 'tts-missing'
	| 'ffmpeg-missing'
	// `flowDirConflictCheck.ts`: каталог облачного проекта не смог переехать.
	| 'project-dir-conflict';

const MAIN_SEARCH_TYPE = 'mainSearch';
const DESCRIPTION_TYPE = 'description';

type FlowNode = Node<CustomNodeData>;

// ── Линии нод через resolver каталога (use-plugin-catalog, задача 3.3) ─────────
//
// Определения нод знают только папки в корне установки; resolver — все источники
// (ручная → dev → набор → starter → прошлый набор → 0.3) и ПРИЧИНУ отказа: «линия отсутствует» или
// «обновите программу» (apiVersion/minApp). `validateFlow` остаётся синхронной:
// асинхронный `refreshFlowLineResolutions` наполняет кеш, плашка перерисовывается
// по его завершению, а до того работает прежнее определение-based правило.
const lineResolutions = new Map<string, { ok: boolean; reason?: string }>();

/** Сброс кеша разрешений: после `plugins-changed` линии решаются заново. */
export function invalidateFlowLineResolutions(): void {
	lineResolutions.clear();
}

/** Спрашивает resolver про каждую уникальную (pluginId, линия) графа. Ошибки IPC не бросает. */
export async function refreshFlowLineResolutions(nodes: FlowNode[]): Promise<void> {
	const wanted = new Map<string, { pluginId: string; line: string }>();
	for (const n of nodes) {
		const pluginId = pluginIdOfNode(n) ?? (n.type === MAIN_SEARCH_TYPE || n.type === DESCRIPTION_TYPE ? undefined : n.type);
		const line = n.data?.pluginVersion;
		if (!pluginId || !line) continue;
		wanted.set(`${pluginId}@${line}`, { pluginId, line });
	}
	await Promise.all(
		[...wanted.values()].map(async ({ pluginId, line }) => {
			const key = `${pluginId}@${line}`;
			const r = await commands.pluginResolve(pluginId, line, null);
			lineResolutions.set(
				key,
				r.status === 'ok' ? { ok: true } : { ok: false, reason: r.error },
			);
		}),
	);
}

const props = (n: FlowNode): Property[] => (Array.isArray(n.data?.properties) ? n.data.properties : []);
const isEnabled = (n: FlowNode) => n.data?.disabled !== true;
const labelOf = (n: FlowNode) => `«${n.data?.label || n.type}»`;

function hasInputs(n: FlowNode): boolean {
	if (n.type === 'spy') return true;
	return props(n).some((p) => p.isInput);
}

function hasOutputs(n: FlowNode): boolean {
	if (n.type === 'spy') return true;
	return !!n.data?.output || props(n).some((p) => p.isOutput || p.output);
}

/** Нода вне веток: ни входа, ни выхода (`description`). */
function isStandalone(n: FlowNode, edges: Edge[]): boolean {
	if (n.type === DESCRIPTION_TYPE) return true;
	if (hasInputs(n) || hasOutputs(n)) return false;
	return !edges.some((e) => e.source === n.id || e.target === n.id);
}

/** Обход вниз по рёбрам от `starts`. `pass` решает, можно ли пройти ребро и войти в ноду. */
function reach(starts: string[], edges: Edge[], pass: (e: Edge) => boolean): Set<string> {
	const out = new Map<string, Edge[]>();
	for (const e of edges) {
		if (!pass(e)) continue;
		const list = out.get(e.source);
		if (list) list.push(e);
		else out.set(e.source, [e]);
	}
	const seen = new Set(starts);
	const queue = [...starts];
	while (queue.length) {
		const id = queue.shift()!;
		for (const e of out.get(id) ?? []) {
			if (seen.has(e.target)) continue;
			seen.add(e.target);
			queue.push(e.target);
		}
	}
	return seen;
}

/**
 * Финальная ли нода — то же правило, что `useFinalState` в `NodeFinalFlag.tsx` и движок
 * в `createProcessQueue.ts`: активное исходящее ребро → нет; иначе явный флаг; поля нет
 * (старый флоу) → да.
 */
function isEffectivelyFinal(n: FlowNode, edges: Edge[]): boolean {
	if (edges.some((e) => e.source === n.id && isEdgeActive(e))) return false;
	return typeof n.data?.isFinal === 'boolean' ? n.data.isFinal : true;
}

export function validateFlow(allNodes: FlowNode[], allEdges: Edge[]): FlowIssue[] {
	// Preview — только показ результата: не ветка, не финал, не «оторванная нода».
	const { nodes, edges } = stripPreviewNodes(allNodes, allEdges);
	const issues: FlowIssue[] = [];
	const byId = new Map(nodes.map((n) => [n.id, n]));

	// ── Корневые ноды ───────────────────────────────────────────────
	const mains = nodes.filter((n) => n.type === MAIN_SEARCH_TYPE);
	if (mains.length === 0) {
		issues.push({
			key: 'no-main-search',
			code: 'no-main-search',
			level: 'error',
			message: 'Нет входной ноды mainSearch — с неё начинается флоу.',
		});
	} else if (mains.length > 1) {
		for (const n of mains.slice(1)) {
			issues.push({
				key: `many-main-search:${n.id}`,
				code: 'many-main-search',
				level: 'error',
				nodeId: n.id,
				message: `Лишняя mainSearch: входная нода во флоу должна быть одна.`,
			});
		}
	}

	const descriptions = nodes.filter((n) => n.type === DESCRIPTION_TYPE);
	if (descriptions.length === 0) {
		issues.push({
			key: 'no-description',
			code: 'no-description',
			level: 'error',
			message: 'Нет ноды description — она обязательна в каждом флоу.',
		});
	} else if (descriptions.length > 1) {
		for (const n of descriptions.slice(1)) {
			issues.push({
				key: `many-description:${n.id}`,
				code: 'many-description',
				level: 'error',
				nodeId: n.id,
				message: 'Лишняя description: она во флоу уникальна.',
			});
		}
	}

	// ── Плагины на этой машине ──────────────────────────────────────
	// До загрузки определений молчим: иначе на старте окна всё было бы «не установлено».
	if (isNodeDefinitionsInitialized()) {
		const defs = getNodeDefinitions() as Array<{ id?: string; type?: string; pluginId?: string }>;
		const types = new Set(defs.map((d) => d.type));
		const ids = new Set(defs.map((d) => d.id));
		// Старый тип v1 (`copyItem`), чьей линии нет, при установленной новой линии плагина —
		// не «плагин не установлен», а недоступная старая линия: как у нод, чей тип = id.
		const legacyTypes = new Set<string | undefined>(legacyTypesToRegister(defs));
		for (const n of nodes) {
			if (!types.has(n.type) && !legacyTypes.has(n.type)) {
				issues.push({
					key: `plugin-missing:${n.id}`,
					code: 'plugin-missing',
					level: 'error',
					nodeId: n.id,
					message: `${labelOf(n)}: плагин «${n.type}» не установлен — нода не исполнится.`,
				});
			} else if (n.data?.pluginVersion && !ids.has(`${n.type}@${n.data.pluginVersion}`)) {
				// Линия есть не в каждой папке установки: resolver смотрит шире
				// (ручная/dev/набор/starter/0.3) и называет причину. Номер build
				// здесь не участвует: в графе — линия, сборку выбирает resolver.
				const pluginId = pluginIdOfNode(n) ?? n.type;
				const resolution = lineResolutions.get(`${pluginId}@${n.data.pluginVersion}`);
				if (resolution?.ok) continue;
				issues.push({
					key: `plugin-version-missing:${n.id}`,
					code: 'plugin-version-missing',
					level: 'warning',
					nodeId: n.id,
					message: resolution?.reason
						? `${labelOf(n)}: линия ${pluginId}@${n.data.pluginVersion} недоступна — ${resolution.reason}.`
						: `${labelOf(n)}: версии ${n.data.pluginVersion} плагина «${pluginId}» нет, установлена другая.`,
				});
			}
		}
	}

	// ── Связность ───────────────────────────────────────────────────
	const inBranches = nodes.filter((n) => !isStandalone(n, edges));
	const isRoot = (n: FlowNode) => n.type === MAIN_SEARCH_TYPE || (!hasInputs(n) && hasOutputs(n));

	// Живая ветка: от включённых корней по активным рёбрам в включённые ноды.
	const activeEdge = (e: Edge) =>
		isEdgeActive(e) && byId.has(e.source) && byId.has(e.target) && isEnabled(byId.get(e.source)!) && isEnabled(byId.get(e.target)!);
	const downstream = reach(
		inBranches.filter((n) => isRoot(n) && isEnabled(n)).map((n) => n.id),
		edges,
		activeEdge,
	);

	// Плюс «питающие» ветки: цепочка, которая не начинается от входной ноды, но подаёт
	// дополнительный материал в основную ветку (папка с aep → getFile → вход AEprocess).
	// Это обход ВВЕРХ от основной ветки: разворачиваем рёбра и идём тем же `reach`.
	const reversed = edges.filter(activeEdge).map((e) => ({ ...e, source: e.target, target: e.source }));
	const live = reach([...downstream], reversed, () => true);

	const lost = new Set(inBranches.filter((n) => isEnabled(n) && !isRoot(n) && !live.has(n.id)).map((n) => n.id));

	// Отрезанные выключенной нодой: собираем на самой выключенной ноде, а не на каждой
	// ноде ниже — иначе одно выключение даёт десяток одинаковых строк.
	for (const d of inBranches) {
		if (isEnabled(d)) continue;
		const below = reach([d.id], edges, (e) => byId.has(e.target) && lost.has(e.target));
		below.delete(d.id);
		if (below.size === 0) continue;
		const names = [...below].map((id) => labelOf(byId.get(id)!));
		for (const id of below) lost.delete(id);
		issues.push({
			key: `cut-by-disabled:${d.id}`,
			code: 'cut-by-disabled',
			level: 'warning',
			nodeId: d.id,
			message: `${labelOf(d)} выключена, после неё не выполнится: ${names.join(', ')}.`,
		});
	}

	for (const id of lost) {
		const n = byId.get(id)!;
		issues.push({
			key: `detached-node:${id}`,
			code: 'detached-node',
			level: 'error',
			nodeId: id,
			message: `${labelOf(n)} не связана с веткой от входной ноды — выключите или удалите её.`,
		});
	}

	// ── Финальная нода ──────────────────────────────────────────────
	const hasFinal = inBranches.some((n) => isEnabled(n) && !isRoot(n) && isEffectivelyFinal(n, edges));
	if (!hasFinal) {
		issues.push({
			key: 'no-final',
			code: 'no-final',
			level: 'warning',
			message: 'Нет финальной ноды: результат не попадёт в выдачу, заливку и статистику.',
		});
	}

	// ── Настройки нод (`flowNodeRules.ts`) ──────────────────────────
	issues.push(...validateNodeSettings(inBranches.filter(isEnabled), edges, (n) => isEffectivelyFinal(n, edges)));

	return issues;
}
