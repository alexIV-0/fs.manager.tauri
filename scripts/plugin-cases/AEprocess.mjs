// aeProcess 0.2 против 0.1: динамические входы через кнопку «Обновить», затем те же
// JSX, inObj.aeInput, пути, гидрация, таймаут и вызов ctx.machine.ae на подменённых fs/AE.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const DIR_ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const ID = 'aeProcess';
const where = 'aeProcess 0.2 ↔ 0.1';

function masked(value, maskRandom) {
	if (typeof value === 'string') return maskRandom(value);
	if (Array.isArray(value)) return value.map((v) => masked(v, maskRandom));
	if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, masked(v, maskRandom)]));
	return value;
}

export default async function aeProcessCase(t) {
	const { root, distr, fail, notes, expectEqual, loadTs, exists, harness } = t;
	const manifest = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', DIR_ID, 'plugin.json'), 'utf8'));
	const v2 = await harness.loadV2(t, ID, manifest.version);
	if (!v2) return fail(where, `нет сборки ${ID}@${manifest.version} — npm run plug:build ${DIR_ID}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade (node.js)');

	expectEqual(`${where}: upgrade`, v2.upgrade({ aeScript: 'scripts/a.jsx', targetPath: '$clearName', operation: 'audio', maxWaitTime: '00:01:30', killPreviousAE: false }, '0.1'), {
		aeScript: 'scripts/a.jsx', targetPath: ['$clearName'], operation: ['audio'], maxWaitTime: 90, killPreviousAE: false,
	});
	expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { aeScript: '', targetPath: [], operation: ['video'], maxWaitTime: 600, killPreviousAE: true });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ operation: ['image'] }, '0.2'), { operation: ['image'] });
	expectEqual(`${where}: hosts/платформы/цена`, [v2.node.hosts, v2.node.platforms, manifest.cost, manifest.costUnit], [['machine'], ['mac', 'win'], '0', 'run']);

	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-adapter`);
	const { selectedTypeOf } = await loadTs('src/NODE_WIN/utils/selectedTypeOf.ts', `${ID}-selectedType`);
	const ui = adapter.uiNodeFromDescription(v2.node, { cost: manifest.cost, costUnit: manifest.costUnit });
	const operation = ui.data.properties.find((p) => p.id === 'operation');
	expectEqual(`${where}: addLink и тип выхода`, [operation.controlType, operation.controlProps.allowedTypes, ui.data.output, ui.data.cost, ui.data.costUnit], [
		'addLink', ['Link', 'TextEdit', 'Timecode', 'Slider', 'Checkbox', 'TimeRange', 'NumberRange'], { sourceProperty: 'operation', typeFromProperty: 'operation' }, '0', 'run',
	]);
	const changed = ui.data.properties.map((p) => p.id === 'operation' ? { ...p, controlProps: { ...p.controlProps, value: ['audio'] } } : p);
	expectEqual(`${where}: тип выхода меняется с operation`, [selectedTypeOf(ui.data.properties, 'operation'), selectedTypeOf(changed, 'operation')], ['video', 'audio']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'aeProcess');
	const uiFile = path.join(distr, `${ID}@0.1`, 'ui.json');
	if (!v1 || !(await exists(uiFile))) {
		notes.push(`${where}: нет старой сборки — сверка пропущена`);
		return;
	}
	const oldUi = JSON.parse(await fs.readFile(uiFile, 'utf8'));
	const upg = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-upgradeNode`);
	const { getNeededPropsFromNode } = await loadTs('src/PROCESSING/utils/getNeededPropsFromNode.ts', `${ID}-neededProps`);

	const dynamics = [
		{ id: 'dynLink_logo', controlType: 'link', controlProps: { label: 'Logo', tooltip: 'логотип', value: '', editLabel: true }, isInput: true, isDynamic: true, acceptedTypes: ['all'], outputType: 'accepted', required: false },
		{ id: 'dynTextEdit_title', controlType: 'textedit', controlProps: { label: 'Title', tooltip: '', value: 'Hello', editLabel: true }, isInput: false, isDynamic: true, outputType: 'string', required: false },
		{ id: 'dynSlider_count', controlType: 'slider', controlProps: { label: 'Count', tooltip: '', value: 3, editLabel: true }, isInput: false, isDynamic: true, outputType: 'string', required: false },
		{ id: 'dynValueRange_span', controlType: 'valueRange', controlProps: { label: 'Span', tooltip: '', value: [1, 4], editLabel: true }, isInput: false, isDynamic: true, outputType: 'string', required: false },
		{ id: 'dynCheckbox_safe', controlType: 'checkbox', controlProps: { label: 'Safe', tooltip: '', value: true, editLabel: true }, isInput: false, isDynamic: true, outputType: 'boolean', required: false },
	];
	const oldNode = () => {
		const props = structuredClone(oldUi.data.properties);
		props.splice(props.findIndex((p) => p.id === 'operation'), 0, ...structuredClone(dynamics));
		return { id: 'n1', type: oldUi.type, position: { x: 0, y: 0 }, data: { ...structuredClone(oldUi.data), properties: props, pluginId: ID, pluginVersion: '0.1' } };
	};
	const def = { id: `${ID}@${manifest.version}`, type: ui.type, width: ui.width, height: ui.height, data: ui.data, pluginId: ID, pluginVersion: manifest.version };
	const upgraded = () => {
		const old = oldNode();
		return upg.buildUpgradedNode(old, def, v2.upgrade(upg.paramsOfNode(old), '0.1'), { oldDefaultLabel: oldUi.data.label });
	};
	const next = upgraded();
	const carried = next.data.properties.filter((p) => p.id.startsWith('dyn'));
	expectEqual(`${where}: «Обновить» сохраняет динамические свойства`, carried.map((p) => [p.id, p.controlType, p.controlProps.label, p.controlProps.value, p.controlProps.tooltip]), dynamics.map((p) => [p.id, p.controlType, p.controlProps.label, p.controlProps.value, p.controlProps.tooltip]));
	expectEqual(`${where}: динамические свойства перед operation`, next.data.properties.map((p) => p.id).slice(-6), [...dynamics.map((p) => p.id), 'operation']);

	const description = harness.machineDescription({
		pathForDelete: '/gd/Main/Proj/IN/clip.mov',
		programmPath: { afterEffect: ['/Applications/AfterFX'] },
		year: '2026',
	});
	const FILES = {
		'/gd/Main/Proj/scripts/test.jsx': 'jsx',
		'/linked/script.jsx': 'jsx',
		'/gd/Main/Proj/IN/logo.png': 'logo',
	};

	async function pair(oldExec, nextExec, files = FILES, aeResult = {}) {
		const run = async (v2run) => {
			const rec = [];
			const aeCalls = [];
			const host = v2run ? null : harness.machineHost({
				files,
				fs: {
					local: async (p) => (rec.push(['local', p]), p),
					localAll: async (list) => (rec.push(['localAll', list]), list),
				},
				machine: { ae: { runScript: async (args) => {
					aeCalls.push(args);
					return { success: true, data: [args.inObj.targetPath], temp_script_path: `${args.tempDir}/ae_test.jsx`, ...aeResult };
				} } },
			});
			if (!v2run) {
				let output = null;
				let error = null;
				try { output = await v1(structuredClone(oldExec), description, host.pluginCtx); }
				catch (e) { error = e.message; }
				return { output, error, aeCalls, rec, log: host.calls.log, status: host.calls.statusbar.map((s) => s.replace('[AE process]\n ', '[aeProcess] ')) };
			}
			const r = await harness.machineRun(t, {
				node: v2.node, run: v2.run, execObj: structuredClone(nextExec), description, files,
				fs: {
					local: async (p) => (rec.push(['local', p]), p),
					localAll: async (list) => (rec.push(['localAll', list]), list),
				},
				machine: { ae: { runScript: async (args) => {
					aeCalls.push(args);
					return { success: true, data: [args.inObj.targetPath], temp_script_path: `${args.tempDir}/ae_test.jsx`, ...aeResult };
				} } },
			});
			return { output: r.output, error: r.error, aeCalls, rec, log: r.calls.log, status: r.calls.statusbar };
		};
		const a = await run(false);
		const b = await run(true);
		return { a: masked(a, harness.maskRandom), b: masked(b, harness.maskRandom) };
	}

	const baseOld = getNeededPropsFromNode(oldNode());
	const baseNext = getNeededPropsFromNode(next);
	const scenarios = [
		{
			name: 'ручной скрипт, динамические значения',
			settings: { aeScript: 'scripts/test.jsx', targetPath: [], maxWaitTime: 600, killPreviousAE: true, operation: ['video'] },
			imports: { Logo: ['/gd/Main/Proj/IN/logo.png'] },
		},
		{
			name: 'скрипт/путь/таймаут со связи',
			settings: { aeScript: 'scripts/test.jsx', targetPath: ['out', '$clearName'], maxWaitTime: 600, killPreviousAE: false, operation: ['video'] },
			imports: { aeScript: ['/linked/script.jsx'], targetPath: ['/links/dir'], maxWaitTime: ['00:00:05'], Logo: ['/gd/Main/Proj/IN/logo.png'] },
		},
		{
			name: 'скрипт не найден',
			settings: { aeScript: 'scripts/missing.jsx', targetPath: [], maxWaitTime: 0, killPreviousAE: true, operation: ['video'] },
			imports: {},
		},
	];
	let compared = 0;
	for (const scenario of scenarios) {
		const a = { ...baseOld, ...scenario.settings, import: scenario.imports };
		const b = { ...baseNext, ...scenario.settings, import: scenario.imports };
		const result = await pair(a, b);
		expectEqual(`${where}: ${scenario.name}`, result.b, result.a);
		compared++;
	}
	notes.push(`${where}: сверено ${compared} сценария; динамические Link/TextEdit/Slider/NumberRange/Checkbox, AE args, fs.local/localAll, журнал и пути`);
}
