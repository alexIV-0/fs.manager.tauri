// getFileFromFolder 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 3): upgrade; бандл
// 0.1 на harness.machineHost и 0.2 на harness.machineRun с настоящим сервисом масок программы
// (`pluginMasks` из src/PluginAPI/host.ts — IPC-модули подменены пустышками) и одним деревом
// папок в памяти. Случайный выбор (случайная подпапка, «один случайный», `countRange`) —
// Math.random подменён одной и той же последовательностью для обеих сторон. Сверяются выход,
// ошибка, листинги (`folders` / `filesByExt` с аргументами), журнал и строка статуса.
// Отличия 0.2 (шапка run.ts) — явно: абсолютная папка без связи, расширения из ctx.fileKinds.

import fs from 'fs/promises';
import path from 'path';

const ID = 'getFileFromFolder';
const where = 'getFileFromFolder 0.2 ↔ 0.1';
const P = '/gd/Main/Proj';

/** Настоящий сервис масок программы (host.ts) без IPC: модули с Tauri — пустышки. */
async function loadPluginMasks(t) {
	const stub = {
		name: 'host-ipc-stub',
		setup(b) {
			b.onResolve({ filter: /Utils\/(tauri-api|storageSeam|projectFonts)$/ }, (a) => ({ path: a.path, namespace: 'host-ipc-stub' }));
			b.onLoad({ filter: /.*/, namespace: 'host-ipc-stub' }, () => ({
				contents:
					'export const tauriAPI = {}; export const listFolder = () => {}; export const ensureLocal = async (p) => p; export const ensureProjectFont = () => {};' +
					' export const normalizeFontName = (s) => s; export const projectFontsDir = () => "";',
				loader: 'js',
			}));
		},
	};
	return (await t.loadTs('src/PluginAPI/host.ts', `${ID}-case-host`, [stub])).pluginMasks;
}

/** Одна и та же «случайная» последовательность для обеих сторон. */
async function withRandom(seed, fn) {
	const orig = Math.random;
	// Перемешанное зерно: у соседних зёрен первые значения иначе слишком похожи.
	let s = Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0;
	Math.random = () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
	try {
		return await fn();
	} finally {
		Math.random = orig;
	}
}

async function quiet(fn) {
	const { log, warn } = console;
	console.log = () => {};
	console.warn = () => {};
	try {
		return await fn();
	} finally {
		console.log = log;
		console.warn = warn;
	}
}

/** Дерево папок: папка → файлы и подпапки (имена). */
const TREE = {
	[P]: { files: ['root.txt'], folders: ['IN', 'footage', 'empty'] },
	[`${P}/IN`]: { files: ['clip.mp4'], folders: [] },
	[`${P}/footage`]: { files: ['a.mp4', 'b.MOV', 'c.png', 'd.txt', 'e.wav', 'noext'], folders: ['cats', 'dogs', 'v1.2'] },
	[`${P}/footage/cats`]: { files: ['cat1.mp4', 'cat2.jpg'], folders: ['kittens'] },
	[`${P}/footage/cats/kittens`]: { files: ['k.mp4'], folders: [] },
	[`${P}/footage/dogs`]: { files: ['dog.mov'], folders: [] },
	[`${P}/footage/v1.2`]: { files: [], folders: [] },
	[`${P}/empty`]: { files: [], folders: [] },
	'/Volumes/footage': { files: ['x.mp4', 'y.png'], folders: ['set'] },
	'/Volumes/footage/set': { files: ['z.mp4'], folders: [] },
	'/links/dir': { files: ['l.mp4'], folders: ['sub'] },
	'/links/dir/sub': { files: ['s.mp4', 's.txt'], folders: [] },
};

/** Листинг как у fs программы: имена относительно папки; рекурсивно — `sub/имя`. Нет папки — ошибка. */
function listing(rec) {
	const node = (folder) => {
		const n = TREE[folder];
		if (!n) throw new Error(`Invalid directory: ${folder}`);
		return n;
	};
	const walk = (folder, key, recursive, prefix = '') => {
		const n = node(folder);
		const out = n[key].map((name) => prefix + name);
		if (recursive) for (const sub of n.folders) out.push(...walk(`${folder}/${sub}`, key, true, `${prefix}${sub}/`));
		return out;
	};
	return {
		folders: async (folder, recursive = false) => {
			rec.push(['folders', folder, recursive]);
			return walk(folder, 'folders', recursive);
		},
		// Как host.fs.filesByExt: пустой exts — без фильтра; расширения — без точки, без регистра.
		filesByExt: async (folder, exts, recursive = false) => {
			rec.push(['filesByExt', folder, exts, recursive]);
			const files = walk(folder, 'files', recursive);
			if (!exts || exts.length === 0) return files;
			const set = new Set(exts.map((e) => e.toLowerCase().replace(/^\./, '')));
			return files.filter((name) => {
				const dot = name.lastIndexOf('.');
				return set.has(dot >= 0 ? name.slice(dot + 1).toLowerCase() : '');
			});
		},
	};
}

export default async function getFileFromFolderCase(t) {
	const { expectEqual, harness, notes, fail, loadTs, root } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(
			`${where}: upgrade`,
			v2.upgrade({ inputFolder: ['footage'], searchType: ['video'], searchInRandomFolder: true, recursiveSearch: false, oneRandomeFile: false, countRange: [1, 3] }, '0.1'),
			{ inputFolder: ['footage'], searchType: 'video', searchInRandomFolder: true, recursiveSearch: false, oneRandomeFile: false, countRange: [1, 3] },
		);
		expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({ inputFolder: [], searchType: [] }, '0.1'), {
			inputFolder: [],
			searchType: 'files',
			searchInRandomFolder: false,
			recursiveSearch: false,
			oneRandomeFile: false,
			countRange: [0, 0],
		});
		expectEqual(`${where}: upgrade строк и битого диапазона`, v2.upgrade({ inputFolder: '/abs', searchType: 'folders', countRange: ['2', 'x'] }, '0.1').countRange, [0, 0]);
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ inputFolder: ['x'], searchType: 'all' }, '0.2'), { inputFolder: ['x'], searchType: 'all' });
		// Промежуточная сборка 0.2 держала папку в folderMask — она тоже переносится.
		expectEqual(`${where}: upgrade папки из folderMask`, v2.upgrade({ inputFolder: '', folderMask: ['y'], searchType: ['all'] }, '0.1'), { inputFolder: ['y'], searchType: 'all', searchInRandomFolder: false, recursiveSearch: false, oneRandomeFile: false, countRange: [0, 0] });
	}

	// ── Нода в NODE_WIN: связи 0.1 на месте ────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	// Папка — одна строка ноды, как `inputFolder` у 0.1: и выбор, и вход. Отдельной строки-входа нет.
	expectEqual(`${where}: папка — одна строка с входом`, [props.get('inputFolder')?.controlType, props.get('inputFolder')?.isInput, props.size, ui.data.properties.filter((p) => p.isInput).length], ['autocomplete', true, 6, 2]);
	expectEqual(`${where}: отдельных входов-портов нет`, v2.node.inputs.length, 0);
	// Выход, как у 0.1, — от `searchType`: тип = выбранный вид через typeFrom.
	expectEqual(`${where}: выход 0.2 — выбранный вид`, [ui.data.output?.sourceProperty, ui.data.output?.typeFromProperty], ['searchType', 'searchType']);
	const { selectedTypeOf } = await loadTs('src/NODE_WIN/utils/selectedTypeOf.ts', `${ID}-selectedType`);
	const changed = ui.data.properties.map((p) => p.id === 'searchType' ? { ...p, controlProps: { ...p.controlProps, value: ['audio'] } } : p);
	expectEqual(`${where}: тип выхода меняется с «Что искать»`, [selectedTypeOf(ui.data.properties, 'searchType'), selectedTypeOf(changed, 'searchType')], ['files', 'audio']);
	notes.push(`${where}: тип выхода в NODE_WIN — выбранный вид, как у 0.1`);
	// Вход принимает и путь, и папку — как 0.1 (дефект первой сборки 0.2: `folders` был потерян).
	expectEqual(`${where}: вход inputFolder принимает типы 0.1`, ['path', 'folders'].filter((x) => !props.get('inputFolder')?.acceptedTypes?.includes(x)), []);
	// Связь старого графа `folders → Input Folder` переживает «Обновить».
	const { transferEdges } = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-case-upgradeNode`);
	// Старая нода — как в сохранённом графе: данные из ui.json линии 0.1.
	const v1Ui = JSON.parse(await fs.readFile(path.join(root, 'distr-plugins', `${ID}@0.1`, 'ui.json'), 'utf8'));
	const oldNode = { id: 'n1', type: v1Ui.type, data: { ...structuredClone(v1Ui.data), output: { sourceProperty: 'searchType' } } };
	const nextNode = { id: 'n1', type: ui.type, data: { ...ui.data, output: { sourceProperty: 'searchType' } } };
	const moved = transferEdges(oldNode, nextNode, [{ id: 'e1', source: 'sync', target: 'n1', targetHandle: 'inputFolder', sourceHandle: 'files' }], () => 'folders');
	expectEqual(`${where}: связь folders переживает «Обновить»`, [moved.edges.length, moved.dropped.length], [1, 0]);

	// ── 0.2 против 0.1 на одних входах ─────────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'getFileFromFolder');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена`);
		return;
	}
	const pluginMasks = await loadPluginMasks(t);
	const baseDescription = harness.machineDescription({ pathAliases: { footage: '/Volumes/footage' } });

	const runPair = async (settings, links, { seed = 7, description = baseDescription } = {}) => {
		const imports = links.length ? { inputFolder: links } : {};
		const rec1 = [];
		const host = harness.machineHost({ fs: listing(rec1) });
		let out1 = null;
		let err1 = null;
		await quiet(() =>
			withRandom(seed, async () => {
				try {
					// Как в графе: у autocomplete значение — список (`searchType: ['video']`).
					out1 = await v1({ ...settings, inputFolder: settings.inputFolder ?? [], searchType: [settings.searchType], import: imports }, description, host.pluginCtx);
				} catch (e) {
					err1 = e instanceof Error ? e.message : String(e);
				}
			}),
		);
		const rec2 = [];
		const { inputFolder, searchType, ...rest } = settings;
		const execObj = { ...rest, inputFolder: inputFolder ?? [], searchType: [searchType], import: imports };
		const r = await quiet(() =>
			withRandom(seed, () =>
				harness.machineRun(t, { node: v2.node, run: v2.run, execObj, description, fs: listing(rec2), machine: { masks: pluginMasks(description) } }),
			),
		);
		// Строка статуса: у 0.2 приставка — id плагина и пробел вместо перевода строки (шапка run.ts).
		const status1 = host.calls.statusbar.map((s) => s.replace('[get File from Folder]\n', '[getFileFromFolder] '));
		return {
			v1: { output: out1, error: err1, fs: rec1, log: host.calls.log, status: status1 },
			v2: { output: r.output, error: r.error, fs: rec2, log: r.calls.log, status: r.calls.statusbar },
		};
	};

	const plain = { searchInRandomFolder: false, recursiveSearch: false, oneRandomeFile: false, countRange: [0, 0] };
	const scenarios = [];
	// Папка × связь × что искать.
	const folders = [
		{ mask: [], links: [] },
		{ mask: ['footage'], links: [] },
		{ mask: ['footage', 'cats'], links: [] },
		{ mask: ['../Proj/footage'], links: [] },
		{ mask: ['nope'], links: [] }, // нет папки — ошибка листинга у обеих
		{ mask: [], links: ['/links/dir'] },
		{ mask: ['sub'], links: ['/links/dir'] },
		{ mask: ['footage'], links: [P] },
		{ mask: ['footage'], links: [''] }, // пустая связь: без папки проекта, как у 0.1
	];
	const kinds = ['video', 'image', 'text', 'files', 'all', 'folders', 'nope'];
	for (const { mask, links } of folders) for (const searchType of kinds) scenarios.push({ settings: { ...plain, inputFolder: mask, searchType }, links });
	// Галочки и сколько взять — на папке с футажами.
	const counts = [
		{ oneRandomeFile: false, countRange: [0, 0] },
		{ oneRandomeFile: true, countRange: [0, 0] },
		{ oneRandomeFile: true, countRange: [2, 3] },
		{ oneRandomeFile: false, countRange: [1, 3] },
		{ oneRandomeFile: false, countRange: [2, 2] },
		{ oneRandomeFile: false, countRange: [0, 10] },
	];
	for (const searchType of ['video', 'all', 'folders'])
		for (const recursiveSearch of [false, true])
			for (const searchInRandomFolder of [false, true])
				for (const c of counts) scenarios.push({ settings: { inputFolder: ['footage'], searchType, recursiveSearch, searchInRandomFolder, ...c }, links: [] });

	let compared = 0;
	for (const [i, { settings, links }] of scenarios.entries()) {
		const { v1: a, v2: b } = await runPair(settings, links, { seed: 1000 + i });
		expectEqual(`${where}: ${JSON.stringify({ ...settings, links })}`, b, a);
		compared++;
	}
	// Тот же выбор на другой «случайной» последовательности — подмена действует на обе стороны.
	for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
		const settings = { inputFolder: ['footage'], searchType: 'all', recursiveSearch: true, searchInRandomFolder: seed % 2 === 0, oneRandomeFile: false, countRange: [1, 4] };
		const { v1: a, v2: b } = await runPair(settings, [], { seed });
		expectEqual(`${where}: случайный выбор, seed ${seed}`, b, a);
		compared++;
	}

	// ── Отличия 0.2 ────────────────────────────────────────────────────────────
	// Словарь видов с точкой и заглавными: 0.1 отдаёт filesByExt как есть, 0.2 — ctx.fileKinds
	// (без точки, нижний регистр). filesByExt сравнивает одинаково — найдено то же.
	{
		const description = harness.machineDescription({ typeOfFile: { video: ['MP4', '.mov'] } });
		const { v1: a, v2: b } = await runPair({ ...plain, inputFolder: ['footage'], searchType: 'video' }, [], { description });
		expectEqual(`${where}: словарь «MP4, .mov» — найдено то же`, { output: b.output, error: b.error }, { output: a.output, error: a.error });
		expectEqual(`${where}: словарь «MP4, .mov» — расширения в filesByExt`, [a.fs[0]?.[2], b.fs[0]?.[2]], [['MP4', '.mov'], ['mp4', 'mov']]);
		compared++;
	}
	// Абсолютная папка без связи (своя или алиас): 0.1 ставил перед ней папку проекта — несуществующий
	// путь; 0.2 берёт её как есть (шапка run.ts, «ИСПРАВЛЕНО»).
	for (const mask of [['/Volumes/footage'], ['$footage', 'set']]) {
		const { v1: a, v2: b } = await runPair({ ...plain, inputFolder: mask, searchType: 'video' }, []);
		const folder = mask[0] === '/Volumes/footage' ? '/Volumes/footage' : '/Volumes/footage/set';
		expectEqual(`${where}: абсолютная папка ${JSON.stringify(mask)} — 0.1 внутри папки проекта`, a.error, `Invalid directory: ${P}${folder}`);
		expectEqual(`${where}: абсолютная папка ${JSON.stringify(mask)} — 0.2 как есть`, [b.error, b.fs[0]?.[1]], [null, folder]);
		compared++;
	}
	notes.push(`${where}: сверено ${compared} пар (папка × связь × что искать; галочки × сколько взять × случайный выбор); отличие — абсолютная папка без связи (у 0.1 — внутри папки проекта)`);
}
