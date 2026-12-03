// promptUpdater 0.2 против 0.1: [label] из файла/строки/нескольких значений,
// сохранение .txt, upgrade и перенос именованных Link через кнопку «Обновить».

import fs from 'fs/promises';
import path from 'path';

const ID = 'promptUpdater';
const where = 'promptUpdater 0.2 ↔ 0.1';

function masked(value, maskRandom) {
	if (typeof value === 'string') return maskRandom(value);
	if (Array.isArray(value)) return value.map((v) => masked(v, maskRandom));
	if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, masked(v, maskRandom)]));
	return value;
}

export default async function promptUpdaterCase(t) {
	const { root, distr, fail, notes, expectEqual, loadTs, exists, harness } = t;
	const manifest = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const v2 = await harness.loadV2(t, ID, manifest.version);
	if (!v2) return fail(where, `нет сборки ${ID}@${manifest.version}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade');
	expectEqual(`${where}: upgrade`, v2.upgrade({ promptPath: 'p.txt', targetPath: 'out', saveAsText: true, addLink: ['x'] }, '0.1'), {
		promptFile: 'p.txt', targetPath: ['out'], saveAsText: true, addLink: ['x'],
	});
	expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { promptFile: '', targetPath: [], saveAsText: false, addLink: [] });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ saveAsText: true }, '0.2'), { saveAsText: true });

	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const add = ui.data.properties.find((p) => p.id === 'addLink');
	const save = ui.data.properties.find((p) => p.id === 'saveAsText');
	expectEqual(`${where}: addLink и выход по галочке`, [add.controlType, add.controlProps.allowedTypes, ui.data.output.sourceProperty, save.outputTypeMap], [
		'addLink', ['Link'], 'saveAsText', { true: 'text', false: 'string' },
	]);
	expectEqual(`${where}: hosts и цена`, [v2.node.hosts, manifest.cost, manifest.costUnit], [['machine'], '0', 'run']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	const uiFile = path.join(distr, `${ID}@0.1`, 'ui.json');
	if (!v1 || !(await exists(uiFile))) {
		notes.push(`${where}: нет старой сборки — сверка пропущена`);
		return;
	}
	const oldUi = JSON.parse(await fs.readFile(uiFile, 'utf8'));
	const upg = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-upgradeNode`);
	const { getNeededPropsFromNode } = await loadTs('src/PROCESSING/utils/getNeededPropsFromNode.ts', `${ID}-neededProps`);
	const dynamic = (id, label) => ({
		id, controlType: 'link', controlProps: { label, tooltip: `подсказка ${label}`, value: '', editLabel: true },
		isInput: true, isDynamic: true, acceptedTypes: ['all'], outputType: 'accepted', required: false,
	});
	const oldNode = () => {
		const props = structuredClone(oldUi.data.properties);
		props.splice(props.findIndex((p) => p.id === 'addLink'), 0, dynamic('dynLink_style', 'Style'), dynamic('dynLink_dot', 'a.b'));
		return { id: 'n1', type: oldUi.type, position: { x: 0, y: 0 }, data: { ...structuredClone(oldUi.data), properties: props, pluginId: ID, pluginVersion: '0.1' } };
	};
	const def = { id: `${ID}@${manifest.version}`, type: ui.type, width: ui.width, height: ui.height, data: ui.data, pluginId: ID, pluginVersion: manifest.version };
	const old = oldNode();
	const next = upg.buildUpgradedNode(old, def, v2.upgrade(upg.paramsOfNode(old), '0.1'), { oldDefaultLabel: oldUi.data.label });
	expectEqual(`${where}: «Обновить» — имена и подсказки Link`, next.data.properties.filter((p) => p.id.startsWith('dynLink_')).map((p) => [p.id, p.controlProps.label, p.controlProps.tooltip]), [
		['dynLink_style', 'Style', 'подсказка Style'], ['dynLink_dot', 'a.b', 'подсказка a.b'],
	]);
	const baseOld = getNeededPropsFromNode(old);
	const baseNext = getNeededPropsFromNode(next);
	const description = harness.machineDescription({ pathForDelete: '/gd/Main/Proj/IN/clip.mp4' });
	const FILES = {
		'/gd/Main/Proj/prompts/base.txt': 'Hello [Style] [a.b] [Missing]',
		'/gd/Main/Proj/prompts/style.txt': 'blue',
	};

	async function pair(settings, imports) {
		const oldExec = { ...baseOld, ...settings, import: imports };
		const { promptPath, ...nextSettings } = settings;
		const nextExec = { ...baseNext, ...nextSettings, promptFile: promptPath, import: imports };
		const host = harness.machineHost({ files: FILES });
		let output = null;
		let error = null;
		try { output = await v1(oldExec, description, host.pluginCtx); } catch (e) { error = e.message; }
		const r = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: nextExec, description, files: FILES });
		const text1 = output?.[0]?.endsWith('.txt') ? host.files.get(output[0]) : undefined;
		const text2 = r.output?.[0]?.endsWith('.txt') ? r.files.get(r.output[0]) : undefined;
		const a = { output, error, written: host.calls.write, text: text1, log: host.calls.log, status: host.calls.statusbar.map((s) => s.replace('[promptUpdater]\n ', '[promptUpdater] ')) };
		const b = { output: r.output, error: r.error, written: r.calls.write, text: text2, log: r.calls.log, status: r.calls.statusbar };
		expectEqual(`${where}: ${JSON.stringify({ settings, imports })}`, masked(b, harness.maskRandom), masked(a, harness.maskRandom));
	}

	const settings = (saveAsText = false, targetPath = []) => ({ promptPath: 'prompts/base.txt', targetPath, saveAsText, addLink: [] });
	await pair(settings(), { Style: ['red'], 'a.b': ['dot'] });
	await pair({ ...settings(true), promptPath: '' }, { promptPath: ['Raw [Style]'], Style: ['/gd/Main/Proj/prompts/style.txt'], 'a.b': ['unused'] });
	await pair(settings(true, ['out', '$clearName']), { Style: ['/gd/Main/Proj/prompts/style.txt', 'green'], 'a.b': ['x'], targetPath: ['/links/dir'] });
	await pair(settings(), {});
	notes.push(`${where}: 4 сценария; строка/файл/несколько значений, regex-имя, пустой вход, .txt и маски пути совпали`);
}
