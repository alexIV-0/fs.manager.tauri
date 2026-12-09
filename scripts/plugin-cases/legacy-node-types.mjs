// Старые типы нод v1 → id плагина (use-plugin-catalog, задача 7.2;
// src/NODE_WIN/utils/legacyNodeTypes.ts). Не плагин — общий случай NODE_WIN:
//   1. таблица покрывает каждую локальную v1-сборку, у которой тип ноды ≠ id;
//   2. тип `copyItem` регистрируется (GenericNode, проверка графа), только когда линии
//      `copyFile` 0.1 нет, а другая линия `copyFile` стоит; не трогает типы, которые
//      регистрирует сама линия, и плагины, которых нет вовсе;
//   3. «Обновить» ноды `copyItem` (ui.json сборки 0.1) → `copyFile` 0.2: тип = id, линия 0.2,
//      настройки переведены, связи на входах и с выхода остаются.
// Совпадение таблицы с историей git — plugin-legacy-release.test.mjs (нужна полная история).

import fs from 'node:fs/promises';
import path from 'node:path';

const where = 'legacy-node-types';

export default async function legacyNodeTypesCase(t) {
	const { distr, expectEqual, harness, notes, fail, loadTs, exists } = t;
	const legacy = await loadTs('src/NODE_WIN/utils/legacyNodeTypes.ts', 'legacy-node-types');

	// ── 1. Таблица покрывает локальные v1-сборки ────────────────────────────────
	const missing = [];
	let v1Builds = 0;
	for (const entry of (await fs.readdir(distr, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory())) {
		const dir = path.join(distr, entry.name);
		if (!(await exists(path.join(dir, 'ui.json')))) continue;
		const manifest = JSON.parse(await fs.readFile(path.join(dir, 'plugin.json'), 'utf8'));
		if (manifest.apiVersion !== 1) continue;
		v1Builds++;
		const type = JSON.parse(await fs.readFile(path.join(dir, 'ui.json'), 'utf8')).type;
		if (type && type !== manifest.id && legacy.LEGACY_NODE_TYPES[type] !== manifest.id) missing.push(`${entry.name}: ${type} → ${manifest.id}`);
	}
	if (v1Builds === 0) notes.push(`${where}: в distr-plugins нет v1-сборок — сверка таблицы с ними пропущена`);
	expectEqual(`${where}: таблица покрывает v1-сборки`, missing, []);
	expectEqual(`${where}: id по старому типу`, [legacy.legacyPluginIdOf('copyItem'), legacy.legacyPluginIdOf('copyFile'), legacy.legacyPluginIdOf(undefined), legacy.legacyPluginIdOf('toString')], [
		'copyFile',
		undefined,
		undefined,
		undefined,
	]);
	expectEqual(`${where}: id ноды — из данных, иначе по таблице`, [
		legacy.pluginIdOfNode({ type: 'copyItem', data: { pluginId: 'copyFile' } }),
		legacy.pluginIdOfNode({ type: 'copyItem', data: {} }),
		legacy.pluginIdOfNode({ type: 'mainSearch', data: {} }),
	], ['copyFile', 'copyFile', undefined]);

	// ── 2. Регистрация типа copyItem ────────────────────────────────────────────
	const def = (type, pluginId, pluginVersion) => ({ id: `${type}@${pluginVersion}`, type, pluginId, pluginVersion });
	const builtIn = [{ type: 'mainSearch' }, { type: 'description' }];
	const copyItemOf = (defs) => legacy.legacyTypesToRegister(defs).includes('copyItem');
	expectEqual(`${where}: copyItem — линии 0.1 нет, 0.2 стоит`, copyItemOf([...builtIn, def('copyFile', 'copyFile', '0.2')]), true);
	expectEqual(`${where}: copyItem — линия 0.1 стоит, тип даёт она`, copyItemOf([...builtIn, def('copyItem', 'copyFile', '0.1'), def('copyFile', 'copyFile', '0.2')]), false);
	expectEqual(`${where}: copyItem — плагина нет вовсе`, copyItemOf([...builtIn, def('fileInfo', 'fileInfo', '0.2')]), false);

	// ── 3. «Обновить» ноды copyItem → copyFile 0.2 ──────────────────────────────
	const ui1File = path.join(distr, 'copyFile@0.1', 'ui.json');
	const v2 = await harness.loadV2(t, 'copyFile', '0.2');
	if (!v2 || !(await exists(ui1File))) {
		notes.push(`${where}: нет distr-plugins/copyFile@0.1 или @0.2 — «Обновить» copyItem не проверен`);
		return;
	}
	if (!v2.upgrade) return fail(where, 'у copyFile 0.2 нет upgrade (node.js)');
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', 'legacy-node-types-adapter');
	const upg = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', 'legacy-node-types-upgrade');
	const ui1 = JSON.parse(await fs.readFile(ui1File, 'utf8'));
	expectEqual(`${where}: тип ноды copyFile 0.1`, ui1.type, 'copyItem');
	const ui2 = adapter.uiNodeFromDescription(v2.node);
	const target = { id: `${ui2.type}@0.2`, type: ui2.type, width: ui2.width, height: ui2.height, data: ui2.data, pluginId: 'copyFile', pluginVersion: '0.2' };
	const props1 = structuredClone(ui1.data.properties).map((p) => {
		if (p.id === 'targetPath') return { ...p, controlProps: { ...p.controlProps, value: ['out', '$clearName'] } };
		if (p.id === 'deleteAfter') return { ...p, controlProps: { ...p.controlProps, value: true } };
		return p;
	});
	const old = { id: 'n1', type: ui1.type, position: { x: 5, y: 7 }, data: { ...structuredClone(ui1.data), properties: props1, pluginId: 'copyFile', pluginVersion: '0.1' } };
	const next = upg.buildUpgradedNode(old, target, v2.upgrade(upg.paramsOfNode(old), '0.1'), { oldDefaultLabel: ui1.data.label });
	const value = (id) => next.data.properties.find((p) => p.id === id)?.controlProps?.value;
	expectEqual(`${where}: «Обновить» copyItem — тип, линия, место`, [next.type, next.data.pluginId, next.data.pluginVersion, next.id, next.position], ['copyFile', 'copyFile', '0.2', 'n1', { x: 5, y: 7 }]);
	expectEqual(`${where}: «Обновить» copyItem — настройки`, [value('targetPath'), value('deleteAfter'), value('overwriteOldest')], [['out', '$clearName'], true, false]);
	const edges = [
		{ id: 'e1', source: 'src', sourceHandle: 'out', target: 'n1', targetHandle: 'inputFile' },
		{ id: 'e2', source: 'dir', sourceHandle: 'out', target: 'n1', targetHandle: 'targetPath' },
		{ id: 'e3', source: 'n1', sourceHandle: old.data.output.sourceProperty, target: 'down', targetHandle: 'in' },
		{ id: 'e4', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' },
	];
	const types = { e1: 'video', e2: 'path' };
	const { edges: kept, dropped } = upg.transferEdges(old, next, edges, (e) => types[e.id]);
	expectEqual(
		`${where}: «Обновить» copyItem — связи остаются`,
		[kept.map((e) => `${e.id}:${e.source}.${e.sourceHandle}→${e.target}.${e.targetHandle}`), dropped.map((d) => d.edge.id)],
		[['e1:src.out→n1.inputFile', 'e2:dir.out→n1.targetPath', `e3:n1.${next.data.output.sourceProperty}→down.in`, 'e4:a.out→b.in'], []],
	);
}
