// Сборка плагина формата v2 (`"apiVersion": 2` в plugin.json). Зовётся из
// build-plugin.js; v1 собирается там же, как раньше. openspec/changes/add-portable-plugins.
//
// Исходник plugins-dev/<id>/:
//   plugin.json  id, name, version (линия), apiVersion: 2,
//                [colorType, description, platforms, minApp, window, copyAssets (только machine)]
//   node.ts      export default defineNode({...}); [export function upgrade(params, fromLine)]
//   run.ts       export default defineRun<typeof node>(async ({ inputs, params }, ctx) => …)
//   graph.ts     необязательно — сборщик команды ffmpeg
//   window.tsx   необязательно — React-окно настроек на kit/ui
//
// Сборка distr-plugins/<id>@<линия>/ (состав — kit/plugin/contract.ts, PLUGIN_FILES):
//   plugin.json  PluginManifestV2 с files
//   node.json    описание ноды: node.ts выполняется при сборке, результат — данные
//   run.js       ESM, export default, без импортов
//   node.js      upgrade (если есть)
//   graph.js     (если есть graph.ts)
//   window.js    React даёт хозяин через globalThis.__ffwHost (если есть window.tsx)
//   window.css   Tailwind только внутри .ffw-window, без base/preflight
//   <assets>     copyAssets с той же структурой, только у ноды без site
//
// Код v2 работает и в WebView программы, и на сервере сайта, поэтому ему запрещены
// `node:*`, встроенные модули Node и модули программы (src/). Разрешены свой код и kit/.

import esbuild from 'esbuild';
import path from 'path';
import fs from 'fs/promises';
import os from 'os';
import { builtinModules, createRequire } from 'module';
import { existsSync, constants as fsConstants } from 'fs';
import { pathToFileURL } from 'url';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { MACHINE_MANIFEST_EXTRAS, PLUGIN_FILES, findImports, hasDefaultExport, validateManifestV2, validateNodeDescription } from './v2-format.js';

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

/** Tailwind окна: классы kit/ui остаются обычными, изоляция — общим предком .ffw-window. */
async function buildWindowCss({ root, pluginDir }, outfile) {
	const result = await postcss([
		tailwindcss({
			presets: [kitTailwindPreset],
			content: [path.join(pluginDir, '**/*.{ts,tsx}'), path.join(root, 'kit/ui/**/*.{ts,tsx}')],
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

/** Рекурсивное бинарное копирование без следования symlink и без перезаписи. */
async function copyAssetTree(source, target, label) {
	const stat = await fs.lstat(source);
	if (stat.isSymbolicLink()) throw new BuildError(`copyAssets «${label}»: symlink запрещён`);
	if (stat.isDirectory()) {
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.mkdir(target);
		const entries = await fs.readdir(source, { withFileTypes: true });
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

/** Общие настройки esbuild для кода v2: один ESM без импортов, годный и WebView, и Node. */
function codeOptions(ctx) {
	return {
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
export async function buildPluginV2({ root, pluginDir, manifest }) {
	const ctx = { root, pluginDir, manifest };
	const errors = [];
	for (const k of ['id', 'name', 'version']) if (typeof manifest[k] !== 'string' || !manifest[k]) errors.push(`plugin.json: нет «${k}»`);
	if (manifest.main || manifest.ui) errors.push('plugin.json v2: «main» и «ui» не нужны — точка входа run.ts, описание node.ts');
	if (Array.isArray(manifest.external) && manifest.external.length) errors.push('plugin.json v2: «external» не поддерживается — сторонние пакеты собираются внутрь run.js');
	if (!/^[A-Za-z0-9_.-]+$/.test(manifest.id ?? '') || !/^[0-9A-Za-z_.-]+$/.test(manifest.version ?? '')) errors.push('plugin.json: id и version — только буквы, цифры, «_», «-», «.»');
	const src = {
		node: path.join(pluginDir, 'node.ts'),
		run: path.join(pluginDir, 'run.ts'),
		graph: path.join(pluginDir, 'graph.ts'),
		window: path.join(pluginDir, 'window.tsx'),
	};
	if (!(await exists(src.node))) errors.push('нет node.ts');
	if (!(await exists(src.run))) errors.push('нет run.ts');
	if (errors.length) throw new BuildError(errors.join('\n'));

	const line = manifest.version;
	const distr = path.join(root, 'distr-plugins');
	const outDir = path.join(distr, `${manifest.id}@${line}`);
	const stage = path.join(distr, `.build-${manifest.id}@${line}-${process.pid}`);
	await fs.rm(stage, { recursive: true, force: true });
	await fs.mkdir(stage, { recursive: true });

	try {
		// ── node.ts → node.json (+ node.js) ─────────────────────────────────────
		const { node: raw, hasUpgrade } = await evalNodeSource(ctx, src.node);
		if (raw.id !== undefined && raw.id !== manifest.id) throw new BuildError(`node.ts: id «${raw.id}» ≠ id plugin.json «${manifest.id}»`);
		if (raw.line !== undefined && raw.line !== line) throw new BuildError(`node.ts: линия «${raw.line}» ≠ version plugin.json «${line}»`);
		const node = orderNode({
			...raw,
			id: manifest.id,
			line,
			colorType: raw.colorType ?? manifest.colorType,
			platforms: raw.platforms ?? manifest.platforms,
		});
		if (manifest.hosts !== undefined && JSON.stringify([...manifest.hosts].sort()) !== JSON.stringify([...(node.hosts ?? [])].sort())) {
			throw new BuildError(`hosts в plugin.json (${manifest.hosts}) и в node.ts (${node.hosts}) расходятся — достаточно указать в node.ts`);
		}
		const assets = normalizeCopyAssets(manifest.copyAssets, node.hosts ?? []);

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
		await bundle(ctx, { entryPoints: [src.run], outfile: path.join(stage, PLUGIN_FILES.run), sourcemap: 'inline' });
		const runCode = await fs.readFile(path.join(stage, PLUGIN_FILES.run), 'utf8');
		if (!hasDefaultExport(runCode)) throw new BuildError('run.ts: нет export default — нужен export default defineRun(...)');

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
				sourcemap: 'inline',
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
			await buildWindowCss(ctx, path.join(stage, PLUGIN_FILES.windowCss));
			files.windowCss = true;
		}

		for (const f of [PLUGIN_FILES.run, PLUGIN_FILES.upgrade, PLUGIN_FILES.graph, PLUGIN_FILES.window]) {
			const p = path.join(stage, f);
			if (!(await exists(p))) continue;
			const imports = findImports(await fs.readFile(p, 'utf8'));
			if (imports.length) throw new BuildError(`${f}: в сборке остались импорты (${imports.join(', ')}) — всё нужное должно быть внутри`);
		}

		// ── plugin.json сборки ──────────────────────────────────────────────────
		const built = {
			id: manifest.id,
			name: manifest.name,
			version: line,
			apiVersion: 2,
			hosts: node.hosts,
			...(node.platforms ? { platforms: node.platforms } : {}),
			...(manifest.minApp ? { minApp: manifest.minApp } : {}),
			...(node.colorType ? { colorType: node.colorType } : {}),
			...(manifest.description ? { description: manifest.description } : {}),
			files,
			...(manifest.window ? { window: manifest.window } : {}),
		};
		for (const k of MACHINE_MANIFEST_EXTRAS) if (manifest[k] !== undefined) built[k] = manifest[k];

		const report = validateNodeDescription(node, built);
		const manifestErrors = validateManifestV2(built);
		const allErrors = [...manifestErrors, ...report.errors.map((e) => `node.json: ${e}`)];
		if (allErrors.length) throw new BuildError(allErrors.join('\n'));
		for (const w of report.warnings) console.log(`   ⚠️  ${w}`);

		await fs.writeFile(path.join(stage, PLUGIN_FILES.node), JSON.stringify(node, null, '\t') + '\n');
		await fs.writeFile(path.join(stage, PLUGIN_FILES.manifest), JSON.stringify(built, null, '\t') + '\n');
		// Ресурсы живут в той же stage: outDir подменяется одним rename только после
		// успешного копирования всех файлов и каталогов.
		await copyPluginAssets(pluginDir, stage, assets);

		await fs.rm(outDir, { recursive: true, force: true });
		await fs.rename(stage, outDir);
		return { outDir, files, assets };
	} catch (e) {
		await fs.rm(stage, { recursive: true, force: true });
		throw e;
	}
}

export { BuildError, normalizeCopyAssets, evalNodeSource, orderNode };
