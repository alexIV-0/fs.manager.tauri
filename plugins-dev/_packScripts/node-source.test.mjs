// Тесты точечной правки node.ts (node-source.mjs, openspec/changes/add-v2-plugin-builder).
// Работают на копиях плагинов во временной папке: репозиторий не меняется.
//   node --test plugins-dev/_packScripts/node-source.test.mjs

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { create, read, write } from './node-source.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let tmp;
let ids = [];
const cwd = process.cwd();

before(async () => {
	tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ffw-node-source-'));
	await fs.cp(path.join(REPO, 'kit'), path.join(tmp, 'kit'), { recursive: true });
	await fs.symlink(path.join(REPO, 'node_modules'), path.join(tmp, 'node_modules'));
	await fs.mkdir(path.join(tmp, 'scripts', 'plugin-cases'), { recursive: true });
	for (const dir of await fs.readdir(path.join(REPO, 'plugins-dev'))) {
		const src = path.join(REPO, 'plugins-dev', dir);
		const isV2 = await fs.access(path.join(src, 'node.ts')).then(() => true, () => false);
		if (dir === '_template' || isV2) {
			await fs.cp(src, path.join(tmp, 'plugins-dev', dir), { recursive: true, filter: (p) => !p.includes(`${path.sep}node_modules`) });
			if (dir !== '_template') ids.push(dir);
		}
	}
	process.chdir(tmp);
});

after(async () => {
	process.chdir(cwd);
	await fs.rm(tmp, { recursive: true, force: true });
});

const nodeText = (id) => fs.readFile(path.join(tmp, 'plugins-dev', id, 'node.ts'), 'utf8');
const clone = (v) => JSON.parse(JSON.stringify(v));
const isLocked = (locked, p) => locked.some((l) => p === l || p.startsWith(`${l}.`));
/** Строки, которые изменились (по позициям, файлы одной длины в строках). */
function changedLines(a, b) {
	const x = a.split('\n');
	const y = b.split('\n');
	return { count: Math.abs(x.length - y.length), diff: x.map((l, i) => (l !== y[i] ? [l, y[i]] : null)).filter(Boolean) };
}

test('read → write без правок не меняет ни байта (все плагины v2)', async () => {
	assert.ok(ids.length >= 40, `плагинов v2: ${ids.length}`);
	for (const id of ids) {
		const before = await nodeText(id);
		const r = await read(id);
		assert.equal(r.ok, true, id);
		const w = await write(id, { node: r.node });
		assert.deepEqual(w, { ok: true, changed: false }, id);
		assert.equal(await nodeText(id), before, id);
	}
});

test('подпись поля меняется на месте одной строкой, остальное побайтно то же', async () => {
	const before = await nodeText('cutSegment');
	const { node } = await read('cutSegment');
	const want = clone(node);
	want.fields.find((f) => f.id === 'accuracy').label = { ru: 'Точность резки', en: 'Accuracy' };
	assert.deepEqual(await write('cutSegment', { node: want }), { ok: true, changed: true });
	const after = await nodeText('cutSegment');
	const { count, diff } = changedLines(before, after);
	assert.equal(count, 0);
	assert.deepEqual(diff, [["\t\t\tlabel: { ru: 'Точность', en: 'Accuracy' },", "\t\t\tlabel: { ru: 'Точность резки', en: 'Accuracy' },"]]);
	assert.deepEqual((await read('cutSegment')).node, want);
});

test('добавить, убрать и переставить поле; комментарии остаются', async () => {
	const { node } = await read('cutSegment');
	const want = clone(node);
	const keep = want.fields.find((f) => f.id === 'keepAudio');
	want.fields = want.fields.filter((f) => f.id !== 'keepAudio' && f.id !== 'skipTail');
	want.fields.unshift(keep);
	want.fields.push({ id: 'note', kind: 'text', label: { ru: 'Заметка', en: 'Note' }, default: '' });
	assert.deepEqual(await write('cutSegment', { node: want }), { ok: true, changed: true });
	const text = await nodeText('cutSegment');
	assert.match(text, /\/\/ «Куда сохранить»: маску разбирает хозяин/);
	assert.match(text, /export default defineNode\(\{/);
	assert.doesNotMatch(text, /skipTail/);
	assert.deepEqual((await read('cutSegment')).node, want);
});

test('однострочные входы: новый вход и новое свойство выхода', async () => {
	const { node } = await read('retimeVA');
	const want = clone(node);
	want.inputs.push({ id: 'extra', type: 'audio', label: { ru: 'Ещё', en: 'Extra' } });
	want.outputs[0].list = true;
	want.description = { ru: 'Новое описание', en: 'New' };
	assert.deepEqual(await write('retimeVA', { node: want }), { ok: true, changed: true });
	assert.deepEqual((await read('retimeVA')).node, want);
	assert.match(await nodeText('retimeVA'), /export function upgrade\(params: RunParams, fromLine: string\)/);
});

test('заданное кодом не правится: отказ с путём, файл не тронут', async () => {
	const before = await nodeText('fileInfo');
	const { node, locked } = await read('fileInfo');
	assert.ok(isLocked(locked, 'fields.extract.options'), JSON.stringify(locked));
	const want = clone(node);
	want.fields.find((f) => f.id === 'extract').options.push({ value: 'x' });
	await assert.rejects(write('fileInfo', { node: want }), (e) => e.errors?.some((m) => m.includes('fields.extract.options')));
	assert.equal(await nodeText('fileInfo'), before);
});

test('неверное описание — отказ проверки договора', async () => {
	const { node } = await read('cutSegment');
	const want = clone(node);
	want.fields[0].kind = 'nope';
	await assert.rejects(write('cutSegment', { node: want }), (e) => Array.isArray(e.errors) && e.errors.length > 0);
});

test('подпись любого незакрытого поля любого плагина правится и сверяется выполнением', async () => {
	let edited = 0;
	for (const id of ids) {
		const { node, locked } = await read(id);
		const field = node.fields.find((f) => !isLocked(locked, `fields.${f.id}.label`));
		if (!field) continue;
		const want = clone(node);
		want.fields.find((f) => f.id === field.id).label = { ru: `Проверка ${id}`, en: 'Check' };
		const r = await write(id, { node: want });
		assert.equal(r.ok, true, id);
		assert.deepEqual((await read(id)).node, want, id);
		edited++;
	}
	assert.ok(edited >= 40, `правок: ${edited}`);
});

test('перестановка первых двух полей у плагинов с открытым списком', async () => {
	let moved = 0;
	for (const id of ids) {
		const { node, locked } = await read(id);
		if (node.fields.length < 2 || isLocked(locked, 'fields')) continue;
		const want = clone(node);
		[want.fields[0], want.fields[1]] = [want.fields[1], want.fields[0]];
		const r = await write(id, { node: want });
		assert.equal(r.ok, true, id);
		assert.deepEqual((await read(id)).node, want, id);
		moved++;
	}
	assert.ok(moved >= 20, `перестановок: ${moved}`);
});

test('create: плагин из заготовки с названием, повтор и плохой id — отказ', async () => {
	assert.deepEqual(await create('nsNew', { name: 'Новая нода' }), { ok: true });
	const r = await read('nsNew');
	assert.deepEqual(r.node.title, { ru: 'Новая нода', en: 'Новая нода' });
	assert.equal(r.manifest.id, 'nsNew');
	await fs.access(path.join(tmp, 'scripts', 'plugin-cases', 'nsNew.mjs'));
	await assert.rejects(create('nsNew', { name: 'x' }), (e) => e.errors?.[0]?.includes('уже есть'));
	await assert.rejects(create('1bad', { name: 'x' }), (e) => e.errors?.[0]?.includes('латиница'));
});

test('склейка строк (\'…\' + \'…\') — литерал: описание правится у всех плагинов одной строкой', async () => {
	const { node: before, locked } = await read('selectFile');
	assert.ok(!isLocked(locked, 'description'), JSON.stringify(locked));
	assert.ok(before.description.ru.includes('Папка скачивается рекурсивно'), 'склейка прочитана целиком');
	let edited = 0;
	for (const id of ids) {
		const { node, locked: l } = await read(id);
		if (isLocked(l, 'description')) continue;
		const want = clone(node);
		want.description = { ru: `Описание ${id}: «кавычки» и 'апостроф'`, en: 'Check' };
		const r = await write(id, { node: want });
		assert.equal(r.ok, true, id);
		assert.deepEqual((await read(id)).node, want, id);
		edited++;
	}
	assert.equal(edited, ids.length, 'описание открыто у каждого плагина');
});
