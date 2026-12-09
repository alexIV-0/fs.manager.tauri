import { create } from 'zustand';
import { commands } from '@/Utils/specta';
import type { PluginBuildStatus } from '@/bindings';

/**
 * Действующие сборки плагинов для NODE_WIN (use-plugin-catalog, задача 5.6): какую
 * сборку каждой линии выбирает resolver — номер, источник, пометка «вручную».
 *
 * Свой стор окна: сторы MAIN_WIN здесь не видны (другой JS-realm). Источник тот же, что
 * у «Настройки → Plugins», — `plugin_catalog_status`. Обновляется вместе с нодами плагинов:
 * при открытии окна и по `plugins-changed` (`NODE_WIN/index.tsx`).
 *
 * Не персистентный: состояние живёт в Rust, окно его только показывает.
 */
type PluginBuildsState = {
	/** Действующая сборка по ключу `id@линия`. */
	active: Map<string, PluginBuildStatus>;
	currentSet: number | null;
	starterSet: number | null;
	load: () => Promise<void>;
};

export const usePluginBuilds_store = create<PluginBuildsState>((set) => ({
	active: new Map(),
	currentSet: null,
	starterSet: null,
	load: async () => {
		try {
			const r = await commands.pluginCatalogStatus();
			if (r.status !== 'ok') {
				console.warn('[pluginBuilds] состояние каталога не прочитано:', r.error);
				return;
			}
			const active = new Map<string, PluginBuildStatus>();
			for (const build of r.data.builds) {
				if (build.active) active.set(`${build.id}@${build.line}`, build);
			}
			set({ active, currentSet: r.data.currentSet, starterSet: r.data.starterSet });
		} catch (e) {
			// Без сведений о сборках палитра работает как раньше — только без пометок.
			console.warn('[pluginBuilds] состояние каталога не прочитано:', e);
		}
	},
}));

/** Действующая сборка линии плагина или null (встроенная нода / сведений нет). */
export const usePluginBuild = (pluginId: string | undefined, line: string | undefined): PluginBuildStatus | null =>
	usePluginBuilds_store((s) => (pluginId && line ? (s.active.get(`${pluginId}@${line}`) ?? null) : null));
