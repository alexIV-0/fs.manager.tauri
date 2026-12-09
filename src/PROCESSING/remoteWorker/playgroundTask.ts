// Задача «Плейграунда» на машине — без IPC: разбор нагрузки, проверка набора, шаги по
// порядку (openspec/changes/add-playground-machine-steps, design Д1–Д5, Д7). Всё, что
// трогает программу (зеркало, пулы, плагины, отчёты), приходит зависимостями
// (`PlaygroundDeps`) — их даёт runPlaygroundTask.ts, а проверка `npm run plugins:check`
// (scripts/plugin-cases/playground-task.mjs) — подменёнными.
//
// Формат нагрузки задаёт сайт: innovation-hub/openspec/changes/add-playground-machine-steps/
// design.md, Д2 (`lib/playground/machine-payload.ts` там). Шаги — плагины v2: `run.js` получает
// ровно те `inputs`/`params`, что получил бы на сервере сайта.

import type { NodeDescription, PollFn, RunFn, RunInputs, RunOutputs, RunParams } from '@kit/plugin/contract';
import type { MachineContext } from '@kit/plugin/define';
import { toLogicalPath } from './logicalPath';

export type MachineInputRef =
	| { kind: 'file'; fileId?: string | null; s3Key?: string; name: string; folderPath: string; sizeBytes?: number }
	| { kind: 'text'; text: string }
	| { kind: 'step'; nodeId: string };

export interface PlaygroundTaskStep {
	nodeId: string;
	plugin: string;
	line: string;
	params: RunParams;
	inputs: Record<string, MachineInputRef[]>;
	upload: boolean;
}

export interface PlaygroundTaskPayload {
	schemaVersion: 1;
	kind: 'playground';
	run: { runId: string; mode: 'debug' | 'live'; folderPath: string; stamp: string };
	fileKinds: Record<string, string[]>;
	steps: PlaygroundTaskStep[];
}

/** Вид задачи очереди: нет `kind` — конвейер (старые задачи), `playground` — шаги плагинов. */
export function taskKindOf(payload: unknown): { kind: 'pipeline' | 'playground' } | { error: string } {
	const kind = payload && typeof payload === 'object' ? (payload as Record<string, unknown>).kind : undefined;
	if (kind === undefined || kind === null || kind === 'pipeline') return { kind: 'pipeline' };
	if (kind === 'playground') return { kind: 'playground' };
	return { error: `неизвестный вид задачи: ${String(kind).slice(0, 40)}` };
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';

function inputRefProblem(ref: unknown): string | null {
	if (!isObject(ref)) return 'вход не объект';
	if (ref.kind === 'file') return isText(ref.name) && isText(ref.folderPath) && (isText(ref.fileId) || ref.name !== '') ? null : 'файл без имени или папки';
	if (ref.kind === 'text') return isText(ref.text) ? null : 'текст без строки';
	if (ref.kind === 'step') return isText(ref.nodeId) && ref.nodeId ? null : 'шаг без nodeId';
	return `неизвестный вход «${String(ref.kind)}»`;
}

/** Нагрузка задачи «Плейграунда» — строго: чужое не угадываем, а отказываем с причиной. */
export function parsePlaygroundPayload(raw: unknown): { ok: true; payload: PlaygroundTaskPayload } | { ok: false; error: string } {
	if (!isObject(raw) || raw.kind !== 'playground') return { ok: false, error: 'нагрузка не задачи «Плейграунда»' };
	if (raw.schemaVersion !== 1) return { ok: false, error: `версия нагрузки ${String(raw.schemaVersion)} программе неизвестна — обновите программу` };
	const run = raw.run;
	if (!isObject(run) || !isText(run.runId) || !isText(run.folderPath) || !run.folderPath || !isText(run.stamp) || (run.mode !== 'debug' && run.mode !== 'live')) {
		return { ok: false, error: 'в нагрузке нет запуска (run)' };
	}
	if (!Array.isArray(raw.steps) || raw.steps.length === 0) return { ok: false, error: 'в нагрузке нет шагов' };
	const seen = new Set<string>();
	for (const [i, step] of raw.steps.entries()) {
		if (!isObject(step) || !isText(step.nodeId) || !step.nodeId || !isText(step.plugin) || !step.plugin || !isText(step.line) || !step.line) {
			return { ok: false, error: `шаг ${i + 1}: нет nodeId, plugin или line` };
		}
		if (!isObject(step.params) || !isObject(step.inputs) || typeof step.upload !== 'boolean') return { ok: false, error: `шаг ${step.nodeId}: нет params, inputs или upload` };
		for (const [port, refs] of Object.entries(step.inputs)) {
			if (!Array.isArray(refs)) return { ok: false, error: `шаг ${step.nodeId}, вход ${port}: не список` };
			for (const ref of refs) {
				const problem = inputRefProblem(ref);
				if (problem) return { ok: false, error: `шаг ${step.nodeId}, вход ${port}: ${problem}` };
				// Выход шага — только раньше стоящего: цепочка идёт по порядку.
				if ((ref as { kind: string }).kind === 'step' && !seen.has((ref as { nodeId: string }).nodeId)) {
					return { ok: false, error: `шаг ${step.nodeId}: вход от шага ${(ref as { nodeId: string }).nodeId}, которого нет выше` };
				}
			}
		}
		seen.add(step.nodeId);
	}
	const fileKinds = isObject(raw.fileKinds) ? (raw.fileKinds as Record<string, string[]>) : {};
	return { ok: true, payload: { schemaVersion: 1, kind: 'playground', run: run as PlaygroundTaskPayload['run'], fileKinds, steps: raw.steps as PlaygroundTaskStep[] } };
}

/** Сборка, как её разрешил resolver (`plugin_resolve`). */
export interface StepResolution {
	key: string;
	source: string;
	setNumber: number | null;
}

/**
 * Годится ли сборка шагу задачи (design Д2): только из набора задачи — закреплённого или
 * текущего с номером набора задачи. Стартовая, прошлого набора, ручная, 0.3 — нет: на сайте
 * нода строилась по набору, и тихо подменять сборку нельзя.
 */
export function resolutionProblem(step: Pick<PlaygroundTaskStep, 'plugin' | 'line'>, res: StepResolution, setNumber: number): string | null {
	if ((res.source === 'pinned' || res.source === 'current') && res.setNumber === setNumber) return null;
	return `в наборе ${setNumber} нет ${step.plugin} ${step.line} (у машины — ${res.key}, источник ${res.source})`;
}

/** Поле учётки внешнего сервиса — на машине до add-plugin-service-calls не исполняется. */
export function serviceFieldOf(node: NodeDescription): string | null {
	const field = node.fields.find((f) => typeof f.optionsFrom === 'string' && f.optionsFrom.startsWith('services:'));
	return field ? `${field.id} (${field.optionsFrom})` : null;
}

export interface LoadedStep {
	resolution: StepResolution;
	node: NodeDescription;
	run: RunFn<MachineContext>;
	poll?: PollFn<MachineContext>;
}

export interface PlaygroundDeps {
	/** `plugin_resolve(id, line, set)`; бросает — линии нет совсем. */
	resolve(plugin: string, line: string, setNumber: number): Promise<StepResolution>;
	/** Описание и `run` разрешённой сборки (только v2). */
	load(resolution: StepResolution, step: PlaygroundTaskStep): Promise<{ node: NodeDescription; run: RunFn<MachineContext>; poll?: PollFn<MachineContext> }>;
	/** Файл проекта задачи → путь в зеркале, скачанный целиком. */
	fileLocal(ref: Extract<MachineInputRef, { kind: 'file' }>): Promise<string>;
	/** Папка запуска в зеркале проекта задачи — залитое отсюда уходит на сайт. */
	runFolder: string;
	/** Временная папка задачи — выходы шагов без заливки. */
	tmpFolder: string;
	/** Исполнить шаг: пул, ctx, `run` (`runPluginContract`). Выход — первый выход ноды. */
	runStep(args: { step: PlaygroundTaskStep; loaded: LoadedStep; inputs: RunInputs; outputDir: { dir: string; prefix: string } }): Promise<RunOutputs>;
	isFile(path: string): Promise<boolean>;
	copyFile(from: string, to: string): Promise<void>;
	writeText(path: string, text: string): Promise<void>;
	/** Отчёт шага в очередь (`taskProgress`, `stepId` = id ноды). */
	report(nodeId: string, status: 'running' | 'done' | 'error', message?: string): void;
	log(level: 'info' | 'warn' | 'error', text: string): void;
	signal: AbortSignal;
}

export type PlaygroundOutcome =
	| { status: 'done'; files: string[]; byNode: { nodeId: string; path: string }[] }
	| { status: 'error'; error: string };

const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}/${name}`;
const baseOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? 'out';
const safe = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'out';

/** Значения выхода шага — строками договора (пути и тексты). */
function asValues(output: readonly unknown[]): string[] {
	return output
		.map((v) => (typeof v === 'string' ? v : v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v)))
		.filter((v): v is string => v !== null);
}

/**
 * Выход шага с заливкой → файлы папки запуска (design Д5). Файл уже там (`ctx.output`) — как
 * есть; файл в другом месте (временная папка шага) — копия `<nodeId>_<имя>`; строка —
 * файл `<nodeId>.txt` (JSON — `.json`), который сайт прочитает текстом.
 */
async function uploadFiles(step: PlaygroundTaskStep, output: readonly unknown[], deps: PlaygroundDeps): Promise<string[]> {
	const out: string[] = [];
	let texts = 0;
	for (const value of asValues(output)) {
		if (await deps.isFile(value)) {
			if (toLogicalPath(deps.runFolder, value) !== null) {
				out.push(value);
				continue;
			}
			const target = join(deps.runFolder, safe(`${step.nodeId}_${baseOf(value)}`));
			await deps.copyFile(value, target);
			out.push(target);
			continue;
		}
		texts++;
		let json = false;
		try {
			const parsed = JSON.parse(value);
			json = Boolean(parsed) && typeof parsed === 'object';
		} catch {
			json = false;
		}
		const target = join(deps.runFolder, safe(`${step.nodeId}${texts > 1 ? `_${texts}` : ''}.${json ? 'json' : 'txt'}`));
		await deps.writeText(target, value);
		out.push(target);
	}
	return out;
}

/**
 * Шаги задачи по порядку. До первого шага — проверка всего, что можно проверить заранее:
 * набор (каждая линия — из набора задачи), формат сборок, поля учёток сервисов. Ошибка шага
 * останавливает цепочку: следующие шаги зависят от него и без него не имеют смысла.
 */
export async function executePlaygroundTask(payload: PlaygroundTaskPayload, setNumber: number | null, deps: PlaygroundDeps): Promise<PlaygroundOutcome> {
	if (setNumber === null) return { status: 'error', error: 'задача без набора плагинов: машине не назначен набор каталога' };

	// 1. Набор и сборки — для всех шагов сразу, до работы.
	const loaded = new Map<string, LoadedStep>();
	for (const step of payload.steps) {
		let resolution: StepResolution;
		try {
			resolution = await deps.resolve(step.plugin, step.line, setNumber);
		} catch (e) {
			return { status: 'error', error: `в наборе ${setNumber} нет ${step.plugin} ${step.line}: ${e instanceof Error ? e.message : String(e)}` };
		}
		const problem = resolutionProblem(step, resolution, setNumber);
		if (problem) return { status: 'error', error: problem };
		let module: { node: NodeDescription; run: RunFn<MachineContext> };
		try {
			module = await deps.load(resolution, step);
		} catch (e) {
			return { status: 'error', error: `${step.plugin} ${step.line}: ${e instanceof Error ? e.message : String(e)}` };
		}
		loaded.set(step.nodeId, { resolution, ...module });
	}

	// 2. Шаги.
	const results = new Map<string, string[]>();
	const files: string[] = [];
	const byNode: { nodeId: string; path: string }[] = [];
	for (const step of payload.steps) {
		if (deps.signal.aborted) return { status: 'error', error: 'остановлено' };
		const own = loaded.get(step.nodeId)!;
		try {
			const inputs: RunInputs = {};
			for (const [port, refs] of Object.entries(step.inputs)) {
				const values: string[] = [];
				for (const ref of refs) {
					if (ref.kind === 'text') values.push(ref.text);
					else if (ref.kind === 'step') values.push(...(results.get(ref.nodeId) ?? []));
					else values.push(await deps.fileLocal(ref));
				}
				inputs[port] = values;
			}
			deps.report(step.nodeId, 'running');
			const outputs = await deps.runStep({
				step,
				loaded: own,
				inputs,
				outputDir: { dir: step.upload ? deps.runFolder : deps.tmpFolder, prefix: safe(step.nodeId) },
			});
			// Связь step без порта — первый выход; на заливку идут все объявленные.
			const firstPort = own.node.outputs[0]?.id;
			results.set(step.nodeId, asValues(firstPort ? (outputs[firstPort] ?? []) : []));
			if (step.upload) {
				const all = own.node.outputs.flatMap((port) => outputs[port.id] ?? []);
				for (const path of await uploadFiles(step, all, deps)) {
					files.push(path);
					byNode.push({ nodeId: step.nodeId, path });
				}
			}
			deps.report(step.nodeId, 'done');
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			deps.report(step.nodeId, 'error', message.slice(0, 1000));
			deps.log('error', `[worker] шаг ${step.nodeId} (${step.plugin} ${step.line}): ${message}`);
			return { status: 'error', error: `${step.nodeId} (${step.plugin}): ${message}`.slice(0, 2000) };
		}
	}
	return { status: 'done', files, byNode };
}
