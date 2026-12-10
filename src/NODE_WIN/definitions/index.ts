// buildNodeDefinitions.ts
import { mainSearch } from './mainSearch';
import { description } from './description';
import { spy } from './spy';
import { preview } from './preview';
import type { CollectedUINode } from '@/Utils/loadAllUINodes';
import { compareLines, latestLines, linesBetween } from '../utils/pluginLines';
import { useSyncExternalStore } from 'react';

// Глобальная переменная для хранения нод
let nodeDefinitionsCache: any[] | null = null;

/**
 * Функция сборки нод из встроенных определений и плагинов
 * @param pluginNodes - UI ноды плагинов из localStorage
 */
export function buildNodeDefinitions(pluginNodes: CollectedUINode[] = []) {
	// console.log('🎨 [buildNodeDefinitions] Starting build...');

	// 1. Встроенные ноды
	const builtInNodes = [mainSearch, description, spy, preview];
	// console.log('[buildNodeDefinitions] Built-in nodes:', builtInNodes.length);

	// 2. Преобразуем плагинные UI ноды в формат node definitions
	const pluginNodeDefinitions = pluginNodes.map((uiNode) => {
		// console.log(`[buildNodeDefinitions] Converting plugin node:`, {
		// 	type: uiNode.type,
		// 	label: uiNode.data?.label,
		// 	colorType: uiNode.data?.colorType,
		// 	enabled: uiNode.pluginEnabled,
		// });

		// Возвращаем в том же формате, что и встроенные ноды
		return {
			id: `${uiNode.type}@${uiNode.pluginVersion}`, // 🔥 ДОБАВЛЯЕМ ID = TYPE для key
			type: uiNode.type,
			width: uiNode.width,
			height: uiNode.height,
			component: (uiNode as any).component, // ← добавить
			data: {
				...uiNode.data,
				// colorType уже подменён в loadAllUINodes
			},
			// Дополнительные метаданные плагина
			pluginId: uiNode.pluginId,
			pluginVersion: uiNode.pluginVersion,
			pluginName: uiNode.pluginName,
			// Исходное описание — для справки по клику на версию в шапке (NodePluginInfo).
			pluginDescription: uiNode.pluginDescription,
		};
	});

	// console.log('[buildNodeDefinitions] Plugin nodes:', pluginNodeDefinitions.length);

	// 3. Объединяем
	const allNodes = [...builtInNodes, ...pluginNodeDefinitions];

	// console.log('[buildNodeDefinitions] ✅ Final nodes:', {
	// 	total: allNodes.length,
	// 	builtIn: builtInNodes.length,
	// 	plugin: pluginNodeDefinitions.length,
	// 	nodeTypes: allNodes.map((n) => ({ type: n.type, label: n.data?.label })),
	// });

	// 4. Сохраняем в кэш
	nodeDefinitionsCache = allNodes;
	multiVersionPluginsCache = null; // сбросить при перестроении
	latestLinesCache = null;
	addableDefinitionsCache = null;
	bumpDefinitionsRevision();
	return allNodes;
}

// ── Ревизия определений ───────────────────────────────────────────────────────
//
// Определения — модульный кеш, не стор: компоненты, которые читают его в рендере
// (боковая панель, пометка устаревшей линии на ноде, версия в шапке), без подписки не
// узнают, что `plugins-changed` перестроил его — сменился набор, пришла новая линия,
// сняли ручную сборку. Ревизия растёт на каждой перестройке; компонент берёт её
// хуком и кладёт в зависимости своих `useMemo`.

let definitionsRevision = 0;
const revisionListeners = new Set<() => void>();

function bumpDefinitionsRevision() {
	definitionsRevision += 1;
	revisionListeners.forEach((listener) => listener());
}

function subscribeDefinitions(listener: () => void) {
	revisionListeners.add(listener);
	return () => {
		revisionListeners.delete(listener);
	};
}

/** Номер перестройки определений: компонент перерисуется, когда их перестроят. */
export function useNodeDefinitionsRevision(): number {
	return useSyncExternalStore(subscribeDefinitions, () => definitionsRevision);
}

// Функция для получения нод (всегда возвращает кэш)
export function getNodeDefinitions() {
	if (!nodeDefinitionsCache) {
		// console.warn('⚠️ Node definitions not initialized, returning empty array');
		return [];
	}
	return nodeDefinitionsCache;
}

// Возвращает Set pluginId, у которых загружено несколько версий
let multiVersionPluginsCache: Set<string> | null = null;

export function getMultiVersionPlugins(): Set<string> {
	if (multiVersionPluginsCache) return multiVersionPluginsCache;
	if (!nodeDefinitionsCache) return new Set();

	const versionsByPlugin = new Map<string, Set<string>>();
	for (const node of nodeDefinitionsCache) {
		const pid = (node as any).pluginId;
		const pver = (node as any).pluginVersion;
		if (!pid || !pver) continue;
		if (!versionsByPlugin.has(pid)) versionsByPlugin.set(pid, new Set());
		versionsByPlugin.get(pid)!.add(pver);
	}

	multiVersionPluginsCache = new Set<string>();
	for (const [pid, versions] of versionsByPlugin) {
		if (versions.size > 1) multiVersionPluginsCache.add(pid);
	}
	return multiVersionPluginsCache;
}

// Функция для проверки инициализации
export function isNodeDefinitionsInitialized() {
	return nodeDefinitionsCache !== null;
}

// ── Линии плагина (add-plugin-catalog, решение 3а) ─────────────────────────────
//
// В наборе может лежать несколько линий одного плагина (`fileInfo` 0.1 и 0.2). Все они
// остаются в определениях: по ним регистрируются типы нод (`useFlowTypes`), сверяется
// граф (`flowValidation`) и работают ноды старых графов. А вот НОВЫЕ ноды ставятся
// только из последней линии — списки добавления берут `getAddableNodeDefinitions`.

type NodeDefinition = ReturnType<typeof getNodeDefinitions>[number] & { pluginId?: string; pluginVersion?: string };

let latestLinesCache: Map<string, string> | null = null;
let addableDefinitionsCache: NodeDefinition[] | null = null;

function getLatestLines(): Map<string, string> {
	if (!latestLinesCache) latestLinesCache = latestLines(getNodeDefinitions() as NodeDefinition[]);
	return latestLinesCache;
}

/** Определение последней линии плагина или undefined (плагина нет / выключен). */
export function getLatestLineDefinition(pluginId: string): NodeDefinition | undefined {
	const line = getLatestLines().get(pluginId);
	if (line === undefined) return undefined;
	return (getNodeDefinitions() as NodeDefinition[]).find((d) => d.pluginId === pluginId && d.pluginVersion === line);
}

/**
 * Более новая линия для ноды на `pluginVersion` — определение последней линии, если она
 * новее; иначе null. Нода, чьей линии больше нет в наборе, тоже получает новую.
 */
export function getNewerLineDefinition(pluginId: string, pluginVersion: string): NodeDefinition | null {
	const latest = getLatestLineDefinition(pluginId);
	if (!latest?.pluginVersion) return null;
	return compareLines(latest.pluginVersion, pluginVersion) > 0 ? latest : null;
}

/** Установленные линии плагина после `fromLine` до `toLine` включительно — цепочка `upgrade`. */
export function getUpgradeLines(pluginId: string, fromLine: string, toLine: string): string[] {
	return linesBetween(getNodeDefinitions() as NodeDefinition[], pluginId, fromLine, toLine);
}

/** Определения для списков добавления: встроенные ноды и последняя линия каждого плагина. */
export function getAddableNodeDefinitions(): NodeDefinition[] {
	if (addableDefinitionsCache) return addableDefinitionsCache;
	const latest = getLatestLines();
	addableDefinitionsCache = (getNodeDefinitions() as NodeDefinition[]).filter(
		(d) => !d.pluginId || !d.pluginVersion || latest.get(d.pluginId) === d.pluginVersion,
	);
	return addableDefinitionsCache;
}

/**
 * Определение для НОВОЙ ноды по id (`type@линия`) или типу. У плагина — всегда последняя
 * линия: список недавних в Tab хранит тип, и тип старой линии иначе поставил бы старую.
 */
export function findAddableDefinition(key: string): NodeDefinition | undefined {
	const defs = getNodeDefinitions() as NodeDefinition[];
	const found = defs.find((d) => (d.id ?? d.type) === key) ?? defs.find((d) => d.type === key);
	if (!found?.pluginId) return found;
	return getLatestLineDefinition(found.pluginId) ?? found;
}
