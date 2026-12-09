// mergeToArray 0.2 против 0.1 (move-plugins-to-v2, волна 1).
//
// Путь старого графа целиком: нода 0.1 из distr-plugins/mergeToArray@0.1/ui.json (копии «+» —
// `dynLink_…`, вид файлов — в «+») → кнопка «Обновить» (чистая часть, src/NODE_WIN/utils/
// upgradeNode.ts: upgrade, копии под «+» повторяемого входа, перенос связей) → execObj, как его
// собирает очередь (getNeededPropsFromNode) → шаг на машине (harness.machineRun). Выход — как у
// бандла 0.1 на тех же входах. Плюс upgrade отдельно и тот же run.js на SiteContext.
//
// Отличия от 0.1 (шапка plugins-dev/mergeToArray/run.ts): вид файлов — в поле «fileTypes»
// (переводит upgrade); копии принимают типы входа, а не любой — связь чужого типа снимается.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

export default async function mergeToArrayCase(t) {
	const { root, distr, fail, notes, expectEqual, loadTs, exists, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade (node.js) — перевод с 0.1');

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	expectEqual(`${where}: upgrade addLink → fileTypes`, v2.upgrade({ addLink: ['video'] }, '0.1'), { fileTypes: ['video'] });
	expectEqual(`${where}: upgrade строки`, v2.upgrade({ addLink: 'audio', dynTextEdit_x: 'a' }, '0.1'), { dynTextEdit_x: 'a', fileTypes: ['audio'] });
	expectEqual(`${where}: upgrade пустого`, v2.upgrade({ addLink: [] }, '0.1'), { fileTypes: [] });
	expectEqual(`${where}: upgrade без «+»`, v2.upgrade({}, '0.1'), { fileTypes: [] });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ fileTypes: ['image'] }, '0.2'), { fileTypes: ['image'] });

	// ── Кнопка «Обновить» на ноде 0.1 и шаг на машине против бандла 0.1 ──────────
	const uiFile = path.join(distr, `${ID}@0.1`, 'ui.json');
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1 || !(await exists(uiFile))) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 и перевод ноды пропущены (исходник — в истории git)`);
	} else {
		const ui = JSON.parse(await fs.readFile(uiFile, 'utf8'));
		const upg = await loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-upgradeNode`);
		const { uiNodeFromDescription } = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-pluginNodeV2`);
		const { getNeededPropsFromNode } = await loadTs('src/PROCESSING/utils/getNeededPropsFromNode.ts', `${ID}-neededProps`);

		const v2ui = uiNodeFromDescription(v2.node);
		const def = { id: `${ID}@${LINE}`, type: v2ui.type, width: v2ui.width, height: v2ui.height, data: v2ui.data, pluginId: ID, pluginVersion: LINE };
		const portTypes = v2ui.data.properties.find((p) => p.id === 'inputFile').acceptedTypes;

		/** Нода 0.1, как её хранит граф: ui.json + своя копия «Музыка» (по желанию) и вид в «+». */
		const oldNode = (kinds, extraCopy) => {
			const props = structuredClone(ui.data.properties);
			const add = props.find((p) => p.id === 'addLink');
			add.controlProps.value = kinds;
			if (extraCopy) {
				props.splice(props.indexOf(add), 0, {
					id: 'dynLink_mus01',
					controlType: 'link',
					controlProps: { label: 'Музыка', tooltip: 'своя подсказка', value: '', editLabel: true },
					isInput: true,
					isOutput: false,
					acceptedTypes: ['all'],
					isDynamic: true,
					outputType: 'accepted',
					required: true,
				});
			}
			return { id: 'n1', type: ui.type, position: { x: 10, y: 20 }, data: { ...structuredClone(ui.data), properties: props, pluginId: ID, pluginVersion: '0.1' } };
		};
		const upgraded = (old) => upg.buildUpgradedNode(old, def, v2.upgrade(upg.paramsOfNode(old), '0.1'), { oldDefaultLabel: ui.data.label });

		// Свойства после перевода: вход, копии 0.1 перед «+», поле вида.
		{
			const next = upgraded(oldNode(['audio'], true));
			const props = next.data.properties;
			expectEqual(`${where}: «Обновить» — свойства по порядку`, props.map((p) => p.id), ['inputFile', 'dynLink_-6O25', 'dynLink_fRFkm', 'dynLink_mus01', 'inputFile__add', 'fileTypes']);
			const copies = props.filter((p) => p.id.startsWith('dynLink_'));
			expectEqual(
				`${where}: «Обновить» — копии как у «+», с типами входа`,
				copies.map((p) => [p.controlProps.label, p.controlProps.tooltip, p.isDynamic, p.required, p.acceptedTypes]),
				[
					['New Link 1', '', true, true, portTypes],
					['New Link 2', '', true, true, portTypes],
					['Музыка', 'своя подсказка', true, true, portTypes],
				],
			);
			expectEqual(`${where}: «Обновить» — вид файлов`, props.find((p) => p.id === 'fileTypes').controlProps.value, ['audio']);
			expectEqual(`${where}: «Обновить» — тип и линия`, [next.type, next.data.pluginVersion, next.position], [ID, LINE, { x: 10, y: 20 }]);

			// Связи: на копии — остаются (тип входа подходит), чужой тип — снимается, выход — на выход новой ноды.
			const edges = [
				{ id: 'e1', source: 'a', sourceHandle: 'out', target: 'n1', targetHandle: 'dynLink_-6O25' },
				{ id: 'e2', source: 'b', sourceHandle: 'out', target: 'n1', targetHandle: 'dynLink_fRFkm' },
				{ id: 'e3', source: 'c', sourceHandle: 'out', target: 'n1', targetHandle: 'dynLink_mus01' },
				{ id: 'e4', source: 'n1', sourceHandle: 'addLink', target: 'd', targetHandle: 'inputFile' },
				{ id: 'e5', source: 'x', sourceHandle: 'out', target: 'y', targetHandle: 'in' },
			];
			const types = { e1: 'video', e2: 'timecode', e3: 'audio' };
			const { edges: kept, dropped } = upg.transferEdges(oldNode(['audio'], true), next, edges, (e) => types[e.id]);
			expectEqual(
				`${where}: «Обновить» — связи копий`,
				[kept.map((e) => `${e.id}:${e.sourceHandle}→${e.targetHandle}`), dropped.map((d) => `${d.edge.id}:${d.reason}:${d.sourceType ?? ''}`)],
				[['e1:out→dynLink_-6O25', 'e3:out→dynLink_mus01', 'e4:inputFile→inputFile', 'e5:out→in'], ['e2:type:timecode']],
			);
		}

		// Шаг на машине: execObj переведённой ноды (копии лежат по подписи, как у 0.1) против бандла 0.1.
		const imports = [
			{},
			{ 'New Link 1': ['/m/a.mp4', '/m/b.MOV'], 'New Link 2': ['/m/c.mp3', '/m/d.MP4', 'просто текст'] },
			{ 'New Link 1': [], 'New Link 2': ['/m/x.png', '/m/a.mp4'] },
			{ 'New Link 1': ['/m/y.mkv', '/m/y.mkv'], 'New Link 2': ['/m/z.wav'] }, // повтор файла остаётся
			{ 'New Link 1': ['/m/a.mp4'], 'New Link 2': ['/m/s.mp3'], Музыка: ['/m/s.wav', '/m/noext', 'C:\\Видео\\клип.mkv'] },
		];
		const kindsList = [['video'], ['audio'], ['video', 'image'], [], ['nosuchkind']];
		let pairs = 0;
		for (const imported of imports) {
			for (const kinds of kindsList) {
				const extra = 'Музыка' in imported;
				const old = oldNode(kinds, extra);
				// 0.1: execObj — как его собирала очередь: копии по подписи, порядок import — порядок входов.
				const ordered = {};
				for (const p of old.data.properties) if (p.controlType === 'link' && p.controlProps.label in imported) ordered[p.controlProps.label] = imported[p.controlProps.label];
				const host = harness.machineHost();
				let want;
				try {
					want = await v1({ ...getNeededPropsFromNode(old), import: ordered }, harness.machineDescription(), host.pluginCtx);
				} catch (e) {
					want = `ошибка: ${e.message}`;
				}
				const execObj = { ...getNeededPropsFromNode(upgraded(old)), import: ordered };
				const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj });
				expectEqual(`${where}: как 0.1 на ${JSON.stringify(imported)} × ${JSON.stringify(kinds)}`, got.error ?? got.output, want);
				pairs++;
			}
		}
		notes.push(`${where}: сверено с 0.1 через «Обновить» — ${pairs} пар (входы × виды)`);
	}

	// ── Машина: сам вход и копии по порядку, строка статуса ─────────────────────
	{
		const got = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { inputFile: '', 'New Link 1': '', inputFile__add: [], fileTypes: [], import: { inputFile: ['/m/1.mp4'], 'New Link 1': ['/m/2.mp3'] } },
		});
		expectEqual(`${where}: машина, вход и копия`, [got.output, got.calls.statusbar], [['/m/1.mp4', '/m/2.mp3'], ['Main / Proj: [mergeToArray] merge 2']]);
	}

	// ── Тот же run.js на SiteContext ────────────────────────────────────────────
	{
		const { ctx } = await harness.siteCtx(t);
		const out = await v2.run({ inputs: { inputFile: ['/s/a.mp4', '/s/b.png', '/s/c.wav'], 'inputFile#1': ['/s/a.mp4'], 'inputFile#2': ['/s/b.png', '/s/c.wav'] }, params: { fileTypes: ['video', 'audio'] } }, ctx);
		expectEqual(`${where}: сайт, фильтр по видам`, out, { files: ['/s/a.mp4', '/s/c.wav'] });
		expectEqual(`${where}: сайт, без фильтра`, await v2.run({ inputs: { inputFile: ['/s/a.mp4', 'текст'] }, params: { fileTypes: [] } }, ctx), { files: ['/s/a.mp4', 'текст'] });
		expectEqual(`${where}: сайт, пусто`, await v2.run({ inputs: {}, params: {} }, ctx), { files: [] });
	}
}
