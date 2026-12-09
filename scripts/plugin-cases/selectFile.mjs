// selectFile 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 3): upgrade; бандл 0.1 на
// harness.machineHost и 0.2 на harness.machineRun с одной fs в памяти — тот же выход (папка
// остаётся папкой), те же листинги папок и докачки (`recursiveFind`, `local`), та же ошибка,
// тот же журнал. Отличия 0.2 (шапка run.ts) — только строка статуса.
//
// Выбор пути — ОДНА строка ноды `pathNavigator`, как у 0.1: и выбор файла/папки, и вход,
// принимающий файлы, путь и папку (`folders`). В первой сборке 0.2 вход и выбор были разведены
// по разным строкам и вход не принимал `folders` — связь «Sync AEprojFolder → Get File From
// Folder» снималась (дефект владельца 2026-12-04).
//
// Кнопка «Обновить» (useUpgradeNode → buildUpgradedNode): признак папки `isFolder` — флаг
// КОНТРОЛА, в `upgrade(params)` он не попадает; он должен переехать вместе со значением,
// иначе выход ноды после «Обновить» терял тип `folders` и следующая нода связь не принимала.

import fs from 'fs/promises';
import path from 'path';
import { pathToFileURL } from 'node:url';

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
	const { expectEqual, harness, notes, fail, loadTs, root } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade сохраняет id выбора`, v2.upgrade({ pathNavigator: 'prompts/a.txt' }, '0.1'), { pathNavigator: 'prompts/a.txt' });
		expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({}, '0.1'), { pathNavigator: '' });
		expectEqual(`${where}: upgrade списка`, v2.upgrade({ pathNavigator: ['/abs/wm.png'] }, '0.1'), { pathNavigator: '/abs/wm.png' });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ pathNavigator: '/x' }, '0.2'), { pathNavigator: '/x' });
		// Промежуточная сборка 0.2 держала выбор в filePath — он тоже переносится.
		expectEqual(`${where}: upgrade выбора из filePath`, v2.upgrade({ pathNavigator: '', filePath: '/from/interim' }, '0.1').pathNavigator, '/from/interim');
	}

	// ── Нода в NODE_WIN: связи 0.1 на месте ────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	// Выход, как у 0.1, — по расширению выбранного пути (typeFrom.by = extension).
	expectEqual(`${where}: источник выхода — выбранный путь`, ui.data.output?.sourceProperty, 'pathNavigator');
	expectEqual(`${where}: тип выхода — по расширению`, props.get('pathNavigator')?.outputType, 'typeByExtension');
	notes.push(`${where}: тип выхода в NODE_WIN — по расширению выбранного пути, как у 0.1`);
	// Выбор и вход — одна строка, как `pathNavigator` у 0.1; отдельных входов-портов нет.
	expectEqual(`${where}: выбор пути — одна строка с входом`, [props.get('pathNavigator')?.controlType, props.get('pathNavigator')?.isInput, ui.data.properties.length, v2.node.inputs.length], ['pathNavigator', true, 1, 0]);
	// Вход принимает всё, что принимал 0.1 (`all`): файлы, путь и папку `folders`.
	expectEqual(`${where}: вход принимает папку и путь`, ['folders', 'path'].filter((x) => !props.get('pathNavigator')?.acceptedTypes?.includes(x)), []);

	// ── Кнопка «Обновить»: признак папки едет вместе с выбранным путём ─────────
	// Ровно путь хука: paramsOfNode → upgrade → buildUpgradedNode.
	{
		const up = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-case-upgradeNode`);
		const v1Ui = JSON.parse(await fs.readFile(path.join(root, 'distr-plugins', `${ID}@0.1`, 'ui.json'), 'utf8'));
		const def = { id: `${ui.type}@0.2`, type: ui.type, width: ui.width, height: ui.height, component: undefined, data: { ...structuredClone(ui.data) }, pluginId: ID, pluginVersion: '0.2' };
		const build = (value, isFolder) => {
			const oldProps = v1Ui.data.properties.map((p) => (p.id === 'pathNavigator' ? { ...p, controlProps: { ...p.controlProps, value, ...(isFolder === undefined ? {} : { isFolder }) } } : structuredClone(p)));
			const old = { id: 'n1', type: v1Ui.type, position: { x: 0, y: 0 }, width: v1Ui.width, height: v1Ui.height, data: { ...structuredClone(v1Ui.data), properties: oldProps, id: 'n1', pluginId: ID, pluginVersion: '0.1', isValid: true, computedOutput: null } };
			return up.buildUpgradedNode(old, def, v2.upgrade(up.paramsOfNode(old), '0.1'), {});
		};
		const pick = (node, id) => node.data.properties.find((p) => p.id === id)?.controlProps;
		expectEqual(`${where}: «Обновить» — выбранная папка`, [pick(build('options/aeProject', true), 'pathNavigator')?.value, pick(build('options/aeProject', true), 'pathNavigator')?.isFolder], ['options/aeProject', true]);
		expectEqual(`${where}: «Обновить» — выбранный файл`, [pick(build('IN/clip.mp4', false), 'pathNavigator')?.value, pick(build('IN/clip.mp4', false), 'pathNavigator')?.isFolder], ['IN/clip.mp4', false]);
		expectEqual(`${where}: «Обновить» — без признака не выдумывает его`, pick(build('IN/clip.mp4', undefined), 'pathNavigator')?.isFolder, undefined);
		// Связь старого графа `folders → Sync AEprojFolder` переживает «Обновить».
		const oldNode = { id: 'n1', type: v1Ui.type, data: { ...structuredClone(v1Ui.data), output: { sourceProperty: 'pathNavigator' } } };
		const nextNode = { id: 'n1', type: ui.type, data: { ...ui.data, output: { sourceProperty: 'pathNavigator' } } };
		const moved = up.transferEdges(oldNode, nextNode, [{ id: 'e1', source: 'other', target: 'n1', targetHandle: 'pathNavigator', sourceHandle: 'files' }], () => 'folders');
		expectEqual(`${where}: связь folders на вход переживает «Обновить»`, [moved.edges.length, moved.dropped.length], [1, 0]);
		notes.push(`${where}: «Обновить» переносит isFolder вместе с путём; связь folders на входе остаётся`);
	}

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
				execObj: { pathNavigator: chosen, import: imports },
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
