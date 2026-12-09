// Общий выпускной конвейер. По умолчанию dry-run; POST выполняется только при
// явном dryRun:false. Номер для каждой линии получается из publish/state.

import { createPrivateKey, createPublicKey } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildPluginV2 } from './build-plugin-v2.js';
import { createPluginArchive, verifyPluginArchive } from './plugin-archive.js';
import { buildSigningBytes, signBuildManifest } from './plugin-signature.js';
import { fetchPublishState, planPluginPublication, postPluginPublication, PluginPublishError } from './plugin-publish-client.js';

export const SYSTEM_PLUGIN_IDS = new Set(['updater', 'remoteWorker']);

/**
 * Каталог v2-плагинов: manifest id → папка исходника. Имя папки и id могут
 * различаться регистром (как AEprocess/aeProcess), ключ выпуска — id.
 */
async function publishablePlugins(root) {
	const entries = await fs.readdir(path.join(root, 'plugins-dev'), { withFileTypes: true });
	const byId = new Map();
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.startsWith('_') || SYSTEM_PLUGIN_IDS.has(entry.name)) continue;
		let manifest;
		try {
			manifest = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', entry.name, 'plugin.json'), 'utf8'));
		} catch {
			// Некорректный явно выбранный id упадёт в sourceManifest; общий список его пропускает.
			continue;
		}
		if (manifest.apiVersion !== 2) continue;
		if (byId.has(manifest.id)) throw new PluginPublishError(`id «${manifest.id}» объявлен в двух папках: ${byId.get(manifest.id)} и ${entry.name}`);
		byId.set(manifest.id, entry.name);
	}
	return byId;
}

async function sourceManifest(root, id) {
	if (SYSTEM_PLUGIN_IDS.has(id)) throw new PluginPublishError(`Системный плагин ${id} не публикуется в общий каталог`);
	const byId = await publishablePlugins(root);
	const folder = byId.get(id);
	if (folder === undefined) throw new PluginPublishError(`v2-плагин с id «${id}» не найден в plugins-dev/`);
	const pluginDir = path.join(root, 'plugins-dev', folder);
	const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
	return { pluginDir, manifest };
}

export async function listPublishablePluginIds(root) {
	const byId = await publishablePlugins(root);
	return [...byId.keys()].sort();
}

function publicPemFromPrivate(privateKeyPem) {
	return createPublicKey(createPrivateKey(privateKeyPem)).export({ format: 'pem', type: 'spki' });
}

/**
 * Возвращает безопасный JSON-отчёт. Неперечислимое report.artifacts содержит Buffer
 * и подписанные манифесты для mock-приёмника, но не попадает в журнал CLI.
 *
 * offlineState — режим локальной проверки без секретов каталога: publish/state не
 * вызывается, каждая линия планируется с номером 1 и пометкой offline. Только для
 * dry-run: реальный выпуск обязан свериться с каталогом.
 */
export async function publishPlugins({ root, ids, baseUrl, token, privateKeyPem, dryRun = true, outputRoot, fetchImpl, offlineState = false }) {
	if (typeof root !== 'string' || !root) throw new PluginPublishError('Не указан root репозитория');
	if (typeof privateKeyPem !== 'string' || !privateKeyPem) throw new PluginPublishError('Нет закрытого ключа подписи плагинов');
	if (offlineState && dryRun === false) throw new PluginPublishError('offline-state без каталога несовместим с реальной публикацией');
	const selected = ids ?? await listPublishablePluginIds(root);
	if (!Array.isArray(selected) || selected.length === 0 || new Set(selected).size !== selected.length) {
		throw new PluginPublishError('Список плагинов для выпуска пуст или содержит повторы');
	}
	const ownOutput = outputRoot === undefined;
	const workspace = outputRoot ?? await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-plugin-publish-'));
	const preparedRoot = path.join(workspace, 'prepared');
	const releaseRoot = path.join(workspace, 'release');
	await fs.mkdir(preparedRoot, { recursive: true });
	await fs.mkdir(releaseRoot, { recursive: true });
	const trustedKeys = [publicPemFromPrivate(privateKeyPem)];

	try {
		const prepared = [];
		for (const id of selected) {
			const { pluginDir, manifest } = await sourceManifest(root, id);
			// release:true — тот же выпускной режим, что у сборки с номером ниже: иначе
			// хеш подготовки разошёлся бы с хешем выпуска картой исходников.
			const built = await buildPluginV2({ root, pluginDir, manifest, outputRoot: preparedRoot, release: true });
			prepared.push({ id, pluginDir, manifest, line: manifest.version, hash: built.hash });
		}
		const state = offlineState ? null : await fetchPublishState({ baseUrl, token, fetchImpl });
		const plans = prepared.map((item) => (offlineState
			? { source: item, plan: { action: 'publish', id: item.id, line: item.line, hash: item.hash, build: 1, version: `${item.line}.1`, offline: true } }
			: { source: item, plan: planPluginPublication(item, state) }));
		const report = { dryRun, offlineState, items: [] };
		const artifacts = new Map();
		Object.defineProperty(report, 'artifacts', { value: artifacts, enumerable: false });

		for (const { source, plan } of plans) {
			if (plan.action === 'skip') {
				report.items.push({ ...plan, status: 'skipped' });
				continue;
			}
			const built = await buildPluginV2({
				root,
				pluginDir: source.pluginDir,
				manifest: source.manifest,
				buildNumber: plan.build,
				outputRoot: releaseRoot,
			});
			if (built.hash !== source.hash) throw new PluginPublishError(`${source.id}: хеш изменился между проверкой и назначением номера`);
			const build = signBuildManifest(built.build, privateKeyPem);
			// На диск — ровно те подписанные байты, что уйдут сайту, и подпись рядом.
			await fs.writeFile(path.join(built.outDir, 'build.json'), buildSigningBytes(build));
			await fs.writeFile(path.join(built.outDir, 'build.json.sig'), JSON.stringify(build.signature) + '\n');
			const archive = await createPluginArchive(built.outDir);
			const verified = await verifyPluginArchive({ archive, build, trustedKeys, destinationRoot: workspace });
			await verified.cleanup();
			artifacts.set(`${source.id}\0${source.line}`, { archive, build, directory: built.outDir });
			const item = { ...plan, status: dryRun ? 'planned' : 'published' };
			if (!dryRun) {
				const receipt = await postPluginPublication({ baseUrl, token, archive, build, fetchImpl });
				item.draft = receipt.draft;
			}
			report.items.push(item);
		}
		return report;
	} finally {
		if (ownOutput) await fs.rm(workspace, { recursive: true, force: true });
	}
}
