#!/usr/bin/env node
// npm run plugins:check — проверка формата плагинов v2 (openspec/changes/add-portable-plugins).
//
// Без Tauri и без программы:
//   1. Зеркало договора в plugins-dev/_packScripts/v2-format.js совпадает с kit/plugin/contract.ts.
//   2. Каждая собранная сборка v2 в distr-plugins/: plugin.json и node.json по схеме договора,
//      run.js — с экспортом по умолчанию и без импортов, upgrade в node.js, `files` = файлы.
//      Описание проходит через переходник NODE_WIN (src/Utils/pluginNodeV2.ts).
//      Самопроверка: испорченные описания (в том числе новых видов) проверка ловит; переходник
//      на всех видах полей даёт ожидаемые контролы NODE_WIN.
//   3. Общие функции kit/: условия показа (смысл сайта), разбор имени файла (как у полифила path).
//   4. Случаи плагинов — scripts/plugin-cases/<id>.mjs (первый — пилот fileInfo 0.2 против 0.1:
//      путь машины целиком, upgrade, SiteContext). Помощники — scripts/plugin-cases/_harness.mjs.
//
// Падает с кодом 1 и перечнем ошибок. Сборку не запускает: сначала `npm run plug:build <id>`.

import esbuild from 'esbuild';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import postcss from 'postcss';
import {
	API_VERSION,
	FIELD_KINDS,
	HOSTS,
	OPTIONAL_FILES,
	PLATFORMS,
	MACHINE_LABELS,
	PLUGIN_FILES,
	PORT_TYPES,
	findImports,
	hasDefaultExport,
	partFileName,
	sceneForbiddenTraces,
	validateManifestV2,
	validateNodeDescription,
} from '../plugins-dev/_packScripts/v2-format.js';
import { buildPluginV2, normalizeCopyAssets } from '../plugins-dev/_packScripts/build-plugin-v2.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Контролы NODE_WIN, в которые переходник превращает описание v2 (pluginNodeV2.ts). */
const ADAPTER_CONTROLS = ['link', 'addLink', 'addPathLink', 'jsonNavigator', 'ddm', 'autocomplete', 'checkbox', 'slider', 'timecode', 'valueRange', 'textedit', 'pathNavigator', 'pluginWindow'];
const distr = path.join(root, 'distr-plugins');
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-plugins-check-'));

const errors = [];
const notes = [];
let checks = 0;
const fail = (where, text) => errors.push(`${where}: ${text}`);
const ok = () => checks++;

function expectEqual(where, actual, expected) {
	const a = JSON.stringify(actual);
	const e = JSON.stringify(expected);
	if (a === e) ok();
	else fail(where, `получено ${a}, ждали ${e}`);
}

/** Собрать TS-модуль во временный ESM и импортировать (алиасы — из tsconfig.json корня). */
async function loadTs(entry, name, plugins = []) {
	const outfile = path.join(tmp, `${name}.mjs`);
	await esbuild.build({
		entryPoints: [path.join(root, entry)],
		outfile,
		bundle: true,
		platform: 'node',
		format: 'esm',
		target: 'node20',
		tsconfig: path.join(root, 'tsconfig.json'),
		logLevel: 'silent',
		plugins,
	});
	return import(pathToFileURL(outfile).href);
}

async function exists(p) {
	try {
		await fs.access(p);
		return true;
	} catch {
		return false;
	}
}

/** Обращения к Node process в исполняемом коде, не в исходниках sourcemap. */
function windowProcessEvidence(code) {
	const body = code.replace(/\/\/# sourceMappingURL=.*$/m, '');
	return [...body.matchAll(/\bprocess\s*(?:\.|\[)/g)].map((m) => body.slice(Math.max(0, m.index - 30), m.index + 70).replace(/\s+/g, ' '));
}

/** Признаки настоящей копии React, а не слова «React» в обращениях к хозяину. */
function reactCopyEvidence(code) {
	const found = new Set();
	const map = code.match(/\/\/# sourceMappingURL=data:application\/json[^,]*,([A-Za-z0-9+/=]+)/);
	if (map) {
		try {
			const parsed = JSON.parse(Buffer.from(map[1], 'base64').toString('utf8'));
			for (const source of parsed.sources ?? []) {
				if (/(^|[\\/])node_modules[\\/]react[\\/]/.test(source)) found.add(`sourcemap: ${source}`);
			}
		} catch {
			found.add('нечитаемая sourcemap');
		}
	}
	// Маркеры остаются даже без карты исходников. Внутренние имена React сюда не
	// включаем: host-модуль законно реэкспортирует их у объекта хозяина.
	for (const marker of ['react.development.js', 'react.production.min.js', 'react.production.js', 'react.element', 'react-stack-bottom-frame']) {
		if (code.includes(marker)) found.add(marker);
	}
	return [...found];
}

/** Все правила CSS окна ограничены контейнером; reset/preflight запрещён отдельно. */
function windowCssErrors(css) {
	const errors = [];
	let root;
	try {
		root = postcss.parse(css);
	} catch (e) {
		return [`CSS не разбирается: ${e.message}`];
	}
	root.walkRules((rule) => {
		if (rule.parent?.type === 'atrule' && rule.parent.name.endsWith('keyframes')) return;
		for (const selector of rule.selectors ?? [rule.selector]) {
			if (!selector.includes('.ffw-window')) errors.push(`селектор вне .ffw-window: ${selector}`);
			if (/\.ffw-window\s+(?:\*|::before|::after|html|body)(?:\s|$)/.test(selector)) errors.push(`base/preflight не разрешён: ${selector}`);
		}
	});
	return [...new Set(errors)];
}

/**
 * Поддельный 2D-контекст: записывает вызовы методов и присваивания свойств. Холста в Node
 * нет, а проверить, что слой рисует и рисует одинаково для одного `t`, этого хватает.
 */
function recordingContext() {
	const calls = [];
	const state = {};
	const target = {
		canvas: { width: 1920, height: 1080 },
		measureText: (text) => ({ width: String(text).length * 7, actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 3 }),
		createLinearGradient: (...args) => { calls.push(['createLinearGradient', ...args]); return { addColorStop: (...a) => calls.push(['addColorStop', ...a]) }; },
		createRadialGradient: (...args) => { calls.push(['createRadialGradient', ...args]); return { addColorStop: (...a) => calls.push(['addColorStop', ...a]) }; },
		getLineDash: () => [],
	};
	const ctx = new Proxy(target, {
		get(t, key) {
			if (key in t) return t[key];
			if (key in state) return state[key];
			return (...args) => { calls.push([String(key), ...args.map((a) => (typeof a === 'number' ? Math.round(a * 1000) / 1000 : a))]); };
		},
		set(_t, key, value) {
			state[key] = value;
			calls.push(['=' + String(key), value]);
			return true;
		},
	});
	return { ctx, calls };
}

/**
 * Окружение слоя без сети: проверка не ходит в интернет. С папкой сборки — ещё части сборки
 * (`loadPart`, add-chart-3d Д4): только имена из `files.parts`, файл той же сборки.
 */
function offlineLayerEnv(build = null) {
	const env = {
		host: 'site',
		live: false,
		fetch: async () => ({ ok: false, status: 0, text: async () => '' }),
		log: () => {},
		signal: new AbortController().signal,
	};
	if (build) {
		env.loadPart = async (name) => {
			if (!(build.manifest.files?.parts ?? []).includes(name)) throw new Error(`части «${name}» нет в files.parts`);
			return import(pathToFileURL(path.join(build.dir, partFileName(name))).href + `?check=${Date.now()}`);
		};
	}
	return env;
}

async function checkLayerBuild(where, file, manifest) {
	const at = `${where}/${PLUGIN_FILES.layer}`;
	const code = await fs.readFile(file, 'utf8');
	const imports = findImports(code);
	if (imports.length) return fail(at, `импорты в сборке: ${imports.join(', ')}`);
	ok();
	let mod;
	try {
		mod = await import(pathToFileURL(file).href + `?check=${Date.now()}`);
	} catch (e) {
		return fail(at, `не импортируется: ${e.message}`);
	}
	const layer = mod.default;
	if (!layer || typeof layer.create !== 'function' || typeof layer.type !== 'string') return fail(at, 'export default — не модуль слоя { type, create }');
	if (layer.type !== manifest.id) fail(at, `type «${layer.type}» ≠ id «${manifest.id}»`);
	// Пустые настройки и сеть без ответа: слой обязан создаться и нарисовать кадр, не падая.
	try {
		const instance = await layer.create({}, offlineLayerEnv());
		const frame = { t: 1.5, now: 0, width: 1920, height: 1080, pixelRatio: 1 };
		const a = recordingContext();
		const b = recordingContext();
		instance.draw(a.ctx, frame);
		instance.draw(b.ctx, frame);
		if (JSON.stringify(a.calls) !== JSON.stringify(b.calls)) fail(at, 'один и тот же t рисуется по-разному — кадр должен зависеть только от времени и данных');
		else ok();
		instance.dispose?.();
	} catch (e) {
		fail(at, `create/draw с пустыми настройками упал: ${e.message}`);
	}
	// Части сборки (add-chart-3d Д4, Д17): без импортов, импортируются в Node.
	const dir = path.dirname(file);
	for (const name of manifest.files?.parts ?? []) {
		const partAt = `${where}/${partFileName(name)}`;
		try {
			const partCode = await fs.readFile(path.join(dir, partFileName(name)), 'utf8');
			const partImports = findImports(partCode);
			if (partImports.length) fail(partAt, `импорты в сборке: ${partImports.join(', ')}`);
			const part = await import(pathToFileURL(path.join(dir, partFileName(name))).href + `?check=${Date.now()}`);
			if (Object.keys(part).length) ok();
			else fail(partAt, 'нет экспортов');
		} catch (e) {
			fail(partAt, `не импортируется: ${e.message}`);
		}
	}
	// Слой с 3D-миром (экспорт worldSchema): 3D-стиль без WebGL (Node) — сообщение, не падение; кадр
	// детерминирован и без частей у хозяина, и с ними.
	if (mod.worldSchema) {
		for (const build of [null, { dir, manifest }]) {
			const label = build ? 'с частями' : 'без частей';
			try {
				// Свечи есть — слой пробует мир (без WebGL в Node — сообщение «3D недоступен»).
				const candles = Array.from({ length: 40 }, (_, i) => ({ t: 1_700_000_000_000 + i * 60_000, o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i, v: 10 }));
				const instance = await layer.create({ mode: 'interval', candles, duration: 10, style: { view: '3d' } }, offlineLayerEnv(build));
				const frame = { t: 1.5, now: 0, width: 1280, height: 720, pixelRatio: 1 };
				const a = recordingContext();
				const b = recordingContext();
				instance.draw(a.ctx, frame);
				instance.draw(b.ctx, frame);
				if (JSON.stringify(a.calls) !== JSON.stringify(b.calls)) fail(at, `3D-стиль ${label}: один и тот же t рисуется по-разному`);
				else if (!a.calls.some((c) => c[0] === 'fillText' && /3D/.test(String(c[1])))) fail(at, `3D-стиль ${label} без WebGL: нет сообщения «3D …»`);
				else ok();
				instance.dispose?.();
			} catch (e) {
				fail(at, `3D-стиль ${label}: create/draw упал: ${e.message}`);
			}
		}
	}
}

/**
 * Сборка «Сцены» (add-stream-runner, Д6): без импортов, без React и следов программы (работает в
 * обычной странице браузера), `default` — createScene; пустая сцена с текстом создаётся и рисует
 * один и тот же кадр дважды одинаково на поддельном холсте; хозяин без звука звука не отдаёт.
 */
async function checkSceneBuild(where, file) {
	const at = `${where}/${PLUGIN_FILES.scene}`;
	const code = await fs.readFile(file, 'utf8');
	const imports = findImports(code);
	if (imports.length) return fail(at, `импорты в сборке: ${imports.join(', ')}`);
	ok();
	const traces = sceneForbiddenTraces(code);
	if (traces.length) fail(at, `следы программы: ${traces.join(', ')} — сцена работает и в обычной странице браузера`);
	else ok();
	const react = reactCopyEvidence(code);
	if (react.length) fail(at, `внутри копия React: ${react.join(', ')}`);
	else ok();
	let mod;
	try {
		mod = await import(pathToFileURL(file).href + `?check=${Date.now()}`);
	} catch (e) {
		return fail(at, `не импортируется: ${e.message}`);
	}
	if (typeof mod.default !== 'function') return fail(at, 'export default — не функция createScene');
	ok();
	const asked = [];
	const refuse = (name) => async () => {
		asked.push(name);
		throw new Error(`хозяин без файлов: ${name}`);
	};
	const host = {
		fps: 30,
		audioSink: false,
		media: refuse('media'),
		audio: refuse('audio'),
		loadFonts: refuse('loadFonts'),
		fetch: async () => ({ ok: false, status: 0, text: async () => '' }),
		layer: refuse('layer'),
		layerEnv: offlineLayerEnv,
		log: () => {},
	};
	const text = { id: 't', type: 'text', name: 'T', x: 100, y: 100, w: 800, h: 200, opacity: 1, visible: true, props: { text: 'Проверка', font: { family: 'sans-serif' }, size: 48, color: '#FFFFFF', align: 'left', outline: null, shadow: null } };
	const scene = { version: 1, canvas: { width: 1920, height: 1080, fps: 30 }, layers: [text] };
	try {
		// Контекст сцена берёт один раз — кадры режем по длине записи.
		const rec = recordingContext();
		const canvas = { width: 1920, height: 1080, getContext: () => rec.ctx };
		const instance = await mod.default({ canvas, scene, cards: {}, host });
		await instance.ready();
		const frameCalls = async () => {
			const start = rec.calls.length;
			await instance.renderFrame(15, 0);
			return rec.calls.slice(start);
		};
		const a = await frameCalls();
		const b = await frameCalls();
		if (!a.some((c) => c[0] === 'fillText')) fail(at, 'кадр со слоем текста не нарисовал текст');
		else if (JSON.stringify(a) !== JSON.stringify(b)) fail(at, 'один и тот же такт рисуется по-разному');
		else ok();
		const silence = await instance.audio(0, 1470);
		if (!(silence instanceof Float32Array) || silence.length !== 2940 || silence.some((x) => x !== 0)) fail(at, 'audio() без приёмника звука — не тишина нужной длины');
		else ok();
		if (asked.length) fail(at, `сцена без файлов спросила у хозяина: ${asked.join(', ')}`);
		else ok();
		instance.dispose();
	} catch (e) {
		fail(at, `пустая сцена с текстом не создалась или не нарисовалась: ${e.message}`);
	}
}

try {
	// ── 1. Зеркало договора ────────────────────────────────────────────────────
	{
		const where = 'договор';
		const src = await fs.readFile(path.join(root, 'kit/plugin/contract.ts'), 'utf8');
		const union = (name) => {
			const m = src.match(new RegExp(`export type ${name} =([^;]+);`));
			return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null;
		};
		expectEqual(`${where}: PluginHost`, union('PluginHost'), HOSTS);
		expectEqual(`${where}: PluginPlatform`, union('PluginPlatform'), PLATFORMS);
		expectEqual(`${where}: PortType`, union('PortType'), PORT_TYPES);
		expectEqual(`${where}: FieldKind`, union('FieldKind'), FIELD_KINDS);
		const contract = await loadTs('kit/plugin/contract.ts', 'contract');
		expectEqual(`${where}: PLUGIN_API_VERSION`, contract.PLUGIN_API_VERSION, API_VERSION);
		expectEqual(`${where}: PLUGIN_FILES`, contract.PLUGIN_FILES, PLUGIN_FILES);
		expectEqual(`${where}: MACHINE_LABELS`, [...contract.MACHINE_LABELS], MACHINE_LABELS);
	}

	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', 'pluginNodeV2');
	const fields = await loadTs('kit/plugin/fields.ts', 'fields');

	// ── 2. Сборки v2 ───────────────────────────────────────────────────────────
	const builds = [];
	const buildAssets = new Map();
	for (const entry of (await fs.readdir(distr, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
		if (!entry.isDirectory() || entry.name.startsWith('.') || !entry.name.includes('@')) continue;
		const dir = path.join(distr, entry.name);
		let manifest;
		try {
			manifest = JSON.parse(await fs.readFile(path.join(dir, PLUGIN_FILES.manifest), 'utf8'));
		} catch {
			continue; // не плагин или v1 с битым манифестом — это не наша проверка
		}
		if (manifest.apiVersion !== API_VERSION) continue;
		builds.push(entry.name);
		const where = `distr-plugins/${entry.name}`;

		for (const e of validateManifestV2(manifest)) fail(where, e);
		if (entry.name !== `${manifest.id}@${manifest.version}`) fail(where, `папка не совпадает с ${manifest.id}@${manifest.version}`);

		// files ↔ файлы; copyAssets — разрешённые дополнительные вершины каталога.
		const present = new Set(await fs.readdir(dir));
		// Плагин-слой (add-chart-plugin) и «Сцена» (add-stream-runner): `layer.js` / `scene.js` без
		// `node.json`/`run.js` — не нода.
		const layerOnly = (manifest.files?.layer === true || manifest.files?.scene === true) && !present.has(PLUGIN_FILES.node) && !present.has(PLUGIN_FILES.run);
		const expected = new Set(layerOnly ? [PLUGIN_FILES.manifest] : [PLUGIN_FILES.manifest, PLUGIN_FILES.node, PLUGIN_FILES.run]);
		let declaredAssets = [];
		const sourceDir = path.join(root, 'plugins-dev', manifest.id);
		const sourceManifest = path.join(sourceDir, 'plugin.json');
		try {
			const source = (await exists(sourceManifest)) ? JSON.parse(await fs.readFile(sourceManifest, 'utf8')) : {};
			declaredAssets = normalizeCopyAssets(source.copyAssets, manifest.hosts ?? []);
			buildAssets.set(entry.name, { sourceDir, assets: declaredAssets });
		} catch (e) {
			fail(where, `copyAssets: ${e.message}`);
		}
		for (const rel of declaredAssets) expected.add(rel.split('/')[0]);
		for (const key of OPTIONAL_FILES) {
			const file = PLUGIN_FILES[key];
			const flagged = manifest.files?.[key] === true;
			if (flagged) expected.add(file);
			if (flagged !== present.has(file)) fail(where, `files.${key}=${flagged}, а ${file} ${present.has(file) ? 'есть' : 'нет'}`);
		}
		// Части сборки (add-chart-3d Д4): `<имя>.part.js` из files.parts.
		for (const name of Array.isArray(manifest.files?.parts) ? manifest.files.parts : []) expected.add(partFileName(name));
		for (const f of expected) if (!present.has(f)) fail(where, `нет ${f}`);
		for (const f of present) if (!expected.has(f)) fail(where, `лишний файл ${f}`);

		// node.json
		let node = null;
		if (!layerOnly) {
			try {
				node = JSON.parse(await fs.readFile(path.join(dir, PLUGIN_FILES.node), 'utf8'));
				const report = validateNodeDescription(node, manifest);
				for (const e of report.errors) fail(`${where}/node.json`, e);
				for (const w of report.warnings) notes.push(`${where}/node.json: ${w}`);
				if (!report.errors.length) ok();
			} catch (e) {
				fail(`${where}/node.json`, `не читается: ${e.message}`);
			}
		}

		// layer.js — без импортов, модуль слоя на месте, кадр детерминирован.
		if (present.has(PLUGIN_FILES.layer)) await checkLayerBuild(where, path.join(dir, PLUGIN_FILES.layer), manifest);
		// scene.js — сцена эфира в обычной странице браузера.
		if (present.has(PLUGIN_FILES.scene)) await checkSceneBuild(where, path.join(dir, PLUGIN_FILES.scene));

		// run.js, node.js, graph.js — без импортов; экспорты на месте
		for (const [key, file] of [['run', PLUGIN_FILES.run], ['upgrade', PLUGIN_FILES.upgrade], ['graph', PLUGIN_FILES.graph]]) {
			if (!present.has(file)) continue;
			const code = await fs.readFile(path.join(dir, file), 'utf8');
			const imports = findImports(code);
			if (imports.length) fail(`${where}/${file}`, `импорты в сборке: ${imports.join(', ')}`);
			else ok();
			if (key === 'run' && !hasDefaultExport(code)) fail(`${where}/${file}`, 'нет export default');
			try {
				const mod = await import(pathToFileURL(path.join(dir, file)).href + `?check=${Date.now()}`);
				if (key === 'run' && typeof mod.default !== 'function') fail(`${where}/${file}`, 'export default — не функция');
				else if (key === 'upgrade' && typeof mod.upgrade !== 'function') fail(`${where}/${file}`, 'нет export function upgrade');
				else ok();
			} catch (e) {
				fail(`${where}/${file}`, `не импортируется в Node (сервер сайта): ${e.message}`);
			}
		}

		// Переходник NODE_WIN: описание превращается в UI-ноду без ошибок
		if (node) {
			try {
				const ui = adapter.uiNodeFromDescription(node);
				const ids = ui.data.properties.map((p) => p.id);
				for (const port of node.inputs) if (!ids.includes(port.id)) fail(`${where} → NODE_WIN`, `нет свойства входа ${port.id}`);
				if (node.outputs.length && !ui.data.output?.sourceProperty) fail(`${where} → NODE_WIN`, 'нет выхода');
				const known = new Set(ADAPTER_CONTROLS);
				for (const p of ui.data.properties) if (!known.has(p.controlType)) fail(`${where} → NODE_WIN`, `свойство ${p.id}: controlType ${p.controlType}`);
				ok();
			} catch (e) {
				fail(`${where} → NODE_WIN`, `переходник упал: ${e.message}`);
			}
		}
	}
	if (!builds.length) notes.push('в distr-plugins нет сборок v2 — соберите: npm run plug:build <id>');

	// Самопроверка: испорченное описание проверка обязана поймать.
	{
		const broken = {
			id: 'x',
			line: '0.1',
			title: 'x',
			hosts: ['machine'],
			inputs: [{ id: 'a', type: 'video', label: 'A' }],
			outputs: [],
			fields: [
				{ id: 'a', kind: 'text', label: 'дубль id входа' },
				{ id: 'b', kind: 'select', label: 'B', options: [{ value: 'p' }], default: 'q', showIf: { param: 'nope', in: ['x'] } },
				{ id: 'c', kind: 'knob', label: 'C' },
				{ id: 'd', kind: 'text', label: 'D', showIf: { param: 'e', in: ['1'] } },
				{ id: 'e', kind: 'text', label: 'E', showIf: { param: 'd', in: ['1'] } },
			],
		};
		const { errors: found } = validateNodeDescription(broken, { id: 'x', version: '0.1', hosts: ['machine'] });
		const want = ['повторяется', 'не среди вариантов', 'поля «nope» нет', 'вид «knob»', 'по кругу'];
		for (const w of want) {
			if (found.some((e) => e.includes(w))) ok();
			else fail('самопроверка', `испорченное описание прошло без ошибки «${w}»`);
		}
	}
	// Самопроверка новых видов (move-plugins-to-v2, 2.4): каждое поле — своя ошибка.
	{
		const field = (f) => ({ label: f.id, ...f });
		const cases = [
			[field({ id: 'p', kind: 'path' }), 'только у нод без site'],
			[field({ id: 'r', kind: 'range', default: [1] }), 'пара чисел'],
			[field({ id: 'r2', kind: 'range', default: [5, 1] }), 'от ≤ до'],
			[field({ id: 't', kind: 'tags', free: true, default: 'x' }), 'список строк'],
			[field({ id: 's', kind: 'saveTo', default: [1] }), 'список строк'],
			[field({ id: 'o', kind: 'text', optionsFrom: 'fileKinds' }), '«optionsFrom» бывает только'],
			[field({ id: 'o2', kind: 'tags', optionsFrom: 'colors' }), '«optionsFrom» — fileKinds'],
			[field({ id: 'f', kind: 'checkbox', free: true }), '«free» бывает только'],
			[field({ id: 'fm', kind: 'slider', format: 'timecode' }), '«format» бывает только'],
			[field({ id: 'pk', kind: 'text', pick: 'file' }), '«pick» бывает только'],
			[field({ id: 'tg', kind: 'tags' }), 'нет вариантов'],
			[field({ id: 'tc', kind: 'timecode', default: '00:01' }), 'умолчание вида «timecode» — число'],
			[field({ id: 'tv', kind: 'tags', options: [{ value: 'a' }], default: ['b'] }), 'умолчание «b» не среди вариантов'],
			// Словари из настроек программы — только у машинной ноды (move-plugins-to-v2, волна 5).
			[field({ id: 'acc', kind: 'select', optionsFrom: 'tgAccounts' }), 'есть только у машины'],
			[field({ id: 'svc', kind: 'select', optionsFrom: 'services:Comfy UI' }), '«optionsFrom» —'],
			[field({ id: 'lang', kind: 'number', language: 'javascript' }), '«language»'],
			[field({ id: 'run', kind: 'text', runnable: true }), '«runnable»'],
		];
		for (const [f, w] of cases) {
			const desc = { id: 'x', line: '0.1', title: 'x', hosts: ['machine', 'site'], inputs: [], outputs: [], fields: [f] };
			const { errors: found } = validateNodeDescription(desc);
			if (found.some((e) => e.includes(w))) ok();
			else fail('самопроверка', `поле ${JSON.stringify(f)} прошло без ошибки «${w}» (${found.join('; ') || 'ошибок нет'})`);
		}
		const ports = {
			id: 'x',
			line: '0.1',
			title: 'x',
			hosts: ['machine'],
			inputs: [{ id: 'a#b', type: 'video', label: 'A', repeat: true }],
			outputs: [{ id: 'o', type: 'video', label: 'O', repeat: true }],
			fields: [],
		};
		const { errors: portErrs } = validateNodeDescription(ports);
		for (const w of ['«repeat» бывает только у входа', 'без «#»']) {
			if (portErrs.some((e) => e.includes(w))) ok();
			else fail('самопроверка', `порты прошли без ошибки «${w}»`);
		}
		// Входы с именами человека и вычисляемый тип выхода — только машина; ссылки проверяются.
		const customBase = {
			id: 'x', line: '0.1', title: 'x', hosts: ['machine'], inputs: [],
			fields: [
				field({ id: 'kind', kind: 'select', options: [{ value: 'video' }], default: 'video' }),
				field({ id: 'flag', kind: 'checkbox', default: false }),
				field({ id: 'workflow', kind: 'path' }),
				field({ id: 'settings', kind: 'window', default: { outputExtension: 'mp4' } }),
			],
			customInputs: [{ id: 'add', label: 'Add', kinds: ['link', 'text'], defaultType: 'video' }],
			outputs: [{ id: 'out', type: 'video', label: 'Out', typeFrom: 'add' }],
		};
		const customBad = [
			[{ ...customBase, hosts: ['machine', 'site'] }, 'только у нод без site'],
			[{ ...customBase, customInputs: [{ id: 'add', label: 'Add', kinds: ['jsonPath', 'link'] }] }, 'отдельная группа'],
			[{ ...customBase, customInputs: [{ id: 'add', label: 'Add', kinds: ['jsonPath'], sourceField: 'kind' }] }, 'должно быть полем path'],
			[{ ...customBase, outputs: [{ id: 'out', type: 'text', label: 'Out', typeFrom: 'missing' }] }, 'поля или группы «missing» нет'],
			[{ ...customBase, outputs: [{ id: 'out', type: 'file', label: 'Out', typeFrom: { field: 'flag', by: 'extension' } }] }, 'из строкового поля'],
			[{ ...customBase, outputs: [{ id: 'out', type: 'text', label: 'Out', typeFrom: { field: 'flag', map: { true: 'text' } } }] }, 'true и false'],
		];
		for (const [descBad, w] of customBad) {
			const { errors: found } = validateNodeDescription(descBad);
			if (found.some((e) => e.includes(w))) ok();
			else fail('самопроверка customInputs/typeFrom', `нет ошибки «${w}» (${found.join('; ') || 'ошибок нет'})`);
		}
		const customGood = {
			...customBase,
			customInputs: [...customBase.customInputs, { id: 'patch', label: 'Patch', kinds: ['jsonPath'], sourceField: 'workflow', defaultType: 'video' }],
			outputs: [
				...customBase.outputs,
				{ id: 'mapped', type: 'text', label: 'Mapped', typeFrom: { field: 'flag', map: { true: 'text', false: 'string' } } },
				{ id: 'ext', type: 'file', label: 'Ext', typeFrom: { field: 'workflow', by: 'extension' } },
				{ id: 'windowExt', type: 'video', label: 'Window Ext', typeFrom: { field: 'settings', by: 'extension' } },
			],
		};
		const { errors: customGoodErrs } = validateNodeDescription(customGood);
		expectEqual('самопроверка customInputs/typeFrom: правильное описание', customGoodErrs, []);
		// Метки (tags) как тип выхода — можно и с site: они только сужают объявленный тип
		// (mergeToArray «Виды файлов»); выбор (select) с site — по-прежнему нельзя.
		{
			const tagsBase = {
				id: 'x', line: '0.1', title: 'x', hosts: ['machine', 'site'], inputs: [],
				fields: [
					field({ id: 'kinds', kind: 'tags', optionsFrom: 'fileKinds', default: ['video'] }),
					field({ id: 'kind', kind: 'select', options: [{ value: 'video' }], default: 'video' }),
				],
				outputs: [{ id: 'out', type: 'file', label: 'Out', list: true, typeFrom: 'kinds' }],
			};
			expectEqual('самопроверка typeFrom: метки с site', validateNodeDescription(tagsBase).errors, []);
			const { errors: selectSite } = validateNodeDescription({ ...tagsBase, outputs: [{ id: 'out', type: 'file', label: 'Out', typeFrom: 'kind' }] });
			if (selectSite.some((e) => e.includes('только у нод без site'))) ok();
			else fail('самопроверка typeFrom', `выбор с site прошёл (${selectSite.join('; ') || 'ошибок нет'})`);
		}
		const { errors: finalErrs } = validateNodeDescription({ ...customGood, isFinal: 'yes' });
		if (finalErrs.some((e) => e.includes('isFinal — true/false'))) ok();
		else fail('самопроверка isFinal', `значение не boolean принято (${finalErrs.join('; ')})`);

		// И наоборот: правильные поля новых видов проходят (машинная нода — с путём).
		const good = {
			id: 'x',
			line: '0.1',
			title: 'x',
			hosts: ['machine'],
			inputs: [{ id: 'clips', type: 'video', label: 'Clips', repeat: true }],
			outputs: [{ id: 'o', type: 'video', label: 'O' }],
			fields: [
				field({ id: 'kinds', kind: 'tags', optionsFrom: 'fileKinds', options: [{ value: 'files' }], default: ['video'] }),
				field({ id: 'words', kind: 'tags', free: true, default: [] }),
				field({ id: 'pick', kind: 'select', optionsFrom: 'fileKinds', default: 'video' }),
				field({ id: 'at', kind: 'timecode', default: 90, input: true }),
				field({ id: 'span', kind: 'range', format: 'timecode', default: [10, 20], max: 600 }),
				field({ id: 'target', kind: 'saveTo', default: ['$clearName'], input: true }),
				field({ id: 'script', kind: 'path', pick: 'file' }),
			],
		};
		const { errors: goodErrs } = validateNodeDescription(good);
		if (goodErrs.length) fail('самопроверка', `правильное описание новых видов не прошло: ${goodErrs.join('; ')}`);
		else ok();
	}

	// Переходник NODE_WIN на новых видах (move-plugins-to-v2, design, решение 1).
	{
		const where = 'переходник NODE_WIN';
		const desc = {
			id: 'x',
			line: '0.1',
			title: 'X',
			hosts: ['machine'],
			inputs: [{ id: 'clips', type: 'video', label: 'Clips', repeat: true, required: true }],
			outputs: [{ id: 'out', type: 'video', label: 'Out' }],
			fields: [
				{ id: 'kinds', kind: 'tags', label: 'Kinds', optionsFrom: 'fileKinds', options: [{ value: 'files' }], default: ['video'] },
				{ id: 'words', kind: 'tags', label: 'Words', free: true },
				{ id: 'pick', kind: 'select', label: 'Pick', optionsFrom: 'fileKinds', options: [{ value: 'all' }], default: 'video' },
				{ id: 'lang', kind: 'select', label: 'Lang', free: true, options: [{ value: 'en' }, { value: 'ru' }] },
				{ id: 'mode', kind: 'select', label: 'Mode', options: [{ value: 'a' }, { value: 'b' }], default: 'a' },
				{ id: 'at', kind: 'timecode', label: 'At', default: 90, input: true },
				{ id: 'span', kind: 'range', label: 'Span', format: 'timecode', default: [10, 20], max: 600 },
				{ id: 'count', kind: 'range', label: 'Count', format: 'integer', min: 1, max: 5 },
				{ id: 'ratio', kind: 'range', label: 'Ratio', step: 0.5 },
				{ id: 'target', kind: 'saveTo', label: 'Target Path', input: true },
				{ id: 'script', kind: 'path', label: 'Script', pick: 'file', default: 'a.jsx', input: true },
			],
		};
		const ui = adapter.uiNodeFromDescription(desc);
		const props = Object.fromEntries(ui.data.properties.map((p) => [p.id, p]));
		const cp = (id) => props[id]?.controlProps ?? {};
		const pick = (id, keys) => Object.fromEntries(keys.map((k) => [k, cp(id)[k]]));
		const addId = adapter.repeatAddId('clips');
		expectEqual(`${where}: порядок свойств`, ui.data.properties.map((p) => p.id), ['clips', addId, 'kinds', 'words', 'pick', 'lang', 'mode', 'at', 'span', 'count', 'ratio', 'target', 'script']);
		expectEqual(`${where}: контролы`, ui.data.properties.map((p) => p.controlType), ['link', 'addLink', 'autocomplete', 'autocomplete', 'autocomplete', 'autocomplete', 'ddm', 'timecode', 'valueRange', 'valueRange', 'valueRange', 'autocomplete', 'pathNavigator']);
		expectEqual(`${where}: повторяемый вход — «+» только связи`, [props.clips.acceptedTypes, props.clips.required, pick(addId, ['value', 'allowedTypes'])], [['video'], true, { value: [], allowedTypes: ['Link'] }]);
		expectEqual(`${where}: метки со словарём`, pick('kinds', ['options', 'multiSelect', 'optionsOnly', 'value']), { options: ['#typeOfFile', 'files'], multiSelect: true, optionsOnly: true, value: ['video'] });
		expectEqual(`${where}: метки со своим вводом`, pick('words', ['options', 'multiSelect', 'optionsOnly', 'value']), { options: [], multiSelect: true, optionsOnly: false, value: [] });
		expectEqual(`${where}: выбор со словарём — одно значение`, pick('pick', ['options', 'multiSelect', 'optionsOnly', 'value']), { options: ['#typeOfFile', 'all'], multiSelect: false, optionsOnly: true, value: ['video'] });
		expectEqual(`${where}: выбор со своим вводом`, pick('lang', ['options', 'multiSelect', 'optionsOnly', 'value']), { options: ['en', 'ru'], multiSelect: false, optionsOnly: false, value: ['en'] });
		expectEqual(`${where}: таймкод`, [cp('at').value, props.at.isInput, props.at.acceptedTypes], [90, true, ['timecode', 'string', 'video', 'audio']]);
		expectEqual(`${where}: диапазон-таймкод`, pick('span', ['value', 'format', 'range']), { value: [10, 20], format: 'timecode', range: [0, 600] });
		expectEqual(`${where}: диапазон-целые`, pick('count', ['value', 'format', 'range']), { value: [1, 5], format: 'integer', range: [1, 5] });
		expectEqual(`${where}: диапазон без формата`, pick('ratio', ['value', 'format', 'range', 'step']), { value: [0, 100], format: 'auto', range: [0, 100], step: 0.5 });
		expectEqual(`${where}: «Куда сохранить»`, [pick('target', ['options', 'multiSelect', 'allowDuplicates', 'value']), props.target.isInput, props.target.acceptedTypes, props.target.outputType], [
			{ options: ['#pathPattern', 'Custom Folder...', '#historyValue(target)'], multiSelect: true, allowDuplicates: true, value: [] },
			true,
			['path'],
			'path',
		]);
		expectEqual(`${where}: путь`, [cp('script').value, props.script.isInput, props.script.acceptedTypes.slice(0, 2)], ['a.jsx', true, ['path', 'string']]);
		expectEqual(`${where}: выход — с повторяемого входа`, [ui.data.output?.sourceProperty, props.clips.outputType], ['clips', 'video']);
		for (const p of ui.data.properties) if (!ADAPTER_CONTROLS.includes(p.controlType)) fail(where, `свойство ${p.id}: controlType ${p.controlType} не в списке проверки`);
		// Текстовый выход — с выбора, а не с «Куда сохранить».
		const text = adapter.uiNodeFromDescription({ ...desc, inputs: [], outputs: [{ id: 't', type: 'text', label: 'T' }], fields: [desc.fields[9], desc.fields[0]] });
		expectEqual(`${where}: источник текстового выхода`, text.data.output?.sourceProperty, 'kinds');
		// Выход «видео или звук» со входа — тип по входу (как `accepted` у v1 join/retimeVA).
		const either = adapter.uiNodeFromDescription({ ...desc, inputs: [{ id: 'src', type: ['video', 'audio'], label: 'S' }], outputs: [{ id: 'o', type: ['video', 'audio'], label: 'O' }], fields: [] });
		expectEqual(`${where}: выход нескольких типов — по входу`, [either.data.output?.sourceProperty, either.data.properties[0].outputType], ['src', 'accepted']);
		const anyFile = adapter.uiNodeFromDescription({ ...desc, inputs: [{ id: 'src', type: 'file', label: 'S' }], outputs: [{ id: 'o', type: 'file', label: 'O' }], fields: [] });
		expectEqual(`${where}: выход «файл» со входа — по входу`, anyFile.data.properties[0].outputType, 'accepted');
		const tc = adapter.uiNodeFromDescription({ ...desc, inputs: [{ id: 'in', type: ['timecode', 'text'], label: 'I' }], outputs: [{ id: 'o', type: 'timecode', label: 'O' }], fields: [] });
		expectEqual(`${where}: порт таймкода`, [tc.data.properties[0].acceptedTypes, tc.data.properties[0].outputType], [['timecode', 'string'], 'timecode']);
		// Словари программы: учётки и модели — прежние выпадашки (`ddm` с токеном), каналы и папки — `autocomplete`.
		const dict = adapter.uiNodeFromDescription({
			...desc,
			hosts: ['machine'],
			inputs: [],
			outputs: [],
			fields: [
				{ id: 'acc', kind: 'select', label: 'Account', optionsFrom: 'tgAccounts' },
				{ id: 'svc', kind: 'select', label: 'Service', optionsFrom: 'services:comfyui' },
				{ id: 'model', kind: 'select', label: 'Model', optionsFrom: 'whisperModels', default: 'base' },
				{ id: 'tts', kind: 'select', label: 'TTS', optionsFrom: 'ttsModels', default: 'q8' },
				{ id: 'chans', kind: 'tags', label: 'Channels', optionsFrom: 'tgChannels' },
			],
		});
		const dp = Object.fromEntries(dict.data.properties.map((p) => [p.id, [p.controlType, p.controlProps.options, p.controlProps.value]]));
		expectEqual(`${where}: словари программы`, dp, {
			acc: ['ddm', ['#tgAccounts'], ''],
			svc: ['ddm', ['#services:comfyui'], ''],
			model: ['ddm', ['#whisperModels'], 'base'],
			tts: ['ddm', ['#ttsModels'], 'q8'],
			chans: ['autocomplete', ['#tgChannels'], []],
		});
		const { errors: dictErrs } = validateNodeDescription({ id: 'x', line: '0.1', title: 'x', hosts: ['machine'], inputs: [], outputs: [], fields: [
			{ id: 'acc', kind: 'select', label: 'Account', optionsFrom: 'tgAccounts' },
			{ id: 'svc', kind: 'select', label: 'Service', optionsFrom: 'services:comfyui' },
		] });
		if (dictErrs.length) fail(where, `машинная нода со словарями программы не прошла проверку: ${dictErrs.join('; ')}`);
		else ok();

		// Независимые свойства — прежние addLink/addPathLink; тип выхода следует за полем.
		const customDesc = {
			id: 'custom', line: '0.1', title: 'Custom', hosts: ['machine'], inputs: [],
			fields: [
				{ id: 'kind', kind: 'select', label: 'Kind', options: [{ value: 'video' }, { value: 'audio' }], default: 'video' },
				{ id: 'flag', kind: 'checkbox', label: 'Flag', default: false },
				{ id: 'workflow', kind: 'path', label: 'Workflow', default: 'flow.json' },
			],
			customInputs: [
				{ id: 'add', label: 'Add', hint: 'Добавить', kinds: ['link', 'text', 'number', 'range', 'checkbox', 'timecode', 'timeRange'], defaultType: 'video' },
				{ id: 'patch', label: 'Patch', kinds: ['jsonPath'], sourceField: 'workflow', defaultType: 'video' },
			],
			outputs: [{ id: 'out', type: 'video', label: 'Out', typeFrom: 'add' }],
		};
		const customUi = adapter.uiNodeFromDescription(customDesc);
		const customProps = Object.fromEntries(customUi.data.properties.map((p) => [p.id, p]));
		expectEqual(`${where}: customInputs — прежние кнопки`, [customProps.add.controlType, customProps.patch.controlType], ['addLink', 'addPathLink']);
		expectEqual(`${where}: customInputs — виды и значения`, [customProps.add.controlProps.allowedTypes, customProps.add.controlProps.value, customProps.patch.controlProps.jsonSourcePropertyId], [
			['Link', 'TextEdit', 'Slider', 'NumberRange', 'Checkbox', 'Timecode', 'TimeRange'], ['video'], 'workflow',
		]);
		expectEqual(`${where}: typeFrom у группы`, customUi.data.output, { sourceProperty: 'add', typeFromProperty: 'add' });
		const { selectedTypeOf } = await loadTs('src/NODE_WIN/utils/selectedTypeOf.ts', 'custom-selectedTypeOf');
		const changedCustom = customUi.data.properties.map((p) => p.id === 'add' ? { ...p, controlProps: { ...p.controlProps, value: ['audio'] } } : p);
		expectEqual(`${where}: тип выхода меняется с группой`, [selectedTypeOf(customUi.data.properties, 'add'), selectedTypeOf(changedCustom, 'add')], ['video', 'audio']);
		const byField = adapter.uiNodeFromDescription({ ...customDesc, outputs: [{ id: 'out', type: 'video', label: 'Out', typeFrom: 'kind' }] });
		const changedField = byField.data.properties.map((p) => p.id === 'kind' ? { ...p, controlProps: { ...p.controlProps, value: 'audio' } } : p);
		expectEqual(`${where}: тип выхода меняется с полем`, [selectedTypeOf(byField.data.properties, 'kind'), selectedTypeOf(changedField, 'kind')], ['video', 'audio']);
		const mapped = adapter.uiNodeFromDescription({ ...customDesc, outputs: [{ id: 'out', type: 'text', label: 'Out', typeFrom: { field: 'flag', map: { true: 'text', false: 'string' } } }] });
		expectEqual(`${where}: тип выхода по галочке`, [mapped.data.output.sourceProperty, mapped.data.properties.find((p) => p.id === 'flag').outputTypeMap], ['flag', { true: 'text', false: 'string' }]);
		const byExtension = adapter.uiNodeFromDescription({ ...customDesc, outputs: [{ id: 'out', type: 'file', label: 'Out', typeFrom: { field: 'workflow', by: 'extension' } }] });
		expectEqual(`${where}: тип выхода по расширению`, [byExtension.data.output.sourceProperty, byExtension.data.properties.find((p) => p.id === 'workflow').outputType], ['workflow', 'typeByExtension']);
	}

	// ── 2а. Окна плагинов (add-portable-plugins, 7.2) ──────────────────────────
	// Отдельная секция: общий формат и files ↔ файлы проверяет секция 2, здесь —
	// только договор window.js/window.css и самопроверка детектора копии React.
	{
		const previousHost = globalThis.__ffwHost;
		const reactModule = await import('react');
		const jsxRuntime = await import('react/jsx-runtime');
		globalThis.__ffwHost = { React: reactModule.default ?? reactModule, jsxRuntime };
		try {
			for (const name of builds) {
				const dir = path.join(distr, name);
				const manifest = JSON.parse(await fs.readFile(path.join(dir, PLUGIN_FILES.manifest), 'utf8'));
				const hasWindow = manifest.files?.window === true;
				const hasCss = manifest.files?.windowCss === true;
				const where = `distr-plugins/${name}`;
				if (hasWindow !== hasCss) fail(where, 'files.window и files.windowCss должны объявляться вместе');
				else ok();
				if (!hasWindow) continue;

				const file = path.join(dir, PLUGIN_FILES.window);
				const code = await fs.readFile(file, 'utf8');
				if (hasDefaultExport(code)) ok();
				else fail(`${where}/window.js`, 'нет export default React-компонента');
				const imports = findImports(code);
				if (imports.length) fail(`${where}/window.js`, `остались импорты: ${imports.join(', ')}`);
				else ok();
				const react = reactCopyEvidence(code);
				if (react.length) fail(`${where}/window.js`, `внутри копия React: ${react.join(', ')}`);
				else ok();
				const processRefs = windowProcessEvidence(code);
				if (processRefs.length) fail(`${where}/window.js`, `обращения к process в браузерном бандле: ${processRefs.slice(0, 4).join(' | ')}`);
				else ok();
				const savedProcess = globalThis.process;
				try {
					// Модульный smoke без shim: в браузере process отсутствует. React по-прежнему
					// даёт только хозяин через __ffwHost, как требует договор окна.
					globalThis.process = undefined;
					const mod = await import(pathToFileURL(file).href + `?check-no-process=${Date.now()}`);
					if (mod.default) ok();
					else fail(`${where}/window.js`, 'модуль импортирован, но default пуст');
				} catch (e) {
					fail(`${where}/window.js`, `не импортируется с __ffwHost и без process: ${e.message}`);
				} finally {
					globalThis.process = savedProcess;
				}

				const css = await fs.readFile(path.join(dir, PLUGIN_FILES.windowCss), 'utf8');
				const cssErrors = windowCssErrors(css);
				if (cssErrors.length) for (const e of cssErrors.slice(0, 12)) fail(`${where}/window.css`, e);
				else ok();
			}
		} finally {
			if (previousHost === undefined) delete globalThis.__ffwHost;
			else globalThis.__ffwHost = previousHost;
		}

		// Команда обязана упасть на настоящем React внутри: собираем такой бандл
		// специально и проверяем, что детектор его распознаёт.
		const bad = await esbuild.build({
			stdin: { contents: "import React from 'react'; export default function BrokenWindow() { return React.createElement('div'); }", resolveDir: root, loader: 'js', sourcefile: 'broken-window.js' },
			bundle: true,
			write: false,
			platform: 'neutral',
			format: 'esm',
			target: 'es2022',
			sourcemap: 'inline',
			logLevel: 'silent',
		});
		if (reactCopyEvidence(bad.outputFiles[0].text).length) ok();
		else fail('самопроверка окна', 'сборка с React внутри не распознана');
		if (windowCssErrors('.ffw-window .flex{display:flex}').length === 0) ok();
		else fail('самопроверка окна', 'правильно изолированный CSS отклонён');
		if (windowCssErrors('.outside{display:flex}').length > 0) ok();
		else fail('самопроверка окна', 'селектор вне .ffw-window не отклонён');
		if (windowProcessEvidence('export default function Broken() { return process.env.NODE_ENV; }').length > 0) ok();
		else fail('самопроверка окна', 'обращение к process не распознано');
		if (windowProcessEvidence('export default function Clean() { return "production"; }').length === 0) ok();
		else fail('самопроверка окна', 'production-код без process отклонён');
	}

	// ── 2б. Ресурсы машины copyAssets (add-portable-plugins, 7.3) ───────────────
	{
		// У реальных сборок сверяем наличие, тип и размер; большой whisper не читаем в память.
		for (const [name, info] of buildAssets) {
			for (const rel of info.assets) {
				const where = `distr-plugins/${name}/${rel}`;
				try {
					const source = path.join(info.sourceDir, ...rel.split('/'));
					const target = path.join(distr, name, ...rel.split('/'));
					const [a, b] = await Promise.all([fs.lstat(source), fs.lstat(target)]);
					if (a.isSymbolicLink() || b.isSymbolicLink()) fail(where, 'symlink запрещён');
					else if (a.isDirectory() !== b.isDirectory() || a.isFile() !== b.isFile()) fail(where, 'тип ресурса отличается от исходника');
					else if (a.isFile() && a.size !== b.size) fail(where, `размер ${b.size}, у исходника ${a.size}`);
					else ok();
				} catch (e) {
					fail(where, `ресурс не проверен: ${e.message}`);
				}
			}
		}

		// Лексические опасные пути, коллизии и сайт отклоняются до копирования.
		for (const bad of ['/abs/bin', '../escape', 'a/../escape', 'C:\\\\bin', 'run.js', 'plugin.json/evil', 'a//b', './bin']) {
			try {
				normalizeCopyAssets([bad], ['machine']);
				fail('самопроверка copyAssets', `опасный путь принят: ${bad}`);
			} catch {
				ok();
			}
		}
		for (const [list, hosts, label] of [
			[['whisper', 'whisper/mac'], ['machine'], 'пересечение ресурсов'],
			[['whisper'], ['machine', 'site'], 'site + resources'],
		]) {
			try {
				normalizeCopyAssets(list, hosts);
				fail('самопроверка copyAssets', `${label} принято`);
			} catch {
				ok();
			}
		}
		expectEqual('самопроверка copyAssets: относительный каталог разрешён', normalizeCopyAssets(['whisper'], ['machine']), ['whisper']);

		const makePlugin = async (pluginDir, id, assets, hosts = ['machine']) => {
			await fs.mkdir(pluginDir, { recursive: true });
			await fs.writeFile(path.join(pluginDir, 'node.ts'), `export default { hosts: ${JSON.stringify(hosts)}, title: 'Fixture', inputs: [], outputs: [], fields: [] };\n`);
			await fs.writeFile(path.join(pluginDir, 'run.ts'), 'export default async function run() { return {}; }\n');
			return { id, name: id, version: '0.1', apiVersion: 2, copyAssets: assets };
		};

		// Бинарный каталог копируется рекурсивно и байт-в-байт, включая executable-бит.
		const fixtureRoot = path.join(tmp, 'assets-success-root');
		const fixturePlugin = path.join(tmp, 'assets-success-plugin');
		const manifest = await makePlugin(fixturePlugin, 'assetFixture', ['whisper']);
		const binary = Buffer.alloc(1024 * 1024 + 17);
		for (let i = 0; i < binary.length; i++) binary[i] = (i * 31 + 255) & 255;
		await fs.mkdir(path.join(fixturePlugin, 'whisper', 'mac'), { recursive: true });
		await fs.mkdir(path.join(fixturePlugin, 'whisper', 'vad'), { recursive: true });
		await fs.writeFile(path.join(fixturePlugin, 'whisper', 'mac', 'whisper.bin'), binary);
		await fs.chmod(path.join(fixturePlugin, 'whisper', 'mac', 'whisper.bin'), 0o755);
		await fs.writeFile(path.join(fixturePlugin, 'whisper', 'vad', 'config.txt'), 'model=vad\n');
		const success = await buildPluginV2({ root: fixtureRoot, pluginDir: fixturePlugin, manifest });
		const copied = await fs.readFile(path.join(success.outDir, 'whisper', 'mac', 'whisper.bin'));
		expectEqual('самопроверка copyAssets: бинарник байт-в-байт', copied.equals(binary), true);
		expectEqual('самопроверка copyAssets: размер бинарника', copied.length, binary.length);
		expectEqual('самопроверка copyAssets: executable-бит', ((await fs.stat(path.join(success.outDir, 'whisper', 'mac', 'whisper.bin'))).mode & 0o111) !== 0, true);
		expectEqual('самопроверка copyAssets: структура каталога', await fs.readFile(path.join(success.outDir, 'whisper', 'vad', 'config.txt'), 'utf8'), 'model=vad\n');

		// Symlink отклонён, а прежняя рабочая сборка не удалена: ошибка была в stage.
		const symlinkRoot = path.join(tmp, 'assets-symlink-root');
		const symlinkPlugin = path.join(tmp, 'assets-symlink-plugin');
		const symlinkManifest = await makePlugin(symlinkPlugin, 'assetSymlink', ['whisper']);
		const oldOut = path.join(symlinkRoot, 'distr-plugins', 'assetSymlink@0.1');
		await fs.mkdir(oldOut, { recursive: true });
		await fs.writeFile(path.join(oldOut, 'run.js'), 'old-build\n');
		const outside = path.join(tmp, 'assets-outside');
		await fs.mkdir(outside, { recursive: true });
		await fs.writeFile(path.join(outside, 'secret.bin'), 'outside');
		await fs.symlink(outside, path.join(symlinkPlugin, 'whisper'), 'dir');
		let symlinkError = '';
		try {
			await buildPluginV2({ root: symlinkRoot, pluginDir: symlinkPlugin, manifest: symlinkManifest });
		} catch (e) {
			symlinkError = e instanceof Error ? e.message : String(e);
		}
		if (symlinkError.includes('symlink')) ok();
		else fail('самопроверка copyAssets', `symlink не отклонён: ${symlinkError || 'сборка прошла'}`);
		expectEqual('самопроверка copyAssets: старая сборка цела после отказа', await fs.readFile(path.join(oldOut, 'run.js'), 'utf8'), 'old-build\n');

		// ── Плагин-слой (add-chart-plugin): только layer.ts, правило состава, детерминизм ──
		const layerSource = (body) => `export default { type: 'layerFixture', async create() { return { draw(ctx, f) { ${body} } }; } };\n`;
		const makeLayer = async (dir, files) => {
			await fs.mkdir(dir, { recursive: true });
			for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(dir, name), text);
			return { id: 'layerFixture', name: 'Layer fixture', version: '0.1', apiVersion: 2 };
		};
		{
			const layerRoot = path.join(tmp, 'layer-only-root');
			const layerDir = path.join(tmp, 'layer-only-plugin');
			const m = await makeLayer(layerDir, { 'layer.ts': layerSource('ctx.fillRect(0, 0, f.width * (f.t / 10), f.height);') });
			const built = await buildPluginV2({ root: layerRoot, pluginDir: layerDir, manifest: m });
			const out = new Set(await fs.readdir(built.outDir));
			expectEqual('самопроверка слоя: только слой — есть layer.js', out.has('layer.js'), true);
			expectEqual('самопроверка слоя: только слой — нет node.json и run.js', out.has('node.json') || out.has('run.js'), false);
			const bm = JSON.parse(await fs.readFile(path.join(built.outDir, 'plugin.json'), 'utf8'));
			expectEqual('самопроверка слоя: files.layer', bm.files?.layer, true);
			expectEqual('самопроверка слоя: хозяева по умолчанию — оба', [...bm.hosts].sort(), ['machine', 'site']);
			for (const e of validateManifestV2(bm)) fail('самопроверка слоя: plugin.json', e);
			const errorsBefore = errors.length;
			await checkLayerBuild('самопроверка слоя', path.join(built.outDir, 'layer.js'), bm);
			expectEqual('самопроверка слоя: детерминированный слой проходит проверку', errors.length, errorsBefore);
			// Хеш зависит от layer.js.
			await fs.writeFile(path.join(layerDir, 'layer.ts'), layerSource('ctx.fillRect(1, 0, f.width * (f.t / 10), f.height);'));
			const rebuilt = await buildPluginV2({ root: layerRoot, pluginDir: layerDir, manifest: m });
			if (rebuilt.hash !== built.hash) ok();
			else fail('самопроверка слоя', 'хеш сборки не изменился после правки layer.ts');
		}
		{
			const randomRoot = path.join(tmp, 'layer-random-root');
			const randomDir = path.join(tmp, 'layer-random-plugin');
			const m = await makeLayer(randomDir, { 'layer.ts': layerSource('ctx.fillRect(Math.random(), 0, 1, 1);') });
			const built = await buildPluginV2({ root: randomRoot, pluginDir: randomDir, manifest: m });
			const before = errors.length;
			await checkLayerBuild('самопроверка слоя (случайный)', path.join(built.outDir, 'layer.js'), JSON.parse(await fs.readFile(path.join(built.outDir, 'plugin.json'), 'utf8')));
			if (errors.length > before) {
				errors.length = before; // ожидаемая ошибка — проверка её поймала
				ok();
			} else fail('самопроверка слоя', 'слой с Math.random() прошёл проверку детерминизма');
		}
		// ── Части сборки (add-chart-3d, Д4): <имя>.part.ts → <имя>.part.js, files.parts, хеш ──
		{
			const partRoot = path.join(tmp, 'layer-part-root');
			const partDir = path.join(tmp, 'layer-part-plugin');
			const m = await makeLayer(partDir, { 'layer.ts': layerSource('ctx.fillRect(0, 0, 1, 1);'), 'extra.part.ts': 'export const answer = 42;\n' });
			const built = await buildPluginV2({ root: partRoot, pluginDir: partDir, manifest: m });
			const out = new Set(await fs.readdir(built.outDir));
			const bm = JSON.parse(await fs.readFile(path.join(built.outDir, 'plugin.json'), 'utf8'));
			expectEqual('самопроверка частей: extra.part.js в сборке и в files.parts', [out.has('extra.part.js'), bm.files?.parts], [true, ['extra']]);
			for (const e of validateManifestV2(bm)) fail('самопроверка частей: plugin.json', e);
			const part = await import(pathToFileURL(path.join(built.outDir, 'extra.part.js')).href + `?check=${Date.now()}`);
			expectEqual('самопроверка частей: экспорт части', part.answer, 42);
			const env = offlineLayerEnv({ dir: built.outDir, manifest: bm });
			expectEqual('самопроверка частей: loadPart своей части', (await env.loadPart('extra')).answer, 42);
			let refused = false;
			await env.loadPart('nope').catch(() => (refused = true));
			expectEqual('самопроверка частей: части не из files.parts — отказ', refused, true);
			await fs.writeFile(path.join(partDir, 'extra.part.ts'), 'export const answer = 43;\n');
			const rebuilt = await buildPluginV2({ root: partRoot, pluginDir: partDir, manifest: m });
			if (rebuilt.hash !== built.hash) ok();
			else fail('самопроверка частей', 'хеш сборки не изменился после правки части');
			expectEqual('самопроверка частей: files.parts — только имена частей', validateManifestV2({ ...bm, files: { layer: true, parts: ['../x'] } }).length > 0, true);
		}
		for (const [label, files, expected] of [
			['часть без слоя', { 'node.ts': "export default { hosts: ['machine'], title: 'x', inputs: [], outputs: [], fields: [] };\n", 'run.ts': 'export default async function run() { return {}; }\n', 'extra.part.ts': 'export const a = 1;\n' }, 'без layer.ts'],
			['часть с импортом Node', { 'layer.ts': layerSource(''), 'extra.part.ts': "import fs from 'fs'; export const a = fs;\n" }, 'встроенные модули Node'],
			['имя части', { 'layer.ts': layerSource(''), 'Bad_Name.part.ts': 'export const a = 1;\n' }, 'имя части'],
		]) {
			const dir = path.join(tmp, `part-bad-${label.replace(/[^a-z]/gi, '')}-${Math.random().toString(36).slice(2, 7)}`);
			const m = await makeLayer(dir, files);
			try {
				await buildPluginV2({ root: path.join(tmp, 'part-bad-root'), pluginDir: dir, manifest: m });
				fail('самопроверка частей', `${label}: сборка прошла`);
			} catch (e) {
				if (String(e.message).includes(expected)) ok();
				else fail('самопроверка частей', `${label}: другая ошибка — ${e.message}`);
			}
		}
		// ── «Сцена» (add-stream-runner): только scene.ts, правило состава, следы программы ──
		const sceneSource = (body) => `export default async function createScene(init) { ${body} return { ready: async () => ({ warnings: [], byLayer: {} }), renderFrame: async () => ({ layerErrors: [] }), audio: async (f, n) => new Float32Array(n * 2), apply: async () => ({ ok: true }), dispose() {} }; }\n`;
		{
			const sceneRoot = path.join(tmp, 'scene-only-root');
			const sceneDir = path.join(tmp, 'scene-only-plugin');
			const m = await makeLayer(sceneDir, { 'scene.ts': sceneSource('void init;') });
			const built = await buildPluginV2({ root: sceneRoot, pluginDir: sceneDir, manifest: { ...m, id: 'sceneFixture' } });
			const out = new Set(await fs.readdir(built.outDir));
			expectEqual('самопроверка сцены: только сцена — есть scene.js, нет node.json и run.js', [out.has('scene.js'), out.has('node.json') || out.has('run.js')], [true, false]);
			const bm = JSON.parse(await fs.readFile(path.join(built.outDir, 'plugin.json'), 'utf8'));
			expectEqual('самопроверка сцены: files.scene, хозяева по умолчанию — оба', [bm.files?.scene, [...bm.hosts].sort()], [true, ['machine', 'site']]);
			for (const e of validateManifestV2(bm)) fail('самопроверка сцены: plugin.json', e);
			const before = errors.length;
			await checkSceneBuild('самопроверка сцены (заглушка)', path.join(built.outDir, 'scene.js'));
			// Заглушка не рисует текст — проверка обязана это поймать, остальное она проходит.
			const caught = errors.slice(before);
			errors.length = before;
			expectEqual('самопроверка сцены: заглушка без текста поймана только на кадре', caught.map((e) => e.replace(/^[^:]+: /, '')), ['кадр со слоем текста не нарисовал текст']);
		}
		expectEqual('самопроверка сцены: следы программы', [
			sceneForbiddenTraces('const x = window.__TAURI__;'),
			sceneForbiddenTraces('await window.__TAURI_INTERNALS__.invoke("x");'),
			sceneForbiddenTraces('const u = convertFileSrc(p); fetch("http://ipc.localhost/x"); img.src = "http://asset.localhost/a";'),
			sceneForbiddenTraces('export default async function createScene() {}\n//# sourceMappingURL=data:application/json;base64,invoke'),
		], [['__TAURI__'], ['__TAURI__', 'invoke'], ['convertFileSrc', 'ipc.localhost', 'asset.localhost'], []]);
		for (const [label, files, needle] of [
			['ни ноды, ни слоя', { 'README.md': 'x' }, 'ни ноды'],
			['scene.ts рядом с нодой', { 'node.ts': "export default { hosts: ['machine'], title: 'x', inputs: [], outputs: [], fields: [] };\n", 'run.ts': 'export default async function run() { return {}; }\n', 'scene.ts': sceneSource('') }, 'отдельный плагин «Сцена»'],
			['window.tsx у сцены', { 'scene.ts': sceneSource(''), 'window.tsx': 'export default function W() { return null; }\n' }, 'части ноды'],
			['следы программы в scene.ts', { 'scene.ts': sceneSource('const w = globalThis.__TAURI__;') }, 'следы программы'],
			['node.ts без run.ts', { 'node.ts': "export default { hosts: ['machine'], title: 'x', inputs: [], outputs: [], fields: [] };\n" }, 'нет run.ts'],
			['window.tsx у слоя', { 'layer.ts': layerSource(''), 'window.tsx': 'export default function W() { return null; }\n' }, 'части ноды'],
		]) {
			const dir = path.join(tmp, `layer-bad-${label.replace(/[^a-z]/gi, '')}-${Math.random().toString(36).slice(2, 7)}`);
			const m = await makeLayer(dir, files);
			let message = '';
			try {
				await buildPluginV2({ root: path.join(dir, '..', path.basename(dir) + '-root'), pluginDir: dir, manifest: m });
			} catch (e) {
				message = e instanceof Error ? e.message : String(e);
			}
			if (message.includes(needle)) ok();
			else fail(`самопроверка слоя: ${label}`, `ждали ошибку «${needle}», получили: ${message || 'сборка прошла'}`);
		}
	}

	// ── 3. kit: условия показа и имя файла ─────────────────────────────────────
	{
		const where = 'kit/plugin/fields';
		const F = [
			{ id: 'position', kind: 'select', label: 'P', default: 'tr', options: [{ value: 'tr' }, { value: 'custom' }] },
			{ id: 'x', kind: 'number', label: 'X', default: 5, showIf: { param: 'position', in: ['custom'] } },
			{ id: 'y', kind: 'number', label: 'Y', showIf: { param: 'x', notIn: ['0'] } },
			{ id: 'z', kind: 'text', label: 'Z', showIf: { all: [{ param: 'position', in: ['custom'] }, { not: { param: 'mode', in: [true] } }] } },
			{ id: 'mode', kind: 'checkbox', label: 'M', default: false },
			{
				id: 'fmt',
				kind: 'select',
				label: 'F',
				default: 'a',
				options: [{ value: 'a' }, { value: 'b', showIf: { param: 'mode', in: [true] } }],
			},
		];
		// Скрытое поле не уходит; цепочка: x скрыто → y (notIn) выполнено, как на сайте.
		expectEqual(`${where}: скрытое не уходит`, fields.effectiveParams(F, { position: 'tr', x: 7 }), { position: 'tr', y: undefined, mode: false, fmt: 'a' });
		expectEqual(`${where}: видимое с умолчанием`, fields.effectiveParams(F, { position: 'custom' }), { position: 'custom', x: 5, z: undefined, mode: false, fmt: 'a' });
		// Выбор вне доступных вариантов — умолчанием.
		expectEqual(`${where}: вариант скрыт условием`, fields.effectiveParams(F, { position: 'tr', fmt: 'b' }).fmt, 'a');
		expectEqual(`${where}: вариант доступен`, fields.effectiveParams(F, { position: 'tr', fmt: 'b', mode: true }).fmt, 'b');
		expectEqual(`${where}: not`, fields.fieldVisible(F[3], { position: 'custom', mode: true }, F), false);
		expectEqual(`${where}: in по цепочке`, fields.conditionHolds({ param: 'x', in: [5] }, { position: 'tr', x: 5 }, F), false);
		// Выбор со словарём хозяина или своим вводом: значение не из options — не умолчание.
		const open = [
			{ id: 'k', kind: 'select', label: 'K', optionsFrom: 'fileKinds', options: [{ value: 'all' }], default: 'all' },
			{ id: 'l', kind: 'select', label: 'L', free: true, options: [{ value: 'en' }], default: 'en' },
		];
		expectEqual(`${where}: выбор со словарём и своим вводом`, fields.effectiveParams(open, { k: 'video', l: 'de' }), { k: 'video', l: 'de' });
	}
	{
		const where = 'kit/utils/fileName ↔ полифил path';
		const kit = await loadTs('kit/utils/fileName.ts', 'fileName');
		const poly = await loadTs('src/PluginAPI/path.ts', 'pathPolyfill');
		const samples = [
			'/Users/a/clip.mp4',
			'/Users/a/Видео [ru] (draft).MOV',
			'C:\\Users\\a\\clip.final.mkv',
			'C:/mixed\\sep/file.Png',
			'\\\\server\\share\\x.wav',
			'/a/b/',
			'/a/.hidden',
			'/a/noext',
			'name only.mp4',
			'plain text',
			'',
		];
		for (const p of samples) {
			const ext = poly.extname(p);
			expectEqual(`${where}: extName(${JSON.stringify(p)})`, kit.extName(p), ext);
			expectEqual(`${where}: baseName(${JSON.stringify(p)}, ext)`, kit.baseName(p, ext), poly.basename(p, ext));
		}
	}

	// ── 4. Случаи плагинов: scripts/plugin-cases/<id>.mjs ───────────────────────
	// Один файл — сверка одного плагина (upgrade, v2 против v1, SiteContext). Файлы с `_` —
	// помощники (_harness.mjs). Новый плагин v2 — новый файл, этот скрипт не трогать.
	{
		const casesDir = path.join(root, 'scripts', 'plugin-cases');
		const harness = await import(pathToFileURL(path.join(casesDir, '_harness.mjs')).href);
		const caseFiles = (await fs.readdir(casesDir)).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')).sort();
		for (const file of caseFiles) {
			try {
				const mod = await import(pathToFileURL(path.join(casesDir, file)).href);
				await mod.default({ root, distr, tmp, fail, ok, notes, expectEqual, loadTs, exists, harness });
			} catch (e) {
				fail(`plugin-cases/${file}`, e?.stack ?? String(e));
			}
		}
	}
} catch (e) {
	fail('plugins:check', e?.stack ?? String(e));
} finally {
	await fs.rm(tmp, { recursive: true, force: true });
}

for (const n of notes) console.log(`ℹ️  ${n}`);
if (errors.length) {
	console.error(`\n❌ plugins:check — ошибок: ${errors.length}`);
	for (const e of errors) console.error(`  • ${e}`);
	process.exit(1);
}
console.log(`✅ plugins:check — проверок: ${checks}, ошибок нет`);
