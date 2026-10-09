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
// которой есть выход. Нода без входов и без выходов (`description`) — отдельностоящая,
// в ветки не входит и правилом связности не проверяется.

import type { Edge, Node } from '@xyflow/react';
import type { CustomNodeData, Property } from '../definitions/types';
import { getNodeDefinitions, isNodeDefinitionsInitialized } from '../definitions';
import { isEdgeActive } from './edgeActive';
import { isValueValid } from './validation';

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
	| 'required-input-empty'
	| 'plugin-missing'
	| 'plugin-version-missing'
	// Асинхронное правило, считается в `flowPathCheck.ts`.
	| 'path-missing';

const MAIN_SEARCH_TYPE = 'mainSearch';
const DESCRIPTION_TYPE = 'description';

type FlowNode = Node<CustomNodeData>;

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

export function validateFlow(nodes: FlowNode[], edges: Edge[]): FlowIssue[] {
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
		const defs = getNodeDefinitions() as Array<{ id?: string; type?: string }>;
		const types = new Set(defs.map((d) => d.type));
		const ids = new Set(defs.map((d) => d.id));
		for (const n of nodes) {
			if (!types.has(n.type)) {
				issues.push({
					key: `plugin-missing:${n.id}`,
					code: 'plugin-missing',
					level: 'error',
					nodeId: n.id,
					message: `${labelOf(n)}: плагин «${n.type}» не установлен — нода не исполнится.`,
				});
			} else if (n.data?.pluginVersion && !ids.has(`${n.type}@${n.data.pluginVersion}`)) {
				issues.push({
					key: `plugin-version-missing:${n.id}`,
					code: 'plugin-version-missing',
					level: 'warning',
					nodeId: n.id,
					message: `${labelOf(n)}: версии ${n.data.pluginVersion} плагина «${n.type}» нет, установлена другая.`,
				});
			}
		}
	}

	// ── Связность ───────────────────────────────────────────────────
	const inBranches = nodes.filter((n) => !isStandalone(n, edges));
	const isRoot = (n: FlowNode) => n.type === MAIN_SEARCH_TYPE || (!hasInputs(n) && hasOutputs(n));

	// Живая ветка: от включённых корней по активным рёбрам в включённые ноды.
	const live = reach(
		inBranches.filter((n) => isRoot(n) && isEnabled(n)).map((n) => n.id),
		edges,
		(e) => isEdgeActive(e) && byId.has(e.target) && isEnabled(byId.get(e.target)!),
	);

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

	// ── Обязательные входы ──────────────────────────────────────────
	// Вход может быть заполнен руками (у autocomplete-входа есть своё значение), поэтому
	// пусто = нет ребра И значение невалидно.
	for (const n of inBranches) {
		if (!isEnabled(n)) continue;
		for (const p of props(n)) {
			if (!p.isInput || !p.required) continue;
			const wired = edges.some((e) => e.target === n.id && e.targetHandle === p.id && isEdgeActive(e));
			if (wired || isValueValid(p)) continue;
			const name = (p.controlProps as { label?: string } | undefined)?.label || p.id;
			issues.push({
				key: `required-input-empty:${n.id}:${p.id}`,
				code: 'required-input-empty',
				level: 'warning',
				nodeId: n.id,
				message: `${labelOf(n)}: обязательный вход «${name}» не подключён и не заполнен.`,
			});
		}
	}

	return issues;
}
