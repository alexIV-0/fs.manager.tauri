import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createPluginArchive } from './plugin-archive.js';
import { makeSignedPluginFixture, temporaryKeyPair } from './plugin-fixture.mjs';
import { hashPluginDirectory } from './plugin-hash.js';
import { createMockCatalog } from './plugin-mock-catalog.mjs';
import { publishPlugins } from './plugin-publish.js';
import { fetchPublishState, planPluginPublication, postPluginPublication } from './plugin-publish-client.js';
import { buildSigningBytes, signBuildManifest, unsignedBuildPayload } from './plugin-signature.js';

const activeSnapshot = (database) => structuredClone({ test: database.test, current: database.current, pluginsRevision: database.pluginsRevision, siteSet: database.siteSet });
const storageSnapshot = (storage) => storage.map((item) => ({ key: item.key, sha256: createHash('sha256').update(item.bytes).digest('hex') }));
const fullSnapshot = (catalog) => structuredClone({ database: catalog.database, storage: storageSnapshot(catalog.storage) });

async function reseal(fixture, buildNumber, contentSuffix) {
	if (contentSuffix) await fs.appendFile(path.join(fixture.outDir, 'run.js'), `\n// ${contentSuffix}\n`);
	const manifestPath = path.join(fixture.outDir, 'plugin.json');
	const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
	manifest.build = buildNumber;
	manifest.hash = await hashPluginDirectory(fixture.outDir);
	await fs.writeFile(manifestPath, JSON.stringify(manifest, null, '\t') + '\n');
	fixture.build = signBuildManifest({
		...unsignedBuildPayload(fixture.build),
		build: buildNumber,
		version: `${fixture.build.line}.${buildNumber}`,
		hash: manifest.hash,
	}, fixture.keyPair.privateKeyPem);
	await fs.writeFile(path.join(fixture.outDir, 'build.json'), buildSigningBytes(fixture.build));
	await fs.writeFile(path.join(fixture.outDir, 'build.json.sig'), JSON.stringify(fixture.build.signature) + '\n');
	return createPluginArchive(fixture.outDir);
}

async function post(catalog, fixture, archive) {
	return postPluginPublication({
		baseUrl: catalog.baseUrl,
		token: catalog.publishToken,
		archive: archive ?? await createPluginArchive(fixture.outDir),
		build: fixture.build,
	});
}

test('mock: dry-run затем POST создаёт один draft и не меняет active-состояния', async (t) => {
	const keyPair = temporaryKeyPair();
	const catalog = await createMockCatalog({ trustedKeys: [keyPair.publicKeyPem] });
	t.after(catalog.close);
	const activeBefore = activeSnapshot(catalog.database);
	const options = {
		root: process.cwd(),
		ids: ['fileInfo', 'overlayAndOffset'],
		baseUrl: catalog.baseUrl,
		token: catalog.publishToken,
		privateKeyPem: keyPair.privateKeyPem,
	};
	const dryRun = await publishPlugins({ ...options, dryRun: true });
	assert.equal(catalog.requests.filter((r) => r.method === 'POST').length, 0);
	assert.equal(catalog.database.builds.length, 0);

	const published = await publishPlugins({ ...options, dryRun: false });
	assert.equal(published.items.every((item) => item.status === 'published' && item.draft === 1), true);
	// Склад хранит ровно отправленные подписанные байты — без пересборки JSON.
	for (const stored of catalog.database.builds) {
		const artifact = published.artifacts.get(`${stored.pluginId}\0${stored.line}`);
		assert.equal(stored.buildJson, buildSigningBytes(artifact.build).toString('utf8'));
		assert.equal(stored.signature, artifact.build.signature.value);
	}
	assert.equal(catalog.database.builds.length, 2);
	assert.equal(catalog.database.drafts.length, 1);
	assert.equal(catalog.database.drafts[0].buildKeys.length, 2);
	assert.equal(catalog.storage.length, 2);
	assert.deepEqual(activeSnapshot(catalog.database), activeBefore);

	const beforeRepeat = fullSnapshot(catalog);
	const first = published.items[0];
	const artifact = published.artifacts.get(`${first.id}\0${first.line}`);
	const repeat = await postPluginPublication({
		baseUrl: catalog.baseUrl,
		token: catalog.publishToken,
		archive: artifact.archive,
		build: artifact.build,
	});
	assert.equal(repeat.idempotent, true);
	assert.deepEqual(fullSnapshot(catalog), beforeRepeat);

	// Повторный прогон без изменений: state сайта → skip, POST не отправляется.
	const postsBefore = catalog.requests.filter((r) => r.method === 'POST').length;
	const again = await publishPlugins({ ...options, dryRun: false });
	assert.equal(again.items.every((item) => item.status === 'skipped' && item.action === 'skip'), true);
	assert.equal(catalog.requests.filter((r) => r.method === 'POST').length, postsBefore);
});

test('mock: тот же номер с другим хешем и повтор последнего хеша не перезаписывают склад', async (t) => {
	const catalogKey = temporaryKeyPair();
	const catalog = await createMockCatalog({ trustedKeys: [catalogKey.publicKeyPem] });
	t.after(catalog.close);
	const original = await makeSignedPluginFixture({ id: 'fileInfo', buildNumber: 1, keyPair: catalogKey });
	t.after(original.cleanup);
	await post(catalog, original);

	const changed = await makeSignedPluginFixture({ id: 'fileInfo', buildNumber: 1, keyPair: catalogKey });
	t.after(changed.cleanup);
	const changedArchive = await reseal(changed, 1, 'другое содержимое того же номера');
	const beforeConflict = fullSnapshot(catalog);
	await assert.rejects(post(catalog, changed, changedArchive), (error) => error.status === 409);
	assert.deepEqual(fullSnapshot(catalog), beforeConflict);

	const repeated = await makeSignedPluginFixture({ id: 'fileInfo', buildNumber: 2, keyPair: catalogKey });
	t.after(repeated.cleanup);
	await assert.rejects(post(catalog, repeated), (error) => error.status === 409);
	assert.deepEqual(fullSnapshot(catalog), beforeConflict);
});

test('mock: проигравший конкурент переспрашивает state и получает следующий номер', async (t) => {
	const keyPair = temporaryKeyPair();
	const catalog = await createMockCatalog({ trustedKeys: [keyPair.publicKeyPem] });
	t.after(catalog.close);
	const first = await makeSignedPluginFixture({ id: 'fileInfo', buildNumber: 1, keyPair });
	const second = await makeSignedPluginFixture({ id: 'fileInfo', buildNumber: 1, keyPair });
	t.after(first.cleanup);
	t.after(second.cleanup);
	const archives = await Promise.all([reseal(first, 1, 'вариант A'), reseal(second, 1, 'вариант B')]);
	const results = await Promise.allSettled([post(catalog, first, archives[0], 'race'), post(catalog, second, archives[1], 'race')]);
	assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
	assert.equal(results.filter((r) => r.status === 'rejected' && r.reason.status === 409).length, 1);
	const loserIndex = results.findIndex((r) => r.status === 'rejected');
	const loser = [first, second][loserIndex];
	const state = await fetchPublishState({ baseUrl: catalog.baseUrl, token: catalog.publishToken });
	const plan = planPluginPublication({ id: 'fileInfo', line: '0.2', hash: loser.build.hash }, state);
	assert.equal(plan.build, 2);
	const retryArchive = await reseal(loser, plan.build);
	const receipt = await post(catalog, loser, retryArchive, 'race');
	assert.equal(receipt.build.build, 2);
	assert.deepEqual(catalog.database.builds.map((item) => item.build).sort(), [1, 2]);
	assert.equal(new Set(catalog.database.builds.map((item) => item.hash)).size, 2);
});

test('mock: токены и криптографические ошибки не оставляют частичных записей', async (t) => {
	const keyPair = temporaryKeyPair();
	const catalog = await createMockCatalog({ trustedKeys: [keyPair.publicKeyPem] });
	t.after(catalog.close);
	const fixture = await makeSignedPluginFixture({ id: 'fileInfo', buildNumber: 1, keyPair });
	t.after(fixture.cleanup);
	const archive = await createPluginArchive(fixture.outDir);
	const before = fullSnapshot(catalog);

	const rawPost = async (token, build) => {
		const form = new FormData();
		form.append('build.json', new Blob([buildSigningBytes(build)], { type: 'application/json' }), 'build.json');
		form.append('signature', build.signature.value);
		form.append('key_id', build.signature.keyId);
		form.append('archive', new Blob([archive], { type: 'application/zip' }), 'plugin.zip');
		return fetch(`${catalog.baseUrl}/api/plugins/publish`, { method: 'POST', body: form, headers: token ? { authorization: `Bearer ${token}` } : {} });
	};
	assert.equal((await rawPost(null, fixture.build)).status, 401);
	assert.deepEqual(fullSnapshot(catalog), before);
	assert.equal((await rawPost(catalog.readToken, fixture.build)).status, 403);
	assert.deepEqual(fullSnapshot(catalog), before);

	const badSignature = { ...fixture.build, minApp: '99.0.0' };
	assert.equal((await rawPost(catalog.publishToken, badSignature)).status, 400);
	assert.deepEqual(fullSnapshot(catalog), before);
	const badHash = signBuildManifest({ ...unsignedBuildPayload(fixture.build), hash: 'f'.repeat(64) }, keyPair.privateKeyPem);
	assert.equal((await rawPost(catalog.publishToken, badHash)).status, 400);
	assert.deepEqual(fullSnapshot(catalog), before);

	const admin = await fetch(`${catalog.baseUrl}/api/plugins/admin/transition`, { method: 'POST', headers: { authorization: `Bearer ${catalog.publishToken}` } });
	assert.equal(admin.status, 403);
	const readAllowed = await fetch(`${catalog.baseUrl}/api/plugins/release-set?app=0.4.0&api=1,2`, { headers: { authorization: `Bearer ${catalog.readToken}` } });
	assert.equal(readAllowed.status, 200);
	const publishCannotReadRelease = await fetch(`${catalog.baseUrl}/api/plugins/release-set?app=0.4.0&api=1,2`, { headers: { authorization: `Bearer ${catalog.publishToken}` } });
	assert.equal(publishCannotReadRelease.status, 403);
	assert.deepEqual(fullSnapshot(catalog), before);
});
