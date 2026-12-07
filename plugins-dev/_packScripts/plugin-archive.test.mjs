import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { createPluginArchive, verifyPluginArchive } from './plugin-archive.js';
import { makeSignedPluginFixture, temporaryKeyPair } from './plugin-fixture.mjs';
import { hashPluginDirectory } from './plugin-hash.js';

test('одна локальная подписанная фикстура набора: fileInfo, затем overlayAndOffset', async (t) => {
	const setRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-local-release-set-'));
	t.after(() => fs.rm(setRoot, { recursive: true, force: true }));
	const keyPair = temporaryKeyPair();
	const trustedKeys = [keyPair.publicKeyPem];
	const expectedOrder = ['fileInfo', 'overlayAndOffset'];
	const actualOrder = [];

	for (const id of expectedOrder) {
		const fixture = await makeSignedPluginFixture({ id, buildNumber: 4, keyPair });
		t.after(fixture.cleanup);
		const archive = await createPluginArchive(fixture.outDir);
		const archivePath = path.join(setRoot, `${id}@0.2.4.zip`);
		await fs.writeFile(archivePath, archive);
		assert.equal(new AdmZip(archive).getEntries().some((entry) => entry.entryName === 'build.json'), false);

		const verified = await verifyPluginArchive({ archive, build: fixture.build, trustedKeys, destinationRoot: setRoot });
		t.after(verified.cleanup);
		assert.equal(verified.payload.id, id);
		assert.equal(verified.payload.version, '0.2.4');
		assert.equal(await hashPluginDirectory(verified.directory), fixture.build.hash);
		actualOrder.push(verified.payload.id);
	}
	assert.deepEqual(actualOrder, expectedOrder);
});

test('общая проверка архива отклоняет подменённый файл после подписи', async (t) => {
	const fixture = await makeSignedPluginFixture({ id: 'fileInfo', buildNumber: 5 });
	t.after(fixture.cleanup);
	const archive = await createPluginArchive(fixture.outDir);
	const zip = new AdmZip(archive);
	zip.updateFile('run.js', Buffer.from('export default () => ({text:["tampered"]});\n'));
	await assert.rejects(
		verifyPluginArchive({ archive: zip.toBuffer(), build: fixture.build, trustedKeys: [fixture.keyPair.publicKeyPem] }),
		/Хеш содержимого не совпадает/,
	);
});
