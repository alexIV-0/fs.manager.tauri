// Гейт учёток внешних сервисов: проверка ПЕРЕД витком, а не в момент вызова вендора.
//
// Контракт: `ideasAndTest/VENDOR_KEYS_CONTRACT.md` §6.6.
//
// ── Почему до старта, а не по факту
//
// Плагин и сам упадёт, не найдя ключа, но упадёт он в середине: часть файлов уже
// скачана, часть шагов отработала, в OUT лежит недоделанный ролик. Невзятая задача с
// внятной причиной лучше начатой и брошенной.
//
// ── Почему по очереди, а не по всем нодам графа
//
// Выключенные ноды, spy и всё, что не связано с `mainSearch`, не исполняются. Проверь
// мы их — проект вставал бы из-за ноды, до которой обработка и не дошла бы. Список
// исполняемых id берём из готовой очереди (`createProcessQueue`), а не собираем
// заново: своя копия правил достижимости разъехалась бы с настоящей на первом же
// изменении графа.
//
// ── Почему сайт здесь необязателен
//
// Ключ может быть заведён локально и на сайт не уезжать вовсе. Поэтому недоступный
// сайт — не повод останавливать обработку: сходили, не получилось, работаем тем, что
// лежит в сейфе. Блокируем, только когда учётки нет НИГДЕ.

import { commands, unwrap } from '@/Utils/specta';
import { serviceSlugFromOptions } from '@/Utils/vendorServices';
import { serviceSlugOf } from '@kit/plugin/contract';
import { loadNodeDescriptionAt, resolvePluginBuild } from '@/PluginAPI/loader';
import { selectedVaultTeam } from '@/Utils/vaultTeam';
import type { PlaygroundTaskPayload } from '../remoteWorker/playgroundTask';

export interface RequiredAccount {
	slug: string;
	/** Метка, выбранная в ноде. Пустая — поле не заполнено. */
	label: string;
	/** Имя ноды — чтобы человек нашёл её на холсте. */
	node: string;
}

export type AccountProblemReason = 'not-selected' | 'ambiguous' | 'missing' | 'expired' | 'not-loaded';

export interface AccountProblem extends RequiredAccount {
	reason: AccountProblemReason;
}

/**
 * Id нод, которые реально попадут в исполнение, включая тела лупов.
 *
 * Луп лежит в очереди одним шагом со вложенным `subgraph`, поэтому обход
 * рекурсивный: нода внутри лупа исполняется так же, как верхнеуровневая.
 */
function executedIds(queue: any[], out: Set<string> = new Set()): Set<string> {
	for (const step of queue ?? []) {
		if (!step || typeof step !== 'object') continue;
		if (typeof step.id === 'string') out.add(step.id);
		if (Array.isArray(step.subgraph)) executedIds(step.subgraph, out);
	}
	return out;
}

/** Пары «сервис + метка», которые понадобятся этому витку. */
export function collectRequiredAccounts(nodesProps: any, queue: any[]): RequiredAccount[] {
	const willRun = executedIds(queue);
	const nodes: any[] = Array.isArray(nodesProps?.nodes) ? nodesProps.nodes : [];
	const out: RequiredAccount[] = [];

	for (const node of nodes) {
		if (!willRun.has(node?.id)) continue;
		const props: any[] = node?.data?.properties ?? [];
		for (const p of props) {
			const slug = serviceSlugFromOptions(p?.controlProps?.options);
			if (!slug) continue;
			out.push({
				slug,
				label: typeof p?.controlProps?.value === 'string' ? p.controlProps.value.trim() : '',
				node: node?.data?.label ?? node?.id ?? '?',
			});
		}
	}
	return out;
}

// Когда последний раз успешно ходили на сайт за слагом. Гейт зовётся на КАЖДЫЙ проект
// витка, и на совпавшей версии ответ сайта пустой — но при лежачем сайте каждый проект
// платил бы таймаутом. Окно короткое намеренно: отзыв доезжает пульсом, который метит
// копии несвежими, и следующий поход всё равно случится.
const SYNC_WINDOW_MS = 60_000;
const lastSync = new Map<string, number>();

/**
 * Проверить учётки, нужные витку. Пустой массив — всё на месте, можно работать.
 *
 * Побочный эффект намеренный: перед проверкой идём на сайт за ключами нужных сервисов,
 * чтобы протухшая копия обновилась ДО старта, а не после.
 */
export async function checkVendorAccounts(nodesProps: any, queue: any[]): Promise<AccountProblem[]> {
	return checkRequiredAccounts(collectRequiredAccounts(nodesProps, queue));
}

/**
 * Пары «сервис + метка», которые понадобятся задаче воркера.
 *
 * У задачи с сайта нет графа нод (`nodesProps`) — есть только `processingQueue` и уже
 * РАЗРЕШЁННЫЕ параметры шагов (`payload[stepId].account`, а не `controlProps.options`).
 * Поэтому слаг сервиса узнаём не из задачи, а из `ui.json` самого плагина — того же
 * источника, где стоит тег `#services:<slug>` у поля учётки.
 */
export async function collectRequiredAccountsFromPayload(payload: any): Promise<RequiredAccount[]> {
	const queue: string[] = Array.isArray(payload?.processingQueue) ? payload.processingQueue : [];
	if (queue.length <= 1) return [];

	// `plugins:get-all-ui-nodes` — тот же источник, что у `loadAllUINodes` (NODE_WIN):
	// Rust сканирует диск и отдаёт ui.json всех плагинов. Зовём напрямую, а не через
	// `loadAllUINodes`, чтобы не терять плагин из-за фильтра `enabled` — задача с сайта
	// плагин не спрашивает, включён ли он в настройках интерфейса.
	const nodes = ((await window.tauriAPI.invoke<any[]>('plugins:get-all-ui-nodes')) ?? []) as any[];
	const vendorFieldsByPlugin = new Map<string, Array<{ propId: string; slug: string }>>();
	for (const node of nodes) {
		const key = `${node?.plugin_id}@${node?.plugin_version}`;
		if (node?.data?.apiVersion === 2 && node.data.node) {
			// v2: Rust отдаёт сырой node.json в data.node; свойства NODE_WIN строятся позже.
			for (const field of node.data.node.fields ?? []) {
				const slug = serviceSlugOf(field?.optionsFrom);
				if (!slug || !field?.id) continue;
				const list = vendorFieldsByPlugin.get(key) ?? [];
				list.push({ propId: field.id, slug });
				vendorFieldsByPlugin.set(key, list);
			}
			continue;
		}
		const props: any[] = node?.data?.properties ?? [];
		for (const p of props) {
			const slug = serviceSlugFromOptions(p?.controlProps?.options);
			if (!slug || !p?.id) continue;
			const list = vendorFieldsByPlugin.get(key) ?? [];
			list.push({ propId: p.id, slug });
			vendorFieldsByPlugin.set(key, list);
		}
	}

	const out: RequiredAccount[] = [];
	for (const key of queue.slice(1)) {
		const step = payload?.[key];
		if (!step?.pluginId || !step?.pluginVersion) continue;
		const fields = vendorFieldsByPlugin.get(`${step.pluginId}@${step.pluginVersion}`) ?? [];
		for (const f of fields) {
			out.push({
				slug: f.slug,
				label: typeof step[f.propId] === 'string' ? step[f.propId].trim() : '',
				node: step.nodeLabel || key,
			});
		}
	}
	return out;
}

/** Учётки шагов «Плейграунда» — из node.json сборок именно набора задачи. */
export async function collectRequiredAccountsFromPlaygroundPayload(payload: PlaygroundTaskPayload, setNumber: number | null): Promise<RequiredAccount[]> {
	const out: RequiredAccount[] = [];
	for (const step of payload.steps) {
		const resolution = await resolvePluginBuild(step.plugin, step.line, setNumber);
		const description = await loadNodeDescriptionAt(resolution.protocolPath);
		for (const field of description.fields) {
			const slug = serviceSlugOf(field.optionsFrom);
			if (!slug) continue;
			const value = step.params[field.id];
			out.push({ slug, label: typeof value === 'string' ? value.trim() : '', node: step.nodeId });
		}
	}
	return out;
}

/**
 * Тело проверки — общее для локального гейта и задачи воркера.
 *
 * `taskId` — у задачи воркера. Без него сайт выдаёт только то, что разрешено самому
 * токену (у `rc_` — платформенные учётки, у личного `mch_` — свои и командные), а
 * учётки ВЛАДЕЛЬЦА задачи не придут вовсе, и задача упадёт на этом гейте. Звать, пока
 * аренда у нас: после `done`/`release` сайт ответит 404.
 */
export async function checkRequiredAccounts(required: RequiredAccount[], taskId: string | null = null): Promise<AccountProblem[]> {
	if (required.length === 0) return [];

	const now = Date.now();
	const all = [...new Set(required.map((r) => r.slug))];
	const teamId = taskId ? null : selectedVaultTeam();
	// Окно кэша — только для запросов без задачи; ключ включает выбранную команду,
	// иначе смена команды на минуту оставляла бы прежние ключи.
	const cacheKey = (slug: string) => `${slug}:${teamId ?? ''}`;
	const slugs = taskId ? all : all.filter((s) => now - (lastSync.get(cacheKey(s)) ?? 0) > SYNC_WINDOW_MS);

	if (slugs.length > 0) {
		try {
			// Метку в запросе не называем: сайт присылает ВСЕ доступные машине учётки
			// сервиса, а какую взять — решает поле проекта. Без этого не собрать флоу:
			// прогнать локально тестовым ключом и отправить в работу основным.
			unwrap(await commands.vaultSyncFromSite(slugs, taskId, teamId));
			if (!taskId) for (const s of slugs) lastSync.set(cacheKey(s), now);
		} catch (e) {
			// Сайт не обязателен: локальные учётки работают и без него. У задачи 404 —
			// задача вне рамки токена или аренда уже не у этой машины.
			console.warn('[vendorAccountsGate] сайт не отдал ключи, работаем локальными:', e);
		}
	}

	// `expired` в биндингах опционален (у поля `serde(default)`), поэтому сравниваем
	// строго: отсутствие флага — это «не протухла», а не «неизвестно».
	let have: Array<{ slug: string; label: string; expired?: boolean; loaded?: boolean }> = [];
	try {
		have = unwrap(await commands.vaultList(null, taskId));
	} catch (e) {
		// Сейф не прочитался — считаем, что учёток нет. Промолчать нельзя: иначе проект
		// стартанёт и упадёт на первом же вызове вендора.
		console.error('[vendorAccountsGate] сейф не прочитался:', e);
	}

	const index = new Map<string, (typeof have)[number]>();
	for (const account of have) {
		const key = `${account.slug}/${account.label}`;
		const old = index.get(key);
		const current = (account as { taskId?: string | null }).taskId;
		if (!old || (taskId && current === taskId) || (old.loaded === false && account.loaded !== false)) index.set(key, account);
	}
	// Сколько учёток у сервиса — считаем сами: сайт больше не отвечает `ambiguous`,
	// он присылает весь список и оставляет выбор ноде. Нам так даже удобнее — правило
	// работает и на локальных учётках, про которые сайт ничего не знает.
	const perSlug = new Map<string, number>();
	for (const a of have) perSlug.set(a.slug, (perSlug.get(a.slug) ?? 0) + 1);

	const problems: AccountProblem[] = [];
	for (const r of required) {
		if (!r.label) {
			// «Несколько» — более точная причина того же: учётки есть, но выбрать
			// должен человек, а не «просто заполни поле».
			problems.push({ ...r, reason: (perSlug.get(r.slug) ?? 0) > 1 ? 'ambiguous' : 'not-selected' });
			continue;
		}
		const found = index.get(`${r.slug}/${r.label}`);
		if (!found) problems.push({ ...r, reason: 'missing' });
		else if (found.expired === true) problems.push({ ...r, reason: 'expired' });
		// Ключи с сайта живут в памяти процесса: метка есть, а секрета может не быть —
		// после перезапуска или когда сайт не ответил. Плагин упал бы на первом вызове.
		else if (found.loaded === false) problems.push({ ...r, reason: 'not-loaded' });
	}
	return problems;
}

/** Человеческая причина для лога. Машиночитаемый код остаётся в `reason`. */
export function describeProblem(p: AccountProblem): string {
	switch (p.reason) {
		case 'not-selected':
			return `нода «${p.node}»: не выбрана учётка сервиса «${p.slug}»`;
		case 'ambiguous':
			return `нода «${p.node}»: у сервиса «${p.slug}» несколько учёток — выбери нужную в поле Account`;
		case 'missing':
			return `нода «${p.node}»: учётки «${p.label}» для сервиса «${p.slug}» нет на этой машине`;
		case 'expired':
			return `нода «${p.node}»: срок копии ключа «${p.label}» (${p.slug}) истёк`;
		case 'not-loaded':
			return `нода «${p.node}»: ключ «${p.label}» (${p.slug}) не загружен с сайта — сайт недоступен?`;
	}
}
