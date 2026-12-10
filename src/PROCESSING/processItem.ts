// processItem — orchestrator одного item'а обработки. Порт из Electron'овского
// electron/main/processing/processItem.ts. Живёт в renderer'е, имеет:
//   - Полный debugger через DevTools
//   - Прямой доступ к Zustand-сторам (useProcessingStats_store, useStatusBar_Store и т.п.)
//   - Вызов плагинов через loadPlugin('plugin://...') — JS-функция, не IPC
//
// Эмиты log-window событий идут через invoke в Rust → forward в logWindow.

import { basename, dirname, join } from '@plugin-api/path';
import { loadNodeDescriptionAt, loadPluginBuild, loadPluginManifestAt, resolvePluginBuild } from '@/PluginAPI/loader';
import { runPluginV2 } from './runPluginV2';
// Host-API плагинов: единственная живая копия обёрток. Раньше они инлайнились в
// каждый бандл из plugins-dev/_template/tauri.ts — см. шапку host.ts.
import { hostServices, invokeHost, execOnLane, ffmpegOnLane, isHostAbort, pluginMasks, vaultOnTask, type PluginContext } from '@/PluginAPI/host';
import { acquirePool, releasePool, resolvePool } from './ResourcePool';
import { typeOfFile_store } from '@/Store/MainWin/pathPattern_store';
import { commands, unwrap } from '@/Utils/specta';
import { pathExists as seamPathExists, markUploads, deleteEverywhere, renameInCloud } from '@/Utils/storageSeam';
import { getHwCaps } from '@/Utils/hwaccel';
import { buildStatsTargets } from './utils/statsArchivePaths';
import { RUN_WORKER } from './runLanes';
import { guardFsForTest } from './utils/testRunFsGuard';
import { nanoid } from 'nanoid';

// ─── Типы ────────────────────────────────────────────────────────────────────

export type SendFn = (type: string, payload: any) => void;

export interface ExecutionContext {
	results: Map<string, any[]>;
	description: any;
	signal: AbortSignal;
	itemId: string;
	send: SendFn;
	accumulatedCost: number;
	/** Прогон, которому принадлежит item: ключ набора семафоров и токена
	 *  прерывания в Rust. Обработка и постинг — РАЗНЫЕ прогоны, и делить эти
	 *  ресурсы им нельзя (см. шапку ResourcePool.ts). */
	runId: string;
	/** Процесс шага снят флагом прерывания Rust-полосы (`HostAbortError`). Бывает и
	 *  при невзведённом TS-сигнале — например, Стоп нажали в другом окне. Это
	 *  остановка, а не брак файла: исходник не уезжает в errors. */
	hostAborted?: boolean;
	/** Закреплённый набор плагинов задачи с сайта (use-plugin-catalog): ноды
	 *  разрешаются в его рамках на всё время выполнения. Локальный прогон —
	 *  без него: берётся текущий набор. */
	pluginSet?: number | null;
	/** Тестовый прогон: IN проекта и сам исходник — плагины их не удаляют и не переносят (testRunFsGuard.ts). */
	protectedRoots?: string[];
}

/**
 * Третий аргумент плагина. Помимо служебных полей несёт host-сервисы
 * (`fs`, `ffmpeg`, `http`, `exec`, `ae`, `paths`, `system`, `fonts`) — плагин
 * достаёт их деструктуризацией вместо импорта из `_template/tauri`:
 *
 *   export async function myFunc(_item, _description, ctx) {
 *     const { fs, ffmpeg, sendToMW } = ctx;
 *
 * Так у плагина не остаётся module-local состояния, и loader.ts может кэшировать
 * модуль вместо пересоздания на каждый вызов.
 */
export type PluginCtx = PluginContext;

// ─── Утилиты ─────────────────────────────────────────────────────────────────

async function pathExists(p: string): Promise<boolean> {
	// `checkFilePath` отбрасывает папки (внутри стоит `!p.is_file() → return ""`), поэтому
	// для проверки «вообще существует ли путь» (файл или папка) используем `path_exists`.
	// Без этого фикса для папок postProcess получал pathForDeleteExists=false → SKIPPED.
	//
	// Через шов: облачный файл существует, даже если ещё не скачан. Иначе элемент
	// молча выпал бы из обработки — путь есть, а файла на диске пока нет.
	return seamPathExists(p);
}

/**
 * Возврат плагина — не доказательство. Плагин, поймавший ошибку ffmpeg и забывший
 * её пробросить, отдаёт пустой/неполный список и выглядит успешным: чек зелёный,
 * файла нет, а падает СЛЕДУЮЩАЯ нода, которой нечего открыть. Поэтому раннер сам
 * проверяет выходы, похожие на путь.
 *
 * Похож на файл = абсолютный путь (`/…` или `C:\…`) С РАСШИРЕНИЕМ. Расширение здесь
 * не придирка, а единственный дешёвый способ отделить обещанный файл от пути-плана:
 * `createPath` возвращает папку, которую сознательно НЕ создаёт (её заводит нода
 * ниже по графу), а `jsCode` возвращает что угодно. Без этого условия обе ноды
 * начали бы падать на ровном месте. Относительные строки и не-строки не трогаем.
 */
function looksLikeOutputFile(v: unknown): v is string {
	return typeof v === 'string' && /^(\/|[A-Za-z]:[\\/])/.test(v) && /\.[A-Za-z0-9]{1,5}$/.test(v);
}

async function assertOutputsExist(output: unknown[], stepId: string): Promise<void> {
	const paths = output.filter(looksLikeOutputFile);
	if (paths.length === 0) return;
	const missing: string[] = [];
	for (const p of paths) {
		if (!(await pathExists(p))) missing.push(p);
	}
	if (missing.length > 0) {
		throw new Error(
			`Узел «${stepId}» отчитался об успехе, но обещанных файлов на месте нет:\n${missing.join('\n')}`,
		);
	}
}

/**
 * Пометить исходник дефисом в начале имени — «мягкий бан».
 *
 * ОДИН механизм на два исхода, и это осознанно:
 *
 * - `failed` — шаг упал. Раньше файл уезжал в `errors/` отдельной папкой, а папка
 *   просто префиксовалась дефисом; теперь и файл, и папка обходятся одинаково.
 *   Перенос файла стоил дороже, чем давал: в зеркале это лишнее движение записи
 *   каталога, а человеку — исходник, пропавший из IN.
 * - `undeleted` — обработка прошла, но удалить исходник не вышло (на Windows файл
 *   держит чужой хэндл, или запрет на уровне прав). Оставить его в IN как есть
 *   нельзя: следующий скан обработал бы его второй раз, и так по кругу.
 *
 * Дефис читают ОБЕ линии сборки: локальный скан (`findFilesForSingleFolder`, фильтр
 * на top-level и повторная проверка в рекурсивном обходе) и конвейер сайта
 * (`isHeldBack` в `lib/pipeline/scan.ts`). Поэтому помеченный объект остаётся на
 * виду у человека в IN, но в обработку больше не идёт ни у нас, ни у них.
 *
 * В зеркале переименование идёт ЗАПИСЬЮ КАТАЛОГА вместе с диском (`localFirst` —
 * сначала диск, потому что именно он и может отказать). Голый локальный rename там
 * запрещён: для синхронизатора это «в IN удалили, рядом появился новый файл», то
 * есть заливка дубля. Через каталог же у объекта сохраняется тот же `fileId`, и
 * байты не перезаливаются — меняется только логическое имя.
 */
async function markSkippedWithDash(
	pathForDelete: string,
	send: SendFn,
	itemId: string,
	reason: 'failed' | 'undeleted',
): Promise<void> {
	const name = basename(pathForDelete);
	if (name.trim().startsWith('-')) return; // уже помечен прошлой попыткой

	const newName = `-${name}`;
	try {
		if (!(await renameInCloud(pathForDelete, newName, true))) {
			// Вне зеркала — обычное переименование на диске. Команда зовётся
			// `renameFolder` по историческим причинам, но работает и для файлов.
			unwrap(await commands.renameFolder(pathForDelete, join(dirname(pathForDelete), newName)));
		}
		send('log', {
			level: 'warn',
			text:
				reason === 'failed'
					? `[processItem] Ошибка обработки — помечен как пропускаемый: "${name}" → "${newName}"`
					: `[processItem] Исходник не удалён, помечен как пропускаемый: "${name}" → "${newName}"`,
			itemId,
		});
		send('statusbar', {
			text: reason === 'failed' ? `⚠️ Ошибка — помечен: "${newName}"` : `⚠️ Не удалён, помечен: "${newName}"`,
		});
	} catch (e: any) {
		// Пометить не вышло — честно говорим, чем это кончится.
		send('log', {
			level: 'error',
			text:
				`[processItem] Исходник "${name}" не помечен (${e?.message ?? String(e)}). ` +
				`Он останется в IN и будет обработан повторно.`,
			itemId,
		});
		send('statusbar', { text: `⚠️ Исходник "${name}" будет обработан повторно` });
	}
}

// Переноса упавшего исходника в `errors/` здесь больше нет (2026-09-23): единственным
// обращением с браком стала пометка дефисом (`markSkippedWithDash`) — одинаково для
// файла и папки, и то же самое делает сайт (`lib/pipeline/quarantine.ts`). Rust-команда
// `move_to_errors` осталась в реестре неиспользуемой — её судьбу решать отдельно.

// ─── Главный orchestrator ────────────────────────────────────────────────────

/**
 * Итог обработки элемента.
 *
 * Раньше возвращался один `status`, а пути результата и цена уходили только в
 * событие `item:end` — то есть в окно логов, и больше никуда. Режиму воркера они
 * нужны как значение: он обязан отчитаться о них на сайт (`taskDone`), а
 * подписываться на собственное лог-событие ради этого было бы обходным путём.
 */
export interface ItemResult {
	status: string;
	/** Пути финальных файлов. Пусто — шаги упали или терминальных шагов не было. */
	outFiles: string[];
	/**
	 * Те же пути с id терминальной ноды графа, которая их выдала (`nodeId` без `#N`
	 * итерации цикла). Каждый `path` есть в `outFiles`. Нужен сайту, чтобы привязать
	 * результат к выходу ноды, а не угадывать по имени.
	 */
	outFilesByNode: { nodeId: string; path: string }[];
	/** Суммарная цена прогона. `undefined` — ни один шаг цену не считает. */
	totalCost?: number;
	/** Хронометраж выходных медиафайлов, `HH:MM:SS`. */
	duration: string;
}

/**
 * Тестовый запуск ноды из редактора (`runNodeTest`). Ничего наружу не оставляет:
 * не регистрирует элемент в окне логов и аналитике (item:start / item:end пишут БД),
 * не трогает исходник, не заливает, не считает статистику. Граф получает только
 * подсветку шагов и ошибки.
 */
export interface TestRunHooks {
	/** Готовые выходы нод: такие шаги не исполняются, выход сразу кладётся в results. */
	cached: Record<string, unknown[]>;
	/** Шаг закончился (`fromCache` — взят из `cached`, плагин не вызывался). */
	onNodeDone: (graphNodeId: string, output: unknown, fromCache: boolean) => void;
}

export async function processItem(
	item: any,
	signal: AbortSignal,
	runId: string,
	test?: TestRunHooks,
	opts?: { pluginSet?: number | null },
): Promise<ItemResult> {
	const desc = item.description ?? {};
	const itemId: string =
		desc.dbItemId ??
		(desc.pathForDelete && desc.findTime ? `${desc.pathForDelete}:${desc.findTime}` : undefined) ??
		desc.pathForDelete ??
		desc.id ??
		String(Date.now());

	const curItem: string = desc.curItem ?? basename(desc.pathForDelete ?? itemId);
	const itemName: string = desc.findTime ? `[${desc.findTime}] ${curItem}` : curItem;
	const mainFolderName: string = desc.mainFolderName ?? '';
	const projectName: string = desc.projectName ?? '';

	const steps = (item.processingQueue as string[]).slice(1).map((key) => {
		const s = item[key];
		return {
			stepId: key,
			label: s?.nodeLabel || s?.pluginId || key,
			pluginId: s?.pluginId as string | undefined,
			pluginVersion: s?.pluginVersion as string | undefined,
			nodeType: (s?.nodeType ?? 'default') as string,
			cost: (s?.cost ?? '0') as string,
			costUnit: (s?.costUnit ?? 'run') as string,
			isTerminal: Boolean(s?.isTerminal),
			status: 'queued' as const,
			startTime: undefined as string | undefined,
			endTime: undefined as string | undefined,
			logs: [] as any[],
			errorCount: 0,
		};
	});

	// Помощник send → форвардит события в logWindow через invoke + в processing-event
	const send: SendFn = (type, payload) => {
		if (test) {
			try {
				window.dispatchEvent(new CustomEvent('processing:event', { detail: { type, payload } }));
			} catch {
				// см. ниже: шина вспомогательная
			}
			if (type === 'node:start') commands.sendNodeStart(payload.graphNodeId ?? payload.nodeId).catch(() => {});
			else if (type === 'node:done') test.onNodeDone(payload.graphNodeId ?? payload.nodeId, payload.output ?? null, false);
			else if (type === 'node:error') commands.sendNodeError(payload.graphNodeId ?? payload.nodeId, payload.message ?? '').catch(() => {});
			else if (type === 'statusbar') void commands.setStatusBar(payload.text ?? '').catch(() => {});
			else if (type === 'error' || (type === 'log' && payload?.level === 'error'))
				void commands.setStatusBar(`❌ ${payload.text ?? payload.message ?? ''}`).catch(() => {});
			return;
		}
		// Локальная шина (для startProcessing'овского handleProcessingEvent)
		try {
			window.dispatchEvent(new CustomEvent('processing:event', { detail: { type, payload } }));
		} catch {
			// Молчим намеренно: локальная шина — вспомогательная, её слушает только
			// `handleProcessingEvent` в том же окне. Форвард в log_win идёт ниже отдельно
			// и от этого сбоя не зависит, а шуметь здесь означало бы шуметь на КАЖДОЕ
			// событие каждого элемента.
		}

		// Forward в logWindow через Rust emit-команды
		if (type === 'item:start') {
			commands
				.logWindowEmitItemQueued({
					itemId: payload.itemId,
					itemName: payload.itemName,
					mainFolderName: payload.mainFolderName ?? '',
					projectName: payload.projectName ?? '',
					steps: payload.steps ?? [],
					status: 'running',
					startTime: new Date().toISOString(),
					itemLogs: [],
					errorCount: 0,
					warnCount: 0,
				})
				.catch(() => {});
		} else if (type === 'item:end') {
			commands
				.logWindowEmitItemEnd({
					itemId: payload.itemId,
					status: payload.status,
					endTime: new Date().toISOString(),
					totalCost: payload.totalCost,
					duration: payload.duration,
					outFiles: payload.outFiles ?? [],
					// Готовые пути архивов статистики, посчитанные фронтом.
					statsTargets: payload.statsTargets ?? null,
				})
				.catch(() => {});
		} else if (type === 'node:start') {
			commands
				.logWindowEmitNodeUpdate({
					itemId: payload.itemId,
					nodeId: payload.nodeId,
					status: 'running',
					startTime: new Date().toISOString(),
				})
				.catch(() => {});
			// Broadcast в node_win (через Rust → app.emit "processing-event").
			// Для саб-шагов loop'а nodeId суффиксирован ('#k'), а граф знает только оригинальный
			// id — поэтому в node-graph шлём graphNodeId (без суффикса), если он передан.
			commands.sendNodeStart(payload.graphNodeId ?? payload.nodeId).catch(() => {});
		} else if (type === 'node:done') {
			commands
				.logWindowEmitNodeUpdate({
					itemId: payload.itemId,
					nodeId: payload.nodeId,
					status: 'done',
					endTime: new Date().toISOString(),
					finalCost: payload.finalCost,
				})
				.catch(() => {});
			commands.sendNodeDone(payload.graphNodeId ?? payload.nodeId, payload.output ?? null).catch(() => {});
		} else if (type === 'node:error') {
			commands
				.logWindowEmitNodeUpdate({
					itemId: payload.itemId,
					nodeId: payload.nodeId,
					status: 'error',
					endTime: new Date().toISOString(),
				})
				.catch(() => {});
			commands.sendNodeError(payload.graphNodeId ?? payload.nodeId, payload.message ?? '').catch(() => {});
		} else if (type === 'process:complete') {
			commands.sendProcessComplete().catch(() => {});
		} else if (type === 'log' || type === 'error') {
			commands
				.logWindowEmitItemLog({
					id: nanoid(7),
					timestamp: new Date().toISOString(),
					level: type === 'error' ? 'error' : payload.level ?? 'info',
					message: payload.text ?? payload.message ?? '',
					meta: payload.meta,
					source: 'renderer',
					itemId: payload.itemId ?? itemId,
					stepId: payload.stepId,
				})
				.catch(() => {});
		} else if (type === 'statusbar') {
			void commands.setStatusBar(payload.text ?? '').catch(() => {});
		}
	};

	send('item:start', { itemId, itemName, mainFolderName, projectName, steps });

	const ctx: ExecutionContext = {
		results: new Map(),
		description: desc,
		signal,
		itemId,
		send,
		accumulatedCost: 0,
		runId,
		pluginSet: opts?.pluginSet ?? null,
		// Тест не трогает IN: ни сам processItem (ниже, ранний выход), ни плагины шагов.
		...(test ? { protectedRoots: [desc.projectPathGD ? join(desc.projectPathGD, 'IN') : '', desc.pathForDelete ?? ''].filter(Boolean) } : {}),
	};

	// Главный поиск (первый элемент queue) уже имеет output из findItemAndCreateProps
	const mainSearchKey = item.processingQueue[0];
	const mainSearchObj = item[mainSearchKey];
	if (mainSearchObj?.output) {
		ctx.results.set(mainSearchKey, mainSearchObj.output);
		// Найденный файл — тоже результат: его показывает Preview, подключённая к mainSearch.
		if (test) test.onNodeDone(mainSearchKey, mainSearchObj.output, false);
		else commands.sendNodeDone(mainSearchKey, mainSearchObj.output).catch(() => {});
	}

	let allStepsSucceeded = true;

	for (let j = 1; j < item.processingQueue.length; j++) {
		if (ctx.signal.aborted) {
			send('aborted', null);
			allStepsSucceeded = false;
			break;
		}
		const queueKey = item.processingQueue[j];
		const stepObj = item[queueKey];
		if (!stepObj) continue;

		const cachedOutput = test?.cached[queueKey];
		if (cachedOutput) {
			ctx.results.set(queueKey, cachedOutput);
			test!.onNodeDone(queueKey, cachedOutput, true);
			continue;
		}

		const ok = await executeStep(queueKey, stepObj, ctx, item);
		if (!ok) {
			allStepsSucceeded = false;
			break;
		}
	}

	// Остановка — TS-сигналом прогона или флагом полосы в Rust (снятый процесс шага).
	// Для решения «удалить / в errors / не трогать» они равны: брака файла нет.
	const aborted = ctx.signal.aborted || ctx.hostAborted === true;

	// Тест: исходник, заливка, статистика и аналитика не трогаются вовсе.
	if (test) {
		return { status: aborted ? 'aborted' : allStepsSucceeded ? 'done' : 'error', outFiles: [], outFilesByNode: [], duration: '00:00:00' };
	}

	// Post-обработка оригинала
	const pathForDelete: string | undefined = desc.pathForDelete;
	const projectPath: string | undefined = desc.projectPathGD;
	const deleteAfter = mainSearchObj?.deleteAfter ?? false;
	const pathForDeleteExists = pathForDelete ? await pathExists(pathForDelete) : false;
	const isFolder = Boolean(desc.isFolder);

	// [DIAG v2] Полная картина значений на момент принятия решения.
	send('log', {
		level: 'debug',
		text:
			`[processItem.postProcess v2] allStepsSucceeded=${allStepsSucceeded} ` +
			`aborted=${aborted} ` +
			`deleteAfter=${deleteAfter} ` +
			`isFolder=${isFolder} ` +
			`pathForDeleteExists=${pathForDeleteExists} ` +
			`projectPath=${projectPath ?? '<empty>'} ` +
			`pathForDelete=${pathForDelete ?? '<empty>'}`,
		itemId,
	});

	if (pathForDelete && pathForDeleteExists) {
		if (allStepsSucceeded && !aborted && deleteAfter) {
			send('log', { level: 'debug', text: `[processItem.postProcess] → DELETE branch`, itemId });
			try {
				// Облачный исходник надо убрать И из каталога: иначе он останется
				// «только онлайн», следующий скан найдёт его снова и обработает заново.
				// Вне зеркала — обычное удаление с диска.
				if (!(await deleteEverywhere(pathForDelete))) {
					unwrap(await commands.deleteItem(pathForDelete));
				}
				send('log', { level: 'info', text: `[processItem] Deleted original: ${basename(pathForDelete)}`, itemId });
			} catch (e) {
					// Причину печатаем обязательно. Раньше здесь стоял `catch` без
					// переменной, и текст ошибки ОС («файл занят другим процессом»)
					// терялся целиком: наружу уходило только имя файла, а понять, почему
					// исходник остался в IN и был обработан повторно, было невозможно.
					const причина = e instanceof Error ? e.message : String(e);
					send('log', {
						level: 'error',
						text: `[processItem] Не удалён исходник ${basename(pathForDelete)}: ${причина}`,
						itemId,
					});
					// Удалить не вышло — по крайней мере не дадим обработать его снова.
					await markSkippedWithDash(pathForDelete, send, itemId, 'undeleted');
			}
		} else if (!allStepsSucceeded && !aborted && deleteAfter) {
			if (runId === RUN_WORKER) {
				// Воркер исходник локально НЕ двигает: карантин делает сайт по `taskFailed`
				// (queue.ts → quarantineTaskSource) — переносом ЗАПИСИ КАТАЛОГА с тем же
				// fileId, и тот приедет в зеркало дельтой. Локальный rename для
				// синхронизатора выглядел бы как «в IN удалили + в errors появился новый
				// файл»: другой id, заливка дубля рядом с сайтовским переносом, гонка
				// двух журналов. Не дошёл `taskFailed` — файл подберёт reaper по
				// протухшей аренде, итог тот же.
				send('log', {
					level: 'debug',
					text: `[processItem.postProcess] → NO-OP: worker lane — карантин на стороне сайта`,
					itemId,
				});
			}
			// Ни папку, ни файл в errors/ не двигаем — префиксуем имя дефисом, и
			// следующий скан их пропустит. До 2026-09-23 файл уезжал в errors/, а папка
			// помечалась дефисом; разное обращение с одним и тем же исходом только
			// путало, а в зеркале перенос вдобавок двигал запись каталога впустую.
			else {
				send('log', { level: 'debug', text: `[processItem.postProcess] → MARK-WITH-DASH branch`, itemId });
				await markSkippedWithDash(pathForDelete, send, itemId, 'failed');
			}
		} else {
			send('log', {
				level: 'debug',
				text:
					`[processItem.postProcess] → NO-OP: no branch matched ` +
					`(allStepsSucceeded=${allStepsSucceeded}, aborted=${aborted}, deleteAfter=${deleteAfter})`,
				itemId,
			});
		}
	} else {
		send('log', {
			level: 'debug',
			text:
				`[processItem.postProcess] → SKIPPED outer if: ` +
				`pathForDelete=${pathForDelete ?? '<empty>'} exists=${pathForDeleteExists}`,
			itemId,
		});
	}

	const finalStatus = aborted ? 'aborted' : allStepsSucceeded ? 'done' : 'error';
	// Передаём totalCost когда хоть один шаг имел costUnit='run' или 'fromSite'.
	const hasCostTracking = steps.some((s) => ['run', 'fromSite'].includes(s.costUnit ?? 'run'));
	const totalCost = hasCostTracking ? ctx.accumulatedCost : undefined;

	// Собираем пути финальных файлов + суммарный хронометраж выходных медиафайлов.
	const { secs: mediaDurationSecs, files: outFiles, filesByNode: outFilesByNode } = await collectOutputInfo(ctx, steps);
	const duration = secsToDurationStr(mediaDurationSecs);

	// Результат лёг в зеркало → заливаем. ЭТО основной триггер заливки в облако:
	// здесь про готовность файла известно точно (шаг завершён, файл закрыт), а
	// слежка за файловой системой этого знать не может и вынуждена ждать затишья.
	// Только успешные элементы: заливать выход упавшей обработки незачем.
	// Не ждём — передача идёт своей очередью, обработка не должна её сторожить.
	if (allStepsSucceeded && !aborted && outFiles.length > 0) {
		void markUploads(outFiles);
	}

	// Пути архивов статистики считает фронт и шлёт готовыми: маски живут в одном месте
	// (`Utils/masks.ts`), Rust их больше не разворачивает. Под try — потому что сбой
	// расчёта пути не должен унести с собой само событие конца элемента: без него
	// item навсегда останется «running» в окне логов.
	let statsTargets = null;
	try {
		statsTargets = buildStatsTargets(desc);
	} catch (e) {
		console.warn('[processItem] пути статистики не построены, архивы пропущены:', e);
	}

	send('item:end', { itemId, status: finalStatus, totalCost, duration, outFiles, statsTargets });
	return { status: finalStatus, outFiles, outFilesByNode, totalCost, duration };
}

// ─── Выполнение шага ─────────────────────────────────────────────────────────

// logStepId — id, под которым уходят node:* и log-события в log-window (для саб-шагов
// loop'а здесь стоит суффиксированный id `${id}#${iter}`, чтобы события маршрутизировались
// в нужный саб-шаг конкретной итерации). ctx.results всегда индексируется по оригинальному
// stepId, чтобы downstream-импорты находили выход.
async function executeStep(stepId: string, stepObj: any, ctx: ExecutionContext, item: any, logStepId?: string): Promise<boolean> {
	const nodeType = stepObj.nodeType ?? 'default';
	if (nodeType === 'loop') return executeLoop(stepId, stepObj, ctx, item);
	return executeDefault(stepId, stepObj, ctx, logStepId ?? stepId);
}

// ─── Обычная нода (один плагин) ──────────────────────────────────────────────

async function executeDefault(stepId: string, stepObj: any, ctx: ExecutionContext, logStepId: string): Promise<boolean> {
	const { send } = ctx;
	const resolvedImport = resolveImport(stepObj.import, ctx);
	const execObj = { ...stepObj, import: resolvedImport };

	if (!execObj.pluginId || !execObj.pluginVersion) {
		send('error', { step: logStepId, message: `Missing pluginId/pluginVersion in "${stepId}"`, itemId: ctx.itemId, stepId: logStepId });
		return false;
	}

	// Разрешение линии в сборку (use-plugin-catalog): в графе хранится только линия,
	// конкретный build выбирает resolver — ручная → dev → закреплённый/текущий набор →
	// starter → сборка прошлого набора → остатки 0.3. Кеш разрешения гасится по `plugins-changed`, поэтому
	// новый запуск после смены набора получает новый ключ и свежий import().
	const resolution = await resolvePluginBuild(execObj.pluginId, execObj.pluginVersion, ctx.pluginSet ?? undefined);

	// Захватываем слот ресурсного пула. Пул резолвится по pluginId (manifest.resourcePool)
	// → дефолт по colorType → fallback. Live по pluginId, поэтому собранные флоу
	// подхватывают текущее назначение. Если лимит исчерпан — ждём освобождения слота.
	const pool = resolvePool(ctx.runId, execObj.pluginId, execObj.colorType);

	// «Шаг взят и стоит в очереди за слотом» — событие только для локальной шины.
	//
	// Наружу (в logWindow и в граф) его никто не форвардит: `send` знает лишь свой
	// список типов, остальное остаётся внутри окна. Нужно оно воркеру: пока шаг ждёт
	// слот, `node:start` ещё не было, и без этого сигнала аренда задачи не продлевалась
	// бы — через пятнадцать минут ожидания за AE её забрала бы другая машина, хотя эта
	// честно держит задачу в работе. Локальному прогону событие безразлично.
	send('node:wait', { nodeId: logStepId, graphNodeId: stepId, itemId: ctx.itemId, pool });

	// Ждём слот прерываемо. `false` = прогон закрыт или пользователь остановил всё,
	// пока шаг стоял в очереди: раньше такой шаг всё равно запускал плагин.
	if (!(await acquirePool(ctx.runId, pool, ctx.signal))) {
		send('aborted', null);
		return false;
	}

	send('node:start', { nodeId: logStepId, graphNodeId: stepId, itemId: ctx.itemId });
	send('log', { level: 'info', text: `→ ${stepId} (${resolution.key})`, itemId: ctx.itemId, stepId: logStepId });

	try {
		// execToken = уникальный токен на каждый вызов плагина. loader.ts использует
		// его для cache-bust динамического import'а — это гарантирует свежий
		// module-instance для каждого исполнения, без чего sendToMW из параллельных
		// вызовов одного плагина гонялись бы за общим module-local `_bound`.
		const execToken = `${ctx.itemId}-${stepId}-${Date.now().toString(36)}`;
		const pluginModule = await loadPluginBuild(resolution, execToken);
		// Формат сборки: v2 (`run.js` + `node.json`) зовётся по договору kit/plugin/contract.ts,
		// v1 — как раньше. Манифест загрузчик уже прочёл и держит в кэше.
		const { apiVersion } = await loadPluginManifestAt(resolution.protocolPath);
		const isV2 = apiVersion === 2;
		const pluginFn = isV2 ? (typeof pluginModule?.default === 'function' ? pluginModule.default : null) : resolveCallable(pluginModule);
		if (!pluginFn) {
			throw new Error(
				isV2
					? `Plugin ${execObj.pluginId}@${execObj.pluginVersion}: в run.js нет export default`
					: `Plugin ${execObj.pluginId}@${execObj.pluginVersion} has no callable export`,
			);
		}

		// Захватывает стоимость от плагинов с costUnit='fromSite'
		let capturedSiteCost: number | undefined;

		// sendToMW из плагинов имеет сигнатуру (type, payload) — маршрутизируем по type.
		const sendToMW = (type: string, payload: any) => {
			if (type === 'log') {
				const p = typeof payload === 'string' ? { text: payload } : (payload ?? {});
				send('log', { level: p.level ?? 'info', text: p.text ?? '', meta: p.meta, itemId: ctx.itemId, stepId: logStepId });
			} else if (type === 'error') {
				const p = typeof payload === 'string' ? { message: payload } : (payload ?? {});
				send('log', { level: 'error', text: p.message ?? p.text ?? String(payload), meta: p.meta, itemId: ctx.itemId, stepId: logStepId });
			} else if (type === 'statusbar') {
				const text = typeof payload === 'string' ? payload : (payload?.text ?? '');
				send('statusbar', { text });
			} else if (type === 'node:siteCost') {
				const raw = payload?.cost;
				const cost = typeof raw === 'number' ? raw : parseFloat(String(raw ?? '0')) || 0;
				capturedSiteCost = cost;
				send('log', { level: 'info', text: `[siteCost] raw=${raw} parsed=${cost}`, itemId: ctx.itemId, stepId: logStepId });
			} else {
				send(type, { ...(typeof payload === 'object' && payload !== null ? payload : { value: payload }), itemId: ctx.itemId, stepId: logStepId });
			}
		};

		const pluginCtx: PluginCtx = {
			// Host-сервисы (fs/ffmpeg/http/exec/ae/paths/system/fonts): один и тот же
			// объект на все вызовы — состояния в нём нет, делить безопасно.
			...hostServices,
			// Тест: плагин не удалит и не перенесёт файл из IN (Copy File «удалить исходник» и т. п.).
			...(ctx.protectedRoots?.length
				? {
						fs: guardFsForTest(hostServices.fs, ctx.protectedRoots, (text) => {
							console.info('[processItem]', text);
							send('statusbar', { text });
						}),
					}
				: {}),
			// v1 под задачей сначала ищет ключ её выдачи; после задачи копии стирает runTask.
			vault: vaultOnTask(hostServices.vault, ctx.description?.dbItemId),

			// ...кроме запуска процессов: он привязывается к ПОЛОСЕ прогона, чтобы
			// стоп обработки не убивал процессы постинга и наоборот. Сам host остаётся
			// без состояния — полосу подставляем здесь, где прогон известен.
			exec: (cmd, args, opts) => execOnLane(ctx.runId, cmd, args, opts),
			// Сервис целиком, а не подмена одного `exec`: `run` и детекторы звали исходный
			// `exec` изнутри хоста мимо подмены, и полоса терялась.
			ffmpeg: ffmpegOnLane(ctx.runId),
			ae: {
				...hostServices.ae,
				// AE сам не убиваем — прерываем ОЖИДАНИЕ result-файла, иначе пайплайн
				// висел бы до timeout_sec (часы) уже после стопа.
				runScript: (a) => hostServices.ae.runScript({ ...a, runLane: ctx.runId }),
			},

			itemId: ctx.itemId,
			stepId,
			signal: ctx.signal,
			// Снимок возможностей железа, загруженный на старте прогона (startProcessing).
			// Через контекст, а не импортом: у плагина своя копия hwaccel.ts в бандле.
			hwCaps: getHwCaps(),
			// Маски с description этого шага (у итерации Loop — со своим loopIndex).
			masks: pluginMasks(ctx.description),
			pluginId: execObj.pluginId,
			pluginVersion: execObj.pluginVersion,
			log: (level, text, meta) => send('log', { level, text, meta, itemId: ctx.itemId, stepId: logStepId }),
			send,
			sendToMW,
			// Шов для команд своей площадки (vk_*/youtube_*): раньше плагины ходили за
			// ними в `(window as any).tauriAPI` напрямую. Условия — в PluginContext.
			invoke: (command, args) => invokeHost(command, args),
		};

		// pluginSender.ts / tauri.ts (inlined в каждый плагин-бандл) хранят
		// module-local `_bound`, в который мы биндим per-execution sendToMW через
		// onLoad. loader.ts даёт свежий module-instance на каждый execToken, так
		// что параллельные вызовы одного плагина не делят `_bound`.
		if (!isV2 && typeof pluginModule.onLoad === 'function') {
			pluginModule.onLoad({ sendToMW });
		}

		let output: unknown[];
		if (isV2) {
			// Строка состояния на старте шага; дальше плагин пишет её сам (`ctx.progress`), как v1.
			sendToMW('statusbar', { text: `${ctx.description?.infoText ?? ''}: [${execObj.nodeLabel ?? execObj.pluginId}]` });
			const node = await loadNodeDescriptionAt(resolution.protocolPath);
			output = await runPluginV2({ execObj, node, run: pluginFn, poll: typeof pluginModule?.poll === 'function' ? pluginModule.poll : undefined, pluginCtx, runId: ctx.runId, description: ctx.description ?? {} });
		} else {
			const result = await pluginFn(execObj, ctx.description, pluginCtx);
			output = Array.isArray(result) ? result : [result];
		}
		// До `node:done` и до записи в results: несуществующий выход должен падать
		// здесь, на своём узле, а не через одну ноду в виде «файл не найден».
		await assertOutputsExist(output, stepId);
		ctx.results.set(stepId, output);
		stepObj.output = output;

		let finalCost: number | undefined;
		const costNum = parseFloat(execObj.cost ?? stepObj.cost ?? '0') || 0;
		const costUnit = execObj.costUnit ?? stepObj.costUnit ?? 'run';
		if (capturedSiteCost !== undefined) {
			finalCost = capturedSiteCost;
			ctx.accumulatedCost += capturedSiteCost;
		} else if (costUnit === 'run') {
			finalCost = costNum;
			ctx.accumulatedCost += costNum;
		}

		send('log', { level: 'debug', text: `[costDebug] costUnit=${costUnit} capturedSiteCost=${capturedSiteCost} finalCost=${finalCost}`, itemId: ctx.itemId, stepId: logStepId });
		send('node:done', { nodeId: logStepId, graphNodeId: stepId, output, itemId: ctx.itemId, finalCost });
		return true;
	} catch (e: any) {
		// Процесс снят флагом полосы — помечаем item: исходник не должен уехать в errors.
		if (isHostAbort(e)) ctx.hostAborted = true;
		send('node:error', { nodeId: logStepId, graphNodeId: stepId, message: e?.message ?? String(e), itemId: ctx.itemId });
		send('error', { step: logStepId, message: e?.message ?? String(e), itemId: ctx.itemId, stepId: logStepId });
		console.error(`[processItem] Error in step "${stepId}":`, e);
		return false;
	} finally {
		// Всегда освобождаем слот — даже при ошибке
		releasePool(ctx.runId, pool);
	}
}

// ─── Loop нода (subgraph) ────────────────────────────────────────────────────

async function executeLoop(stepId: string, stepObj: any, ctx: ExecutionContext, item: any): Promise<boolean> {
	const { send } = ctx;
	const loopInputSourceId = stepObj.import?.loopInput;
	if (!loopInputSourceId) {
		send('error', { step: stepId, message: `Loop "${stepId}" has no loopInput connected`, itemId: ctx.itemId });
		return false;
	}

	const inputArray = ctx.results.get(loopInputSourceId) ?? [];
	if (!Array.isArray(inputArray) || inputArray.length === 0) {
		send('log', { level: 'info', text: `Loop "${stepId}": empty input, skipping`, itemId: ctx.itemId, stepId });
		ctx.results.set(stepId, []);
		stepObj.output = [];
		return true;
	}

	send('node:start', { nodeId: stepId, itemId: ctx.itemId });
	send('log', { level: 'info', text: `→ Loop "${stepId}": ${inputArray.length} item(s)`, itemId: ctx.itemId, stepId });

	const accumulator: any[] = [];
	// Любое падение итерации поднимаем наверх как падение всего шага, чтобы
	// processItem пометил item как error и (при deleteAfter) перенёс оригинал
	// в errors. Раньше loop всегда возвращал true и ошибка проглатывалась.
	let anyIterationFailed = false;

	const N = inputArray.length;
	for (let i = 0; i < N; i++) {
		if (ctx.signal.aborted) {
			send('aborted', null);
			return false;
		}

		const currentItem = inputArray[i];
		const iter = i + 1;
		send('log', { level: 'info', text: `  [${iter}/${N}] ${currentItem}`, itemId: ctx.itemId, stepId });

		// description копируем спрэдом, а не ссылкой: иначе loopIndex протекёт в родительский
		// ctx и при возврате во внешний цикл там окажется значение внутреннего (для nested loops).
		const innerCtx: ExecutionContext = {
			results: new Map(ctx.results),
			description: { ...ctx.description, loopIndex: iter },
			signal: ctx.signal,
			itemId: ctx.itemId,
			send,
			accumulatedCost: 0,
			// Итерации loop'а принадлежат тому же прогону: слоты берутся из его набора.
			runId: ctx.runId,
			// И тот же тест: IN под защитой и внутри Loop.
			protectedRoots: ctx.protectedRoots,
		};
		innerCtx.results.set(`${stepId}__inputInLoop`, [currentItem]);

		const subgraph: any[] = stepObj.subgraph ?? [];

		// Регистрируем саб-шаги текущей итерации в log-window: батч из всех плагинов
		// subgraph с суффиксированными stepId. UI добавит их под Loop как nested StepRow.
		const batchSubSteps = subgraph.map((s: any) => ({
			stepId: `${s.id}#${iter}`,
			label: N > 1 ? `[${iter}/${N}] ${s.nodeLabel || s.pluginId || s.id}` : (s.nodeLabel || s.pluginId || s.id),
			pluginId: s.pluginId,
			pluginVersion: s.pluginVersion,
			nodeType: s.nodeType ?? 'default',
			cost: String(s.cost ?? '0'),
			costUnit: s.costUnit ?? 'run',
			status: 'queued' as const,
			logs: [] as any[],
			errorCount: 0,
		}));
		if (batchSubSteps.length > 0) {
			// AWAIT обязателен: батч должен быть зарегистрирован в Rust state ДО того,
			// как из executeStep полетят node:start/log события с суффиксированным stepId,
			// иначе find_step_mut не найдёт саб-шаг и логи свалятся в itemLogs.
			try {
				await commands.logWindowEmitSubstepBatch({
					itemId: ctx.itemId,
					parentStepId: stepId,
					subSteps: batchSubSteps,
				});
			} catch (err) {
				// Если команда не зарегистрирована в Rust (старый бинарь) — увидим тут.
				console.error('[executeLoop] emit-substep-batch failed:', err);
			}
		}

		let iterationOk = true;

		for (const subStep of subgraph) {
			if (innerCtx.signal.aborted) return false;
			const patched = patchSubStepImport(subStep, stepId);
			// stepId для results — оригинальный subStep.id (важно для downstream-импортов внутри
			// этой итерации). logStepId — суффиксированный, чтобы события маршрутизировались
			// в правильный саб-шаг конкретной итерации в log-window.
			const ok = await executeStep(subStep.id, patched, innerCtx, item, `${subStep.id}#${iter}`);
			if (!ok) {
				iterationOk = false;
				break;
			}
		}

		ctx.accumulatedCost += innerCtx.accumulatedCost;

		// Процесс снят флагом полосы — следующие итерации умрут так же, дальше не идём.
		if (innerCtx.hostAborted) {
			ctx.hostAborted = true;
			return false;
		}

		if (!iterationOk) {
			anyIterationFailed = true;
			send('log', { level: 'warn', text: `  [${i + 1}/${N}] failed`, itemId: ctx.itemId, stepId });
			continue;
		}

		const loopOutputSourceId = stepObj.loopOutputSource;
		if (loopOutputSourceId) {
			const iterResult = innerCtx.results.get(loopOutputSourceId);
			if (iterResult !== undefined) {
				accumulator.push(...(Array.isArray(iterResult) ? iterResult : [iterResult]));
			}
		}
	}

	ctx.results.set(stepId, accumulator);
	stepObj.output = accumulator;

	if (anyIterationFailed) {
		send('node:error', { nodeId: stepId, message: `Loop "${stepId}": one or more iterations failed`, itemId: ctx.itemId });
		send('error', { step: stepId, message: `Loop "${stepId}": one or more iterations failed`, itemId: ctx.itemId, stepId });
		return false;
	}

	send('node:done', { nodeId: stepId, output: accumulator, itemId: ctx.itemId });
	return true;
}

// ─── Хелперы ──────────────────────────────────────────────────────────────────

/**
 * Резолвит вызываемую функцию из загруженного плагина. Аналогично Electron'овскому
 * `PluginManager.callDefault`: пробуем три стратегии.
 *   1) `module.default` — если это функция
 *   2) `module` — если сам модуль функция (редко в ESM, но возможно)
 *   3) Первая попавшаяся функция, кроме служебных `onLoad`/`onUnload`
 *      — большинство наших плагинов экспортируют именованную функцию (createPathFunc,
 *        copyFileFunc, fileInfoFunc и т.п.) — этот вариант для них.
 */
function resolveCallable(mod: any): ((...args: any[]) => any) | null {
	if (!mod) return null;

	if (typeof mod.default === 'function') return mod.default;
	if (typeof mod === 'function') return mod;

	const reserved = new Set(['onLoad', 'onUnload', 'default']);
	for (const key of Object.keys(mod)) {
		if (reserved.has(key)) continue;
		if (typeof mod[key] === 'function') return mod[key];
	}
	return null;
}

function resolveImport(importObj: Record<string, string> | undefined, ctx: ExecutionContext): Record<string, any[]> {
	if (!importObj) return {};
	const resolved: Record<string, any[]> = {};
	for (const [key, sourceId] of Object.entries(importObj)) {
		if (typeof sourceId === 'string') {
			resolved[key] = ctx.results.get(sourceId) ?? [];
		} else {
			resolved[key] = sourceId as any;
		}
	}
	return resolved;
}

function patchSubStepImport(subStep: any, loopNodeId: string): any {
	if (!subStep.import) return subStep;
	const patched: Record<string, string> = { ...subStep.import };
	for (const [key, value] of Object.entries(patched)) {
		if (value === loopNodeId) patched[key] = `${loopNodeId}__inputInLoop`;
	}
	return { ...subStep, import: patched };
}

// ─── Media duration helpers ───────────────────────────────────────────────────

function secsToDurationStr(secs: number): string {
	const s = Math.floor(secs);
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = s % 60;
	return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

// Обходит выходные файлы терминальных шагов: собирает их пути (для статистики, поле out[])
// и суммирует хронометраж медиа-файлов через ffprobe (поле outSec). Пути финалов, которые
// раньше терялись здесь, теперь возвращаются наверх и уезжают в item:end payload.
async function collectOutputInfo(
	ctx: ExecutionContext,
	steps: { stepId: string; isTerminal: boolean }[],
): Promise<{ secs: number; files: string[]; filesByNode: { nodeId: string; path: string }[] }> {
	const types = typeOfFile_store.getState().patternStore;
	const mediaExts = new Set<string>(
		types
			.filter((t) => t.name === 'video' || t.name === 'audio')
			.flatMap((t) => t.path)
			.map((ext) => ext.toLowerCase()),
	);

	let totalSecs = 0;
	const files: string[] = [];
	const filesByNode: { nodeId: string; path: string }[] = [];
	for (const step of steps) {
		if (!step.isTerminal) continue;
		// Id ноды графа: ключ шага и есть id ноды из options.json; суффикс итерации
		// цикла (`#N`) срезаем на всякий случай — сайт знает только исходный id.
		const nodeId = graphNodeIdOf(step.stepId);
		const output = ctx.results.get(step.stepId);
		const outputs = Array.isArray(output) ? output : (output != null ? [output] : []);
		for (const item of outputs) {
			const filePath: unknown =
				typeof item === 'string' ? item
				: (item as any)?.path ?? (item as any)?.filePath ?? (item as any)?.outputPath ?? null;
			if (typeof filePath !== 'string' || !filePath) continue;
			files.push(filePath); // все терминальные выходы (не только медиа)
			filesByNode.push({ nodeId, path: filePath });
			const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
			if (!mediaExts.has(ext)) continue; // хронометраж — только по медиа
			try {
				const infoJson = unwrap(await commands.ffprobeGetInfo(filePath));
				const streams: any[] = JSON.parse(infoJson).streams ?? [];
				const stream = streams.find((s: any) => s.codec_type === 'video')
				            ?? streams.find((s: any) => s.codec_type === 'audio');
				if (stream?.duration) totalSecs += parseFloat(stream.duration) || 0;
			} catch (e) {
				// Файл в список выходов всё равно попал — молчать нельзя: сбой ffprobe
				// тихо вычитает хронометраж этого файла из статистики прогона, и потом
				// в архиве видно «12 файлов, 4 минуты» без единого следа, почему мало.
				console.warn(`[processItem] хронометраж не прочитан, файл не учтён в длительности: ${filePath}`, e);
			}
		}
	}
	return { secs: totalSecs, files, filesByNode };
}

/** `node#3` → `node`: id ноды графа без суффикса итерации цикла. */
export function graphNodeIdOf(stepId: string): string {
	const i = stepId.indexOf('#');
	return i >= 0 ? stepId.slice(0, i) : stepId;
}
