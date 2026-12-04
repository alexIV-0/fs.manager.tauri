// Хозяин v2 на машине без сборки плагина (openspec/changes/move-plugins-to-v2, группа 2):
// тестовое описание и run-функция — здесь же. Проверяет то, на что опираются переведённые
// плагины: значения полей новых видов (callArgsV2), повторяемые входы, ctx.output (против
// copyFile v1), ctx.files / progress / fileKinds, временную папку шага. Заодно — что помощник
// harness.machineRun работает: волны перевода сверяют им v1 и v2.

import path from 'path';

const where = 'хозяин v2 на машине';

/** Описание со всеми новыми видами. */
const NODE = {
	id: 'hostCase',
	line: '0.1',
	title: 'Host case',
	hosts: ['machine'],
	inputs: [
		{ id: 'clips', type: 'video', label: 'Clips', repeat: true },
		{ id: 'extra', type: 'file', label: 'Extra', repeat: true },
		{ id: 'plain', type: 'text', label: 'Plain' },
	],
	outputs: [{ id: 'out', type: 'file', label: 'Out' }],
	fields: [
		{ id: 'kinds', kind: 'tags', label: 'Kinds', optionsFrom: 'fileKinds', options: [{ value: 'files' }], default: ['video'], input: true },
		{ id: 'pick', kind: 'select', label: 'Pick', optionsFrom: 'fileKinds', options: [{ value: 'all' }], default: 'all' },
		{ id: 'at', kind: 'timecode', label: 'At', default: 5, input: true },
		{ id: 'span', kind: 'range', label: 'Span', format: 'timecode', default: [0, 10], input: true },
		{ id: 'count', kind: 'range', label: 'Count', format: 'integer', default: [1, 3] },
		{ id: 'target', kind: 'saveTo', label: 'Target Path', input: true },
		{ id: 'second', kind: 'saveTo', label: 'Second Path' },
		{ id: 'script', kind: 'path', label: 'Script', pick: 'file' },
		{ id: 'n', kind: 'number', label: 'N', default: 1, input: true },
	],
};

export default async function machineHostCase(t) {
	const { expectEqual, loadTs, harness, notes } = t;
	const host = await loadTs('src/PROCESSING/runPluginV2.ts', 'machine-host-runPluginV2');
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', 'machine-host-pluginNodeV2');
	const description = harness.machineDescription();

	// ── 0. Совместимость прежних портов и required ─────────────────────────────
	expectEqual(`${where}: типы title/folder/all`, [
		adapter.programTypesOf('title'), adapter.programTypesOf('folder'), adapter.programTypesOf('all'), adapter.programOutputType('folder'),
	], [['title'], ['folders'], ['all'], 'folders']);
	const passNode = {
		...NODE,
		inputs: [{ id: 'inputFolder', type: 'all', label: 'Folder' }],
		outputs: [{ id: 'out', type: 'all', label: 'Pass through' }],
		fields: [{ id: 'requirements', kind: 'window', label: 'Requirements', required: true, default: {} }],
	};
	const passUi = adapter.uiNodeFromDescription(passNode);
	const passProps = new Map(passUi.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: all → accepted и required`, [
		passUi.data.output?.sourceProperty,
		passProps.get('inputFolder')?.acceptedTypes,
		passProps.get('inputFolder')?.outputType,
		passProps.get('requirements')?.required,
	], ['inputFolder', ['all'], 'accepted', true]);
	const { transferEdges } = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', 'machine-host-upgradeNode');
	const oldPass = { id: 'n1', data: { ...passUi.data, output: { sourceProperty: 'inputFolder' } } };
	const nextPass = { id: 'n1', data: { ...passUi.data, output: { sourceProperty: 'inputFolder' } } };
	const folderEdge = { id: 'folder-edge', source: 'source', target: 'n1', targetHandle: 'inputFolder' };
	const moved = transferEdges(oldPass, nextPass, [folderEdge], () => 'folders');
	expectEqual(`${where}: связь folders переживает upgrade`, [moved.edges.length, moved.dropped.length], [1, 0]);
	const { windowOutputExtension } = await loadTs('src/NODE_WIN/utils/windowOutputExtension.ts', 'machine-host-windowOutputExtension');
	expectEqual(`${where}: расширение объекта окна`, [
		windowOutputExtension({ outputExtension: 'mp3' }),
		windowOutputExtension('{"outputExtension":"png"}'),
		windowOutputExtension('{bad'),
		windowOutputExtension({}),
	], ['mp3', 'png', '', '']);

	// ── 1. Значения полей: из графа и со связи, к виду поля ─────────────────────
	{
		const { params, saveToLinks } = host.callArgsV2(
			{
				kinds: ['video', 'audio'],
				pick: ['video'], // значение из словаря хозяина — не среди options, но остаётся
				at: '00:01:30',
				span: [5, 20],
				count: ['2', '4'],
				target: ['out', '$clearName'],
				second: '$clearName',
				script: 'scripts/a.jsx',
				import: {},
			},
			NODE,
			description,
		);
		expectEqual(`${where}: значения из графа`, params, {
			kinds: ['video', 'audio'],
			pick: 'video',
			at: 90,
			span: [5, 20],
			count: [2, 4],
			target: ['out', '$clearName'],
			second: ['$clearName'],
			script: '/gd/Main/Proj/scripts/a.jsx',
			n: 1,
		});
		expectEqual(`${where}: без связей saveTo`, saveToLinks, {});
	}
	{
		const { params, saveToLinks } = host.callArgsV2(
			{
				kinds: ['video'],
				target: ['$clearName'],
				script: '/abs/b.jsx',
				import: { kinds: ['image', 'title'], at: ['00:00:10'], span: [[3, 7]], target: ['/links/dir'], n: ['2.5'] },
			},
			NODE,
			description,
		);
		expectEqual(`${where}: метки со связи — весь список`, params.kinds, ['image', 'title']);
		expectEqual(`${where}: таймкод со связи — секунды`, params.at, 10);
		expectEqual(`${where}: диапазон со связи`, params.span, [3, 7]);
		expectEqual(`${where}: число со связи`, params.n, 2.5);
		expectEqual(`${where}: путь абсолютный — как есть`, params.script, '/abs/b.jsx');
		expectEqual(`${where}: saveTo со связью — части из графа`, params.target, ['$clearName']);
		expectEqual(`${where}: saveTo со связью — путь в output`, saveToLinks, { target: ['/links/dir'] });
	}
	{
		// Пусто в графе — умолчания описания; пустой saveTo остаётся пустым (запасное имя).
		const { params } = host.callArgsV2({ import: {} }, NODE, {});
		expectEqual(`${where}: умолчания`, params, { kinds: ['video'], pick: 'all', at: 5, span: [0, 10], count: [1, 3], n: 1 });
		const cleared = host.callArgsV2({ kinds: [], target: [], import: {} }, NODE, {}).params;
		expectEqual(`${where}: очищенные списки`, [cleared.kinds, cleared.target], [[], []]);
	}

	// ── 2. Повторяемые входы: копии «+» по подписи ──────────────────────────────
	{
		const add = adapter.repeatAddId;
		// Как строит createProcessQueue: свойства по порядку, копии — перед своей «+».
		const execObj = {
			id: 'n1',
			nodeType: 'default',
			nodeLabel: 'Host case',
			pluginId: 'hostCase',
			pluginVersion: '0.1',
			clips: '',
			'New Link 1': '',
			'New Link 2': '',
			[add('clips')]: [],
			extra: '',
			'New Link 3': '',
			[add('extra')]: [],
			plain: '',
			import: { clips: ['/a.mp4'], 'New Link 2': ['/c.mp4', '/d.mp4'], 'New Link 3': ['/e.txt'], plain: ['x'] },
			isTerminal: true,
		};
		const { inputs } = host.callArgsV2(execObj, NODE, description);
		expectEqual(`${where}: повторяемый вход — все копии`, inputs.clips, ['/a.mp4', '/c.mp4', '/d.mp4']);
		expectEqual(`${where}: повторяемый вход — по копиям`, [inputs['clips#1'], inputs['clips#2'], inputs['clips#3'], inputs['clips#4']], [['/a.mp4'], [], ['/c.mp4', '/d.mp4'], undefined]);
		expectEqual(`${where}: второй повторяемый вход`, [inputs.extra, inputs['extra#1'], inputs['extra#2']], [['/e.txt'], [], ['/e.txt']]);
		expectEqual(`${where}: обычный вход`, [inputs.plain, inputs['plain#1']], [['x'], undefined]);

		// Ключи отсортированы (задача воркера прошла через Rust): подключённые копии —
		// первому повторяемому входу в порядке import.
		const sorted = Object.fromEntries(Object.entries(execObj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
		sorted.import = { 'New Link 1': ['/b.mp4'], 'New Link 2': ['/c.mp4'], clips: ['/a.mp4'] };
		const lost = host.callArgsV2(sorted, NODE, description).inputs;
		expectEqual(`${where}: порядок ключей потерян`, [lost.clips, lost['clips#2'], lost['clips#3']], [['/a.mp4', '/b.mp4', '/c.mp4'], ['/b.mp4'], ['/c.mp4']]);

		// Как mergeToArray v1: слияние входов «+» по порядку — то же, что inputs[id].
		const v1 = await harness.loadV1(t, 'mergeToArray@0.1', 'mergeToArray.js', 'mergeToArrayFunc');
		if (v1) {
			const v1Item = { addLink: [], import: { 'New Link 1': ['/a.mp4'], 'New Link 2': ['/c.mp4', '/d.mp4'] } };
			const merged = await v1(v1Item, description, harness.machineHost().pluginCtx);
			const v2Obj = { clips: '', 'New Link 1': '', 'New Link 2': '', [add('clips')]: [], import: { clips: ['/a.mp4'], 'New Link 2': ['/c.mp4', '/d.mp4'] } };
			expectEqual(`${where}: копии «+» ↔ mergeToArray v1`, host.callArgsV2(v2Obj, NODE, description).inputs.clips, merged);
		}
	}

	// ── 2а. Независимые свойства: имена человека, а не позиция ключа ───────────
	{
		const node = {
			...NODE,
			inputs: [{ id: 'plain', type: 'text', label: 'Plain' }],
			fields: [{ id: 'fixed', kind: 'text', label: 'Fixed', default: '', input: true }, { id: 'workflow', kind: 'path', label: 'Workflow', default: '' }],
			customInputs: [
				{ id: 'add', label: 'Add', kinds: ['link', 'text', 'number', 'range', 'checkbox'] },
				{ id: 'patch', label: 'Patch', kinds: ['jsonPath'], sourceField: 'workflow' },
			],
		};
		const execObj = {
			plain: '', fixed: 'from graph', workflow: 'flow.json', add: ['video'], patch: ['video'],
			Footage: '', Title: 'hello', Count: 3, Span: [1, 4], Enabled: true, jsonNav_x: '7.inputs.image:video',
			import: { plain: ['static'], fixed: ['linked'], Footage: ['/a.mp4', '/b.mp4'], jsonNav_x: ['/pic.png'] },
		};
		const args = host.callArgsV2(execObj, node, description);
		expectEqual(`${where}: customInputs — связи по именам`, args.inputs, { plain: ['static'], Footage: ['/a.mp4', '/b.mp4'], jsonNav_x: ['/pic.png'] });
		expectEqual(`${where}: customInputs — литералы в params`, args.params, {
			fixed: 'linked', workflow: '/gd/Main/Proj/flow.json', Footage: '', Title: 'hello', Count: 3, Span: [1, 4], Enabled: true, jsonNav_x: '7.inputs.image:video',
		});
		const sorted = Object.fromEntries(Object.entries(execObj).sort(([a], [b]) => b.localeCompare(a)));
		sorted.import = Object.fromEntries(Object.entries(execObj.import).sort(([a], [b]) => b.localeCompare(a)));
		const canonical = (value) => Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
		const sortedArgs = host.callArgsV2(sorted, node, description);
		expectEqual(`${where}: customInputs — сортировка воркера не влияет`, [canonical(sortedArgs.inputs), canonical(sortedArgs.params), sortedArgs.saveToLinks], [canonical(args.inputs), canonical(args.params), args.saveToLinks]);
	}

	// ── 3. ctx на машине: output, files, progress, fileKinds, временная папка ───
	const outputs = (calls) => async ({ inputs, params }, ctx) => {
		const out = [];
		for (const c of calls) out.push(await ctx.output(c));
		return { out };
	};
	const from = '/gd/Main/Proj/IN/clip.mp4';
	{
		const r = await harness.machineRun(t, {
			node: NODE,
			run: outputs([
				{ ext: '.mov', from, suffix: 'join' },
				{ ext: 'png', from },
				{ ext: '.txt', from, field: 'second' },
			]),
			execObj: { target: ['out', '$clearName'], second: ['/abs/dir'], import: { target: ['/links/dir'] } },
		});
		expectEqual(`${where}: output — ошибки нет`, r.error, null);
		expectEqual(`${where}: output по saveTo со связью`, (r.output ?? []).map((p) => harness.maskRandom(p)), [
			'/links/dir/out/clip.mov',
			'/links/dir/out/clip.png',
			'/abs/dir/clip (***).txt',
		]);
		expectEqual(`${where}: output создаёт папки`, r.calls.mkdir.slice(1), ['/links/dir/out', '/links/dir/out', '/abs/dir']);
		// Выходы вне временной папки — папка шага убрана.
		expectEqual(`${where}: временная папка убрана`, r.calls.remove, [r.calls.mkdir[0]]);
	}
	{
		const r = await harness.machineRun(t, {
			node: NODE,
			run: outputs([{ ext: '.mp4', from, suffix: 'join' }, { ext: '.mp4' }, { ext: '.mp4', from, field: 'nope' }]),
			execObj: { import: {} },
		});
		expectEqual(`${where}: неизвестное поле output — ошибка`, r.error, 'ctx.output: у ноды hostCase@0.1 нет поля «nope» вида saveTo');
		const r2 = await harness.machineRun(t, { node: NODE, run: outputs([{ ext: '.mp4', from, suffix: 'join' }, { ext: '.wav' }]), execObj: { import: {} } });
		expectEqual(`${where}: output без пути — рабочая папка и запасное имя`, (r2.output ?? []).map((p) => harness.maskRandom(p)), [
			'/work/Main/Proj/03.12.2026_10-00/clip (join ***).mp4',
			'/work/Main/Proj/03.12.2026_10-00/clip (***).wav',
		]);
		const r3 = await harness.machineRun(t, { node: NODE, run: outputs([{ ext: '.mp4', from }]), execObj: { target: ['../renders', '$clearName'], import: {} } });
		expectEqual(`${where}: output от папки проекта`, r3.output, ['/gd/Main/renders/clip.mp4']);

		const sourceCases = [
			[[], [], '/gd/Main/Proj/IN/clip (split ***).mp4'],
			[['out', '$clearName'], [], '/gd/Main/Proj/IN/out/clip.mp4'],
			[['out', '$clearName'], ['/links/dir'], '/links/dir/out/clip.mp4'],
			[['/abs/dir'], [], '/gd/Main/Proj/IN/abs/dir.mp4'],
			[['./sub', '$clearName'], [], '/gd/Main/Proj/IN/sub/clip.mp4'],
			[['../renders', '$clearName'], [], '/gd/Main/Proj/renders/clip.mp4'],
		];
		for (const [parts, links, expected] of sourceCases) {
			const r = await harness.machineRun(t, {
				node: NODE,
				run: outputs([{ ext: '.mp4', from, suffix: 'split', prefix: 'source' }]),
				execObj: { target: parts, import: links.length ? { target: links } : {} },
			});
			expectEqual(`${where}: source-prefix ${JSON.stringify({ parts, links })}`, [r.error, (r.output ?? []).map((p) => harness.maskRandom(p))], [null, [expected]]);
		}
		const noFrom = await harness.machineRun(t, {
			node: NODE,
			run: outputs([{ ext: '.mp4', suffix: 'split', prefix: 'source' }]),
			execObj: { import: {} },
		});
		expectEqual(`${where}: source-prefix без from`, noFrom.error, "ctx.output: prefix 'source' требует from при отсутствии связи");

		// Локальные алиасы результата: существующие pathAliases сохраняются, vars поверх них,
		// description не мутируется, неизвестная маска по-прежнему ошибка.
		const descriptionWithAliases = harness.machineDescription({ pathAliases: { footage: '/Volumes/footage', ISO: 'base' } });
		const before = JSON.stringify(descriptionWithAliases);
		const localized = await harness.machineRun(t, {
			node: NODE,
			description: descriptionWithAliases,
			run: outputs([{ ext: '.mp4', from, vars: { ISO: 'ru', language: 'Russian' } }]),
			execObj: { target: ['$footage', '$ISO', '$language', '$clearName'], import: {} },
		});
		expectEqual(`${where}: output.vars — ISO/language и прежний alias`, [localized.error, localized.output], [null, ['/Volumes/footage/ru/Russian/clip.mp4']]);
		expectEqual(`${where}: output.vars не мутирует description`, JSON.stringify(descriptionWithAliases), before);
		const unknown = await harness.machineRun(t, {
			node: NODE,
			run: outputs([{ ext: '.mp4', from, vars: { ISO: 'ru' } }]),
			execObj: { target: ['$nope', '$clearName'], import: {} },
		});
		expectEqual(`${where}: output.vars — чужая маска всё ещё ошибка`, unknown.error?.includes('nope') ?? false, true);
	}
	{
		// Выход во временной папке шага — папку не трогаем (её файлы нужны следующим нодам).
		const r = await harness.machineRun(t, {
			node: NODE,
			run: async (_call, ctx) => {
				const file = ctx.tmp.file('../x.txt');
				await ctx.files.writeText(file, 'привет');
				ctx.progress('1/2 clip.mp4');
				return { out: [file] };
			},
		});
		expectEqual(`${where}: tmp.file — имя внутри папки`, path.dirname(r.output?.[0] ?? ''), r.calls.mkdir[0]);
		expectEqual(`${where}: временная папка с выходом не убрана`, r.calls.remove, []);
		expectEqual(`${where}: files.writeText → readText`, r.files.get(r.output?.[0]), 'привет');
		expectEqual(`${where}: progress — строка статуса`, r.calls.statusbar, ['Main / Proj: [hostCase] 1/2 clip.mp4']);
	}
	{
		let seen = null;
		await harness.machineRun(t, {
			node: NODE,
			run: async (_call, ctx) => {
				seen = {
					kinds: [await ctx.files.kind('/gd/a.txt'), await ctx.files.kind('/gd'), await ctx.files.kind('/nope')],
					text: await ctx.files.readText('/gd/a.txt'),
					fileKinds: ctx.fileKinds,
					host: ctx.host,
					machine: typeof ctx.machine.fs.read,
				};
				return { out: [] };
			},
			files: { '/gd/a.txt': 'текст' },
			description: harness.machineDescription({ typeOfFile: { video: ['MP4', '.mov', 'mov'], misc: 'x' } }),
		});
		expectEqual(`${where}: files.kind / readText`, [seen?.kinds, seen?.text], [['file', 'dir', null], 'текст']);
		expectEqual(`${where}: fileKinds — без точки, нижний регистр`, seen?.fileKinds, { video: ['mp4', 'mov'] });
		expectEqual(`${where}: host и machine`, [seen?.host, seen?.machine], ['machine', 'function']);
		const terminals = [];
		for (const isTerminal of [true, false]) {
			await harness.machineRun(t, {
				node: NODE,
				execObj: { isTerminal, import: {} },
				run: async (_call, ctx) => {
					terminals.push(ctx.isTerminal);
					return { out: [] };
				},
			});
		}
		expectEqual(`${where}: isTerminal из execObj`, terminals, [true, false]);
	}

	// ── 4. ctx.output повторяет copyFile v1: тот же путь на тех же частях ───────
	const copyFile = await harness.loadV1(t, 'copyFile@0.1', 'copyFile.js', 'copyFileFunc');
	if (!copyFile) {
		notes.push(`${where}: нет distr-plugins/copyFile@0.1 — сверка ctx.output с copyFile v1 пропущена`);
	} else {
		const cases = [
			{ parts: [], links: [] },
			{ parts: ['out', '$clearName'], links: [] },
			{ parts: ['out', '$clearName'], links: ['/links/dir'] },
			{ parts: ['/abs/dir'], links: [] },
			{ parts: ['/abs/dir', '$fileName'], links: ['/links/dir'] },
			{ parts: ['../renders'], links: [] },
			{ parts: ['./sub', '$projectName $clearName'], links: [] },
			{ parts: ['$mainFolderName', '$YYYY'], links: ['/links'] },
		];
		let compared = 0;
		for (const { parts, links } of cases) {
			const v1Host = harness.machineHost({ files: { [from]: 'x' } });
			const v1Item = { targetPath: parts, overwriteOldest: false, deleteAfter: false, import: { inputFile: [from], ...(links.length ? { targetPath: links } : {}) } };
			let want;
			try {
				want = (await copyFile(v1Item, description, v1Host.pluginCtx)).map((p) => harness.maskRandom(p));
			} catch (e) {
				want = `ошибка: ${e.message}`;
			}
			const r = await harness.machineRun(t, {
				node: NODE,
				run: async (_call, ctx) => ({ out: [await ctx.output({ ext: path.extname(from), from })] }),
				execObj: { target: parts, import: links.length ? { target: links } : {} },
			});
			const got = r.error ? `ошибка: ${r.error}` : r.output.map((p) => harness.maskRandom(p));
			expectEqual(`${where}: ctx.output ↔ copyFile v1 ${JSON.stringify({ parts, links })}`, got, want);
			compared++;
		}
		notes.push(`${where}: ctx.output сверен с copyFile v1 на ${compared} масках`);
	}
}
