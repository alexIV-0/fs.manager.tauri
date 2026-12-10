// Описание ноды плагина v2 для конструктора плагинов (openspec/changes/add-v2-plugin-builder):
// чтение и ТОЧЕЧНАЯ правка node.ts. Запускается командой программы `plugin_node_source` (dev).
//
//   node plugins-dev/_packScripts/node-source.mjs <read|write|create> <id>   (из корня репозитория)
//
// Вход действия — JSON в stdin, ответ — одна строка JSON в stdout. Ожидаемый отказ —
// { ok: false, errors } с кодом 0; ненулевой код — скрипт упал.
//
//   read   → { ok, manifest, node, hasUpgrade, locked }
//            node — описание как в node.json, без id и line (node.ts выполняется: значения,
//            заданные кодом, тоже есть); locked — пути, заданные кодом: `title`, `fields`,
//            `fields.mode` (элемент по id), `fields.mode.options` (свойство элемента).
//   write  { node } → { ok, changed }: меняются только тронутые места node.ts — комментарии,
//            upgrade и код остаются. Новый текст выполняется во временном файле и сверяется с
//            node; не сошлось — node.ts не трогается.
//   create { id, name } → { ok }: новый плагин из plugins-dev/_template и случай проверки.

import fs from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import ts from 'typescript';
import { fileURLToPath } from 'url';
import { BuildError, evalNodeSource, orderNode } from './build-plugin-v2.js';
import { validateNodeDescription } from './v2-format.js';

/** Списки описания: элементы — объекты с `id`. */
const LIST_KEYS = ['inputs', 'outputs', 'fields', 'customInputs'];
/** Верхние ключи описания, которые может задать node.ts. */
const NODE_KEYS = ['title', 'description', 'colorType', 'isFinal', 'hosts', 'platforms', ...LIST_KEYS];
/** Элементы `fields` в исходниках — по ключу на строку; входы и выходы — в строку, если короткие. */
const MULTILINE_ITEMS = new Set(['fields', 'customInputs']);
const ID_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const WIDTH = 120;

// ── Значения и сравнение ────────────────────────────────────────────────────

/** Данные без undefined и функций — как node.json. */
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function canon(v) {
	if (Array.isArray(v)) return v.map(canon);
	if (v && typeof v === 'object') {
		const out = {};
		for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = canon(v[k]);
		return out;
	}
	return v;
}
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

// ── Разбор node.ts ──────────────────────────────────────────────────────────

const CODE = Symbol('code');

function strip(node) {
	let n = node;
	while (n && (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression?.(n) || ts.isTypeAssertionExpression?.(n))) n = n.expression;
	return n;
}

function keyOf(name) {
	if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
	return null;
}

/** Значение литерала или CODE, если задано кодом. */
function literal(node) {
	const n = strip(node);
	if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
	if (ts.isNumericLiteral(n)) return Number(n.text);
	if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
	if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
	if (n.kind === ts.SyntaxKind.NullKeyword) return null;
	if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(n.operand)) return -Number(n.operand.text);
	// Длинный текст в исходниках режут склейкой: 'первая часть ' + 'вторая'. Это всё ещё
	// литерал — конструктор его показывает и правит; при правке пишется одной строкой.
	if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
		const a = literal(n.left);
		const b = literal(n.right);
		return typeof a === 'string' && typeof b === 'string' ? a + b : CODE;
	}
	if (ts.isArrayLiteralExpression(n)) {
		const out = [];
		for (const el of n.elements) {
			const v = ts.isSpreadElement(el) ? CODE : literal(el);
			if (v === CODE) return CODE;
			out.push(v);
		}
		return out;
	}
	if (ts.isObjectLiteralExpression(n)) {
		const out = {};
		for (const p of n.properties) {
			if (!ts.isPropertyAssignment(p)) return CODE;
			const k = keyOf(p.name);
			if (k === null) return CODE;
			const v = literal(p.initializer);
			if (v === CODE) return CODE;
			out[k] = v;
		}
		return out;
	}
	return CODE;
}

/** `export default defineNode({...})` → объект-аргумент. */
function findDescription(sf) {
	for (const st of sf.statements) {
		if (!ts.isExportAssignment(st) || st.isExportEquals) continue;
		const call = strip(st.expression);
		if (!ts.isCallExpression(call) || call.expression.getText(sf) !== 'defineNode' || call.arguments.length !== 1) continue;
		const arg = strip(call.arguments[0]);
		if (ts.isObjectLiteralExpression(arg)) return arg;
	}
	return null;
}

function propOf(obj, key) {
	return obj.properties.find((p) => ts.isPropertyAssignment(p) && keyOf(p.name) === key) ?? null;
}

/** Объект без spread, shorthand и методов: все ключи видны в тексте. */
const openObject = (obj) => obj.properties.every((p) => ts.isPropertyAssignment(p) && keyOf(p.name) !== null);

/** Элементы списка по id или null, если список (или id элемента) задан кодом. */
function listItems(prop) {
	const arr = prop ? strip(prop.initializer) : null;
	if (!arr || !ts.isArrayLiteralExpression(arr)) return null;
	const items = [];
	for (const el of arr.elements) {
		const obj = ts.isSpreadElement(el) ? null : strip(el);
		if (!obj || !ts.isObjectLiteralExpression(obj)) return null;
		const idProp = propOf(obj, 'id');
		const id = idProp ? literal(idProp.initializer) : CODE;
		if (typeof id !== 'string') return null;
		items.push({ id, el, obj });
	}
	return { arr, items };
}

/** Пути, заданные кодом. */
function lockedPaths(root) {
	if (!openObject(root)) return [...NODE_KEYS];
	const locked = [];
	for (const key of NODE_KEYS) {
		const prop = propOf(root, key);
		if (!prop) continue;
		if (!LIST_KEYS.includes(key)) {
			if (literal(prop.initializer) === CODE) locked.push(key);
			continue;
		}
		const list = listItems(prop);
		if (!list) {
			locked.push(key);
			continue;
		}
		for (const { id, obj } of list.items) {
			if (!openObject(obj)) {
				locked.push(`${key}.${id}`);
				continue;
			}
			for (const p of obj.properties) if (literal(p.initializer) === CODE) locked.push(`${key}.${id}.${keyOf(p.name)}`);
		}
	}
	return locked;
}

// ── Текст: отступы, сериализация ────────────────────────────────────────────

const tabs = (n) => '\t'.repeat(Math.max(0, n));

function lineStartOf(text, pos) {
	const i = text.lastIndexOf('\n', pos - 1);
	return i + 1;
}
/** Уровень отступа строки, где стоит pos (табы; 4 пробела = таб). */
function levelAt(text, pos) {
	const start = lineStartOf(text, pos);
	const ws = /^[ \t]*/.exec(text.slice(start))[0];
	return ws.replace(/ {4}/g, '\t').replace(/ /g, '').length;
}

function quote(s) {
	return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}'`;
}
const keyText = (k) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : quote(k));

/**
 * Значение текстом в стиле исходников: табы, одинарные кавычки, висячие запятые. Объект и
 * список — в строку, если коротко и без вложенных многострочных; иначе по элементу на строку.
 * `level` — отступ строки, где значение начинается.
 */
function serialize(v, level, opts = {}) {
	if (v === null) return 'null';
	if (typeof v === 'string') return quote(v);
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	if (Array.isArray(v)) {
		const items = v.map((x) => serialize(x, level + 1, { multiline: opts.multilineItems }));
		const inline = `[${items.join(', ')}]`;
		if (!opts.multilineItems && !items.some((i) => i.includes('\n')) && level * 4 + inline.length <= WIDTH) return inline;
		return `[\n${items.map((i) => `${tabs(level + 1)}${i},`).join('\n')}\n${tabs(level)}]`;
	}
	const entries = Object.entries(v)
		.filter(([, x]) => x !== undefined)
		.map(([k, x]) => `${keyText(k)}: ${serialize(x, level + 1)}`);
	if (!entries.length) return '{}';
	const inline = `{ ${entries.join(', ')} }`;
	if (!opts.multiline && !entries.some((e) => e.includes('\n')) && level * 4 + inline.length <= WIDTH) return inline;
	return `{\n${entries.map((e) => `${tabs(level + 1)}${e},`).join('\n')}\n${tabs(level)}}`;
}

// ── Правки ──────────────────────────────────────────────────────────────────

class Locked extends Error {}

function applyEdits(text, edits, from = 0, to = text.length) {
	const list = edits.filter((e) => e.start >= from && e.end <= to).sort((a, b) => b.start - a.start);
	let out = text.slice(from, to);
	for (let i = 0; i < list.length; i++) {
		const e = list[i];
		if (i > 0 && e.end > list[i - 1].start) throw new Error(`правки пересекаются (${e.start}–${e.end})`);
		out = out.slice(0, e.start - from) + e.text + out.slice(e.end - from);
	}
	return out;
}

/** Начало «куска» узла: его комментарии сверху и отступ строки. */
function chunkStart(text, node) {
	const comments = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? [];
	const first = comments.length ? comments[0].pos : node.getStart();
	const line = lineStartOf(text, first);
	return /^[ \t]*$/.test(text.slice(line, first)) ? line : first;
}

/** Конец свойства вместе с запятой после него. */
function afterComma(text, node) {
	let i = node.getEnd();
	while (i < text.length && /[ \t]/.test(text[i])) i++;
	return text[i] === ',' ? i + 1 : node.getEnd();
}

/**
 * Правки объекта `obj` от `cur` к `want` (оба — данные). Свойство-литерал меняется на месте,
 * новое — вставляется в конец, убранное — удаляется с комментариями. Однострочный объект
 * целиком из литералов при смене состава ключей пишется заново. `where` — путь для `locked`.
 */
function objectEdits(text, sf, obj, cur, want, where, edits) {
	const keys = [...new Set([...Object.keys(cur ?? {}), ...Object.keys(want ?? {})])];
	const changed = keys.filter((k) => !same(cur?.[k], want?.[k]));
	if (!changed.length) return;
	if (!openObject(obj)) throw new Locked(where);
	const singleLine = !obj.getText(sf).includes('\n');
	const reshape = changed.some((k) => (cur?.[k] === undefined) !== (want?.[k] === undefined));
	if (singleLine && reshape) {
		if (literal(obj) === CODE) throw new Locked(where);
		const level = levelAt(text, obj.getStart());
		edits.push({ start: obj.getStart(), end: obj.getEnd(), text: serialize(want, level) });
		return;
	}
	const props = obj.properties;
	const level = props.length ? levelAt(text, props[0].getStart()) : levelAt(text, obj.getStart()) + 1;
	const inserts = [];
	for (const k of changed) {
		const prop = propOf(obj, k);
		if (want?.[k] === undefined) {
			if (literal(prop.initializer) === CODE) throw new Locked(`${where}.${k}`);
			edits.push({ start: chunkStart(text, prop), end: lineEndAfter(text, afterComma(text, prop)), text: '' });
		} else if (prop) {
			if (literal(prop.initializer) === CODE) throw new Locked(`${where}.${k}`);
			const init = prop.initializer;
			edits.push({ start: init.getStart(), end: init.getEnd(), text: serialize(want[k], levelAt(text, prop.getStart())) });
		} else {
			inserts.push(`${tabs(level)}${keyText(k)}: ${serialize(want[k], level)},`);
		}
	}
	if (!inserts.length) return;
	const last = props[props.length - 1];
	if (last) {
		const end = afterComma(text, last);
		const comma = end === last.getEnd() ? ',' : '';
		edits.push({ start: end, end, text: `${comma}\n${inserts.join('\n')}` });
	} else {
		const open = obj.getStart() + 1;
		edits.push({ start: open, end: open, text: `\n${inserts.join('\n')}\n${tabs(level - 1)}` });
	}
}

/** Конец строки после pos, если до него только пробелы (удаление строки целиком). */
function lineEndAfter(text, pos) {
	let i = pos;
	while (i < text.length && /[ \t]/.test(text[i])) i++;
	return text[i] === '\n' ? i + 1 : pos;
}

/**
 * Правки списка `key`: тот же состав и порядок — правки элементов на месте; иначе список
 * пересобирается из кусков элементов (с их комментариями), новые — сериализуются.
 */
function listEdits(text, sf, root, key, cur, want, edits) {
	const prop = propOf(root, key);
	const list = prop ? listItems(prop) : null;
	if (!list) throw new Locked(key);
	const curById = new Map((cur ?? []).map((x) => [x.id, x]));
	const astById = new Map(list.items.map((x) => [x.id, x]));
	const wantIds = (want ?? []).map((x) => x.id);
	const sameOrder = wantIds.length === list.items.length && wantIds.every((id, i) => id === list.items[i].id);
	if (sameOrder) {
		for (const item of want) objectEdits(text, sf, astById.get(item.id).obj, curById.get(item.id), item, `${key}.${item.id}`, edits);
		return;
	}
	const arr = list.arr;
	const arrLevel = levelAt(text, prop.getStart());
	const itemLevel = arrLevel + 1;
	const chunks = [];
	for (const item of want) {
		const ast = astById.get(item.id);
		if (ast) {
			const inner = [];
			objectEdits(text, sf, ast.obj, curById.get(item.id), item, `${key}.${item.id}`, inner);
			const start = chunkStart(text, ast.el);
			const piece = applyEdits(text, inner, start, ast.el.getEnd());
			// Элемент со своей строки — как был; из однострочного списка — со своим отступом.
			chunks.push(start === lineStartOf(text, start) ? piece : `${tabs(itemLevel)}${piece}`);
		} else {
			chunks.push(`${tabs(itemLevel)}${serialize(item, itemLevel, { multiline: MULTILINE_ITEMS.has(key) })}`);
		}
	}
	// Комментарии после последнего элемента (перед `]`) — сохранить.
	const lastEl = arr.elements[arr.elements.length - 1];
	const tail = lastEl ? text.slice(afterComma(text, lastEl), arr.getEnd() - 1) : '';
	const tailComments = tail.trim() ? `\n${tail.replace(/^\s*\n/, '').replace(/\s+$/, '')}` : '';
	const body = chunks.length ? `\n${chunks.join(',\n')},${tailComments}\n${tabs(arrLevel)}` : tailComments ? `${tailComments}\n${tabs(arrLevel)}` : '';
	edits.push({ start: arr.getStart(), end: arr.getEnd(), text: `[${body}]` });
}

/** Правки node.ts от `cur` к `want` (описания без id и line). */
function planEdits(text, sf, root, cur, want) {
	const edits = [];
	const locked = [];
	const keys = [...new Set([...Object.keys(cur), ...Object.keys(want)])];
	for (const key of keys) {
		if (same(cur[key], want[key])) continue;
		try {
			if (LIST_KEYS.includes(key) && Array.isArray(want[key]) && Array.isArray(cur[key])) {
				listEdits(text, sf, root, key, cur[key], want[key], edits);
				continue;
			}
			if (!openObject(root)) throw new Locked(key);
			objectEdits(text, sf, root, { [key]: cur[key] }, { [key]: want[key] }, '', edits);
		} catch (e) {
			if (e instanceof Locked) locked.push(e.message.replace(/^\./, '') || key);
			else throw e;
		}
	}
	return { edits, locked };
}

// ── Действия ────────────────────────────────────────────────────────────────

async function context(id) {
	const root = process.cwd();
	const pluginDir = path.join(root, 'plugins-dev', id);
	const manifest = JSON.parse(await fs.readFile(path.join(pluginDir, 'plugin.json'), 'utf8'));
	if (manifest.apiVersion !== 2) throw new Fail([`${id}: plugin.json не формата v2 (apiVersion ${manifest.apiVersion})`]);
	return { root, pluginDir, manifest, nodePath: path.join(pluginDir, 'node.ts') };
}

class Fail extends Error {
	constructor(errors) {
		super(errors.join('\n'));
		this.errors = errors;
	}
}

/** Выполнить node.ts (или другой файл в папке плагина) → описание без id и line. */
async function evaluate(ctx, file) {
	const { node, hasUpgrade } = await evalNodeSource(ctx, file);
	const { id: _id, line: _line, ...rest } = orderNode(node);
	return { node: plain(rest), hasUpgrade };
}

async function read(id) {
	const ctx = await context(id);
	const text = await fs.readFile(ctx.nodePath, 'utf8');
	const sf = ts.createSourceFile('node.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const root = findDescription(sf);
	const { node, hasUpgrade } = await evaluate(ctx, ctx.nodePath);
	return { ok: true, manifest: ctx.manifest, node, hasUpgrade, locked: root ? lockedPaths(root) : [...NODE_KEYS] };
}

async function write(id, input) {
	const ctx = await context(id);
	const want = plain(input?.node);
	if (!want || typeof want !== 'object' || Array.isArray(want)) throw new Fail(['нет описания ноды (node)']);
	delete want.id;
	delete want.line;
	const { errors } = validateNodeDescription({ id: ctx.manifest.id, line: ctx.manifest.version, ...want }, ctx.manifest);
	if (errors.length) throw new Fail(errors);

	const text = await fs.readFile(ctx.nodePath, 'utf8');
	const sf = ts.createSourceFile('node.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const root = findDescription(sf);
	if (!root) throw new Fail(['node.ts: не найдено export default defineNode({...}) — правьте файл вручную']);
	const { node: cur } = await evaluate(ctx, ctx.nodePath);
	if (same(cur, want)) return { ok: true, changed: false };

	const { edits, locked } = planEdits(text, sf, root, cur, want);
	if (locked.length) throw new Fail(locked.map((p) => `«${p}» задано кодом — правьте в node.ts`));
	const next = applyEdits(text, edits);

	// Проверка выполнением: новый текст во временном файле рядом (те же относительные импорты).
	const tmp = path.join(ctx.pluginDir, '.node.edit.ts');
	await fs.writeFile(tmp, next);
	try {
		const { node: got } = await evaluate(ctx, tmp);
		if (!same(got, want)) {
			const diff = NODE_KEYS.filter((k) => !same(got[k], want[k]));
			throw new Fail([`проверка не сошлась (${diff.join(', ') || 'описание'}) — node.ts не изменён; правьте файл вручную`]);
		}
		await fs.rename(tmp, ctx.nodePath);
	} finally {
		await fs.rm(tmp, { force: true });
	}
	return { ok: true, changed: true };
}

async function create(id, input) {
	const name = typeof input?.name === 'string' && input.name.trim() ? input.name.trim() : id;
	if (!ID_RE.test(id)) throw new Fail([`id «${id}»: латиница, цифры и _, с буквы`]);
	const root = process.cwd();
	const pluginDir = path.join(root, 'plugins-dev', id);
	const casePath = path.join(root, 'scripts', 'plugin-cases', `${id}.mjs`);
	if (existsSync(pluginDir)) throw new Fail([`плагин ${id} уже есть`]);
	if (existsSync(casePath)) throw new Fail([`случай проверки ${id}.mjs уже есть`]);
	const tpl = path.join(root, 'plugins-dev', '_template');
	await fs.mkdir(pluginDir);
	const manifest = JSON.parse(await fs.readFile(path.join(tpl, 'plugin.json'), 'utf8'));
	await fs.writeFile(path.join(pluginDir, 'plugin.json'), `${JSON.stringify({ ...manifest, id, name, description: name }, null, '\t')}\n`);
	for (const f of ['node.ts', 'run.ts']) await fs.copyFile(path.join(tpl, f), path.join(pluginDir, f));
	await fs.copyFile(path.join(tpl, 'case.mjs'), casePath);
	// Название ноды — введённое имя (через ту же точечную правку).
	const { node } = await read(id);
	await write(id, { node: { ...node, title: { ru: name, en: name } } });
	return { ok: true };
}

async function main() {
	const [action, id] = process.argv.slice(2);
	if (!['read', 'write', 'create'].includes(action) || !id || !/^[A-Za-z0-9_.-]+$/.test(id)) {
		console.error('usage: node-source.mjs <read|write|create> <id>');
		process.exit(2);
	}
	let input = null;
	if (action !== 'read') {
		const chunks = [];
		for await (const chunk of process.stdin) chunks.push(chunk);
		const raw = Buffer.concat(chunks).toString('utf8').trim();
		input = raw ? JSON.parse(raw) : null;
	}
	try {
		const result = action === 'read' ? await read(id) : action === 'write' ? await write(id, input) : await create(id, input);
		process.stdout.write(`${JSON.stringify(result)}\n`);
	} catch (e) {
		if (!(e instanceof Fail) && !(e instanceof BuildError)) throw e;
		process.stdout.write(`${JSON.stringify({ ok: false, errors: e.errors ?? [String(e.message)] })}\n`);
	}
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
	main().catch((e) => {
		console.error(e?.stack ?? String(e));
		process.exit(1);
	});
}

export { read, write, create, serialize, lockedPaths, findDescription, planEdits, applyEdits, Fail };
