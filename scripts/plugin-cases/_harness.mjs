// Помощники случаев `npm run plugins:check` (scripts/plugin-cases/<id>.mjs).
//
// Случай — сверка одного плагина v2: upgrade с прошлой линии, run.js против бандла v1 на
// одинаковых входах, тот же run.js на голом SiteContext. Файлы с `_` — помощники, не случаи.
//
// Случай экспортирует по умолчанию `async (t) => …`, где t — то, что даёт plugins-check.mjs:
//   { root, distr, tmp, fail, ok, notes, expectEqual, loadTs, exists, harness }
// `harness` — этот модуль:
//   loadV2(t, id, line)              — собранная линия v2: { dir, node, run, upgrade } или null
//   loadV1(t, dirName, file, export) — бандл v1 с полифилом path программы или null
//   siteCtx(t, opts)                 — голый SiteContext, как его даст сервер сайта; подписи файлов
//                                      (`ctx.files.label`) — `opts.label(path)`, по умолчанию null
//   machineHost(opts)                — подменённый ctx программы (PluginContext v1) с памятью вызовов:
//                                      ОДИН и тот же для v1 (`v1(execObj, description, host.pluginCtx)`)
//                                      и для v2 (через machineRun) — так их и сверяют
//   machineRun(t, opts)              — шаг v2 на машине целиком, как его исполнит processItem
//   machineDescription(over)         — description элемента для машины (маски путей, виды файлов)
//   maskRandom(p, n)                 — путь с отброшенной случайной частью запасного имени
//
// ── machineRun(t, { node, run, execObj, description, probe, ffmpeg, files, fs, machine, stepId }) ──
// Шаг: execObj графа → runPluginV2 (callArgsV2 → MachineContext → run) → выход ноды. Код хозяина
// настоящий (src/PROCESSING/runPluginV2.ts, src/PluginAPI/machineContext.ts, движок масок), подменены
// только сервисы программы — их даёт machineHost:
//   node        — описание ноды (node.json; у loadV2 — `.node`);
//   run         — run-функция: из run.js (`loadV2(...).run`) или своя в случае;
//   execObj     — шаг очереди, как его строит createProcessQueue: значения свойств по id,
//                 `import` — уже разрешённые входы `{ id: [...] }`. Копии «+» повторяемого входа —
//                 по ПОДПИСИ и по порядку: `{ clips: '', 'New Link 1': '', clips__add: [], import:
//                 { clips: [...], 'New Link 1': [...] } }` (ключ «+» — repeatAddId из pluginNodeV2.ts);
//   description — description элемента (по умолчанию machineDescription()): ctx.output, fileKinds, progress;
//   probe(p)    — VideoFileInfo вместо ffmpeg.getInfo программы (ctx.ffmpeg.probe и ctx.machine);
//                 не задан — вызов падает;
//   ffmpeg(args)— вместо запуска ffmpeg (по умолчанию только запись в calls.ffmpeg);
//   files       — { путь: текст } — что уже лежит в подменённой fs; fs — подмена её методов;
//   machine     — подмена остальных сервисов PluginContext (exec, http, …);
//   stepId      — id шага (по умолчанию 'n1').
// Возвращает { output, error, calls, files, pluginCtx }:
//   output — выход ноды (как его кладёт processItem в results) или null, если шаг упал;
//   error  — текст ошибки или null;
//   calls  — { ffmpeg: [args], getInfo: [path], statusbar: [text], log: [[level, text]],
//              mkdir: [path], remove: [path], write: [path], copy: [[from, to]] };
//   files  — Map путь → текст: подменённая fs после шага (папки — в files.dirs).

import fs from 'fs/promises';
import path from 'path';
import { pathToFileURL } from 'url';
import { PLUGIN_FILES } from '../../plugins-dev/_packScripts/v2-format.js';

/** Словарь видов файлов машины по умолчанию (`defaultFileTypes` в pathPattern_store). */
export const TYPE_OF_FILE = {
	video: ['avi', 'mov', 'mp4', 'mpeg', 'mpg', 'm2v', 'm4v', 'ts', 'mxf', 'mkv'],
	audio: ['mp3', 'wav'],
	image: ['jpg', 'jpeg', 'png', 'tiff', 'tga', 'pdf', 'gif', 'pgf'],
	text: ['txt', 'json'],
	title: ['lrc', 'srt'],
	xlsx: ['tsv', 'csv'],
	aep: ['aep'],
	moho: ['moho'],
	scripts: ['js', 'jsx', 'lua'],
};

/** Собранная линия v2: описание, run, upgrade (если есть). `null` — сборки нет. */
export async function loadV2({ distr, exists }, id, line) {
	const dir = path.join(distr, `${id}@${line}`);
	if (!(await exists(path.join(dir, PLUGIN_FILES.run)))) return null;
	const node = JSON.parse(await fs.readFile(path.join(dir, PLUGIN_FILES.node), 'utf8'));
	const module = await import(pathToFileURL(path.join(dir, PLUGIN_FILES.run)).href);
	const run = module.default;
	const poll = typeof module.poll === 'function' ? module.poll : undefined;
	const upgradeFile = path.join(dir, PLUGIN_FILES.upgrade);
	const upgrade = (await exists(upgradeFile)) ? (await import(pathToFileURL(upgradeFile).href)).upgrade : null;
	return { dir, node, run, poll, upgrade };
}

/**
 * Бандл v1 из distr-plugins как есть, но `path` — полифил программы (как в окне обработки).
 * `file` — имя .js в папке сборки, `exportName` — функция-точка входа. `null` — сборки нет
 * (исходник старой линии — в истории git).
 */
export async function loadV1({ root, distr, loadTs, exists }, dirName, file, exportName) {
	const full = path.join(distr, dirName, file);
	if (!(await exists(full))) return null;
	const polyPath = path.join(root, 'src/PluginAPI/path.ts');
	const mod = await loadTs(path.relative(root, full), `${dirName.replace(/[^A-Za-z0-9_.-]/g, '_')}-v1`, [
		{
			name: 'path-polyfill',
			setup(b) {
				b.onResolve({ filter: /^(node:)?path$/ }, () => ({ path: polyPath }));
			},
		},
	]);
	return exportName ? mod[exportName] : mod;
}

let seq = 0;

/**
 * Полный SiteContext для проверки — как его даст сервер сайта. Файлы настоящие, в своей
 * временной папке внутри `t.tmp`. Что плагин просил — в `calls`.
 *   opts.probe(path) → MediaInfo;  opts.run(args) — вместо ffmpeg (по умолчанию только запись);
 *   opts.fileKinds — словарь видов (по умолчанию TYPE_OF_FILE);
 *   opts.label(path) → подпись файла или null — `ctx.files.label` (plugin-list-by-reference): на
 *   сайте — подпись элемента; по умолчанию подписей нет, как на машине.
 */
export async function siteCtx(t, opts = {}) {
	const dir = path.join(t.tmp, `site-${++seq}`);
	await fs.mkdir(dir, { recursive: true });
	const calls = { ffmpeg: [], progress: [], log: [], outputs: [] };
	const used = new Set();
	const ctx = {
		host: 'site',
		tmp: { dir, file: (name) => path.join(dir, path.basename(name)) },
		ffmpeg: {
			run: async (args) => {
				calls.ffmpeg.push(args);
				if (opts.run) await opts.run(args);
			},
			probe: async (p) => {
				if (!opts.probe) throw new Error(`probe не подменён: ${p}`);
				return opts.probe(p);
			},
		},
		log: (level, text) => calls.log.push([level, text]),
		signal: new AbortController().signal,
		progress: (text) => calls.progress.push(text),
		fileKinds: opts.fileKinds ?? TYPE_OF_FILE,
		files: {
			readText: (p) => fs.readFile(p, 'utf8'),
			writeText: async (p, text) => {
				await fs.mkdir(path.dirname(p), { recursive: true });
				await fs.writeFile(p, text, 'utf8');
			},
			kind: async (p) => {
				try {
					return (await fs.stat(p)).isDirectory() ? 'dir' : 'file';
				} catch {
					return null;
				}
			},
			label: (p) => (opts.label ? (opts.label(p) ?? null) : null),
		},
		output: async ({ ext, from, suffix }) => {
			const base = from ? path.basename(from, path.extname(from)) : 'result';
			let name = `${base}${suffix ? ` (${suffix})` : ''}${ext}`;
			for (let i = 2; used.has(name); i++) name = `${base}${suffix ? ` (${suffix})` : ''} ${i}${ext}`;
			used.add(name);
			const out = path.join(dir, name);
			calls.outputs.push(out);
			return out;
		},
	};
	return { ctx, calls, dir };
}

// ── Машина ─────────────────────────────────────────────────────────────────

/** description элемента для машины — как его собирает обработка (findFilesForSingleFolder). */
export function machineDescription(over = {}) {
	return {
		infoText: 'Main / Proj',
		typeOfFile: TYPE_OF_FILE,
		localFolder: '/work',
		mainFolderName: 'Main',
		mainFolderPath: '/gd/Main',
		projectName: 'Proj',
		projectPathGD: '/gd/Main/Proj',
		findTime: '03.12.2026_10-00',
		clearName: 'clip',
		curItem: '/gd/Main/Proj/IN/clip.mp4',
		id: 'id1',
		pathAliases: {},
		...over,
	};
}

/**
 * Путь без случайной части запасного имени: `$random(n)` в конце скобок —
 * `clip (join aB3).mp4` → `clip (join ***).mp4`. Для сверки путей v1 и v2.
 */
export function maskRandom(p, n = 3) {
	return typeof p === 'string' ? p.replace(new RegExp(`([ (])[A-Za-z0-9_-]{${n}}\\)`, 'g'), '$1***)') : p;
}

/**
 * Подменённый ctx программы (PluginContext): fs в памяти, ffmpeg без запуска, строка
 * статуса и журнал — в calls. Опции — как у machineRun (probe, ffmpeg, files, fs, machine, stepId).
 */
export function machineHost(opts = {}) {
	const calls = { ffmpeg: [], getInfo: [], statusbar: [], log: [], mkdir: [], remove: [], write: [], copy: [] };
	const files = new Map(Object.entries(opts.files ?? {}));
	const dirs = new Set();
	files.dirs = dirs;
	const parent = (p) => p.replace(/[\\/][^\\/]*$/, '');
	const addDir = (p) => {
		for (let d = p; d && !dirs.has(d); d = parent(d)) dirs.add(d);
	};
	// Папки уже лежащих файлов — тоже есть.
	for (const file of files.keys()) addDir(parent(file));
	const under = (p, root) => p === root || p.startsWith(`${root}/`) || p.startsWith(`${root}\\`);
	const copyTo = (from, to) => {
		calls.copy.push([from, to]);
		if (!files.has(from) && !dirs.has(from)) throw new Error(`нет файла ${from}`);
		files.set(to, files.get(from) ?? '');
		addDir(parent(to));
	};
	const fsFake = {
		exists: async (p) => files.has(p) || dirs.has(p),
		existsFile: async (p) => files.has(p),
		existsFolder: async (p) => dirs.has(p),
		stat: async (p) => {
			if (!files.has(p) && !dirs.has(p)) throw new Error(`нет такого пути: ${p}`);
			const isDir = dirs.has(p);
			return { size: isDir ? 0 : (files.get(p) ?? '').length, mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0, isFile: !isDir, isDir, isSymlink: false };
		},
		read: async (p) => {
			if (!files.has(p)) throw new Error(`нет файла ${p}`);
			return files.get(p);
		},
		write: async (p, text) => {
			calls.write.push(p);
			files.set(p, String(text));
			addDir(parent(p));
			return { success: true };
		},
		append: async (p, text) => {
			calls.write.push(p);
			files.set(p, (files.get(p) ?? '') + String(text));
			addDir(parent(p));
			return { success: true };
		},
		mkdir: async (p) => {
			calls.mkdir.push(p);
			addDir(p);
		},
		remove: async (p) => {
			calls.remove.push(p);
			let removed = false;
			for (const k of [...files.keys()]) if (under(k, p)) removed = files.delete(k) || removed;
			for (const d of [...dirs]) if (under(d, p)) removed = dirs.delete(d) || removed;
			return removed;
		},
		copy: async (from, to) => copyTo(from, to),
		move: async (from, to) => {
			copyTo(from, to);
			files.delete(from);
		},
		copyFromCloud: async (from, to) => {
			copyTo(from, to);
			return { action: 'copied', bytes: (files.get(to) ?? '').length, hydrated: false };
		},
		local: async (p) => p,
		localAll: async (list) => [...list],
		...opts.fs,
	};
	const sendToMW = (type, payload) => {
		if (type === 'statusbar') calls.statusbar.push(typeof payload === 'string' ? payload : (payload?.text ?? ''));
		else if (type === 'log') calls.log.push([payload?.level ?? 'info', typeof payload === 'string' ? payload : (payload?.text ?? '')]);
		else if (type === 'error') calls.log.push(['error', payload?.message ?? payload?.text ?? String(payload)]);
	};
	const pluginCtx = {
		itemId: 'item',
		stepId: opts.stepId ?? 'n1',
		pluginId: 'test',
		pluginVersion: '0',
		signal: new AbortController().signal,
		hwCaps: null,
		log: (level, text) => calls.log.push([level, text]),
		send: () => {},
		sendToMW,
		invoke: async (command) => {
			throw new Error(`invoke(${command}) не подменён — machineHost({ machine: { invoke } })`);
		},
		fs: fsFake,
		paths: { tmpdir: async () => '/tmp' },
		ffmpeg: {
			getInfo: async (p) => {
				calls.getInfo.push(p);
				if (!opts.probe) throw new Error(`probe не подменён: ${p}`);
				return opts.probe(p);
			},
			run: async (arg) => {
				const args = Array.isArray(arg) ? arg : (arg?.command ?? []);
				calls.ffmpeg.push(args);
				if (opts.ffmpeg) await opts.ffmpeg(args);
				return { exit_code: 0, stdout: '', stderr: '', killed: false };
			},
		},
		...opts.machine,
	};
	// Аппаратные возможности — `ctx.machine.ffmpeg.caps()` (use-plugin-catalog 1.4), как `getHwCaps()`
	// программы. Отдаёт итоговое `hwCaps` подмены (`machine: { hwCaps }`, по умолчанию null — без
	// аппаратного кодирования), в том числе когда случай заменил весь `ffmpeg` своим.
	if (typeof pluginCtx.ffmpeg?.caps !== 'function') pluginCtx.ffmpeg = { ...pluginCtx.ffmpeg, caps: () => pluginCtx.hwCaps ?? null };
	return { pluginCtx, calls, files };
}

let runPluginV2Module = null;
let runPluginV2Tmp = null;

/** Шаг плагина v2 на машине целиком (описание — в шапке файла). */
let postLogModule = null;
let postLogTmp = null;

export async function machineRun(t, opts) {
	if (!runPluginV2Module || runPluginV2Tmp !== t.tmp) {
		runPluginV2Module = await t.loadTs('src/PROCESSING/runPluginV2.ts', 'harness-runPluginV2');
		runPluginV2Tmp = t.tmp;
	}
	const host = machineHost(opts);
	// Журнал публикаций — `ctx.machine.postLog` (use-plugin-catalog 1.4): как в программе (host.ts),
	// общий `kit/posting/postLog` пишет через подменённые файлы шага.
	if (typeof host.pluginCtx.postLog !== 'function') {
		if (!postLogModule || postLogTmp !== t.tmp) {
			postLogModule = await t.loadTs('kit/posting/postLog.ts', 'harness-postLog');
			postLogTmp = t.tmp;
		}
		const core = postLogModule;
		host.pluginCtx.postLog = (entry) => {
			const { projectPath, ...record } = entry;
			return core.appendRecord(projectPath, record, core.machinePostLogIO(host.pluginCtx));
		};
	}
	let output = null;
	let error = null;
	try {
		output = await runPluginV2Module.runPluginV2({
			execObj: opts.execObj ?? { import: {} },
			node: opts.node,
			run: opts.run,
			poll: opts.poll,
			pluginCtx: host.pluginCtx,
			runId: 'processing',
			description: opts.description ?? machineDescription(),
		});
	} catch (e) {
		error = e instanceof Error ? e.message : String(e);
	}
	return { output, error, calls: host.calls, files: host.files, pluginCtx: host.pluginCtx };
}
