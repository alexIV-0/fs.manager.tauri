// Формат плагина v2 для скриптов на JS: сборщик (build-plugin-v2.js) и проверка
// (scripts/plugins-check.mjs). openspec/changes/add-portable-plugins.
//
// Источник правды — kit/plugin/contract.ts (общий с сайтом). Здесь — его зеркало для
// проверки данных: списки видов и типов и разбор структуры. `plugins:check` сверяет
// списки ниже с contract.ts и падает при расхождении, так что разъехаться молча они
// не могут.

export const API_VERSION = 2;

/** Как PLUGIN_FILES в contract.ts. */
export const PLUGIN_FILES = {
	manifest: 'plugin.json',
	node: 'node.json',
	run: 'run.js',
	upgrade: 'node.js',
	graph: 'graph.js',
	window: 'window.js',
	windowCss: 'window.css',
	layer: 'layer.js',
	scene: 'scene.js',
};

/**
 * Необязательные файлы сборки — ключи `files` в plugin.json. `layer` — плагин-слой (add-chart-plugin),
 * `scene` — плагин «Сцена» (add-stream-runner).
 */
export const OPTIONAL_FILES = ['upgrade', 'graph', 'window', 'windowCss', 'layer', 'scene'];

/**
 * Части сборки (add-chart-3d, design Д4): `files.parts` — имена частей, файл части —
 * `<имя>.part.js` (ESM без импортов, `LayerEnv.loadPart`). Имя — как id объекта мира.
 */
export const PART_NAME = /^[a-z][a-z0-9-]{0,31}$/;
export const partFileName = (name) => `${name}.part.js`;

/**
 * Следы программы в `scene.js`: сцена работает и в обычной странице браузера (превью сайта),
 * поэтому Tauri, IPC и адреса протоколов программы в ней запрещены (add-stream-runner, Д6).
 */
export const SCENE_FORBIDDEN = [
	['__TAURI__', /__TAURI(?:_INTERNALS)?__/],
	['invoke', /\binvoke\b/],
	['convertFileSrc', /convertFileSrc/],
	['ipc.localhost', /ipc\.localhost/],
	['asset.localhost', /asset\.localhost/],
	['__ffwHost', /__ffwHost/],
];

/** Какие следы программы есть в собранном `scene.js` (карта исходников не смотрится). */
export function sceneForbiddenTraces(code) {
	const body = code.replace(/\/\/# sourceMappingURL=.*$/m, '');
	return SCENE_FORBIDDEN.filter(([, re]) => re.test(body)).map(([name]) => name);
}

export const HOSTS = ['machine', 'site'];
export const PLATFORMS = ['mac', 'win', 'linux'];
/** Как MACHINE_LABELS в contract.ts: метки паспорта машины (add-machine-passport). */
export const MACHINE_LABELS = ['ffmpeg', 'ae', 'moho', 'whisper', 'tts', 'stream'];
export const PORT_TYPES = ['image', 'video', 'audio', 'text', 'json', 'file', 'path', 'timecode', 'title', 'folder', 'all'];
export const FIELD_KINDS = ['text', 'textarea', 'number', 'slider', 'select', 'segmented', 'checkbox', 'color', 'font', 'tags', 'timecode', 'range', 'saveTo', 'path', 'window'];
export const CUSTOM_INPUT_KINDS = ['link', 'text', 'number', 'range', 'checkbox', 'timecode', 'timeRange', 'jsonPath'];

/**
 * Поля plugin.json сборки, которых нет в договоре, но которые нужны машине: цена шага и
 * пул ресурсов (их читает менеджер плагинов программы). Сайт их не читает. Сборщик
 * переносит их из исходного plugin.json, если они там есть.
 */
export const MACHINE_MANIFEST_EXTRAS = ['cost', 'costUnit', 'resourcePool'];

/** minApp по умолчанию (add-plugin-catalog, решение 4): сборщик пишет его явно. */
export const DEFAULT_MIN_APP = '0.4.0';

const MANIFEST_KEYS = ['id', 'name', 'version', 'build', 'hash', 'apiVersion', 'hosts', 'platforms', 'minApp', 'colorType', 'description', 'files', 'window', 'needs'];
const NODE_KEYS = ['id', 'line', 'title', 'description', 'colorType', 'isFinal', 'hosts', 'platforms', 'inputs', 'outputs', 'fields', 'customInputs'];
const PORT_KEYS = ['id', 'type', 'label', 'required', 'list', 'repeat', 'typeFrom', 'ref'];
const CUSTOM_INPUT_KEYS = ['id', 'label', 'hint', 'kinds', 'defaultType', 'sourceField'];
const TYPE_FROM_KEYS = ['field', 'by', 'map'];
const FIELD_KEYS = ['id', 'kind', 'label', 'required', 'hint', 'default', 'min', 'max', 'step', 'options', 'optionsFrom', 'free', 'format', 'pick', 'language', 'runnable', 'showIf', 'input', 'fromFile', 'inlineBefore', 'linkList', 'site'];
const OPTION_KEYS = ['value', 'label', 'showIf', 'countLabel'];
const COUNT_LABEL_KEYS = ['one', 'many'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;
const isLocalText = (v) => isStr(v) || (isObj(v) && isStr(v.ru) && (v.en === undefined || typeof v.en === 'string') && Object.keys(v).every((k) => k === 'ru' || k === 'en'));

function extraKeys(obj, allowed) {
	return Object.keys(obj).filter((k) => !allowed.includes(k));
}

/** Поля, на которые ссылается условие. */
export function conditionRefs(cond, out = []) {
	if (!isObj(cond)) return out;
	if (Array.isArray(cond.any)) cond.any.forEach((c) => conditionRefs(c, out));
	else if (Array.isArray(cond.all)) cond.all.forEach((c) => conditionRefs(c, out));
	else if (cond.not) conditionRefs(cond.not, out);
	else if (typeof cond.param === 'string') out.push(cond.param);
	return out;
}

/** Ошибки разбора условия (грамматика ParamCondition). */
function conditionErrors(cond, where) {
	if (!isObj(cond)) return [`${where}: условие — не объект`];
	const keys = Object.keys(cond).sort().join(',');
	if (keys === 'any' || keys === 'all') {
		const list = cond[keys];
		if (!Array.isArray(list) || list.length === 0) return [`${where}: «${keys}» — непустой список условий`];
		return list.flatMap((c, i) => conditionErrors(c, `${where}.${keys}[${i}]`));
	}
	if (keys === 'not') return conditionErrors(cond.not, `${where}.not`);
	if (keys === 'in,param' || keys === 'notIn,param') {
		const op = keys.startsWith('in') ? 'in' : 'notIn';
		const errs = [];
		if (!isStr(cond.param)) errs.push(`${where}: «param» — имя поля`);
		const list = cond[op];
		if (!Array.isArray(list) || list.length === 0) errs.push(`${where}: «${op}» — непустой список`);
		else if (!list.every((v) => typeof v === 'string' || typeof v === 'boolean')) errs.push(`${where}: «${op}» — только строки и true/false`);
		return errs;
	}
	return [`${where}: незнакомое условие {${keys}} — нужно {param,in} | {param,notIn} | {any} | {all} | {not}`];
}

function portErrors(port, where) {
	if (!isObj(port)) return [`${where}: порт — не объект`];
	const errs = [];
	const extra = extraKeys(port, PORT_KEYS);
	if (extra.length) errs.push(`${where}: лишние ключи ${extra.join(', ')}`);
	if (!isStr(port.id)) errs.push(`${where}: нет id`);
	const types = Array.isArray(port.type) ? port.type : [port.type];
	if (types.length === 0 || !types.every((t) => PORT_TYPES.includes(t))) errs.push(`${where}: тип «${JSON.stringify(port.type)}» не из ${PORT_TYPES.join('|')}`);
	if (!isLocalText(port.label)) errs.push(`${where}: нет подписи (label)`);
	for (const k of ['required', 'list', 'repeat', 'ref']) if (port[k] !== undefined && typeof port[k] !== 'boolean') errs.push(`${where}: «${k}» — true/false`);
	// Копии повторяемого входа приходят в run как `<id>#1`, `<id>#2`… — «#» в id их спутал бы.
	if (port.repeat === true && isStr(port.id) && port.id.includes('#')) errs.push(`${where}: id повторяемого входа без «#» (копии — «${port.id}#1»…)`);
	if (port.typeFrom !== undefined) {
		const tf = port.typeFrom;
		if (typeof tf === 'string') {
			if (!isStr(tf)) errs.push(`${where}.typeFrom: имя поля — непустая строка`);
		} else if (!isObj(tf)) {
			errs.push(`${where}.typeFrom: имя поля или {field, by/map}`);
		} else {
			const extraTf = extraKeys(tf, TYPE_FROM_KEYS);
			if (extraTf.length) errs.push(`${where}.typeFrom: лишние ключи ${extraTf.join(', ')}`);
			if (!isStr(tf.field)) errs.push(`${where}.typeFrom: нет field`);
			if (tf.by !== undefined && tf.by !== 'extension') errs.push(`${where}.typeFrom: by — только «extension»`);
			if (tf.by !== undefined && tf.map !== undefined) errs.push(`${where}.typeFrom: by и map вместе не бывают`);
			if (tf.map !== undefined && (!isObj(tf.map) || !Object.values(tf.map).every((v) => isStr(v)))) errs.push(`${where}.typeFrom: map — объект строк`);
		}
	}
	return errs;
}

function customInputErrors(group, where) {
	if (!isObj(group)) return [`${where}: группа — не объект`];
	const errs = [];
	const extra = extraKeys(group, CUSTOM_INPUT_KEYS);
	if (extra.length) errs.push(`${where}: лишние ключи ${extra.join(', ')}`);
	if (!isStr(group.id)) errs.push(`${where}: нет id`);
	if (!isLocalText(group.label)) errs.push(`${where}: нет подписи (label)`);
	if (group.hint !== undefined && !isLocalText(group.hint)) errs.push(`${where}: hint — строка или {ru, en}`);
	if (!Array.isArray(group.kinds) || group.kinds.length === 0 || !group.kinds.every((k) => CUSTOM_INPUT_KINDS.includes(k))) {
		errs.push(`${where}: kinds — непустой список из ${CUSTOM_INPUT_KINDS.join('|')}`);
	} else if (new Set(group.kinds).size !== group.kinds.length) {
		errs.push(`${where}: kinds с повтором`);
	}
	if (group.defaultType !== undefined && !isStr(group.defaultType)) errs.push(`${where}: defaultType — непустая строка`);
	const json = Array.isArray(group.kinds) && group.kinds.includes('jsonPath');
	if (json && group.kinds.length !== 1) errs.push(`${where}: jsonPath — отдельная группа, без других видов`);
	if (json && !isStr(group.sourceField)) errs.push(`${where}: у jsonPath нужен sourceField`);
	if (!json && group.sourceField !== undefined) errs.push(`${where}: sourceField бывает только у jsonPath`);
	return errs;
}

const STRING_KINDS = ['text', 'textarea', 'color', 'font', 'select', 'segmented', 'path'];
const NUMBER_KINDS = ['number', 'slider', 'timecode'];
const STRING_LIST_KINDS = ['tags', 'saveTo'];
/** Где осмысленны свойства полей (contract.ts, NodeField). */
const OPTIONS_FROM_KINDS = ['select', 'tags'];
const FREE_KINDS = ['select', 'tags'];
const FORMAT_KINDS = ['range', 'number'];
const FORMATS = ['integer', 'timecode'];
const PICKS = ['file', 'folder'];
/** Словари хозяина (contract.ts, OptionsSource): `fileKinds` — у обоих, остальные — только машина. */
const OPTIONS_FROM = ['fileKinds', 'folders', 'whisperModels', 'ttsModels', 'tgAccounts', 'tgChannels', 'vkAccounts', 'vkGroups', 'youtubeAccounts'];
const SITE_OPTIONS_FROM = ['fileKinds'];
// Семейство services:<слаг> доступно обоим хозяевам (add-plugin-service-calls).
/** Учётка внешнего сервиса: `services:<слаг>`. */
const SERVICE_SOURCE = /^services:[a-z0-9][a-z0-9_-]*$/;
const isOptionsSource = (v) => OPTIONS_FROM.includes(v) || (typeof v === 'string' && SERVICE_SOURCE.test(v));

function fieldErrors(field, where) {
	if (!isObj(field)) return [`${where}: поле — не объект`];
	const errs = [];
	const extra = extraKeys(field, FIELD_KEYS);
	if (extra.length) errs.push(`${where}: лишние ключи ${extra.join(', ')}`);
	if (!isStr(field.id)) errs.push(`${where}: нет id`);
	if (!FIELD_KINDS.includes(field.kind)) errs.push(`${where}: вид «${field.kind}» не из ${FIELD_KINDS.join('|')}`);
	if (!isLocalText(field.label)) errs.push(`${where}: нет подписи (label)`);
	if (field.hint !== undefined && !isLocalText(field.hint)) errs.push(`${where}: hint — строка или {ru, en}`);
	for (const k of ['min', 'max', 'step']) if (field[k] !== undefined && typeof field[k] !== 'number') errs.push(`${where}: «${k}» — число`);
	for (const k of ['input', 'site', 'required']) if (field[k] !== undefined && typeof field[k] !== 'boolean') errs.push(`${where}: «${k}» — true/false`);
	// Связь списком (папка поиска) — только у поля со входом. «Только у нод без site» — ниже, где известны hosts.
	if (field.linkList !== undefined) {
		if (typeof field.linkList !== 'boolean') errs.push(`${where}: «linkList» — true/false`);
		else if (field.linkList && field.input !== true) errs.push(`${where}: «linkList» бывает только у поля со связью (input: true)`);
	}
	// Файл связью в текстовом поле — его имя (plugin-list-by-reference): только у `text` со связью.
	if (field.fromFile !== undefined) {
		if (field.fromFile !== 'name') errs.push(`${where}: «fromFile» — только «name»`);
		else if (field.kind !== 'text' || field.input !== true) errs.push(`${where}: «fromFile» бывает только у text со связью (input: true)`);
	}
	// Поле в строке другого поля — id цели; есть ли такое поле и нет ли цепочки, проверяет описание целиком.
	if (field.inlineBefore !== undefined && !isStr(field.inlineBefore)) errs.push(`${where}: «inlineBefore» — id поля`);
	if (field.showIf !== undefined) errs.push(...conditionErrors(field.showIf, `${where}.showIf`));

	const d = field.default;
	if (d !== undefined && d !== null) {
		if (STRING_KINDS.includes(field.kind) && typeof d !== 'string') errs.push(`${where}: умолчание вида «${field.kind}» — строка`);
		if (NUMBER_KINDS.includes(field.kind) && typeof d !== 'number') errs.push(`${where}: умолчание вида «${field.kind}» — число`);
		if (field.kind === 'checkbox' && typeof d !== 'boolean') errs.push(`${where}: умолчание галочки — true/false`);
		if (field.kind === 'window' && !isObj(d)) errs.push(`${where}: умолчание окна — объект`);
		if (STRING_LIST_KINDS.includes(field.kind) && !(Array.isArray(d) && d.every((v) => typeof v === 'string'))) errs.push(`${where}: умолчание вида «${field.kind}» — список строк`);
		if (field.kind === 'range' && !(Array.isArray(d) && d.length === 2 && d.every((v) => typeof v === 'number' && Number.isFinite(v)))) errs.push(`${where}: умолчание диапазона — пара чисел [от, до]`);
		else if (field.kind === 'range' && d[0] > d[1]) errs.push(`${where}: умолчание диапазона — от ≤ до`);
	}

	// Свойства новых видов — только там, где их кто-то читает (contract.ts, NodeField).
	if (field.optionsFrom !== undefined) {
		if (!OPTIONS_FROM_KINDS.includes(field.kind)) errs.push(`${where}: «optionsFrom» бывает только у ${OPTIONS_FROM_KINDS.join(' и ')}`);
		else if (!isOptionsSource(field.optionsFrom)) errs.push(`${where}: «optionsFrom» — ${OPTIONS_FROM.join('|')}|services:<слаг>`);
	}
	if (field.free !== undefined) {
		if (typeof field.free !== 'boolean') errs.push(`${where}: «free» — true/false`);
		else if (!FREE_KINDS.includes(field.kind)) errs.push(`${where}: «free» бывает только у ${FREE_KINDS.join(' и ')}`);
	}
	if (field.format !== undefined) {
		if (!FORMATS.includes(field.format)) errs.push(`${where}: «format» — ${FORMATS.join('|')}`);
		else if (!FORMAT_KINDS.includes(field.kind)) errs.push(`${where}: «format» бывает только у ${FORMAT_KINDS.join(' и ')}`);
	}
	if (field.pick !== undefined) {
		if (!PICKS.includes(field.pick)) errs.push(`${where}: «pick» — ${PICKS.join('|')}`);
		else if (field.kind !== 'path') errs.push(`${where}: «pick» бывает только у пути (path)`);
	}
	if (field.language !== undefined && (typeof field.language !== 'string' || !field.language || !['text', 'textarea'].includes(field.kind))) {
		errs.push(`${where}: «language» — непустая строка у text/textarea`);
	}
	if (field.runnable !== undefined && (typeof field.runnable !== 'boolean' || field.kind !== 'textarea')) {
		errs.push(`${where}: «runnable» — true/false только у textarea`);
	}

	// Выбор и метки. Варианты необязательны, когда значение приходит из словаря хозяина
	// (`optionsFrom`) или вписывается своё (`free`).
	const isChoice = field.kind === 'select' || field.kind === 'segmented' || field.kind === 'tags';
	if (isChoice) {
		const open = field.optionsFrom !== undefined || field.free === true;
		if (field.options !== undefined && !Array.isArray(field.options)) {
			errs.push(`${where}: варианты (options) — список`);
		} else if (!Array.isArray(field.options) || field.options.length === 0) {
			if (!open) errs.push(`${where}: у выбора нет вариантов (options${FREE_KINDS.includes(field.kind) ? ', optionsFrom или free' : ''})`);
		} else {
			const seen = new Set();
			field.options.forEach((o, i) => {
				const w = `${where}.options[${i}]`;
				if (!isObj(o)) return errs.push(`${w}: вариант — не объект`);
				const ex = extraKeys(o, OPTION_KEYS);
				if (ex.length) errs.push(`${w}: лишние ключи ${ex.join(', ')}`);
				if (!isStr(o.value)) errs.push(`${w}: нет value`);
				else if (seen.has(o.value)) errs.push(`${w}: повтор варианта «${o.value}»`);
				else seen.add(o.value);
				if (o.label !== undefined && !isLocalText(o.label)) errs.push(`${w}: label — строка или {ru, en}`);
				if (o.showIf !== undefined) errs.push(...conditionErrors(o.showIf, `${w}.showIf`));
				if (o.countLabel !== undefined) {
					const cl = o.countLabel;
					if (!isObj(cl) || extraKeys(cl, COUNT_LABEL_KEYS).length || !isLocalText(cl.one) || !isLocalText(cl.many)) {
						errs.push(`${w}: countLabel — { one, many } с непустыми подписями (строка или {ru, en})`);
					}
				}
			});
			// Со словарём хозяина или своим вводом умолчание может быть и не из вариантов.
			if (!open && typeof d === 'string' && !seen.has(d)) errs.push(`${where}: умолчание «${d}» не среди вариантов`);
			if (!open && Array.isArray(d)) for (const v of d) if (!seen.has(v)) errs.push(`${where}: умолчание «${v}» не среди вариантов`);
		}
	} else if (field.options !== undefined) {
		errs.push(`${where}: варианты (options) бывают только у выбора`);
	}
	return errs;
}

/**
 * Проверка node.json по договору. `manifest` — plugin.json той же сборки (для сверки
 * id, линии и hosts). Возвращает { errors, warnings } — строки для человека.
 */
export function validateNodeDescription(desc, manifest) {
	const errors = [];
	const warnings = [];
	if (!isObj(desc)) return { errors: ['описание ноды — не объект'], warnings };

	const extra = extraKeys(desc, NODE_KEYS);
	if (extra.length) errors.push(`лишние ключи описания: ${extra.join(', ')}`);
	if (!isStr(desc.id)) errors.push('нет id');
	if (!isStr(desc.line)) errors.push('нет линии (line)');
	if (manifest) {
		if (desc.id !== manifest.id) errors.push(`id описания «${desc.id}» ≠ id plugin.json «${manifest.id}»`);
		if (desc.line !== manifest.version) errors.push(`линия описания «${desc.line}» ≠ version plugin.json «${manifest.version}»`);
	}
	if (!isLocalText(desc.title)) errors.push('нет названия (title)');
	if (desc.description !== undefined && !isLocalText(desc.description)) errors.push('description — строка или {ru, en}');
	if (desc.colorType !== undefined && !isStr(desc.colorType)) errors.push('colorType — строка');
	if (desc.isFinal !== undefined && typeof desc.isFinal !== 'boolean') errors.push('isFinal — true/false');

	if (!Array.isArray(desc.hosts) || desc.hosts.length === 0 || !desc.hosts.every((h) => HOSTS.includes(h))) {
		errors.push(`hosts — непустой список из ${HOSTS.join('|')}`);
	} else if (new Set(desc.hosts).size !== desc.hosts.length) {
		errors.push('hosts с повтором');
	}
	if (desc.platforms !== undefined && (!Array.isArray(desc.platforms) || desc.platforms.length === 0 || !desc.platforms.every((p) => PLATFORMS.includes(p)))) {
		errors.push(`platforms — непустой список из ${PLATFORMS.join('|')}`);
	}

	for (const key of ['inputs', 'outputs', 'fields']) {
		if (!Array.isArray(desc[key])) errors.push(`${key} — список`);
	}
	if (desc.customInputs !== undefined && !Array.isArray(desc.customInputs)) errors.push('customInputs — список');
	if (errors.length) return { errors, warnings };
	const customInputs = desc.customInputs ?? [];
	if (desc.customInputs !== undefined && customInputs.length === 0) errors.push('customInputs — непустой список, если указан');

	desc.inputs.forEach((p, i) => {
		errors.push(...portErrors(p, `inputs[${i}]`));
		if (isObj(p) && p.typeFrom !== undefined) errors.push(`inputs[${i}]: «typeFrom» бывает только у выхода`);
	});
	desc.outputs.forEach((p, i) => errors.push(...portErrors(p, `outputs[${i}]`)));
	desc.fields.forEach((f, i) => errors.push(...fieldErrors(f, `fields[${i}]`)));
	customInputs.forEach((g, i) => errors.push(...customInputErrors(g, `customInputs[${i}]`)));
	desc.outputs.forEach((p, i) => {
		if (isObj(p) && p.repeat !== undefined) errors.push(`outputs[${i}]: «repeat» бывает только у входа`);
		if (isObj(p) && p.ref !== undefined) errors.push(`outputs[${i}]: «ref» (файлы по ссылке) бывает только у входа`);
	});
	// Путь на машине сайту не передать: такое поле — только у машинной ноды.
	if (desc.hosts.includes('site')) {
		for (const [key, list] of [['inputs', desc.inputs], ['outputs', desc.outputs]]) {
			list.forEach((p, i) => {
				const types = isObj(p) ? (Array.isArray(p.type) ? p.type : [p.type]) : [];
				if (types.some((t) => t === 'folder' || t === 'all')) errors.push(`${key}[${i}]: folder/all — только у нод без site в hosts`);
			});
		}
		desc.fields.forEach((f, i) => {
			if (isObj(f) && f.kind === 'path') errors.push(`fields[${i}]: путь на машине (path) — только у нод без site в hosts`);
			// Списки из настроек программы (учётки, каналы, модели) у сайта нет.
			if (isObj(f) && f.optionsFrom !== undefined && !SITE_OPTIONS_FROM.includes(f.optionsFrom) && !SERVICE_SOURCE.test(f.optionsFrom)) {
				errors.push(`fields[${i}]: словарь «${f.optionsFrom}» есть только у машины — нода без site в hosts`);
			}
			if (isObj(f) && f.linkList === true) errors.push(`fields[${i}]: связь списком («linkList») — только у нод без site в hosts`);
		});
		customInputs.forEach((g, i) => errors.push(`customInputs[${i}]: свойства с именами человека — только у нод без site в hosts`));
		// Исключение — метки (`tags`, «Виды файлов» у mergeToArray): они только СУЖАЮТ объявленный
		// тип выхода в программе, а сайт оставляет объявленный — расхождения нет.
		const fieldKindOf = (id) => desc.fields.find((f) => isObj(f) && f.id === id)?.kind;
		desc.outputs.forEach((p, i) => {
			if (!isObj(p) || p.typeFrom === undefined) return;
			const tf = typeof p.typeFrom === 'string' ? { field: p.typeFrom } : p.typeFrom;
			const narrowing = isObj(tf) && tf.by === undefined && tf.map === undefined && fieldKindOf(tf.field) === 'tags';
			if (!narrowing) errors.push(`outputs[${i}]: вычисляемый тип выхода (typeFrom) — только у нод без site в hosts (у нод с site — только из меток tags)`);
		});
	}

	// id входов и полей — одно пространство: в NODE_WIN это свойства одной ноды.
	const ids = new Map();
	for (const [list, kind] of [[desc.inputs, 'вход'], [desc.fields, 'поле'], [customInputs, 'группа свойств']]) {
		for (const item of list) {
			if (!isObj(item) || !isStr(item.id)) continue;
			if (ids.has(item.id)) errors.push(`id «${item.id}» повторяется (${ids.get(item.id)} и ${kind})`);
			else ids.set(item.id, kind);
		}
	}
	const outIds = new Set();
	for (const p of desc.outputs) {
		if (isObj(p) && isStr(p.id)) {
			if (outIds.has(p.id)) errors.push(`выход «${p.id}» повторяется`);
			outIds.add(p.id);
		}
	}

	// Условия ссылаются только на поля описания, без циклов.
	const fieldIds = new Set(desc.fields.filter((f) => isObj(f) && isStr(f.id)).map((f) => f.id));
	const fieldById = new Map(desc.fields.filter((f) => isObj(f) && isStr(f.id)).map((f) => [f.id, f]));
	const customById = new Map(customInputs.filter((g) => isObj(g) && isStr(g.id)).map((g) => [g.id, g]));
	for (const [i, g] of customInputs.entries()) {
		if (!isObj(g) || !isStr(g.sourceField)) continue;
		const source = fieldById.get(g.sourceField);
		if (!source) errors.push(`customInputs[${i}].sourceField: поля «${g.sourceField}» нет`);
		else if (source.kind !== 'path') errors.push(`customInputs[${i}].sourceField: «${g.sourceField}» должно быть полем path`);
	}
	for (const [i, p] of desc.outputs.entries()) {
		if (!isObj(p) || p.typeFrom === undefined) continue;
		const tf = typeof p.typeFrom === 'string' ? { field: p.typeFrom } : p.typeFrom;
		if (!isObj(tf) || !isStr(tf.field)) continue;
		const where = `outputs[${i}].typeFrom`;
		const custom = customById.get(tf.field);
		const field = fieldById.get(tf.field);
		if (!custom && !field) {
			errors.push(`${where}: поля или группы «${tf.field}» нет`);
			continue;
		}
		if (tf.by === 'extension') {
			if (!field || !['path', 'select', 'segmented', 'text', 'textarea', 'window'].includes(field.kind)) {
				errors.push(`${where}: тип по расширению берётся из строкового поля или window.outputExtension`);
			}
		} else if (tf.map !== undefined) {
			if (field?.kind !== 'checkbox') errors.push(`${where}: map бывает у галочки (checkbox)`);
			if (isObj(tf.map) && (!isStr(tf.map.true) || !isStr(tf.map.false))) errors.push(`${where}: у map галочки нужны строки true и false`);
		} else {
			// tags — выход несёт все выбранные типы (первый — основной), пусто — объявленный тип.
			if (field && !['select', 'segmented', 'tags'].includes(field.kind)) errors.push(`${where}: значение типа берётся из select/segmented/tags или группы customInputs`);
			if (custom && !isStr(custom.defaultType)) errors.push(`${where}: у группы «${tf.field}» нужен defaultType`);
		}
	}
	const deps = new Map();
	desc.fields.forEach((f, i) => {
		if (!isObj(f)) return;
		const refs = f.showIf ? conditionRefs(f.showIf) : [];
		for (const r of refs) if (!fieldIds.has(r)) errors.push(`fields[${i}].showIf: поля «${r}» нет среди полей ноды`);
		for (const [j, o] of (Array.isArray(f.options) ? f.options : []).entries()) {
			for (const r of isObj(o) && o.showIf ? conditionRefs(o.showIf) : []) {
				if (!fieldIds.has(r)) errors.push(`fields[${i}].options[${j}].showIf: поля «${r}» нет среди полей ноды`);
			}
		}
		if (isStr(f.id)) deps.set(f.id, refs.filter((r) => r !== f.id));
	});
	const cycle = findCycle(deps);
	if (cycle) errors.push(`условия показа по кругу: ${cycle.join(' → ')}`);

	// Поле в строке другого поля: цель — существующее поле, не оно само, и сама цель ни в чью
	// строку не встроена — без цепочек.
	desc.fields.forEach((f, i) => {
		if (!isObj(f) || !isStr(f.inlineBefore)) return;
		const target = fieldById.get(f.inlineBefore);
		if (f.inlineBefore === f.id) errors.push(`fields[${i}].inlineBefore: поле не встраивается само в себя`);
		else if (!target) errors.push(`fields[${i}].inlineBefore: поля «${f.inlineBefore}» нет среди полей ноды`);
		else if (target.inlineBefore !== undefined) errors.push(`fields[${i}].inlineBefore: «${f.inlineBefore}» само встроено в «${target.inlineBefore}» — цепочки не бывают`);
	});
	// Подпись по числу без числа перед выбором не применится — подсказка автору, не ошибка.
	desc.fields.forEach((f) => {
		if (!isObj(f) || !Array.isArray(f.options) || !f.options.some((o) => isObj(o) && o.countLabel !== undefined)) return;
		if (!desc.fields.some((g) => isObj(g) && g.inlineBefore === f.id)) warnings.push(`поле «${f.id}»: countLabel у вариантов, но числа перед выбором (inlineBefore: '${f.id}') нет — подпись по числу не применится`);
	});

	if (manifest && Array.isArray(manifest.hosts) && Array.isArray(desc.hosts)) {
		if ([...manifest.hosts].sort().join() !== [...desc.hosts].sort().join()) errors.push(`hosts plugin.json (${manifest.hosts}) ≠ hosts описания (${desc.hosts})`);
	}
	if (desc.outputs.length > 1) warnings.push(`выходов ${desc.outputs.length}: программа пока ведёт один выход на ноду — первый`);
	// `ValueRange` в NODE_WIN не рисует вход (как у v1): связь к такому полю не подключить.
	for (const f of desc.fields) if (isObj(f) && f.kind === 'range' && f.input === true) warnings.push(`поле «${f.id}»: у диапазона программа пока не рисует вход — связь не подключить`);
	return { errors, warnings };
}

function findCycle(deps) {
	const state = new Map();
	const stack = [];
	const visit = (id) => {
		if (state.get(id) === 2) return null;
		if (state.get(id) === 1) return [...stack.slice(stack.indexOf(id)), id];
		state.set(id, 1);
		stack.push(id);
		for (const next of deps.get(id) ?? []) {
			const c = visit(next);
			if (c) return c;
		}
		stack.pop();
		state.set(id, 2);
		return null;
	};
	for (const id of deps.keys()) {
		const c = visit(id);
		if (c) return c;
	}
	return null;
}

/** Проверка plugin.json сборки v2 (PluginManifestV2). */
export function validateManifestV2(m) {
	const errors = [];
	if (!isObj(m)) return ['plugin.json — не объект'];
	const extra = extraKeys(m, [...MANIFEST_KEYS, ...MACHINE_MANIFEST_EXTRAS]);
	if (extra.length) errors.push(`plugin.json: лишние ключи ${extra.join(', ')}`);
	for (const k of ['id', 'name', 'version']) if (!isStr(m[k])) errors.push(`plugin.json: нет «${k}»`);
	if (m.apiVersion !== API_VERSION) errors.push(`plugin.json: apiVersion ${m.apiVersion}, ждём ${API_VERSION}`);
	if (!Array.isArray(m.hosts) || m.hosts.length === 0 || !m.hosts.every((h) => HOSTS.includes(h))) errors.push(`plugin.json: hosts — непустой список из ${HOSTS.join('|')}`);
	if (m.platforms !== undefined && (!Array.isArray(m.platforms) || m.platforms.length === 0 || !m.platforms.every((p) => PLATFORMS.includes(p)))) errors.push(`plugin.json: platforms из ${PLATFORMS.join('|')}`);
	// needs — только то, чего не говорит colorType (COLOR_TYPE_LABEL договора): модели whisper у ноды `ai`.
	if (m.needs !== undefined && (!Array.isArray(m.needs) || m.needs.length === 0 || !m.needs.every((l) => MACHINE_LABELS.includes(l)))) errors.push(`plugin.json: needs — непустой список меток из ${MACHINE_LABELS.join('|')}`);
	for (const k of ['minApp', 'colorType', 'description', 'hash']) if (m[k] !== undefined && typeof m[k] !== 'string') errors.push(`plugin.json: «${k}» — строка`);
	// version — линия и у выпущенной сборки; номер назначенной каталогом сборки — build.
	if (m.build !== undefined && (!Number.isSafeInteger(m.build) || m.build < 1)) errors.push('plugin.json: build — положительное целое');
	if (!isObj(m.files)) errors.push('plugin.json: нет files');
	else {
		const ex = extraKeys(m.files, [...OPTIONAL_FILES, 'parts']);
		if (ex.length) errors.push(`plugin.json: files — лишние ключи ${ex.join(', ')}`);
		for (const [k, v] of Object.entries(m.files)) if (k !== 'parts' && typeof v !== 'boolean') errors.push(`plugin.json: files.${k} — true/false`);
		if (m.files.parts !== undefined) {
			const parts = m.files.parts;
			if (!Array.isArray(parts) || !parts.length || !parts.every((x) => typeof x === 'string' && PART_NAME.test(x)) || new Set(parts).size !== parts.length) {
				errors.push('plugin.json: files.parts — непустой список имён частей (^[a-z][a-z0-9-]{0,31}$) без повторов');
			}
		}
	}
	if (m.window !== undefined && !(isObj(m.window) && typeof m.window.width === 'number' && typeof m.window.height === 'number')) errors.push('plugin.json: window — { width, height }');
	return errors;
}

/** В собранном ESM-файле не должно остаться импортов: всё нужное — внутри. */
export function findImports(code) {
	const found = [];
	// Комментарий с картой исходников (base64) не смотрим.
	const body = code.replace(/\/\/# sourceMappingURL=.*$/m, '');
	for (const m of body.matchAll(/^\s*import\s[^;]*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm)) found.push(m[1] ?? m[2]);
	for (const m of body.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(m[1]);
	for (const m of body.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(m[1]);
	return found;
}

/** Есть ли в собранном ESM экспорт по умолчанию. */
export function hasDefaultExport(code) {
	return /^\s*export\s+default\b/m.test(code) || /^\s*export\s*\{[^}]*\bas\s+default\b[^}]*\}/m.test(code);
}
