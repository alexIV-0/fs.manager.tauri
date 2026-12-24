// flowServiceCheck — асинхронная часть подсказок про ВНЕШНЕЕ: учётки сервисов, живость
// их серверов, ffmpeg и whisper-модели на этой машине. Показывает `FlowIssuesPanel`.
//
//   - учётки: тот же `checkRequiredAccounts`, что гейт перед витком
//     (`vendorAccountsGate.ts`), — редактор и прогон не расходятся в ответе. Отличие
//     одно: гейт берёт ноды из очереди, а здесь — все включённые;
//   - живость: у учётки есть адрес (`baseUrl` в метаданных, секрет не нужен) — стучимся
//     в корень по тому же правилу, что `ensureServiceAlive`: любой ответ ниже 500 = жив;
//   - ffmpeg: нужен почти всем плагинам (и хосту — `withFaststart`), поэтому без него
//     предупреждаем, если во флоу есть хоть одна плагин-нода;
//   - whisper: выбранная в ноде модель (`#whisperModels`) должна лежать в папках моделей;
//   - tts: выбранная в ноде модель (`#ttsModels`) должна быть полной парой в папке TTS.
//
// Всё — warning: сервис может подняться к прогону, а флоу собирают и без него.

import type { Node } from '@xyflow/react';
import type { CustomNodeData, Property } from '../definitions/types';
import { commands, unwrap } from '@/Utils/specta';
import { listFolder } from '@/Utils/storageSeam';
import { serviceSlugFromOptions } from '@/Utils/vendorServices';
import { checkRequiredAccounts, describeProblem, type RequiredAccount } from '@/PROCESSING/utils/vendorAccountsGate';
import { folderPath_store } from '@/Store/MainWin/pathPattern_store';
import type { FlowIssue } from './flowValidation';

type FlowNode = Node<CustomNodeData>;

interface ServiceRef extends RequiredAccount {
	nodeId: string;
}

interface WhisperRef {
	nodeId: string;
	nodeLabel: string;
	model: string;
}

interface TtsRef {
	nodeId: string;
	nodeLabel: string;
	model: string;
}

export interface ServiceRefs {
	accounts: ServiceRef[];
	whisper: WhisperRef[];
	tts: TtsRef[];
	needsFfmpeg: boolean;
}

const optionsOf = (p: Property) => (p.controlProps as { options?: string[] } | undefined)?.options;
const valueOf = (p: Property) => (p.controlProps as { value?: unknown } | undefined)?.value;

export function collectServiceRefs(nodes: FlowNode[]): ServiceRefs {
	const refs: ServiceRefs = { accounts: [], whisper: [], tts: [], needsFfmpeg: false };
	for (const n of nodes) {
		if (n.data?.disabled === true) continue;
		if (n.data?.pluginId) refs.needsFfmpeg = true;
		const label = n.data?.label || n.type || n.id;
		for (const p of Array.isArray(n.data?.properties) ? n.data.properties : []) {
			const value = valueOf(p);
			const slug = serviceSlugFromOptions(optionsOf(p));
			if (slug) {
				refs.accounts.push({ nodeId: n.id, node: label, slug, label: typeof value === 'string' ? value.trim() : '' });
			}
			if (optionsOf(p)?.includes('#whisperModels') && typeof value === 'string' && value.trim()) {
				refs.whisper.push({ nodeId: n.id, nodeLabel: label, model: value.trim() });
			}
			if (optionsOf(p)?.includes('#ttsModels') && typeof value === 'string' && value.trim()) {
				refs.tts.push({ nodeId: n.id, nodeLabel: label, model: value.trim() });
			}
		}
	}
	return refs;
}

export const serviceRefsSignature = (r: ServiceRefs) =>
	JSON.stringify([
		r.needsFfmpeg,
		r.accounts.map((a) => [a.nodeId, a.slug, a.label]),
		r.whisper.map((w) => [w.nodeId, w.model]),
		r.tts.map((t) => [t.nodeId, t.model]),
	]);

// Пинг кэшируем на минуту: проверка срабатывает и на фокус окна, а стучаться в сервер на
// каждое переключение незачем.
const PING_TTL_MS = 60_000;
const pingCache = new Map<string, { at: number; error: string | null }>();

async function ping(baseUrl: string): Promise<string | null> {
	let origin: string;
	try {
		origin = new URL(baseUrl).origin;
	} catch {
		return `неверный адрес «${baseUrl}»`;
	}
	const hit = pingCache.get(origin);
	if (hit && Date.now() - hit.at < PING_TTL_MS) return hit.error;
	let error: string | null = null;
	try {
		const { status } = unwrap(await commands.httpFetch({ url: origin }));
		if (status >= 500) error = `не работает (${origin}): HTTP ${status}`;
	} catch (e: any) {
		error = `недоступен (${origin}): ${e?.message ?? String(e)}`;
	}
	pingCache.set(origin, { at: Date.now(), error });
	return error;
}

async function accountIssues(accounts: ServiceRef[]): Promise<FlowIssue[]> {
	if (!accounts.length) return [];
	const issues: FlowIssue[] = [];
	const problems = await checkRequiredAccounts(accounts);
	const bad = new Set<string>();
	for (const p of problems) {
		const ref = accounts.find((a) => a.node === p.node && a.slug === p.slug && a.label === p.label);
		bad.add(`${p.slug}/${p.label}`);
		issues.push({
			key: `service-account:${ref?.nodeId ?? p.node}:${p.slug}`,
			code: 'service-account',
			level: 'warning',
			nodeId: ref?.nodeId,
			message: describeProblem(p).replace(/^нода /, ''),
		});
	}

	// Живость — только у учёток, с которыми всё в порядке: иначе на одну ноду две строки.
	let metas: Array<{ slug: string; label: string; baseUrl?: string }> = [];
	try {
		metas = unwrap(await commands.vaultList(null, null));
	} catch {
		return issues;
	}
	await Promise.all(
		accounts
			.filter((a) => a.label && !bad.has(`${a.slug}/${a.label}`))
			.map(async (a) => {
				const url = metas.find((m) => m.slug === a.slug && m.label === a.label)?.baseUrl;
				if (!url) return;
				const error = await ping(url);
				if (!error) return;
				issues.push({
					key: `service-down:${a.nodeId}:${a.slug}`,
					code: 'service-down',
					level: 'warning',
					nodeId: a.nodeId,
					message: `«${a.node}»: сервис «${a.slug}» ${error}`,
				});
			}),
	);
	return issues;
}

async function whisperIssues(refs: WhisperRef[]): Promise<FlowIssue[]> {
	if (!refs.length) return [];
	// Те же папки и тот же фильтр, что у выпадашки `#whisperModels` (useResolveOptions).
	const have = new Set<string>();
	for (const entry of folderPath_store.getState().patternStore) {
		for (const dir of entry.path) {
			try {
				const r = (await listFolder(dir, [{ type: 'files', ext: ['bin'] }])) as unknown as string[] | { files: string[] };
				for (const f of Array.isArray(r) ? r : (r?.files ?? [])) have.add(f);
			} catch {
				// папка недоступна — пропускаем
			}
		}
	}
	return refs
		.filter((w) => !have.has(w.model))
		.map((w) => ({
			key: `whisper-missing:${w.nodeId}:${w.model}`,
			code: 'whisper-missing' as const,
			level: 'warning' as const,
			nodeId: w.nodeId,
			message: `«${w.nodeLabel}»: модели ${w.model} нет в папках моделей — скачай в Settings → Paths.`,
		}));
}

async function ttsIssues(refs: TtsRef[]): Promise<FlowIssue[]> {
	if (!refs.length) return [];
	// Те же папка и полные пары, что у выпадашки `#ttsModels` (useResolveOptions).
	const entry = folderPath_store.getState().patternStore.find((e) => e.name === 'tts');
	let dirs = (entry?.path ?? []).map((p) => p.trim()).filter(Boolean);
	if (!dirs.length) {
		try {
			const fallback = unwrap(await commands.depsTtsModelsDir()).trim();
			if (fallback) dirs = [fallback];
		} catch {
			// папки программы нет
		}
	}
	const have = new Set<string>();
	for (const dir of dirs) {
		try {
			for (const pair of unwrap(await commands.depsTtsInstalledModels(dir))) {
				if (pair.mmprojFilename) have.add(pair.filename);
			}
		} catch {
			// папка недоступна — пропускаем
		}
	}
	return refs
		.filter((t) => !have.has(t.model))
		.map((t) => ({
			key: `tts-missing:${t.nodeId}:${t.model}`,
			code: 'tts-missing' as const,
			level: 'warning' as const,
			nodeId: t.nodeId,
			message: `«${t.nodeLabel}»: модели TTS ${t.model} нет в папке моделей — скачай в Settings → Paths → Озвучка (TTS).`,
		}));
}

async function ffmpegIssues(needed: boolean): Promise<FlowIssue[]> {
	if (!needed) return [];
	try {
		if (unwrap(await commands.depsFfmpegStatus()).installed) return [];
	} catch {
		return [];
	}
	return [
		{
			key: 'ffmpeg-missing',
			code: 'ffmpeg-missing',
			level: 'warning',
			message: 'ffmpeg не установлен на этой машине — ноды обработки упадут. Скачай в Settings → Paths.',
		},
	];
}

export async function checkServices(refs: ServiceRefs): Promise<FlowIssue[]> {
	const parts = await Promise.all([
		accountIssues(refs.accounts).catch(() => []),
		whisperIssues(refs.whisper).catch(() => []),
		ttsIssues(refs.tts).catch(() => []),
		ffmpegIssues(refs.needsFfmpeg).catch(() => []),
	]);
	return parts.flat();
}
