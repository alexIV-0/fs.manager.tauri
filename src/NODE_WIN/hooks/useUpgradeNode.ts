// useUpgradeNode — кнопка «Обновить» у ноды старой линии плагина
// (add-plugin-catalog, решение 3а; move-plugins-to-v2, решение 5).
//
//   1. новая линия — последняя установленная линия того же `pluginId` (`getNewerLineDefinition`);
//   2. настройки старой ноды `{ <id свойства>: значение }` проходят `upgrade` каждой
//      установленной линии после старой — по цепочке, каждая переводит с прошлой; линия без
//      `node.js` (v1 или v2 без `files.upgrade`) пропускает их как есть;
//   3. нода новой линии встаёт на место старой (тот же id), связи переносятся по id входа,
//      связь с выхода — на выход новой ноды, связь без места снимается и называется в окне;
//      копии входа, добавленные «+», встают под «+» повторяемого входа новой ноды вместе со
//      связями (`carryLinkCopies` в utils/upgradeNode.ts);
//   4. каскад пересчитывает ноду и всё ниже.
//
// Правка идёт через `setNodes` / `setEdges` → `onNodesChange` / `onEdgesChange` (useFlowActions),
// поэтому Ctrl+Z откатывает перевод одним шагом, как обычную правку. Граф НЕ сохраняется:
// переведённые настройки человек смотрит и сохраняет сам.
//
// ГОНКА С ОЧЕРЕДЬЮ REACT FLOW. `reactFlow.setNodes` не пишет в стор сразу: правка ложится в
// очередь (`batchContext.nodeQueue`) и разбирается при следующем рендере. Каскад же читает ноду
// через `getNode` и записывает её обратно (`properties`, `isValid`, `computedOutput`). В
// синхронных обработчиках (правка поля, drag stop) рендер успевает пройти за `setTimeout(0)`,
// поэтому там хватает `afterFlowCommit`. Этот хук — async: между чтением ноды и записью стоит
// `await loadPluginUpgrade`, и таймер срабатывает РАНЬШЕ рендера. Тогда каскад читает СТАРУЮ
// ноду и откатывает перевод: нода получает новый тип и выход, но прежние свойства — без полей,
// с погасшим выходом. Поэтому после записи ждём ФАКТИЧЕСКОГО применения новой ноды, а не
// фиксированной задержки.

import { useCallback } from 'react';
import { type Edge, useReactFlow, useUpdateNodeInternals } from '@xyflow/react';
import type { UpgradeFn } from '@kit/plugin/contract';
import { loadPluginUpgradeAt, resolvePluginBuild } from '@/PluginAPI/loader';
import { useNodeWarning_store } from '@/Store/Node/useNodeWarning_store';
import { getNewerLineDefinition, getNodeDefinitions, getUpgradeLines } from '../definitions';
import type { CustomNode } from '../definitions/types';
import { buildUpgradedNode, describeDroppedEdges, paramsOfNode, transferEdges, type UpgradeTargetDefinition } from '../utils/upgradeNode';
import { pluginIdOfNode } from '../utils/legacyNodeTypes';
import { useCascadeValidation } from './useCascadeValidation';
import { outputTypesOf } from '../utils/selectedTypeOf';

function errorText(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

/** Сколько макрозадач даём React Flow на применение записи, прежде чем признать, что она не осела. */
const COMMIT_ATTEMPTS = 200;

/**
 * Дождаться, когда хранилище React Flow реально содержит записанную ноду: `setNodes` только
 * ставит правку в очередь, которая разбирается при рендере. Условие — нода в сторе та же, что
 * записали (сравнение по объекту `data`: новая нода всегда с новым объектом). Возвращает false,
 * если за `COMMIT_ATTEMPTS` макрозадач очередь так и не разобралась.
 */
async function waitForNodeCommit(reactFlow: ReturnType<typeof useReactFlow>, nodeId: string, data: unknown): Promise<boolean> {
	for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt++) {
		if ((reactFlow.getNode(nodeId) as CustomNode | undefined)?.data === data) return true;
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
	}
	return false;
}

export function useUpgradeNode() {
	const reactFlow = useReactFlow();
	const updateNodeInternals = useUpdateNodeInternals();
	const { cascadeValidation } = useCascadeValidation();

	return useCallback(
		async (nodeId: string): Promise<void> => {
			const warn = useNodeWarning_store.getState().showWarning;

			const start = reactFlow.getNode(nodeId) as CustomNode | undefined;
			// Старый тип v1 (`copyItem`) — id плагина по таблице, если его нет в данных.
			const pluginId = start ? pluginIdOfNode(start) : undefined;
			const fromLine = start?.data.pluginVersion;
			if (!start || !pluginId || !fromLine) return;
			const target = getNewerLineDefinition(pluginId, fromLine) as UpgradeTargetDefinition | null;
			const toLine = target?.pluginVersion;
			if (!target || !toLine) return;
			const label = start.data.label || start.type;

			// 1. Загрузить `upgrade` всех линий цепочки — единственная асинхронная часть.
			// Каждая линия разрешается resolver'ом (use-plugin-catalog): перевод настроек
			// берётся из той же сборки, что будет исполнять ноду.
			const steps: { line: string; upgrade: UpgradeFn | null }[] = [];
			try {
				for (const line of getUpgradeLines(pluginId, fromLine, toLine)) {
					const resolution = await resolvePluginBuild(pluginId, line);
					steps.push({ line, upgrade: await loadPluginUpgradeAt(resolution.protocolPath) });
				}
			} catch (e) {
				warn(`Нода «${label}» осталась на версии ${fromLine}: не загрузился перевод настроек ${pluginId}@${toLine}.\n${errorText(e)}`, 'Нода не обновлена');
				return;
			}

			// 2. Дальше — синхронно и по СВЕЖЕМУ состоянию: пока грузился node.js, ноду могли
			//    поправить, удалить или уже перевести (двойной клик, Ctrl+Z).
			const node = reactFlow.getNode(nodeId) as CustomNode | undefined;
			if (!node || pluginIdOfNode(node) !== pluginId || node.data.pluginVersion !== fromLine) return;

			let params = paramsOfNode(node);
			try {
				let prevLine = fromLine;
				for (const { line, upgrade } of steps) {
					if (upgrade) {
						// Копия: `upgrade` — код плагина, состояние графа он трогать не должен.
						const result = upgrade(structuredClone(params) as Parameters<UpgradeFn>[0], prevLine);
						if (!result || typeof result !== 'object' || Array.isArray(result)) {
							throw new Error(`upgrade линии ${line} вернул не объект настроек`);
						}
						params = result as Record<string, unknown>;
					}
					prevLine = line;
				}
			} catch (e) {
				warn(`Нода «${label}» осталась на версии ${fromLine}: перевод настроек на ${toLine} упал.\n${errorText(e)}`, 'Нода не обновлена');
				return;
			}

			const oldDefinition = (getNodeDefinitions() as UpgradeTargetDefinition[]).find(
				(d) => d.pluginId === pluginId && d.pluginVersion === fromLine,
			);
			const next = buildUpgradedNode(node, target, params, {
				oldDefaultLabel: typeof oldDefinition?.data?.label === 'string' ? oldDefinition.data.label : undefined,
			});

			// Тип источника входящей связи — по его computedOutput, как в `validateConnection`.
			// Несколько типов (mergeToArray: video + audio) — все: новый вход должен принимать каждый.
			const sourceTypeOf = (edge: Edge): string[] => {
				const co = (reactFlow.getNode(edge.source)?.data as CustomNode['data'] | undefined)?.computedOutput as
					| Record<string, { type?: string | string[]; types?: string[] }>
					| null
					| undefined;
				return outputTypesOf(co?.[edge.sourceHandle ?? '']);
			};
			const { edges, dropped } = transferEdges(node, next, reactFlow.getEdges(), sourceTypeOf);
			const droppedText = dropped.length
				? describeDroppedEdges(node, dropped, (id) => reactFlow.getNode(id) as CustomNode | undefined)
				: '';

			// 3. Одна серия правок → один шаг Undo. Снятые рёбра чистит `onEdgesChange`
			//    (handleEdgeRemoval у нод ниже), саму ноду и всё ниже пересчитывает каскад.
			reactFlow.setNodes((nodes) => nodes.map((n) => (n.id === nodeId ? next : n)));
			reactFlow.setEdges(edges);

			// Сначала убеждаемся, что новая нода действительно в сторе, — иначе каскад
			// прочитает старую и запишет её поверх новой (см. шапку файла).
			const committed = await waitForNodeCommit(reactFlow, nodeId, next.data);
			if (!committed) {
				warn(
					`Нода «${label}» переведена на версию ${toLine}, но редактор не применил новую ноду — пересчёт не запускался, проверки связей ниже могут быть неактуальны.\nСохраните граф и откройте окно нод заново.`,
					'Нода переведена без пересчёта',
				);
				return;
			}
			// Ноду могли удалить или перевести повторно, пока ждали коммита.
			const current = reactFlow.getNode(nodeId) as CustomNode | undefined;
			if (current?.data !== next.data) return;
			// Набор хендлов сменился — без этого рёбра рисуются к старым позициям.
			updateNodeInternals(nodeId);
			cascadeValidation(nodeId);

			if (dropped.length) {
				warn(
					`Нода «${label}» переведена на версию ${toLine}. Этим связям в новой версии нет места — они сняты:\n${droppedText}\n\nГраф не сохранён: проверьте и сохраните сами, Ctrl+Z вернёт как было.`,
					'Связи сняты',
				);
			}
		},
		[reactFlow, updateNodeInternals, cascadeValidation],
	);
}
