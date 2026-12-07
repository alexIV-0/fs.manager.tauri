import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPluginV2 } from './build-plugin-v2.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('локальная пересборка и distr-plugins не обращаются к сети и каталогу', async (t) => {
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-offline-dev-'));
	t.after(() => fs.rm(outputRoot, { recursive: true, force: true }));
	const requests = [];
	const original = { fetch: globalThis.fetch, http: http.request, https: https.request, connect: net.connect, createConnection: net.createConnection };
	const record = (kind) => (...args) => {
		requests.push([kind, String(args[0])]);
		throw new Error('Сеть в dev-сборке запрещена');
	};
	globalThis.fetch = record('fetch');
	http.request = record('http');
	https.request = record('https');
	net.connect = record('net.connect');
	net.createConnection = record('net.createConnection');
	t.after(() => {
		globalThis.fetch = original.fetch;
		http.request = original.http;
		https.request = original.https;
		net.connect = original.connect;
		net.createConnection = original.createConnection;
	});

	const catalogBefore = { lines: [], draft: [], test: [], current: null, storage: [] };
	const catalogAfter = structuredClone(catalogBefore);
	// plug:watch вызывает именно этот dev-entry без buildNumber и без publish-клиента.
	const watchSource = await fs.readFile(path.join(root, 'plugins-dev', '_packScripts', 'build-plugins-watch.js'), 'utf8');
	assert.match(watchSource, /build-plugin\.js/);
	assert.doesNotMatch(watchSource, /buildNumber|plugins\/publish|fetch\s*\(/);
	const pluginDir = path.join(root, 'plugins-dev', 'fileInfo');
	const manifestPath = path.join(pluginDir, 'plugin.json');
	const sourceBefore = await fs.readFile(manifestPath, 'utf8');
	const source = JSON.parse(sourceBefore);
	const result = await buildPluginV2({ root, pluginDir, manifest: source, outputRoot });
	assert.equal(result.build, undefined);
	assert.equal(await fs.readFile(manifestPath, 'utf8'), sourceBefore);
	await fs.writeFile(path.join(result.outDir, 'local-only.txt'), 'distr-plugins меняется только локально\n');
	assert.deepEqual(requests, []);
	assert.deepEqual(catalogAfter, catalogBefore);
});
