// Выпуск старых линий v1 (release-legacy-plugins.mjs; use-plugin-catalog, задача 7.1):
//   - поиск линий по истории git и таблица старых типов — на временном репозитории;
//   - детерминизм: тот же исходник из разных папок — один хеш и те же байты, путей нет;
//   - сборка берёт общий код ИЗ РЕВИЗИИ, рабочее дерево и индекс не трогает;
//   - dry-run и публикация на mock-каталоге (plugin-mock-catalog.mjs), повтор — skip по хешу;
//   - на настоящей истории (нужна полная, на неглубокой выгрузке CI — пропуск): copyFile 0.1
//     с типом copyItem, таблица LEGACY_NODE_TYPES = история, сверка с distr-plugins.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { extractPluginArchive } from './plugin-archive.js';
import { temporaryKeyPair } from './plugin-fixture.mjs';
import { createMockCatalog } from './plugin-mock-catalog.mjs';
import { RELEASE_0_3_REV, buildLegacyLine, compareWithLocal, legacyNodeTypeTable, listLegacyLines, publishLegacyPlugins } from './release-legacy-plugins.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function git(cwd, ...args) {
	const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
	if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
	return result.stdout.trim();
}

async function write(root, rel, content) {
	await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
	await fs.writeFile(path.join(root, rel), typeof content === 'string' ? content : JSON.stringify(content, null, '\t') + '\n');
}

const v1Manifest = (id, main, version = '0.1') => ({ id, name: id, description: '', version, apiVersion: 1, type: ['nodeui', 'processing'], main, ui: 'ui.json', external: [] });
const GREET_V1 = 'export function greet(name: string): string {\n\treturn `from-v1-revision, ${name}`;\n}\n';

/**
 * Временный репозиторий: demoCopy 0.1 (v1, тип ноды demoItem ≠ id, вшивает src/) переведён
 * на v2 0.2; stillV1 так и остался v1; newV2 — v2 без истории v1; updater — системный. После
 * перевода общий код меняется коммитом и ещё раз — без коммита (грязное рабочее дерево).
 */
async function fixtureRepo(t) {
	const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-legacy-repo-')));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	git(root, 'init', '-q');
	await write(root, 'tsconfig.json', { compilerOptions: { target: 'ESNext' }, include: ['src'] });
	await write(root, 'plugins-dev/tsconfig.json', { compilerOptions: { target: 'ESNext' } });
	await write(root, 'src/Utils/greet.ts', GREET_V1);
	await write(root, 'plugins-dev/demoCopy/plugin.json', v1Manifest('demoCopy', 'demoCopy.js'));
	await write(
		root,
		'plugins-dev/demoCopy/demoCopy.ts',
		"import path from 'path';\nimport { greet } from '../../src/Utils/greet';\n\nexport async function demoCopyFunc(item: { name: string }): Promise<string[]> {\n\treturn [greet(path.basename(item.name))];\n}\n",
	);
	await write(root, 'plugins-dev/demoCopy/ui.json', { type: 'demoItem', data: { label: 'Demo Copy', properties: [] } });
	await write(root, 'plugins-dev/stillV1/plugin.json', v1Manifest('stillV1', 'stillV1.js'));
	await write(root, 'plugins-dev/stillV1/stillV1.ts', 'export async function stillV1Func(): Promise<string[]> {\n\treturn [];\n}\n');
	await write(root, 'plugins-dev/stillV1/ui.json', { type: 'stillV1', data: { label: 'Still', properties: [] } });
	await write(root, 'plugins-dev/updater/plugin.json', { ...v1Manifest('updater', 'updater.js', '1.0.0'), type: ['system'] });
	await write(root, 'plugins-dev/updater/updater.ts', 'export const v = 1;\n');
	git(root, 'add', '-A');
	git(root, 'commit', '-q', '-m', 'v1');
	const v1Rev = git(root, 'rev-parse', 'HEAD');

	await fs.rm(path.join(root, 'plugins-dev', 'demoCopy'), { recursive: true });
	await write(root, 'plugins-dev/demoCopy/plugin.json', { id: 'demoCopy', name: 'demoCopy', version: '0.2', apiVersion: 2 });
	await write(root, 'plugins-dev/demoCopy/node.ts', 'export default {};\n');
	await write(root, 'plugins-dev/newV2/plugin.json', { id: 'newV2', name: 'newV2', version: '0.1', apiVersion: 2 });
	git(root, 'add', '-A');
	git(root, 'commit', '-q', '-m', 'demoCopy → v2');

	await write(root, 'src/Utils/greet.ts', 'export function greet(name: string): string {\n\treturn `after-conversion, ${name}`;\n}\n');
	git(root, 'commit', '-q', '-am', 'общий код после перевода');
	await write(root, 'src/Utils/greet.ts', 'export function greet(): string {\n\treturn "dirty-worktree";\n}\n');
	return { root, v1Rev };
}

/** Строки, по которым видно машину сборщика. */
function leakMarkers(extra) {
	const markers = new Set(['/Users/', '/home/', 'sourceMappingURL']);
	const home = os.homedir();
	if (home && home.length > 3) markers.add(home);
	for (const value of extra) markers.add(value);
	return [...markers];
}

async function listFiles(dir, rel = '') {
	const out = [];
	for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
		const relPath = rel ? `${rel}/${entry.name}` : entry.name;
		if (entry.isDirectory()) out.push(...(await listFiles(dir, relPath)));
		else out.push(relPath);
	}
	return out.sort();
}

function isShallow(root) {
	return spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8' }).stdout.trim() === 'true';
}

function hasCommit(root, rev) {
	return spawnSync('git', ['cat-file', '-e', `${rev}^{commit}`], { cwd: root }).status === 0;
}

test('история: старые линии v1, пропуски и таблица старых типов', async (t) => {
	const { root, v1Rev } = await fixtureRepo(t);
	const { lines, skipped } = listLegacyLines(root, { releaseRev: null });
	assert.deepEqual(
		lines.map(({ id, folder, line, rev, source, latestV1Rev, main, uiType }) => ({ id, folder, line, rev, source, latestV1Rev, main, uiType })),
		[
			{ id: 'demoCopy', folder: 'demoCopy', line: '0.1', rev: v1Rev, source: 'latest-v1', latestV1Rev: v1Rev, main: 'demoCopy.js', uiType: 'demoItem' },
			{ id: 'stillV1', folder: 'stillV1', line: '0.1', rev: v1Rev, source: 'latest-v1', latestV1Rev: v1Rev, main: 'stillV1.js', uiType: 'stillV1' },
		],
	);
	assert.deepEqual(
		skipped.map(({ folder, reason }) => [folder, reason]),
		[
			['newV2', 'v1-линии в истории нет'],
			['updater', 'системный плагин — в бандле программы, не в каталоге'],
		],
	);
	assert.deepEqual(legacyNodeTypeTable(root), { demoItem: 'demoCopy' });

	// Выпуск: там, где в нём та же линия v1 с той же папкой, исходник — из выпуска.
	const fromRelease = listLegacyLines(root, { releaseRev: v1Rev }).lines;
	assert.deepEqual(fromRelease.map((l) => [l.id, l.source, l.rev]), [
		['demoCopy', 'release-0.3', v1Rev],
		['stillV1', 'release-0.3', v1Rev],
	]);
	// В HEAD demoCopy уже v2 — выпуск не подходит, остаётся последняя v1-ревизия.
	const head = git(root, 'rev-parse', 'HEAD');
	assert.deepEqual(listLegacyLines(root, { releaseRev: head }).lines.map((l) => [l.id, l.source, l.rev]), [
		['demoCopy', 'latest-v1', v1Rev],
		['stillV1', 'release-0.3', head],
	]);
});

test('сборка: общий код из ревизии, тот же хеш и байты из разных папок, рабочее дерево не тронуто', async (t) => {
	const { root, v1Rev } = await fixtureRepo(t);
	const statusBefore = git(root, 'status', '--porcelain');
	const dirtyBefore = await fs.readFile(path.join(root, 'src/Utils/greet.ts'), 'utf8');
	const sandbox = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-legacy-build-')));
	t.after(() => fs.rm(sandbox, { recursive: true, force: true }));
	const entry = listLegacyLines(root, { releaseRev: null }).lines.find((l) => l.id === 'demoCopy');
	assert.equal(entry.rev, v1Rev);

	const results = [];
	const previous = process.cwd();
	for (const [workspace, cwd] of [
		[path.join(sandbox, 'a'), root],
		[path.join(sandbox, 'b', 'nested', 'deeper', 'workspace'), os.tmpdir()],
	]) {
		process.chdir(cwd);
		try {
			results.push(await buildLegacyLine({ root, entry, workspace }));
		} finally {
			process.chdir(previous);
		}
	}
	const [a, b] = results;
	assert.match(a.hash, /^[0-9a-f]{64}$/);
	assert.equal(a.hash, b.hash);
	assert.deepEqual(await listFiles(a.outDir), ['demoCopy.js', 'plugin.json', 'ui.json']);
	assert.deepEqual(await listFiles(b.outDir), await listFiles(a.outDir));
	for (const file of await listFiles(a.outDir)) {
		assert.deepEqual(await fs.readFile(path.join(b.outDir, file)), await fs.readFile(path.join(a.outDir, file)), file);
	}
	const code = await fs.readFile(path.join(a.outDir, 'demoCopy.js'), 'utf8');
	assert.match(code, /from-v1-revision/, 'общий код — из ревизии v1, не из HEAD и не из рабочего дерева');
	assert.doesNotMatch(code, /after-conversion|dirty-worktree/);
	assert.match(code, /^\/\/ plugins-dev\/demoCopy\/demoCopy\.ts$/m, 'заголовки модулей — от корня выгрузки');
	for (const file of await listFiles(a.outDir)) {
		const text = await fs.readFile(path.join(a.outDir, file), 'utf8');
		for (const marker of leakMarkers([root, sandbox])) assert.equal(text.includes(marker), false, `${file}: ${marker}`);
	}
	assert.deepEqual(a.manifest, { ...v1Manifest('demoCopy', 'demoCopy.js'), minApp: '0.4.0' });
	assert.equal(a.uiType, 'demoItem');
	assert.equal(git(root, 'status', '--porcelain'), statusBefore, 'индекс и рабочее дерево не меняются');
	assert.equal(await fs.readFile(path.join(root, 'src/Utils/greet.ts'), 'utf8'), dirtyBefore);

	// Сверка с локальной dev-сборкой: карта исходников не считается, остальное — да.
	const local = path.join(sandbox, 'distr', 'demoCopy@0.1');
	await fs.cp(a.outDir, local, { recursive: true });
	await fs.appendFile(path.join(local, 'demoCopy.js'), '//# sourceMappingURL=data:application/json;base64,e30=\n');
	await fs.writeFile(path.join(local, 'plugin.json'), JSON.stringify(v1Manifest('demoCopy', 'demoCopy.js'), null, 2));
	assert.deepEqual(await compareWithLocal({ outDir: a.outDir, localDir: local, main: 'demoCopy.js' }), { status: 'same', details: [] });
	await write(local, 'ui.json', { type: 'otherType', data: {} });
	await write(local, '.DS_Store', 'junk');
	const differs = await compareWithLocal({ outDir: a.outDir, localDir: local, main: 'demoCopy.js' });
	assert.equal(differs.status, 'differs');
	assert.deepEqual(differs.details.map((d) => d.split(':')[0]), ['только в локальной', 'ui.json']);
	assert.equal((await compareWithLocal({ outDir: a.outDir, localDir: path.join(sandbox, 'нет'), main: 'demoCopy.js' })).status, 'missing');
});

test('mock-каталог: dry-run без POST, публикация v1-линии, повтор — skip по хешу', async (t) => {
	const { root } = await fixtureRepo(t);
	const keyPair = temporaryKeyPair();
	const catalog = await createMockCatalog({ trustedKeys: [keyPair.publicKeyPem] });
	t.after(catalog.close);
	const compareRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-legacy-compare-'));
	t.after(() => fs.rm(compareRoot, { recursive: true, force: true }));
	const options = { root, ids: ['demoCopy'], baseUrl: catalog.baseUrl, token: catalog.publishToken, privateKeyPem: keyPair.privateKeyPem, releaseRev: null, compareRoot };

	const offline = await publishLegacyPlugins({ ...options, baseUrl: undefined, token: undefined, offlineState: true });
	assert.deepEqual(offline.items.map(({ id, line, action, status, build, version, offline: off }) => ({ id, line, action, status, build, version, off })), [
		{ id: 'demoCopy', line: '0.1', action: 'publish', status: 'planned', build: 1, version: '0.1.1', off: true },
	]);
	assert.equal(catalog.requests.length, 0, 'offline-state не обращается к каталогу');

	const dry = await publishLegacyPlugins({ ...options, dryRun: true });
	assert.equal(dry.items[0].status, 'planned');
	assert.equal(dry.items[0].hash, offline.items[0].hash);
	assert.equal(dry.items[0].uiType, 'demoItem');
	assert.equal(dry.items[0].compare.status, 'missing');
	assert.equal(catalog.requests.filter((r) => r.method === 'POST').length, 0);
	assert.equal(catalog.database.builds.length, 0);

	const published = await publishLegacyPlugins({ ...options, dryRun: false });
	assert.deepEqual(published.items.map(({ id, line, status, build, draft, apiVersion }) => ({ id, line, status, build, draft, apiVersion })), [
		{ id: 'demoCopy', line: '0.1', status: 'published', build: 1, draft: 1, apiVersion: 1 },
	]);
	assert.equal(catalog.database.builds.length, 1);
	const stored = catalog.database.builds[0];
	assert.deepEqual([stored.pluginId, stored.line, stored.build, stored.apiVersion, stored.minApp, stored.hash], ['demoCopy', '0.1', 1, '1', '0.4.0', dry.items[0].hash]);

	// Архив склада — обычная v1-сборка: plugin.json с main/ui и номером, ui.json со старым типом.
	const unpacked = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-legacy-unpacked-'));
	t.after(() => fs.rm(unpacked, { recursive: true, force: true }));
	await extractPluginArchive(catalog.storage[0].bytes, unpacked);
	assert.deepEqual(await listFiles(unpacked), ['demoCopy.js', 'plugin.json', 'ui.json']);
	const manifest = JSON.parse(await fs.readFile(path.join(unpacked, 'plugin.json'), 'utf8'));
	assert.deepEqual(manifest, { ...v1Manifest('demoCopy', 'demoCopy.js'), minApp: '0.4.0', build: 1, hash: stored.hash });
	assert.equal(JSON.parse(await fs.readFile(path.join(unpacked, 'ui.json'), 'utf8')).type, 'demoItem');

	const posts = catalog.requests.filter((r) => r.method === 'POST').length;
	const repeat = await publishLegacyPlugins({ ...options, dryRun: false });
	assert.deepEqual(repeat.items.map(({ status, action, build }) => ({ status, action, build })), [{ status: 'skipped', action: 'skip', build: 1 }]);
	assert.equal(catalog.requests.filter((r) => r.method === 'POST').length, posts, 'повтор с тем же хешем не отправляет POST');
	assert.equal(catalog.database.builds.length, 1);

	await assert.rejects(publishLegacyPlugins({ ...options, ids: ['newV2'] }), /нет старой линии.*v1-линии в истории нет/);
	await assert.rejects(publishLegacyPlugins({ ...options, ids: ['updater'] }), /нет старой линии.*системный/);
	await assert.rejects(publishLegacyPlugins({ ...options, offlineState: true, dryRun: false }), /offline-state/);
});

/** LEGACY_NODE_TYPES из src/NODE_WIN/utils/legacyNodeTypes.ts (модуль без импортов). */
async function legacyTableOfApp() {
	const source = await fs.readFile(path.join(repoRoot, 'src/NODE_WIN/utils/legacyNodeTypes.ts'), 'utf8');
	const { code } = await esbuild.transform(source, { loader: 'ts', format: 'esm' });
	return (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).LEGACY_NODE_TYPES;
}

test('настоящая история: линии, copyFile 0.1 с типом copyItem, таблица NODE_WIN = история', async (t) => {
	if (isShallow(repoRoot) || !hasCommit(repoRoot, RELEASE_0_3_REV)) {
		t.skip('неглубокой выгрузке не хватает истории git');
		return;
	}
	const { lines, skipped } = listLegacyLines(repoRoot);
	const byId = new Map(lines.map((l) => [l.id, l]));
	const copyFile = byId.get('copyFile');
	assert.deepEqual([copyFile.line, copyFile.uiType, copyFile.main, copyFile.source, copyFile.rev], ['0.1', 'copyItem', 'copyFile.js', 'release-0.3', RELEASE_0_3_REV]);
	for (const id of ['loop', 'finder', 'autoTGcollect', 'txt2string', 'aeProcess']) assert.equal(byId.get(id)?.line, '0.1', id);
	assert.equal(byId.get('AIcomfyUI')?.line, '0.2', 'у AI-плагинов последняя v1-линия — 0.2');
	for (const id of ['cutSegment', 'updater', 'remoteWorker']) {
		assert.equal(byId.has(id), false, id);
		assert.equal(skipped.some((s) => s.folder === id), true, id);
	}
	const table = legacyNodeTypeTable(repoRoot);
	assert.deepEqual({ ...(await legacyTableOfApp()) }, table, 'LEGACY_NODE_TYPES = `release-legacy-plugins.mjs --types`');
	for (const line of lines) {
		if (line.uiType && line.uiType !== line.id) assert.equal(table[line.uiType], line.id, `${line.id}@${line.line}`);
	}
});

test('настоящая история: copyFile 0.1 детерминирован (node_modules ссылкой) и совпадает с distr-plugins', async (t) => {
	if (isShallow(repoRoot) || !hasCommit(repoRoot, RELEASE_0_3_REV)) {
		t.skip('неглубокой выгрузке не хватает истории git');
		return;
	}
	const sandbox = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-legacy-real-')));
	t.after(() => fs.rm(sandbox, { recursive: true, force: true }));
	const entry = listLegacyLines(repoRoot).lines.find((l) => l.id === 'copyFile');
	const a = await buildLegacyLine({ root: repoRoot, entry, workspace: path.join(sandbox, 'a') });
	const b = await buildLegacyLine({ root: repoRoot, entry, workspace: path.join(sandbox, 'b', 'c', 'd') });
	assert.equal(a.hash, b.hash);
	assert.equal(a.uiType, 'copyItem');
	const code = await fs.readFile(path.join(a.outDir, 'copyFile.js'), 'utf8');
	assert.match(code, /^\/\/ node_modules\/nanoid\//m, 'пакет из node_modules — от корня, ссылка не раскрыта');
	for (const marker of leakMarkers([repoRoot, sandbox])) assert.equal(code.includes(marker), false, marker);
	const local = path.join(repoRoot, 'distr-plugins', 'copyFile@0.1');
	if (await fs.access(path.join(local, 'plugin.json')).then(() => true, () => false)) {
		assert.deepEqual(await compareWithLocal({ outDir: a.outDir, localDir: local, main: 'copyFile.js' }), { status: 'same', details: [] });
	} else {
		t.diagnostic('нет distr-plugins/copyFile@0.1 — сверка с локальной сборкой пропущена');
	}
});
