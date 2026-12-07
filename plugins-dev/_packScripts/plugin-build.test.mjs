// Выпускной режим существующего v2-сборщика: номер приходит только аргументом.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPluginV2 } from './build-plugin-v2.js';
import { hashPluginDirectory } from './plugin-hash.js';
import { validateManifestV2, validateNodeDescription } from './v2-format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('оба пилота выпускаются с назначенным номером и неизменной исходной линией', async (t) => {
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-assigned-build-'));
	t.after(() => fs.rm(outputRoot, { recursive: true, force: true }));

	for (const id of ['fileInfo', 'overlayAndOffset']) {
		const pluginDir = path.join(root, 'plugins-dev', id);
		const sourcePath = path.join(pluginDir, 'plugin.json');
		const sourceBefore = await fs.readFile(sourcePath, 'utf8');
		const source = JSON.parse(sourceBefore);
		const result = await buildPluginV2({ root, pluginDir, manifest: source, buildNumber: 7, outputRoot });

		assert.equal(path.basename(result.outDir), `${id}@0.2.7`);
		assert.equal(await fs.readFile(sourcePath, 'utf8'), sourceBefore);
		assert.equal(source.version, '0.2');

		const built = JSON.parse(await fs.readFile(path.join(result.outDir, 'plugin.json'), 'utf8'));
		const node = JSON.parse(await fs.readFile(path.join(result.outDir, 'node.json'), 'utf8'));
		const build = JSON.parse(await fs.readFile(path.join(result.outDir, 'build.json'), 'utf8'));
		// version в plugin.json — линия (её читают NODE_WIN, resolver программы и
		// реестр сайта); номер сборки — поле build, полная версия — в build.json.
		assert.equal(built.version, '0.2');
		assert.equal(built.build, 7);
		assert.equal(built.minApp, '0.4.0');
		assert.equal(node.line, '0.2');
		assert.deepEqual(build, {
			id,
			line: '0.2',
			build: 7,
			version: '0.2.7',
			hash: built.hash,
			apiVersion: 2,
			minApp: '0.4.0',
		});
		assert.equal(build.hash, await hashPluginDirectory(result.outDir));
		assert.deepEqual(validateManifestV2(built), []);
		assert.deepEqual(validateNodeDescription(node, built).errors, []);
		assert.equal(built.hosts.includes('machine'), true);
		if (id === 'fileInfo') assert.deepEqual(built.hosts, ['machine', 'site']);
		else {
			assert.equal(built.window.width, 1060);
			assert.equal(built.costUnit, 'run');
			assert.equal(built.files.window, true);
			assert.equal(built.files.graph, true);
		}
	}
});

test('локальный dev-вызов без назначенного номера не создаёт build.json', async (t) => {
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-dev-build-'));
	t.after(() => fs.rm(outputRoot, { recursive: true, force: true }));
	const pluginDir = path.join(root, 'plugins-dev', 'fileInfo');
	const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
	const result = await buildPluginV2({ root, pluginDir, manifest, outputRoot });
	assert.equal(path.basename(result.outDir), 'fileInfo@0.2');
	assert.equal(result.build, undefined);
	await assert.rejects(fs.access(path.join(result.outDir, 'build.json')));
	const built = JSON.parse(await fs.readFile(path.join(result.outDir, 'plugin.json'), 'utf8'));
	assert.equal(built.version, '0.2');
	assert.equal(built.build, undefined);
});

test('сборщик отклоняет локально выдуманный нечисловой номер', async (t) => {
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-invalid-build-'));
	t.after(() => fs.rm(outputRoot, { recursive: true, force: true }));
	const pluginDir = path.join(root, 'plugins-dev', 'fileInfo');
	const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
	await assert.rejects(buildPluginV2({ root, pluginDir, manifest, buildNumber: 0, outputRoot }), /положительное целое/);
	await assert.rejects(buildPluginV2({ root, pluginDir, manifest, buildNumber: 1.5, outputRoot }), /положительное целое/);
});
