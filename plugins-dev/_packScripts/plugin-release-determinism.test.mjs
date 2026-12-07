// Выпускная сборка не зависит от места: тот же исходник, собранный из другой копии
// репозитория, в другую папку вывода и из другого текущего каталога, даёт тот же
// канонический хеш и те же байты; в архиве нет путей собиравшего.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPluginV2 } from './build-plugin-v2.js';
import { createPluginArchive, extractPluginArchive } from './plugin-archive.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PILOTS = ['fileInfo', 'overlayAndOffset'];

/**
 * Минимальная копия репозитория для сборки плагина: kit/, папки плагинов,
 * tsconfig-и и node_modules ссылкой — как у рабочих копий (worktree), где
 * node_modules живёт в другой папке.
 */
async function checkoutCopy(target) {
	await fs.mkdir(path.join(target, 'plugins-dev'), { recursive: true });
	await fs.cp(path.join(root, 'kit'), path.join(target, 'kit'), { recursive: true });
	for (const id of PILOTS) await fs.cp(path.join(root, 'plugins-dev', id), path.join(target, 'plugins-dev', id), { recursive: true });
	for (const file of ['package.json', 'tsconfig.json', 'plugins-dev/tsconfig.json']) {
		await fs.copyFile(path.join(root, file), path.join(target, file));
	}
	await fs.symlink(await fs.realpath(path.join(root, 'node_modules')), path.join(target, 'node_modules'), 'dir');
	return target;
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

async function releaseBuild({ checkout, id, outputRoot, cwd }) {
	const previous = process.cwd();
	process.chdir(cwd);
	try {
		const pluginDir = path.join(checkout, 'plugins-dev', id);
		const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
		return await buildPluginV2({ root: checkout, pluginDir, manifest, buildNumber: 1, outputRoot });
	} finally {
		process.chdir(previous);
	}
}

/** Строки, по которым видно машину сборщика. Пустые и корневые значения не берём. */
function leakMarkers(extra) {
	const markers = new Set(['/Users/', '/home/', 'sourceMappingURL']);
	const home = os.homedir();
	if (home && home.length > 3) markers.add(home);
	const user = os.userInfo().username;
	if (user && user.length > 2) markers.add(user);
	for (const value of extra) markers.add(value);
	return [...markers];
}

test('выпуск: другая копия, папка вывода и текущий каталог дают тот же хеш и байты; путей сборщика нет', async (t) => {
	const sandbox = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-release-determinism-')));
	t.after(() => fs.rm(sandbox, { recursive: true, force: true }));
	const copyA = await checkoutCopy(path.join(sandbox, 'a'));
	const copyB = await checkoutCopy(path.join(sandbox, 'b', 'nested', 'deeper', 'checkout'));
	const variants = [
		{ checkout: root, outputRoot: path.join(sandbox, 'out-root'), cwd: root },
		{ checkout: copyA, outputRoot: path.join(sandbox, 'out-a'), cwd: os.tmpdir() },
		{ checkout: copyB, outputRoot: path.join(sandbox, 'out', 'b', 'x', 'y'), cwd: copyB },
	];
	const markers = leakMarkers([root, sandbox, copyA, copyB]);

	for (const id of PILOTS) {
		const results = [];
		for (const variant of variants) results.push(await releaseBuild({ ...variant, id }));
		const hashes = results.map((r) => r.hash);
		assert.equal(new Set(hashes).size, 1, `${id}: хеши разошлись между копиями: ${hashes.join(', ')}`);

		const reference = results[0].outDir;
		const files = await listFiles(reference);
		for (const other of results.slice(1)) {
			assert.deepEqual(await listFiles(other.outDir), files, `${id}: состав сборки зависит от места`);
			for (const file of files) {
				const [a, b] = await Promise.all([fs.readFile(path.join(reference, file)), fs.readFile(path.join(other.outDir, file))]);
				assert.ok(a.equals(b), `${id}/${file}: байты зависят от места сборки`);
			}
		}

		// Проверяется именно то, что уходит в каталог: распакованный архив.
		const unpacked = path.join(sandbox, `unpacked-${id}`);
		await extractPluginArchive(await createPluginArchive(reference), unpacked);
		for (const file of await listFiles(unpacked)) {
			const text = await fs.readFile(path.join(unpacked, file), 'utf8');
			for (const marker of markers) assert.equal(text.includes(marker), false, `${id}/${file} содержит «${marker}»`);
			if (/\.[cm]?js$/.test(file)) {
				assert.doesNotMatch(text, /^\/\/ (?:\.\.\/|\/)/m, `${id}/${file}: заголовок модуля вне корня репозитория`);
			}
		}
	}
});

test('dev-сборка (plug:build / plug:watch) сохраняет inline sourcemap для разработчика', async (t) => {
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-dev-sourcemap-'));
	t.after(() => fs.rm(outputRoot, { recursive: true, force: true }));
	const pluginDir = path.join(root, 'plugins-dev', 'overlayAndOffset');
	const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
	const result = await buildPluginV2({ root, pluginDir, manifest, outputRoot });
	for (const file of ['run.js', 'window.js']) {
		assert.match(await fs.readFile(path.join(result.outDir, file), 'utf8'), /sourceMappingURL=data:application\/json/);
	}
});

test('подготовка выпуска (release:true без номера) даёт тот же хеш, что сборка с номером', async (t) => {
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-release-prepare-'));
	t.after(() => fs.rm(outputRoot, { recursive: true, force: true }));
	const pluginDir = path.join(root, 'plugins-dev', 'overlayAndOffset');
	const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
	const prepared = await buildPluginV2({ root, pluginDir, manifest, outputRoot: path.join(outputRoot, 'prepared'), release: true });
	const numbered = await buildPluginV2({ root, pluginDir, manifest, buildNumber: 3, outputRoot: path.join(outputRoot, 'release') });
	assert.equal(prepared.hash, numbered.hash);
	const dev = await buildPluginV2({ root, pluginDir, manifest, outputRoot: path.join(outputRoot, 'dev') });
	assert.notEqual(dev.hash, numbered.hash, 'dev-сборка с картой исходников не должна совпадать с выпуском');
});

test('страж выпуска: путь сборщика в коде плагина останавливает сборку, а не попадает в архив', async (t) => {
	const sandbox = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-release-guard-')));
	t.after(() => fs.rm(sandbox, { recursive: true, force: true }));
	const checkout = await checkoutCopy(path.join(sandbox, 'checkout'));
	await fs.appendFile(path.join(checkout, 'plugins-dev', 'fileInfo', 'run.ts'), `\nconsole.log(${JSON.stringify(checkout)});\n`);
	const outputRoot = path.join(sandbox, 'out');
	await assert.rejects(releaseBuild({ checkout, id: 'fileInfo', outputRoot, cwd: checkout }), /зависит от места сборки/);
	assert.deepEqual(await fs.readdir(outputRoot), [], 'упавшая выпускная сборка не оставляет папку');
});
