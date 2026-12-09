// Структурная проверка .github/workflows/plugins.yml — локально проверяемая часть
// требований CI (запуски, порядок проверок, секреты). Реальные прогоны на GitHub
// остаются за задачами приёмки; этот тест держит договор workflow от дрейфа.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowPath = path.join(root, '.github', 'workflows', 'plugins.yml');

const PLUGIN_SECRETS = ['YUVER_PLUGIN_CATALOG_URL', 'YUVER_PLUGIN_PUBLISH_TOKEN', 'YUVER_PLUGIN_SIGNING_KEY', 'YUVER_PLUGIN_SIGNING_KEY_PASSPHRASE'];

async function loadWorkflow() {
	const text = await fs.readFile(workflowPath, 'utf8');
	assert.equal(text.includes('\t'), false, 'YAML не использует табуляцию в отступах');
	return parse(text);
}

function jobSecrets(job) {
	const found = new Set();
	const walk = (value) => {
		if (typeof value === 'string') {
			for (const match of value.matchAll(/\$\{\{\s*secrets\.([A-Za-z0-9_]+)/g)) found.add(match[1]);
		} else if (Array.isArray(value)) value.forEach(walk);
		else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
	};
	walk(job);
	return found;
}

function runCommands(job) {
	const commands = [];
	for (const step of job.steps ?? []) if (typeof step.run === 'string') commands.push(step.run);
	return commands.join('\n');
}

test('workflow: выпуск запускается только изменениями plugins-dev/ и kit/ на main', async () => {
	const workflow = await loadWorkflow();
	const triggers = workflow.on;
	assert.ok(triggers, 'есть блок on');
	assert.deepEqual(triggers.push?.branches, ['main']);
	assert.deepEqual(triggers.push?.paths, ['plugins-dev/**', 'kit/**']);
	assert.deepEqual(triggers.pull_request?.branches, ['main']);
	// PR по тем же путям; вне путей выпуск не запускается вовсе — фильтр GitHub Actions.
	assert.deepEqual(triggers.pull_request?.paths, ['plugins-dev/**', 'kit/**']);
});

test('workflow: обязательные проверки переиспользуют существующие команды', async () => {
	const workflow = await loadWorkflow();
	const jobs = workflow.jobs;
	assert.match(runCommands(jobs.typecheck), /npx tsc --noEmit(?! -p)/);
	assert.match(runCommands(jobs.typecheck), /npx tsc --noEmit -p plugins-dev\/tsconfig\.json/);
	assert.match(runCommands(jobs['ffmpeg-scan']), /npm run ffmpeg:scan/);
	assert.match(runCommands(jobs['release-tests']), /npm run plug:release:test/);
	const allCommands = Object.values(jobs).map(runCommands).join('\n');
	assert.doesNotMatch(allCommands, /plug:watch/, 'вотчер dev-режима не вовлекается в публикацию');
	assert.doesNotMatch(allCommands, /plug:pack/, 'ручной plug:pack не вовлекается в публикацию');
	assert.doesNotMatch(allCommands, /npm run build/, 'полный сборочный build не запускается');
});

test('workflow: публикация стоит после всех проверок и не обходится при сбое', async () => {
	const workflow = await loadWorkflow();
	const jobs = workflow.jobs;
	const checkJobs = ['typecheck', 'ffmpeg-scan', 'release-tests'];
	assert.deepEqual(new Set(jobs['release-check'].needs), new Set(checkJobs));
	// release-publish зависит от всех остальных задач: сбой любой проверки
	// (механика needs GitHub Actions) не даёт шагу POST выполниться.
	assert.deepEqual(new Set(jobs['release-publish'].needs), new Set([...checkJobs, 'release-check']));
	assert.equal(jobs['release-publish'].if, "github.event_name == 'push' && github.ref == 'refs/heads/main'");
	// dry-run идёт раньше POST: упавший dry-run заваливает job до публикации.
	const names = jobs['release-publish'].steps.map((step) => step.name ?? step.run);
	assert.ok(names.findIndex((n) => /dry-run/i.test(n)) < names.findIndex((n) => /Публикация/i.test(n)));
});

test('workflow: PR-достижимые задачи без секретов, публикация — с раздельными', async () => {
	const workflow = await loadWorkflow();
	const jobs = workflow.jobs;
	for (const [name, job] of Object.entries(jobs)) {
		if (name === 'release-publish') continue;
		assert.deepEqual([...jobSecrets(job)], [], `задача ${name} не ссылается на секреты`);
	}
	// Секреты только в env шагов release-publish и только из выпуска плагинов:
	// ключ подписи отделён от minisign программы, токен публикации один, read-токен
	// стартового набора здесь не используется вовсе.
	const publishSecrets = [...jobSecrets(jobs['release-publish'])].sort();
	assert.deepEqual(publishSecrets, [...PLUGIN_SECRETS].sort());
	for (const step of jobs['release-publish'].steps ?? []) {
		for (const envValue of Object.values(step.env ?? {})) {
			assert.match(envValue, /^\$\{\{ secrets\.[A-Za-z0-9_]+ \}\}$/, 'секрет передаётся как есть, без echo в команды');
		}
	}
	const commands = runCommands(jobs['release-check']);
	assert.match(commands, /--dry-run --ephemeral-key --offline-state/);
	assert.equal(workflow.permissions?.contents, 'read');
	assert.equal(workflow.concurrency?.['cancel-in-progress'], false, 'прогоны выпуска не снимают друг друга');
});

// Задача 4.6 (локально проверяемая часть): push, меняющий только plugins-dev/,
// не пересобирает программу. kit/ не исключается — его использует ядро.
// Реальный прогон на GitHub остаётся за приёмкой.
test('release.yml: push в main игнорирует plugins-dev/**, но не kit/', async () => {
	const text = await fs.readFile(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
	const release = parse(text);
	const push = release.on?.push;
	assert.deepEqual(push?.branches, ['main']);
	assert.ok(Array.isArray(push?.['paths-ignore']), 'у push есть paths-ignore');
	assert.ok(push['paths-ignore'].includes('plugins-dev/**'), 'plugins-dev/** исключён');
	assert.equal(push.paths, undefined, 'paths и paths-ignore у одного события GitHub не совмещает');
	for (const pattern of push['paths-ignore']) {
		assert.doesNotMatch(pattern, /^(\*\*\/?)?kit(\/|$)|^\*\*$|^\*$/, `kit/ не исключается: ${pattern}`);
	}
	assert.ok('workflow_dispatch' in release.on, 'ручной запуск релиза сохранён');
});
