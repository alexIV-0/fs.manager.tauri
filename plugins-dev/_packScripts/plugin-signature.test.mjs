import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { makeSignedPluginFixture, temporaryKeyPair } from './plugin-fixture.mjs';
import { buildSigningBytes, parseSignedBuildBytes, signBuildManifest, unsignedBuildPayload, verifyBuildManifest, verifyPluginDirectory } from './plugin-signature.js';

test('локальная подписанная фикстура fileInfo: доверие и отказ при подмене', async (t) => {
	const fixture = await makeSignedPluginFixture({ id: 'fileInfo', buildNumber: 3 });
	t.after(fixture.cleanup);
	const trusted = [fixture.keyPair.publicKeyPem];

	await t.test('действительные подпись и хеш принимаются списком доверенных ключей', async () => {
		const other = temporaryKeyPair();
		const payload = await verifyPluginDirectory({
			directory: fixture.outDir,
			build: fixture.build,
			trustedKeys: [other.publicKeyPem, ...trusted],
		});
		assert.equal(payload.id, 'fileInfo');
		assert.equal(payload.version, '0.2.3');
	});

	await t.test('на диске лежат ровно канонические подписанные байты', async () => {
		const bytes = await fs.readFile(path.join(fixture.outDir, 'build.json'));
		assert.deepEqual(bytes, buildSigningBytes(fixture.build));
		assert.deepEqual(parseSignedBuildBytes(bytes), unsignedBuildPayload(fixture.build));
		const pretty = Buffer.from(JSON.stringify(unsignedBuildPayload(fixture.build), null, 2));
		assert.throws(() => parseSignedBuildBytes(pretty), /каноническом/);
		const extra = Buffer.from(JSON.stringify({ ...unsignedBuildPayload(fixture.build), keyId: 'x' }));
		assert.throws(() => parseSignedBuildBytes(extra), /ровно поля/);
		const plugin = JSON.parse(await fs.readFile(path.join(fixture.outDir, 'plugin.json'), 'utf8'));
		assert.equal(plugin.version, '0.2', 'plugin.json хранит линию, номер — в build');
		assert.equal(plugin.build, 3);
		assert.equal(plugin.minApp, fixture.build.minApp);
	});

	await t.test('семантика полей: линия — числа через точку, minApp — semver', () => {
		const base = unsignedBuildPayload(fixture.build);
		assert.throws(() => signBuildManifest({ ...base, line: 'v0.2', version: 'v0.2.3' }, fixture.keyPair.privateKeyPem), /line/);
		assert.throws(() => signBuildManifest({ ...base, minApp: '0.4' }, fixture.keyPair.privateKeyPem), /minApp/);
		assert.throws(() => signBuildManifest({ ...base, version: '0.2.4' }, fixture.keyPair.privateKeyPem), /version/);
	});

	await t.test('изменённый полезный файл отклоняется после проверки подписи', async () => {
		const directory = path.join(path.dirname(fixture.outDir), 'tampered-file');
		await fs.cp(fixture.outDir, directory, { recursive: true });
		await fs.appendFile(path.join(directory, 'run.js'), '\n// подмена\n');
		await assert.rejects(verifyPluginDirectory({ directory, build: fixture.build, trustedKeys: trusted }), /Хеш содержимого не совпадает/);
	});

	await t.test('изменённый plugin.json отклоняется даже при действительной подписи build.json', async () => {
		const directory = path.join(path.dirname(fixture.outDir), 'tampered-manifest');
		await fs.cp(fixture.outDir, directory, { recursive: true });
		const manifestPath = path.join(directory, 'plugin.json');
		const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
		manifest.description = 'подмена';
		await fs.writeFile(manifestPath, JSON.stringify(manifest, null, '\t') + '\n');
		await assert.rejects(verifyPluginDirectory({ directory, build: fixture.build, trustedKeys: trusted }), /Хеш содержимого не совпадает/);
	});

	await t.test('изменённый подписанный манифест отклоняется', () => {
		assert.throws(() => verifyBuildManifest({ ...fixture.build, minApp: '99.0.0' }, trusted), /подпись недействительна/);
		assert.throws(() => verifyBuildManifest({ ...fixture.build, unsignedExtra: true }, trusted), /лишние поля/);
	});

	await t.test('неизвестный ключ и отсутствующая подпись отклоняются', () => {
		const unknown = temporaryKeyPair();
		const foreign = signBuildManifest(unsignedBuildPayload(fixture.build), unknown.privateKeyPem);
		assert.throws(() => verifyBuildManifest(foreign, trusted), /неизвестным ключом/);
		const { signature, ...unsigned } = fixture.build;
		assert.equal(typeof signature, 'object');
		assert.throws(() => verifyBuildManifest(unsigned, trusted), /отсутствует подпись/);
	});
});
