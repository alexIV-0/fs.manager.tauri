/*
	Тестовый запуск одной ноды из редактора (кнопка ▶ в шапке ноды).
	План: ideasAndTest/NODE_PREVIEW_AND_SINGLE_RUN_PLAN.md, этап 3.

	Отличия от Play (runProcessingForSingleFolder):
	- граф берётся из редактора как есть, без сохранения в options.json;
	- из IN берётся только ПЕРВЫЙ найденный файл;
	- исполняется только цепочка, нужная выбранной ноде;
	- ноды, у которых есть свежий результат прошлого теста (подпись совпала, файлы на
	  месте), не пересчитываются;
	- ничего не остаётся снаружи: исходник не трогается, нет заливки, статистики,
	  регистрации в БД и окне логов (см. TestRunHooks в processItem.ts);
	- финальных нод нет — результат живёт только в превью и кеше.
*/

import { isScanningStore } from '@/Store/MainWin/isScaning_store';
import { localFolders_stor } from '@/Store/MainWin/localFolders_store';
import { useProcessingStatus_store } from '@/Store/Node/useProcessingStatus_store';
import { getAppSettings } from '@/Store/Settings/appSettings_client';
import { computeSignatures } from '@/NODE_WIN/utils/nodeSignature';
import { stripPreviewNodes } from '@/NODE_WIN/utils/previewNode';
import { dirname } from '@/Utils/path';
import { commands, unwrap } from '@/Utils/specta';
import { makeRunStampInfo } from '@kit/utils/timeStamp';
import { ensureHwCaps } from '@/Utils/hwCapsLoad';
import { findItemAndCreateProps } from './findItemAndCreateProps';
import { processItem } from './processItem';
import { createRunPools, disposeRunPools } from './ResourcePool';
import { RUN_PROCESSING } from './runLanes';
import { createProcessQueue } from './utils/createProcessQueue';
import { getSignal, startProcessContext } from './utils/processingAbort';
import { buildProjectDescription, fillItemDescription, listInFolder, selectFolderForScan } from './utils/singleFolderScan';

type Flow = { nodes: any[]; edges: any[] };

const say = (text: string) => {
	useProcessingStatus_store.getState().setStatusText(text);
	void commands.setStatusBar(text).catch(() => {});
};

/** id нод, от выходов которых зависит шаг (вход, вход Loop и внешние входы её тела). */
function depsOf(step: any): string[] {
	const out: string[] = [];
	for (const v of Object.values(step?.import ?? {})) if (typeof v === 'string') out.push(v);
	if (step?.nodeType === 'loop') {
		const inner = new Set<string>((step.subgraph ?? []).map((s: any) => s.id));
		for (const sub of step.subgraph ?? []) for (const d of depsOf(sub)) if (!inner.has(d)) out.push(d);
	}
	return out;
}

/** Нода внутри Loop отдельно не исполняется — запускаем всю Loop. */
function findTopLevelStep(queue: any[], targetId: string): any | undefined {
	const direct = queue.find((s) => s.id === targetId);
	if (direct) return direct;
	const contains = (s: any): boolean => s.nodeType === 'loop' && (s.subgraph ?? []).some((x: any) => x.id === targetId || contains(x));
	return queue.find(contains);
}

async function outputsExist(output: unknown): Promise<boolean> {
	const arr = Array.isArray(output) ? output : [output];
	for (const v of arr) {
		if (typeof v !== 'string' || !/[\\/]/.test(v)) continue;
		try {
			if (unwrap(await commands.checkFilePath(v, null)) === '') return false;
		} catch {
			return false;
		}
	}
	return true;
}

export async function runNodeTest(projectPath: string, rawFlow: Flow, targetId: string): Promise<void> {
	const scanning = isScanningStore.getState();
	if (scanning.isScanningProcess) {
		say('Идёт обработка — тестовый запуск недоступен');
		return;
	}

	const flow = stripPreviewNodes(rawFlow.nodes ?? [], rawFlow.edges ?? []);
	const mainFolderPath = dirname(projectPath);
	const status = useProcessingStatus_store.getState();

	startProcessContext();
	const signal = getSignal();
	scanning.setIsScanningProcess(true);
	status.setIsRunning(true);

	try {
		// ── Первый файл из IN ─────────────────────────────────────────
		if (!selectFolderForScan(projectPath, mainFolderPath)) {
			say('Тест: папка проекта не найдена среди главных папок');
			return;
		}
		const inList = await listInFolder(projectPath);
		if (!inList) {
			say('Тест: в IN нет файлов');
			return;
		}
		const found = await findItemAndCreateProps(flow, inList);
		let item: any = found?.output?.[0];
		if (Array.isArray(item)) item = item[0];
		if (!item) {
			say('Тест: в IN нет файлов, подходящих под mainSearch');
			return;
		}

		// ── Очередь: только то, что нужно выбранной ноде ─────────────
		const queue = createProcessQueue(flow, 'mainSearch', (m) => console.warn('[runNodeTest]', m));
		if (queue.length === 0) {
			say('Тест: во флоу нет mainSearch');
			return;
		}
		const mainKey = queue[0].id;
		const target = targetId.toLowerCase() === mainKey.toLowerCase() ? queue[0] : findTopLevelStep(queue, targetId);
		if (!target) {
			say('Тест: нода не связана с веткой от mainSearch (или выключена)');
			return;
		}

		const byId = new Map(queue.map((s) => [s.id, s]));
		const needed = new Set<string>([mainKey]);
		const stack = [target.id];
		while (stack.length) {
			const id = stack.pop()!;
			if (needed.has(id) && id !== target.id) continue;
			needed.add(id);
			for (const d of depsOf(byId.get(id))) if (!needed.has(d)) stack.push(d);
		}
		const steps = queue.filter((s) => needed.has(s.id)).map((s) => ({ ...s, isTerminal: false }));

		// ── Что уже посчитано ────────────────────────────────────────
		const sigs = computeSignatures(flow.nodes, flow.edges, item);
		const outputs = useProcessingStatus_store.getState().nodeOutputs;
		const cached: Record<string, unknown[]> = {};
		for (const s of steps) {
			if (s.id === mainKey || s.id === target.id) continue;
			const e = outputs[s.id];
			if (e?.sig && e.sig === sigs.get(s.id) && (await outputsExist(e.output))) {
				cached[s.id] = (Array.isArray(e.output) ? e.output : [e.output]) as unknown[];
			}
		}

		// ── Элемент — так же, как его собирает обычный прогон ─────────
		const { description, names } = await buildProjectDescription(flow, projectPath, mainFolderPath, makeRunStampInfo());
		if (!(await fillItemDescription(description, item, localFolders_stor.getState().localFolder, names))) {
			say('Тест: первый файл в IN помечен дефисом');
			return;
		}
		const itemObj: any = { processingQueue: steps.map((s) => s.id), description };
		for (const s of steps) itemObj[s.id] = s;
		itemObj[mainKey] = { ...itemObj[mainKey], output: [item] };

		status.setTestItem(projectPath, item);
		const fresh = Object.keys(cached).length;
		say(`Тест: ${description.curItem}${fresh ? ` (готовых результатов: ${fresh})` : ''}`);

		// ── Пулы и железо — как в startProcessing ─────────────────────
		const settings = getAppSettings();
		let pluginPools: Array<{ id: string; pool: string }> = [];
		try {
			const all = (await window.plugins.getAllPlugins()) ?? [];
			pluginPools = all
				.map((p: any) => ({ id: p?.id, pool: p?.manifest?.resourcePool }))
				.filter((x): x is { id: string; pool: string } => Boolean(x.id && x.pool));
		} catch (e) {
			console.warn('[runNodeTest] cannot read plugin resourcePools:', e);
		}
		createRunPools(RUN_PROCESSING, settings.resourcePools ?? {}, pluginPools);
		await ensureHwCaps();

		try {
			const result = await processItem(itemObj, signal, RUN_PROCESSING, {
				cached,
				onNodeDone: (id, output, fromCache) => {
					const st = useProcessingStatus_store.getState();
					st.setNodeStatus(id, 'done');
					st.setActiveNode(null);
					if (!fromCache) st.setNodeOutput(id, output, sigs.get(id));
				},
			});
			if (result.status === 'done') say(`Тест готов: ${useProcessingStatus_store.getState().nodeOutputs[target.id] ? 'результат в превью' : 'нода ничего не вернула'}`);
			else if (result.status === 'aborted') say('Тест остановлен');
		} finally {
			disposeRunPools(RUN_PROCESSING);
		}
	} catch (e: any) {
		console.error('[runNodeTest]', e);
		say(`❌ Тест: ${e?.message ?? e}`);
	} finally {
		scanning.setIsScanningProcess(false);
		status.setIsRunning(false);
	}
}
