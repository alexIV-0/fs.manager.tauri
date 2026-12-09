// AIparser 0.3 против 0.2 (openspec/changes/move-plugins-to-v2, волна 5, задача 10.2).
//
// Нода только машинная: v1 — бандл distr-plugins/AIparser@0.2 на harness.machineHost,
// v2 — шаг целиком (harness.machineRun). Всё внешнее подменено: http (upload/fetch —
// очередь вызовов и ответы случая), fs в памяти, таймеры опроса/повторов — мгновенные
// (локальный помощник fastTimers, в harness его нет). Сверяются: выходы, последовательность
// http-вызовов, журнал, строка статуса, стоимость от сервиса (node:siteCost) и содержимое
// txt-файла. Случайная часть имени — harness.maskRandom.
//
// Отличия 0.3 (шапка run.ts): строка статуса без перевода строки (нормализуется при сверке),
// в тексте неудачи нет description.curItem. Тип выхода — по галочке (typeFrom map), как
// outputTypeMap у 0.2; cost/costUnit — из plugin.json, проверяются в манифесте сборки.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';
const BASE = 'https://ai-video-parse-xiprk.ondigitalocean.app';
const DISK = { [`${IN}/clip.mp4`]: 'v', [`${IN}/prompt.txt`]: 'опиши видео' };

/** Опрос и паузы между попытками — без реального ожидания (по 5 и 3 секунды у обеих линий). */
async function fastTimers(fn) {
	const real = globalThis.setTimeout;
	globalThis.setTimeout = (f, _ms, ...args) => real(f, 0, ...args);
	try {
		return await fn();
	} finally {
		globalThis.setTimeout = real;
	}
}

/** Подмена http программы: запись вызовов, ответы по сценарию `mode`. */
function httpFake(rec, mode = 'ok') {
	return {
		fetch: async (url) => {
			rec.http.push(['fetch', url]);
			if (url === BASE) return { status: mode === 'down' ? 503 : 200, ok: mode !== 'down', body: '' };
			if (url.startsWith(`${BASE}/api/job_status/`)) {
				return { status: 200, ok: true, body: JSON.stringify({ status: 'completed', result: { text: 'разбор' }, cost_usd: 0.42 }) };
			}
			return { status: 404, ok: false, body: '' };
		},
		upload: async (url, opts = {}) => {
			rec.http.push(['upload', url, opts.fields ?? [], (opts.files ?? []).map((f) => f.path)]);
			if (mode === 'upload500') return { status: 500, ok: false, body: 'boom' };
			return { status: 200, ok: true, body: JSON.stringify({ job_id: 'job1' }) };
		},
		download: async (url, dest) => {
			rec.http.push(['download', url, dest]);
			return 1;
		},
	};
}

/** sendToMW с записью node:siteCost; statusbar/log — как в harness.machineHost. */
function sendWrapper(rec) {
	return (type, payload) => {
		if (type === 'node:siteCost') {
			rec.siteCost.push(payload?.cost);
			return;
		}
		if (type === 'statusbar') rec.statusbar.push(typeof payload === 'string' ? payload : (payload?.text ?? ''));
		else if (type === 'log') rec.log.push([payload?.level ?? 'info', typeof payload === 'string' ? payload : (payload?.text ?? '')]);
		else if (type === 'error') rec.log.push(['error', payload?.message ?? payload?.text ?? String(payload)]);
	};
}

export default async function parserCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const { maskRandom } = harness;
	const mask = (v) => (Array.isArray(v) ? v.map(mask) : typeof v === 'string' ? maskRandom(v) : v);

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.2 → 0.3 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(
			`${where}: upgrade промпта`,
			v2.upgrade({ inputPrompt: 'текст', modelName: 'qwen', targetPath: ['a'], textOrString: false }, '0.2'),
			{ modelName: 'qwen', targetPath: ['a'], textOrString: false, inputPromptText: 'текст' },
		);
		expectEqual(`${where}: upgrade модели массивом`, v2.upgrade({ modelName: ['qwen3'] }, '0.2').modelName, 'qwen3');
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.2'), { targetPath: [], modelName: 'gemini-pro', inputPromptText: '', textOrString: true });
		expectEqual(`${where}: upgrade незнакомой модели`, v2.upgrade({ modelName: 'gpt' }, '0.2').modelName, 'gemini-pro');
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ modelName: 'qwen' }, '0.3'), { modelName: 'qwen' });
	}

	// ── 2. Нода в NODE_WIN и манифест ───────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: id как у 0.2`, ui.data.properties.map((p) => p.id), ['inputFile', 'inputPrompt', 'targetPath', 'modelName', 'inputPromptText', 'textOrString']);
	expectEqual(`${where}: выход — по галочке, как 0.2`, [ui.data.output?.sourceProperty, props.get('textOrString')?.outputTypeMap], ['textOrString', { true: 'text', false: 'string' }]);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	const manifest = JSON.parse(await fs.readFile(path.join(v2.dir, 'plugin.json'), 'utf8'));
	expectEqual(`${where}: стоимость как у 0.2`, [manifest.cost, manifest.costUnit], ['0', 'fromSite']);

	// ── 3. v2 против v1 на одних входах ──────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.2`, `${ID}.js`, 'AIparserFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.2 — сверка с 0.2 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	async function both({ files, promptText, promptLink, link, mode = 'ok', ...fields }) {
		const imports = {
			inputFile: files.map((f) => `${IN}/${f}`),
			...(promptLink ? { inputPrompt: [promptLink] } : {}),
			...(link ? { targetPath: [link] } : {}),
		};
		const exec1 = { targetPath: [], modelName: 'gemini-pro', textOrString: true, ...fields, ...(promptText !== undefined ? { inputPrompt: promptText } : {}), import: imports };
		const exec2 = { targetPath: [], modelName: 'gemini-pro', textOrString: true, ...fields, ...(promptText !== undefined ? { inputPromptText: promptText } : {}), import: imports };

		const rec1 = { http: [], siteCost: [] };
		const old = harness.machineHost({ files: DISK, machine: { http: httpFake(rec1, mode) } });
		const origSend = old.pluginCtx.sendToMW;
		old.pluginCtx.sendToMW = (type, p) => (type === 'node:siteCost' ? rec1.siteCost.push(p?.cost) : origSend(type, p));
		let out1 = null;
		let err1 = null;
		await fastTimers(async () => {
			try {
				out1 = await v1(exec1, description, old.pluginCtx);
			} catch (e) {
				err1 = e instanceof Error ? e.message : String(e);
			}
		});

		const rec2 = { http: [], statusbar: [], log: [], siteCost: [] };
		const r = await fastTimers(() =>
			harness.machineRun(t, { node: v2.node, run: v2.run, execObj: exec2, description, files: DISK, machine: { http: httpFake(rec2, mode), sendToMW: sendWrapper(rec2) } }),
		);
		return {
			// Строка статуса 0.2 — с переводом строки перед именем; 0.3 — одной строкой.
			v1: { output: mask(out1), error: err1, http: rec1.http, log: mask(old.calls.log), status: old.calls.statusbar.map((s) => s.replace('[AIparser]\n ', '[AIparser] ')), siteCost: rec1.siteCost },
			v2: { output: mask(r.output), error: r.error, http: rec2.http, log: mask(r.calls.log), status: rec2.statusbar, siteCost: rec2.siteCost },
			content1: out1?.[0] && old.files.get(out1[0]),
			content2: r.output?.[0] && r.files.get(r.output[0]),
		};
	}

	let compared = 0;
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.2: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};

	const r1 = await check('файл по умолчанию', { files: ['clip.mp4'], promptText: 'опиши' });
	expectEqual(`${where}: опорный выход`, r1.v2.output, [`${WORK}/clip (***).txt`]);
	expectEqual(`${where}: стоимость от сервиса`, r1.v2.siteCost, [0.42]);
	expectEqual(`${where}: содержимое txt одинаковое`, r1.content2, r1.content1);
	expectEqual(`${where}: содержимое txt — JSON результата`, r1.content2, JSON.stringify({ text: 'разбор' }, null, 2));
	await check('режим строки', { files: ['clip.mp4'], promptText: 'опиши', textOrString: false });
	await check('промпт строкой со связи', { files: ['clip.mp4'], promptLink: 'скажи коротко' });
	await check('промпт файлом со связи', { files: ['clip.mp4'], promptLink: `${IN}/prompt.txt` });
	await check('путь: части', { files: ['clip.mp4'], promptText: 'опиши', targetPath: ['out', '$clearName'] });
	await check('путь: связь', { files: ['clip.mp4'], promptText: 'опиши', link: '/links/dir' });
	// Пустая модель: хозяин подставляет умолчание поля (effectiveParams), у 0.2 пустую
	// строку разбирал сам код — это отличие, а не пара.
	{
		const r = await both({ files: ['clip.mp4'], promptText: 'опиши', modelName: '' });
		const modelOf = (v) => v.http.find((c) => c[0] === 'upload')?.[2]?.find((f) => f.field === 'model')?.value;
		expectEqual(`${where}: пустая модель 0.2 — gemini-flash (код)`, modelOf(r.v1), 'gemini-flash');
		expectEqual(`${where}: пустая модель 0.3 — gemini-pro (умолчание поля от хозяина)`, modelOf(r.v2), 'gemini-pro');
		expectEqual(`${where}: пустая модель — кроме модели как 0.2`, { ...r.v2, http: r.v2.http.length }, { ...r.v1, http: r.v1.http.length });
		notes.push(`${where}: отличие от 0.2 — пустая модель: 0.2 → gemini-flash (код), 0.3 → gemini-pro (умолчание поля подставляет хозяин)`);
	}
	await check('сервис недоступен', { files: ['clip.mp4'], promptText: 'опиши', mode: 'down' });
	await check('upload 500 — три попытки и настоящая причина', { files: ['clip.mp4'], promptText: 'опиши', mode: 'upload500' });
	await check('пустой вход', { files: [], promptText: 'опиши' });
	await check('пустой промпт', { files: ['clip.mp4'], promptText: '  ' });

	notes.push(`${where}: сверено с 0.2 — ${compared} пар (режим файл/строка × источник промпта × пути × сбои сервиса), http/журнал/статус/siteCost совпадают`);
	notes.push(`${where}: отличия от 0.2 — статус одной строкой; в тексте неудачи нет description.curItem (в run v2 не приходит)`);
}
