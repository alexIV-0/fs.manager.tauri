// Новые ключи описания ноды (openspec/changes/plugin-list-by-reference, задача 1.3): вход по ссылке
// `ref`, поле `fromFile`, поле в строке другого `inlineBefore`, подпись варианта по числу
// `countLabel`. Проверка описания (v2-format.js) и сборка плагина, который ими пользуется.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPluginV2 } from './build-plugin-v2.js';
import { validateManifestV2, validateNodeDescription } from './v2-format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Правильное описание со всеми новыми ключами — основа для порчи. */
function good() {
	return {
		id: 'x',
		line: '0.1',
		title: 'X',
		hosts: ['machine', 'site'],
		inputs: [{ id: 'files', type: 'file', label: 'Files', list: true, ref: true }],
		outputs: [{ id: 'out', type: 'file', label: 'Out', list: true }],
		fields: [
			{ id: 'text', kind: 'text', label: 'Text', input: true, fromFile: 'name' },
			{
				id: 'mode',
				kind: 'select',
				label: 'Mode',
				default: 'all',
				options: [{ value: 'all' }, { value: 'random', label: { ru: 'Случайные', en: 'Random' }, countLabel: { one: { ru: 'Случайный', en: 'Random' }, many: 'Случайных' } }],
			},
			{ id: 'count', kind: 'number', label: 'Count', default: 1, min: 1, max: 100, format: 'integer', showIf: { param: 'mode', in: ['random'] }, inlineBefore: 'mode' },
		],
	};
}

/** Описание с правкой: `edit(desc)` портит копию. */
function errorsOf(edit) {
	const desc = good();
	edit(desc);
	return validateNodeDescription(desc).errors;
}

function expectError(errors, fragment) {
	assert.ok(
		errors.some((e) => e.includes(fragment)),
		`ждали ошибку «${fragment}», получили: ${errors.join('; ') || 'ошибок нет'}`,
	);
}

test('новые ключи в правильном описании проходят без ошибок и предупреждений', () => {
	const report = validateNodeDescription(good());
	assert.deepEqual(report.errors, []);
	assert.deepEqual(report.warnings, []);
});

test('ref — только у входа и только true/false', () => {
	expectError(
		errorsOf((d) => (d.outputs[0].ref = true)),
		'«ref» (файлы по ссылке) бывает только у входа',
	);
	expectError(
		errorsOf((d) => (d.inputs[0].ref = 'yes')),
		'«ref» — true/false',
	);
	assert.deepEqual(
		errorsOf((d) => (d.inputs[0].ref = false)),
		[],
	);
});

test('fromFile — только «name» и только у text со связью', () => {
	expectError(
		errorsOf((d) => (d.fields[0].fromFile = 'path')),
		'«fromFile» — только «name»',
	);
	expectError(
		errorsOf((d) => delete d.fields[0].input),
		'«fromFile» бывает только у text со связью',
	);
	expectError(
		errorsOf((d) => (d.fields[0].kind = 'textarea')),
		'«fromFile» бывает только у text со связью',
	);
	expectError(
		errorsOf((d) => (d.fields[1].fromFile = 'name')),
		'«fromFile» бывает только у text со связью',
	);
});

test('inlineBefore — id существующего поля, не само поле, без цепочек', () => {
	expectError(
		errorsOf((d) => (d.fields[2].inlineBefore = 'nope')),
		'поля «nope» нет среди полей ноды',
	);
	expectError(
		errorsOf((d) => (d.fields[2].inlineBefore = 'count')),
		'не встраивается само в себя',
	);
	expectError(
		errorsOf((d) => (d.fields[2].inlineBefore = 'files')),
		'поля «files» нет среди полей ноды',
	);
	expectError(
		errorsOf((d) => (d.fields[2].inlineBefore = 3)),
		'«inlineBefore» — id поля',
	);
	expectError(
		errorsOf((d) => (d.fields[1].inlineBefore = 'text')),
		'«mode» само встроено в «text» — цепочки не бывают',
	);
});

test('countLabel — { one, many } с непустыми подписями', () => {
	const random = (d) => d.fields[1].options[1];
	expectError(
		errorsOf((d) => delete random(d).countLabel.many),
		'countLabel — { one, many }',
	);
	expectError(
		errorsOf((d) => (random(d).countLabel.one = '')),
		'countLabel — { one, many }',
	);
	expectError(
		errorsOf((d) => (random(d).countLabel.one = { en: 'Random' })),
		'countLabel — { one, many }',
	);
	expectError(
		errorsOf((d) => (random(d).countLabel.few = 'x')),
		'countLabel — { one, many }',
	);
	expectError(
		errorsOf((d) => (random(d).countLabel = 'Случайные')),
		'countLabel — { one, many }',
	);
});

test('countLabel без числа перед выбором — предупреждение, не ошибка', () => {
	const desc = good();
	delete desc.fields[2].inlineBefore;
	const report = validateNodeDescription(desc);
	assert.deepEqual(report.errors, []);
	assert.equal(report.warnings.length, 1);
	assert.match(report.warnings[0], /countLabel у вариантов, но числа перед выбором/);
});

test('сборка elementFromArray: новые ключи доходят до node.json, исходник не меняется', async (t) => {
	const outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-node-format-build-'));
	t.after(() => fs.rm(outputRoot, { recursive: true, force: true }));
	const pluginDir = path.join(root, 'plugins-dev', 'elementFromArray');
	const sourcePath = path.join(pluginDir, 'plugin.json');
	const before = await fs.readFile(sourcePath, 'utf8');
	const manifest = JSON.parse(before);
	const result = await buildPluginV2({ root, pluginDir, manifest, outputRoot });

	assert.equal(path.basename(result.outDir), `elementFromArray@${manifest.version}`);
	assert.equal(await fs.readFile(sourcePath, 'utf8'), before);
	const built = JSON.parse(await fs.readFile(path.join(result.outDir, 'plugin.json'), 'utf8'));
	const node = JSON.parse(await fs.readFile(path.join(result.outDir, 'node.json'), 'utf8'));
	assert.deepEqual(validateManifestV2(built), []);
	const report = validateNodeDescription(node, built);
	assert.deepEqual(report.errors, []);
	assert.deepEqual(report.warnings, []);
	assert.deepEqual(built.hosts, ['machine', 'site']);
	assert.equal(built.files.upgrade, true);

	assert.equal(node.inputs.find((p) => p.id === 'inputFile')?.ref, true);
	const text = node.fields.find((f) => f.id === 'textInFName');
	assert.deepEqual([text?.kind, text?.input, text?.fromFile], ['text', true, 'name']);
	assert.equal(node.fields.find((f) => f.id === 'count')?.inlineBefore, 'ddm');
	assert.deepEqual(node.fields.find((f) => f.id === 'ddm')?.options.find((o) => o.value === 'Random')?.countLabel, {
		one: { ru: 'Случайный', en: 'Random' },
		many: { ru: 'Случайных', en: 'Random' },
	});
});
