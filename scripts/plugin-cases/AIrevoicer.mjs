// AIrevoicer 0.3 против 0.2 (openspec/changes/move-plugins-to-v2, волна 5, задача 10.2).
//
// Нода только машинная: v1 — бандл distr-plugins/AIrevoicer@0.2 на harness.machineHost,
// v2 — шаг целиком (harness.machineRun). Подменены http (голоса, POST /revoice, статус,
// скачивание — всё записывается), fs в памяти и таймеры (локальный fastTimers — опрос и
// паузы повторов мгновенные). Сверяются выходы, http-последовательность (включая тело POST
// с настройками голоса и адреса скачивания), журнал и ошибки; пути — harness.maskRandom.
// Строка статуса не сверяется: у 0.3 она с именем входа (шапка run.ts), проверена отдельно.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';
const BASE = 'https://ai-video-parse-xiprk.ondigitalocean.app/api';
const DISK = { [`${IN}/text.txt`]: 'строка 1\nстрока 2\n\nстрока 3' };

async function fastTimers(fn) {
	const real = globalThis.setTimeout;
	globalThis.setTimeout = (f, _ms, ...args) => real(f, 0, ...args);
	try {
		return await fn();
	} finally {
		globalThis.setTimeout = real;
	}
}

/** Подмена http: ответы по адресам, вызовы — в rec.http (тело POST и dest — тоже). */
function httpFake(rec, mode = 'ok') {
	return {
		fetch: async (url, opts = {}) => {
			rec.http.push(['fetch', url, opts.body ?? null]);
			if (url === BASE) return { status: mode === 'down' ? 503 : 200, ok: mode !== 'down', body: '' };
			if (url === `${BASE}/voices`) return { status: 200, ok: true, body: JSON.stringify({ voices: [{ name: 'Anna', voice_id: 'v1' }] }) };
			if (url === `${BASE}/revoice`) {
				if (mode === 'revoice500') return { status: 500, ok: false, body: 'boom' };
				return { status: 200, ok: true, body: JSON.stringify({ job_id: 'j1' }) };
			}
			if (url.startsWith(`${BASE}/revoice/status/`)) return { status: 200, ok: true, body: JSON.stringify({ status: 'success', output_filename: 'voice.mp3' }) };
			return { status: 404, ok: false, body: '' };
		},
		upload: async () => {
			throw new Error('upload у AIrevoicer не используется');
		},
		download: async (url, dest) => {
			rec.http.push(['download', url, dest]);
			return 1;
		},
	};
}

const DEFAULTS = {
	targetPath: [],
	splitByLines: false,
	voiseId: 'Anna',
	voiceModel: 'eleven_multilingual_v2',
	stability: 0.5,
	speed: 1,
	style: 0.7,
	convertTimeStamp: false,
	useSpeakerBoost: false,
};

export default async function revoicerCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const { maskRandom } = harness;
	const mask = (v) => {
		if (typeof v === 'string') return maskRandom(v);
		if (Array.isArray(v)) return v.map(mask);
		if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x)]));
		return v;
	};

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.2 → 0.3 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.2'), {
			targetPath: [],
			splitByLines: false,
			voiseId: '',
			voiceModel: 'eleven_multilingual_v2',
			stability: 0.5,
			speed: 1,
			style: 0.7,
			convertTimeStamp: false,
			useSpeakerBoost: false,
		});
		expectEqual(
			`${where}: upgrade значений`,
			v2.upgrade({ ...DEFAULTS, voiseId: 'Bob', speed: '1.5', splitByLines: true }, '0.2'),
			{ ...DEFAULTS, voiseId: 'Bob', speed: 1.5, splitByLines: true },
		);
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ voiseId: 'Bob' }, '0.3'), { voiseId: 'Bob' });
	}

	// ── 2. Нода в NODE_WIN ──────────────────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: id как у 0.2 (с «voiseId»)`, ui.data.properties.map((p) => p.id), [
		'inputFile',
		'targetPath',
		'splitByLines',
		'voiseId',
		'voiceModel',
		'stability',
		'speed',
		'style',
		'convertTimeStamp',
		'useSpeakerBoost',
	]);
	expectEqual(`${where}: выход — звук, как 0.2`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'audio']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	// ── 3. v2 против v1 на одних входах ──────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.2`, `${ID}.js`, 'AIrevoicerFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.2 — сверка с 0.2 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	async function both({ values, link, mode = 'ok', ...fields }) {
		const exec = {
			...DEFAULTS,
			...fields,
			import: { inputFile: values.map((v) => (v.startsWith('/') ? v : v)), ...(link ? { targetPath: [link] } : {}) },
		};
		const rec1 = { http: [] };
		const old = harness.machineHost({ files: DISK, machine: { http: httpFake(rec1, mode) } });
		let out1 = null;
		let err1 = null;
		await fastTimers(async () => {
			try {
				out1 = await v1(structuredClone(exec), description, old.pluginCtx);
			} catch (e) {
				err1 = e instanceof Error ? e.message : String(e);
			}
		});
		const rec2 = { http: [] };
		const r = await fastTimers(() =>
			harness.machineRun(t, { node: v2.node, run: v2.run, execObj: structuredClone(exec), description, files: DISK, machine: { http: httpFake(rec2, mode) } }),
		);
		return {
			v1: mask({ output: out1, error: err1, http: rec1.http, log: old.calls.log }),
			v2: mask({ output: r.output, error: r.error, http: rec2.http, log: r.calls.log }),
			status: r.calls.statusbar,
		};
	}

	let compared = 0;
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.2: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};

	const r1 = await check('строка одним куском', { values: ['Привет, это тест.'] });
	expectEqual(`${where}: опорный выход`, r1.v2.output, [`${WORK}/clip (***).mp3`]);
	expectEqual(`${where}: статус 0.3 — с именем входа`, r1.status, [`Main / Proj: [${ID}] текст`]);
	await check('текстовый файл построчно', { values: [`${IN}/text.txt`], splitByLines: true });
	await check('длинный текст — построчно сам', { values: ['x'.repeat(9001)] });
	await check('путь: части', { values: ['Привет.'], targetPath: ['out', '$clearName'] });
	await check('путь: связь', { values: [`${IN}/text.txt`], link: '/links/dir' });
	await check('настройки голоса в теле POST', { values: ['Привет.'], stability: 0.8, speed: 1.2, style: 0.1, convertTimeStamp: true, useSpeakerBoost: true, voiceModel: 'eleven_v3' });
	await check('голос не найден', { values: ['Привет.'], voiseId: 'Nobody' });
	await check('пустое имя голоса', { values: ['Привет.'], voiseId: ' ' });
	await check('сервис недоступен', { values: ['Привет.'], mode: 'down' });
	await check('revoice 500 — три попытки', { values: ['Привет.'], mode: 'revoice500' });
	await check('пустой вход', { values: [] });

	notes.push(`${where}: сверено с 0.2 — ${compared} пар (строка/файл × построчно × настройки голоса × пути × сбои), http и журнал совпадают`);
	notes.push(`${where}: отличия от 0.2 — статус с именем входа; в тексте неудачи нет description.curItem; базовый путь считается через ctx.output один раз на вход`);
}
