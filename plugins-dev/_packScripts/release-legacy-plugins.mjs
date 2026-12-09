// Выпуск в каталог сайта старых, ЗАМОРОЖЕННЫХ линий формата v1 (apiVersion 1) — один
// раз, дальше они не меняются (use-plugin-catalog, задача 7.1; design, решение 9).
//
// Зачем. `release-plugins.mjs` выпускает только v2. Машины, обновлённые с 0.3, держат
// свои v1-сборки `<id>@0.1` (источник «0.3»), и старые графы у них работают. Чистая 0.4
// и любая новая машина таких сборок не имеют — графы с нодами старых линий (в том числе
// задачи обработки, которые сайт отдаёт машинам) на них не выполняются.
//
// Что делает для каждого плагина, у которого была v1-линия:
//   1. находит в git ПОСЛЕДНЮЮ ревизию репозитория, где plugin.json плагина был v1:
//      родитель коммита, переведшего плагин на v2; у плагинов, которые так и остались
//      v1 (`loop`, `finder`, `autoTGcollect`), — последний коммит, менявший их папку
//      (иначе хеш «замороженной» линии плыл бы с каждой правкой src/). Если в последнем
//      выпуске 0.3 (0.3.23, RELEASE_0_3_REV) плагин — v1 той же линии с той же папкой,
//      исходник берётся оттуда: это ровно сборка, что стоит у машин 0.3 (`--latest-v1`
//      отключает);
//   2. достаёт из этой ревизии папку плагина и общий код, который v1 вшивает в бандл
//      (`src/`, `kit/`, tsconfig-и), во временную папку — `git archive`, рабочее дерево
//      и индекс не трогаются;
//   3. собирает ОБЫЧНОЙ v1-сборкой: `build-plugin.js <папка> --out-root … --release`
//      (как `build-system-plugins.mjs`) — без карты исходников и путей машины, поэтому
//      тот же исходник из любой папки даёт те же байты (страж `assertPortableRelease`);
//   4. дописывает в plugin.json `minApp` (0.4.0, если не было), `build` и `hash`, считает
//      хеш, подписывает, пакует и публикует ТЕМИ ЖЕ модулями, что v2 (`plugin-hash.js`,
//      `plugin-signature.js`, `plugin-archive.js`, `plugin-publish-client.js`), как линию
//      `<id>@<линия>`. Тот же хеш у последней сборки линии в каталоге — `skip`;
//   5. сверяет собранное с локальной `distr-plugins/<id>@<линия>` (тот же ui.json, тот же
//      код без карты исходников) — расхождения в отчёт, публикацию они не останавливают.
//
// Пропускаются: системные (`updater`, `remoteWorker`), плагины без v1 в истории
// (`cutSegment` — его 0.1 сразу v2), линии, которые в plugins-dev уже v2, и папки,
// удалённые из plugins-dev (их линии давно не ставились).
//
// Линия — последняя v1-линия плагина: у большинства `0.1`, у шести AI-плагинов `0.2`
// (их v1 сменил 0.1 → 0.2 ещё до перевода, 0.3 — уже v2). Именно эти сборки лежат у
// машин 0.3. Ранняя v1-линия AI-плагинов (0.1) не выпускается: её не было и у машин 0.3.
//
// Переменные окружения — те же, что у release-plugins.mjs (в журнал не печатаются):
//   YUVER_PLUGIN_CATALOG_URL, YUVER_PLUGIN_PUBLISH_TOKEN, YUVER_PLUGIN_SIGNING_KEY,
//   YUVER_PLUGIN_SIGNING_KEY_PASSPHRASE.
//
// Аргументы:
//   --dry-run         сборка, хеш, подпись, сверка, publish/state без POST (по умолчанию)
//   --publish         реальная публикация после проверок
//   --ephemeral-key   одноразовый ключ вместо секрета (только dry-run)
//   --offline-state   не спрашивать publish/state (только dry-run): каждая линия — номер 1
//   --plugins a,b     только эти id (по умолчанию — все старые линии)
//   --compare <dir>   с чем сверять (по умолчанию distr-plugins/)
//   --latest-v1       исходник — всегда последняя v1-ревизия, без выпуска 0.3 (RELEASE_0_3_REV)
//   --types           только напечатать таблицу «старый тип ноды → id плагина» из истории
//                     ui.json (источник LEGACY_NODE_TYPES в src/NODE_WIN/utils/legacyNodeTypes.ts)
//
// Нужна полная история git: на неглубокой выгрузке (`fetch-depth: 1`) скрипт отказывает.

import { spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertPortableRelease } from './build-plugin-v2.js';
import { createPluginArchive, verifyPluginArchive } from './plugin-archive.js';
import { canonicalJson } from './plugin-canonical-json.js';
import { hashPluginDirectory } from './plugin-hash.js';
import { SYSTEM_PLUGIN_IDS } from './plugin-publish.js';
import { fetchPublishState, planPluginPublication, postPluginPublication, PluginPublishError } from './plugin-publish-client.js';
import { buildSigningBytes, signBuildManifest } from './plugin-signature.js';
import { DEFAULT_MIN_APP } from './v2-format.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const scriptRepoRoot = path.resolve(scriptDir, '../..');
const BUILD_PLUGIN_JS = path.join(scriptDir, 'build-plugin.js');

/** Что достаётся из ревизии кроме папки плагина: код, который v1 вшивает в бандл, и пути импорта. */
const SHARED_PATHS = ['plugins-dev/tsconfig.json', 'src', 'kit', 'tsconfig.json', 'package.json'];

// ── git ───────────────────────────────────────────────────────────────────────

function git(root, args, { binary = false, allowFail = false } = {}) {
	const result = spawnSync('git', args, { cwd: root, encoding: binary ? 'buffer' : 'utf8', maxBuffer: 1024 * 1024 * 1024 });
	if (result.status !== 0) {
		if (allowFail) return null;
		const stderr = binary ? result.stderr?.toString('utf8') : result.stderr;
		throw new PluginPublishError(`git ${args.join(' ')}: ${(stderr ?? '').trim() || `код ${result.status}`}`);
	}
	return result.stdout;
}

const lines = (text) => (text ?? '').split('\n').map((s) => s.trim()).filter(Boolean);

function jsonAt(root, rev, file) {
	const raw = git(root, ['show', `${rev}:${file}`], { allowFail: true });
	if (raw === null) return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

function existsAt(root, rev, file) {
	return git(root, ['cat-file', '-e', `${rev}:${file}`], { allowFail: true }) !== null;
}

/** Без полной истории старые линии не найти: CI-выгрузка по умолчанию неглубокая. */
export function assertFullHistory(root) {
	if (lines(git(root, ['rev-parse', '--is-shallow-repository']))[0] === 'true') {
		throw new PluginPublishError('Неглубокая выгрузка git: старые линии лежат в истории — нужна полная (git fetch --unshallow, fetch-depth: 0)');
	}
}

/** Папки плагинов, у которых когда-либо был plugin.json в истории `rev`. */
function historicalFolders(root, rev) {
	const paths = lines(git(root, ['log', rev, '--name-only', '--format=', '--', 'plugins-dev/*/plugin.json']));
	return [...new Set(paths.map((p) => p.split('/')[1]))].filter((f) => f && !f.startsWith('_')).sort();
}

const isV1 = (manifest) => manifest !== null && manifest.apiVersion === 1;

/** sha дерева папки в ревизии или null. */
function treeAt(root, rev, folder) {
	return lines(git(root, ['rev-parse', '--verify', '--quiet', `${rev}:plugins-dev/${folder}`], { allowFail: true }))[0] ?? null;
}

/**
 * Последний выпуск программы с плагинами v1 — 0.3.23 (`main` 26100c9: деревья plugins-dev/
 * и src/ те же, что у этого коммита someDev). Сборки старых линий у машин 0.3 — отсюда.
 *
 * Четыре плагина (`addTitle`, `ffSwitch`, `keyingFFmpeg`, `splitFile`) переведены на v2
 * позже (79b15b3), и в их последней v1-ревизии (5dd4ff6) общий код уже другой: hwaccel →
 * kit/media/hwEncode, правки titleAss. Сама папка плагина с 0.3.23 не менялась. Поэтому,
 * если в этом выпуске плагин — v1 той же линии и с тем же деревом папки, исходник берётся
 * ОТСЮДА: у всех машин линия остаётся ровно той, что стояла у машин 0.3 (сверено с
 * distr-plugins — байт-в-байт). Иначе — последняя v1-ревизия (`--latest-v1` — всегда она).
 */
export const RELEASE_0_3_REV = '6a275a990025035f8e19a2a155f61c5a47ec951e';

// ── Старые линии ──────────────────────────────────────────────────────────────

/**
 * Старые линии v1 в истории `rev` (по умолчанию HEAD): `{ lines, skipped }`.
 * lines — `{ id, folder, line, rev, source, latestV1Rev, main, uiType }`: rev — полный sha
 * ревизии исходника, source — `release-0.3` (из выпуска `releaseRev`) или `latest-v1`
 * (последняя ревизия, где plugin.json был v1). `releaseRev: null` — только `latest-v1`.
 */
export function listLegacyLines(root, { rev = 'HEAD', releaseRev = RELEASE_0_3_REV } = {}) {
	assertFullHistory(root);
	const out = [];
	const skipped = [];
	for (const folder of historicalFolders(root, rev)) {
		const manifestFile = `plugins-dev/${folder}/plugin.json`;
		const head = jsonAt(root, rev, manifestFile);
		if (head === null) {
			skipped.push({ folder, reason: 'папка удалена из plugins-dev' });
			continue;
		}
		if (SYSTEM_PLUGIN_IDS.has(folder) || SYSTEM_PLUGIN_IDS.has(head.id)) {
			skipped.push({ folder, id: head.id, reason: 'системный плагин — в бандле программы, не в каталоге' });
			continue;
		}
		let frozen = null;
		if (isV1(head)) {
			// Плагин так и остался v1: замораживаем последнюю правку его папки.
			frozen = lines(git(root, ['rev-list', '-1', rev, '--', `plugins-dev/${folder}`]))[0];
		} else {
			// Коммит перевода: сам уже не v1, первый родитель — ещё v1.
			for (const commit of lines(git(root, ['rev-list', rev, '--', manifestFile]))) {
				const parent = lines(git(root, ['rev-parse', '--verify', '--quiet', `${commit}^1`], { allowFail: true }))[0];
				if (!parent) continue;
				if (!isV1(jsonAt(root, commit, manifestFile)) && isV1(jsonAt(root, parent, manifestFile))) {
					frozen = parent;
					break;
				}
			}
		}
		if (!frozen) {
			skipped.push({ folder, id: head.id, reason: 'v1-линии в истории нет' });
			continue;
		}
		const manifest = jsonAt(root, frozen, manifestFile);
		if (head.apiVersion !== 1 && head.id === manifest.id && head.version === manifest.version) {
			skipped.push({ folder, id: head.id, reason: `линия ${manifest.version} в plugins-dev уже v2` });
			continue;
		}
		// Выпуск 0.3 — если там та же линия v1 с той же папкой (см. RELEASE_0_3_REV).
		let source = 'latest-v1';
		let sourceRev = frozen;
		if (releaseRev && existsAt(root, releaseRev, manifestFile)) {
			const released = jsonAt(root, releaseRev, manifestFile);
			if (isV1(released) && released.id === manifest.id && released.version === manifest.version && treeAt(root, releaseRev, folder) === treeAt(root, frozen, folder)) {
				source = 'release-0.3';
				sourceRev = releaseRev;
			}
		}
		const ui = jsonAt(root, sourceRev, `plugins-dev/${folder}/ui.json`);
		out.push({
			id: manifest.id,
			folder,
			line: manifest.version,
			rev: lines(git(root, ['rev-parse', sourceRev]))[0],
			source,
			latestV1Rev: lines(git(root, ['rev-parse', frozen]))[0],
			main: manifest.main,
			uiType: typeof ui?.type === 'string' ? ui.type : null,
		});
	}
	const ids = new Map();
	for (const item of out) {
		if (ids.has(item.id)) throw new PluginPublishError(`id «${item.id}» — у двух папок: ${ids.get(item.id)} и ${item.folder}`);
		ids.set(item.id, item.folder);
	}
	return { lines: out.sort((a, b) => a.id.localeCompare(b.id)), skipped };
}

/**
 * Таблица «тип ноды → id плагина» по всей истории ui.json, где тип не совпадал с id
 * (у v1 тип ноды — `ui.json` → `type`, у v2 — id плагина). Ключи отсортированы.
 */
export function legacyNodeTypeTable(root, { rev = 'HEAD' } = {}) {
	assertFullHistory(root);
	const table = new Map();
	for (const folder of historicalFolders(root, rev)) {
		if (SYSTEM_PLUGIN_IDS.has(folder)) continue;
		for (const commit of lines(git(root, ['rev-list', rev, '--', `plugins-dev/${folder}/ui.json`]))) {
			const ui = jsonAt(root, commit, `plugins-dev/${folder}/ui.json`);
			const manifest = jsonAt(root, commit, `plugins-dev/${folder}/plugin.json`);
			const type = ui?.type;
			const id = manifest?.id;
			if (typeof type !== 'string' || typeof id !== 'string' || !type || type === id) continue;
			if (table.has(type) && table.get(type) !== id) {
				throw new PluginPublishError(`тип ноды «${type}» в истории принадлежал двум плагинам: ${table.get(type)} и ${id}`);
			}
			table.set(type, id);
		}
	}
	return Object.fromEntries([...table].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// ── Сборка ────────────────────────────────────────────────────────────────────

async function exists(p) {
	try {
		await fs.access(p);
		return true;
	} catch {
		return false;
	}
}

/** node_modules для сборки из временной папки: свой у root, иначе у копии со скриптом. */
async function nodeModulesOf(root) {
	for (const candidate of [path.join(root, 'node_modules'), path.join(scriptRepoRoot, 'node_modules')]) {
		if (await exists(candidate)) return fs.realpath(candidate);
	}
	throw new PluginPublishError('Нет node_modules для сборки (npm install в корне репозитория)');
}

/** Достать из ревизии папку плагина и общий код в `checkout` — через git archive. */
async function extractRevision(root, entry, checkout) {
	const wanted = [`plugins-dev/${entry.folder}`, ...SHARED_PATHS].filter((p) => existsAt(root, entry.rev, p));
	const tar = git(root, ['archive', '--format=tar', entry.rev, '--', ...wanted], { binary: true });
	await fs.mkdir(checkout, { recursive: true });
	const result = spawnSync('tar', ['-x', '-f', '-', '-C', checkout], { input: tar, maxBuffer: 64 * 1024 * 1024 });
	if (result.status !== 0) throw new PluginPublishError(`${entry.id}: распаковка исходников ${entry.rev.slice(0, 7)} не удалась: ${result.stderr?.toString('utf8') ?? ''}`);
}

/**
 * Собрать одну старую линию в `workspace`: исходник ревизии → обычная v1-сборка с
 * `--release` → plugin.json с `minApp`. Возвращает `{ outDir, hash, manifest, uiType }`;
 * `build`/`hash` в plugin.json дописывает выпуск, когда номер известен.
 */
export async function buildLegacyLine({ root, entry, workspace }) {
	const key = `${entry.id}@${entry.line}`;
	const checkout = path.join(workspace, `src-${key}`);
	const outRoot = path.join(workspace, 'out');
	await fs.rm(checkout, { recursive: true, force: true });
	await extractRevision(root, entry, checkout);
	await fs.symlink(await nodeModulesOf(root), path.join(checkout, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');

	const result = spawnSync(process.execPath, [BUILD_PLUGIN_JS, entry.folder, '--out-root', outRoot, '--release'], { cwd: checkout, encoding: 'utf8' });
	if (result.status !== 0) throw new PluginPublishError(`${key}: v1-сборка упала\n${result.stdout ?? ''}${result.stderr ?? ''}`);
	const outDir = path.join(outRoot, key);
	if (!(await exists(path.join(outDir, 'plugin.json')))) throw new PluginPublishError(`${key}: сборка не создала ${outDir}`);

	const manifestPath = path.join(outDir, 'plugin.json');
	const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
	if (manifest.id !== entry.id || manifest.version !== entry.line || manifest.apiVersion !== 1) {
		throw new PluginPublishError(`${key}: plugin.json сборки — ${manifest.id}@${manifest.version} apiVersion ${manifest.apiVersion}`);
	}
	if (!manifest.main || !(await exists(path.join(outDir, manifest.main)))) throw new PluginPublishError(`${key}: нет точки входа ${manifest.main}`);
	delete manifest.build;
	delete manifest.hash;
	// minApp пишется всегда, как у v2: build.json подписывает то же значение, программа
	// сверяет их. Сборки каталога ставит только 0.4+, а v1 они исполняют.
	manifest.minApp ??= DEFAULT_MIN_APP;
	await fs.writeFile(manifestPath, JSON.stringify(manifest, null, '\t') + '\n');
	await assertPortableRelease(outDir, { root: checkout });
	const hash = await hashPluginDirectory(outDir);
	let uiType = null;
	try {
		uiType = JSON.parse(await fs.readFile(path.join(outDir, 'ui.json'), 'utf8')).type ?? null;
	} catch {
		uiType = null;
	}
	await fs.rm(checkout, { recursive: true, force: true });
	return { outDir, hash, manifest, uiType };
}

// ── Сверка с локальной сборкой ────────────────────────────────────────────────

async function listFiles(dir, rel = '') {
	const out = [];
	for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
		const relPath = rel ? `${rel}/${entry.name}` : entry.name;
		if (entry.isDirectory()) out.push(...(await listFiles(dir, relPath)));
		else out.push(relPath);
	}
	return out.sort();
}

const DETACHED = new Set(['build.json', 'build.json.sig']);
const stripSourceMap = (text) => text.replace(/^\/\/# sourceMappingURL=data:.*(?:\r?\n|$)/gm, '');
const clip = (s) => (s.length > 100 ? `${s.slice(0, 97)}…` : s);

function textDiff(file, local, built) {
	const a = local.split('\n');
	const b = built.split('\n');
	let differ = 0;
	let first = -1;
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		if (a[i] === b[i]) continue;
		differ++;
		if (first < 0) first = i;
	}
	return `${file}: отличается строк — ${differ} (локальная ${a.length}, собранная ${b.length}); первая — ${first + 1}: «${clip(a[first] ?? '')}» ≠ «${clip(b[first] ?? '')}»`;
}

/**
 * Сверка собранной линии с локальной `distr-plugins/<id>@<линия>`: состав файлов,
 * ui.json и прочее — байтами, точка входа — без встроенной карты исходников (у dev-сборки
 * она есть, у выпуска нет), plugin.json — без служебных build/hash/minApp.
 */
export async function compareWithLocal({ outDir, localDir, main }) {
	if (!(await exists(path.join(localDir, 'plugin.json')))) return { status: 'missing', details: [`нет ${localDir}`] };
	const builtFiles = (await listFiles(outDir)).filter((f) => !DETACHED.has(f));
	const localFiles = (await listFiles(localDir)).filter((f) => !DETACHED.has(f));
	const details = [];
	for (const f of localFiles) if (!builtFiles.includes(f)) details.push(`только в локальной: ${f}`);
	for (const f of builtFiles) if (!localFiles.includes(f)) details.push(`только в собранной: ${f}`);
	for (const f of builtFiles.filter((x) => localFiles.includes(x))) {
		const [local, built] = await Promise.all([fs.readFile(path.join(localDir, f)), fs.readFile(path.join(outDir, f))]);
		if (f === 'plugin.json') {
			const strip = (bytes) => {
				const value = JSON.parse(bytes.toString('utf8'));
				for (const k of ['build', 'hash', 'minApp']) delete value[k];
				return canonicalJson(value);
			};
			if (strip(local) !== strip(built)) details.push(`plugin.json: ${strip(local)} ≠ ${strip(built)}`);
		} else if (f === main) {
			const a = stripSourceMap(local.toString('utf8'));
			const b = stripSourceMap(built.toString('utf8'));
			if (a !== b) details.push(textDiff(f, a, b));
		} else if (!local.equals(built)) {
			details.push(/\.(json|js|css|txt)$/.test(f) ? textDiff(f, local.toString('utf8'), built.toString('utf8')) : `${f}: байты отличаются`);
		}
	}
	return { status: details.length ? 'differs' : 'same', details };
}

// ── Выпуск ────────────────────────────────────────────────────────────────────

function publicPemFromPrivate(privateKeyPem) {
	return createPublicKey(createPrivateKey(privateKeyPem)).export({ format: 'pem', type: 'spki' });
}

/**
 * Выпуск старых линий. По умолчанию dry-run: POST только при dryRun:false. Отчёт —
 * безопасный JSON; неперечислимое report.artifacts — архивы и подписанные build.json.
 */
export async function publishLegacyPlugins({
	root,
	ids,
	baseUrl,
	token,
	privateKeyPem,
	dryRun = true,
	offlineState = false,
	fetchImpl,
	compareRoot,
	outputRoot,
	releaseRev = RELEASE_0_3_REV,
	latestV1 = false,
}) {
	if (typeof root !== 'string' || !root) throw new PluginPublishError('Не указан root репозитория');
	if (typeof privateKeyPem !== 'string' || !privateKeyPem) throw new PluginPublishError('Нет закрытого ключа подписи плагинов');
	if (offlineState && dryRun === false) throw new PluginPublishError('offline-state без каталога несовместим с реальной публикацией');
	const { lines: all, skipped } = listLegacyLines(root, { releaseRev: latestV1 ? null : releaseRev });
	let selected = all;
	if (ids !== undefined) {
		if (!Array.isArray(ids) || ids.length === 0 || new Set(ids).size !== ids.length) throw new PluginPublishError('Список плагинов пуст или содержит повторы');
		selected = ids.map((id) => {
			const found = all.find((item) => item.id === id);
			if (found) return found;
			const why = skipped.find((s) => s.id === id || s.folder === id);
			throw new PluginPublishError(`У «${id}» нет старой линии для выпуска${why ? `: ${why.reason}` : ''}`);
		});
	}
	if (selected.length === 0) throw new PluginPublishError('Старых линий для выпуска нет');

	const ownOutput = outputRoot === undefined;
	const workspace = outputRoot ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-legacy-publish-')));
	const trustedKeys = [publicPemFromPrivate(privateKeyPem)];
	const localRoot = compareRoot ?? path.join(root, 'distr-plugins');
	try {
		const prepared = [];
		for (const entry of selected) {
			const built = await buildLegacyLine({ root, entry, workspace });
			const compare = await compareWithLocal({ outDir: built.outDir, localDir: path.join(localRoot, `${entry.id}@${entry.line}`), main: built.manifest.main });
			prepared.push({ entry, built, compare });
		}
		const state = offlineState ? null : await fetchPublishState({ baseUrl, token, fetchImpl });
		const report = { dryRun, offlineState, items: [], skipped };
		const artifacts = new Map();
		Object.defineProperty(report, 'artifacts', { value: artifacts, enumerable: false });

		for (const { entry, built, compare } of prepared) {
			const source = { id: entry.id, line: entry.line, hash: built.hash };
			const plan = offlineState
				? { action: 'publish', ...source, build: 1, version: `${entry.line}.1`, offline: true }
				: planPluginPublication(source, state);
			const about = { folder: entry.folder, rev: entry.rev, source: entry.source, latestV1Rev: entry.latestV1Rev, apiVersion: 1, uiType: built.uiType, compare };
			if (plan.action === 'skip') {
				report.items.push({ ...plan, ...about, status: 'skipped' });
				continue;
			}
			const manifestPath = path.join(built.outDir, 'plugin.json');
			const manifest = { ...built.manifest, build: plan.build, hash: built.hash };
			await fs.writeFile(manifestPath, JSON.stringify(manifest, null, '\t') + '\n');
			if ((await hashPluginDirectory(built.outDir)) !== built.hash) throw new PluginPublishError(`${entry.id}@${entry.line}: хеш изменился после записи номера`);
			const build = signBuildManifest(
				{ id: entry.id, line: entry.line, build: plan.build, version: `${entry.line}.${plan.build}`, hash: built.hash, apiVersion: 1, minApp: manifest.minApp },
				privateKeyPem,
			);
			await fs.writeFile(path.join(built.outDir, 'build.json'), buildSigningBytes(build));
			await fs.writeFile(path.join(built.outDir, 'build.json.sig'), JSON.stringify(build.signature) + '\n');
			const archive = await createPluginArchive(built.outDir);
			const verified = await verifyPluginArchive({ archive, build, trustedKeys, destinationRoot: workspace });
			await verified.cleanup();
			artifacts.set(`${entry.id}\0${entry.line}`, { archive, build, directory: built.outDir });
			const item = { ...plan, ...about, status: dryRun ? 'planned' : 'published' };
			if (!dryRun) {
				const receipt = await postPluginPublication({ baseUrl, token, archive, build, fetchImpl });
				item.draft = receipt.draft;
			}
			report.items.push(item);
		}
		return report;
	} finally {
		if (ownOutput) await fs.rm(workspace, { recursive: true, force: true });
	}
}

// ── CLI ───────────────────────────────────────────────────────────────────────

function usage(message) {
	throw new PluginPublishError(
		`${message}\nИспользование: node plugins-dev/_packScripts/release-legacy-plugins.mjs [--dry-run|--publish] [--ephemeral-key] [--offline-state] [--plugins id1,id2] [--compare <dir>] [--latest-v1] | --types`,
	);
}

function parseArgs(argv) {
	const options = { dryRun: true, publish: false, ephemeralKey: false, offlineState: false, plugins: undefined, compare: undefined, types: false, latestV1: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--dry-run') options.dryRun = true;
		else if (arg === '--publish') {
			options.publish = true;
			options.dryRun = false;
		} else if (arg === '--ephemeral-key') options.ephemeralKey = true;
		else if (arg === '--offline-state') options.offlineState = true;
		else if (arg === '--types') options.types = true;
		else if (arg === '--latest-v1') options.latestV1 = true;
		else if (arg === '--compare') {
			options.compare = argv[++i];
			if (!options.compare) usage('--compare требует папку');
		} else if (arg === '--plugins') {
			const value = argv[++i];
			if (!value) usage('--plugins требует список id через запятую');
			options.plugins = value.split(',').map((id) => id.trim()).filter(Boolean);
			if (!options.plugins.length) usage('--plugins: пустой список id');
		} else usage(`Неизвестный аргумент: ${arg}`);
	}
	return options;
}

function summaryLine(item) {
	const type = item.uiType && item.uiType !== item.id ? `, тип ноды ${item.uiType}` : '';
	const status = item.status === 'skipped' ? `skip (в каталоге ${item.version} с тем же хешем)` : `${item.status} ${item.version}`;
	const compare = item.compare.status === 'same' ? 'совпадает с локальной' : item.compare.status === 'missing' ? 'локальной сборки нет' : `РАСХОЖДЕНИЯ: ${item.compare.details.length}`;
	const from = item.source === 'release-0.3' ? `выпуск 0.3.23 ${item.rev.slice(0, 7)}` : `последняя v1 ${item.rev.slice(0, 7)}`;
	return `  ${item.id}@${item.line}${type} — ${status}; исходник: ${from}; сверка: ${compare}`;
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	const root = process.cwd();
	if (options.types) {
		process.stdout.write(`${JSON.stringify(legacyNodeTypeTable(root), null, '\t')}\n`);
		return;
	}
	if (options.publish && options.ephemeralKey) usage('--ephemeral-key несовместим с --publish: выпуск подписывается только настоящим ключом');
	if (options.publish && options.offlineState) usage('--publish требует реального publish/state, а не --offline-state');

	const baseUrl = process.env.YUVER_PLUGIN_CATALOG_URL;
	const token = process.env.YUVER_PLUGIN_PUBLISH_TOKEN;
	const needsCatalog = !options.offlineState;
	if (needsCatalog && !baseUrl) usage('Нет YUVER_PLUGIN_CATALOG_URL: укажите секрет или --offline-state для локальной проверки');
	if (needsCatalog && !token) usage('Нет YUVER_PLUGIN_PUBLISH_TOKEN: укажите секрет или --offline-state для локальной проверки');

	let privateKeyPem = process.env.YUVER_PLUGIN_SIGNING_KEY || null;
	const passphrase = process.env.YUVER_PLUGIN_SIGNING_KEY_PASSPHRASE;
	if (privateKeyPem && passphrase) {
		// signBuildManifest ждёт PEM: расшифрованный ключ — тем же форматом.
		privateKeyPem = createPrivateKey({ key: privateKeyPem, passphrase }).export({ format: 'pem', type: 'pkcs8' });
	}
	if (!privateKeyPem) {
		if (options.ephemeralKey) privateKeyPem = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
		else usage('Нет YUVER_PLUGIN_SIGNING_KEY: укажите секрет или --ephemeral-key для проверки без выпуска');
	}

	const report = await publishLegacyPlugins({
		root,
		ids: options.plugins,
		baseUrl: needsCatalog ? baseUrl : undefined,
		token: needsCatalog ? token : undefined,
		privateKeyPem,
		dryRun: options.dryRun,
		offlineState: options.offlineState,
		compareRoot: options.compare ? path.resolve(root, options.compare) : undefined,
		latestV1: options.latestV1,
	});
	// stdout — машинный JSON-отчёт; сводка для человека — в stderr.
	process.stdout.write(`${JSON.stringify(report, null, '\t')}\n`);
	const published = report.items.filter((item) => item.status === 'published').length;
	const differs = report.items.filter((item) => item.compare.status === 'differs');
	process.stderr.write(
		[
			`Старые линии v1 — режим: ${options.dryRun ? 'dry-run (POST не отправлялся)' : 'публикация'}, линий: ${report.items.length}, опубликовано: ${published}, ключ: ${options.ephemeralKey ? 'одноразовый тестовый' : 'секрет'}`,
			...report.items.map(summaryLine),
			...(report.skipped.length ? ['Пропущены:', ...report.skipped.map((s) => `  ${s.folder}: ${s.reason}`)] : []),
			...(differs.length ? ['Расхождения с локальными сборками:', ...differs.flatMap((item) => [`  ${item.id}@${item.line}:`, ...item.compare.details.map((d) => `    ${d}`)])] : []),
		].join('\n') + '\n',
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	try {
		await main();
	} catch (error) {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}
