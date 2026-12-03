// mohoProject 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 5, задача 10.1).
//
// Нода только машинная: v1 — бандл distr-plugins/mohoProject@0.1 на harness.machineHost,
// v2 — шаг целиком (harness.machineRun). Moho подменён: exec записывает вызов и «делает»
// работу (уносит аудио, сохраняет новый проект) в состоянии случая; fs.filesByExt читает это
// состояние (локальный помощник mohoWorld — в harness filesByExt нет). fs.write только
// записывает вызовы: так сверяются и путь, и ТЕКСТ script.lua у обеих линий.
// Сверяются выходы, exec-вызовы, script.lua, журнал, статус (тег 0.2 — id плагина,
// нормализуется) и ошибки. Путь Moho — description.programmPath.moho (массив, строка,
// пустая строка, нет ключа — как читает 0.1).

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const DIR = '/gd/Main/Proj/work/moho1';
const INPUT = `${DIR}/orig.moho`;

/**
 * Мир Moho для одного прогона: состояние папки (аудио и проекты), filesByExt по нему,
 * exec — запись вызова + работа Moho (аудио уходит, появляется orig_newN.moho).
 * twoPass — аудио уходит по одному за запуск (цикл while по 0.1).
 */
function mohoWorld(rec, { audio = ['voice.mp3'], exitCode = 0, twoPass = false } = {}) {
	const state = { audio: [...audio], projects: ['orig.moho'] };
	return {
		fs: {
			filesByExt: async (folder, exts) => {
				rec.fbe.push([folder, exts]);
				return exts.includes('moho') ? [...state.projects] : [...state.audio];
			},
			write: async (p, text) => {
				rec.writes.push([p, String(text)]);
				return { success: true };
			},
		},
		machine: {
			exec: async (exe, args) => {
				rec.exec.push([exe, args]);
				if (exitCode !== 0) return { exit_code: exitCode, stdout: '', stderr: 'bad moho' };
				state.audio = twoPass ? state.audio.slice(1) : [];
				state.projects.push(`orig_new${rec.exec.length}.moho`);
				return { exit_code: 0, stdout: '', stderr: '' };
			},
		},
	};
}

const newRec = () => ({ exec: [], writes: [], fbe: [] });

export default async function mohoProjectCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade: полей нет, настройки проходят как есть ──────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), {});
		expectEqual(`${where}: upgrade как есть`, v2.upgrade({ x: 1 }, '0.1'), { x: 1 });
	}

	// ── 2. Нода в NODE_WIN и манифест ───────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: свойства — только вход, как 0.1`, ui.data.properties.map((p) => p.id), ['inputFile']);
	expectEqual(`${where}: выход — тип по входу, как 0.1`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'accepted']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	const manifest = JSON.parse(await fs.readFile(path.join(v2.dir, 'plugin.json'), 'utf8'));
	expectEqual(`${where}: платформы и стоимость`, [manifest.platforms, manifest.cost, manifest.costUnit], [['mac', 'win'], '0', 'run']);

	// ── 3. v2 против v1 на одних входах ──────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'mohoProjectFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}

	async function both({ input = [INPUT], moho = ['/apps/Moho'], ...opts }) {
		const description = harness.machineDescription({ ...(moho !== null ? { programmPath: { moho } } : {}) });
		const execObj = { import: { inputFile: input } };

		const rec1 = newRec();
		const w1 = mohoWorld(rec1, opts);
		const old = harness.machineHost({ files: { [INPUT]: 'm' }, ...w1 });
		let out1 = null;
		let err1 = null;
		try {
			out1 = await v1(execObj, description, old.pluginCtx);
		} catch (e) {
			err1 = e instanceof Error ? e.message : String(e);
		}

		const rec2 = newRec();
		const w2 = mohoWorld(rec2, opts);
		const r = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj, description, files: { [INPUT]: 'm' }, ...w2 });
		return {
			v1: { output: out1, error: err1, exec: rec1.exec, writes: rec1.writes, log: old.calls.log, status: old.calls.statusbar.map((s) => s.replace('[Moho Project]', `[${ID}]`)) },
			v2: { output: r.output, error: r.error, exec: rec2.exec, writes: rec2.writes, log: r.calls.log, status: r.calls.statusbar },
		};
	}

	let compared = 0;
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};

	const r1 = await check('один аудиофайл', {});
	expectEqual(`${where}: опорный выход — только новый проект`, r1.v2.output, [`${DIR}/orig_new1.moho`]);
	expectEqual(`${where}: опорный exec`, r1.v2.exec, [[ '/apps/Moho', [`${DIR}/script.lua`] ]]);
	expectEqual(`${where}: script.lua с путём проекта`, r1.v2.writes[0][1].includes(`moho:FileOpen(file_path)`) && r1.v2.writes[0][1].includes(INPUT), true);
	await check('два аудио за два запуска Moho', { audio: ['voice.mp3', 'voice2.wav'], twoPass: true });
	await check('аудио нет — Moho не зовём', { audio: [] });
	await check('путь Moho строкой', { moho: '/apps/Moho' });
	await check('пустой путь Moho — ошибка', { moho: '' });
	await check('без programmPath — как 0.1 (exec «undefined»)', { moho: null });
	await check('Moho упал — код и stderr в ошибке', { exitCode: 1 });
	await check('пустой вход', { input: [] });

	notes.push(`${where}: сверено с 0.1 — ${compared} пар (аудио × форма пути Moho × сбой Moho); exec, script.lua, журнал совпадают`);
	notes.push(`${where}: отличия от 0.1 — тег статуса [${ID}]; platforms mac/win; вход принимает любой файл (moho входит в file)`);
}
