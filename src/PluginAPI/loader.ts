// Plugin loader для renderer'а. Динамически импортирует JS-модуль плагина через
// кастомный `plugin://` Tauri-протокол. Rust на лету переписывает `node:*` импорты
// на `@plugin-api/*` полифилы.
//
// Платформенная разница: в Tauri v2 кастомные URI-схемы доступны как `plugin://localhost/...`
// только на macOS/iOS. На Windows/Linux/Android WebView не поддерживает регистрацию
// произвольных схем — Tauri проксирует их через `http://plugin.localhost/...`.
// Используем `convertFileSrc(path, 'plugin')` — он строит правильный URL для каждой платформы.

import { convertFileSrc } from '@tauri-apps/api/core';
import { nanoid } from 'nanoid';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import type { ComponentType } from 'react';
import { PLUGIN_FILES, WINDOW_HOST_GLOBAL, type NodeDescription, type UpgradeFn, type WindowProps } from '@kit/plugin/contract';

/** Что из plugin.json нужно загрузчику: формат и точка входа. */
export interface PluginManifestInfo {
	/** 1 — старый формат (точка входа из `main`), 2 — переносимый (`run.js`, `node.json`). */
	apiVersion: number;
	mainFile: string;
	/** Необязательные файлы v2; окну нужны пометки window/windowCss. */
	files?: { upgrade?: boolean; graph?: boolean; window?: boolean; windowCss?: boolean };
}

const manifestCache = new Map<string, PluginManifestInfo>();

// Описания нод v2 (`node.json`): маленькие и неизменные в пределах сборки.
const nodeDescriptionCache = new Map<string, NodeDescription>();

// Кэш module-instance'ов для плагинов НОВОГО стиля (без `onLoad`), см. loadPlugin.
const moduleCache = new Map<string, any>();

// Окна v2: один React-компонент на сборку; Promise схлопывает одновременные открытия.
const windowModuleCache = new Map<string, Promise<ComponentType<WindowProps>>>();

function pluginUrl(relPath: string): string {
	// relPath: "<key>/<file>" — без ведущего слэша.
	return convertFileSrc(relPath.replace(/^\/+/, ''), 'plugin');
}

/**
 * Загружает плагин и возвращает его module-объект.
 *
 * Два режима, и определяются они по наличию экспорта `onLoad`:
 *
 * • НОВЫЙ стиль (нет `onLoad`) — плагин берёт `sendToMW` и host-сервисы из
 *   третьего аргумента (`ctx`), module-local состояния у него нет. Значит инстанс
 *   можно переиспользовать: кэшируем и грузим один раз.
 *
 * • СТАРЫЙ стиль (есть `onLoad`) — бандл хранит module-local `_bound`, куда
 *   processItem биндит per-execution `sendToMW`. Два параллельных вызова одного
 *   плагина делили бы этот `_bound`, и логи второго уходили бы первому item'у.
 *   Поэтому для таких плагинов сохраняем cache-bust: свежий инстанс на вызов.
 *
 * Почему это важно, а не косметика: ES-модули, загруженные динамическим импортом,
 * НЕЛЬЗЯ выгрузить — module map держит их до перезагрузки окна. Прогон 500 файлов
 * через 5 нод оставлял 2500 забытых копий бандла. Для новых плагинов копия одна.
 *
 * Оговорка: на первом параллельном всплеске (несколько item'ов стартуют разом, кэш
 * ещё пуст) создастся до N инстансов по числу параллельных вызовов, дальше живёт
 * один. Дедуплицировать in-flight промисом нельзя: для СТАРОГО стиля это вернуло бы
 * ровно ту гонку за `_bound`, от которой защищает cache-bust, а стиль известен
 * только после загрузки. Потолок N на плагин за сессию — приемлемо.
 *
 * Манифест (plugin.json) кэшируется всегда — он маленький и не источник гонок.
 */
export async function loadPlugin(pluginId: string, version: string, execToken?: string): Promise<any> {
	const key = `${pluginId}@${version}`;

	const cached = moduleCache.get(key);
	if (cached) return cached;

	const manifestEntry = await loadPluginManifest(pluginId, version);

	const baseUrl = pluginUrl(`${key}/${manifestEntry.mainFile}`);
	const token = execToken ?? `${Date.now()}-${nanoid(6)}`;
	const moduleUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}inst=${encodeURIComponent(token)}`;
	// /* @vite-ignore */ — Vite не должен пытаться bundle'ить runtime-плагины
	const mod = await import(/* @vite-ignore */ moduleUrl);

	// Кэшируем только плагины без module-local состояния. Наличие `onLoad` —
	// признак старого стиля: там состояние есть, переиспользовать нельзя.
	if (typeof mod?.onLoad !== 'function') {
		moduleCache.set(key, mod);
	}
	return mod;
}

/**
 * Формат и точка входа сборки (plugin.json, кэшируется). У v2 `main` нет: точка входа
 * всегда `run.js` (kit/plugin/contract.ts, PLUGIN_FILES).
 */
export async function loadPluginManifest(pluginId: string, version: string): Promise<PluginManifestInfo> {
	const key = `${pluginId}@${version}`;
	const cached = manifestCache.get(key);
	if (cached) return cached;
	const manifest = JSON.parse(await fetchPluginText(`${key}/${PLUGIN_FILES.manifest}`));
	const apiVersion = Number(manifest.apiVersion) || 1;
	const entry: PluginManifestInfo = {
		apiVersion,
		mainFile: apiVersion === 2 ? PLUGIN_FILES.run : manifest.main || `${pluginId}.js`,
		files: manifest.files,
	};
	manifestCache.set(key, entry);
	return entry;
}

/** Описание ноды сборки v2 (`node.json`). Нужно движку обработки: поля, умолчания, условия. */
export async function loadNodeDescription(pluginId: string, version: string): Promise<NodeDescription> {
	const key = `${pluginId}@${version}`;
	const cached = nodeDescriptionCache.get(key);
	if (cached) return cached;
	const desc = JSON.parse(await fetchPluginText(`${key}/${PLUGIN_FILES.node}`)) as NodeDescription;
	nodeDescriptionCache.set(key, desc);
	return desc;
}

/** CSS сборки подключается один раз; все его селекторы ограничены .ffw-window. */
async function ensureWindowCss(key: string): Promise<void> {
	if (typeof document === 'undefined') return;
	const marker = `ffw-window-css:${key}`;
	if (Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[data-ffw-window-css]')).some((link) => link.dataset.ffwWindowCss === marker)) return;
	await new Promise<void>((resolve, reject) => {
		const link = document.createElement('link');
		link.rel = 'stylesheet';
		link.dataset.ffwWindowCss = marker;
		link.href = pluginUrl(`${key}/${PLUGIN_FILES.windowCss}`);
		link.onload = () => resolve();
		link.onerror = () => {
			link.remove();
			reject(new Error(`${key}/${PLUGIN_FILES.windowCss}: стили окна не загрузились`));
		};
		document.head.appendChild(link);
	});
}

/**
 * Окно v2 через тот же plugin://, что run.js. Порядок важен: React хозяина кладётся в
 * globalThis ДО import(), CSS подключается один раз на сборку, дальше модуль кэшируется.
 */
export async function loadPluginWindow(pluginId: string, version: string): Promise<ComponentType<WindowProps>> {
	const key = `${pluginId}@${version}`;
	const cached = windowModuleCache.get(key);
	if (cached) return cached;
	const pending = (async () => {
		const manifest = await loadPluginManifest(pluginId, version);
		if (manifest.apiVersion !== 2 || manifest.files?.window !== true) throw new Error(`${key}: у сборки нет window.js`);
		if (manifest.files.windowCss === true) await ensureWindowCss(key);
		(globalThis as any)[WINDOW_HOST_GLOBAL] = { React, jsxRuntime };
		const baseUrl = pluginUrl(`${key}/${PLUGIN_FILES.window}`);
		const moduleUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}inst=${encodeURIComponent(`${Date.now()}-${nanoid(6)}`)}`;
		const mod = await import(/* @vite-ignore */ moduleUrl);
		if (!mod?.default) throw new Error(`${key}/${PLUGIN_FILES.window}: нет React-компонента export default`);
		return mod.default as ComponentType<WindowProps>;
	})();
	windowModuleCache.set(key, pending);
	try {
		return await pending;
	} catch (e) {
		windowModuleCache.delete(key);
		throw e;
	}
}

function removeWindowCss(keyPrefix?: string): void {
	if (typeof document === 'undefined') return;
	for (const link of Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[data-ffw-window-css]'))) {
		const key = link.dataset.ffwWindowCss?.slice('ffw-window-css:'.length) ?? '';
		if (!keyPrefix || key === keyPrefix || key.startsWith(`${keyPrefix}@`)) link.remove();
	}
}

/**
 * Сбрасывает кэши плагина. Чистить ВСЕ обязательно (манифест, модуль, описание v2): после пересборки через
 * PluginBuilder (`plugin_build`) закэшированный module-instance иначе продолжит
 * отдавать старый код, и правка «не применится» без перезапуска окна.
 *
 * Полностью выгрузить старый инстанс из module map браузера нельзя — но
 * следующий `loadPlugin` создаст новый по cache-bust URL и закэширует уже его.
 */
export function clearPluginCache(pluginId?: string, version?: string): void {
	const caches: Map<string, unknown>[] = [manifestCache, moduleCache, nodeDescriptionCache, windowModuleCache];
	if (!pluginId) {
		for (const c of caches) c.clear();
		removeWindowCss();
		return;
	}
	if (!version) {
		for (const c of caches) {
			for (const k of Array.from(c.keys())) {
				if (k.startsWith(`${pluginId}@`)) c.delete(k);
			}
		}
		removeWindowCss(pluginId);
		return;
	}
	const key = `${pluginId}@${version}`;
	for (const c of caches) c.delete(key);
	removeWindowCss(key);
}

/**
 * `upgrade` сборки (`node.js`, kit/plugin/contract.ts → `UpgradeFn`): перевод сохранённых
 * настроек с прошлой линии. Зовёт его кнопка «Обновить» у ноды старой линии (NODE_WIN,
 * `hooks/useUpgradeNode.ts`). Сборка v1 или v2 без `files.upgrade` — null: настройки
 * переходят как есть.
 *
 * Не кэшируется и грузится с cache-bust: кнопку жмут редко, а после пересборки плагина
 * (`plugin_build`) нужен свежий код, не копия из module map.
 */
export async function loadPluginUpgrade(pluginId: string, version: string): Promise<UpgradeFn | null> {
	const key = `${pluginId}@${version}`;
	const manifest = JSON.parse(await fetchPluginText(`${key}/${PLUGIN_FILES.manifest}`));
	if (Number(manifest.apiVersion) !== 2 || manifest.files?.upgrade !== true) return null;
	const baseUrl = pluginUrl(`${key}/${PLUGIN_FILES.upgrade}`);
	const moduleUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}inst=${encodeURIComponent(`${Date.now()}-${nanoid(6)}`)}`;
	const mod = await import(/* @vite-ignore */ moduleUrl);
	if (typeof mod?.upgrade !== 'function') {
		throw new Error(`${key}/${PLUGIN_FILES.upgrade}: в plugin.json объявлен files.upgrade, а функции upgrade нет`);
	}
	return mod.upgrade as UpgradeFn;
}

async function fetchPluginText(path: string): Promise<string> {
	const url = pluginUrl(path);
	const res = await fetch(url);
	if (!res.ok) throw new Error(`plugin:// fetch failed ${res.status} for ${path}`);
	return await res.text();
}
