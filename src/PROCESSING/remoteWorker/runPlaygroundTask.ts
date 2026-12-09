// Задача «Плейграунда» на машине (openspec/changes/add-playground-machine-steps, design Д1–Д7):
// цепочка шагов плагинов v2 из сценария сайта. Вторая ветка `runTask`: набор плагинов, зеркало
// проекта, аренда, заливка и сдача — общие (taskFrame.ts), а вместо графа программы и
// `processItem` — шаги по порядку через ядро `runPluginContract`.
//
// Файлы — через зеркало проекта задачи (проект «Плейграунд» команды или проект вызывающего):
// входы-файлы скачиваются целиком до шага, выходы шагов с заливкой кладутся в папку запуска
// и уезжают демоном синхронизации, остальные — во временную папку задачи и не покидают машину.

import { commands, unwrap } from '@/Utils/specta';
import { basename, dirname } from '@/Utils/path';
import { ensureLocalStrict } from '@/Utils/storageSeam';
import { getHwCaps } from '@/Utils/hwaccel';
import { execOnLane, ffmpegOnLane, hostServices, invokeHost, pluginMasks, vaultOnTask, type PluginContext } from '@/PluginAPI/host';
import { loadNodeDescriptionAt, loadPluginBuild, loadPluginManifestAt } from '@/PluginAPI/loader';
import { runPluginContractOutputs } from '../runPluginV2';
import { acquirePool, releasePool, resolvePool } from '../ResourcePool';
import { RUN_WORKER } from '../runLanes';
import { showTaskInColumns } from './showTaskInColumns';
import { executePlaygroundTask, type PlaygroundDeps, type PlaygroundTaskPayload, type StepResolution } from './playgroundTask';
import {
	catchUpProject,
	leaseSecondsOf,
	logicalOutFiles,
	mirrorPathAt,
	mirrorPathWithRetry,
	projectRootFromFile,
	startLeaseRenewal,
	waitUploads,
	type CurrentStep,
	type TaskOutcome,
	type WorkerLog,
} from './taskFrame';

/** Как часто ход плагина (`ctx.progress`) уходит отчётом на сайт — не чаще. */
const PROGRESS_EVERY_MS = 2000;

type Queue = { progress: (t: string, s: string, st: any, m?: string) => Promise<void> };

/** Разрешения сборок задачи — для загрузки модуля и описания. */
type Resolved = StepResolution & { protocolPath: string };

export async function runPlaygroundTask(
	task: { taskId: string; projectId: string; leaseExpiresAt?: string | null; pluginSet?: number | null },
	payload: PlaygroundTaskPayload,
	queue: Queue,
	signal: AbortSignal,
	log: WorkerLog,
): Promise<TaskOutcome> {
	const fail = (error: string): TaskOutcome => ({ status: 'error', outFiles: [], outFilesByNode: [], totalCost: 0, error });

	// 1. Каталог проекта, папка запуска в зеркале, корень проекта.
	await catchUpProject(task.projectId);
	const folderPath = payload.run.folderPath.replace(/^\/+|\/+$/g, '');
	const parent = folderPath.includes('/') ? folderPath.slice(0, folderPath.lastIndexOf('/')) : '';
	const leaf = folderPath.slice(folderPath.lastIndexOf('/') + 1);
	const runFolder = await mirrorPathWithRetry(() => mirrorPathAt(task.projectId, parent, leaf), log);
	const projectRoot = projectRootFromFile(`${runFolder}/_`, folderPath);

	// 2. Проект — в колонки и в охват синхронизации (design Д6): иначе заливка выходов не пойдёт.
	await showTaskInColumns(dirname(projectRoot), basename(projectRoot), log);
	await hostServices.fs.mkdir(runFolder);
	const tmpFolder = `${(await hostServices.paths.tmpdir()).replace(/[\\/]+$/, '')}/ffw-playground/${task.taskId.replace(/[^A-Za-z0-9_.-]/g, '_')}`;
	await hostServices.fs.mkdir(tmpFolder);

	// 3. Отчёты шагов и продление аренды по текущему шагу.
	let current: CurrentStep = null;
	const report = (stepId: string, status: 'running' | 'done' | 'error', message?: string): Promise<boolean> =>
		queue.progress(task.taskId, stepId, status, message).then(
			() => true,
			(e: any) => {
				log('warn', `[worker] отчёт о шаге ${stepId} не ушёл: ${e?.message ?? e}`);
				return false;
			},
		);
	const stopRenew = startLeaseRenewal({ current: () => current, report, leaseSec: leaseSecondsOf(task.leaseExpiresAt) });

	// Описание «элемента» для ctx плагина: словарь видов файлов сайта, строка статуса.
	const description: Record<string, any> = {
		typeOfFile: payload.fileKinds,
		infoText: `Плейграунд/${folderPath}`,
		dbItemId: task.taskId,
	};

	const resolutions = new Map<string, Resolved>();
	const deps: PlaygroundDeps = {
		runFolder,
		tmpFolder,
		signal,
		log,
		async resolve(plugin, line, setNumber) {
			const r = await commands.pluginResolve(plugin, line, setNumber);
			if (r.status === 'error') throw new Error(r.error);
			const res: Resolved = { key: r.data.key, source: r.data.source, setNumber: r.data.setNumber, protocolPath: r.data.protocolPath };
			resolutions.set(`${plugin}@${line}`, res);
			return res;
		},
		async load(resolution, step) {
			const res = resolutions.get(`${step.plugin}@${step.line}`) ?? (resolution as Resolved);
			const manifest = await loadPluginManifestAt(res.protocolPath);
			if (manifest.apiVersion !== 2) throw new Error(`сборка ${res.key} — не v2, на машинном шаге «Плейграунда» не исполняется`);
			const module = await loadPluginBuild(res as any, `${task.taskId}-${step.nodeId}-${Date.now().toString(36)}`);
			if (typeof module?.default !== 'function') throw new Error(`в run.js сборки ${res.key} нет export default`);
			return { node: await loadNodeDescriptionAt(res.protocolPath), run: module.default, poll: typeof module.poll === 'function' ? module.poll : undefined };
		},
		async fileLocal(ref) {
			const path = ref.fileId
				? await mirrorPathWithRetry(async () => unwrap(await commands.storageMirrorPath(ref.fileId!)), log)
				: await mirrorPathWithRetry(() => mirrorPathAt(task.projectId, ref.folderPath, ref.name), log);
			// Шаг не стартует с недокачанным файлом.
			await ensureLocalStrict(path);
			return path;
		},
		async runStep({ step, loaded, inputs, outputDir }) {
			const pool = resolvePool(RUN_WORKER, step.plugin);
			current = { id: step.nodeId, since: Date.now(), waiting: true };
			if (!(await acquirePool(RUN_WORKER, pool, signal))) throw new Error('остановлено, пока шаг ждал свободный слот');
			current = { id: step.nodeId, since: Date.now(), waiting: false };
			let lastProgress = 0;
			const sendToMW = (type: string, data: any) => {
				if (type !== 'statusbar') return;
				const text = typeof data === 'string' ? data : (data?.text ?? '');
				if (!text || Date.now() - lastProgress < PROGRESS_EVERY_MS) return;
				lastProgress = Date.now();
				// Строка статуса v1: `<infoText>: [<id>] <текст>` — на ноду сайта идёт только текст.
				void report(step.nodeId, 'running', String(text).replace(/^.*?\]\s*/, '').slice(0, 300));
			};
			// Тот же ctx, что у шага воркера в processItem: сервисы хозяина, процессы — на полосе воркера.
			const pluginCtx: PluginContext = {
				...hostServices,
				vault: vaultOnTask(hostServices.vault, task.taskId),
				exec: (cmd, args, opts) => execOnLane(RUN_WORKER, cmd, args, opts),
				ffmpeg: ffmpegOnLane(RUN_WORKER),
				ae: { ...hostServices.ae, runScript: (a) => hostServices.ae.runScript({ ...a, runLane: RUN_WORKER }) },
				itemId: task.taskId,
				stepId: step.nodeId,
				signal,
				hwCaps: getHwCaps(),
				masks: pluginMasks(description),
				pluginId: step.plugin,
				pluginVersion: step.line,
				log: (level, text) => log(level === 'debug' ? 'info' : level, `[${step.nodeId}] ${text}`),
				send: () => {},
				sendToMW,
				invoke: (command, args) => invokeHost(command, args),
			};
			try {
				return await runPluginContractOutputs({ node: loaded.node, run: loaded.run, poll: loaded.poll, pluginCtx, runId: RUN_WORKER, inputs, params: step.params, description, outputDir });
			} finally {
				releasePool(RUN_WORKER, pool);
				current = null;
			}
		},
		isFile: (path) => hostServices.fs.existsFile(path),
		copyFile: (from, to) => hostServices.fs.copy(from, to),
		async writeText(path, text) {
			await hostServices.fs.write(path, text);
		},
		report: (nodeId, status, message) => void report(nodeId, status, message),
	};

	try {
		const outcome = await executePlaygroundTask(payload, task.pluginSet ?? null, deps);
		if (outcome.status === 'error') return fail(outcome.error);
		// Сдача — только после заливки: иначе сайт не найдёт файлы по путям отчёта.
		const uploaded = await waitUploads(projectRoot, signal, log);
		if (!uploaded) log('warn', '[worker] заливка не завершилась в отведённое время — отчитываемся как есть');
		return { status: 'done', ...(await logicalOutFiles(outcome.files, outcome.byNode, projectRoot, log)), totalCost: 0 };
	} finally {
		stopRenew();
		await hostServices.fs.remove(tmpFolder).catch(() => false);
	}
}
