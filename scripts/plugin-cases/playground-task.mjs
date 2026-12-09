// Задача «Плейграунда» на машине (openspec/changes/add-playground-machine-steps, задачи 2.1–2.4):
// разбор нагрузки и вида задачи, проверка набора, шаги по порядку на настоящих сборках
// fileInfo@0.2 → txt2string@0.2 (ядро runPluginContract, подменённый ctx программы), заливка
// только шага с upload, отчёты шагов, остановка цепочки на ошибке, поле учётки сервиса.

import * as harness from './_harness.mjs';

const PAYLOAD = (over = {}) => ({
	schemaVersion: 1,
	kind: 'playground',
	run: { runId: 'run-1', mode: 'debug', folderPath: 'Сценарий/run', stamp: 'run' },
	fileKinds: harness.TYPE_OF_FILE,
	steps: [
		{
			nodeId: 'n1',
			plugin: 'fileInfo',
			line: '0.2',
			params: { extract: 'frameFormat' },
			inputs: { inputFile: [{ kind: 'file', fileId: 'f1', s3Key: 'k', name: 'a.mp4', folderPath: 'Сценарий', sizeBytes: 1 }] },
			upload: false,
		},
		{ nodeId: 'n2', plugin: 'txt2string', line: '0.2', params: { text: '' }, inputs: { textedit: [{ kind: 'step', nodeId: 'n1' }] }, upload: true },
	],
	...over,
});

export default async function playgroundTaskCase(t) {
	const { expectEqual, notes } = t;
	const pg = await t.loadTs('src/PROCESSING/remoteWorker/playgroundTask.ts', 'playground-task');
	const core = await t.loadTs('src/PROCESSING/runPluginV2.ts', 'playground-task-runPluginV2');

	// ── 2.1 Вид задачи и нагрузка ─────────────────────────────────────────────
	expectEqual('playground: задача без kind — конвейер', pg.taskKindOf({ mainSearch: {} }), { kind: 'pipeline' });
	expectEqual('playground: kind playground', pg.taskKindOf({ kind: 'playground' }), { kind: 'playground' });
	expectEqual('playground: чужой вид — ошибка', pg.taskKindOf({ kind: 'x' }), { error: 'неизвестный вид задачи: x' });
	expectEqual('playground: нагрузка разбирается', pg.parsePlaygroundPayload(PAYLOAD()).ok, true);
	expectEqual('playground: версия нагрузки новее программы', pg.parsePlaygroundPayload(PAYLOAD({ schemaVersion: 2 })).ok, false);
	const backwards = PAYLOAD();
	backwards.steps = [backwards.steps[1], backwards.steps[0]];
	expectEqual('playground: вход от шага ниже — отказ', /нет выше/.test(pg.parsePlaygroundPayload(backwards).error ?? ''), true);

	const fileInfo = await harness.loadV2(t, 'fileInfo', '0.2');
	const txt2string = await harness.loadV2(t, 'txt2string', '0.2');
	if (!fileInfo || !txt2string) {
		notes.push('playground-task: fileInfo@0.2 / txt2string@0.2 не собраны — шаги не проверены');
		return;
	}
	const builds = { fileInfo, txt2string };

	/** Зависимости с подменённым ctx программы: fs в памяти, ffprobe — подмена. */
	const depsOf = (opts = {}) => {
		const host = harness.machineHost({
			files: { '/mirror/p/Сценарий/a.mp4': 'video' },
			probe: () => ({ hasVideo: true, hasAudio: false, width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080, durationInSeconds: 5, fps: 25 }),
		});
		const reports = [];
		const ran = [];
		const deps = {
			runFolder: '/mirror/p/Сценарий/run',
			tmpFolder: '/tmp/ffw-playground/task',
			signal: new AbortController().signal,
			log: () => {},
			resolve: async (plugin, line, set) => opts.resolve?.(plugin, line, set) ?? { key: `${plugin}@${line}.3`, source: 'current', setNumber: set },
			load: async (_res, step) => {
				const b = builds[step.plugin];
				return { node: opts.node?.(step) ?? b.node, run: opts.run?.(step) ?? b.run, poll: b.poll };
			},
			fileLocal: async (ref) => `/mirror/p/${ref.folderPath}/${ref.name}`,
			runStep: async ({ step, loaded, inputs, outputDir }) => {
				ran.push(step.nodeId);
				return core.runPluginContractOutputs({ node: loaded.node, run: loaded.run, poll: loaded.poll, pluginCtx: { ...host.pluginCtx, stepId: step.nodeId }, runId: 'worker', inputs, params: step.params, description: { typeOfFile: harness.TYPE_OF_FILE }, outputDir });
			},
			isFile: (p) => host.pluginCtx.fs.existsFile(p),
			copyFile: (from, to) => host.pluginCtx.fs.copy(from, to),
			writeText: async (p, text) => {
				await host.pluginCtx.fs.write(p, text);
			},
			report: (nodeId, status, message) => reports.push([nodeId, status, ...(message ? [message] : [])]),
		};
		return { deps, host, reports, ran };
	};

	// ── 2.3–2.4 Два шага по порядку: заливка только у шага с upload, отчёты по nodeId ──
	{
		const { deps, host, reports, ran } = depsOf();
		const outcome = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, 7, deps);
		expectEqual('playground: цепочка fileInfo → txt2string', [outcome.status, ran], ['done', ['n1', 'n2']]);
		expectEqual('playground: outFilesByNode — только шаг с upload', outcome.byNode, [{ nodeId: 'n2', path: '/mirror/p/Сценарий/run/n2.txt' }]);
		expectEqual('playground: текстовый выход — файлом в папке запуска', host.files.get('/mirror/p/Сценарий/run/n2.txt'), 'horizontal');
		expectEqual('playground: отчёты шагов', reports, [['n1', 'running'], ['n1', 'done'], ['n2', 'running'], ['n2', 'done']]);
	}

	// ── 2.2 Набор: линия не из набора задачи — ошибка до шагов ──────────────────
	{
		const { deps, ran } = depsOf({ resolve: (plugin, line) => ({ key: `${plugin}@${line}.1`, source: 'starter', setNumber: null }) });
		const outcome = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, 7, deps);
		expectEqual('playground: стартовая сборка вместо набора — ошибка', [outcome.status, /в наборе 7 нет fileInfo 0\.2/.test(outcome.error ?? ''), ran], ['error', true, []]);
		const other = depsOf({ resolve: (plugin, line) => ({ key: `${plugin}@${line}.2`, source: 'current', setNumber: 6 }) });
		const out2 = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, 7, other.deps);
		expectEqual('playground: текущий другого набора — ошибка', [out2.status, other.ran], ['error', []]);
		const missing = depsOf({
			resolve: (plugin) => {
				if (plugin === 'txt2string') throw new Error('нет такой линии');
				return { key: 'fileInfo@0.2.3', source: 'pinned', setNumber: 7 };
			},
		});
		const out3 = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, 7, missing.deps);
		expectEqual('playground: линии нет — ошибка «в наборе N нет …» без шагов', [out3.status, /в наборе 7 нет txt2string 0\.2/.test(out3.error ?? ''), missing.ran], ['error', true, []]);
		const noSet = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, null, depsOf().deps);
		expectEqual('playground: задача без набора — ошибка', noSet.status, 'error');
	}

	// ── 2.4 Ошибка шага останавливает цепочку; services исполняются после гейта runTask ──
	{
		const { deps, reports, ran } = depsOf({
			run: (step) => (step.nodeId === 'n1' ? async () => { throw new Error('ffmpeg exited with code 1'); } : undefined),
		});
		const outcome = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, 7, deps);
		expectEqual('playground: упал первый шаг — второй не запускается', [outcome.status, ran], ['error', ['n1']]);
		expectEqual('playground: текст ошибки плагина — в сдаче и в отчёте шага', [/ffmpeg exited with code 1/.test(outcome.error ?? ''), reports.at(-1)], [true, ['n1', 'error', 'ffmpeg exited with code 1']]);

		const withService = depsOf({
			node: (step) => (step.nodeId === 'n2' ? { ...txt2string.node, fields: [...txt2string.node.fields, { id: 'account', kind: 'select', optionsFrom: 'services:heygen', label: 'A' }] } : undefined),
		});
		const out2 = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, 7, withService.deps);
		expectEqual('playground: поле services:<слаг> больше не запрещено ядром', [out2.status, withService.ran], ['done', ['n1', 'n2']]);
	}

	// ── Шаг с upload и файловым выходом: ctx.output кладёт файл прямо в папку запуска ──
	{
		const { deps, host } = depsOf({
			run: (step) =>
				step.nodeId === 'n2'
					? async ({ inputs }, ctx) => {
							const out = await ctx.output({ ext: 'mp4', from: '/mirror/p/Сценарий/a.mp4' });
							await ctx.files.writeText(out, `видео из ${inputs.textedit[0]}`);
							return { text: [out] };
						}
					: undefined,
		});
		const outcome = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, 7, deps);
		expectEqual('playground: файл ctx.output — в папке запуска, без копии', outcome.byNode, [{ nodeId: 'n2', path: '/mirror/p/Сценарий/run/n2_a.mp4' }]);
		expectEqual('playground: файл выхода записан', host.files.get('/mirror/p/Сценарий/run/n2_a.mp4'), 'видео из horizontal');
	}

	// Нода сервиса может отдать больше одного выхода: на заливку идут оба, связь читает первый.
	{
		const multi = depsOf({
			node: (step) => step.nodeId === 'n2' ? { ...txt2string.node, outputs: [...txt2string.node.outputs, { id: 'subtitles', type: 'file', label: 'SRT' }] } : undefined,
			run: (step) => step.nodeId === 'n2' ? async () => ({ text: ['horizontal'], subtitles: ['1\n00:00:00,000 --> 00:00:01,000\nТест'] }) : undefined,
		});
		const outcome = await pg.executePlaygroundTask(pg.parsePlaygroundPayload(PAYLOAD()).payload, 7, multi.deps);
		expectEqual('playground: все выходы ноды залиты', outcome.byNode, [
			{ nodeId: 'n2', path: '/mirror/p/Сценарий/run/n2.txt' },
			{ nodeId: 'n2', path: '/mirror/p/Сценарий/run/n2_2.txt' },
		]);
		expectEqual('playground: содержимое второго выхода не потеряно', multi.host.files.get('/mirror/p/Сценарий/run/n2_2.txt'), '1\n00:00:00,000 --> 00:00:01,000\nТест');
	}

	notes.push('playground-task: вид задачи, нагрузка, набор (pinned/current задачи), fileInfo → txt2string, заливка по upload, отчёты, ошибка шага, services');
}
