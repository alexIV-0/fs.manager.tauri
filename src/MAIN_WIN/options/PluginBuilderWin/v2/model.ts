// Модель конструктора v2 — чистые функции без React и IPC: состояние плагина, закрытые пути
// («задано кодом»), предупреждение о формате настроек, правка подписей ru/en и полей.
//
// Описание ноды — `NodeDescription` из kit/plugin/contract.ts (источник правды) без `id` и `line`:
// их ставит сборщик из plugin.json. Объект сравнивается со сборкой глубоко, поэтому ключей со
// значением `undefined` в нём не держим: пустое необязательное свойство — ключ удаляется.

import type { FieldCondition, FieldKind, FieldValue, LocalText, NodeDescription, NodeField, NodePort, PluginHost, PluginPlatform, PortType } from '@kit/plugin/contract';

/** Описание ноды, как его отдаёт и принимает node-source: без `id` и `line`. */
export type NodeBody = Omit<NodeDescription, 'id' | 'line'>;

/** plugin.json как есть: известные поля плюс любые другие ключи (их не теряем). */
export type V2Manifest = Record<string, unknown> & { id: string; name: string; version: string };

/** Загруженный плагин v2. */
export interface V2Plugin {
	folderPath: string;
	manifest: V2Manifest;
	node: NodeBody;
	hasUpgrade: boolean;
	/** Пути, заданные кодом (node-source `read`). */
	locked: string[];
	/** run.ts; null — файла нет. */
	runTs: string | null;
}

/** Списки описания, которые правит вкладка «Нода». Имя группы = ключ описания = начало пути. */
export type ItemGroup = 'inputs' | 'fields' | 'outputs';

/** Что можно выбрать в списке строк: ещё и блок кнопки «+» (`customInputs`, только просмотр). */
export type ListKind = ItemGroup | 'customInputs';

export type Selection = { kind: 'node' } | { kind: ListKind; index: number };

// ── Словари (Record — tsc проверяет, что перечислены все значения договора) ─────────

export const PORT_TYPE_HINTS: Record<PortType, string> = {
	image: 'картинка',
	video: 'видео',
	audio: 'звук',
	text: 'текст',
	json: 'JSON',
	file: 'любой файл',
	path: 'путь на машине',
	timecode: 'таймкод',
	title: 'совместимость: титр',
	folder: 'совместимость: папка (только машина)',
	all: 'совместимость: всё (только машина)',
};
export const PORT_TYPES = Object.keys(PORT_TYPE_HINTS) as PortType[];

export const FIELD_KIND_HINTS: Record<FieldKind, string> = {
	text: 'строка',
	textarea: 'многострочный текст',
	number: 'число',
	slider: 'ползунок min…max',
	select: 'выпадающий список',
	segmented: 'кнопки',
	checkbox: 'галочка',
	color: 'цвет',
	font: 'шрифт',
	tags: 'несколько значений (string[])',
	timecode: 'момент, секунды',
	range: 'пара [от, до]',
	saveTo: '«Куда сохранить» (маска пути)',
	path: 'путь на машине',
	window: 'окно настроек',
};
export const FIELD_KINDS = Object.keys(FIELD_KIND_HINTS) as FieldKind[];

/** Короткая подпись вида — в списке строк. */
export const FIELD_KIND_SHORT: Record<FieldKind, string> = {
	text: 'текст',
	textarea: 'многострочный',
	number: 'число',
	slider: 'ползунок',
	select: 'выбор',
	segmented: 'кнопки',
	checkbox: 'галочка',
	color: 'цвет',
	font: 'шрифт',
	tags: 'метки',
	timecode: 'таймкод',
	range: 'диапазон',
	saveTo: 'куда сохранить',
	path: 'путь',
	window: 'окно',
};

const HOSTS_RECORD: Record<PluginHost, true> = { machine: true, site: true };
export const HOSTS = Object.keys(HOSTS_RECORD) as PluginHost[];

const PLATFORMS_RECORD: Record<PluginPlatform, true> = { mac: true, win: true, linux: true };
export const PLATFORMS = Object.keys(PLATFORMS_RECORD) as PluginPlatform[];

/** Виды с вариантами (`options`, `optionsFrom`, `free`). */
export const OPTION_KINDS: readonly FieldKind[] = ['select', 'segmented', 'tags'];
/** Виды с границами (`min`, `max`, `step`). */
export const BOUND_KINDS: readonly FieldKind[] = ['number', 'slider', 'timecode', 'range'];
/** Виды с `format`. */
export const FORMAT_KINDS: readonly FieldKind[] = ['number', 'range'];

// ── Объекты без undefined ─────────────────────────────────────────────────────

/** Копия с ключом: `undefined` — ключ удаляется. Новый ключ — в конец, порядок прочих сохраняется. */
export function withKey<T extends object>(obj: T, key: string, value: unknown): T {
	const out: Record<string, unknown> = { ...(obj as Record<string, unknown>) };
	if (value === undefined) delete out[key];
	else out[key] = value;
	return out as T;
}

/** Глубокое сравнение без учёта порядка ключей. */
export function sameJson(a: unknown, b: unknown): boolean {
	return stableStringify(a) === stableStringify(b);
}

function stableStringify(v: unknown): string {
	if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'undefined';
	if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
	const obj = v as Record<string, unknown>;
	const keys = Object.keys(obj)
		.filter((k) => obj[k] !== undefined)
		.sort();
	return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

// ── plugin.json ──────────────────────────────────────────────────────────────

/** Порядок ключей plugin.json: новый ключ встаёт на своё место, а не в конец. */
const MANIFEST_ORDER = ['id', 'name', 'version', 'apiVersion', 'description', 'colorType', 'platforms', 'minApp', 'window', 'copyAssets', 'cost', 'costUnit', 'resourcePool'];

/** Ключи plugin.json, которые правит форма; остальные показываются как есть. */
export const MANIFEST_EDITED_KEYS = ['id', 'name', 'version', 'apiVersion', 'description', 'colorType', 'minApp', 'platforms', 'cost', 'costUnit'];

/** Копия манифеста с ключом (`undefined` — удалить). Новый ключ — по порядку `MANIFEST_ORDER`. */
export function manifestWith(manifest: V2Manifest, key: string, value: unknown): V2Manifest {
	if (value === undefined || key in manifest) return withKey(manifest, key, value);
	const rank = MANIFEST_ORDER.indexOf(key);
	const keys = Object.keys(manifest);
	// После последнего существующего ключа, который по порядку раньше нового.
	let insertAt = rank < 0 ? keys.length : 0;
	if (rank >= 0) {
		keys.forEach((k, i) => {
			const r = MANIFEST_ORDER.indexOf(k);
			if (r >= 0 && r < rank) insertAt = i + 1;
		});
	}
	const out: Record<string, unknown> = {};
	keys.forEach((k, i) => {
		if (i === insertAt) out[key] = value;
		out[k] = manifest[k];
	});
	if (insertAt >= keys.length) out[key] = value;
	return out as V2Manifest;
}

// ── Закрытые пути ────────────────────────────────────────────────────────────
// Формат: верхний ключ (`title`, `fields`), элемент списка по id (`fields.mode`), свойство
// элемента (`fields.mode.options`). Путь закрыт, если он сам или его предок есть в `locked`.

export function isLocked(locked: readonly string[], path: string): boolean {
	return locked.some((p) => path === p || path.startsWith(`${p}.`));
}

/** Есть ли закрытые пути внутри (сам путь или его потомки). */
export function hasLockedInside(locked: readonly string[], path: string): boolean {
	return locked.some((p) => p === path || p.startsWith(`${path}.`)) || isLocked(locked, path);
}

/** Путь элемента списка. */
export function itemPath(group: ItemGroup, id: string): string {
	return `${group}.${id}`;
}

/**
 * Элемент правится целиком (id, удаление) только без закрытых частей: node-source находит
 * части, заданные кодом, по id элемента — переименуй его, и путь к ним потеряется.
 */
export function itemFrozen(locked: readonly string[], group: ItemGroup, id: string): boolean {
	return hasLockedInside(locked, itemPath(group, id));
}

// ── Подписи ru/en ────────────────────────────────────────────────────────────

export function textRu(t: LocalText | undefined): string {
	if (t == null) return '';
	return typeof t === 'string' ? t : (t.ru ?? '');
}

export function textEn(t: LocalText | undefined): string {
	if (t == null || typeof t === 'string') return '';
	return t.en ?? '';
}

/**
 * Подпись из полей ru и en. Форму исходника бережём: строка остаётся строкой, пока нет en;
 * объект — объектом (`{ ru }` без en). `optional` — оба пустые → `undefined` (ключ удалить).
 */
export function composeText(prev: LocalText | undefined, ru: string, en: string, optional: boolean): LocalText | undefined {
	if (optional && !ru && !en) return undefined;
	if (en) return { ru, en };
	if (prev != null && typeof prev === 'object') return { ru };
	return ru;
}

// ── Новые элементы ───────────────────────────────────────────────────────────

/** Id, которого нет среди занятых: `base`, `base2`, `base3`… */
export function uniqueId(base: string, taken: Iterable<string>): string {
	const set = new Set(taken);
	if (!set.has(base)) return base;
	for (let n = 2; ; n++) if (!set.has(`${base}${n}`)) return `${base}${n}`;
}

/** Id входов, полей и `customInputs` — одно пространство (свойства одной ноды NODE_WIN). */
export function propertyIds(node: NodeBody): string[] {
	return [...node.inputs.map((p) => p.id), ...node.fields.map((f) => f.id), ...(node.customInputs ?? []).map((c) => c.id)];
}

export function makeItem(group: ItemGroup, node: NodeBody, kind: FieldKind = 'text'): NodePort | NodeField {
	if (group === 'fields') {
		const field: NodeField = { id: uniqueId('field', propertyIds(node)), kind: 'text', label: { ru: 'Поле', en: 'Field' } };
		return kind === 'text' ? field : changeFieldKind(field, kind, () => false);
	}
	if (group === 'inputs') {
		return { id: uniqueId('input', propertyIds(node)), type: 'file', label: { ru: 'Вход', en: 'Input' } };
	}
	return { id: uniqueId('output', node.outputs.map((p) => p.id)), type: 'file', label: { ru: 'Выход', en: 'Output' } };
}

// ── Поле: смена вида и умолчание ────────────────────────────────────────────

/** Подходит ли умолчание виду поля (по таблице «Виды полей» в plugins-dev/CLAUDE.md). */
export function defaultFits(kind: FieldKind, value: FieldValue | undefined): boolean {
	if (value === undefined) return true;
	switch (kind) {
		case 'text':
		case 'textarea':
		case 'color':
		case 'font':
		case 'path':
		case 'select':
		case 'segmented':
			return typeof value === 'string';
		case 'number':
		case 'slider':
		case 'timecode':
			return typeof value === 'number';
		case 'checkbox':
			return typeof value === 'boolean';
		case 'tags':
		case 'saveTo':
			return Array.isArray(value) && value.every((v) => typeof v === 'string');
		case 'range':
			return Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'number');
		case 'window':
			return value !== null && typeof value === 'object' && !Array.isArray(value);
	}
}

/**
 * Поле другого вида: свойства, которых у нового вида не бывает, и неподходящее умолчание
 * убираются (кроме закрытых — их правят в node.ts). Выбору без вариантов — заготовка варианта.
 */
export function changeFieldKind(field: NodeField, kind: FieldKind, lockedProp: (key: string) => boolean): NodeField {
	let next: NodeField = { ...field, kind };
	const drop = (key: string) => {
		if (key in next && !lockedProp(key)) next = withKey(next, key, undefined);
	};
	if (!OPTION_KINDS.includes(kind)) ['options', 'optionsFrom', 'free'].forEach(drop);
	if (!BOUND_KINDS.includes(kind)) ['min', 'max', 'step'].forEach(drop);
	if (!FORMAT_KINDS.includes(kind)) drop('format');
	if (kind !== 'path') drop('pick');
	if (kind !== 'text' && kind !== 'textarea') drop('language');
	if (kind !== 'textarea') drop('runnable');
	if (!defaultFits(kind, next.default)) drop('default');
	if ((kind === 'select' || kind === 'segmented') && !next.options?.length && !next.optionsFrom && !lockedProp('options')) {
		next = { ...next, options: [{ value: 'a', label: 'A' }] };
	}
	return next;
}

// ── Условие показа ───────────────────────────────────────────────────────────

/** Проверка грамматики `showIf` (FieldCondition). Ошибка — строкой, иначе null. */
export function checkCondition(c: unknown, at = 'showIf'): string | null {
	if (!c || typeof c !== 'object' || Array.isArray(c)) return `${at}: ожидается объект`;
	const o = c as Record<string, unknown>;
	const keys = Object.keys(o);
	const extra = (allowed: string[]) => keys.find((k) => !allowed.includes(k));
	if ('param' in o) {
		if (typeof o.param !== 'string' || !o.param) return `${at}.param: ожидается id поля строкой`;
		const op = 'in' in o ? 'in' : 'notIn' in o ? 'notIn' : null;
		if (!op) return `${at}: рядом с param нужно in или notIn`;
		const list = o[op];
		if (!Array.isArray(list) || list.some((v) => typeof v !== 'string' && typeof v !== 'boolean')) return `${at}.${op}: список строк или true/false`;
		const bad = extra(['param', op]);
		return bad ? `${at}: лишний ключ «${bad}»` : null;
	}
	for (const op of ['any', 'all'] as const) {
		if (op in o) {
			const list = o[op];
			if (!Array.isArray(list) || list.length === 0) return `${at}.${op}: непустой список условий`;
			const bad = extra([op]);
			if (bad) return `${at}: лишний ключ «${bad}»`;
			for (let i = 0; i < list.length; i++) {
				const err = checkCondition(list[i], `${at}.${op}[${i}]`);
				if (err) return err;
			}
			return null;
		}
	}
	if ('not' in o) {
		const bad = extra(['not']);
		return bad ? `${at}: лишний ключ «${bad}»` : checkCondition(o.not, `${at}.not`);
	}
	return `${at}: ожидается { param, in } / { param, notIn } / { any } / { all } / { not }`;
}

/** Все `param` условия (для подсказки «нет такого поля»). */
export function conditionParams(c: FieldCondition): string[] {
	if ('param' in c) return [c.param];
	if ('any' in c) return c.any.flatMap(conditionParams);
	if ('all' in c) return c.all.flatMap(conditionParams);
	if ('not' in c) return conditionParams(c.not);
	return [];
}

// ── Условие показа: простой вид для визуального редактора ───────────────────

/** Одна строка редактора: поле, «равно одному из» / «не равно ни одному из», значения. */
export type SimpleCondition = { param: string; op: 'in' | 'notIn'; values: (string | boolean)[] };

export type ConditionView = { mode: 'always' } | { mode: 'simple'; join: 'all' | 'any'; rows: SimpleCondition[] } | { mode: 'complex' };

function simpleOf(c: FieldCondition): SimpleCondition | null {
	if (!('param' in c)) return null;
	return 'in' in c ? { param: c.param, op: 'in', values: [...c.in] } : { param: c.param, op: 'notIn', values: [...c.notIn] };
}

/** Условие в виде строк редактора; вложенное и `not` — `complex` (правится JSON-ом). */
export function conditionView(c: FieldCondition | undefined): ConditionView {
	if (!c) return { mode: 'always' };
	const one = simpleOf(c);
	if (one) return { mode: 'simple', join: 'all', rows: [one] };
	for (const join of ['all', 'any'] as const) {
		if (join in c) {
			const list = (c as Record<typeof join, FieldCondition[]>)[join];
			const rows = list.map(simpleOf);
			if (rows.length > 0 && rows.every((r): r is SimpleCondition => r !== null)) return { mode: 'simple', join, rows };
		}
	}
	return { mode: 'complex' };
}

/** Строки редактора → условие: нет строк — всегда видно, одна — само условие, больше — all/any. */
export function conditionFromRows(join: 'all' | 'any', rows: readonly SimpleCondition[]): FieldCondition | undefined {
	const conds: FieldCondition[] = rows.map((r) => (r.op === 'in' ? { param: r.param, in: [...r.values] } : { param: r.param, notIn: [...r.values] }));
	if (conds.length === 0) return undefined;
	if (conds.length === 1) return conds[0];
	return join === 'all' ? { all: conds } : { any: conds };
}

/** Подпись значения условия: вариант — его подпись ru, галочка — вкл/выкл. */
export function conditionValueLabel(field: NodeField | undefined, v: string | boolean): string {
	if (typeof v === 'boolean') return v ? 'вкл' : 'выкл';
	const option = field?.options?.find((o) => o.value === v);
	return (option && textRu(option.label)) || (v === '' ? '«пусто»' : v);
}

/** Человекочитаемая сводка условия: «Начало = Задано», «Режим ≠ A, B», «… и …». */
export function describeCondition(c: FieldCondition, fields: readonly NodeField[]): string {
	const part = (x: FieldCondition, nested: boolean): string => {
		if ('param' in x) {
			const f = fields.find((ff) => ff.id === x.param);
			const name = (f && textRu(f.label)) || x.param;
			if ('in' in x) return x.in.length ? `${name} = ${x.in.map((v) => conditionValueLabel(f, v)).join(' или ')}` : `${name} — никогда`;
			return x.notIn.length ? `${name} ≠ ${x.notIn.map((v) => conditionValueLabel(f, v)).join(', ')}` : `${name} — любое`;
		}
		if ('not' in x) return `не (${part(x.not, false)})`;
		const [list, word] = 'all' in x ? [x.all, ' и '] : [x.any, ' или '];
		const text = list.map((y) => part(y, true)).join(word);
		return nested && list.length > 1 ? `(${text})` : text;
	};
	return part(c, false);
}

// ── JSON выбранного элемента ─────────────────────────────────────────────────

export function isPlainObject(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isLocalText(v: unknown): boolean {
	return typeof v === 'string' || (isPlainObject(v) && typeof v.ru === 'string' && (v.en === undefined || typeof v.en === 'string'));
}

/** Списки описания: в JSON ноды их нет — у них свои строки. */
export const NODE_LIST_KEYS = ['inputs', 'outputs', 'fields', 'customInputs'];

/** Описание без списков — JSON ноды в правой колонке. */
export function nodeJsonOf(node: NodeBody): Record<string, unknown> {
	return Object.fromEntries(Object.entries(node).filter(([k]) => !NODE_LIST_KEYS.includes(k)));
}

export type JsonApply<T> = { ok: true; value: T; notice?: string } | { ok: false; error: string };

const NOT_APPLIED = 'не применено (задано кодом — правьте в node.ts)';

function shapeError(group: ItemGroup, v: Record<string, unknown>): string | null {
	if (typeof v.id !== 'string' || !v.id) return 'нужен id строкой';
	if (!isLocalText(v.label)) return 'label — строка или { "ru": …, "en": … }';
	if (group === 'fields') {
		if (!FIELD_KINDS.includes(v.kind as FieldKind)) return `kind — один из: ${FIELD_KINDS.join(', ')}`;
		return null;
	}
	const types = Array.isArray(v.type) ? v.type : [v.type];
	if (types.length === 0 || !types.every((t) => PORT_TYPES.includes(t as PortType))) return `type — один или список из: ${PORT_TYPES.join(', ')}`;
	return null;
}

/**
 * JSON элемента (порт или поле) → элемент. Закрытое (задано кодом) не меняется: такие ключи
 * возвращаются как были, остальное применяется, в `notice` — что не применено.
 */
export function applyItemJson(group: ItemGroup, old: NodePort | NodeField, parsed: unknown, locked: readonly string[]): JsonApply<NodePort | NodeField> {
	if (!isPlainObject(parsed)) return { ok: false, error: 'ожидается объект' };
	const base = itemPath(group, old.id);
	if (isLocked(locked, base)) return { ok: false, error: `${base} — ${LOCKED_TEXT_MODEL}` };
	const err = shapeError(group, parsed);
	if (err) return { ok: false, error: err };
	const prev = old as Record<string, unknown>;
	let next: Record<string, unknown> = { ...parsed };
	const restored: string[] = [];
	for (const k of new Set([...Object.keys(prev), ...Object.keys(parsed)])) {
		if (!isLocked(locked, `${base}.${k}`) || sameJson(prev[k], parsed[k])) continue;
		next = withKey(next, k, prev[k]);
		restored.push(k);
	}
	if (next.id !== old.id && itemFrozen(locked, group, old.id)) {
		next = { ...next, id: old.id };
		restored.push('id');
	}
	return { ok: true, value: next as NodePort | NodeField, notice: restored.length ? `${NOT_APPLIED}: ${restored.join(', ')}` : undefined };
}

/** JSON ноды (без списков) → описание. Списки остаются как были, закрытые ключи — тоже. */
export function applyNodeJson(node: NodeBody, parsed: unknown, locked: readonly string[]): JsonApply<NodeBody> {
	if (!isPlainObject(parsed)) return { ok: false, error: 'ожидается объект' };
	if (!isLocalText(parsed.title)) return { ok: false, error: 'title — строка или { "ru": …, "en": … }' };
	if (!Array.isArray(parsed.hosts) || parsed.hosts.length === 0 || !parsed.hosts.every((h) => HOSTS.includes(h as PluginHost))) {
		return { ok: false, error: `hosts — непустой список из: ${HOSTS.join(', ')}` };
	}
	const prev = node as unknown as Record<string, unknown>;
	let next: Record<string, unknown> = {};
	// Порядок ключей — как в описании; новые — в конец.
	for (const k of Object.keys(prev)) {
		if (NODE_LIST_KEYS.includes(k)) next[k] = prev[k];
		else if (k in parsed) next[k] = parsed[k];
	}
	for (const k of Object.keys(parsed)) if (!NODE_LIST_KEYS.includes(k) && !(k in next)) next[k] = parsed[k];
	const restored: string[] = [];
	for (const k of new Set([...Object.keys(prev), ...Object.keys(parsed)])) {
		if (NODE_LIST_KEYS.includes(k) || !isLocked(locked, k) || sameJson(prev[k], parsed[k])) continue;
		next = withKey(next, k, prev[k]);
		restored.push(k);
	}
	const ignored = NODE_LIST_KEYS.filter((k) => k in parsed);
	const notes = [
		...(restored.length ? [`${NOT_APPLIED}: ${restored.join(', ')}`] : []),
		...(ignored.length ? [`списки ${ignored.join(', ')} правятся строками слева`] : []),
	];
	return { ok: true, value: next as unknown as NodeBody, notice: notes.length ? notes.join('; ') : undefined };
}

const LOCKED_TEXT_MODEL = 'задано кодом — правьте в node.ts';

// ── Предупреждение о формате сохранённых настроек ───────────────────────────

function optionValues(f: NodeField): string {
	return [...new Set((f.options ?? []).map((o) => o.value))].sort().join('\u0000');
}

/**
 * Что в правке меняет формат настроек, которые уже хранят графы: убран или переименован id входа
 * или поля, сменился вид поля, изменился набор значений вариантов. Тогда нужна новая линия и upgrade.
 */
export function settingsFormatChanges(original: NodeBody, current: NodeBody): string[] {
	const out: string[] = [];
	const inputs = new Set(current.inputs.map((p) => p.id));
	for (const p of original.inputs) if (!inputs.has(p.id)) out.push(`вход «${p.id}» убран или переименован`);
	const fields = new Map(current.fields.map((f) => [f.id, f] as const));
	for (const f of original.fields) {
		const c = fields.get(f.id);
		if (!c) {
			out.push(`поле «${f.id}» убрано или переименовано`);
			continue;
		}
		if (c.kind !== f.kind) out.push(`поле «${f.id}»: вид ${f.kind} → ${c.kind}`);
		if (optionValues(c) !== optionValues(f)) out.push(`поле «${f.id}»: другие значения вариантов`);
	}
	return out;
}

export const FORMAT_WARNING_TEXT = 'Меняется формат сохранённых настроек: поднимите линию (version) и допишите upgrade в node.ts';
