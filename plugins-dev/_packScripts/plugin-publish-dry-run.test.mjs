import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { publishPlugins } from './plugin-publish.js';
import { temporaryKeyPair } from './plugin-fixture.mjs';
import { verifyBuildManifest } from './plugin-signature.js';

test('dry-run обоих пилотов: подпись и архивы есть, POST и изменения каталога отсутствуют', async (t) => {
	const keyPair = temporaryKeyPair();
	const database = { builds: [], drafts: [], test: [], current: null, pluginsRevision: 17, siteSet: 9 };
	const storage = [];
	const snapshot = structuredClone({ database, storage });
	let stateRequests = 0;
	let postRequests = 0;
	const server = http.createServer((req, res) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		if (req.method === 'GET' && url.pathname === '/api/plugins/publish/state') {
			stateRequests++;
			// Формат сайта: пустой каталог — {plugins:{}}, отсутствующая линия новая.
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ plugins: {} }));
			return;
		}
		if (req.method === 'POST' && url.pathname === '/api/plugins/publish') {
			postRequests++;
			res.writeHead(500, { 'content-type': 'application/json' });
			res.end('{"error":"POST в dry-run запрещён"}');
			return;
		}
		res.writeHead(404).end();
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	t.after(() => new Promise((resolve) => server.close(resolve)));
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-dry-run-output-'));
	t.after(() => fs.rm(outputRoot, { recursive: true, force: true }));

	const report = await publishPlugins({
		root: path.resolve(process.cwd()),
		ids: ['fileInfo', 'overlayAndOffset'],
		baseUrl: `http://127.0.0.1:${server.address().port}`,
		token: 'test-publish-token',
		privateKeyPem: keyPair.privateKeyPem,
		dryRun: true,
		outputRoot,
	});

	assert.equal(stateRequests, 1);
	assert.equal(postRequests, 0);
	assert.deepEqual({ database, storage }, snapshot);
	assert.deepEqual(report.items.map(({ id, action, status, build, version }) => ({ id, action, status, build, version })), [
		{ id: 'fileInfo', action: 'publish', status: 'planned', build: 1, version: '0.2.1' },
		{ id: 'overlayAndOffset', action: 'publish', status: 'planned', build: 1, version: '0.2.1' },
	]);
	assert.equal(report.artifacts.size, 2);
	for (const { archive, build } of report.artifacts.values()) {
		assert.equal(archive instanceof Uint8Array, true);
		assert.equal(verifyBuildManifest(build, [keyPair.publicKeyPem]).version, '0.2.1');
	}
	const logged = JSON.stringify(report);
	assert.equal(logged.includes(keyPair.privateKeyPem), false);
	assert.equal(logged.includes('signature'), false);
	assert.equal(logged.includes('test-publish-token'), false);
});
