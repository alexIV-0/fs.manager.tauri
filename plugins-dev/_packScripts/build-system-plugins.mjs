// Системные плагины (`updater`, `remoteWorker`) — в ресурсы установщика
// (use-plugin-catalog, задача 5.1, design решение 6): src-tauri/resources/plugins/system/
// <id>@<версия>/. Каталог их не публикует (SYSTEM_PLUGIN_IDS в plugin-publish.js) и не
// заменяет: программа берёт их из бандла, обновляются они вместе с программой.
//
// Сборка — обычная v1 (build-plugin.js) с флагами --out-root и --release (без карты
// исходников: в бандл не должны попадать пути машины сборщика).
//
//   node plugins-dev/_packScripts/build-system-plugins.mjs           собрать
//   node plugins-dev/_packScripts/build-system-plugins.mjs --check   проверить собранное
//   --out <dir>  другая папка (тесты)

import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SYSTEM_PLUGIN_IDS } from './plugin-publish.js';

export const SYSTEM_DIR = path.join('src-tauri', 'resources', 'plugins', 'system');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export class SystemPluginsError extends Error {}

async function sourceManifest(root, id) {
	return JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', id, 'plugin.json'), 'utf8'));
}

/** Что должно лежать в папке: `<id>@<версия>` каждого системного плагина. */
export async function expectedSystemPlugins(root = repoRoot) {
	const out = [];
	for (const id of [...SYSTEM_PLUGIN_IDS].sort()) {
		const manifest = await sourceManifest(root, id);
		if (manifest.id !== id) throw new SystemPluginsError(`plugins-dev/${id}: id в plugin.json — ${manifest.id}`);
		if (manifest.apiVersion !== 1 || !manifest.main) throw new SystemPluginsError(`${id}: системный плагин — v1 с полем main`);
		out.push({ id, version: manifest.version, main: manifest.main, key: `${id}@${manifest.version}` });
	}
	return out;
}

/** Проверить собранное: ровно системные плагины, у каждого plugin.json и точка входа. */
export async function checkSystemPlugins({ root = repoRoot, outDir }) {
	const expected = await expectedSystemPlugins(root);
	let present;
	try {
		present = (await fs.readdir(outDir)).sort();
	} catch {
		throw new SystemPluginsError(`${outDir}: папки системных плагинов нет — соберите build-system-plugins.mjs`);
	}
	const keys = expected.map((e) => e.key).sort();
	if (JSON.stringify(present) !== JSON.stringify(keys)) {
		throw new SystemPluginsError(`${outDir}: ожидались ${keys.join(', ')}, лежит ${present.join(', ') || 'ничего'}`);
	}
	for (const item of expected) {
		const dir = path.join(outDir, item.key);
		const manifest = JSON.parse(await fs.readFile(path.join(dir, 'plugin.json'), 'utf8'));
		if (manifest.id !== item.id || manifest.version !== item.version) throw new SystemPluginsError(`${item.key}: plugin.json не совпадает с исходником`);
		const entry = await fs.stat(path.join(dir, item.main)).catch(() => null);
		if (!entry?.isFile() || entry.size === 0) throw new SystemPluginsError(`${item.key}: нет точки входа ${item.main}`);
		const code = await fs.readFile(path.join(dir, item.main), 'utf8');
		if (code.includes('sourceMappingURL=data:')) throw new SystemPluginsError(`${item.key}: в выпускной сборке не должно быть встроенной карты исходников`);
	}
	return expected.map((e) => e.key);
}

/** Собрать оба системных плагина заново в `outDir` (старое содержимое удаляется). */
export async function buildSystemPlugins({ root = repoRoot, outDir }) {
	const target = path.resolve(root, outDir);
	await fs.rm(target, { recursive: true, force: true });
	await fs.mkdir(target, { recursive: true });
	for (const item of await expectedSystemPlugins(root)) {
		const result = spawnSync(
			process.execPath,
			[path.join(root, 'plugins-dev', '_packScripts', 'build-plugin.js'), item.id, '--out-root', target, '--release'],
			{ cwd: root, encoding: 'utf8' },
		);
		if (result.status !== 0) {
			throw new SystemPluginsError(`${item.key}: сборка упала\n${result.stdout ?? ''}${result.stderr ?? ''}`);
		}
	}
	return checkSystemPlugins({ root, outDir: target });
}

async function main(argv = process.argv.slice(2)) {
	let out = SYSTEM_DIR;
	let check = false;
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--out') out = argv[++i];
		else if (argv[i] === '--check') check = true;
		else throw new SystemPluginsError(`Неизвестный аргумент: ${argv[i]}\nИспользование: build-system-plugins.mjs [--check] [--out <dir>]`);
	}
	const outDir = path.resolve(repoRoot, out);
	const keys = check ? await checkSystemPlugins({ outDir }) : await buildSystemPlugins({ outDir });
	process.stderr.write(`Системные плагины ${check ? 'проверены' : 'собраны'}: ${keys.join(', ')} → ${outDir}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	try {
		await main();
	} catch (error) {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}
