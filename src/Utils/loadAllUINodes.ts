// loadAllUINodes.ts
//
// Единая утилита для получения списка UI-нод плагинов в актуальном виде.
// Заменяет предыдущий механизм со снапшотом в localStorage['pluginUINodes'].
//
// Источники правды:
//   - Rust plugin manager (`plugin_manager_get_all_ui_nodes`) — сканирует диск,
//     возвращает ui.json содержимое для всех загруженных плагинов
//   - localStorage['plugins-data'] — состояния enabled/disabled пользователя
//   - localStorage['typeOfNodes'] — переопределение colorType (раскладка по группам)
//   - плагины v2 приходят с `node.json` и переводятся в тот же вид (`pluginNodeV2.ts`)
//
// Используется в NODE_WIN (на старте окна) и в MainTopPanel (Docs модалка).

import { loadFromLocalStorage } from './loadSaveToLS';
import type { PluginUINode } from '@/types/global';
import { localText, type NodeDescription } from '../../kit/plugin/contract';
import { PLUGIN_API_V2, uiNodeFromDescription } from './pluginNodeV2';

export interface CollectedUINode extends PluginUINode {
	pluginEnabled: boolean;
	pluginExists: boolean;
	pluginName: string;
	pluginVersion: string;
	/** Исходное описание ноды из плагина (v2 — `node.json`, ru); у v1 — нет, там `data.comment`. */
	pluginDescription?: string;
}

// Сырой ответ из Rust: snake_case + type вместо node_type (#[serde(rename)])
interface RustUINode {
	id: string;
	type: string;
	position: { x: number; y: number };
	width: number;
	height: number;
	plugin_id?: string;
	plugin_version?: string;
	plugin_path?: string;
	plugin_name?: string;
	ui_type?: string | null;
	data: any;
	/** Описание ноды v2 (заполняет fromV2). */
	description?: string;
}

interface PluginsDataStorage {
	states: Record<string, { enabled: boolean; exists?: boolean; type?: string[]; name?: string }>;
}

interface PatternElement {
	name: string;
	path?: string[];
	inactivePath?: string[];
}

function readEnabledMap(): Map<string, boolean> {
	const map = new Map<string, boolean>();
	try {
		const data = loadFromLocalStorage('plugins-data') as PluginsDataStorage | null;
		if (data?.states) {
			for (const [key, state] of Object.entries(data.states)) {
				map.set(key, state.enabled !== false);
			}
		}
	} catch {}
	return map;
}

function readColorOverrides(): Map<string, string> {
	const overrides = new Map<string, string>();
	try {
		const patterns = loadFromLocalStorage('typeOfNodes') as PatternElement[] | null;
		if (Array.isArray(patterns)) {
			for (const pattern of patterns) {
				for (const entry of pattern.path ?? []) {
					overrides.set(entry, pattern.name);
				}
			}
		}
	} catch {}
	return overrides;
}

/**
 * Плагин v2 приходит из Rust с сырым `node.json` (`data.node`, пометка
 * `data.apiVersion: 2`). Здесь он переводится в прежний вид UI-ноды — дальше по коду
 * NODE_WIN разницы между v1 и v2 нет. Сломанное описание пропускается с предупреждением:
 * одна кривая сборка не должна унести всю палитру.
 */
function fromV2(node: RustUINode): RustUINode | null {
	try {
		const desc = node.data?.node as NodeDescription;
		const ui = uiNodeFromDescription(desc, {
			colorType: node.ui_type ?? node.data?.colorType,
			cost: node.data?.cost,
			costUnit: node.data?.costUnit,
		});
		return { ...node, type: ui.type, width: ui.width, height: ui.height, data: ui.data, description: localText(desc.description, 'ru') };
	} catch (e) {
		console.warn(`[loadAllUINodes] node.json плагина ${node.plugin_id}@${node.plugin_version} не разобран — нода пропущена:`, e);
		return null;
	}
}

export async function loadAllUINodes(): Promise<CollectedUINode[]> {
	const raw = (await window.tauriAPI.invoke<RustUINode[]>('plugins:get-all-ui-nodes')) ?? [];
	const rust = raw.map((n) => (n.data?.apiVersion === PLUGIN_API_V2 ? fromV2(n) : n)).filter((n): n is RustUINode => n !== null);
	const enabledMap = readEnabledMap();
	const colorOverrides = readColorOverrides();

	const result: CollectedUINode[] = [];

	for (const node of rust) {
		const pluginId = node.plugin_id ?? '';
		const pluginVersion = node.plugin_version ?? '';
		const pluginName = node.plugin_name ?? pluginId;
		const key = `${pluginId}@${pluginVersion}`;

		// enabled по умолчанию true — если плагин ни разу не открывали в UI настроек
		if (enabledMap.get(key) === false) continue;

		const fullName = `${pluginName} (${pluginVersion})`;
		const colorType = colorOverrides.get(fullName) ?? node.data?.colorType;

		result.push({
			id: node.id,
			type: node.type,
			position: node.position,
			width: node.width,
			height: node.height,
			pluginId,
			pluginVersion,
			pluginPath: node.plugin_path,
			pluginName,
			...(node.description ? { pluginDescription: node.description } : {}),
			uiType: node.ui_type ?? null,
			data: {
				...node.data,
				colorType,
				pluginId,
				pluginVersion,
			},
			pluginEnabled: true,
			pluginExists: true,
		});
	}

	return result;
}
