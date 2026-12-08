// legacyNodeTypes.ts — старые типы нод v1 → id плагина (use-plugin-catalog, задача 7.2).
//
// У плагина v1 тип ноды — `ui.json` → `type`, и у части плагинов он не совпадал с id
// (`copyFile` → `copyItem`). У v2 тип ноды — id плагина. Пока установлена старая линия,
// её определение само регистрирует старый тип. Когда линии нет (чистая машина без неё в
// наборе, линию сняли), тип никто не регистрирует: React Flow рисовал пустую ноду по
// умолчанию, а проверка графа писала «плагин «copyItem» не установлен» — без пометки
// «Устаревшая версия» и кнопки «Обновить», хотя новая линия того же плагина стоит.
//
// Таблица ниже делает такую ноду обычной нодой старой линии: тип регистрируется на
// GenericNode, проверка графа ищет плагин по id, «Обновить» переводит ноду на последнюю
// линию (тип становится id — `buildUpgradedNode`), связи переносятся по id входов.
//
// ОТКУДА ТАБЛИЦА. Сгенерирована из истории git: все ревизии `plugins-dev/<папка>/ui.json`,
// где `type` ≠ `id` из plugin.json той же ревизии:
//
//   node plugins-dev/_packScripts/release-legacy-plugins.mjs --types
//
// Совпадение с историей проверяет `plugin-legacy-release.test.mjs` (`npm run plug:release:test`).
// Таблица заморожена вместе с линиями v1: новых плагинов v1 нет, у v2 тип = id.
// `joinVA` — тип `join` 0.1 до 2026-05-21 (позже тот же плагин стал `join`).
//
// Модуль чистый — без React и сторов: его гоняют проверки вне программы.

/** Старый тип ноды v1 → id плагина. Ключи — только типы, отличные от id. */
export const LEGACY_NODE_TYPES: Readonly<Record<string, string>> = Object.freeze({
	AEprocess: 'aeProcess',
	AIParserVid: 'AIparser',
	AIRevoicer: 'AIrevoicer',
	AIStyledVid: 'AIstyledVid',
	ComfyUI: 'AIcomfyUI',
	ComfyUI_v2: 'AIcomfyUI_v2',
	ConvertFile: 'convertFile_v1',
	ConvertFile_v2: 'convertFile_v2',
	FileInfo: 'fileInfo',
	MohoProject: 'mohoProject',
	MohoRender: 'mohoRender',
	Txt2String: 'txt2string',
	copyItem: 'copyFile',
	joinVA: 'join',
	jsCodeNode: 'jsCode',
});

/** id плагина по старому типу ноды или undefined (тип не из таблицы). */
export function legacyPluginIdOf(type: string | undefined): string | undefined {
	return type !== undefined && Object.prototype.hasOwnProperty.call(LEGACY_NODE_TYPES, type) ? LEGACY_NODE_TYPES[type] : undefined;
}

/**
 * id плагина ноды графа: из данных ноды (`pluginId` пишется с момента появления нод), иначе
 * по таблице старых типов. Встроенные ноды (`mainSearch`, `description`…) — undefined.
 */
export function pluginIdOfNode(node: { type?: string; data?: { pluginId?: unknown } | null }): string | undefined {
	const fromData = node.data?.pluginId;
	if (typeof fromData === 'string' && fromData) return fromData;
	return legacyPluginIdOf(node.type);
}

/**
 * Старые типы, которые нужно зарегистрировать дополнительно: тип из таблицы, своего
 * определения нет (его линия не установлена), а у плагина есть хоть одна установленная
 * линия. Нода такого типа рисуется GenericNode и получает пометку «Устаревшая версия».
 * Тип плагина, которого нет вовсе, не добавляется — как у нод любого не установленного плагина.
 */
export function legacyTypesToRegister(definitions: readonly { type?: string; pluginId?: string }[]): string[] {
	const types = new Set(definitions.map((d) => d.type).filter((t): t is string => typeof t === 'string'));
	const plugins = new Set(definitions.map((d) => d.pluginId).filter((p): p is string => typeof p === 'string'));
	return Object.keys(LEGACY_NODE_TYPES).filter((type) => !types.has(type) && plugins.has(LEGACY_NODE_TYPES[type]));
}
