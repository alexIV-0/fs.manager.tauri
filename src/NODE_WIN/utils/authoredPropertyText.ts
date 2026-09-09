// authoredPropertyText.ts
//
// Авторский текст свойства (имя + подсказка) — тот, что написал автор плагина в
// `ui.json`, до того как пользователь переименовал параметр на ноде.
//
// Держим его НЕ в проекте: `options.json` и так дублирует всё дерево свойств, а
// живой `ui.json` уже разобран в определениях нод (`getNodeDefinitions()` —
// собираются из `loadAllUINodes` на старте NODE_WIN). Отсюда — кнопка «вернуть
// авторскую подсказку» в `EditableTooltip`.
//
// Плагин удалён или сменил версию — авторского текста просто нет, и кнопка не
// показывается: переименование в проекте от этого не страдает.

import { getNodeDefinitions } from '@/NODE_WIN/definitions';

export interface AuthoredPropertyText {
	label?: string;
	tooltip?: string;
}

/**
 * Ищет свойство `propertyId` в определении ноды, из которой она поставлена.
 *
 * Ноду ищем по `type` — он же имя ноды плагина. Если одного плагина загружено
 * несколько версий, `type` совпадёт у всех, поэтому дополнительно сверяем
 * `pluginVersion` из данных самой ноды (у встроенных нод его нет — сверка тогда
 * не нужна).
 */
export function getAuthoredPropertyText(node: any, propertyId: string): AuthoredPropertyText | null {
	if (!node?.type || !propertyId) return null;

	const nodeVersion: string | undefined = node.data?.pluginVersion;
	const defs = getNodeDefinitions();
	const def = defs.find((d: any) => {
		if (d.type !== node.type) return false;
		if (!nodeVersion || !d.pluginVersion) return true;
		return d.pluginVersion === nodeVersion;
	});
	if (!def) return null;

	const authored = (def.data?.properties ?? []).find((p: any) => p.id === propertyId);
	if (!authored) return null;

	return {
		label: authored.controlProps?.label,
		tooltip: authored.controlProps?.tooltip,
	};
}
