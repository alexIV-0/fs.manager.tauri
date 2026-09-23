// singletonGuard — нода, которой во флоу положено быть в единственном экземпляре.
//
// Флаг `data.singleton: true` в `ui.json` плагина. Не путать с `data.isUnique`: тот
// про ШАПКУ (у ноды нет кнопки удаления и переключателя — так помечены корневые
// `mainSearch` и `description`), а этот про КОЛИЧЕСТВО на холсте.
//
// Зачем: `checkFolder` описывает форму сборки элемента для сайта, и форма может быть
// только одна. Две такие ноды в графе — это два разных ответа на вопрос «что должно
// лежать в папке», и выбрать между ними нечем ни сайту, ни человеку.
//
// Защита стоит в ДВУХ слоях, и это не перестраховка:
//   1. добавление на холст (`useDragAndDrop`, `useQuickAdd`) — чтобы вторая нода не
//      появилась вообще;
//   2. сборка сайдкара при сохранении (`syncSiteFormSidecar`) — чтобы сайт никогда не
//      получил форму из неоднозначного графа, даже если тот приехал из старого
//      проекта, был собран до введения флага или правился руками в options.json.
//
// Первый слой можно обойти (загрузить чужой флоу), второй — нет.

import type { Node } from '@xyflow/react';

/** У определения ноды стоит флаг «во флоу только одна». */
export function isSingletonNode(reference: { data?: unknown }): boolean {
	return (reference?.data as { singleton?: boolean } | undefined)?.singleton === true;
}

/**
 * Такая нода уже есть на холсте? Возвращает найденную, чтобы зовущий мог о ней сказать.
 *
 * Сравнение по `type`: именно он определяет, какой плагин исполнится, и именно по нему
 * ищут ноду сайдкары (`syncSiteFormSidecar`, `syncTgSearchSidecar`). Сравнивать по
 * `id` определения (`type@version`) было бы строже, но тогда две версии одного плагина
 * считались бы разными нодами — а для сайта они обе `checkFolder`.
 */
export function findSingletonDuplicate(
	nodes: Node[],
	reference: { type?: string; data?: unknown },
): Node | undefined {
	if (!isSingletonNode(reference) || !reference.type) return undefined;
	return nodes.find((n) => n.type === reference.type);
}
