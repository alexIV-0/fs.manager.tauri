// flowNodeRules — подсказки по НАСТРОЙКАМ нод (не по форме графа). Зовётся из
// `validateFlow` (`flowValidation.ts`) для включённых нод; уровень у всех — warning.
//
//   - пустое обязательное свойство (вход с ребром не считается: значение придёт по нему);
//   - неизвестная маска `$xxx` — тем же `findUnknownTokens`, что бросает в прогоне,
//     с алиасами путей ЭТОЙ машины. Проверяем только контролы, где маски живут
//     (пути и имена); в тексте и коде `$` бывает законно;
//   - синтаксис кода `jsCode` — компилируем тем же обёртыванием, что `runUserCode`,
//     но не исполняем;
//   - две финальные ноды с одинаковым выходным путём — затрут друг друга;
//   - свойство отмечено «на сайте», но без значения — на сайте будет пустое поле.

import type { Edge, Node } from '@xyflow/react';
import type { CustomNodeData, Property } from '../definitions/types';
import { findUnknownTokens } from '@kit/utils/formatNameByPattern';
import { readMachineLocals } from '@/PROCESSING/utils/machineLocals';
import { isEdgeActive } from './edgeActive';
import { isValueValid } from './validation';
import type { FlowIssue } from './flowValidation';

type FlowNode = Node<CustomNodeData>;

const MASK_CONTROL_TYPES = new Set(['autocomplete', 'pathNavigator', 'addPathLink']);

const labelOf = (n: FlowNode) => `«${n.data?.label || n.type}»`;
const propLabel = (p: Property) => (p.controlProps as { label?: string } | undefined)?.label || p.id;
const valueOf = (p: Property) => (p.controlProps as { value?: unknown } | undefined)?.value;

function strings(v: unknown): string[] {
	if (typeof v === 'string') return [v];
	if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
	return [];
}

const isEmpty = (v: unknown) =>
	v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

function syntaxError(code: string): string | null {
	try {
		new Function(`"use strict";\nreturn (async () => {\n${code}\n})();`);
		return null;
	} catch (e: any) {
		return e?.message ?? String(e);
	}
}

export function validateNodeSettings(
	nodes: FlowNode[],
	edges: Edge[],
	isFinal: (n: FlowNode) => boolean,
): FlowIssue[] {
	const issues: FlowIssue[] = [];
	const aliases = readMachineLocals().pathAliases;
	const finalsByPath = new Map<string, FlowNode[]>();

	for (const n of nodes) {
		const props: Property[] = Array.isArray(n.data?.properties) ? n.data.properties : [];
		const outPaths: string[] = [];

		for (const p of props) {
			const wired = edges.some((e) => e.target === n.id && e.targetHandle === p.id && isEdgeActive(e));
			if (wired) continue;
			const value = valueOf(p);
			const where = `${labelOf(n)} → «${propLabel(p)}»`;

			if (p.required && !isValueValid(p)) {
				issues.push({
					key: `required-empty:${n.id}:${p.id}`,
					code: 'required-empty',
					level: 'warning',
					nodeId: n.id,
					message: p.isInput ? `${where}: обязательный вход не подключён и не заполнен.` : `${where}: обязательное поле не заполнено.`,
				});
			} else if (p.exposedToSite && isEmpty(value)) {
				issues.push({
					key: `site-empty:${n.id}:${p.id}`,
					code: 'site-empty',
					level: 'warning',
					nodeId: n.id,
					message: `${where}: отмечено «на сайте», но без значения — на сайте будет пустое поле.`,
				});
			}

			if (MASK_CONTROL_TYPES.has(p.controlType)) {
				const unknown = [...new Set(strings(value).flatMap((s) => findUnknownTokens(s, aliases)))];
				if (unknown.length) {
					issues.push({
						key: `unknown-mask:${n.id}:${p.id}`,
						code: 'unknown-mask',
						level: 'warning',
						nodeId: n.id,
						message: `${where}: неизвестные маски ${unknown.map((k) => `$${k}`).join(', ')} — станут папкой с этим именем. Опечатка или алиас, которого нет на этой машине?`,
					});
				}
			}

			if ((p.controlProps as { runnable?: boolean } | undefined)?.runnable && typeof value === 'string' && value.trim()) {
				const err = syntaxError(value);
				if (err) {
					issues.push({
						key: `code-syntax:${n.id}:${p.id}`,
						code: 'code-syntax',
						level: 'warning',
						nodeId: n.id,
						message: `${where}: синтаксическая ошибка в коде — ${err}`,
					});
				}
			}

			if (p.outputType === 'path' && p.controlType === 'autocomplete' && !isEmpty(value)) {
				outPaths.push(strings(value).join('/'));
			}
		}

		if (outPaths.length && isFinal(n)) {
			const key = outPaths.join('|');
			finalsByPath.set(key, [...(finalsByPath.get(key) ?? []), n]);
		}
	}

	for (const [path, group] of finalsByPath) {
		if (group.length < 2) continue;
		for (const n of group) {
			issues.push({
				key: `final-same-path:${n.id}`,
				code: 'final-same-path',
				level: 'warning',
				nodeId: n.id,
				message: `${labelOf(n)}: тот же выходной путь (${path}), что у ${group
					.filter((o) => o !== n)
					.map(labelOf)
					.join(', ')} — результаты могут затереть друг друга.`,
			});
		}
	}

	return issues;
}
