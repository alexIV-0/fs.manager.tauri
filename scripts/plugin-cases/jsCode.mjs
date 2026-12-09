// jsCode 0.2 против 0.1: общий runUserCode, все виды динамических входов,
// helpers/path, console/log, скаляры/массивы/объекты/undefined и ошибки.

import fs from 'fs/promises';
import path from 'path';

const ID = 'jsCode';
const where = 'jsCode 0.2 ↔ 0.1';

async function withRandom(seed, fn) {
	const real = Math.random;
	let s = seed >>> 0;
	Math.random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
	try { return await fn(); } finally { Math.random = real; }
}

export default async function jsCodeCase(t) {
	const { root, distr, fail, notes, expectEqual, loadTs, exists, harness } = t;
	const manifest = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const v2 = await harness.loadV2(t, ID, manifest.version);
	if (!v2) return fail(where, `нет сборки ${ID}@${manifest.version}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade');
	expectEqual(`${where}: upgrade`, v2.upgrade({ code: 'return 1', inputs: 'video' }, '0.1'), { code: 'return 1', inputs: ['text'] });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ code: 'x' }, '0.2'), { code: 'x' });
	expectEqual(`${where}: hosts и цена`, [v2.node.hosts, manifest.cost, manifest.costUnit], [['machine'], '0', 'run']);

	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const code = ui.data.properties.find((p) => p.id === 'code');
	const add = ui.data.properties.find((p) => p.id === 'inputs');
	expectEqual(`${where}: редактор и addLink`, [code.controlProps.language, code.controlProps.runnable, add.controlProps.allowedTypes, ui.data.output], [
		'javascript', true, ['Link', 'TextEdit', 'Slider', 'NumberRange', 'Checkbox', 'TimeRange'], { sourceProperty: 'inputs', typeFromProperty: 'inputs' },
	]);
	const { selectedTypeOf } = await loadTs('src/NODE_WIN/utils/selectedTypeOf.ts', `${ID}-selectedType`);
	const changed = ui.data.properties.map((p) => p.id === 'inputs' ? { ...p, controlProps: { ...p.controlProps, value: ['video'] } } : p);
	expectEqual(`${where}: тип выхода меняется с inputs`, [selectedTypeOf(ui.data.properties, 'inputs'), selectedTypeOf(changed, 'inputs')], ['text', 'video']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	const uiFile = path.join(distr, `${ID}@0.1`, 'ui.json');
	if (!v1 || !(await exists(uiFile))) {
		notes.push(`${where}: нет старой сборки — сверка пропущена`);
		return;
	}
	const oldUi = JSON.parse(await fs.readFile(uiFile, 'utf8'));
	const upg = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-upgradeNode`);
	const { getNeededPropsFromNode } = await loadTs('src/PROCESSING/utils/getNeededPropsFromNode.ts', `${ID}-neededProps`);
	const dynamic = [
		{ id: 'dynLink_files', controlType: 'link', controlProps: { label: 'Files', tooltip: 'файлы', value: '', editLabel: true }, isInput: true, isDynamic: true, acceptedTypes: ['all'], outputType: 'accepted', required: false },
		{ id: 'dynTextEdit_tags', controlType: 'textedit', controlProps: { label: 'tags', tooltip: '', value: 'a, b, c, d', editLabel: true }, isInput: false, isDynamic: true, outputType: 'string', required: false },
		{ id: 'dynTextEdit_my', controlType: 'textedit', controlProps: { label: 'my tag', tooltip: '', value: 'space', editLabel: true }, isInput: false, isDynamic: true, outputType: 'string', required: false },
		{ id: 'dynSlider_count', controlType: 'slider', controlProps: { label: 'count', tooltip: '', value: 2, editLabel: true }, isInput: false, isDynamic: true, outputType: 'string', required: false },
		{ id: 'dynValueRange_span', controlType: 'valueRange', controlProps: { label: 'span', tooltip: '', value: [1, 4], editLabel: true }, isInput: false, isDynamic: true, outputType: 'string', required: false },
		{ id: 'dynCheckbox_enabled', controlType: 'checkbox', controlProps: { label: 'enabled', tooltip: '', value: true, editLabel: true }, isInput: false, isDynamic: true, outputType: 'boolean', required: false },
		{ id: 'dynValueRange_trim', controlType: 'valueRange', controlProps: { label: 'trim', tooltip: '', value: [5, 10], editLabel: true }, isInput: false, isDynamic: true, outputType: 'timecode', required: false },
	];
	const old = (() => {
		const props = structuredClone(oldUi.data.properties);
		props.splice(props.findIndex((p) => p.id === 'inputs'), 0, ...structuredClone(dynamic));
		return { id: 'n1', type: oldUi.type, position: { x: 0, y: 0 }, data: { ...structuredClone(oldUi.data), properties: props, pluginId: ID, pluginVersion: '0.1' } };
	})();
	const def = { id: `${ID}@${manifest.version}`, type: ui.type, width: ui.width, height: ui.height, data: ui.data, pluginId: ID, pluginVersion: manifest.version };
	const next = upg.buildUpgradedNode(old, def, v2.upgrade(upg.paramsOfNode(old), '0.1'), { oldDefaultLabel: oldUi.data.label });
	expectEqual(`${where}: «Обновить» — все виды динамических входов`, next.data.properties.filter((p) => p.id.startsWith('dyn')).map((p) => [p.id, p.controlProps.label, p.controlProps.value]), dynamic.map((p) => [p.id, p.controlProps.label, p.controlProps.value]));
	const baseOld = getNeededPropsFromNode(old);
	const baseNext = getNeededPropsFromNode(next);
	const imports = { Files: ['/m/a.mp4', '/m/b.png'] };

	async function pair(source, seed = 7) {
		const oldExec = { ...baseOld, code: source, inputs: ['text'], import: imports };
		const nextExec = { ...baseNext, code: source, inputs: ['text'], import: imports };
		const host = await withRandom(seed, async () => {
			const h = harness.machineHost();
			let raw;
			let error = null;
			try { raw = await v1(oldExec, harness.machineDescription(), h.pluginCtx); } catch (e) { error = e.message; }
			return { raw, error, log: h.calls.log };
		});
		const r = await withRandom(seed, () => harness.machineRun(t, { node: v2.node, run: v2.run, execObj: nextExec }));
		const output = host.raw === undefined ? [] : Array.isArray(host.raw) ? host.raw : [host.raw];
		expectEqual(`${where}: ${source.slice(0, 100)}`, { output: r.error ? [] : r.output, error: r.error, log: r.calls.log }, { output, error: host.error, log: host.log });
	}

	await pair(`console.log('start', tags);
const arr = helpers.splitList(tags);
return { arr, count, span, enabled, trim, files: Files, spaced: inputs['my tag'], joined: helpers.join('/a', 'b.txt'), base: helpers.basename('/x/y.mp4'), rel: helpers.relative('/a/b', '/a/c'), parsed: helpers.parse('/a/c.mp4').name };`);
	await pair(`return helpers.sample(helpers.splitList(tags), count);`, 11);
	await pair(`return helpers.sample(helpers.splitList(tags), count);`, 99);
	await pair(`console.log('none');`);
	await pair(`return 42;`);
	await pair(`return (`);
	await pair(`throw new Error('boom')`);
	notes.push(`${where}: 7 сценариев; динамические типы, inputs/helpers/path, случайность, console и ошибки совпали`);
}
