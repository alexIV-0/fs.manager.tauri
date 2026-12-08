// Публикация плагинов в каталог сайта с этой машины — без пуша в main и без сборки
// программы. Делает то же, что задача release-publish в .github/workflows/plugins.yml:
// сначала проверка с каталогом (какие плагины изменились), затем, после подтверждения,
// публикация. Плагин с тем же хешем, что у последней сборки его линии, пропускается.
// Новые сборки попадают в черновик набора: на машины и сайт они уходят только после
// «Сделать текущим» в админке.
//
//   npm run plugins:publish                          все изменённые плагины v2
//   npm run plugins:publish -- --plugins a,b         только эти id
//   npm run plugins:publish -- --dry-run             только показать, что уйдёт
//   npm run plugins:publish -- --yes                 без вопроса «Опубликовать?»
//   npm run plugins:publish -- --allow-dirty         с незакоммиченными правками (не советуется)
//
// Откуда берутся данные (значения не печатаются):
//   адрес каталога   YUVER_PLUGIN_CATALOG_URL, иначе https://yuver.pro
//   ключ подписи     YUVER_PLUGIN_SIGNING_KEY (PEM) или файл из YUVER_PLUGIN_SIGNING_KEY_FILE,
//                    иначе ~/ffworks-secrets/plugin-signing/plugin-signing-prod.pem
//   токен публикации YUVER_PLUGIN_PUBLISH_TOKEN или файл из YUVER_PLUGIN_PUBLISH_TOKEN_FILE,
//                    иначе ~/ffworks-secrets/plugin-publish-token, если он есть, иначе вопрос
//                    в терминале (ввод не виден)
//
// Незакоммиченные правки в plugins-dev/ или kit/ останавливают публикацию: в каталоге
// должно лежать то же, что в git. Иначе выпуск из CI после пуша увидит другой хеш
// и опубликует линию ещё раз. Старые линии v1 — отдельно: release-legacy-plugins.mjs.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { listPublishablePluginIds, publishPlugins } from './plugin-publish.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_CATALOG_URL = 'https://yuver.pro';
const SECRETS_DIR = path.join(os.homedir(), 'ffworks-secrets');
const DEFAULT_KEY_FILE = path.join(SECRETS_DIR, 'plugin-signing', 'plugin-signing-prod.pem');
const DEFAULT_TOKEN_FILE = path.join(SECRETS_DIR, 'plugin-publish-token');

class UsageError extends Error {}

const say = (text = '') => process.stderr.write(`${text}\n`);

function parseArgs(argv) {
	const options = { plugins: undefined, dryRun: false, yes: false, allowDirty: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--dry-run') options.dryRun = true;
		else if (arg === '--yes' || arg === '-y') options.yes = true;
		else if (arg === '--allow-dirty') options.allowDirty = true;
		else if (arg === '--plugins') {
			const value = argv[++i];
			const ids = (value ?? '').split(',').map((id) => id.trim()).filter(Boolean);
			if (!ids.length) throw new UsageError('--plugins: нужен список id через запятую, например --plugins checkFolder,fileInfo');
			options.plugins = ids;
		} else throw new UsageError(`Неизвестный аргумент: ${arg}\nИспользование: npm run plugins:publish -- [--plugins a,b] [--dry-run] [--yes] [--allow-dirty]`);
	}
	return options;
}

function git(args) {
	return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

async function readSecretFile(file, what) {
	const stat = await fs.stat(file);
	// Файл секрета, открытый группе или всем, — повод сказать, но не повод падать.
	if ((stat.mode & 0o077) !== 0) say(`Внимание: ${what} (${file}) доступен другим пользователям. Закройте: chmod 600 "${file}"`);
	return (await fs.readFile(file, 'utf8')).trim();
}

async function exists(file) {
	try {
		await fs.access(file);
		return true;
	} catch {
		return false;
	}
}

async function signingKey() {
	if (process.env.YUVER_PLUGIN_SIGNING_KEY?.trim()) return process.env.YUVER_PLUGIN_SIGNING_KEY;
	const file = process.env.YUVER_PLUGIN_SIGNING_KEY_FILE?.trim() || DEFAULT_KEY_FILE;
	if (!(await exists(file))) {
		throw new UsageError(`Нет ключа подписи: ни YUVER_PLUGIN_SIGNING_KEY, ни файла ${file}.\nУкажите путь к PEM в YUVER_PLUGIN_SIGNING_KEY_FILE.`);
	}
	const pem = await readSecretFile(file, 'ключ подписи');
	if (!pem.includes('PRIVATE KEY')) throw new UsageError(`В ${file} нет закрытого ключа в PEM.`);
	return pem;
}

/** Скрытый ввод: символы не выводятся, вставка целиком работает, Ctrl+C отменяет. */
function askHidden(question) {
	const stdin = process.stdin;
	if (!stdin.isTTY) throw new UsageError('Нет токена публикации, а спросить негде (не терминал). Задайте YUVER_PLUGIN_PUBLISH_TOKEN.');
	// Эхо выключается ДО подсказки: вставка сразу после её появления уже не видна.
	stdin.setRawMode(true);
	process.stderr.write(question);
	return new Promise((resolve, reject) => {
		let value = '';
		const cleanup = () => {
			stdin.setRawMode(false);
			stdin.pause();
			stdin.off('data', onData);
			process.stderr.write('\n');
		};
		const onData = (chunk) => {
			for (const ch of chunk) {
				if (ch === '\r' || ch === '\n') {
					cleanup();
					resolve(value.trim());
					return;
				}
				if (ch === '\u0003') {
					cleanup();
					reject(new UsageError('Отменено.'));
					return;
				}
				if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
				else value += ch;
			}
		};
		stdin.setEncoding('utf8');
		stdin.resume();
		stdin.on('data', onData);
	});
}

async function publishToken() {
	if (process.env.YUVER_PLUGIN_PUBLISH_TOKEN?.trim()) return process.env.YUVER_PLUGIN_PUBLISH_TOKEN.trim();
	const file = process.env.YUVER_PLUGIN_PUBLISH_TOKEN_FILE?.trim() || DEFAULT_TOKEN_FILE;
	if (await exists(file)) return readSecretFile(file, 'токен публикации');
	const token = await askHidden('Токен публикации (pcp_…), ввод не виден — вставьте и нажмите Enter: ');
	if (!token) throw new UsageError('Токен пустой — публикация отменена.');
	return token;
}

async function confirm(question) {
	if (!process.stdin.isTTY) throw new UsageError('Подтвердить публикацию негде (не терминал). Запустите с --yes, если уверены.');
	const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
	try {
		return /^(y|yes|д|да)$/i.test((await rl.question(question)).trim());
	} finally {
		rl.close();
	}
}

function describePlan(items) {
	const planned = items.filter((item) => item.status === 'planned');
	const skipped = items.filter((item) => item.status === 'skipped');
	if (planned.length) {
		say(`Новые сборки (${planned.length}):`);
		for (const item of planned) say(`  ${item.id} ${item.line} → ${item.version}`);
	}
	say(`Без изменений, пропускаются: ${skipped.length}`);
	return planned;
}

async function main() {
	const options = parseArgs(process.argv.slice(2));

	const dirty = git(['status', '--porcelain', '--', 'plugins-dev', 'kit']);
	if (dirty && !options.allowDirty) {
		throw new UsageError(
			`Незакоммиченные правки в plugins-dev/ или kit/:\n${dirty}\n` +
				'Сначала закоммитьте их: в каталоге должно быть то же, что в git. Обойти — --allow-dirty.',
		);
	}
	const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
	const commit = git(['rev-parse', '--short', 'HEAD']);
	const baseUrl = (process.env.YUVER_PLUGIN_CATALOG_URL?.trim() || DEFAULT_CATALOG_URL).replace(/\/+$/, '');

	say(`Каталог: ${baseUrl} · ${branch} @ ${commit}${dirty ? ' + незакоммиченные правки' : ''}`);
	const privateKeyPem = await signingKey();
	const token = await publishToken();
	const ids = options.plugins ?? (await listPublishablePluginIds(ROOT));

	say(`Собираю и сверяю с каталогом: ${ids.length} плагин(ов)…`);
	const check = await publishPlugins({ root: ROOT, ids, baseUrl, token, privateKeyPem, dryRun: true });
	const planned = describePlan(check.items);
	if (!planned.length) {
		say('Публиковать нечего: все плагины совпадают с последними сборками в каталоге.');
		return;
	}
	if (options.dryRun) {
		say('Только проверка (--dry-run): ничего не отправлено.');
		return;
	}
	if (!options.yes && !(await confirm(`Опубликовать ${planned.length}? [y/N] `))) {
		say('Отменено, ничего не отправлено.');
		return;
	}

	// Публикуем ровно то, что показали: неизменённые всё равно пропустятся по хешу.
	const report = await publishPlugins({ root: ROOT, ids: planned.map((item) => item.id), baseUrl, token, privateKeyPem, dryRun: false });
	const published = report.items.filter((item) => item.status === 'published');
	for (const item of published) say(`  опубликован ${item.id} ${item.version}`);
	const drafts = [...new Set(published.map((item) => item.draft).filter((draft) => draft != null))];
	say(`Опубликовано: ${published.length}${drafts.length ? `, черновик набора #${drafts.join(', #')}` : ''}.`);
	say('Дальше — админка сайта → Плагины: у черновика «Машины проверки» или «Сделать текущим».');
}

try {
	await main();
} catch (error) {
	say(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
