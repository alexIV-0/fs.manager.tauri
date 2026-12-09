// Стартовый набор установщика (use-plugin-catalog 5.2) и системные плагины (5.1).
// Каталог — in-memory mock с форматом сайта; ключи — одноразовые, боевой ключ
// проверяется только как файл. Сеть наружу не используется.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { temporaryKeyPair, fixtureRoot } from './plugin-fixture.mjs';
import { createMockCatalog } from './plugin-mock-catalog.mjs';
import { listPublishablePluginIds, publishPlugins } from './plugin-publish.js';
import { signBuildManifest, unsignedBuildPayload, parseSignedBuildBytes } from './plugin-signature.js';
import {
	compareAppVersions,
	fetchReleaseSet,
	prepareStarterSet,
	programApiVersions,
	programKeyEntry,
	readTrustedKeys,
	TRUSTED_KEYS_FILE,
	verifyStarterDir,
} from './starter-set.mjs';
import { buildSystemPlugins, checkSystemPlugins } from './build-system-plugins.mjs';

const SCRIPT = path.join(fixtureRoot, 'plugins-dev', '_packScripts', 'starter-set.mjs');

/** CLI асинхронно: mock-каталог живёт в этом же процессе и должен успевать отвечать. */
function runCli(args, env) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: fixtureRoot, env });
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (d) => (stdout += d));
		child.stderr.on('data', (d) => (stderr += d));
		child.on('error', reject);
		child.on('close', (status) => resolve({ status, stdout, stderr }));
	});
}

async function tempDir(t, prefix) {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
	t.after(() => fs.rm(dir, { recursive: true, force: true }));
	return dir;
}

/** Каталог с двумя опубликованными сборками и текущим набором из них. */
async function catalogWithCurrent(t) {
	const keyPair = temporaryKeyPair();
	const catalog = await createMockCatalog({ trustedKeys: [keyPair.publicKeyPem] });
	t.after(catalog.close);
	await publishPlugins({
		root: fixtureRoot,
		ids: ['fileInfo', 'overlayAndOffset'],
		baseUrl: catalog.baseUrl,
		token: catalog.publishToken,
		privateKeyPem: keyPair.privateKeyPem,
		dryRun: false,
	});
	const number = catalog.makeCurrent();
	// Ключи в формате программы (src-tauri/plugin-trusted-keys.json): файл, не ответ сайта.
	const work = await tempDir(t, 'ffw-starter-keys-');
	const keysFile = path.join(work, 'keys.json');
	await fs.writeFile(keysFile, JSON.stringify([programKeyEntry(keyPair.publicKeyPem)]));
	return { catalog, keyPair, number, keysFile, trustedKeys: await readTrustedKeys(keysFile) };
}

async function starterFrom(catalog, trustedKeys, outDir) {
	const delivery = await fetchReleaseSet({ baseUrl: catalog.baseUrl, token: catalog.readToken, app: '0.4.0', api: [1, 2] });
	return prepareStarterSet({ delivery, trustedKeys, app: '0.4.0', api: [1, 2], outDir });
}

test('starter: dry-run на mock-каталоге кладёт set.json и ровно сборки набора', async (t) => {
	const { catalog, number, trustedKeys } = await catalogWithCurrent(t);
	const out = path.join(await tempDir(t, 'ffw-starter-'), 'plugins', 'starter');
	const report = await starterFrom(catalog, trustedKeys, out);

	const expectedKeys = catalog.database.builds.map((b) => `${b.pluginId}@${b.line}.${b.build}`).sort();
	assert.equal(expectedKeys.length, 2);
	assert.deepEqual((await fs.readdir(out)).sort(), [...expectedKeys, 'set.json'].sort(), 'ровно set.json и сборки набора');
	assert.deepEqual(report.builds.map((b) => b.key).sort(), expectedKeys);
	assert.deepEqual(await fs.readdir(path.dirname(out)), ['starter'], 'временных папок рядом не остаётся');

	// set.json — в форме PluginSet программы: номер, подписанные байты без пересборки, без ссылок.
	const setJson = JSON.parse(await fs.readFile(path.join(out, 'set.json'), 'utf8'));
	assert.equal(setJson.number, number);
	assert.equal(setJson.builds.length, 2);
	for (const build of setJson.builds) {
		const stored = catalog.database.builds.find((b) => b.pluginId === build.id);
		assert.equal(build.buildJson, stored.buildJson);
		assert.equal(build.signature, stored.signature);
		assert.equal(build.archiveUrl, undefined, 'часовые ссылки в установщик не попадают');
		assert.deepEqual(Object.keys(build).sort(), ['apiVersion', 'build', 'buildId', 'buildJson', 'hash', 'id', 'keyId', 'line', 'minApp', 'signature']);
		const payload = parseSignedBuildBytes(Buffer.from(build.buildJson));
		const manifest = JSON.parse(await fs.readFile(path.join(out, `${build.id}@${payload.version}`, 'plugin.json'), 'utf8'));
		assert.equal(manifest.hash, payload.hash);
		assert.equal(manifest.build, payload.build);
	}
	// Проверка без сети (то, что делает задача сборки после передачи набора).
	const verified = await verifyStarterDir({ dir: out, trustedKeys, app: '0.4.0', api: [1, 2] });
	assert.equal(verified.set, number);
	// Только release-set и архивы; ни одного POST и ни одного publish-запроса чтения.
	const reads = catalog.requests.filter((r) => r.path.startsWith('/api/plugins/release-set') || r.path.startsWith('/archives/'));
	assert.equal(reads.filter((r) => r.path.startsWith('/archives/')).length, 2);
});

test('starter: подмена подписи — ошибка до скачивания, папка не создаётся', async (t) => {
	const { catalog, trustedKeys } = await catalogWithCurrent(t);
	const intruder = temporaryKeyPair();
	const stored = catalog.database.builds[0];
	const forged = signBuildManifest(unsignedBuildPayload(parseSignedBuildBytes(Buffer.from(stored.buildJson))), intruder.privateKeyPem);
	stored.signature = forged.signature.value; // keyId прежний — подпись не сходится
	const out = path.join(await tempDir(t, 'ffw-starter-sig-'), 'starter');
	await assert.rejects(starterFrom(catalog, trustedKeys, out), /подпись недействительна/);
	await assert.rejects(fs.access(out));
	assert.equal(catalog.requests.filter((r) => r.path.startsWith('/archives/')).length, 0, 'ни одного архива не скачано');

	// Ключ из ответа не помогает: чужой keyId — неизвестный ключ.
	stored.keyId = forged.signature.keyId;
	await assert.rejects(starterFrom(catalog, trustedKeys, out), /неизвестным ключом/);
	await assert.rejects(fs.access(out));
});

test('starter: подмена архива (хеш) — ошибка, прежний starter не тронут', async (t) => {
	const { catalog, trustedKeys } = await catalogWithCurrent(t);
	const out = path.join(await tempDir(t, 'ffw-starter-hash-'), 'starter');
	await starterFrom(catalog, trustedKeys, out);
	const before = (await fs.readdir(out)).sort();

	// Тот же архив с изменённым run.js: подпись build.json верна, содержимое — нет.
	const object = catalog.storage[0];
	const zip = new AdmZip(object.bytes);
	const run = zip.getEntry('run.js');
	zip.updateFile(run, Buffer.concat([run.getData(), Buffer.from('\n// подмена\n')]));
	object.bytes = zip.toBuffer();
	await assert.rejects(starterFrom(catalog, trustedKeys, out), /Хеш содержимого не совпадает/);
	assert.deepEqual((await fs.readdir(out)).sort(), before, 'прежний набор на месте');
	assert.deepEqual((await fs.readdir(path.dirname(out))).sort(), ['starter'], 'временное убрано');
});

test('starter: неполный набор (архив не отдаётся) и пустой current — ошибка', async (t) => {
	const { catalog, trustedKeys } = await catalogWithCurrent(t);
	const out = path.join(await tempDir(t, 'ffw-starter-partial-'), 'starter');
	catalog.storage.splice(1, 1);
	await assert.rejects(starterFrom(catalog, trustedKeys, out), /HTTP 404/);
	await assert.rejects(fs.access(out));

	catalog.database.current = { number: 99, buildKeys: [] };
	await assert.rejects(starterFrom(catalog, trustedKeys, out), /набор 99 пуст/);
});

test('starter: несовместимая сборка и дубль линии отклоняются', async (t) => {
	const { catalog, trustedKeys } = await catalogWithCurrent(t);
	const delivery = await fetchReleaseSet({ baseUrl: catalog.baseUrl, token: catalog.readToken, app: '0.4.0', api: [1, 2] });
	const out = path.join(await tempDir(t, 'ffw-starter-compat-'), 'starter');
	// Программа 0.3.9 не может выполнить сборку minApp 0.4.0 — в её установщик она не идёт.
	await assert.rejects(prepareStarterSet({ delivery, trustedKeys, app: '0.3.9', api: [1, 2], outDir: out }), /minApp=0\.4\.0/);
	await assert.rejects(prepareStarterSet({ delivery, trustedKeys, app: '0.4.0', api: [1], outDir: out }), /apiVersion=2/);
	const doubled = { ...delivery, builds: [delivery.builds[0], delivery.builds[0]] };
	await assert.rejects(prepareStarterSet({ delivery: doubled, trustedKeys, app: '0.4.0', api: [1, 2], outDir: out }), /дважды линия/);
	await assert.rejects(fs.access(out));
});

test('starter: verify-only ловит лишнюю папку и правку файла', async (t) => {
	const { catalog, trustedKeys } = await catalogWithCurrent(t);
	const out = path.join(await tempDir(t, 'ffw-starter-verify-'), 'starter');
	await starterFrom(catalog, trustedKeys, out);
	await fs.mkdir(path.join(out, 'extra@0.1.1'));
	await assert.rejects(verifyStarterDir({ dir: out, trustedKeys, app: '0.4.0', api: [1, 2] }), /лишнее: extra@0\.1\.1/);
	await fs.rm(path.join(out, 'extra@0.1.1'), { recursive: true });
	const [first] = (await fs.readdir(out)).filter((n) => n !== 'set.json');
	await fs.appendFile(path.join(out, first, 'run.js'), '\n// правка\n');
	await assert.rejects(verifyStarterDir({ dir: out, trustedKeys, app: '0.4.0', api: [1, 2] }), /Хеш содержимого не совпадает/);
});

test('starter CLI: без секретов — ошибка, с --allow-empty — понятный пропуск', async (t) => {
	const out = path.join(await tempDir(t, 'ffw-starter-cli-'), 'starter');
	const env = { ...process.env };
	delete env.YUVER_PLUGIN_CATALOG_URL;
	delete env.YUVER_PLUGIN_READ_TOKEN;
	const run = (args) => runCli(['--out', out, ...args], env);

	const strict = await run([]);
	assert.equal(strict.status, 1);
	assert.match(strict.stderr, /Нет YUVER_PLUGIN_CATALOG_URL, YUVER_PLUGIN_READ_TOKEN: стартовый набор обязателен/);
	await assert.rejects(fs.access(out));

	const lenient = await run(['--allow-empty']);
	assert.equal(lenient.status, 0, lenient.stderr);
	assert.match(lenient.stderr, /Стартовый набор пропущен \(--allow-empty\)/);
	assert.equal(JSON.parse(lenient.stdout).skipped, true);
	await assert.rejects(fs.access(out));
});

test('starter CLI: настоящий запрос к mock-каталогу с ключом из файла', async (t) => {
	const { catalog, keysFile } = await catalogWithCurrent(t);
	const out = path.join(await tempDir(t, 'ffw-starter-cli-live-'), 'starter');
	const env = { ...process.env, YUVER_PLUGIN_CATALOG_URL: catalog.baseUrl, YUVER_PLUGIN_READ_TOKEN: catalog.readToken };
	const res = await runCli(['--out', out, '--trusted-keys', keysFile, '--app', '0.4.0'], env);
	assert.equal(res.status, 0, res.stderr);
	assert.equal(JSON.parse(res.stdout).builds.length, 2);
	assert.doesNotMatch(res.stdout + res.stderr, new RegExp(catalog.readToken), 'токен не попадает в журнал');
	const verify = await runCli(['--out', out, '--trusted-keys', keysFile, '--app', '0.4.0', '--verify-only'], env);
	assert.equal(verify.status, 0, verify.stderr);
	// Боевой ключ fixture-подписи не принимает.
	const prod = await runCli(['--out', out, '--app', '0.4.0', '--verify-only'], env);
	assert.equal(prod.status, 1);
	assert.match(prod.stderr, /неизвестным ключом/);
	// Токен публикации release-set не читает.
	const wrongToken = await runCli(['--out', out, '--trusted-keys', keysFile, '--app', '0.4.0'], { ...env, YUVER_PLUGIN_READ_TOKEN: catalog.publishToken });
	assert.equal(wrongToken.status, 1);
	assert.match(wrongToken.stderr, /HTTP 403/);
});

test('боевой ключ — один файл для программы и CI, id выведен из ключа', async () => {
	const keys = await readTrustedKeys(path.join(fixtureRoot, TRUSTED_KEYS_FILE));
	assert.deepEqual(keys.map((k) => k.keyId), ['45c299c04cf1a5455203cf2faf8339b080bded41a1b1c3624967398c7e447a06']);
	const rust = await fs.readFile(path.join(fixtureRoot, 'src-tauri', 'src', 'commands', 'plugin_catalog.rs'), 'utf8');
	assert.match(rust, /include_str!\("\.\.\/\.\.\/plugin-trusted-keys\.json"\)/, 'программа вшивает тот же файл');
	assert.deepEqual(await programApiVersions(fixtureRoot), [1, 2]);
	assert.ok(compareAppVersions('0.4.0', '0.4.0-beta.1') > 0);
	assert.ok(compareAppVersions('0.3.9', '0.4.0') < 0);
});

test('системные плагины собираются в ресурсы и не публикуются каталогом', async (t) => {
	const out = path.join(await tempDir(t, 'ffw-system-'), 'system');
	const keys = await buildSystemPlugins({ root: fixtureRoot, outDir: out });
	assert.deepEqual(keys, ['remoteWorker@1.0.0', 'updater@1.0.0']);
	assert.deepEqual(await checkSystemPlugins({ root: fixtureRoot, outDir: out }), keys);
	await fs.mkdir(path.join(out, 'stray@0.1'));
	await assert.rejects(checkSystemPlugins({ root: fixtureRoot, outDir: out }), /ожидались/);

	const publishable = await listPublishablePluginIds(fixtureRoot);
	assert.ok(!publishable.includes('updater') && !publishable.includes('remoteWorker'));
	await assert.rejects(
		publishPlugins({ root: fixtureRoot, ids: ['updater'], privateKeyPem: temporaryKeyPair().privateKeyPem, dryRun: true, offlineState: true }),
		/не публикуется/,
	);
});
