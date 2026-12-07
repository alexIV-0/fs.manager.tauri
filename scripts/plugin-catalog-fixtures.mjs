// Локальные подписанные наборы для use-plugin-catalog — тем же кодом, что выпуск CI:
// buildPluginV2 с назначенным номером, канонический хеш, подпись build.json и архив
// (plugins-dev/_packScripts). Формат set.json — машинная выдача сайта:
// {set, builds: [{id, line, build, hash, apiVersion, minApp, keyId, signature,
// buildJson, archive}]}, где buildJson — ровно подписанные байты, а archive — путь
// к zip рядом (вместо archiveUrl сайта). Сеть не используется.
//
//   node scripts/plugin-catalog-fixtures.mjs generate   # перезаписать fixtures
//   node scripts/plugin-catalog-fixtures.mjs check      # сверить подписи и хеши
//
// Ответ НАСТОЯЩЕГО сайта лежит отдельно — src-tauri/fixtures/plugin-catalog-site
// (пишет innovation-hub `pnpm plugins:catalog-fixture`).

import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPluginV2 } from '../plugins-dev/_packScripts/build-plugin-v2.js';
import { createPluginArchive, extractPluginArchive } from '../plugins-dev/_packScripts/plugin-archive.js';
import { hashPluginDirectory } from '../plugins-dev/_packScripts/plugin-hash.js';
import { buildSigningBytes, parseSignedBuildBytes, pluginKeyId, signBuildManifest, unsignedBuildPayload } from '../plugins-dev/_packScripts/plugin-signature.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'src-tauri', 'fixtures', 'plugin-catalog');
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** Сборка как в выпуске: реальный плагин из plugins-dev или синтетический. */
async function buildDirectory({ id, line, build, apiVersion, work }) {
	const pluginDir = path.join(root, 'plugins-dev', id);
	try {
		const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
		assert.equal(manifest.version, line, `${id}: линия исходника ${manifest.version}, ожидалась ${line}`);
		const result = await buildPluginV2({ root, pluginDir, manifest, buildNumber: build, outputRoot: work });
		return { dir: result.outDir, payload: result.build };
	} catch (error) {
		if (error?.code !== 'ENOENT') throw error;
	}
	const dir = path.join(work, `${id}@${line}.${build}`);
	await fs.mkdir(dir, { recursive: true });
	await fs.writeFile(path.join(dir, 'run.js'), 'export default async function(){ return { result: ["fixture"] }; }\n');
	await fs.writeFile(path.join(dir, 'node.json'), JSON.stringify({ id, line, title: id, hosts: ['machine'], inputs: [], outputs: [{ id: 'result', type: 'text', label: 'result' }], fields: [] }, null, '\t') + '\n');
	const manifest = { id, name: id, version: line, build, apiVersion, hosts: ['machine'], minApp: '0.4.0', files: {} };
	await fs.writeFile(path.join(dir, 'plugin.json'), JSON.stringify(manifest, null, '\t') + '\n');
	const hash = await hashPluginDirectory(dir);
	await fs.writeFile(path.join(dir, 'plugin.json'), JSON.stringify({ ...manifest, hash }, null, '\t') + '\n');
	return { dir, payload: { id, line, build, version: `${line}.${build}`, hash, apiVersion, minApp: '0.4.0' } };
}

/** Элемент набора в формате выдачи сайта (archive вместо archiveUrl). */
function setEntry(signed, archive) {
	const payload = unsignedBuildPayload(signed);
	return {
		id: payload.id,
		line: payload.line,
		build: payload.build,
		hash: payload.hash,
		apiVersion: payload.apiVersion,
		minApp: payload.minApp,
		keyId: signed.signature.keyId,
		signature: signed.signature.value,
		buildJson: buildSigningBytes(signed).toString('utf8'),
		archive,
	};
}

async function prepareBuild({ id, line = '0.2', build = 1, apiVersion = 2, privateKeyPem, work }) {
	const { dir, payload } = await buildDirectory({ id, line, build, apiVersion, work });
	const signed = signBuildManifest(payload, privateKeyPem);
	const archiveName = `${id}@${line}.${build}.zip`;
	await fs.mkdir(path.join(out, 'archives'), { recursive: true });
	await fs.writeFile(path.join(out, 'archives', archiveName), await createPluginArchive(dir));
	return { signed, entry: setEntry(signed, `archives/${archiveName}`) };
}

async function writeSet(name, number, builds) {
	await fs.writeFile(path.join(out, name), JSON.stringify({ set: number, status: 'current', builds }, null, 2) + '\n');
}

async function generate() {
	await fs.rm(out, { recursive: true, force: true });
	await fs.mkdir(out, { recursive: true });
	const work = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-catalog-fixtures-'));
	try {
		const { publicKey, privateKey } = generateKeyPairSync('ed25519');
		const privateKeyPem = privateKey.export({ format: 'pem', type: 'pkcs8' });
		const keyId = pluginKeyId(publicKey);
		const rawPublic = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
		await fs.writeFile(path.join(out, 'trusted-keys.json'), JSON.stringify([{ id: keyId, publicKey: rawPublic }], null, 2) + '\n');

		const common = { privateKeyPem, work };
		const fileInfo = await prepareBuild({ ...common, id: 'fileInfo' });
		const overlay = await prepareBuild({ ...common, id: 'overlayAndOffset' });
		const generic = await prepareBuild({ ...common, id: 'genericFixture', line: '0.1' });
		const builds = [fileInfo.entry, overlay.entry, generic.entry];
		await writeSet('set.json', 12, builds);
		await writeSet('starter-set.json', 10, builds);
		await writeSet('rollback-set.json', 11, builds);
		await writeSet('next-set.json', 13, builds);
		await writeSet('partial-set.json', 14, builds.map((b, i) => (i === 1 ? { ...b, archive: 'archives/missing.zip' } : b)));

		// Подпись испорчена, но остаётся 64 байтами base64.
		const flipped = `${fileInfo.entry.signature[0] === 'A' ? 'B' : 'A'}${fileInfo.entry.signature.slice(1)}`;
		await writeSet('bad-signature-set.json', 15, builds.map((b, i) => (i === 0 ? { ...b, signature: flipped } : b)));
		await writeSet('unknown-key-set.json', 16, builds.map((b, i) => (i === 0 ? { ...b, keyId: 'unknown-key' } : b)));
		// Изменённые подписанные байты (и поле DTO вслед за ними): подпись не сходится.
		await writeSet('modified-build-set.json', 17, builds.map((b, i) => (i === 0
			? { ...b, minApp: '0.5.0', buildJson: b.buildJson.replace('"minApp":"0.4.0"', '"minApp":"0.5.0"') }
			: b)));

		const resign = (changes) => setEntry(signBuildManifest({ ...unsignedBuildPayload(fileInfo.signed), ...changes }, privateKeyPem), fileInfo.entry.archive);
		await writeSet('bad-hash-set.json', 18, [resign({ hash: '0'.repeat(64) }), overlay.entry, generic.entry]);
		await writeSet('incompatible-v1-set.json', 19, [resign({ apiVersion: 1, minApp: '99.0.0' })]);
		await writeSet('incompatible-v2-set.json', 20, [resign({ apiVersion: 3 })]);
		console.log(`fixtures: ${out}`);
	} finally {
		await fs.rm(work, { recursive: true, force: true });
	}
}

function signatureValid(entry, keys) {
	const key = keys.find((item) => item.id === entry.keyId);
	if (!key) return false;
	const publicKey = createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(key.publicKey, 'base64')]), format: 'der', type: 'spki' });
	return verify(null, Buffer.from(entry.buildJson, 'utf8'), publicKey, Buffer.from(entry.signature, 'base64'));
}

async function archiveHash(entry) {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-catalog-fixture-check-'));
	try {
		await extractPluginArchive(await fs.readFile(path.join(out, entry.archive)), dir);
		return await hashPluginDirectory(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

async function check() {
	const keys = JSON.parse(await fs.readFile(path.join(out, 'trusted-keys.json'), 'utf8'));
	const readSet = async (name) => JSON.parse(await fs.readFile(path.join(out, name), 'utf8'));
	const valid = await readSet('set.json');
	assert.equal(valid.builds.length, 3);
	for (const entry of valid.builds) {
		assert(signatureValid(entry, keys), `подпись ${entry.id}`);
		const signed = parseSignedBuildBytes(Buffer.from(entry.buildJson, 'utf8'));
		for (const field of ['id', 'line', 'build', 'hash', 'apiVersion', 'minApp']) assert.equal(entry[field], signed[field], `${entry.id}.${field}`);
		assert.equal(await archiveHash(entry), entry.hash, `хеш ${entry.id}`);
	}
	for (const name of ['bad-signature-set.json', 'unknown-key-set.json', 'modified-build-set.json']) {
		const bad = await readSet(name);
		assert(!signatureValid(bad.builds[0], keys), `${name} должен отклоняться`);
	}
	const badHash = await readSet('bad-hash-set.json');
	assert(signatureValid(badHash.builds[0], keys));
	assert.notEqual(await archiveHash(badHash.builds[0]), badHash.builds[0].hash);
	for (const name of ['incompatible-v1-set.json', 'incompatible-v2-set.json']) {
		const incompatible = await readSet(name);
		assert(signatureValid(incompatible.builds[0], keys));
		assert(incompatible.builds[0].apiVersion === 3 || incompatible.builds[0].minApp === '99.0.0');
	}
	console.log('fixture checks: OK (network: not used)');
}

const mode = process.argv[2] ?? 'check';
if (mode === 'generate') await generate();
else if (mode === 'check') await check();
else throw new Error(`неизвестный режим ${mode}`);
