// runPluginV2.ts — исполнение шага с плагином v2 на машине
// (openspec/changes/add-portable-plugins, спека plugin-hosts; виды полей и повторяемые
// входы — move-plugins-to-v2, design, решения 1–3).
//
// Тот же `run.js`, что выполняет сервер сайта: `run({ inputs, params }, ctx)`.
//   inputs — порты описания из `execObj.import` (значения уже разрешены processItem'ом);
//            повторяемый вход (`repeat`) — все копии одним списком `inputs[id]` и каждая
//            отдельно `inputs['<id>#n']` (n с 1: сам вход, затем копии «+» по порядку);
//   params — поля описания: значение из графа, связь во вход поля его перекрывает,
//            незаданное — умолчанием, скрытое условием — не передаётся (`effectiveParams`).
//            Значение — к виду поля: списки (`tags`, `saveTo`, `range`) — как есть,
//            `timecode` — секундами (связь-медиафайл — его длительностью), `path` — полным путём
//            (относительный — от папки проекта), `text` с `fromFile: 'name'` — связь-файл его
//            именем без расширения, текст — как есть (`nameFromLinks`);
//   ref    — вход по ссылке (`NodePort.ref`): на машине пути и так идут как есть, облачные файлы
//            зеркала скачиваются только при чтении — особой ветки нет (plugin-list-by-reference);
//   ctx    — MachineContext (machineContext.ts) с временной папкой шага; связь в поле
//            `saveTo` уходит не в params, а в `ctx.output` (папка перед частями маски);
//   выход  — RunOutputs → прежний выход ноды: один выход — его список.
//
// Остальное (пул ресурсов, события лог-окна, проверка выходов, цена) — общее с v1 и
// живёт в processItem.

import { isRunPending, type FieldValue, type NodeDescription, type NodeField, type PollFn, type RunFn, type RunInputs, type RunOutputs, type RunParams, type RunResult } from '@kit/plugin/contract';
import type { MachineContext } from '@kit/plugin/define';
import { effectiveParams } from '@kit/plugin/fields';
import { baseName, extName } from '@kit/utils/fileName';
import { convertTimecodeToSeconds } from '@kit/utils/timecode';
import { isAbsolute, join } from '@plugin-api/path';
import type { PluginContext } from '@/PluginAPI/host';
import { createMachineContext, type MachineUsageJob } from '@/PluginAPI/machineContext';
import { repeatAddId } from '@/Utils/pluginNodeV2';
import { nanoid } from 'nanoid';

/** Значение входа как строка договора: пути и тексты как есть, остальное — текстом. */
function asInputValue(v: unknown): string | null {
	if (v === null || v === undefined) return null;
	if (typeof v === 'string') return v;
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	try {
		return JSON.stringify(v);
	} catch {
		return String(v);
	}
}

/** Пришедшее связью — списком, без пустот (значения как есть). */
function rawList(raw: unknown): unknown[] {
	const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
	return list.filter((v) => v !== null && v !== undefined);
}

function inputList(raw: unknown): string[] {
	return rawList(raw)
		.map(asInputValue)
		.filter((v): v is string => v !== null);
}

/** Число из значения: строка таймкода (`00:01:30`, `90`) — секундами. */
function toNumber(v: unknown, timecode: boolean): number | undefined {
	if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
	if (typeof v !== 'string' || v.trim() === '') return undefined;
	if (timecode) return convertTimecodeToSeconds(v);
	const n = Number(v.trim().replace(',', '.'));
	return Number.isFinite(n) ? n : undefined;
}

/** Пара `[от, до]`: массив, JSON-строка «[a, b]» или два значения подряд. */
function toRange(list: readonly unknown[], timecode: boolean): [number, number] | undefined {
	let pair: readonly unknown[] = list;
	if (list.length === 1) {
		const one = list[0];
		if (Array.isArray(one)) pair = one;
		else if (typeof one === 'string' && one.trim().startsWith('[')) {
			try {
				const parsed = JSON.parse(one);
				if (Array.isArray(parsed)) pair = parsed;
			} catch {
				// не JSON — пары нет
			}
		}
	}
	if (pair.length < 2) return undefined;
	const lo = toNumber(pair[0], timecode);
	const hi = toNumber(pair[1], timecode);
	return lo === undefined || hi === undefined ? undefined : [lo, hi];
}

/** Список строк (`tags`, `saveTo`): одна строка — список из неё. */
function stringList(value: unknown): string[] {
	if (Array.isArray(value)) return value.map(asInputValue).filter((v): v is string => v !== null && v !== '');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Путь из `pathNavigator`: относительный — от папки проекта (`projectPathGD`), как его
 * разворачивали плагины v1 (`selectFile`, `AEprocess`, `AIcomfyUI`).
 */
function fullPath(value: string, description: Record<string, any>): string {
	if (value === '' || isAbsolute(value) || !description.projectPathGD) return value;
	return join(description.projectPathGD, ...value.split(/[\\/]/).filter(Boolean));
}

/** Значение свойства из графа (`execObj[id]`) — к виду поля. */
function fromGraph(field: NodeField, value: unknown, description: Record<string, any>): FieldValue | undefined {
	if (value === undefined) return undefined;
	switch (field.kind) {
		case 'tags':
		case 'saveTo':
			return stringList(value);
		case 'range':
			return Array.isArray(value) ? toRange(value, field.format === 'timecode') : undefined;
		case 'timecode':
			// Значение `timecode` v1 бывает и строкой таймкода.
			return toNumber(Array.isArray(value) ? value[0] : value, true);
		case 'path': {
			const v = Array.isArray(value) ? value[0] : value;
			return typeof v === 'string' ? fullPath(v, description) : undefined;
		}
		default:
			// У выбора в программе бывает массив (`autocomplete`) — берём первый.
			if (Array.isArray(value)) return (value[0] ?? undefined) as FieldValue | undefined;
			return value as FieldValue;
	}
}

/** Значение поля, пришедшее связью (список выхода ноды), — к виду поля. */
function fromConnection(field: NodeField, list: readonly unknown[]): FieldValue | undefined {
	const strings = inputList(list);
	switch (field.kind) {
		case 'tags':
			return strings;
		case 'range':
			return toRange(list, field.format === 'timecode');
		case 'timecode':
			return toNumber(list[0], true);
		case 'number':
		case 'slider':
			return toNumber(list[0], false) ?? strings[0];
		case 'checkbox':
			return list[0] === true || strings[0] === 'true' || strings[0] === '1';
		default:
			return strings[0];
	}
}

/**
 * Связь в текстовое поле с `fromFile: 'name'` (plugin-list-by-reference): файл — его имя без
 * расширения, текст — как есть. Файл — значение-путь: абсолютный путь машины (`/…`, `C:\…`,
 * `\\UNC`) одной строкой; выходы нод — такие пути. Проверка без fs: файл облачного зеркала
 * может быть ещё не скачан, а имя у него и так есть. Несколько значений (список файлов со
 * связи, как у входа 0.2) — через «, »: плагин режет текст по запятой, любое слово подходит.
 */
export function nameFromLinks(list: readonly unknown[]): string {
	return inputList(list)
		.map((v) => (isAbsolute(v) && !/[\r\n]/.test(v) ? baseName(v, extName(v)) : v))
		.filter((v) => v.trim() !== '')
		.join(', ');
}

/** Путь к файлу в связи поля таймкода: таймкод разделителей пути не содержит. */
function mediaPath(list: readonly unknown[]): string | undefined {
	const first = inputList(list)[0];
	return first && /[\\/]/.test(first) ? first : undefined;
}

/** Ключи `execObj`, которые кладёт сборка очереди, а не свойства ноды (createProcessQueue). */
const STEP_KEYS = new Set(['id', 'nodeType', 'import', 'isTerminal', 'output', 'functionName', 'nodeLabel', 'pluginId', 'pluginVersion', 'colorType', 'cost', 'costUnit']);

/**
 * Копии повторяемых входов: вход → ключи копий по порядку.
 *
 * «+» (`addLink`) добавляет копию как свойство-связь с подписью, и, как у v1, её значение
 * лежит в `execObj` и `import` ПО ПОДПИСИ (`getNeededPropsFromNode`). Чья это копия, по
 * подписи не понять — по месту: «+» вставляет копию прямо перед собой, а `execObj` хранит
 * свойства по порядку, значит копии входа — ключи между ключом входа и ключом его «+»
 * (неподключённые тоже — их значение `[]`).
 *
 * Порядок ключей теряется, если граф прошёл сериализацию с сортировкой (задача воркера
 * через Rust). Тогда подключённые копии, которым места не нашлось, отходят первому
 * повторяемому входу в порядке `import`; неподключённые не видны.
 */
export function repeatCopies(execObj: Record<string, any>, node: NodeDescription): Map<string, string[]> {
	const repeats = node.inputs.filter((p) => p.repeat);
	const out = new Map<string, string[]>(repeats.map((p) => [p.id, []]));
	if (repeats.length === 0) return out;

	const known = new Set([
		...node.inputs.map((p) => p.id),
		...node.fields.map((f) => f.id),
		...(node.customInputs ?? []).map((g) => g.id),
		...repeats.map((p) => repeatAddId(p.id)),
	]);
	const isCopy = (key: string) => !known.has(key) && !STEP_KEYS.has(key);
	const keys = Object.keys(execObj);
	const taken = new Set<string>();
	for (const port of repeats) {
		const from = keys.indexOf(port.id);
		const to = keys.indexOf(repeatAddId(port.id));
		if (from < 0 || to <= from) continue;
		for (const key of keys.slice(from + 1, to)) {
			if (!isCopy(key) || taken.has(key)) continue;
			out.get(port.id)!.push(key);
			taken.add(key);
		}
	}
	const rest = (node.customInputs?.length ? [] : Object.keys(execObj.import ?? {})).filter((key) => isCopy(key) && !taken.has(key));
	if (rest.length) out.get(repeats[0].id)!.push(...rest);
	return out;
}

export interface RunV2Args {
	execObj: Record<string, any>;
	node: NodeDescription;
	run: RunFn<MachineContext>;
	/** Второй экспорт run.js — опрос долгой работы сервиса. */
	poll?: PollFn<MachineContext>;
	pluginCtx: PluginContext;
	runId: string;
	/**
	 * `description` элемента: маски путей (`ctx.output`), словарь видов файлов
	 * (`ctx.fileKinds`), `infoText` (`ctx.progress`), папка проекта (поле `path`).
	 * Вне обработки — пустой.
	 */
	description?: Record<string, any>;
}

/** Служебные ключи, которые не бывают свойствами, добавленными человеком. */
const CUSTOM_STEP_KEYS = new Set([...STEP_KEYS, 'output', 'isValid', 'comment', 'label']);

/** Ключ независимого свойства `customInputs`, а не статического порта/поля/кнопки. */
function isCustomKey(key: string, node: NodeDescription): boolean {
	if (CUSTOM_STEP_KEYS.has(key)) return false;
	if (node.inputs.some((p) => p.id === key || (p.repeat && repeatAddId(p.id) === key))) return false;
	if (node.fields.some((f) => f.id === key)) return false;
	return !(node.customInputs ?? []).some((g) => g.id === key);
}

/** Литеральное значение добавленного свойства — без преобразования его смысла. */
function customParam(value: unknown): FieldValue | undefined {
	if (value === undefined) return undefined;
	if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
	if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
	if (Array.isArray(value)) {
		if (value.every((v) => typeof v === 'string')) return value as string[];
		if (value.every((v) => typeof v === 'number' && Number.isFinite(v))) return value as number[];
		return value.map(asInputValue).filter((v): v is string => v !== null);
	}
	if (typeof value === 'object') return value as Record<string, unknown>;
	return String(value);
}

export interface CallArgsV2 {
	inputs: RunInputs;
	params: RunParams;
	/** Пути, пришедшие связью в поля `saveTo`: id поля → пути (для `ctx.output`). */
	saveToLinks: Record<string, string[]>;
	/** Пути, пришедшие связью в поля `linkList` (папка поиска): id поля → пути. */
	inputLinks: Record<string, string[]>;
	/** Медиафайлы, пришедшие связью в поля `timecode`: id поля → путь; длительность подставляет runPluginV2. */
	mediaLinks: Record<string, string>;
}

/**
 * Собственные значения полей ноды из графа (`execObj[id]`, без связей) — к виду полей, плюс
 * значения независимых свойств (`customInputs`). Одна функция на запуск (`callArgsV2`) и на
 * перенос графа в «Плейграунд» (`src/Utils/playgroundGraph.ts`, add-preset-library design Д2):
 * что видит плагин при запуске, то и уходит в пресет.
 */
export function fieldValuesOf(execObj: Record<string, any>, node: NodeDescription, description: Record<string, any> = {}): Record<string, FieldValue> {
	const values: Record<string, FieldValue> = {};
	for (const field of node.fields) {
		const value = fromGraph(field, execObj[field.id], description);
		if (value !== undefined) values[field.id] = value;
	}
	if (node.customInputs?.length) {
		for (const [key, value] of Object.entries(execObj)) {
			if (!isCustomKey(key, node)) continue;
			const param = customParam(value);
			if (param !== undefined) values[key] = param;
		}
	}
	return values;
}

/** Входы и параметры для `run` — отдельно, чтобы их было видно в журнале и проверке. */
export function callArgsV2(execObj: Record<string, any>, node: NodeDescription, description: Record<string, any> = {}): CallArgsV2 {
	const imported: Record<string, unknown> = execObj.import ?? {};

	const inputs: RunInputs = {};
	const copies = repeatCopies(execObj, node);
	for (const port of node.inputs) {
		const own = inputList(imported[port.id]);
		if (!port.repeat) {
			inputs[port.id] = own;
			continue;
		}
		const each = [own, ...(copies.get(port.id) ?? []).map((key) => inputList(imported[key]))];
		inputs[port.id] = each.flat();
		each.forEach((list, i) => {
			inputs[`${port.id}#${i + 1}`] = list;
		});
	}

	// Независимые свойства, добавленные человеком: значения со связей — по их именам.
	// Позиция в execObj не нужна, поэтому сортировка ключей задачи воркера безразлична.
	if (node.customInputs?.length) {
		for (const [key, value] of Object.entries(imported)) {
			if (isCustomKey(key, node)) inputs[key] = inputList(value);
		}
	}

	const own = fieldValuesOf(execObj, node, description);
	const raw: Record<string, FieldValue> = {};
	const saveToLinks: Record<string, string[]> = {};
	// Связь в поле `linkList` плагин читает как `inputs.<id>` — тот же ключ, что у порта.
	const inputLinks: Record<string, string[]> = {};
	const mediaLinks: Record<string, string> = {};
	for (const field of node.fields) {
		const connected = field.input ? rawList(imported[field.id]) : [];
		let value: FieldValue | undefined;
		if (field.kind === 'saveTo') {
			// Связь в «Куда сохранить» — папка перед частями маски (как `import.targetPath`
			// у v1), а не замена самих частей: их по-прежнему берут из графа.
			const links = inputList(connected);
			if (links.length) saveToLinks[field.id] = links;
			value = own[field.id];
		} else if (field.linkList) {
			// Связь списком — отдельно от собственного значения (как `import.<id>` у v1):
			// папка поиска приходит в `inputs.<id>`, части поля остаются в `params.<id>`.
			const links = inputList(connected);
			if (links.length) inputLinks[field.id] = links;
			value = own[field.id];
		} else if (field.kind === 'text' && field.fromFile === 'name' && connected.length > 0) {
			// Файл в текстовом поле — его имя без расширения; текст — как есть.
			value = nameFromLinks(connected);
		} else if (field.kind === 'timecode' && mediaPath(connected)) {
			// Видео или звук в поле таймкода — его длительность. getInfo асинхронный, поэтому
			// подставляет её runPluginV2; до того — собственное значение поля.
			mediaLinks[field.id] = mediaPath(connected)!;
			value = own[field.id];
		} else {
			const linked = connected.length > 0 ? fromConnection(field, connected) : undefined;
			value = linked !== undefined ? linked : own[field.id];
		}
		if (value !== undefined) raw[field.id] = value;
	}
	if (node.customInputs?.length) {
		// Как _item[label] у v1: у Link здесь место значения ('' / accepted type), а
		// inputs[label] затем перекрывает его. Это сохраняет и порядок ключей aeInput.
		for (const key of Object.keys(execObj)) {
			if (isCustomKey(key, node) && own[key] !== undefined) raw[key] = own[key];
		}
	}
	// Поля `linkList` отдают связь под своим id — как порты; порт с тем же id запрещён описанием.
	Object.assign(inputs, inputLinks);
	return { inputs, params: effectiveParams(node.fields, raw), saveToLinks, inputLinks, mediaLinks };
}

/** Выход ноды из `RunOutputs`: у программы выход один — первый объявленный. */
export function outputOfV2(outputs: RunOutputs, node: NodeDescription): unknown[] {
	if (!outputs || typeof outputs !== 'object' || Array.isArray(outputs)) {
		throw new Error(`run.js плагина ${node.id}@${node.line} вернул не объект выходов: ${JSON.stringify(outputs)?.slice(0, 200)}`);
	}
	const port = node.outputs[0];
	if (!port) return [];
	const value = (outputs as Record<string, unknown>)[port.id];
	if (value === undefined) return [];
	return Array.isArray(value) ? value : [value];
}

export async function runPluginV2({ execObj, node, run, poll, pluginCtx, runId, description = {} }: RunV2Args): Promise<unknown[]> {
	const { inputs, params, saveToLinks, mediaLinks } = callArgsV2(execObj, node, description);
	// Медиафайл в поле таймкода — его длительность. Поле скрыто условием — в params его нет, не трогаем.
	for (const [id, file] of Object.entries(mediaLinks)) {
		if (!(id in params)) continue;
		const seconds = (await pluginCtx.ffmpeg.getInfo(file))?.durationInSeconds;
		if (!(typeof seconds === 'number' && seconds > 0)) throw new Error(`Не удалось узнать длительность файла «${file}» для поля «${id}»`);
		params[id] = seconds;
	}
	return runPluginContract({ node, run, poll, pluginCtx, runId, inputs, params, description, saveToLinks, isTerminal: Boolean(execObj.isTerminal) });
}

export interface ContractRunArgs {
	node: NodeDescription;
	run: RunFn<MachineContext>;
	/** `pending` без poll — ошибка хозяина «плагин не умеет ждать». */
	poll?: PollFn<MachineContext>;
	pluginCtx: PluginContext;
	runId: string;
	/** Входы и параметры уже в виде договора — как их получает `run.js` на сайте. */
	inputs: RunInputs;
	params: RunParams;
	description?: Record<string, any>;
	saveToLinks?: Record<string, string[]>;
	isTerminal?: boolean;
	/**
	 * Папка результата шага «Плейграунда» (openspec/changes/add-playground-machine-steps,
	 * design Д5): `ctx.output` кладёт файлы сюда, а не по маскам поля `saveTo`.
	 */
	outputDir?: { dir: string; prefix: string };
}

/**
 * Ядро исполнения шага v2 по договору (add-playground-machine-steps, design Д3): временная
 * папка шага, `MachineContext`, `run`, первый выход. Зовут и шаг графа программы
 * (`runPluginV2` — входы и параметры из `execObj`), и шаг задачи «Плейграунда»
 * (runPlaygroundTask.ts — входы и параметры из нагрузки сайта как есть).
 */
/** Старый вход графа программы: наружу по-прежнему идёт только первый выход ноды. */
export async function runPluginContract(args: ContractRunArgs): Promise<unknown[]> {
	return outputOfV2(await runPluginContractOutputs(args), args.node);
}

/** Все выходы для машинной задачи «Плейграунда» (например, HeyGen: видео + SRT). */
export async function runPluginContractOutputs({ node, run, poll, pluginCtx, runId, inputs, params, description = {}, saveToLinks = {}, isTerminal = false, outputDir }: ContractRunArgs): Promise<RunOutputs> {
	// Своя временная папка шага: сюда плагин кладёт выходные файлы (на сайте — то же).
	const { fs, paths } = pluginCtx;
	const safeStep = String(pluginCtx.stepId ?? 'step').replace(/[^A-Za-z0-9_.-]/g, '_');
	const tmpDir = join(await paths.tmpdir(), 'ffw-plugins', runId.replace(/[^A-Za-z0-9_.-]/g, '_'), `${node.id}-${safeStep}-${nanoid(6)}`);
	await fs.mkdir(tmpDir);

	let keepTmp = false;
	const billingJobs: MachineUsageJob[] = [];
	// Локальный Play — отдельный отчёт на запуск шага, не общее имя полосы processing.
	const localUsageRunId = `plugin:${nanoid(24)}`;
	try {
		const ctx = createMachineContext(pluginCtx, tmpDir, { node, description, params, inputs, saveToLinks, isTerminal, outputDir, billingJobs });
		const started = Date.now();
		let result: RunResult = await run({ inputs, params }, ctx);
		while (isRunPending(result)) {
			if (!poll) throw new Error(`Плагин ${node.id}@${node.line} ответил «в работе», но не умеет ждать: нет export poll`);
			if (Date.now() - started >= 2 * 60 * 60 * 1000) throw new Error(`Сервис не ответил за 2 часа (работа ${result.pending.job})`);
			ctx.progress(result.pending.stage ?? 'ждём сервис');
			const delay = typeof result.pending.afterSec === 'number' && Number.isFinite(result.pending.afterSec)
				? Math.min(3600, Math.max(0, result.pending.afterSec))
				: 15;
			await sleepServicePoll(delay, pluginCtx.signal);
			result = await poll({ job: result.pending.job, inputs, params }, ctx);
		}
		// Сохраняем прежнюю проверку формы первого выхода, остальные приводим к спискам.
		outputOfV2(result, node);
		const outputs: RunOutputs = {};
		for (const [port, value] of Object.entries(result)) if (value !== undefined) outputs[port] = Array.isArray(value) ? value : [value];
		const output = Object.values(outputs).flat();
		// Файл любого выхода в tmp — причина сохранить папку до следующего шага/заливки.
		keepTmp = output.some((v) => typeof v === 'string' && (v === tmpDir || v.startsWith(tmpDir + '/') || v.startsWith(tmpDir + String.fromCharCode(92))));
		return outputs;
	} finally {
		if (billingJobs.length > 0) {
			const taskId = typeof description.dbItemId === 'string' && description.dbItemId ? description.dbItemId : null;
			try {
				await pluginCtx.invoke('vault_report_usage', {
					taskId,
					runId: taskId ? null : localUsageRunId,
					entries: [],
					jobs: billingJobs,
				});
			} catch (e) {
				// IPC уже сохранил недошедший отчёт в pending-usage.json; шаг из-за учёта не портим.
				pluginCtx.log('warn', `отчёт о работах сервиса не ушёл, сохранён для повтора: ${e instanceof Error ? e.message : String(e)}`);
			}
		}
		if (!keepTmp) {
			await fs.remove(tmpDir).catch((e: unknown) => pluginCtx.log('warn', `временная папка шага не убрана: ${tmpDir} (${e instanceof Error ? e.message : String(e)})`));
		}
	}
}

/** Не импортируем runtime host.ts ради класса: harness и так знает HostAbortError по полям. */
function serviceAbortError(): Error {
	return Object.assign(new Error('Остановлено во время ожидания сервиса'), { name: 'HostAbortError', hostAborted: true });
}

/** Пауза опроса слышит «Стоп» сразу, а не после afterSec. */
function sleepServicePoll(seconds: number, signal: AbortSignal): Promise<void> {
	if (signal.aborted) return Promise.reject(serviceAbortError());
	return new Promise((resolve, reject) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const done = () => {
			if (timer !== undefined) clearTimeout(timer);
			signal.removeEventListener('abort', aborted);
			resolve();
		};
		const aborted = () => {
			if (timer !== undefined) clearTimeout(timer);
			signal.removeEventListener('abort', aborted);
			reject(serviceAbortError());
		};
		timer = setTimeout(done, Math.max(0, seconds * 1000));
		signal.addEventListener('abort', aborted, { once: true });
	});
}
