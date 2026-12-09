// Граф окна нод ↔ граф «Плейграунда» и файл `yuver-preset` v1 (openspec/changes/add-preset-library,
// задачи 1.2 и 5.1). Описания — настоящие сборки distr-plugins: fileInfo@0.2 (выбор),
// mergeToArray@0.2 (повторяемый вход + tags), elementFromArray@0.3 (поле со связью).
// Круг «программа → сайт → программа → сайт» без потерь на нодах v2; смешанный граф — отчёт;
// путь машины в поле снимается; файл сайта разбирается, файл программы — в формате сайта.

import fs from 'node:fs/promises';
import path from 'node:path';

export default async function playgroundGraphCase(t) {
	const { expectEqual, notes, root, distr } = t;
	const conv = await t.loadTs('src/Utils/playgroundGraph.ts', 'playground-graph');
	const file = await t.loadTs('src/Utils/presetFile.ts', 'preset-file');

	const read = async (dir) => JSON.parse(await fs.readFile(path.join(distr, dir, 'node.json'), 'utf8'));
	const descs = new Map();
	for (const dir of ['fileInfo@0.2', 'mergeToArray@0.2', 'elementFromArray@0.3']) {
		const [id, line] = dir.split('@');
		descs.set(`${id}@${line}`, { ...(await read(dir)), id, line });
	}
	const lookup = (id, line) => descs.get(`${id}@${line}`);

	// Нода окна нод из описания — так же, как её ставит в граф окно нод (uiNodeFromDescription).
	const nodeWin = await t.loadTs('src/Utils/pluginNodeV2.ts', 'playground-graph-node');
	const make = (id, dir, values = {}, extra = {}) => {
		const desc = descs.get(dir);
		const ui = nodeWin.uiNodeFromDescription(desc);
		const properties = ui.data.properties.map((p) => (p.id in values ? { ...p, controlProps: { ...p.controlProps, value: values[p.id] } } : p));
		return { id, type: ui.type, position: { x: 10, y: 20 }, width: 340, data: { ...ui.data, pluginId: desc.id, pluginVersion: desc.line, properties, ...extra } };
	};

	// Повторяемый вход mergeToArray: копия-связь между `inputFile` и `inputFile__add`.
	const merge = make('m', 'mergeToArray@0.2', { fileTypes: ['video', 'audio'] });
	const add = merge.data.properties.findIndex((p) => p.id === 'inputFile__add');
	merge.data.properties.splice(add, 0, { id: 'dynLink_ab', controlType: 'link', controlProps: { label: 'New Link 1', value: '', editLabel: true }, isInput: true, acceptedTypes: ['video'], isDynamic: true, outputType: 'accepted', required: true });

	const flow = {
		nodes: [
			make('a', 'fileInfo@0.2', { extract: 'frameFormat' }, { label: 'Мои сведения' }),
			make('b', 'fileInfo@0.2', { extract: 'duration' }),
			merge,
			make('e', 'elementFromArray@0.3', { count: 3 }, { playgroundLocks: { count: 'open' } }),
			{ id: 'ms', type: 'mainSearch', position: { x: 0, y: 0 }, data: { label: 'Main', properties: [] } },
		],
		edges: [
			{ id: 'x1', source: 'a', sourceHandle: 'text', target: 'm', targetHandle: 'inputFile' },
			{ id: 'x2', source: 'b', sourceHandle: 'text', target: 'm', targetHandle: 'dynLink_ab' },
			{ id: 'x3', source: 'm', sourceHandle: merge.data.output?.sourceProperty ?? 'inputFile', target: 'e', targetHandle: 'inputFile' },
			{ id: 'x4', source: 'a', sourceHandle: 'text', target: 'e', targetHandle: 'textInFName' },
			{ id: 'x5', source: 'ms', sourceHandle: 'out', target: 'a', targetHandle: 'inputFile' },
		],
	};

	const first = conv.toPlaygroundGraph(flow, lookup);
	const g = first.graph;
	expectEqual('preset graph: перенесены только ноды v2', g.nodes.map((n) => n.id), ['a', 'b', 'm', 'e']);
	expectEqual('preset graph: отчёт называет ноду не v2', first.report.nodes.map((n) => [n.nodeId, n.reason]), [['ms', 'not-v2']]);
	expectEqual('preset graph: связь от непереносимой ноды — в отчёт', first.report.droppedEdges, 1);
	expectEqual('preset graph: тип и линия ноды сайта', [g.nodes[0].type, g.nodes[0].line], ['plugin:fileInfo', '0.2']);
	expectEqual('preset graph: своё название ноды', g.nodes[0].title, 'Мои сведения');
	expectEqual('preset graph: выбор — строкой', g.nodes[0].params.extract, 'frameFormat');
	expectEqual('preset graph: tags — строкой JSON', g.nodes.find((n) => n.id === 'm').params.fileTypes, '["video","audio"]');
	expectEqual('preset graph: число копий входа', g.nodes.find((n) => n.id === 'm').params['inputFile#copies'], 2);
	expectEqual('preset graph: locks сохраняются', g.nodes.find((n) => n.id === 'e').locks, { count: 'open' });
	const handles = g.edges.map((e) => `${e.source}.${e.sourceHandle}>${e.target}.${e.targetHandle}`).sort();
	expectEqual('preset graph: копия входа → `<порт>#2`, поле со связью → `param:<id>`', handles, [
		'a.text>e.param:textInFName',
		'a.text>m.inputFile',
		'b.text>m.inputFile#2',
		'm.files>e.inputFile',
	]);

	// Сайт → программа → сайт: граф совпадает.
	const back = conv.fromPlaygroundGraph(g, lookup);
	expectEqual('preset graph: обратно без отчёта', back.report, { nodes: [], clearedFields: [], droppedEdges: 0 });
	const again = conv.toPlaygroundGraph(back.flow, lookup);
	expectEqual('preset graph: круг без потерь (ноды)', again.graph.nodes, g.nodes);
	expectEqual(
		'preset graph: круг без потерь (связи)',
		again.graph.edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle]).sort(),
		g.edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle]).sort(),
	);
	const restored = back.flow.nodes.find((n) => n.id === 'm');
	expectEqual(
		'preset graph: копия входа восстановлена между входом и «+»',
		restored.data.properties.map((p) => p.id).filter((id) => id.startsWith('inputFile') || id.startsWith('dynLink_inputFile')),
		['inputFile', 'dynLink_inputFile_2', 'inputFile__add'],
	);

	// Ноды сайта без плагина и неизвестная линия — отчёт.
	const site = conv.fromPlaygroundGraph(
		{
			nodes: [
				{ id: 's', type: 'start', position: { x: 0, y: 0 }, params: {}, locks: {} },
				{ id: 'x', type: 'plugin:fileInfo', line: '9.9', position: { x: 0, y: 0 }, params: {}, locks: {} },
				{ id: 'h', type: 'heygen-voice', position: { x: 0, y: 0 }, params: {}, locks: {} },
			],
			edges: [],
		},
		lookup,
	);
	expectEqual('preset graph: ноды сайта и неизвестная линия — отчёт', site.report.nodes.map((n) => [n.nodeId, n.reason]), [
		['s', 'site-only'],
		['x', 'no-build'],
		['h', 'site-only'],
	]);

	// `customInputs` сайт явно не принимает (node-manifest.ts, machinePlaygroundProblem):
	// такая нода идёт в отчёт, а не молча теряет свои независимые свойства.
	descs.set('custom@0.1', { id: 'custom', line: '0.1', title: { ru: 'Свои входы', en: 'Custom' }, hosts: ['machine'], inputs: [], outputs: [{ id: 'o', type: 'file' }], fields: [], customInputs: [{ id: 'extra', label: { ru: 'Дополнительно', en: 'Extra' }, kinds: ['link'] }] });
	const custom = conv.toPlaygroundGraph({ nodes: [make('cu', 'custom@0.1')], edges: [] }, lookup);
	expectEqual('preset graph: customInputs — явный отчёт, не потеря значений', [custom.graph.nodes, custom.report.nodes.map((n) => n.reason)], [[], ['custom-inputs']]);

	// Путь машины в поле `saveTo` не уходит.
	const saveDesc = { id: 'sv', line: '0.1', title: { ru: 'С', en: 'S' }, hosts: ['machine'], inputs: [], outputs: [{ id: 'o', type: 'file' }], fields: [{ id: 'dest', kind: 'saveTo', label: { ru: 'К', en: 'D' } }] };
	const svNode = { id: 'sv1', type: 'sv', position: { x: 0, y: 0 }, data: { pluginId: 'sv', pluginVersion: '0.1', properties: [{ id: 'dest', controlType: 'autocomplete', controlProps: { value: ['/Users/me/out', '$name'] } }] } };
	const cleared = conv.toPlaygroundGraph({ nodes: [svNode], edges: [] }, (id, line) => (id === 'sv' && line === '0.1' ? saveDesc : undefined));
	expectEqual('preset graph: путь машины снят и назван', [cleared.graph.nodes[0].params.dest, cleared.report.clearedFields], [undefined, [{ nodeId: 'sv1', fieldId: 'dest' }]]);

	// Удаление черновика допустимо только для непосредственной папки в его корне.
	const drafts = await t.loadTs('src/Utils/scenarioDrafts.ts', 'scenario-drafts');
	expectEqual('drafts: прямая папка черновика проходит', drafts.draftPathMatches('/tmp/drafts', '/tmp/drafts/abc'), true);
	expectEqual('drafts: корень, точки, вложенность и соседняя папка не проходят', [
		drafts.draftPathMatches('/tmp/drafts', '/tmp/drafts'),
		drafts.draftPathMatches('/tmp/drafts', '/tmp/drafts/.'),
		drafts.draftPathMatches('/tmp/drafts', '/tmp/drafts/..'),
		drafts.draftPathMatches('/tmp/drafts', '/tmp/drafts/abc/options'),
		drafts.draftPathMatches('/tmp/drafts', '/tmp/drafts-other/abc'),
	], [false, false, false, false, false]);
	expectEqual('drafts: то же правило для Windows-путей', [
		drafts.draftPathMatches('C:\\Users\\me\\drafts', 'C:\\Users\\me\\drafts\\abc'),
		drafts.draftPathMatches('C:\\Users\\me\\drafts', 'C:\\Users\\me\\drafts\\..'),
	], [true, false]);

	// Файл `yuver-preset` v1: выгрузка без ссылок команды, разбор, отказы.
	const withRefs = {
		nodes: [...g.nodes, { id: 'c', type: 'library-card', position: { x: 0, y: 0 }, params: { section: 's1', card: 'c1', cardTitle: 'T' }, locks: {} }],
		edges: g.edges,
	};
	const out = file.buildPresetFile({ name: 'Озвучка', description: '', graph: withRefs }, new Date('2026-12-08T00:00:00Z'));
	expectEqual('preset file: формат и линии плагинов', [out.format, out.version, out.plugins], ['yuver-preset', 1, [
		{ id: 'elementFromArray', line: '0.3' },
		{ id: 'fileInfo', line: '0.2' },
		{ id: 'mergeToArray', line: '0.2' },
	]]);
	expectEqual('preset file: ссылка на карточку снята', out.graph.nodes.find((n) => n.id === 'c').params, { section: '', card: '', cardTitle: '' });
	const parsed = file.parsePresetFile(JSON.stringify(out));
	expectEqual('preset file: круг «выгрузить → загрузить»', parsed.ok && parsed.file.graph, out.graph);
	expectEqual('preset file: не json', file.parsePresetFile('{'), { ok: false, problem: 'not-json' });
	expectEqual('preset file: новее программы', file.parsePresetFile({ ...out, version: 2 }), { ok: false, problem: 'newer-version' });
	expectEqual('preset file: битый граф', file.parsePresetFile({ ...out, graph: { nodes: [{ id: '' }], edges: [] } }), { ok: false, problem: 'bad-graph' });
	expectEqual('preset file: имя файла', file.presetFileName('A/B'), 'A B.yuver-preset.json');

	// Общая фикстура с сайтом: файл, который пишет сайт (lib/playground/preset-file.ts), разбирается здесь.
	const siteFile = path.join(root, '..', 'innovation-hub', 'lib', 'playground', 'preset-file.ts');
	try {
		await fs.access(siteFile);
		const sitePreset = { format: 'yuver-preset', version: 1, name: 'С сайта', description: 'd', graph: { nodes: [{ id: 'p', type: 'plugin:fileInfo', line: '0.2', position: { x: 0, y: 0 }, params: { extract: 'duration' }, locks: {} }], edges: [] }, plugins: [{ id: 'fileInfo', line: '0.2' }], exportedAt: '2026-12-08T00:00:00.000Z' };
		const fromSite = file.parsePresetFile(JSON.stringify(sitePreset));
		expectEqual('preset file: файл сайта открывается в программе', fromSite.ok && conv.fromPlaygroundGraph(fromSite.file.graph, lookup).report.nodes, []);
	} catch {
		notes.push('preset file: сайт рядом не найден — общая фикстура проверена только формой файла');
	}
	notes.push('playground-graph: круг программа ↔ «Плейграунд» на fileInfo/mergeToArray/elementFromArray, отчёт, пути машины, файл yuver-preset v1');
}
