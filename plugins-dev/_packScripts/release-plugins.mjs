// CLI выпуска плагинов в каталог сайта — вход CI (.github/workflows/plugins.yml)
// и локальных проверок. По умолчанию dry-run: POST не отправляется.
//
// Переменные окружения (секреты CI, в журнал не печатаются):
//   YUVER_PLUGIN_CATALOG_URL          базовый URL каталога (без учётных данных)
//   YUVER_PLUGIN_PUBLISH_TOKEN        токен публикации (GET publish/state + POST publish)
//   YUVER_PLUGIN_SIGNING_KEY          закрытый ключ ed25519 в PEM
//   YUVER_PLUGIN_SIGNING_KEY_PASSPHRASE  необязательная фраза ключа
//
// Аргументы:
//   --dry-run         проверки, сборка, хеш, подпись, publish/state без POST (по умолчанию)
//   --publish         реальная публикация: после проверок отправить POST
//   --ephemeral-key   одноразовый ключ в памяти вместо секрета (только dry-run)
//   --offline-state   не спрашивать publish/state: без токена и URL, каждая линия
//                     планируется с номером 1 и пометкой offline (только dry-run)
//   --plugins a,b     выпускать только эти id (по умолчанию все v2, кроме системных)

import { generateKeyPairSync } from 'node:crypto';
import process from 'node:process';
import { publishPlugins, listPublishablePluginIds } from './plugin-publish.js';
import { PluginPublishError } from './plugin-publish-client.js';

function usage(message) {
	const text = `${message}\nИспользование: node plugins-dev/_packScripts/release-plugins.mjs [--dry-run|--publish] [--ephemeral-key] [--offline-state] [--plugins id1,id2]`;
	throw new PluginPublishError(text);
}

function parseArgs(argv) {
	const options = { dryRun: true, publish: false, ephemeralKey: false, offlineState: false, plugins: undefined };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--dry-run') options.dryRun = true;
		else if (arg === '--publish') {
			options.publish = true;
			options.dryRun = false;
		} else if (arg === '--ephemeral-key') options.ephemeralKey = true;
		else if (arg === '--offline-state') options.offlineState = true;
		else if (arg === '--plugins') {
			const value = argv[++i];
			if (!value) usage('--plugins требует список id через запятую');
			options.plugins = value.split(',').map((id) => id.trim()).filter(Boolean);
			if (!options.plugins.length) usage('--plugins: пустой список id');
		} else usage(`Неизвестный аргумент: ${arg}`);
	}
	return options;
}

function privateKeyFromEnv() {
	const pem = process.env.YUVER_PLUGIN_SIGNING_KEY;
	if (!pem) return null;
	const passphrase = process.env.YUVER_PLUGIN_SIGNING_KEY_PASSPHRASE;
	return passphrase ? { key: pem, passphrase } : pem;
}

function ephemeralPrivateKey() {
	const { privateKey } = generateKeyPairSync('ed25519');
	return privateKey.export({ format: 'pem', type: 'pkcs8' });
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	if (options.publish && options.ephemeralKey) usage('--ephemeral-key несовместим с --publish: выпуск подписывается только настоящим ключом');
	if (options.publish && options.offlineState) usage('--publish требует реального publish/state, а не --offline-state');

	const baseUrl = process.env.YUVER_PLUGIN_CATALOG_URL;
	const token = process.env.YUVER_PLUGIN_PUBLISH_TOKEN;
	const needsCatalog = !options.offlineState;
	if (needsCatalog && !baseUrl) usage('Нет YUVER_PLUGIN_CATALOG_URL: укажите секрет или --offline-state для локальной проверки');
	if (needsCatalog && !token) usage('Нет YUVER_PLUGIN_PUBLISH_TOKEN: укажите секрет или --offline-state для локальной проверки');

	let privateKeyPem = privateKeyFromEnv();
	if (privateKeyPem === null) {
		if (options.ephemeralKey) privateKeyPem = ephemeralPrivateKey();
		else usage('Нет YUVER_PLUGIN_SIGNING_KEY: укажите секрет или --ephemeral-key для проверки без выпуска');
	}

	const root = process.cwd();
	const selected = options.plugins ?? await listPublishablePluginIds(root);
	const report = await publishPlugins({
		root,
		ids: selected,
		baseUrl: needsCatalog ? baseUrl : undefined,
		token: needsCatalog ? token : undefined,
		privateKeyPem,
		dryRun: options.dryRun,
		offlineState: options.offlineState,
	});
	const published = report.items.filter((item) => item.status === 'published').length;
	// stdout — только машинный JSON-отчёт; сводка для человека — в stderr.
	process.stdout.write(`${JSON.stringify(report, null, '\t')}\n`);
	process.stderr.write(`Режим: ${options.dryRun ? 'dry-run (POST не отправлялся)' : 'публикация'}, плагинов: ${report.items.length}, опубликовано: ${published}, ключ: ${options.ephemeralKey ? 'одноразовый тестовый' : 'секрет CI'}\n`);
}

try {
	await main();
} catch (error) {
	process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
}
