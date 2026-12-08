// checkFolder 0.2 против 0.1: upgrade и одинаковые деревья требований на подменённой
// fs программы (existsFolder/filesByExt/folders). Вызовов ОС, ffmpeg и сети нет.
// Сверяются pass-through выходы, точные ошибки, порядок обхода, статус и журнал.
// Покрыты = / >=, союз нескольких типов, legacy type, ноль, вложенные подпапки,
// неподходящие дети, неизвестный/смешанный/пустой тип, отсутствующие и несколько папок.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const ROOT = '/gd/Main/Proj/IN';
const READY = `${ROOT}/-ready`;
const OTHER = `${ROOT}/-other`;
const TREE = {
	[READY]: { files: ['a.mp4', 'b.mov', 'cover.jpg', 'note.txt'], folders: ['good', 'bad', 'empty', 'also'] },
	[`${READY}/good`]: { files: ['clip.mp4', 'inside.png'], folders: [] },
	[`${READY}/bad`]: { files: ['clip.mp4'], folders: [] },
	[`${READY}/empty`]: { files: [], folders: [] },
	[`${READY}/also`]: { files: ['still.jpeg'], folders: [] },
	[OTHER]: { files: ['only.mp3'], folders: [] },
};

function fsFake(rec, tree = TREE) {
	return {
		existsFolder: async (folder) => {
			rec.push(['existsFolder', folder]);
			return Object.prototype.hasOwnProperty.call(tree, folder);
		},
		filesByExt: async (folder, exts, recursive = false) => {
			rec.push(['filesByExt', folder, exts, recursive]);
			const set = new Set(exts.map((ext) => ext.toLowerCase().replace(/^\./, '')));
			return (tree[folder]?.files ?? []).filter((name) => {
				if (set.size === 0) return true;
				const dot = name.lastIndexOf('.');
				return set.has(dot >= 0 ? name.slice(dot + 1).toLowerCase() : '');
			});
		},
		folders: async (folder, recursive = false) => {
			rec.push(['folders', folder, recursive]);
			return [...(tree[folder]?.folders ?? [])];
		},
	};
}

const row = (id, extra = {}) => ({ id, label: id, types: ['video'], op: '>=', count: 1, ...extra });
const oldStatus = (text) => typeof text === 'string' ? text.replace('[check folder]\n', `[${ID}] `) : text;

export default async function checkFolderCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── upgrade 0.1 → 0.2 ────────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		const legacy = { rows: [{ id: 'r1', label: 'Видео', type: 'video', op: '=', count: 2, exposed: true, tooltip: '**два**' }] };
		expectEqual(`${where}: upgrade сохраняет дерево`, v2.upgrade({ folderNameTemplate: '$YYYY', requirements: legacy }, '0.1'), { folderNameTemplate: '$YYYY', requirements: legacy });
		expectEqual(`${where}: upgrade JSON`, v2.upgrade({ requirements: JSON.stringify(legacy) }, '0.1'), { requirements: legacy, folderNameTemplate: '$MM.$DD-$HH.$mm' });
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { folderNameTemplate: '$MM.$DD-$HH.$mm', requirements: { rows: [] } });
		expectEqual(`${where}: upgrade битого значения`, v2.upgrade({ requirements: 'не JSON' }, '0.1').requirements, { rows: [] });
		const fresh = { requirements: { rows: [{ id: 'new' }] } };
		expectEqual(`${where}: upgrade чужой линии`, v2.upgrade(fresh, '0.2'), fresh);
	}

	// ── Описание ──────────────────────────────────────────────────────────────
	expectEqual(`${where}: id как у 0.1`, [...v2.node.inputs.map((p) => p.id), ...v2.node.fields.map((f) => f.id)], ['inputFolder', 'folderNameTemplate', 'requirements']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: requirements — объект окна`, [props.get('requirements')?.controlType, props.get('requirements')?.controlProps.value, props.get('requirements')?.required], ['pluginWindow', { rows: [] }, true]);
	expectEqual(`${where}: all → accepted`, [props.get('inputFolder')?.acceptedTypes, ui.data.output?.sourceProperty, props.get('inputFolder')?.outputType], [['all'], 'inputFolder', 'accepted']);
	const { transferEdges } = await t.loadTs('src/NODE_WIN/utils/upgradeNode.ts', `${ID}-case-upgradeNode`);
	const oldNode = { id: 'n1', data: { ...ui.data, output: { sourceProperty: 'inputFolder' } } };
	const nextNode = { id: 'n1', data: { ...ui.data, output: { sourceProperty: 'inputFolder' } } };
	const edge = { id: 'folders-link', source: 'source', target: 'n1', targetHandle: 'inputFolder' };
	const moved = transferEdges(oldNode, nextNode, [edge], () => 'folders');
	expectEqual(`${where}: связь folders сохраняется`, [moved.edges.length, moved.dropped.length], [1, 0]);
	notes.push(`${where}: вход all и выход accepted повторяют 0.1; связь folders сохраняется, requirements required`);
	const windowSettings = await t.loadTs('plugins-dev/checkFolder/settings.ts', `${ID}-case-settings`);
	const { availableFileTypes } = windowSettings;
	expectEqual(`${where}: окно получает проектные и сохранённые типы`, availableFileTypes({ video: ['mp4'], audio: ['mp3'] }, [
		{ id: 'a', types: ['legacy'], op: '>=', count: 1, children: [{ id: 'b', types: ['folder', 'special'], op: '>=', count: 1 }] },
	]), ['video', 'audio', 'legacy', 'special']);

	// ── Операции прежнего FolderRequirementsProperty на чистом дереве ────────
	const legacyRow = { id: 'legacy', label: 'Видео', type: 'video', op: '=', count: 2, exposed: true, tooltip: '**два**' };
	const multi = windowSettings.withRequirementTypes(legacyRow, ['image', 'video', 'image']);
	expectEqual(`${where}: окно мультитипы и legacy type`, [multi.types, multi.type, multi.label, multi.tooltip, multi.exposed], [['image', 'video'], undefined, 'Видео', '**два**', true]);
	const toFolder = windowSettings.toggleRequirementFolder(multi, [], ['video', 'audio']);
	expectEqual(`${where}: окно file → folder`, [toFolder.row.types, toFolder.lastFileTypes, toFolder.row.label], [['folder'], ['image', 'video'], 'Видео']);
	const withChildren = { ...toFolder.row, children: [{ id: 'child', types: ['image'], op: '>=', count: 1 }] };
	const toFile = windowSettings.toggleRequirementFolder(withChildren, toFolder.lastFileTypes, ['video', 'audio']);
	expectEqual(`${where}: окно folder → file удаляет скрытых детей`, [toFile.row.types, toFile.row.children], [['image', 'video'], undefined]);
	const zero = windowSettings.setRequirementCount({ ...multi, op: '=' }, 0);
	expectEqual(`${where}: окно count 0 закрепляет >=`, [zero.count, zero.op, windowSettings.toggleRequirementOp(zero).op], [0, '>=', '>=']);
	expectEqual(`${where}: окно count нормализуется`, windowSettings.setRequirementCount(multi, -4.8).count, 0);
	expectEqual(`${where}: окно = / >=`, windowSettings.toggleRequirementOp({ ...multi, count: 2, op: '>=' }).op, '=');
	const deepRows = [{ id: 'root', types: ['folder'], op: '>=', count: 1, children: [{ id: 'level2', types: ['folder'], op: '>=', count: 1, children: [{ id: 'level3', types: ['folder'], op: '>=', count: 1, children: [{ id: 'target', types: ['video'], op: '>=', count: 1 }, { id: 'keep', types: ['image'], op: '>=', count: 1 }] }] }] }];
	const afterDeepDelete = windowSettings.deleteRequirement(deepRows, 'target');
	expectEqual(`${where}: окно удаление на любой вложенности`, [afterDeepDelete[0].children[0].children[0].children.map((item) => item.id), deepRows[0].children[0].children[0].children.length], [['keep'], 2]);

	// Production window.js: имя, Markdown, типы, вложенность и count на моке host. Галочки строки
	// «на сайте» нет: сайт показывает все строки, флаг `exposed` старых графов не читается.
	{
		const reactModule = await import('react');
		const jsxRuntime = await import('react/jsx-runtime');
		const { renderToStaticMarkup } = await import('react-dom/server');
		const React = reactModule.default ?? reactModule;
		const previousHost = globalThis.__ffwHost;
		globalThis.__ffwHost = { React, jsxRuntime };
		const unavailable = {
			frame: async () => null, inputUrl: async () => null, probe: async () => null, fonts: async () => [],
			media: { pick: async () => [], resolve: async () => null, url: async () => null, audio: async () => null },
			fileKinds: async () => ({ customKind: ['abc'] }), hardware: async () => null,
			fontFiles: { load: async () => null, ensureInProject: async () => null, stashInProject: async () => false },
			temp: { writeText: async () => null, remove: async () => {} },
			presets: { list: async () => [], read: async () => null, write: async () => false, remove: async () => false },
		};
		try {
			const production = await import(pathToFileURL(path.join(v2.dir, 'window.js')).href + `?case=${Date.now()}`);
			let writes = 0;
			const html = renderToStaticMarkup(React.createElement(production.default, { value: { rows: deepRows }, onChange: () => { writes++; }, inputs: [], host: unavailable, lang: 'ru' }));
			expectEqual(`${where}: production requirements-окно монтируется`, [html.includes('Markdown'), html.includes('на сайте'), html.includes('подпапка'), html.includes('требование'), writes], [true, false, true, true, 0]);
			const markdownHtml = renderToStaticMarkup(React.createElement(production.default, { value: { rows: [legacyRow] }, onChange: () => {}, inputs: [], host: unavailable, lang: 'ru' }));
			expectEqual(`${where}: production Markdown tooltip`, [markdownHtml.includes('<strong>два</strong>'), markdownHtml.includes('Видео'), markdownHtml.includes('на сайте'), markdownHtml.includes('aria-label="Типы файлов"'), markdownHtml.includes('выбрать типы')], [true, true, false, true, false]);
		} finally {
			if (previousHost === undefined) delete globalThis.__ffwHost; else globalThis.__ffwHost = previousHost;
		}
		const windowCode = await fs.readFile(path.join(v2.dir, 'window.js'), 'utf8');
		expectEqual(`${where}: production requirements-окно без commands/сторов/src`, /commands\.|useProcessingStatus_store|typeOfFile_store|src\/NODE_WIN|@\/Utils/.test(windowCode), false);
	}
	notes.push(`${where}: window helpers и production mount — имя/Markdown/без «на сайте»/типы полем с метками/мультитипы/folder-file/count/глубокое удаление`);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, ID);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка пропущена`);
		return;
	}

	async function both({ folders = [READY], requirements, typeOfFile } = {}) {
		const description = harness.machineDescription(typeOfFile ? { typeOfFile } : {});
		const params = { folderNameTemplate: '$MM.$DD-$HH.$mm', requirements };
		const rec1 = [];
		const host1 = harness.machineHost({ fs: fsFake(rec1) });
		let output1 = null;
		let error1 = null;
		try {
			output1 = await v1({ id: 'n1', ...structuredClone(params), import: { inputFolder: folders } }, description, host1.pluginCtx);
		} catch (error) {
			error1 = error instanceof Error ? error.message : String(error);
		}

		const rec2 = [];
		const result = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { id: 'n1', ...v2.upgrade(structuredClone(params), '0.1'), import: { inputFolder: folders } },
			description,
			fs: fsFake(rec2),
		});
		return {
			v1: { output: output1, error: error1, fs: rec1, status: host1.calls.statusbar.map(oldStatus), log: host1.calls.log },
			v2: { output: result.output, error: result.error, fs: rec2, status: result.calls.statusbar, log: result.calls.log },
		};
	}

	const nested = row('подпапки', { types: ['folder'], count: 2, children: [row('картинка', { types: ['image'], op: '>=', count: 1 })] });
	const scenarios = [
		['два видео >= 2', { requirements: { rows: [row('видео', { count: 2 })] } }],
		['союз video|image >= 3', { requirements: { rows: [row('медиа', { types: ['image', 'video', 'video'], count: 3 })] } }],
		['legacy type и точное = 2', { requirements: { rows: [{ id: 'old', label: 'Старое видео', type: 'video', op: '=', count: 2 }] } }],
		['недостаток файлов', { requirements: { rows: [row('видео', { op: '=', count: 3 })] } }],
		['необязательный звук, 0 >= 0', { requirements: { rows: [row('звук', { types: ['audio'], count: 0 })] } }],
		['две подходящие вложенные папки', { requirements: { rows: [nested] } }],
		['подходящих подпапок меньше', { requirements: { rows: [{ ...nested, count: 3 }] } }],
		['подпапки без детей', { requirements: { rows: [row('подпапки', { types: ['folder'], op: '=', count: 4 })] } }],
		['отсутствующая папка', { folders: [`${ROOT}/-missing`], requirements: { rows: [row('видео')] } }],
		['две папки, ошибки собираются', { folders: [READY, OTHER], requirements: { rows: [row('видео', { op: '=', count: 2 }), row('звук', { types: ['audio'], op: '=', count: 1 })] } }],
		['нет входа', { folders: [], requirements: { rows: [row('видео')] } }],
		['нет требований', { requirements: { rows: [] } }],
		['не задан тип', { requirements: { rows: [{ id: 'r0', label: 'Пустое', op: '>=', count: 1 }] } }],
		['смешаны папка и файл', { requirements: { rows: [row('смесь', { types: ['folder', 'video'] })] } }],
		['неизвестный тип проекта', { requirements: { rows: [row('странное', { types: ['customKind'] })] } }],
		['пустой список расширений типа', { requirements: { rows: [row('пустой словарь', { types: ['emptyKind'] })] }, typeOfFile: { ...harness.machineDescription().typeOfFile, emptyKind: [] } }],
	];
	let compared = 0;
	for (const [name, options] of scenarios) {
		const result = await both(options);
		expectEqual(`${where} ↔ 0.1: ${name}`, result.v2, result.v1);
		compared++;
	}

	// Опорный успех и опорная ошибка — текст не заменён общим «проверка не прошла».
	{
		const success = await both({ requirements: { rows: [nested] } });
		expectEqual(`${where}: опорный pass-through`, [success.v2.output, success.v2.error], [[READY], null]);
		expectEqual(`${where}: опорный журнал`, success.v2.log, [['info', `[${ID}] Состав папки сошёлся: -ready`]]);
		const failure = await both({ requirements: { rows: [row('Видео', { op: '=', count: 3 })] } });
		expectEqual(`${where}: опорная ошибка`, failure.v2.error, `[${ID}] Папка укомплектована не полностью:\n• -ready: файлов «Видео (video)» — 2, нужно = 3`);
	}
	notes.push(`${where}: выходы/ошибки/обход fs совпали с 0.1 — ${compared} сценариев`);
}
