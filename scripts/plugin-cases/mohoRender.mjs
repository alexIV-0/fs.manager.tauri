// mohoRender 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 5, задача 10.1).
//
// Нода только машинная: v1 — бандл distr-plugins/mohoRender@0.1 на harness.machineHost,
// v2 — шаг целиком (harness.machineRun). Moho CLI подменён (локальный mohoWorld — в harness
// его нет): exec записывает [exe, args], «рендерит» — отмечает созданный выход
// (fs.existsFile смотрит в него) или, для кадров, раскладывает имена кадров, которые отдаёт
// fs.filesByExt. Сверяются выходы, exec-аргументы целиком (-output, -format, -options…),
// журнал, статус (тег 0.2 — id плагина, нормализуется; статус ошибки без приставки — как есть)
// и ошибки. Случайная часть имени — harness.maskRandom.
//
// Входы: все 9 форматов, путь Moho массивом/строкой/без настройки (запасной Moho 14),
// «Куда сохранить» пусто/части/связь, несколько проектов, Moho упал, выход не появился,
// пустой вход. upgrade — формат и части пути; тип выхода — typeByExtension, как у 0.1.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';
const FALLBACK_EXE = 'C:\\Program Files\\Moho 14\\Moho.exe';

/** Мир Moho CLI: exec + fs.existsFile/filesByExt поверх результатов его «рендера». */
function mohoWorld(rec, { exitCode = 0, noOutput = false } = {}) {
	return {
		machine: {
			exec: async (exe, args) => {
				rec.exec.push([exe, args]);
				if (exitCode !== 0) return { exit_code: exitCode, stdout: '', stderr: 'bad render' };
				const out = args[args.indexOf('-output') + 1];
				if (!noOutput) {
					if (out.includes('%04d')) {
						// Два кадра вместо последовательности; имена — как у настоящего рендера.
						rec.frames = [1, 2].map((n) => path.basename(out.replace('%04d', String(n).padStart(4, '0'))));
					} else {
						rec.created.push(out);
					}
				}
				return { exit_code: 0, stdout: 'Frame 1 (1/2)\nFrame 2 (2/2)\n', stderr: '' };
			},
		},
		fs: {
			existsFile: async (p) => rec.created.includes(p),
			filesByExt: async (_folder, exts) => (rec.frames ?? []).filter((name) => name.toLowerCase().endsWith(`.${exts[0]}`)),
		},
	};
}
const newRec = () => ({ exec: [], created: [], frames: null });

const FORMATS = [
	'MP4 (MPEG4-AAC)',
	'MOV (ProRes alpha-ALAC)',
	'MOV (PNG alpha-PCM)',
	'AVI (PNG alpha-PCM)',
	'AVI (MJPEG-PCM)',
	'JPEG',
	'PNG',
	'TGA',
	'BMP',
];

export default async function mohoRenderCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const { maskRandom } = harness;
	const mask = (v) => {
		if (typeof v === 'string') return maskRandom(v);
		if (Array.isArray(v)) return v.map(mask);
		if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x)]));
		return v;
	};

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.1 → 0.2 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { targetPath: [], otputFormat: 'MP4 (MPEG4-AAC)' });
		expectEqual(`${where}: upgrade значений`, v2.upgrade({ targetPath: ['out'], otputFormat: 'PNG' }, '0.1'), { targetPath: ['out'], otputFormat: 'PNG' });
		expectEqual(`${where}: upgrade незнакомого формата`, v2.upgrade({ otputFormat: 'WEBM' }, '0.1').otputFormat, 'MP4 (MPEG4-AAC)');
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ otputFormat: 'PNG' }, '0.2'), { otputFormat: 'PNG' });
	}

	// ── 2. Нода в NODE_WIN и манифест ───────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: id как у 0.1 (с «otputFormat»)`, ui.data.properties.map((p) => p.id), ['inputFile', 'targetPath', 'otputFormat']);
	expectEqual(`${where}: выход — typeByExtension от формата, как 0.1`, [ui.data.output?.sourceProperty, props.get('otputFormat')?.outputType], ['otputFormat', 'typeByExtension']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	const manifest = JSON.parse(await fs.readFile(path.join(v2.dir, 'plugin.json'), 'utf8'));
	expectEqual(`${where}: платформы и стоимость`, [manifest.platforms, manifest.cost, manifest.costUnit], [['mac', 'win'], '0', 'run']);

	// ── 3. v2 против v1 на одних входах ──────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'mohoRenderFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}

	async function both({ files = ['orig.moho'], moho = ['/apps/Moho'], link, ...opts }) {
		const description = harness.machineDescription({ ...(moho !== null ? { programmPath: { moho } } : {}) });
		const { noOutput, exitCode, ...fields } = opts;
		const execObj = {
			targetPath: [],
			otputFormat: 'MP4 (MPEG4-AAC)',
			...fields,
			import: { inputFile: files.map((f) => `${IN}/${f}`), ...(link ? { targetPath: [link] } : {}) },
		};

		const rec1 = newRec();
		const old = harness.machineHost({ ...mohoWorld(rec1, opts) });
		let out1 = null;
		let err1 = null;
		try {
			out1 = await v1(structuredClone(execObj), description, old.pluginCtx);
		} catch (e) {
			err1 = e instanceof Error ? e.message : String(e);
		}

		const rec2 = newRec();
		const r = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: structuredClone(execObj), description, ...mohoWorld(rec2, opts) });
		return {
			v1: mask({ output: out1, error: err1, exec: rec1.exec, log: old.calls.log, status: old.calls.statusbar.map((s) => s.replace('[Moho Render]', `[${ID}]`)) }),
			v2: mask({ output: r.output, error: r.error, exec: rec2.exec, log: r.calls.log, status: r.calls.statusbar }),
		};
	}

	let compared = 0;
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};

	const r1 = await check('MP4 по умолчанию', {});
	expectEqual(`${where}: опорный выход`, r1.v2.output, [`${WORK}/clip (***).mp4`]);
	expectEqual(`${where}: опорный exec`, r1.v2.exec, [
		[
			'/apps/Moho',
			['-render', `${IN}/orig.moho`, '-output', `${WORK}/clip (***).mp4`, '-format', 'MP4', '-options', 'MP4 (MPEG4-AAC)', '-multithread', 'yes', '-verbose'],
		],
	]);
	for (const format of FORMATS.slice(1)) await check(`формат ${format}`, { otputFormat: format });
	await check('путь: части', { targetPath: ['out', '$clearName'] });
	await check('путь: связь', { link: '/links/dir' });
	await check('путь: части со связью, кадры', { targetPath: ['out', '$clearName'], link: '/links/dir', otputFormat: 'PNG' });
	await check('путь Moho строкой — запасной, как 0.1', { moho: '/apps/Moho' });
	await check('без programmPath — запасной Moho 14', { moho: null });
	expectEqual(`${where}: запасной exe — Moho 14`, (await both({ moho: null })).v2.exec[0][0], FALLBACK_EXE);
	await check('несколько проектов', { files: ['orig.moho', 'second.moho'] });
	await check('Moho упал — код и stderr', { exitCode: 2 });
	await check('выход не появился', { noOutput: true });
	await check('пустой вход', { files: [] });

	notes.push(`${where}: сверено с 0.1 — ${compared} пар (9 форматов × пути × путь Moho × сбои); exec-аргументы и журнал совпадают`);
	notes.push(`${where}: отличия от 0.1 — тег статуса [${ID}]; platforms mac/win; вход — любой файл; abs/relative первая часть пути — как есть (общая поправка ctx.output)`);
}
