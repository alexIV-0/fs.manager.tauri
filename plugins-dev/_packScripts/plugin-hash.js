// Канонический SHA-256 содержимого выпускаемого плагина — ОДИН алгоритм для CI, сайта
// (lib/plugins/catalog-package.ts → pluginArchiveContentHash) и программы
// (src-tauri/src/commands/plugin_catalog.rs → content_hash).
//
// Хешируется JSON.stringify списка пар [относительный POSIX-путь, SHA-256 файла],
// отсортированного по пути (порядок UTF-16 code units, как `<` в JS). Метаданные zip
// сюда не входят. plugin.json хешируется как канонический JSON (ключи отсортированы,
// без пробелов) без верхнеуровневых служебных build/hash: `version` в нём — линия,
// поэтому номер сборки не меняет хеш. Отдельные build.json и build.json.sig в корне
// в содержимое не входят (и в архив не кладутся).
//
// Векторы (сверяются тестами всех трёх сторон):
//   a.txt = «A\n» → файл 06f961b8…fc30a0; [["a.txt",…]] → 057136aa…bea7c0
//   plugin.json {"version":"0.2","id":"x","build":3,"hash":"…"} → канон {"id":"x","version":"0.2"}

import { createHash } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { canonicalJson } from './plugin-canonical-json.js';

const DETACHED_FILES = new Set(['build.json', 'build.json.sig']);

export class PluginHashError extends Error {}

export function sha256Hex(contents) {
	return createHash('sha256').update(contents).digest('hex');
}

function assertRelativePath(relativePath) {
	if (
		typeof relativePath !== 'string' ||
		!relativePath ||
		relativePath.includes('\\') ||
		relativePath.includes('\0') ||
		path.posix.isAbsolute(relativePath) ||
		relativePath.split('/').some((part) => !part || part === '.' || part === '..')
	) {
		throw new PluginHashError(`Недопустимый относительный путь содержимого: ${JSON.stringify(relativePath)}`);
	}
}

/** Хеш уже подготовленных пар. Пары копируются: порядок данных вызывающего не важен. */
export function hashCanonicalEntries(entries) {
	const pairs = entries.map(([relativePath, digest]) => {
		assertRelativePath(relativePath);
		if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
			throw new PluginHashError(`SHA-256 файла ${relativePath} должен быть 64 строчными hex-символами`);
		}
		return [relativePath, digest];
	});
	pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	for (let i = 1; i < pairs.length; i++) {
		if (pairs[i][0] === pairs[i - 1][0]) throw new PluginHashError(`Повтор пути содержимого: ${pairs[i][0]}`);
	}
	return sha256Hex(JSON.stringify(pairs));
}

/** plugin.json после удаления служебных полей — в том же формате, что пишет сборщик. */
export function canonicalManifestBytes(manifest) {
	if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
		throw new PluginHashError('plugin.json должен быть JSON-объектом');
	}
	const payload = { ...manifest };
	delete payload.build;
	delete payload.hash;
	// Рекурсивно отсортированный компактный JSON одинаково воспроизводится сайтом
	// и Rust: порядок исходных ключей и форматирование архива значения не имеют.
	return canonicalJson(payload);
}

async function walk(root, relative = '', out = []) {
	const entries = await fs.readdir(path.join(root, ...relative.split('/').filter(Boolean)), { withFileTypes: true });
	for (const entry of entries) {
		const rel = relative ? `${relative}/${entry.name}` : entry.name;
		assertRelativePath(rel);
		const absolute = path.join(root, ...rel.split('/'));
		if (entry.isSymbolicLink()) throw new PluginHashError(`Symlink в выпускаемом содержимом запрещён: ${rel}`);
		if (entry.isDirectory()) await walk(root, rel, out);
		else if (entry.isFile()) out.push(rel);
		else throw new PluginHashError(`В содержимом допустимы только файлы и каталоги: ${rel}`);
	}
	return out;
}

/** Перечислить и хешировать полезное распакованное содержимое любого id. */
export async function canonicalDirectoryEntries(root) {
	const files = await walk(root);
	const out = [];
	for (const relativePath of files) {
		if (!relativePath.includes('/') && DETACHED_FILES.has(relativePath)) continue;
		let contents;
		if (relativePath === 'plugin.json') {
			let manifest;
			try {
				manifest = JSON.parse(await fs.readFile(path.join(root, 'plugin.json'), 'utf8'));
			} catch (error) {
				throw new PluginHashError(`plugin.json не разбирается: ${error instanceof Error ? error.message : String(error)}`);
			}
			contents = canonicalManifestBytes(manifest);
		} else {
			contents = await fs.readFile(path.join(root, ...relativePath.split('/')));
		}
		out.push([relativePath, sha256Hex(contents)]);
	}
	return out;
}

export async function hashPluginDirectory(root) {
	return hashCanonicalEntries(await canonicalDirectoryEntries(root));
}
