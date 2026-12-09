// Договор CI с сайтом: только формат сайта (publish/state {plugins}, receipt
// {build: PluginBuildRecord, draft, idempotent}). Прежний {lines:[…]} не принимается.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fetchPublishState, parsePublishReceipt, parsePublishState, planPluginPublication, postPluginPublication } from './plugin-publish-client.js';
import { temporaryKeyPair } from './plugin-fixture.mjs';
import { buildSigningBytes, signBuildManifest } from './plugin-signature.js';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

test('контракт publish/state: существующая, новая и несколько линий одного id', async (t) => {
	const requests = [];
	const server = http.createServer((req, res) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		requests.push({ method: req.method, path: url.pathname, search: url.search, authorization: req.headers.authorization });
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ plugins: {
			fileInfo: { '0.1': { build: 2, hash: B }, '0.2': { build: 4, hash: A } },
		} }));
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	t.after(() => new Promise((resolve) => server.close(resolve)));
	const address = server.address();
	const state = await fetchPublishState({ baseUrl: `http://127.0.0.1:${address.port}`, token: 'test-publish-token' });

	assert.deepEqual(requests, [{
		method: 'GET',
		path: '/api/plugins/publish/state',
		search: '',
		authorization: 'Bearer test-publish-token',
	}]);
	assert.deepEqual(planPluginPublication({ id: 'fileInfo', line: '0.2', hash: A }, state), {
		action: 'skip', id: 'fileInfo', line: '0.2', hash: A, build: 4, version: '0.2.4', reason: 'unchanged',
	});
	assert.deepEqual(planPluginPublication({ id: 'fileInfo', line: '0.2', hash: C }, state), {
		action: 'publish', id: 'fileInfo', line: '0.2', hash: C, build: 5, version: '0.2.5',
	});
	assert.deepEqual(planPluginPublication({ id: 'fileInfo', line: '0.1', hash: C }, state), {
		action: 'publish', id: 'fileInfo', line: '0.1', hash: C, build: 3, version: '0.1.3',
	});
	assert.deepEqual(planPluginPublication({ id: 'newArbitrary', line: '0.1', hash: C }, state), {
		action: 'publish', id: 'newArbitrary', line: '0.1', hash: C, build: 1, version: '0.1.1',
	});
});

test('схема отклоняет прежний mock-формат и повреждённые ответы', () => {
	assert.throws(() => parsePublishState({}), /plugins/);
	assert.throws(() => parsePublishState({ lines: [] }), /plugins/, 'прежний {lines} больше не принимается');
	assert.throws(() => parsePublishState({ plugins: { x: { '0.1': { build: 0, hash: A } } } }), /последняя сборка/);
	assert.throws(() => parsePublishState({ plugins: { x: { '0.1': { build: 1, hash: 'bad' } } } }), /последняя сборка/);
	assert.throws(() => parsePublishState({ plugins: { x: { 'v0.1': { build: 1, hash: A } } } }), /линия/);
	assert.throws(() => parsePublishState({ plugins: { x: [] } }), /линии/);
	assert.throws(() => planPluginPublication({ id: 'x', line: '0.1', hash: A }, { lines: [] }), /parsePublishState/);
});

const receiptOf = (overrides = {}) => ({
	build: {
		id: '7f3b7e02-930c-4ca8-b70d-21ed08292aeb',
		pluginId: 'fileInfo',
		line: '0.2',
		build: 4,
		hash: A,
		apiVersion: '2',
		minApp: '0.4.0',
		size: 10,
		buildJson: '{}',
		signature: 'sig',
		keyId: 'key',
		commit: null,
		s3Key: 'admin/plugins/fileInfo/0.2.4.zip',
		publishedAt: '2026-12-07T00:00:00.000Z',
		...overrides.build,
	},
	draft: 12,
	idempotent: false,
	...overrides.top,
});

test('настоящий receipt сайта: pluginId отделён от UUID, draft — номер или null', () => {
	assert.deepEqual(parsePublishReceipt(receiptOf()), {
		build: { id: 'fileInfo', buildId: '7f3b7e02-930c-4ca8-b70d-21ed08292aeb', line: '0.2', build: 4, version: '0.2.4', hash: A, buildJson: '{}', keyId: 'key', signature: 'sig' },
		draft: 12,
		idempotent: false,
	});
	assert.equal(parsePublishReceipt(receiptOf({ top: { draft: null, idempotent: true } })).draft, null);
	assert.throws(() => parsePublishReceipt(receiptOf({ top: { draft: { number: 1, status: 'draft' } } })), /draft/, 'прежний mock-draft не принимается');
	assert.throws(() => parsePublishReceipt(receiptOf({ build: { pluginId: undefined } })), /id/);
	assert.throws(() => parsePublishReceipt(receiptOf({ top: { idempotent: undefined } })), /idempotent/);
	assert.throws(() => parsePublishReceipt(receiptOf({ build: { buildJson: undefined } })), /buildJson/);
});

test('POST: отправляются канонические байты, другая подтверждённая сборка — ошибка', async () => {
	const keyPair = temporaryKeyPair();
	const build = signBuildManifest({ id: 'fileInfo', line: '0.2', build: 4, version: '0.2.4', hash: A, apiVersion: 2, minApp: '0.4.0' }, keyPair.privateKeyPem);
	const bytes = buildSigningBytes(build);
	assert.equal(bytes.toString('utf8'), `{"apiVersion":2,"build":4,"hash":"${A}","id":"fileInfo","line":"0.2","minApp":"0.4.0","version":"0.2.4"}`);
	let sent;
	const respond = (record) => async (_url, init) => {
		sent = init.body;
		return new Response(JSON.stringify(receiptOf({ build: record })), { status: 201 });
	};
	const exact = { buildJson: bytes.toString('utf8'), signature: build.signature.value, keyId: build.signature.keyId };
	const receipt = await postPluginPublication({ baseUrl: 'https://catalog.invalid', token: 't', archive: new Uint8Array([1]), build, fetchImpl: respond(exact) });
	assert.equal(receipt.build.buildId, '7f3b7e02-930c-4ca8-b70d-21ed08292aeb');
	assert.deepEqual([...sent.keys()].sort(), ['archive', 'build.json', 'key_id', 'signature']);
	assert.equal(Buffer.from(await sent.get('build.json').arrayBuffer()).toString('utf8'), bytes.toString('utf8'));
	assert.equal(sent.get('signature'), build.signature.value);
	assert.equal(sent.get('key_id'), build.signature.keyId);

	for (const other of [{ ...exact, build: 5 }, { ...exact, hash: B }, { ...exact, pluginId: 'other' }, { ...exact, buildJson: `${exact.buildJson} ` }, { ...exact, keyId: 'other' }]) {
		await assert.rejects(
			postPluginPublication({ baseUrl: 'https://catalog.invalid', token: 't', archive: new Uint8Array([1]), build, fetchImpl: respond(other) }),
			/другую сборку/,
		);
	}
	await assert.rejects(
		postPluginPublication({
			baseUrl: 'https://catalog.invalid', token: 't', archive: new Uint8Array([1]), build,
			fetchImpl: async () => new Response(JSON.stringify({ message: 'Build number or content hash conflicts', code: 'build-conflict', latestBuild: 4 }), { status: 409 }),
		}),
		(error) => error.status === 409 && /build-conflict/.test(error.message),
	);
});
