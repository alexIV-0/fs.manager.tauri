// AIcomfyUI 0.3 против 0.2: jsonNavigator через «Обновить», overrides/files,
// HTTP upload/poll/download, маски и дубликаты на поддельных fs/http.

import fs from 'fs/promises';
import path from 'path';

const ID = 'AIcomfyUI';
const where = 'AIcomfyUI 0.3 ↔ 0.2';
const FILES = {
	'/gd/Main/Proj/workflows/test.json': JSON.stringify({ 5: { inputs: { image: '' } } }),
	'/gd/Main/Proj/IN/image.png': 'image',
};

function norm(value, maskRandom) {
	if (typeof value === 'string') return maskRandom(value).replace(/in \d+\.\ds\)/g, 'in *s)');
	if (Array.isArray(value)) return value.map((v) => norm(v, maskRandom));
	if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, norm(v, maskRandom)]));
	return value;
}
async function instant(fn) {
	const real = globalThis.setTimeout;
	globalThis.setTimeout = (resolve) => (resolve(), 0);
	try { return await fn(); } finally { globalThis.setTimeout = real; }
}
async function seeded(seed, fn) {
	const real = Math.random;
	let s = seed >>> 0;
	Math.random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
	try { return await fn(); } finally { Math.random = real; }
}

export default async function comfyCase(t) {
	const { root, distr, fail, notes, expectEqual, loadTs, exists, harness } = t;
	const manifest = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const v2 = await harness.loadV2(t, ID, manifest.version);
	if (!v2) return fail(where, `нет сборки ${ID}@${manifest.version}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade');
	expectEqual(`${where}: upgrade`, v2.upgrade({ jsonPath: 'w.json', targetPath: 'out', addPatch: 'image' }, '0.2'), { jsonPath: 'w.json', targetPath: ['out'], addPatch: ['image'] });
	expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.2'), { jsonPath: '', targetPath: [], addPatch: ['video'] });
	expectEqual(`${where}: hosts и цена`, [v2.node.hosts, manifest.cost, manifest.costUnit], [['machine'], '0', 'HH']);

	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const patch = ui.data.properties.find((p) => p.id === 'addPatch');
	expectEqual(`${where}: addPathLink и источник JSON`, [patch.controlType, patch.controlProps.jsonSourcePropertyId, ui.data.output], ['addPathLink', 'jsonPath', { sourceProperty: 'addPatch', typeFromProperty: 'addPatch' }]);
	const { selectedTypeOf } = await loadTs('src/NODE_WIN/utils/selectedTypeOf.ts', `${ID}-selectedType`);
	const changed = ui.data.properties.map((p) => p.id === 'addPatch' ? { ...p, controlProps: { ...p.controlProps, value: ['image'] } } : p);
	expectEqual(`${where}: тип выхода меняется с addPatch`, [selectedTypeOf(ui.data.properties, 'addPatch'), selectedTypeOf(changed, 'addPatch')], ['video', 'image']);

	const v1 = await harness.loadV1(t, `${ID}@0.2`, `${ID}.js`, `${ID}Func`);
	const uiFile = path.join(distr, `${ID}@0.2`, 'ui.json');
	if (!v1 || !(await exists(uiFile))) {
		notes.push(`${where}: нет старой сборки — сверка пропущена`);
		return;
	}
	const oldUi = JSON.parse(await fs.readFile(uiFile, 'utf8'));
	const upg = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-upgradeNode`);
	const { getNeededPropsFromNode } = await loadTs('src/PROCESSING/utils/getNeededPropsFromNode.ts', `${ID}-neededProps`);
	const nav = (id, value) => ({ id, controlType: 'jsonNavigator', controlProps: { label: id, tooltip: '', value, jsonSourcePropertyId: 'jsonPath', editLabel: true }, isInput: true, acceptedTypes: ['all'], outputType: 'string', required: false });
	const dynamic = [nav('jsonNav_pic', '5.inputs.image:video'), nav('jsonNav_steps', '7.inputs.steps:number'), nav('jsonNav_flag', '8.inputs.flag:boolean'), nav('jsonNav_bad', 'badpath')];
	const old = (() => {
		const props = structuredClone(oldUi.data.properties);
		props.splice(props.findIndex((p) => p.id === 'addPatch'), 0, ...structuredClone(dynamic));
		return { id: 'n1', type: oldUi.type, position: { x: 0, y: 0 }, data: { ...structuredClone(oldUi.data), properties: props, pluginId: ID, pluginVersion: '0.2' } };
	})();
	const def = { id: `${ID}@${manifest.version}`, type: ui.type, width: ui.width, height: ui.height, data: ui.data, pluginId: ID, pluginVersion: manifest.version };
	const next = upg.buildUpgradedNode(old, def, v2.upgrade(upg.paramsOfNode(old), '0.2'), { oldDefaultLabel: oldUi.data.label });
	expectEqual(`${where}: «Обновить» — jsonNavigator`, next.data.properties.filter((p) => p.controlType === 'jsonNavigator').map((p) => [p.id, p.controlProps.value]), dynamic.map((p) => [p.id, p.controlProps.value]));
	const baseOld = getNeededPropsFromNode(old);
	const baseNext = getNeededPropsFromNode(next);
	const imports = { jsonNav_pic: ['/gd/Main/Proj/IN/image.png'], jsonNav_steps: ['12'], jsonNav_flag: ['true'], jsonNav_bad: ['x'] };
	const description = harness.machineDescription();
	const outputs = [
		{ url: '/files/a.mp4', filename: 'a.mp4', output_type: 'output' },
		{ url: '/files/a-copy.mp4', filename: 'a.mp4', output_type: 'output' },
		{ url: '/files/b.png', filename: 'b.png', output_type: 'output' },
	];

	function httpWith(rec, { failRoot = false, retry = false } = {}) {
		let uploads = 0;
		return {
			fetch: async (url) => {
				rec.push(['fetch', url]);
				if (failRoot) return { status: 503, ok: false, body: 'down' };
				if (url === 'https://x.kraslance.ru') return { status: 404, ok: false, body: '' };
				return { status: 200, ok: true, body: JSON.stringify({ status: 'done', progress: 100, job_id: 'job1', outputs }) };
			},
			upload: async (url, args) => {
				rec.push(['upload', url, args]);
				uploads++;
				if (retry && uploads === 1) return { status: 500, ok: false, body: 'temporary' };
				return { status: 202, ok: true, body: JSON.stringify({ job_id: 'job1', status: 'queued', status_url: '/v2/jobs/job1' }) };
			},
			download: async (url, target, opts) => {
				rec.push(['download', url, target, opts]);
				return { status: 200, ok: true, body: '' };
			},
		};
	}

	async function pair(targetPath, link, opts = {}) {
		const settings = { jsonPath: 'workflows/test.json', targetPath, addPatch: ['video'] };
		const imported = { ...imports, ...(link ? { targetPath: [link] } : {}) };
		const runOne = async (isV2) => {
			const rec = [];
			const machine = { http: httpWith(rec, opts) };
			const fsOpts = { stat: async () => ({ size: 123, isDir: false, isFile: true }) };
			let output = null;
			let error = null;
			let calls;
			if (isV2) {
				const r = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { ...baseNext, ...settings, import: imported }, description, files: FILES, fs: fsOpts, machine });
				output = r.output;
				error = r.error;
				calls = r.calls;
			} else {
				const host = harness.machineHost({ files: FILES, fs: fsOpts, machine });
				try { output = await v1({ ...baseOld, ...settings, import: imported }, description, host.pluginCtx); } catch (e) { error = e.message; }
				calls = host.calls;
			}
			const status = calls.statusbar.map((s) => s.replace('[ComfyUI Request]\n ', '[AIcomfyUI] ').replace('[ComfyUI]\n', '[AIcomfyUI] '));
			return { output, error, http: rec, log: calls.log, status };
		};
		const a = await seeded(7, () => instant(() => runOne(false)));
		const b = await seeded(7, () => instant(() => runOne(true)));
		expectEqual(`${where}: ${JSON.stringify({ targetPath, link, ...opts })}`, norm(b, harness.maskRandom), norm(a, harness.maskRandom));
	}

	await pair(['out', '$fileName'], null);
	await pair(['out', '$index'], null);
	await pair(['out', '$fileName'], '/links/dir');
	await pair([], null);
	await pair(['out', '$fileName'], null, { retry: true });
	await pair(['out', '$fileName'], null, { failRoot: true });
	notes.push(`${where}: 6 сценариев; файлы/overrides, retries, download, $fileName/$index, дубликаты и пути совпали`);
}
