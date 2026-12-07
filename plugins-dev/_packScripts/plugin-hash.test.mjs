// Автотесты и документированные векторы канонического хеша.
// Вектор: a.txt = «A\n» → SHA-256 файла 06f961…0a0; список
// [["a.txt","06f961…0a0"]] → содержимое 057136…c0.
// Сквозной вектор CROSS_* — тот же у сайта (scripts/plugin-catalog-check.mts) и
// программы (plugin_catalog.rs, content_hash_cross_vector): одна папка → один хеш.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { canonicalManifestBytes, hashCanonicalEntries, hashPluginDirectory } from './plugin-hash.js';

const FILE_DIGEST = '06f961b802bc46ee168555f066d28f4f0e9afdf3f88174c1ee6f9de004fc30a0';
const CONTENT_DIGEST = '057136aaafd0302389f10cf32f158f638cf90d3da64051086794966e81bea7c0';

async function tempDir(t) {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-plugin-hash-'));
	t.after(() => fs.rm(dir, { recursive: true, force: true }));
	return dir;
}

async function makePayload(dir) {
	await fs.mkdir(path.join(dir, 'nested'), { recursive: true });
	await fs.writeFile(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'arbitrary', version: '0.2', apiVersion: 2 }, null, '\t') + '\n');
	await fs.writeFile(path.join(dir, 'run.js'), 'export default () => "ok";\n');
	await fs.writeFile(path.join(dir, 'nested', 'payload.bin'), Buffer.from([0, 1, 2, 255]));
}

function archiveFrom(dir, archivePath, date) {
	const zip = new AdmZip();
	zip.addLocalFolder(dir);
	for (const entry of zip.getEntries()) entry.header.time = date;
	zip.writeZip(archivePath);
}

function extract(archivePath, target) {
	new AdmZip(archivePath).extractAllTo(target, true);
}

test('документированный вектор и независимость от порядка обхода', () => {
	assert.equal(hashCanonicalEntries([['a.txt', FILE_DIGEST]]), CONTENT_DIGEST);
	assert.equal(hashCanonicalEntries([['z.txt', FILE_DIGEST], ['a.txt', FILE_DIGEST]]), hashCanonicalEntries([['a.txt', FILE_DIGEST], ['z.txt', FILE_DIGEST]]));
});

test('метаданные zip, build/hash и отдельный build.json не меняют хеш', async (t) => {
	const root = await tempDir(t);
	const first = path.join(root, 'first');
	const second = path.join(root, 'second');
	await makePayload(first);
	await fs.cp(first, second, { recursive: true });

	const manifestPath = path.join(second, 'plugin.json');
	const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
	await fs.writeFile(manifestPath, JSON.stringify({ ...manifest, build: 99, hash: 'f'.repeat(64) }, null, '\t') + '\n');
	await fs.writeFile(path.join(second, 'build.json'), '{"service":true}\n');
	await fs.writeFile(path.join(second, 'build.json.sig'), 'detached\n');

	const before = await hashPluginDirectory(first);
	assert.equal(await hashPluginDirectory(second), before);

	const zipA = path.join(root, 'a.zip');
	const zipB = path.join(root, 'b.zip');
	archiveFrom(first, zipA, new Date('2001-01-01T00:00:00Z'));
	archiveFrom(second, zipB, new Date('2030-01-01T00:00:00Z'));
	assert.notDeepEqual(await fs.readFile(zipA), await fs.readFile(zipB));

	const unpackedA = path.join(root, 'unpacked-a');
	const unpackedB = path.join(root, 'unpacked-b');
	extract(zipA, unpackedA);
	extract(zipB, unpackedB);
	assert.equal(await hashPluginDirectory(unpackedA), before);
	assert.equal(await hashPluginDirectory(unpackedB), before);
});

test('изменение любого полезного байта меняет хеш', async (t) => {
	const root = await tempDir(t);
	await makePayload(root);
	const before = await hashPluginDirectory(root);
	await fs.appendFile(path.join(root, 'run.js'), '// один байт и новая строка\n');
	assert.notEqual(await hashPluginDirectory(root), before);
});

test('изменение относительного пути при неизменных байтах меняет хеш', async (t) => {
	const root = await tempDir(t);
	await makePayload(root);
	const before = await hashPluginDirectory(root);
	await fs.rename(path.join(root, 'nested', 'payload.bin'), path.join(root, 'nested', 'renamed.bin'));
	assert.notEqual(await hashPluginDirectory(root), before);
});

// Сквозной вектор: plugin.json в любом форматировании и порядке ключей, с build/hash.
export const CROSS_PLUGIN = { version: '0.2', id: 'vector', build: 3, hash: 'f'.repeat(64), apiVersion: 2, files: { b: true, a: 1 }, name: 'Вектор' };
export const CROSS_CANONICAL = '{"apiVersion":2,"files":{"a":1,"b":true},"id":"vector","name":"Вектор","version":"0.2"}';
export const CROSS_CONTENT = '9da27cfd801deaefdf0194d937dff009a16c738fef9193bfddd1b3a952ec8323';

test('сквозной вектор: канонический plugin.json, вложенная папка и не-ASCII путь', async (t) => {
	assert.equal(canonicalManifestBytes(CROSS_PLUGIN), CROSS_CANONICAL);
	const root = await tempDir(t);
	await fs.mkdir(path.join(root, 'dir'));
	await fs.writeFile(path.join(root, 'plugin.json'), JSON.stringify(CROSS_PLUGIN, null, 2));
	await fs.writeFile(path.join(root, 'run.js'), 'export default 1;\n');
	await fs.writeFile(path.join(root, 'dir', '\u00c4.bin'), Buffer.from([0, 1, 2, 255]));
	await fs.writeFile(path.join(root, 'b.txt'), 'A\n');
	await fs.writeFile(path.join(root, 'build.json'), '{"detached":true}');
	assert.equal(await hashPluginDirectory(root), CROSS_CONTENT);
	// Линия в version — полезное содержимое: смена линии меняет хеш.
	await fs.writeFile(path.join(root, 'plugin.json'), JSON.stringify({ ...CROSS_PLUGIN, version: '0.3' }));
	assert.notEqual(await hashPluginDirectory(root), CROSS_CONTENT);
});
