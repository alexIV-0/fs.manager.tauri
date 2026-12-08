// Стартовый набор плагинов для установщика программы (use-plugin-catalog, задача 5.2,
// design решение 7). Вход CI релиза (.github/workflows/release.yml) и локальной проверки.
//
//   GET <YUVER_PLUGIN_CATALOG_URL>/api/plugins/release-set?app=<версия>&api=<1,2>
//       токеном только на чтение YUVER_PLUGIN_READ_TOKEN → текущий набор каталога
//       {set, pluginsRevision, builds: [{id, buildId, line, build, hash, apiVersion,
//        minApp, keyId, signature, buildJson, archiveUrl, archiveUrlExpiresIn}], unavailable}
//   → подпись КАЖДОГО build.json сверяется доверенным ключом программы
//     (src-tauri/plugin-trusted-keys.json — тот же файл вшит в Rust; ключ из ответа
//     не берётся никогда) ДО первого скачивания
//   → архивы качаются, распаковываются во временную папку, сверяются plugin.json и
//     sha256 содержимого (plugin-archive.js — то же правило, что у машины)
//   → src-tauri/resources/plugins/starter/: set.json + <id>@<линия>.<сборка>/ — ровно
//     в том виде, что читает `PluginCatalogState::starter_set()`; появляется целиком
//     или не появляется вовсе.
//
// Неполный набор, неверная подпись или хеш, несовместимая сборка — ошибка и код 1:
// сборка установщика останавливается. Нет секретов — тоже ошибка; пропуск только
// явным `--allow-empty` (PR, локальная сборка), тогда стартового набора в установщике нет.
//
// Аргументы:
//   --out <dir>            куда класть набор (по умолчанию src-tauri/resources/plugins/starter)
//   --allow-empty          без секретов — понятный пропуск вместо ошибки
//   --verify-only          не ходить в сеть: проверить уже разложенный набор (CI после
//                          передачи между задачами) — подписи, хеши, состав папки
//   --trusted-keys <file>  другой файл открытых ключей (тесты); по умолчанию боевой
//   --app <версия>         версия программы (по умолчанию из src-tauri/tauri.conf.json)
//   --api <1,2>            поддерживаемые apiVersion (по умолчанию из plugin_commands.rs)
//
// stdout — машинный JSON-отчёт, stderr — сводка для человека. Токен и подписи ссылок
// в журнал не попадают.

import { createPublicKey } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyPluginArchive } from './plugin-archive.js';
import { parseSignedBuildBytes, pluginKeyId, verifyBuildManifest, verifyPluginDirectory } from './plugin-signature.js';

export const STARTER_DIR = path.join('src-tauri', 'resources', 'plugins', 'starter');
export const TRUSTED_KEYS_FILE = path.join('src-tauri', 'plugin-trusted-keys.json');
const RELEASE_SET_TIMEOUT_MS = 60_000;
const ARCHIVE_TIMEOUT_MS = 15 * 60_000;

export class StarterSetError extends Error {}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// ─── Входные данные: ключи, версия, apiVersion ───────────────────────────────

/**
 * Доверенные ключи в формате программы: `[{id, publicKey}]`, publicKey — 32 байта
 * ed25519 в base64. id обязан быть выведен из ключа (sha256 SPKI, `pluginKeyId`) —
 * как у CI, сайта и Rust (`parse_trusted_keys`).
 */
export async function readTrustedKeys(file) {
	let raw;
	try {
		raw = JSON.parse(await fs.readFile(file, 'utf8'));
	} catch (error) {
		throw new StarterSetError(`Файл доверенных ключей ${file}: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!Array.isArray(raw) || raw.length === 0) throw new StarterSetError(`${file}: ожидается непустой список {id, publicKey}`);
	return raw.map((item) => {
		const bytes = typeof item?.publicKey === 'string' ? Buffer.from(item.publicKey, 'base64') : Buffer.alloc(0);
		if (typeof item?.id !== 'string' || !item.id || bytes.length !== 32) {
			throw new StarterSetError(`${file}: ключ ${JSON.stringify(item?.id)} — нужен id и 32 байта ed25519 в base64`);
		}
		const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: bytes.toString('base64url') }, format: 'jwk' });
		if (pluginKeyId(publicKey) !== item.id) throw new StarterSetError(`${file}: id ключа ${item.id} не выведен из открытого ключа`);
		return { keyId: item.id, publicKey };
	});
}

/** Версия программы — та же, что попадёт в установщик. */
export async function programVersion(root = repoRoot) {
	const conf = JSON.parse(await fs.readFile(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
	if (typeof conf.version !== 'string') throw new StarterSetError('src-tauri/tauri.conf.json: нет version');
	return conf.version;
}

/** Поддерживаемые apiVersion — из `SUPPORTED_API_VERSIONS` программы, одна правда. */
export async function programApiVersions(root = repoRoot) {
	const source = await fs.readFile(path.join(root, 'src-tauri', 'src', 'commands', 'plugin_commands.rs'), 'utf8');
	const match = source.match(/pub const SUPPORTED_API_VERSIONS: &\[i32\] = &\[([0-9,\s]+)\];/);
	if (!match) throw new StarterSetError('plugin_commands.rs: не найден SUPPORTED_API_VERSIONS');
	return match[1].split(',').map((v) => Number(v.trim())).filter((v) => Number.isSafeInteger(v) && v > 0);
}

// ─── Совместимость: то же правило, что `compatibility_error` в Rust ───────────

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-.]+)?$/;

function parseSemver(value) {
	const m = typeof value === 'string' ? value.match(SEMVER_RE) : null;
	if (!m) throw new StarterSetError(`Некорректная версия ${JSON.stringify(value)}`);
	return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

/** Сравнение semver (с пред-релизами, как крейт semver): <0, 0, >0. */
export function compareAppVersions(a, b) {
	const x = parseSemver(a);
	const y = parseSemver(b);
	for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
	if (!x.pre.length || !y.pre.length) return (x.pre.length ? -1 : 0) - (y.pre.length ? -1 : 0);
	for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
		if (x.pre[i] === undefined) return -1;
		if (y.pre[i] === undefined) return 1;
		const an = /^\d+$/.test(x.pre[i]);
		const bn = /^\d+$/.test(y.pre[i]);
		if (an && bn && Number(x.pre[i]) !== Number(y.pre[i])) return Number(x.pre[i]) - Number(y.pre[i]);
		if (an !== bn) return an ? -1 : 1;
		if (x.pre[i] !== y.pre[i]) return x.pre[i] < y.pre[i] ? -1 : 1;
	}
	return 0;
}

// ─── Сеть ─────────────────────────────────────────────────────────────────────

const withoutQuery = (url) => String(url).split('?')[0];

function releaseSetUrl(baseUrl, app, api) {
	let url;
	try {
		url = new URL(baseUrl);
	} catch {
		throw new StarterSetError('YUVER_PLUGIN_CATALOG_URL — не URL');
	}
	if (url.username || url.password || url.search || url.hash) throw new StarterSetError('URL каталога не должен содержать учётные данные, query или hash');
	const endpoint = new URL('/api/plugins/release-set', url);
	endpoint.searchParams.set('app', app);
	endpoint.searchParams.set('api', api.join(','));
	return endpoint;
}

/** Текущий набор каталога для выпускаемой версии программы. */
export async function fetchReleaseSet({ baseUrl, token, app, api, fetchImpl = fetch }) {
	const url = releaseSetUrl(baseUrl, app, api);
	let response;
	try {
		response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(RELEASE_SET_TIMEOUT_MS) });
	} catch (error) {
		throw new StarterSetError(`release-set: каталог недоступен (${error instanceof Error ? error.message : String(error)})`);
	}
	const text = await response.text();
	let body = null;
	try {
		body = JSON.parse(text);
	} catch {
		/* тело не JSON — ниже ошибка со статусом */
	}
	if (!response.ok) {
		const reason = body?.code ? `${body.code}: ${body.message ?? ''}` : (body?.message ?? text.slice(0, 200));
		throw new StarterSetError(`release-set: HTTP ${response.status} (${reason})`);
	}
	if (!body || typeof body !== 'object') throw new StarterSetError('release-set: ответ не JSON-объект');
	return body;
}

async function download(url, fetchImpl) {
	let response;
	try {
		response = await fetchImpl(url, { signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS) });
	} catch (error) {
		throw new StarterSetError(`архив ${withoutQuery(url)}: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!response.ok) throw new StarterSetError(`архив ${withoutQuery(url)}: HTTP ${response.status}`);
	return Buffer.from(await response.arrayBuffer());
}

// ─── Проверка выдачи ──────────────────────────────────────────────────────────

const SET_BUILD_FIELDS = ['id', 'line', 'build', 'hash', 'apiVersion', 'minApp'];

/**
 * Подписанный build.json сборки выдачи: подпись проверяется по присланным байтам
 * `buildJson` доверенным ключом, поля выдачи обязаны совпасть с подписанными —
 * ровно как `verify_build_signature` в программе.
 */
function signedBuildOf(dto, trustedKeys) {
	if (!dto || typeof dto !== 'object') throw new StarterSetError('сборка выдачи — не объект');
	const label = `${dto.id}@${dto.line}.${dto.build}`;
	if (typeof dto.buildJson !== 'string') throw new StarterSetError(`${label}: нет buildJson`);
	let payload;
	try {
		payload = parseSignedBuildBytes(Buffer.from(dto.buildJson, 'utf8'));
	} catch (error) {
		throw new StarterSetError(`${label}: ${error.message}`);
	}
	const mismatch = SET_BUILD_FIELDS.filter((field) => payload[field] !== dto[field]);
	if (mismatch.length) throw new StarterSetError(`${label}: поля ${mismatch.join(', ')} не совпадают с подписанным build.json`);
	const build = { ...payload, signature: { algorithm: 'ed25519', keyId: dto.keyId, value: dto.signature } };
	try {
		verifyBuildManifest(build, trustedKeys);
	} catch (error) {
		throw new StarterSetError(`${label}: ${error.message}`);
	}
	return { build, key: `${payload.id}@${payload.version}`, label };
}

function checkCompatible(payload, key, app, api) {
	if (!api.includes(payload.apiVersion)) throw new StarterSetError(`${key}: apiVersion=${payload.apiVersion} не поддерживается программой (${api.join(',')})`);
	if (compareAppVersions(payload.minApp, app) > 0) throw new StarterSetError(`${key}: minApp=${payload.minApp} новее выпускаемой программы ${app}`);
}

/** set.json стартового набора — в форме `PluginSet` программы, без часовых ссылок. */
function setJsonOf(delivery, builds) {
	return {
		number: delivery.set,
		status: 'starter',
		revision: typeof delivery.pluginsRevision === 'string' ? delivery.pluginsRevision : null,
		builds: builds.map(({ dto }) => ({
			id: dto.id,
			...(typeof dto.buildId === 'string' ? { buildId: dto.buildId } : {}),
			line: dto.line,
			build: dto.build,
			hash: dto.hash,
			apiVersion: dto.apiVersion,
			minApp: dto.minApp,
			keyId: dto.keyId,
			signature: dto.signature,
			buildJson: dto.buildJson,
		})),
	};
}

/**
 * Проверить выдачу release-set и разложить стартовый набор в `outDir`. Все подписи —
 * до первого скачивания; папка появляется целиком (временная рядом + rename) или не
 * появляется. Прежний `outDir` заменяется только после полной проверки нового.
 */
export async function prepareStarterSet({ delivery, trustedKeys, app, api, outDir, fetchImpl = fetch }) {
	if (!delivery || typeof delivery !== 'object') throw new StarterSetError('release-set: ответ не объект');
	if (!Number.isSafeInteger(delivery.set) || delivery.set < 1) throw new StarterSetError('release-set: нет номера набора');
	if (!Array.isArray(delivery.builds) || delivery.builds.length === 0) throw new StarterSetError(`release-set: набор ${delivery.set} пуст`);

	const checked = [];
	const lines = new Set();
	for (const dto of delivery.builds) {
		const { build, key, label } = signedBuildOf(dto, trustedKeys);
		checkCompatible(build, key, app, api);
		const line = `${build.id}@${build.line}`;
		if (lines.has(line)) throw new StarterSetError(`release-set: в наборе дважды линия ${line}`);
		lines.add(line);
		if (typeof dto.archiveUrl !== 'string' || !dto.archiveUrl) throw new StarterSetError(`${label}: нет archiveUrl`);
		checked.push({ dto, build, key });
	}

	const target = path.resolve(outDir);
	const parent = path.dirname(target);
	await fs.mkdir(parent, { recursive: true });
	const staging = await fs.mkdtemp(path.join(parent, '.starter-tmp-'));
	try {
		const ready = path.join(staging, 'starter');
		const work = path.join(staging, 'verify');
		await fs.mkdir(ready);
		await fs.mkdir(work);
		for (const item of checked) {
			const archive = await download(item.dto.archiveUrl, fetchImpl);
			let verified;
			try {
				verified = await verifyPluginArchive({ archive, build: item.build, trustedKeys, destinationRoot: work });
			} catch (error) {
				throw new StarterSetError(`${item.key}: ${error.message}`);
			}
			await fs.rename(verified.directory, path.join(ready, item.key));
		}
		await fs.writeFile(path.join(ready, 'set.json'), `${JSON.stringify(setJsonOf(delivery, checked), null, '\t')}\n`);
		await fs.rm(target, { recursive: true, force: true });
		await fs.rename(ready, target);
	} finally {
		await fs.rm(staging, { recursive: true, force: true });
	}
	return {
		set: delivery.set,
		revision: delivery.pluginsRevision ?? null,
		builds: checked.map(({ build, key }) => ({ key, id: build.id, line: build.line, build: build.build, hash: build.hash })),
		unavailable: Array.isArray(delivery.unavailable) ? delivery.unavailable : [],
		out: target,
	};
}

/**
 * Проверить уже разложенный набор без сети: подпись каждого build.json, plugin.json и
 * sha256 содержимого каждой папки, и что в папке ровно set.json и сборки набора.
 */
export async function verifyStarterDir({ dir, trustedKeys, app, api }) {
	let set;
	try {
		set = JSON.parse(await fs.readFile(path.join(dir, 'set.json'), 'utf8'));
	} catch (error) {
		throw new StarterSetError(`${dir}/set.json: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (!Number.isSafeInteger(set.number) || !Array.isArray(set.builds) || set.builds.length === 0) {
		throw new StarterSetError(`${dir}/set.json: нет номера или сборок`);
	}
	const expected = new Set(['set.json']);
	for (const dto of set.builds) {
		const { build, key } = signedBuildOf(dto, trustedKeys);
		checkCompatible(build, key, app, api);
		try {
			await verifyPluginDirectory({ directory: path.join(dir, key), build, trustedKeys });
		} catch (error) {
			throw new StarterSetError(`${key}: ${error.message}`);
		}
		expected.add(key);
	}
	const present = (await fs.readdir(dir)).sort();
	const extra = present.filter((name) => !expected.has(name));
	const missing = [...expected].filter((name) => !present.includes(name));
	if (extra.length || missing.length) {
		throw new StarterSetError(`${dir}: состав не совпадает с set.json (лишнее: ${extra.join(', ') || '—'}; нет: ${missing.join(', ') || '—'})`);
	}
	return { set: set.number, builds: set.builds.map((b) => `${b.id}@${b.line}.${b.build}`) };
}

// ─── CLI ──────────────────────────────────────────────────────────────────────

function usage(message) {
	throw new StarterSetError(`${message}\nИспользование: node plugins-dev/_packScripts/starter-set.mjs [--out <dir>] [--allow-empty] [--verify-only] [--trusted-keys <file>] [--app <версия>] [--api 1,2]`);
}

export function parseArgs(argv) {
	const options = { out: undefined, allowEmpty: false, verifyOnly: false, trustedKeys: undefined, app: undefined, api: undefined };
	const value = (i, flag) => {
		const v = argv[i];
		if (!v || v.startsWith('--')) usage(`${flag} требует значение`);
		return v;
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--out') options.out = value(++i, arg);
		else if (arg === '--allow-empty') options.allowEmpty = true;
		else if (arg === '--verify-only') options.verifyOnly = true;
		else if (arg === '--trusted-keys') options.trustedKeys = value(++i, arg);
		else if (arg === '--app') options.app = value(++i, arg);
		else if (arg === '--api') {
			options.api = value(++i, arg).split(',').map((v) => Number(v.trim()));
			if (options.api.some((v) => !Number.isSafeInteger(v) || v < 1)) usage('--api: список положительных целых через запятую');
		} else usage(`Неизвестный аргумент: ${arg}`);
	}
	return options;
}

export async function main(argv = process.argv.slice(2), env = process.env, root = repoRoot) {
	const options = parseArgs(argv);
	const outDir = path.resolve(root, options.out ?? STARTER_DIR);
	const trustedKeys = await readTrustedKeys(path.resolve(root, options.trustedKeys ?? TRUSTED_KEYS_FILE));
	const app = options.app ?? await programVersion(root);
	parseSemver(app);
	const api = options.api ?? await programApiVersions(root);

	if (options.verifyOnly) {
		const report = await verifyStarterDir({ dir: outDir, trustedKeys, app, api });
		process.stdout.write(`${JSON.stringify({ verified: true, ...report }, null, '\t')}\n`);
		process.stderr.write(`Стартовый набор ${report.set} проверен: ${report.builds.length} сборок, ${outDir}\n`);
		return 0;
	}

	const baseUrl = env.YUVER_PLUGIN_CATALOG_URL;
	const token = env.YUVER_PLUGIN_READ_TOKEN;
	if (!baseUrl || !token) {
		const missing = [!baseUrl && 'YUVER_PLUGIN_CATALOG_URL', !token && 'YUVER_PLUGIN_READ_TOKEN'].filter(Boolean).join(', ');
		if (!options.allowEmpty) {
			throw new StarterSetError(`Нет ${missing}: стартовый набор обязателен для установщика. Для локальной сборки или PR без секретов — --allow-empty (установщик выйдет без стартового набора).`);
		}
		process.stdout.write(`${JSON.stringify({ skipped: true, reason: `нет ${missing}` }, null, '\t')}\n`);
		process.stderr.write(`Стартовый набор пропущен (--allow-empty): нет ${missing}. ${outDir} не тронут; установщик без стартового набора работает на плагинах с сайта после подключения.\n`);
		return 0;
	}

	const delivery = await fetchReleaseSet({ baseUrl, token, app, api });
	const report = await prepareStarterSet({ delivery, trustedKeys, app, api, outDir });
	process.stdout.write(`${JSON.stringify(report, null, '\t')}\n`);
	process.stderr.write(`Стартовый набор ${report.set}: ${report.builds.length} сборок проверено и разложено в ${outDir} (программа ${app}, api ${api.join(',')})\n`);
	if (report.unavailable.length) {
		const lines = report.unavailable.map((u) => `${u.pluginId}@${u.line} (minApp ${u.minApp}, apiVersion ${u.apiVersion})`).join(', ');
		const text = `В текущем наборе есть линии без совместимой сборки для программы ${app}: ${lines}. Каталог не выдаст их и машинам этой версии.`;
		process.stderr.write(env.GITHUB_ACTIONS ? `::warning::${text}\n` : `Внимание: ${text}\n`);
	}
	return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	try {
		process.exitCode = await main();
	} catch (error) {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}

// Для тестов: формат ключей программы из открытого ключа (base64 сырых 32 байт).
export function programKeyEntry(publicKeyPemOrObject) {
	const key = typeof publicKeyPemOrObject === 'string' ? createPublicKey(publicKeyPemOrObject) : publicKeyPemOrObject;
	const raw = Buffer.from(key.export({ format: 'jwk' }).x, 'base64url');
	return { id: pluginKeyId(key), publicKey: raw.toString('base64') };
}
