// createPath 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 3): upgrade; бандл 0.1
// на harness.machineHost и 0.2 на harness.machineRun с настоящим сервисом масок программы
// (`pluginMasks` из src/PluginAPI/host.ts — IPC-модули подменены пустышками) — тот же путь,
// та же ошибка «слишком длинный путь» на Windows, тот же журнал. Заодно — kit/utils/filePath
// (joinPath, normalizePath, isAbsolutePath) против полифила path программы, которым жил 0.1.

const ID = 'createPath';
const where = 'createPath 0.2 ↔ 0.1';

/** v1 предупреждает в console о нераскрытой маске — на время сверки тихо. */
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

/** process.platform на время вызова (проверка длины пути — только на Windows, у обеих линий). */
async function onPlatform(platform, fn) {
	const desc = Object.getOwnPropertyDescriptor(process, 'platform');
	Object.defineProperty(process, 'platform', { value: platform, configurable: true });
	try {
		return await fn();
	} finally {
		Object.defineProperty(process, 'platform', desc);
	}
}

export default async function createPathCase(t) {
	const { expectEqual, harness, notes, fail, loadTs } = t;

	// ── kit/utils/filePath против полифила path программы ──────────────────────
	{
		const kit = await loadTs('kit/utils/filePath.ts', `${ID}-case-kitFilePath`);
		const poly = await loadTs('src/PluginAPI/path.ts', `${ID}-case-pathPolyfill`);
		const paths = [
			'', '.', '/', '/a/b/../c', '/a//b/./c/', 'a/b/../../..', '../x', './x/./y', 'C:\\a\\..\\b', 'C:/a/b', 'C:', '\\\\srv\\share\\..\\x',
			'\\a\\b', '$projectPathGD/../renders', '/gd/Main/Proj//abs/dir', 'a\\b/c', '/a/b/..', '..', 'news 09.28/x',
		];
		for (const p of paths) {
			expectEqual(`kit/utils/filePath: normalizePath(${JSON.stringify(p)})`, kit.normalizePath(p), poly.normalize(p));
			expectEqual(`kit/utils/filePath: isAbsolutePath(${JSON.stringify(p)})`, kit.isAbsolutePath(p), poly.isAbsolute(p));
		}
		const joins = [
			['/a', 'b'], ['/a/', '/b/'], ['a', 'b', 'c'], ['C:\\a', 'b'], ['C:', 'x'], ['\\\\srv\\share', 'x'], ['/a', ''], ['', ''], ['$mainFolderPath', 'OUT'],
			['/gd/Main/Proj', '../x'], ['/a\\b', 'c/d'], ['/x', 'vertical'], ['\\a', 'b'], ['/gd/Main/Proj/footage', 'cats/kittens'],
		];
		for (const parts of joins) expectEqual(`kit/utils/filePath: joinPath(${JSON.stringify(parts)})`, kit.joinPath(...parts), poly.join(...parts));
	}

	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);
	const DEFAULT_MASK = ['$localFolder', '$mainFolderName', '$projectName', '$findTime'];

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade path → pathMask`, v2.upgrade({ path: ['$projectPathGD', 'OUT'] }, '0.1'), { pathMask: ['$projectPathGD', 'OUT'] });
		expectEqual(`${where}: upgrade пустой маски`, v2.upgrade({ path: [] }, '0.1'), { pathMask: [] });
		expectEqual(`${where}: upgrade без значения — умолчание`, v2.upgrade({}, '0.1'), { pathMask: DEFAULT_MASK });
		expectEqual(`${where}: upgrade строки`, v2.upgrade({ path: '/abs' }, '0.1'), { pathMask: ['/abs'] });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ pathMask: ['x'] }, '0.2'), { pathMask: ['x'] });
	}

	// ── Нода в NODE_WIN: связи 0.1 на месте ────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: источник выхода — как у 0.1, тип path`, [ui.data.output?.sourceProperty, props.get('path')?.outputType], ['path', 'path']);
	expectEqual(`${where}: входы 0.1 — входы 0.2`, ['path', 'dinamicPath'].map((id) => props.get(id)?.isInput === true), [true, true]);
	expectEqual(`${where}: вход path принимает path`, props.get('path')?.acceptedTypes, ['path']);
	expectEqual(`${where}: dinamicPath принимает то же, что у 0.1`, ['string', 'path', 'timecode'].filter((x) => !props.get('dinamicPath')?.acceptedTypes?.includes(x)), []);

	// ── 0.2 против 0.1 на одних входах ─────────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'createPathFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена`);
		return;
	}
	const pluginMasks = await loadPluginMasks(t);
	const description = harness.machineDescription({ pathAliases: { footage: '/Volumes/footage' } });

	const masks = [
		DEFAULT_MASK,
		[],
		[''],
		['IN', 'sub'],
		['../renders'],
		['./a/../b'],
		['/abs/dir', '$projectName'],
		['$projectPathGD', '..', 'x'],
		['$footage', '$YYYY-$MM'],
		['$mainFolderName', '$clearName (final)'],
		['$nope', 'x'], // нераскрытая маска: не строго — остаётся текстом у обеих
	];
	const linksList = [[], ['/links/dir'], ['/links/a', 'b'], ['']];
	const dinamics = [[], ['vertical'], ['a/b'], ['']];

	const runPair = async (parts, links, dinamic) => {
		const imports = { ...(links.length ? { path: links } : {}), ...(dinamic.length ? { dinamicPath: dinamic } : {}) };
		const host = harness.machineHost();
		let out1 = null;
		let err1 = null;
		await quiet(async () => {
			try {
				const r = await v1({ path: parts, dinamicPath: '', import: imports }, description, host.pluginCtx);
				out1 = Array.isArray(r) ? r : [r];
			} catch (e) {
				err1 = e instanceof Error ? e.message : String(e);
			}
		});
		const r = await quiet(() =>
			harness.machineRun(t, {
				node: v2.node,
				run: v2.run,
				execObj: { path: '', dinamicPath: '', pathMask: parts, import: imports },
				description,
				machine: { masks: pluginMasks(description) },
			}),
		);
		return { v1: { output: out1, error: err1, log: host.calls.log, status: host.calls.statusbar }, v2: { output: r.output, error: r.error, log: r.calls.log, status: r.calls.statusbar } };
	};

	let compared = 0;
	const differs = [];
	for (const parts of masks) {
		for (const links of linksList) {
			for (const dinamic of dinamics) {
				const { v1: a, v2: b } = await runPair(parts, links, dinamic);
				const label = `${where}: ${JSON.stringify({ parts, links, dinamic })}`;
				if (parts.some((p) => p === '')) {
					// Отличие (шапка run.ts): пустые части маски хозяин убирает до run (метки — список без
					// пустых строк). У 0.1 пустая первая часть без связи давала папку проекта, у 0.2 — как
					// маска без этой части.
					const { v1: same } = await runPair(parts.filter((p) => p !== ''), links, dinamic);
					expectEqual(`${label}: пустая часть маски — как без неё`, { output: b.output, error: b.error, log: b.log }, { output: same.output, error: same.error, log: same.log });
					if (JSON.stringify(a.output) !== JSON.stringify(b.output)) differs.push(`${JSON.stringify({ parts, links, dinamic })}: 0.1 ${JSON.stringify(a.output)}, 0.2 ${JSON.stringify(b.output)}`);
				} else {
					expectEqual(label, { output: b.output, error: b.error, log: b.log }, { output: a.output, error: a.error, log: a.log });
				}
				// Строка статуса: у 0.1 своя `[create Path]`, у 0.2 — только строка старта шага от хозяина (шапка run.ts).
				expectEqual(`${label}: строка статуса`, [a.status, b.status], [['Main / Proj: [create Path]\n '], []]);
				compared++;
			}
		}
	}

	// Слишком длинный путь на Windows — одна и та же ошибка и запись в журнал.
	const long = ['/abs', 'x'.repeat(210)];
	const { v1: a, v2: b } = await onPlatform('win32', () => runPair(long, [], []));
	expectEqual(`${where}: длинный путь на Windows`, { error: b.error, log: b.log }, { error: a.error, log: a.log });
	expectEqual(`${where}: длинный путь на Windows — ошибка`, typeof b.error === 'string' && b.error.startsWith('Path too long for Windows (215 chars'), true);
	compared++;

	notes.push(`${where}: сверено ${compared} пар (маска × путь со связи × дописать в конец, длинный путь на Windows)`);
	if (differs.length) notes.push(`${where}: отличие — пустая часть маски убрана хозяином, пар: ${differs.length}; например ${differs[0]}`);
}
