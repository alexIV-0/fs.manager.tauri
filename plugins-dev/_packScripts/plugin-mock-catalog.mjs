// Тестовый in-memory приёмник договора сайта. Не является реализацией сайта и не
// заменяет dev-приёмку: нужен только для локальных контрактных и негативных тестов CI.
// Формат запросов и ответов — ровно сайта (innovation-hub app/api/plugins/publish*):
// state {plugins:{id:{line:{build,hash}}}}, receipt {build: PluginBuildRecord,
// draft: number|null, idempotent}, отказ {message, code}. Сквозная проверка на
// настоящем коде сайта — innovation-hub scripts/plugin-catalog-check.mts.

import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { verifyPluginArchive } from './plugin-archive.js';
import { createHash, randomUUID } from 'node:crypto';
import { parseSignedBuildBytes } from './plugin-signature.js';
import { compareAppVersions } from './starter-set.mjs';

const json = (res, status, value) => {
	res.writeHead(status, { 'content-type': 'application/json' });
	res.end(JSON.stringify(value));
};
const bearer = (req) => req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;
const keyOf = ({ id, line, build }) => `${id}\0${line}\0${build}`;
const recordOf = (stored) => structuredClone(stored);

async function multipart(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	const body = Buffer.concat(chunks);
	const response = new Response(body, { headers: { 'content-type': req.headers['content-type'] ?? '' } });
	return response.formData();
}

export async function createMockCatalog({ trustedKeys, publishToken = 'mock-publish', readToken = 'mock-read', adminToken = 'mock-admin' }) {
	const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-mock-catalog-'));
	const database = {
		builds: [],
		drafts: [],
		test: [],
		// current — номер и ключи сборок (id\0line\0build). Пустой список — «набор без
		// сборок»; makeCurrent() делает текущим открытый черновик, как админ на сайте.
		current: { number: 8, buildKeys: [] },
		pluginsRevision: 23,
		siteSet: 8,
		nextDraftNumber: 1,
	};
	const storage = [];
	const requests = [];

	// Как readPluginPublishState сайта: последняя сборка каждой линии, все линии сразу.
	function publishState() {
		const plugins = {};
		for (const build of database.builds) {
			const byLine = (plugins[build.pluginId] ??= {});
			if (!byLine[build.line] || byLine[build.line].build < build.build) byLine[build.line] = { build: build.build, hash: build.hash };
		}
		return { plugins };
	}

	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		requests.push({ method: req.method, path: url.pathname });
		try {
			if (req.method === 'GET' && url.pathname === '/api/plugins/publish/state') {
				if (bearer(req) !== publishToken) return json(res, 403, { message: 'publish token required' });
				return json(res, 200, publishState());
			}
			if (req.method === 'POST' && url.pathname === '/api/plugins/publish') {
				if (!bearer(req)) return json(res, 401, { message: 'token required' });
				if (bearer(req) !== publishToken) return json(res, 403, { message: 'publish token required' });
				const form = await multipart(req);
				const buildField = form.get('build.json');
				if (!buildField || typeof buildField === 'string') return json(res, 400, { message: 'build.json file required', code: 'invalid-publication' });
				const buildBytes = Buffer.from(await buildField.arrayBuffer());
				const payload = parseSignedBuildBytes(buildBytes);
				const signature = String(form.get('signature') ?? '');
				const keyId = String(form.get('key_id') ?? '');
				const build = { ...payload, signature: { algorithm: 'ed25519', keyId, value: signature } };
				const archiveField = form.get('archive');
				if (!archiveField || typeof archiveField === 'string') return json(res, 400, { message: 'archive required', code: 'invalid-archive' });
				const archive = new Uint8Array(await archiveField.arrayBuffer());

				const verified = await verifyPluginArchive({ archive, build, trustedKeys, destinationRoot: workspace });
				await verified.cleanup();

				// Синхронная секция после await: две конкурирующие проверки не могут
				// одновременно пройти уникальность id+line+build.
				const existing = database.builds.find((item) => keyOf({ ...item, id: item.pluginId }) === keyOf(payload));
				const openDraft = database.drafts.find((item) => item.status === 'draft');
				if (existing?.hash === payload.hash) {
					return json(res, 200, { build: recordOf(existing), draft: openDraft?.number ?? null, idempotent: true });
				}
				const latestBuild = database.builds
					.filter((item) => item.pluginId === payload.id && item.line === payload.line)
					.reduce((max, item) => Math.max(max, item.build), 0);
				const hashTaken = database.builds.some((item) => item.pluginId === payload.id && item.hash === payload.hash);
				if (existing || payload.build !== latestBuild + 1 || hashTaken) {
					return json(res, 409, { message: 'Build number or content hash conflicts with the immutable catalog.', code: 'build-conflict', latestBuild });
				}

				const buildKey = keyOf(payload);
				let draft = database.drafts.find((item) => item.status === 'draft');
				if (!draft) {
					draft = { number: database.nextDraftNumber++, status: 'draft', buildKeys: [] };
					database.drafts.push(draft);
				}
				const stored = {
					id: randomUUID(),
					pluginId: payload.id,
					line: payload.line,
					build: payload.build,
					hash: payload.hash,
					apiVersion: String(payload.apiVersion),
					minApp: payload.minApp,
					size: archive.byteLength,
					buildJson: buildBytes.toString('utf8'),
					signature,
					keyId,
					commit: null,
					s3Key: `admin/plugins/${payload.id}/${payload.version}.zip`,
					publishedAt: new Date(0).toISOString(),
				};
				database.builds.push(stored);
				storage.push({ key: stored.s3Key, bytes: Buffer.from(archive) });
				if (!draft.buildKeys.includes(buildKey)) draft.buildKeys.push(buildKey);
				return json(res, 201, { build: recordOf(stored), draft: draft.number, idempotent: false });
			}
			if (req.method === 'POST' && url.pathname === '/api/plugins/admin/transition') {
				if (bearer(req) !== adminToken) return json(res, 403, { message: 'admin token required' });
				return json(res, 200, { ok: true });
			}
			if (req.method === 'GET' && url.pathname === '/api/plugins/release-set') {
				if (bearer(req) !== readToken) return json(res, 403, { message: 'read token required' });
				// Как сайт (catalog-delivery.ts): semver app и список api обязательны,
				// отдаётся только current, несовместимые сборки — в unavailable.
				const app = url.searchParams.get('app');
				const api = url.searchParams.get('api');
				let validApp = false;
				try {
					compareAppVersions(app ?? '', '0.0.0');
					validApp = true;
				} catch {
					validApp = false;
				}
				if (!validApp || !/^[1-9]\d{0,2}(,[1-9]\d{0,2}){0,7}$/.test(api ?? '')) {
					return json(res, 400, { message: 'Valid semver app and an api list are required.', code: 'invalid-compatibility' });
				}
				if (!database.current) return json(res, 404, { message: 'No current plugin set exists.', code: 'no-current-set' });
				const apiList = api.split(',');
				const builds = [];
				const unavailable = [];
				for (const key of database.current.buildKeys) {
					const stored = database.builds.find((item) => keyOf({ ...item, id: item.pluginId }) === key);
					if (!stored) continue;
					if (apiList.includes(stored.apiVersion) && compareAppVersions(stored.minApp, app) <= 0) builds.push(stored);
					else unavailable.push({ pluginId: stored.pluginId, line: stored.line, minApp: stored.minApp, apiVersion: Number(stored.apiVersion) });
				}
				const ids = builds.map((b) => b.id).sort();
				return json(res, 200, {
					set: database.current.number,
					pluginsRevision: createHash('sha1').update(`${database.current.number}:${ids.join(',')}`).digest('hex'),
					builds: builds.map((stored) => ({
						id: stored.pluginId,
						buildId: stored.id,
						line: stored.line,
						build: stored.build,
						hash: stored.hash,
						apiVersion: Number(stored.apiVersion),
						minApp: stored.minApp,
						keyId: stored.keyId,
						signature: stored.signature,
						buildJson: stored.buildJson,
						archiveUrl: `http://127.0.0.1:${server.address().port}/archives/${encodeURIComponent(stored.s3Key)}?X-Amz-Signature=mock`,
						archiveUrlExpiresIn: 3600,
					})),
					unavailable,
				});
			}
			// «Подписанная ссылка» склада: без токена, как presigned URL бакета.
			if (req.method === 'GET' && url.pathname.startsWith('/archives/')) {
				const key = decodeURIComponent(url.pathname.slice('/archives/'.length));
				const object = storage.find((item) => item.key === key);
				if (!object) return json(res, 404, { message: 'NoSuchKey' });
				res.writeHead(200, { 'content-type': 'application/zip', 'content-length': object.bytes.length });
				return res.end(object.bytes);
			}
			return json(res, 404, { message: 'not found' });
		} catch (error) {
			return json(res, 400, { message: error instanceof Error ? error.message : String(error), code: 'invalid-publication' });
		}
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	return {
		baseUrl: `http://127.0.0.1:${server.address().port}`,
		database,
		storage,
		requests,
		publishToken,
		readToken,
		adminToken,
		/** Как «Сделать текущим» в админке: открытый черновик становится current. */
		makeCurrent: () => {
			const draft = database.drafts.find((item) => item.status === 'draft');
			if (!draft) throw new Error('mock: нет открытого черновика');
			draft.status = 'current';
			database.current = { number: draft.number, buildKeys: [...draft.buildKeys] };
			return database.current.number;
		},
		close: async () => {
			await new Promise((resolve) => server.close(resolve));
			await fs.rm(workspace, { recursive: true, force: true });
		},
	};
}
