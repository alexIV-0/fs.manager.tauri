// upgradeNode.ts — перевод ноды старой линии плагина на новую (кнопка «Обновить»).
//
// Решения: add-plugin-catalog, решение 3а; move-plugins-to-v2, решение 5 и спека
// plugin-migration («Перевод ноды кнопкой»). Здесь — чистая часть без React и сторов:
//
//   paramsOfNode      — сохранённые настройки старой ноды `{ <id свойства>: значение }`;
//   buildUpgradedNode — нода новой линии, как при перетаскивании из списка, с переведёнными
//                       настройками, на месте старой (тот же id, позиция, родитель-Loop,
//                       комментарий, выключенность, финальность, своё имя); копии входа,
//                       добавленные «+», переходят под «+» повторяемого входа (`carryLinkCopies`);
//   transferEdges     — связи по id входа; выход у ноды один, поэтому связь с выхода идёт
//                       на выход новой ноды; связь без места снимается и попадает в отчёт;
//   describeDroppedEdges — текст для человека: какие связи сняты и почему.
//
// Применяет результат и запускает каскад хук `hooks/useUpgradeNode.ts` — через
// `onNodesChange` / `onEdgesChange`, так что перевод отменяется Ctrl+Z одним шагом.

import type { Edge, Node } from '@xyflow/react';
import { isDynamicProperty, type CustomNodeData, type Property } from '../definitions/types';
import { linkCopy, repeatCopyTypes, repeatPortOf } from './repeatCopy';
import { acceptsTypes } from './selectedTypeOf';

/** Хендлы Loop-ноды — не свойства (тот же набор, что в `hooks/useConnection.tsx`). */
const LOOP_HANDLES: ReadonlySet<string> = new Set(['loopInput', 'inputInLoop', 'outputInLoop', 'loopResult']);

/** Определение ноды из `getNodeDefinitions()` — то, из чего ставится новая нода. */
export interface UpgradeTargetDefinition {
	id?: string;
	type?: string;
	width?: number;
	height?: number;
	pluginId?: string;
	pluginVersion?: string;
	data: Record<string, unknown> & { properties?: Property[] };
	[key: string]: unknown;
}

type FlowNode = Node & { data: CustomNodeData };

/**
 * Вход-связь (`link`) — порт, а не настройка: его значение каскад берёт с ребра. В `upgrade`
 * такие свойства не идут, и результатом `upgrade` не заполняются.
 */
function isSetting(p: Property): boolean {
	return p.controlType !== 'link';
}

/** Сохранённые настройки ноды для `upgrade(params, fromLine)`: `{ <id свойства>: значение }`. */
export function paramsOfNode(node: FlowNode): Record<string, unknown> {
	const params: Record<string, unknown> = {};
	for (const p of node.data.properties ?? []) {
		if (!isSetting(p)) continue;
		const value = (p.controlProps as { value?: unknown } | undefined)?.value;
		if (value !== undefined) params[p.id] = value;
	}
	return params;
}

/**
 * Значение под форму свойства новой ноды: список там, где умолчание — список, и одно
 * значение там, где умолчание — одно (первое из списка — как `fromGraph` в runPluginV2).
 * Без этого контрол получил бы строку вместо массива и упал на `.map`.
 */
function fitShape(value: unknown, defaultValue: unknown): unknown {
	if (Array.isArray(defaultValue) && !Array.isArray(value)) return [value];
	if (!Array.isArray(defaultValue) && defaultValue !== undefined && defaultValue !== null && Array.isArray(value)) {
		return value.length > 0 ? value[0] : defaultValue;
	}
	return value;
}

/**
 * Служебные флаги КОНТРОЛА, которые не являются значением плагина: в `upgrade(params)` они не
 * попадают, а без них контрол работает иначе.
 *   • `isFolder` (`pathNavigator`) — выбранный путь обозначает папку: от него зависит тип
 *     выхода ноды (`folders`, а не тип по расширению файла).
 */
const CARRIED_CONTROL_FLAGS = ['isFolder'] as const;

/**
 * Старое свойство, из которого новому переходит значение (и вместе с ним — служебные флаги
 * контрола): то же id и тот же вид контрола. Если id в новой линии сменился (у `selectFile` 0.1
 * выбор пути был `pathNavigator`, в 0.2 — `filePath` того же вида) — единственное старое
 * свойство этого вида. «Вход или нет» здесь не важно: у 0.1 одно свойство могло быть сразу
 * выбором и входом.
 */
function sourcePropertyOf(next: Property, oldProps: readonly Property[]): Property | undefined {
	const sameId = oldProps.find((o) => o.id === next.id && o.controlType === next.controlType);
	if (sameId) return sameId;
	const ofKind = oldProps.filter((o) => o.controlType === next.controlType);
	return ofKind.length === 1 ? ofKind[0] : undefined;
}

/**
 * Свойства новой ноды со значениями из результата `upgrade`. Ключи, которых в новой
 * ноде нет, отбрасываются; `undefined` / `null` оставляют умолчание описания.
 *
 * Служебные флаги контрола (`CARRIED_CONTROL_FLAGS`) переезжают вместе со значением из
 * старого свойства (`oldProps`, см. `sourcePropertyOf`): иначе после «Обновить» выбранная
 * папка теряла признак папки, выход ноды оставался без типа `folders`, и следующая нода
 * (`Get File From Folder`) связь не принимала.
 */
export function applyParams(properties: readonly Property[], params: Record<string, unknown>, oldProps: readonly Property[] = []): Property[] {
	return properties.map((p) => {
		const oldFlags = (sourcePropertyOf(p, oldProps)?.controlProps ?? {}) as Record<string, unknown>;
		const carried: Record<string, unknown> = {};
		for (const flag of CARRIED_CONTROL_FLAGS) {
			if (oldFlags[flag] !== undefined) carried[flag] = oldFlags[flag];
		}
		if (!isSetting(p) || !Object.prototype.hasOwnProperty.call(params, p.id)) {
			return Object.keys(carried).length ? ({ ...p, controlProps: { ...p.controlProps, ...carried } } as Property) : p;
		}
		const value = params[p.id];
		if (value === undefined || value === null) {
			return Object.keys(carried).length ? ({ ...p, controlProps: { ...p.controlProps, ...carried } } as Property) : p;
		}
		const controlProps = p.controlProps as Record<string, unknown>;
		return { ...p, controlProps: { ...controlProps, ...carried, value: fitShape(value, controlProps.value) } } as Property;
	});
}

/**
 * Копия входа, которую человек добавил «+»: свойство-связь `dynLink_…` (`AddNewPropertyButton`).
 * У `mergeToArray` 0.1 две такие копии лежат прямо в `ui.json` — без пометки `isDynamic`, но с
 * `editLabel` и без подсказки (`isDynamicProperty`) и с тем же началом id.
 */
function isLinkCopy(p: Property): boolean {
	return p.controlType === 'link' && p.isInput === true && (isDynamicProperty(p) || p.id.startsWith('dynLink_'));
}

/**
 * Динамические свойства старой ноды — в новую, перед их кнопкой «+».
 *
 *  - У повторяемого входа (`repeat`) копия Link встаёт перед `<порт>__add`, получает типы порта
 *    и сохраняет id/подпись — прежнее поведение волн 1–3 не меняется.
 *  - У независимой группы (`customInputs`) перед `addLink` / `addPathLink` сохраняются все
 *    добавленные человеком свойства целиком: Link, TextEdit, Slider, диапазоны, галочки,
 *    Timecode и jsonNavigator. Поэтому вид, имя, значение, tooltip и id связей не теряются.
 *  - Какой «+»: с тем же id, что под свойством в старой ноде; иначе первый повторяемый вход
 *    (совместимость с v1 `mergeToArray`), а если его нет — первая независимая группа.
 *  - Копия, id которой уже есть в новой ноде, не дублируется.
 */
export function carryLinkCopies(oldProps: readonly Property[], nextProps: readonly Property[]): Property[] {
	const repeatAdds = nextProps.filter((p) => p.controlType === 'addLink' && repeatPortOf(nextProps, p.id));
	const customAdds = nextProps.filter(
		(p) => p.controlType === 'addPathLink' || (p.controlType === 'addLink' && !repeatPortOf(nextProps, p.id)),
	);
	if (repeatAdds.length === 0 && customAdds.length === 0) return [...nextProps];

	const taken = new Set(nextProps.map((p) => p.id));
	const byAdd = new Map<string, Property[]>();
	let pending: Property[] = [];
	const flush = (oldAddId: string | undefined) => {
		if (pending.length === 0) return;
		const exactCustom = customAdds.find((p) => p.id === oldAddId);
		const exactRepeat = repeatAdds.find((p) => p.id === oldAddId);
		const target = exactCustom ?? exactRepeat ?? repeatAdds[0] ?? customAdds[0];
		const custom = customAdds.includes(target);
		const list = byAdd.get(target.id) ?? [];
		for (const copy of pending) {
			if (!custom && !isLinkCopy(copy)) continue;
			if (taken.has(copy.id)) continue;
			taken.add(copy.id);
			if (custom) list.push(copy);
			else {
				const cp = copy.controlProps as { label?: string; tooltip?: string };
				list.push(linkCopy(copy.id, cp.label || copy.id, repeatCopyTypes(nextProps, target.id), cp.tooltip ?? ''));
			}
		}
		byAdd.set(target.id, list);
		pending = [];
	};
	for (const p of oldProps) {
		if (p.controlType === 'addLink' || p.controlType === 'addPathLink') flush(p.id);
		else if ((isDynamicProperty(p) || isLinkCopy(p) || p.controlType === 'jsonNavigator') && !taken.has(p.id)) pending.push(p);
	}
	flush(undefined);

	return nextProps.flatMap((p) => [...(byAdd.get(p.id) ?? []), p]);
}

export interface BuildUpgradedNodeOptions {
	/**
	 * Имя ноды по умолчанию в СТАРОЙ линии (если её определение ещё установлено). Имя
	 * ноды, отличное от него, человек дал сам — оно переходит в новую ноду.
	 */
	oldDefaultLabel?: string;
}

/** Нода новой линии на месте старой. `isValid` / `computedOutput` уточнит каскад. */
export function buildUpgradedNode(
	old: FlowNode,
	def: UpgradeTargetDefinition,
	params: Record<string, unknown>,
	opts: BuildUpgradedNodeOptions = {},
): FlowNode {
	const { id: _defId, position: _defPosition, data: defData, ...defRest } = def;
	const oldData = old.data;
	const defLabel = typeof defData.label === 'string' ? defData.label : '';
	const renamed = opts.oldDefaultLabel !== undefined && oldData.label !== opts.oldDefaultLabel;

	const data: CustomNodeData = {
		...(defData as unknown as CustomNodeData),
		properties: carryLinkCopies(oldData.properties ?? [], applyParams(defData.properties ?? [], params, oldData.properties ?? [])),
		id: old.id,
		label: renamed ? oldData.label : defLabel || oldData.label,
		comment: oldData.comment ?? (defData.comment as string | undefined) ?? '',
		disabled: oldData.disabled === true,
		// До каскада — прежняя валидность: шапка не мигает серым на один тик.
		isValid: oldData.disabled === true ? false : oldData.isValid === true,
		computedOutput: null,
		pluginId: def.pluginId ?? (defData.pluginId as string | undefined),
		pluginVersion: def.pluginVersion ?? (defData.pluginVersion as string | undefined),
	};
	// Финальность: нет поля = старое правило «нет исходящих — финал» (types.ts, isFinal).
	// Умолчание описания (явный false) его бы молча сменило.
	if (Object.prototype.hasOwnProperty.call(oldData, 'isFinal')) data.isFinal = oldData.isFinal;
	else delete data.isFinal;

	const next: Record<string, unknown> = {
		...defRest,
		id: old.id,
		type: def.type ?? old.type,
		position: old.position,
		// Ширину человек мог растянуть; высота обычной ноды на холсте — по содержимому.
		width: typeof old.width === 'number' ? old.width : def.width,
		height: typeof old.height === 'number' ? old.height : def.height,
		data,
	};
	if (old.parentId) next.parentId = old.parentId;
	if (old.extent) next.extent = old.extent;
	if (old.selected !== undefined) next.selected = old.selected;
	if (old.zIndex !== undefined) next.zIndex = old.zIndex;
	return next as unknown as FlowNode;
}

export type DropReason = 'noInput' | 'noOutput' | 'type';

export interface DroppedEdge {
	edge: Edge;
	reason: DropReason;
	/** Тип источника, который новый вход не принимает (`reason: 'type'`). */
	sourceType?: string;
}

/**
 * Связи после перевода ноды:
 *  - входящая — остаётся, если у новой ноды есть вход (`isInput`) с тем же id и он
 *    принимает тип источника (когда тип известен); иначе снимается. Вход — и порт (`link`), и
 *    поле со связью: вход старой линии, которого в новой нет, переходит на поле с тем же id
 *    (у `elementFromArray` вход «textInFName» 0.2 стал в 0.3 текстовым полем со связью —
 *    plugin-list-by-reference). Хендл поля — его id, поэтому ребро остаётся как есть;
 *  - исходящая с выхода — переходит на выход новой ноды (у NODE_WIN выход один, а id
 *    свойства-источника выхода у линий может различаться: у `fileInfo` `getInfo` → `extract`);
 *    у новой ноды выхода нет — снимается;
 *  - хендлы Loop — как есть, если и новая нода Loop.
 * Остальные рёбра графа не трогаются. id рёбер сохраняются.
 */
export function transferEdges(
	old: FlowNode,
	next: FlowNode,
	edges: readonly Edge[],
	sourceTypeOf: (edge: Edge) => string | readonly string[] | undefined = () => undefined,
): { edges: Edge[]; dropped: DroppedEdge[] } {
	const id = old.id;
	const nextProps = new Map((next.data.properties ?? []).map((p) => [p.id, p]));
	const oldOut = old.data.output?.sourceProperty;
	const nextOut = next.data.output?.sourceProperty;
	const nextIsLoop = next.data.executionType === 'loop';

	const kept: Edge[] = [];
	const dropped: DroppedEdge[] = [];

	for (const edge of edges) {
		if (edge.source !== id && edge.target !== id) {
			kept.push(edge);
			continue;
		}
		let moved = edge;

		if (edge.target === id) {
			const handle = edge.targetHandle ?? '';
			if (!(nextIsLoop && LOOP_HANDLES.has(handle))) {
				const prop = nextProps.get(handle);
				if (!prop?.isInput) {
					dropped.push({ edge, reason: 'noInput' });
					continue;
				}
				// Выход нескольких типов (mergeToArray: video + audio) — вход должен принимать каждый.
				const raw = sourceTypeOf(edge);
				const sourceTypes = (Array.isArray(raw) ? raw : raw ? [raw] : []) as string[];
				if (!acceptsTypes(prop.acceptedTypes, sourceTypes)) {
					const missing = sourceTypes.filter((t) => !prop.acceptedTypes?.includes(t));
					dropped.push({ edge, reason: 'type', sourceType: missing.join(', ') });
					continue;
				}
			}
		}

		if (edge.source === id) {
			const handle = edge.sourceHandle ?? '';
			if (!(nextIsLoop && LOOP_HANDLES.has(handle))) {
				if (!oldOut || handle !== oldOut || !nextOut) {
					dropped.push({ edge, reason: 'noOutput' });
					continue;
				}
				if (nextOut !== handle) moved = { ...moved, sourceHandle: nextOut };
			}
		}

		kept.push(moved);
	}

	return { edges: kept, dropped };
}

/** Подпись свойства ноды для сообщения: его label, иначе id. */
function propertyLabel(node: FlowNode | undefined, propertyId: string | null | undefined): string {
	const p = node?.data.properties?.find((x) => x.id === propertyId);
	const label = (p?.controlProps as { label?: string } | undefined)?.label;
	return label || propertyId || '?';
}

/**
 * Сообщение о снятых связях — по строке на связь:
 *   «Search Files» → вход «Input File»
 *   выход → «Join», вход «Video»
 */
export function describeDroppedEdges(
	old: FlowNode,
	dropped: readonly DroppedEdge[],
	nodeById: (id: string) => FlowNode | undefined,
): string {
	const nodeLabel = (nid: string) => `«${nodeById(nid)?.data.label || nid}»`;
	return dropped
		.map(({ edge, reason, sourceType }) => {
			if (edge.target === old.id) {
				const line = `${nodeLabel(edge.source)} → вход «${propertyLabel(old, edge.targetHandle)}»`;
				return reason === 'type' ? `${line}: тип «${sourceType}» новая версия не принимает` : line;
			}
			return `выход → ${nodeLabel(edge.target)}, вход «${propertyLabel(nodeById(edge.target), edge.targetHandle)}»`;
		})
		.map((line) => `• ${line}`)
		.join('\n');
}
