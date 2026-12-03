// selectFile 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 3): upgrade; бандл 0.1 на
// harness.machineHost и 0.2 на harness.machineRun с одной fs в памяти — тот же выход (папка
// остаётся папкой), те же листинги папок и докачки (`recursiveFind`, `local`), та же ошибка,
// тот же журнал. Отличия 0.2 (шапка run.ts) — строка статуса и типы входа.

const ID = 'selectFile';
const where = 'selectFile 0.2 ↔ 0.1';
const P = '/gd/Main/Proj';

/** Файлы в памяти: папки — по файлам внутри (harness.machineHost). */
const FILES = {
	[`${P}/IN/clip.mp4`]: 'v',
	[`${P}/prompts/a.txt`]: 'a',
	[`${P}/prompts/sub/b.txt`]: 'b',
	[`${P}/../Other/x.txt`]: 'x', // путь «../Other» от папки проекта — как его склеивают обе линии
	'/abs/wm.png': 'w',
	'/abs/folder/one.png': '1',
	'/abs/folder/deep/two.png': '2',
};

/** Как host.fs.recursiveFind: имена файлов ОТНОСИТЕЛЬНО папки; вызовы и докачки — в rec. */
function fsWith(rec) {
	return {
		recursiveFind: async (folder, search) => {
			rec.push(['recursiveFind', folder, search]);
			const prefix = `${folder}/`;
			return { files: Object.keys(FILES).filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length)), folders: [] };
		},
		local: async (p) => {
			rec.push(['local', p]);
			return p;
		},
	};
}

export default async function selectFileCase(t) {
	const { expectEqual, harness, notes, fail, loadTs } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade pathNavigator → filePath`, v2.upgrade({ pathNavigator: 'prompts/a.txt' }, '0.1'), { filePath: 'prompts/a.txt' });
		expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({}, '0.1'), { filePath: '' });
		expectEqual(`${where}: upgrade списка`, v2.upgrade({ pathNavigator: ['/abs/wm.png'] }, '0.1'), { filePath: '/abs/wm.png' });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ filePath: '/x' }, '0.2'), { filePath: '/x' });
	}

	// ── Нода в NODE_WIN: связи 0.1 на месте ────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	// Выход, как у 0.1, — по расширению выбранного пути (typeFrom.by = extension).
	expectEqual(`${where}: источник выхода — выбранный путь`, ui.data.output?.sourceProperty, 'filePath');
	expectEqual(`${where}: тип выхода — по расширению`, props.get('filePath')?.outputType, 'typeByExtension');
	notes.push(`${where}: тип выхода в NODE_WIN — по расширению выбранного пути, как у 0.1`);
	expectEqual(`${where}: вход pathNavigator на месте`, props.get('pathNavigator')?.isInput === true, true);
	expectEqual(`${where}: выбор пути — pathNavigator`, props.get('filePath')?.controlType, 'pathNavigator');
	// У 0.1 вход принимал «всё» (`all`); у портов v2 «всего» и `folders` нет (шапка run.ts).
	expectEqual(
		`${where}: типы входа, которых нет у 0.2`,
		['all', 'folders', 'string', 'path', 'files', 'video'].filter((x) => !props.get('pathNavigator')?.acceptedTypes?.includes(x)),
		['all', 'folders'],
	);

	// ── 0.2 против 0.1 на одних входах ─────────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'selectFileFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена`);
		return;
	}
	const description = harness.machineDescription();

	const chosenList = ['', 'IN/clip.mp4', 'prompts', '../Other/x.txt', '/abs/wm.png', '/abs/folder', 'nope.txt'];
	const linksList = [null, [], [''], ['/abs/wm.png'], ['/abs/wm.png', '', `${P}/prompts`], ['/abs/missing.png']];

	let compared = 0;
	for (const chosen of chosenList) {
		for (const links of linksList) {
			const imports = links ? { pathNavigator: links } : {};
			const rec1 = [];
			const host = harness.machineHost({ files: FILES, fs: fsWith(rec1) });
			let out1 = null;
			let err1 = null;
			try {
				out1 = await v1({ pathNavigator: chosen, import: imports }, description, host.pluginCtx);
			} catch (e) {
				err1 = e instanceof Error ? e.message : String(e);
			}
			const rec2 = [];
			const r = await harness.machineRun(t, {
				node: v2.node,
				run: v2.run,
				execObj: { pathNavigator: '', filePath: chosen, import: imports },
				description,
				files: FILES,
				fs: fsWith(rec2),
			});
			// Строка статуса: у 0.2 приставка — id плагина (шапка run.ts).
			const status1 = host.calls.statusbar.map((s) => s.replace(/: \[sync (\d+)\/(\d+)\]\n /, ': [selectFile] sync $1/$2 '));
			expectEqual(
				`${where}: ${JSON.stringify({ chosen, links })}`,
				{ output: r.output, error: r.error, fs: rec2, log: r.calls.log, status: r.calls.statusbar },
				{ output: out1, error: err1, fs: rec1, log: host.calls.log, status: status1 },
			);
			compared++;
		}
	}
	notes.push(`${where}: сверено ${compared} пар (выбранный путь × пути со связи)`);
}
