// Сборка плагина формата v2 (`"apiVersion": 2` в plugin.json). Зовётся из
// build-plugin.js; v1 собирается там же, как раньше. openspec/changes/add-portable-plugins.
//
// Исходник plugins-dev/<id>/:
//   plugin.json  id, name, version (линия), apiVersion: 2,
//                [colorType, description, platforms, minApp, window, copyAssets (только machine),
//                 needs — метки машины сверх colorType (MACHINE_LABELS договора)]
//   node.ts      export default defineNode({...}); [export function upgrade(params, fromLine)]
//   run.ts       export default defineRun<typeof node>(async ({ inputs, params }, ctx) => …)
//   graph.ts     необязательно — сборщик команды ffmpeg
//   window.tsx   необязательно — React-окно настроек на kit/ui
//   layer.ts     необязательно — слой сцены (export default { type, create }); плагин без
//                node.ts/run.ts, но с layer.ts — плагин-слой (add-chart-plugin)
//   scene.ts     необязательно — сцена эфира (export default createScene); плагин без
//                node.ts/run.ts, но со scene.ts — плагин «Сцена» (add-stream-runner): только
//                веб-API, всё остальное даёт хозяин (SceneHost договора)
//
// Состав: пара node.ts + run.ts (нода), layer.ts (слой), scene.ts (сцена); слой можно и рядом с
// нодой. graph.ts и window.tsx — части ноды.
//
// Сборка distr-plugins/<id>@<линия>/ (состав — kit/plugin/contract.ts, PLUGIN_FILES):
//   plugin.json  PluginManifestV2 с files
//   node.json    описание ноды: node.ts выполняется при сборке, результат — данные
//   run.js       ESM, export default, без импортов
//   node.js      upgrade (если есть)
//   graph.js     (если есть graph.ts)
//   window.js    React даёт хозяин через globalThis.__ffwHost (если есть window.tsx)
//   window.css   Tailwind только внутри .ffw-window, без base/preflight
//   layer.js     ESM, export default { type, create }, без импортов (если есть layer.ts)
//   scene.js     ESM, export default createScene, без импортов, без React и следов программы
//   <имя>.part.js части сборки слоя (`<имя>.part.ts`, add-chart-3d Д4): ESM без импортов, сжатые;
//                список — files.parts; грузит хозяин (`LayerEnv.loadPart`) по требованию слоя
//   <assets>     copyAssets с той же структурой, только у ноды без site
//
// Код v2 работает и в WebView программы, и на сервере сайта, поэтому ему запрещены
// `node:*`, встроенные модули Node и модули программы (src/). Разрешены свой код и kit/.

import esbuild from 'esbuild';
import path from 'path';
import fs from 'fs/promises';
import os from 'os';
import { builtinModules, createRequire } from 'module';
import { existsSync, realpathSync, constants as fsConstants } from 'fs';
import { pathToFileURL } from 'url';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { DEFAULT_MIN_APP, MACHINE_MANIFEST_EXTRAS, PART_NAME, PLUGIN_FILES, findImports, hasDefaultExport, partFileName, sceneForbiddenTraces, validateManifestV2, validateNodeDescription } from './v2-format.js';
import { hashPluginDirectory } from './plugin-hash.js';

const require = createRequire(import.meta.url);
const kitTailwindPreset = require('../../kit/tailwind-preset.cjs');

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, m.split('/')[0]]));

/** Ошибка сборки для человека: без стека, с перечнем причин. */
class BuildError extends Error {}

/**
 * Страж импортов v2. Разрешено: свой код плагина, kit/, сторонние пакеты (собираются
 * внутрь). Запрещено: node:*, встроенные модули Node, модули программы.
 */
function guardPlugin({ root, pluginDir }) {
	const kitDir = path.join(root, 'kit');
	const inside = (p, dir) => p === dir || p.startsWith(dir + path.sep);
	const rel = (p) => (p ? path.relative(root, p) : '?');
	return {
		name: 'v2-imports-guard',
		setup(build) {
			build.onResolve({ filter: /.*/ }, (args) => {
				if (args.kind === 'entry-point') return undefined;
				const spec = args.path;
				const fromPackage = args.importer.includes(`${path.sep}node_modules${path.sep}`);

				if (spec.startsWith('node:') || BUILTINS.has(spec) || BUILTINS.has(spec.split('/')[0])) {
					return {
						errors: [
							{
								text:
									`импорт «${spec}» в ${rel(args.importer)}: в плагине v2 нельзя node:* и встроенные модули Node — ` +
									`код работает и в программе, и на сервере сайта. Путь — kit/utils/fileName, файлы и ffmpeg — через ctx.`,
							},
						],
					};
				}
				if (spec.startsWith('@/') || spec.startsWith('@plugin-api/')) {
					return { errors: [{ text: `импорт «${spec}» в ${rel(args.importer)}: модули программы плагину v2 недоступны — общее кладётся в kit/.` }] };
				}
				if (spec.startsWith('@kit/')) {
					// Алиас kit/ — как в tsconfig программы.
					return { path: resolveWithExt(path.join(kitDir, spec.slice('@kit/'.length))) };
				}
				if (!fromPackage && (spec.startsWith('.') || path.isAbsolute(spec))) {
					const target = path.resolve(args.resolveDir, spec);
					if (!inside(target, pluginDir) && !inside(target, kitDir)) {
						return {
							errors: [
								{
									text:
										`импорт «${spec}» в ${rel(args.importer)} ведёт в ${rel(target)}: плагину v2 можно только свой код и kit/. ` +
										`Модули программы (src/) недоступны — нужное общее переносится в kit/.`,
								},
							],
						};
					}
				}
				return undefined;
			});
		},
	};
}

/** Путь модуля kit/ с расширением (esbuild не дописывает его к пути из onResolve). */
function resolveWithExt(base) {
	for (const ext of ['', '.ts', '.tsx', '.js', '/index.ts']) {
		const p = base + ext;
		if (existsSync(p) && (ext !== '' || /\.[cm]?[jt]sx?$/.test(p))) return p;
	}
	return base;
}

/**
 * React и JSX-runtime — не часть сборки. Виртуальные ESM-модули лишь реэкспортируют
 * объект хозяина, который ставится ДО import(window.js). Список имён берём из установленного
 * React: так работают и `import * as React`, и именованные импорты внутри Radix/kit-ui.
 */
function hostReactPlugin() {
	const namespace = 'ffw-host-react';
	const modules = {
		react: { key: 'React', names: Object.keys(require('react')) },
		'react/jsx-runtime': { key: 'jsxRuntime', names: Object.keys(require('react/jsx-runtime')) },
	};
	return {
		name: namespace,
		setup(build) {
			build.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, (args) => ({ path: args.path, namespace }));
			build.onLoad({ filter: /.*/, namespace }, (args) => {
				const mod = modules[args.path];
				const names = mod.names.filter((name) => name !== 'default' && /^[A-Za-z_$][\w$]*$/.test(name));
				const contents = [
					`const host = globalThis.__ffwHost;`,
					`if (!host?.${mod.key}) throw new Error(${JSON.stringify(`Окно плагина: хозяин не установил globalThis.__ffwHost.${mod.key}`)});`,
					`const value = host.${mod.key};`,
					'export default value;',
					...names.map((name) => `export const ${name} = value[${JSON.stringify(name)}];`),
				].join('\n');
				return { contents, loader: 'js' };
			});
		},
	};
}

/**
 * Файлы kit/, которые реально попали в window.js (по metafile esbuild), — абсолютные пути.
 * Только их Tailwind и просматривает: новый или изменённый файл kit/ui, которым окно не
 * пользуется, не меняет его window.css, а значит и хеш сборки — в каталог уходят только
 * плагины, у которых что-то поменялось (раньше просматривался весь kit/ui, и любой новый
 * файл там давал новые сборки всем плагинам с окном).
 */
function bundledKitFiles(ctx, result) {
	const kitDir = path.join(path.resolve(ctx.root), 'kit') + path.sep;
	// Пути metafile — от absWorkingDir esbuild: в выпуске это корень репозитория
	// (releaseCodeOptions), в dev — текущий каталог запуска.
	const base = ctx.release ? path.resolve(ctx.root) : process.cwd();
	return Object.keys(result.metafile?.inputs ?? {})
		.map((name) => path.resolve(base, name))
		.filter((file) => file.startsWith(kitDir) && /\.(?:ts|tsx)$/.test(file))
		.sort();
}

/** Tailwind окна: классы kit/ui остаются обычными, изоляция — общим предком .ffw-window. */
async function buildWindowCss({ pluginDir }, outfile, kitFiles) {
	const result = await postcss([
		tailwindcss({
			presets: [kitTailwindPreset],
			content: [path.join(pluginDir, '**/*.{ts,tsx}'), ...kitFiles],
			corePlugins: { preflight: false },
			// Приставка к классам (`prefix: ffw-`) не подходит: исходники kit/ui содержат
			// обычные имена. important-селектор даёт .ffw-window .класс без !important.
			important: '.ffw-window',
		}),
		autoprefixer,
	]).process('@tailwind utilities;', { from: path.join(pluginDir, 'window.css') });

	const outside = [];
	result.root.walkRules((rule) => {
		if (rule.parent?.type === 'atrule' && rule.parent.name.endsWith('keyframes')) return;
		for (const selector of rule.selectors ?? [rule.selector]) {
			if (!selector.includes('.ffw-window')) outside.push(selector);
		}
	});
	if (outside.length) throw new BuildError(`window.css: селекторы вне .ffw-window: ${[...new Set(outside)].slice(0, 8).join(', ')}`);
	await fs.writeFile(outfile, result.css + '\n');
}

/** Metafile — точная проверка, что пакет react не попал в бандл через другую зависимость. */
function assertNoReactCopy(result) {
	const inputs = Object.keys(result.metafile?.inputs ?? {}).filter((name) => /(^|[\\/])node_modules[\\/]react[\\/]/.test(name));
	if (inputs.length) throw new BuildError(`window.js: в сборку попала копия React (${inputs.join(', ')})`);
}

const RESERVED_ASSET_PATHS = new Set(Object.values(PLUGIN_FILES).map((name) => name.toLowerCase()));

/** Пути ресурсов — строгий POSIX относительно pluginDir; машина, но не сайт. */
function normalizeCopyAssets(value, hosts = ['machine']) {
	if (value === undefined) return [];
	if (!Array.isArray(value)) throw new BuildError('plugin.json: copyAssets — список относительных путей');
	if (!value.length) return [];
	if (hosts.includes('site')) throw new BuildError('plugin.json: copyAssets разрешён только ноде без site — сайт не исполняет и не отдаёт эти ресурсы');
	const out = [];
	const seen = [];
	for (const item of value) {
		if (typeof item !== 'string' || !item || item.trim() !== item || item.includes('\0')) throw new BuildError(`copyAssets: опасный путь ${JSON.stringify(item)}`);
		if (item.includes('\\') || path.posix.isAbsolute(item) || path.win32.isAbsolute(item) || /^[A-Za-z]:/.test(item)) {
			throw new BuildError(`copyAssets «${item}»: только относительный POSIX-путь без абсолютных/Windows-путей`);
		}
		const withoutTail = item.replace(/\/+$/, '');
		const parts = withoutTail.split('/');
		if (!withoutTail || parts.some((part) => !part || part === '.' || part === '..')) {
			throw new BuildError(`copyAssets «${item}»: запрещены пустые сегменты, "." и ".."`);
		}
		const rel = parts.join('/');
		const lower = rel.toLowerCase();
		if (RESERVED_ASSET_PATHS.has(lower) || [...RESERVED_ASSET_PATHS].some((name) => lower.startsWith(`${name}/`))) {
			throw new BuildError(`copyAssets «${rel}»: коллизия со служебным файлом сборки`);
		}
		for (const previous of seen) {
			if (lower === previous || lower.startsWith(`${previous}/`) || previous.startsWith(`${lower}/`)) {
				throw new BuildError(`copyAssets «${rel}»: пересекается с другим ресурсом списка`);
			}
		}
		seen.push(lower);
		out.push(rel);
	}
	return out;
}

const insideDir = (target, dir) => target === dir || target.startsWith(dir + path.sep);

const OS_JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
const isOsJunk = (name) => OS_JUNK.has(name) || name.startsWith('._');

/** Рекурсивное бинарное копирование без следования symlink и без перезаписи. */
async function copyAssetTree(source, target, label) {
	const stat = await fs.lstat(source);
	if (stat.isSymbolicLink()) throw new BuildError(`copyAssets «${label}»: symlink запрещён`);
	if (stat.isDirectory()) {
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.mkdir(target);
		// Служебные файлы ОС (.DS_Store Finder, ._* , Thumbs.db) в сборку не идут: git их не
		// хранит, и сборка с Mac иначе расходилась бы по хешу со сборкой CI из чистой копии.
		const entries = (await fs.readdir(source, { withFileTypes: true })).filter((entry) => !isOsJunk(entry.name));
		entries.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) await copyAssetTree(path.join(source, entry.name), path.join(target, entry.name), `${label}/${entry.name}`);
		return;
	}
	if (!stat.isFile()) throw new BuildError(`copyAssets «${label}»: можно только обычный файл или каталог`);
	await fs.mkdir(path.dirname(target), { recursive: true });
	// copyFile работает байтами и сохраняет режим исполняемого файла; никаких текстовых преобразований.
	await fs.copyFile(source, target, fsConstants.COPYFILE_EXCL);
}

async function copyPluginAssets(pluginDir, stage, assets) {
	for (const rel of assets) {
		const source = path.resolve(pluginDir, ...rel.split('/'));
		const target = path.resolve(stage, ...rel.split('/'));
		if (!insideDir(source, pluginDir) || !insideDir(target, stage)) throw new BuildError(`copyAssets «${rel}»: выход за разрешённую папку`);
		try {
			await copyAssetTree(source, target, rel);
		} catch (e) {
			if (e instanceof BuildError) throw e;
			throw new BuildError(`copyAssets «${rel}»: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
}

/**
 * Выпускная сборка (каталог, подпись) обязана давать одни и те же байты на любой
 * машине и из любой папки: хеш содержимого — идентичность сборки, а архив уходит
 * всем машинам. Поэтому в выпуске:
 *   - без inline sourcemap: её `sources` esbuild пишет относительно папки вывода,
 *     то есть с `../../../Users/<сборщик>/…` до исходников;
 *   - комментарии-заголовки модулей (`// kit/utils/fileName.ts`) — относительно
 *     корня репозитория (absWorkingDir), а не текущего каталога запуска;
 *   - preserveSymlinks: node_modules, подключённый ссылкой (рабочие копии), не
 *     раскрывается в реальный путь вне корня.
 * dev-сборка (plug:build / plug:watch) остаётся прежней: с inline sourcemap.
 */
function releaseCodeOptions(ctx) {
	if (!ctx.release) return {};
	return { absWorkingDir: path.resolve(ctx.root), preserveSymlinks: true };
}

/** Карта исходников только в dev: protocol plugin:// .map не отдаёт, поэтому inline. */
function devSourcemap(ctx) {
	return ctx.release ? false : 'inline';
}

/**
 * Страж переносимости выпуска: в файлах сборки не должно быть путей машины, на
 * которой собирали (корень репозитория, домашняя папка, папка вывода), карт
 * исходников и заголовков модулей за пределами корня. Срабатывание — ошибка
 * сборки, а не предупреждение: такой архив нельзя подписывать.
 */
async function assertPortableRelease(stage, ctx) {
	const markers = new Set();
	const add = (value) => {
		if (typeof value !== 'string' || value.length < 4 || value === path.parse(value).root) return;
		markers.add(value);
	};
	for (const dir of [ctx.root, os.homedir(), stage]) {
		add(path.resolve(dir));
		try {
			add(realpathSync(dir));
		} catch {
			// нет такой папки — нечего и искать
		}
	}
	const problems = [];
	const walk = async (dir, rel = '') => {
		for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
			const relPath = rel ? `${rel}/${entry.name}` : entry.name;
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				await walk(full, relPath);
				continue;
			}
			const bytes = await fs.readFile(full);
			for (const marker of markers) {
				if (bytes.includes(Buffer.from(marker))) problems.push(`${relPath}: содержит путь сборщика ${marker}`);
			}
			if (/\.(?:[cm]?js|css)$/.test(entry.name)) {
				const text = bytes.toString('utf8');
				if (/sourceMappingURL=/.test(text)) problems.push(`${relPath}: карта исходников в выпускной сборке`);
				const outside = text.match(/^\/\/ (?:\.\.\/|\/).*$/m);
				if (outside) problems.push(`${relPath}: модуль вне корня репозитория (${outside[0]})`);
			}
		}
	};
	await walk(stage);
	if (problems.length) throw new BuildError(`Выпускная сборка зависит от места сборки:\n${[...new Set(problems)].slice(0, 12).join('\n')}`);
}

/** Общие настройки esbuild для кода v2: один ESM без импортов, годный и WebView, и Node. */
function codeOptions(ctx) {
	return {
		...releaseCodeOptions(ctx),
		bundle: true,
		// neutral: ни браузерных, ни Node-подстановок — код должен работать у обоих хозяев.
		platform: 'neutral',
		mainFields: ['module', 'main'],
		target: 'es2022',
		format: 'esm',
		treeShaking: true,
		minify: false,
		keepNames: true,
		// Подписи по-русски остаются читаемыми, а не \uXXXX.
		charset: 'utf8',
		// Вызов defineNode чистый: там, где описание не нужно (node.js с одним upgrade),
		// оно выбрасывается — если в нём самом нет других вызовов (`.map` и т. п. esbuild
		// оставит ради побочных эффектов; вреда нет, описание просто едет в node.js).
		pure: ['defineNode'],
		logLevel: 'silent',
		plugins: [guardPlugin(ctx)],
	};
}

async function exists(p) {
	try {
		await fs.access(p);
		return true;
	} catch {
		return false;
	}
}

function esbuildErrors(e) {
	const list = e?.errors ?? [];
	if (!list.length) return [String(e?.message ?? e)];
	return list.map((x) => {
		const loc = x.location ? ` (${x.location.file}:${x.location.line})` : '';
		return `${x.text}${loc}`;
	});
}

async function bundle(ctx, options) {
	try {
		const { plugins = [], ...rest } = options;
		const base = codeOptions(ctx);
		return await esbuild.build({ ...base, ...rest, plugins: [...base.plugins, ...plugins] });
	} catch (e) {
		throw new BuildError(esbuildErrors(e).join('\n'));
	}
}

/**
 * Выполнить node.ts при сборке: собрать во временный файл, импортировать, взять
 * описание и upgrade. Возвращает { node, hasUpgrade, exportsList }.
 */
async function evalNodeSource(ctx, entry) {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `ffw-plugin-${ctx.manifest.id}-`));
	const outfile = path.join(tmpDir, 'node.mjs');
	try {
		await bundle(ctx, { entryPoints: [entry], outfile, pure: [] });
		const mod = await import(pathToFileURL(outfile).href);
		const exportsList = Object.keys(mod);
		const extra = exportsList.filter((k) => k !== 'default' && k !== 'upgrade');
		if (extra.length) throw new BuildError(`node.ts экспортирует лишнее: ${extra.join(', ')} — можно только default (описание) и upgrade`);
		if (!mod.default || typeof mod.default !== 'object') throw new BuildError('node.ts: нет описания ноды — нужен export default defineNode({...})');
		if (mod.upgrade !== undefined && typeof mod.upgrade !== 'function') throw new BuildError('node.ts: upgrade — не функция');
		// Описание — данные: через JSON, чтобы функции и undefined не просочились молча.
		const node = JSON.parse(JSON.stringify(mod.default));
		return { node, hasUpgrade: typeof mod.upgrade === 'function' };
	} finally {
		await fs.rm(tmpDir, { recursive: true, force: true });
	}
}

/** Порядок ключей node.json — как в договоре, чтобы файл читался глазами. */
function orderNode(n) {
	const keys = ['id', 'line', 'title', 'description', 'colorType', 'isFinal', 'hosts', 'platforms', 'inputs', 'outputs', 'fields', 'customInputs'];
	const out = {};
	for (const k of keys) if (n[k] !== undefined) out[k] = n[k];
	for (const k of Object.keys(n)) if (!(k in out)) out[k] = n[k]; // лишнее поймает проверка
	return out;
}

/**
 * Собрать плагин v2. Пишет во временную папку рядом и подменяет сборку целиком только
 * при успехе: упавшая сборка не оставляет полуплагин, а старые лишние файлы не
 * переживают пересборку (их состав сверяет plugins:check).
 */
export async function buildPluginV2({ root, pluginDir, manifest, buildNumber, outputRoot, release }) {
	if (buildNumber !== undefined && (!Number.isSafeInteger(buildNumber) || buildNumber < 1)) {
		throw new BuildError('Назначенный каталогом номер сборки — положительное целое');
	}
	// Выпускной режим — всегда при назначенном номере; release:true нужен, когда хеш
	// выпуска считается ДО назначения номера (plugin-publish.js, подготовка), иначе
	// два прохода разошлись бы картой исходников.
	const ctx = { root, pluginDir, manifest, release: release === true || buildNumber !== undefined };
	const errors = [];
	for (const k of ['id', 'name', 'version']) if (typeof manifest[k] !== 'string' || !manifest[k]) errors.push(`plugin.json: нет «${k}»`);
	if (manifest.main || manifest.ui) errors.push('plugin.json v2: «main» и «ui» не нужны — точка входа run.ts, описание node.ts');
	if (Array.isArray(manifest.external) && manifest.external.length) errors.push('plugin.json v2: «external» не поддерживается — сторонние пакеты собираются внутрь run.js');
	if (!/^[A-Za-z0-9_.-]+$/.test(manifest.id ?? '') || !/^[0-9A-Za-z_.-]+$/.test(manifest.version ?? '')) errors.push('plugin.json: id и version — только буквы, цифры, «_», «-», «.»');
	// Выпуск в каталог строже dev-сборки: id и линия попадают в ключ склада сайта
	// и в имя папки программы, поэтому те же правила, что у сайта и Rust.
	if (buildNumber !== undefined && (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(manifest.id ?? '') || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*))*$/.test(manifest.version ?? ''))) {
		errors.push('plugin.json: для выпуска id начинается с буквы/цифры, линия — числа через точку (0.2, 1.0.0)');
	}
	const src = {
		node: path.join(pluginDir, 'node.ts'),
		run: path.join(pluginDir, 'run.ts'),
		graph: path.join(pluginDir, 'graph.ts'),
		window: path.join(pluginDir, 'window.tsx'),
		layer: path.join(pluginDir, 'layer.ts'),
		scene: path.join(pluginDir, 'scene.ts'),
	};
	// Плагин — нода (node.ts + run.ts), слой (layer.ts), сцена (scene.ts) или нода со слоем
	// (add-chart-plugin, add-stream-runner).
	const hasNodeSrc = (await exists(src.node)) || (await exists(src.run));
	const hasLayerSrc = await exists(src.layer);
	const hasSceneSrc = await exists(src.scene);
	// Части сборки (add-chart-3d, Д4): `<имя>.part.ts` рядом с layer.ts — свои точки входа.
	const partNames = (await fs.readdir(pluginDir)).filter((f) => f.endsWith('.part.ts')).map((f) => f.slice(0, -'.part.ts'.length)).sort();
	for (const name of partNames) if (!PART_NAME.test(name)) errors.push(`${name}.part.ts: имя части — ^[a-z][a-z0-9-]{0,31}$`);
	if (partNames.length && !hasLayerSrc) errors.push('*.part.ts — части слоя: без layer.ts их некому загрузить');
	if (hasNodeSrc) {
		if (!(await exists(src.node))) errors.push('нет node.ts — у ноды нужны node.ts и run.ts');
		if (!(await exists(src.run))) errors.push('нет run.ts — у ноды нужны node.ts и run.ts');
		if (hasSceneSrc) errors.push('scene.ts — отдельный плагин «Сцена»: рядом с нодой (node.ts + run.ts) его быть не должно');
	} else if (!hasLayerSrc && !hasSceneSrc) {
		errors.push('нет ни ноды (node.ts + run.ts), ни слоя (layer.ts), ни сцены (scene.ts)');
	} else if ((await exists(src.graph)) || (await exists(src.window))) {
		errors.push('graph.ts и window.tsx — части ноды: у плагина без node.ts и run.ts (слой, сцена) их быть не должно');
	}
	if (errors.length) throw new BuildError(errors.join('\n'));

	const line = manifest.version;
	const fullVersion = buildNumber === undefined ? line : `${line}.${buildNumber}`;
	const distr = outputRoot === undefined ? path.join(root, 'distr-plugins') : path.resolve(outputRoot);
	const outDir = path.join(distr, `${manifest.id}@${fullVersion}`);
	const stage = path.join(distr, `.build-${manifest.id}@${fullVersion}-${process.pid}`);
	await fs.rm(stage, { recursive: true, force: true });
	await fs.mkdir(stage, { recursive: true });

	try {
		// ── node.ts → node.json (+ node.js) ─────────────────────────────────────
		// У плагина-слоя и «Сцены» ноды нет: хозяева, платформы и цвет — из plugin.json, хозяева
		// по умолчанию — оба (слой и сцена рисуют и на сайте, и в программе).
		let node = null;
		let hasUpgrade = false;
		if (hasNodeSrc) {
			const evaluated = await evalNodeSource(ctx, src.node);
			const raw = evaluated.node;
			hasUpgrade = evaluated.hasUpgrade;
			if (raw.id !== undefined && raw.id !== manifest.id) throw new BuildError(`node.ts: id «${raw.id}» ≠ id plugin.json «${manifest.id}»`);
			if (raw.line !== undefined && raw.line !== line) throw new BuildError(`node.ts: линия «${raw.line}» ≠ version plugin.json «${line}»`);
			node = orderNode({
				...raw,
				id: manifest.id,
				line,
				colorType: raw.colorType ?? manifest.colorType,
				platforms: raw.platforms ?? manifest.platforms,
			});
			if (manifest.hosts !== undefined && JSON.stringify([...manifest.hosts].sort()) !== JSON.stringify([...(node.hosts ?? [])].sort())) {
				throw new BuildError(`hosts в plugin.json (${manifest.hosts}) и в node.ts (${node.hosts}) расходятся — достаточно указать в node.ts`);
			}
		}
		const hosts = node ? node.hosts ?? [] : manifest.hosts ?? ['machine', 'site'];
		const platforms = node ? node.platforms : manifest.platforms;
		const colorType = node ? node.colorType : manifest.colorType;
		const assets = normalizeCopyAssets(manifest.copyAssets, hosts);

		const files = {};
		if (hasUpgrade) {
			await bundle(ctx, {
				stdin: { contents: `export { upgrade } from ${JSON.stringify('./' + path.basename(src.node))};`, resolveDir: pluginDir, loader: 'ts', sourcefile: 'node.upgrade.ts' },
				outfile: path.join(stage, PLUGIN_FILES.upgrade),
			});
			files.upgrade = true;
		}

		// ── run.ts → run.js ─────────────────────────────────────────────────────
		// Карта исходников — внутри файла (как у v1): protocol plugin:// .map не отдаёт.
		// В выпуске её нет: пути в ней зависят от места сборки (releaseCodeOptions).
		if (node) {
			await bundle(ctx, { entryPoints: [src.run], outfile: path.join(stage, PLUGIN_FILES.run), sourcemap: devSourcemap(ctx) });
			const runCode = await fs.readFile(path.join(stage, PLUGIN_FILES.run), 'utf8');
			if (!hasDefaultExport(runCode)) throw new BuildError('run.ts: нет export default — нужен export default defineRun(...)');
			// Второй экспорт `poll` (add-plugin-service-calls) — только функция: хозяин зовёт его
			// опросом долгой работы. Проверяем загрузкой собранного run.js (импортов в нём нет).
			if (/\bpoll\b/.test(runCode)) {
				const runMod = await import(`${pathToFileURL(path.join(stage, PLUGIN_FILES.run)).href}?check=${Date.now()}`);
				if ('poll' in runMod && typeof runMod.poll !== 'function') throw new BuildError('run.ts: export poll — только функция (definePoll(...))');
			}
		}

		// ── layer.ts → layer.js ─────────────────────────────────────────────────
		// Слой сцены (add-chart-plugin): один ESM без импортов — его грузят и браузер сайта,
		// и скрытое окно программы. React слою не нужен.
		if (hasLayerSrc) {
			await bundle(ctx, { entryPoints: [src.layer], outfile: path.join(stage, PLUGIN_FILES.layer), sourcemap: devSourcemap(ctx) });
			const layerCode = await fs.readFile(path.join(stage, PLUGIN_FILES.layer), 'utf8');
			if (!hasDefaultExport(layerCode)) throw new BuildError('layer.ts: нет export default — нужен модуль слоя { type, create }');
			files.layer = true;
		}

		// ── scene.ts → scene.js ─────────────────────────────────────────────────
		// Сцена эфира (add-stream-runner, Д6): один ESM без импортов. Его грузит и превью
		// редактора сайта в обычной вкладке браузера — поэтому без React и без следов программы.
		if (hasSceneSrc) {
			await bundle(ctx, { entryPoints: [src.scene], outfile: path.join(stage, PLUGIN_FILES.scene), sourcemap: devSourcemap(ctx) });
			const sceneCode = await fs.readFile(path.join(stage, PLUGIN_FILES.scene), 'utf8');
			if (!hasDefaultExport(sceneCode)) throw new BuildError('scene.ts: нет export default — нужна функция createScene (CreateScene договора)');
			const traces = sceneForbiddenTraces(sceneCode);
			if (traces.length) throw new BuildError(`scene.ts: следы программы в сборке (${traces.join(', ')}) — сцена работает и в обычной странице браузера, всё нужное даёт SceneHost`);
			files.scene = true;
		}

		// ── <имя>.part.ts → <имя>.part.js ───────────────────────────────────────
		// Части слоя (add-chart-3d, Д4): тот же страж и «без импортов», что у layer.js; сжатые (в
		// них тяжёлые пакеты — three.js), без карты исходников (она удвоила бы размер).
		for (const name of partNames) {
			const out = path.join(stage, partFileName(name));
			await bundle(ctx, { entryPoints: [path.join(pluginDir, `${name}.part.ts`)], outfile: out, minify: true, keepNames: false, legalComments: 'none' });
			files.parts = [...(files.parts ?? []), name];
		}

		// ── graph.ts → graph.js ─────────────────────────────────────────────────
		if (await exists(src.graph)) {
			await bundle(ctx, { entryPoints: [src.graph], outfile: path.join(stage, PLUGIN_FILES.graph) });
			files.graph = true;
		}

		// ── window.tsx → window.js + window.css ────────────────────────────────
		if (await exists(src.window)) {
			const result = await bundle(ctx, {
				entryPoints: [src.window],
				outfile: path.join(stage, PLUGIN_FILES.window),
				sourcemap: devSourcemap(ctx),
				jsx: 'automatic',
				// Browser window не имеет Node process. Фиксируем production на этапе сборки:
				// esbuild выбирает production-ветки ReactDOM/Radix и выбрасывает dev-блоки.
				define: { 'process.env.NODE_ENV': '"production"' },
				metafile: true,
				plugins: [hostReactPlugin()],
			});
			assertNoReactCopy(result);
			const windowCode = await fs.readFile(path.join(stage, PLUGIN_FILES.window), 'utf8');
			if (!hasDefaultExport(windowCode)) throw new BuildError('window.tsx: нет export default — нужен React-компонент WindowProps');
			files.window = true;
			await buildWindowCss(ctx, path.join(stage, PLUGIN_FILES.windowCss), bundledKitFiles(ctx, result));
			files.windowCss = true;
		}

		for (const f of [PLUGIN_FILES.run, PLUGIN_FILES.upgrade, PLUGIN_FILES.graph, PLUGIN_FILES.window, PLUGIN_FILES.layer, PLUGIN_FILES.scene, ...partNames.map(partFileName)]) {
			const p = path.join(stage, f);
			if (!(await exists(p))) continue;
			const imports = findImports(await fs.readFile(p, 'utf8'));
			if (imports.length) throw new BuildError(`${f}: в сборке остались импорты (${imports.join(', ')}) — всё нужное должно быть внутри`);
		}

		// ── plugin.json сборки ──────────────────────────────────────────────────
		// version — всегда ЛИНИЯ (её читают NODE_WIN, resolver программы и реестр
		// сайта); номер сборки — отдельное поле build. minApp пишется всегда, с
		// умолчанием: build.json подписывает то же значение, и программа сверяет их.
		const built = {
			id: manifest.id,
			name: manifest.name,
			version: line,
			...(buildNumber === undefined ? {} : { build: buildNumber }),
			apiVersion: 2,
			hosts,
			...(platforms ? { platforms } : {}),
			minApp: manifest.minApp ?? DEFAULT_MIN_APP,
			...(colorType ? { colorType } : {}),
			...(manifest.description ? { description: manifest.description } : {}),
			files,
			...(manifest.window ? { window: manifest.window } : {}),
			// Метки машины сверх colorType (add-machine-passport); проверка — validateManifestV2.
			...(manifest.needs !== undefined ? { needs: manifest.needs } : {}),
		};
		for (const k of MACHINE_MANIFEST_EXTRAS) if (manifest[k] !== undefined) built[k] = manifest[k];

		const report = node ? validateNodeDescription(node, built) : { errors: [], warnings: [] };
		const manifestErrors = validateManifestV2(built);
		const allErrors = [...manifestErrors, ...report.errors.map((e) => `node.json: ${e}`)];
		if (allErrors.length) throw new BuildError(allErrors.join('\n'));
		// Предупреждения — в stderr: stdout выпускного CLI остаётся машинным JSON-отчётом.
		for (const w of report.warnings) console.error(`   ⚠️  ${w}`);

		if (node) await fs.writeFile(path.join(stage, PLUGIN_FILES.node), JSON.stringify(node, null, '\t') + '\n');
		await fs.writeFile(path.join(stage, PLUGIN_FILES.manifest), JSON.stringify(built, null, '\t') + '\n');
		// Ресурсы живут в той же stage: outDir подменяется одним rename только после
		// успешного копирования всех файлов и каталогов.
		await copyPluginAssets(pluginDir, stage, assets);
		if (ctx.release) await assertPortableRelease(stage, ctx);

		// build/hash исключаются каноническим хешем, поэтому служебный номер не
		// создаёт рекурсию и не меняет идентичность полезного содержимого.
		built.hash = await hashPluginDirectory(stage);
		await fs.writeFile(path.join(stage, PLUGIN_FILES.manifest), JSON.stringify(built, null, '\t') + '\n');

		let buildManifest;
		if (buildNumber !== undefined) {
			buildManifest = {
				id: manifest.id,
				line,
				build: buildNumber,
				version: fullVersion,
				hash: built.hash,
				apiVersion: built.apiVersion,
				minApp: built.minApp,
			};
			// Неподписанный черновик для проверки глазами; подписанные байты пишет
			// выпуск (plugin-publish.js) — канонические, ровно те, что уходят сайту.
			// Передаётся отдельно от полезного архива и исключается из его хеша.
			await fs.writeFile(path.join(stage, 'build.json'), JSON.stringify(buildManifest, null, '\t') + '\n');
		}

		await fs.rm(outDir, { recursive: true, force: true });
		await fs.rename(stage, outDir);
		return { outDir, files, assets, hash: built.hash, build: buildManifest };
	} catch (e) {
		await fs.rm(stage, { recursive: true, force: true });
		throw e;
	}
}

export { BuildError, normalizeCopyAssets, evalNodeSource, orderNode, assertPortableRelease };
