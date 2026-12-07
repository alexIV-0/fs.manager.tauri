// Полезный zip и его безопасная проверка. Подписанный build.json передаётся отдельно:
// он не добавляется в архив и не принимается из него.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { verifyPluginDirectory } from './plugin-signature.js';

export class PluginArchiveError extends Error {}

const DETACHED = new Set(['build.json', 'build.json.sig']);

async function collectFiles(root, relative = '', out = []) {
	const entries = await fs.readdir(path.join(root, ...relative.split('/').filter(Boolean)), { withFileTypes: true });
	for (const entry of entries) {
		const rel = relative ? `${relative}/${entry.name}` : entry.name;
		const absolute = path.join(root, ...rel.split('/'));
		if (entry.isSymbolicLink()) throw new PluginArchiveError(`Symlink в архиве плагина запрещён: ${rel}`);
		if (entry.isDirectory()) await collectFiles(root, rel, out);
		else if (entry.isFile()) {
			if (!relative && DETACHED.has(rel)) continue;
			out.push(rel);
		} else throw new PluginArchiveError(`В архив можно только обычные файлы: ${rel}`);
	}
	return out;
}

/** Байты zip без ведущей папки. Состав определяется файлами, а не id плагина. */
export async function createPluginArchive(directory) {
	const zip = new AdmZip();
	const files = await collectFiles(directory);
	files.sort();
	for (const relativePath of files) {
		const posixDir = path.posix.dirname(relativePath);
		zip.addLocalFile(path.join(directory, ...relativePath.split('/')), posixDir === '.' ? '' : posixDir);
	}
	return zip.toBuffer();
}

function safeEntryName(name) {
	if (
		typeof name !== 'string' ||
		!name ||
		name.includes('\\') ||
		name.includes('\0') ||
		path.posix.isAbsolute(name) ||
		path.win32.isAbsolute(name) ||
		/^[A-Za-z]:/.test(name)
	) {
		throw new PluginArchiveError(`Опасный путь в zip: ${JSON.stringify(name)}`);
	}
	const isDirectory = name.endsWith('/');
	const parts = name.replace(/\/$/, '').split('/');
	if (parts.some((part) => !part || part === '.' || part === '..')) throw new PluginArchiveError(`Опасный путь в zip: ${JSON.stringify(name)}`);
	if (parts.length === 1 && DETACHED.has(parts[0])) throw new PluginArchiveError(`${parts[0]} передаётся отдельно, а не внутри архива`);
	return { relativePath: parts.join('/'), isDirectory };
}

/** Распаковка без выхода за destination и без symlink-записей. */
export async function extractPluginArchive(archive, destination) {
	// adm-zip читает только Buffer: обычный Uint8Array (например, из FormData)
	// молча даёт пустой архив, а строка трактуется как путь к файлу.
	if (!(archive instanceof Uint8Array)) throw new PluginArchiveError('Архив плагина должен быть Uint8Array или Buffer');
	const zip = new AdmZip(Buffer.isBuffer(archive) ? archive : Buffer.from(archive));
	const entries = zip.getEntries();
	if (entries.length > 10000) throw new PluginArchiveError('В архиве плагина больше 10000 записей');
	let totalSize = 0;
	await fs.mkdir(destination, { recursive: true });
	for (const entry of entries) {
		const { relativePath, isDirectory } = safeEntryName(entry.entryName);
		const mode = (entry.attr >>> 16) & 0o170000;
		if (mode === 0o120000) throw new PluginArchiveError(`Symlink в zip запрещён: ${relativePath}`);
		totalSize += entry.header.size;
		if (totalSize > 1024 * 1024 * 1024) throw new PluginArchiveError('Распакованный архив плагина превышает 1 ГиБ');
		const target = path.resolve(destination, ...relativePath.split('/'));
		if (target !== destination && !target.startsWith(path.resolve(destination) + path.sep)) throw new PluginArchiveError(`Выход за папку распаковки: ${relativePath}`);
		if (isDirectory) await fs.mkdir(target, { recursive: true });
		else {
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, entry.getData());
			const executable = (entry.attr >>> 16) & 0o111;
			if (executable) await fs.chmod(target, 0o755);
		}
	}
}

/**
 * Общий вход проверки набора: распаковать во временную папку, проверить доверенную
 * подпись и канонический хеш, только затем вернуть папку. Ошибка убирает распаковку.
 */
export async function verifyPluginArchive({ archive, build, trustedKeys, destinationRoot = os.tmpdir() }) {
	const directory = await fs.mkdtemp(path.join(destinationRoot, 'ffw-plugin-verify-'));
	try {
		await extractPluginArchive(archive, directory);
		const payload = await verifyPluginDirectory({ directory, build, trustedKeys });
		return { directory, payload, cleanup: () => fs.rm(directory, { recursive: true, force: true }) };
	} catch (error) {
		await fs.rm(directory, { recursive: true, force: true });
		throw error;
	}
}
