// pluginBuildText.ts — слова про сборки плагинов каталога (use-plugin-catalog, задачи 5.5 и 5.6).
//
// Одни и те же слова в «Настройки → Plugins» (MAIN_WIN) и в боковой панели NODE_WIN: окна —
// разные JS-realm'ы, но говорить об одной сборке должны одинаково. Модуль чистый — только
// типы из привязок, без сторов и React.

import type { PluginBuildSource, PluginBuildStatus } from '@/bindings';

/** Откуда сборка — человеческими словами. */
export const BUILD_SOURCE_LABEL: Record<PluginBuildSource, string> = {
	set: 'из набора',
	starter: 'стартовый набор',
	manual: 'вручную',
	dev: 'разработка',
	legacy: 'старая установка 0.3',
	system: 'системный',
};

/**
 * Источник сборки с номером набора, если он известен: «набор 12», «прошлый набор»,
 * «стартовый набор 11», «вручную»…
 */
export function buildSourceText(build: PluginBuildStatus, sets: { currentSet?: number | null; starterSet?: number | null } = {}): string {
	switch (build.source) {
		case 'set':
			if (build.inCurrent) return sets.currentSet != null ? `набор ${sets.currentSet}` : 'из набора';
			// Сборка набора, которой нет в текущем: её оставила уборка (последняя сборка
			// линии — на ней работают ноды линии, снятой с набора) или держит незавершённая задача.
			return 'прошлый набор';
		case 'starter':
			return sets.starterSet != null ? `стартовый набор ${sets.starterSet}` : BUILD_SOURCE_LABEL.starter;
		default:
			return BUILD_SOURCE_LABEL[build.source];
	}
}

/** «Линия 0.2 · сборка 0.2.1 · набор 12» — подсказка у сборки. */
export function buildTitle(build: PluginBuildStatus, sets: { currentSet?: number | null; starterSet?: number | null } = {}): string {
	const parts = [`Линия ${build.line}`];
	if (build.version !== build.line) parts.push(`сборка ${build.version}`);
	parts.push(buildSourceText(build, sets));
	if (build.heldByTasks.length > 0) parts.push('держит задача');
	return parts.join(' · ');
}

/**
 * Можно ли снять сборку кнопкой: только ручную (`.dev`), оставшуюся от 0.3 и dev-сборку
 * разработчика. Сборки набора убирает каталог, стартовые и системные лежат в ресурсах
 * программы — у них кнопки нет (Rust такое удаление тоже отклоняет).
 */
export function isRemovableBuild(build: PluginBuildStatus): boolean {
	return build.source === 'manual' || build.source === 'legacy' || build.source === 'dev';
}

/** Сборки по ключу `id@линия` — так плагины лежат в списках окон. */
export function buildsByLine(builds: readonly PluginBuildStatus[]): Map<string, PluginBuildStatus[]> {
	const map = new Map<string, PluginBuildStatus[]>();
	for (const build of builds) {
		const key = `${build.id}@${build.line}`;
		const list = map.get(key);
		if (list) list.push(build);
		else map.set(key, [build]);
	}
	return map;
}
