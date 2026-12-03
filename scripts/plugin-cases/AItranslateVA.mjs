// AItranslateVA 0.3 против 0.2 (openspec/changes/move-plugins-to-v2, волна 5, задача 10.2).
//
// Нода только машинная: v1 — бандл distr-plugins/AItranslateVA@0.2 на harness.machineHost,
// v2 — шаг целиком (harness.machineRun). Подменены http (языки, submit, статус, скачивание —
// вызовы записываются) и таймеры опроса/повторов (локальный fastTimers). Сверяются выходы,
// http-последовательность (языки/спикеры/фон в полях submit, video vs audio скачивание),
// журнал, статус (строки прежние, с infoText/curItem из description) и ошибки.
//
// Маски $ISO/$language — через ctx.output vars: у собранной 0.2 они падали (strict),
// 0.3 их восстанавливает — отдельная проверка с разными исходами. Сторонние токены
// ($nope) — strict-ошибка у обеих, обычная пара. Отличие 0.3 (шапка run.ts): пустой
// путь — 0.2 звал «$fileName …» (вход), 0.3 — «$clearName …» (элемент).
// В http/журнале пути результатов приводятся к «<out>» — чтобы различие имён не мешало
// сверке остального.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';
const BASE = 'https://ai-video-parse-xiprk.ondigitalocean.app';
const DISK = { [`${IN}/clip.mp4`]: 'v', [`${IN}/other.mp4`]: 'v', [`${IN}/song.mp3`]: 'a' };

async function fastTimers(fn) {
	const real = globalThis.setTimeout;
	globalThis.setTimeout = (f, _ms, ...args) => real(f, 0, ...args);
	try {
		return await fn();
	} finally {
		globalThis.setTimeout = real;
	}
}

function httpFake(rec, mode = 'ok') {
	return {
		fetch: async (url) => {
			rec.http.push(['fetch', url]);
			if (url === BASE) return { status: mode === 'down' ? 503 : 200, ok: mode !== 'down', body: '' };
			if (url === `${BASE}/api/dubbing/languages`) {
				return { status: 200, ok: true, body: JSON.stringify({ languages: [{ name: 'Russian', code: 'ru' }, { name: 'English', code: 'en' }] }) };
			}
			if (url.startsWith(`${BASE}/api/dubbing/status/`)) {
				if (mode === 'failed') return { status: 200, ok: true, body: JSON.stringify({ status: 'failed', error_message: 'bad dub' }) };
				return { status: 200, ok: true, body: JSON.stringify({ status: 'success', ...(mode === 'audioOnly' ? { is_audio_only: true } : {}) }) };
			}
			return { status: 404, ok: false, body: '' };
		},
		upload: async (url, opts = {}) => {
			rec.http.push(['upload', url, opts.fields ?? [], (opts.files ?? []).map((f) => f.path)]);
			if (mode === 'submit500') return { status: 500, ok: false, body: 'boom' };
			return { status: 200, ok: true, body: JSON.stringify({ job_id: 7, rq_job_id: 'rq1' }) };
		},
		download: async (url, dest) => {
			rec.http.push(['download', url, dest]);
			return 1;
		},
	};
}

export default async function translateCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const { maskRandom } = harness;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.2 → 0.3 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.2'), { targetPath: [], sourceLang: 'auto', translateLang: [], numSpeakers: 0, dropBackgroundAudio: false });
		expectEqual(
			`${where}: upgrade значений`,
			v2.upgrade({ sourceLang: ['Russian'], translateLang: ['Russian', 'Klingon'], numSpeakers: 9, dropBackgroundAudio: true, targetPath: ['a'] }, '0.2'),
			{ sourceLang: 'Russian', translateLang: ['Russian'], numSpeakers: 5, dropBackgroundAudio: true, targetPath: ['a'] },
		);
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ sourceLang: 'English' }, '0.3'), { sourceLang: 'English' });
	}

	// ── 2. Нода в NODE_WIN и манифест ───────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: id как у 0.2`, ui.data.properties.map((p) => p.id), ['inputFile', 'targetPath', 'sourceLang', 'translateLang', 'numSpeakers', 'dropBackgroundAudio']);
	expectEqual(`${where}: выход — тип по входу, как 0.2`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'accepted']);
	expectEqual(`${where}: языки — множественный выбор без своих`, [props.get('translateLang')?.controlProps?.multiSelect, props.get('translateLang')?.controlProps?.optionsOnly], [true, true]);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	const manifest = JSON.parse(await fs.readFile(path.join(v2.dir, 'plugin.json'), 'utf8'));
	expectEqual(`${where}: стоимость как у 0.2`, [manifest.cost, manifest.costUnit], ['1', 'run']);

	// ── 3. v2 против v1 на одних входах ──────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.2`, `${ID}.js`, 'AItranslateVAFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.2 — сверка с 0.2 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	async function both({ files = ['clip.mp4'], langs = ['Russian'], source = 'auto', parts = [], link, mode = 'ok', speakers = 0, dropBg = false }) {
		const execObj = {
			targetPath: parts,
			sourceLang: source,
			translateLang: langs,
			numSpeakers: speakers,
			dropBackgroundAudio: dropBg,
			import: { inputFile: files.map((f) => `${IN}/${f}`), ...(link ? { targetPath: [link] } : {}) },
		};
		const rec1 = { http: [] };
		const old = harness.machineHost({ files: DISK, machine: { http: httpFake(rec1, mode) } });
		let out1 = null;
		let err1 = null;
		await fastTimers(async () => {
			try {
				out1 = await v1(structuredClone(execObj), description, old.pluginCtx);
			} catch (e) {
				err1 = e instanceof Error ? e.message : String(e);
			}
		});
		const rec2 = { http: [] };
		const r = await fastTimers(() =>
			harness.machineRun(t, { node: v2.node, run: v2.run, execObj: structuredClone(execObj), description, files: DISK, machine: { http: httpFake(rec2, mode) } }),
		);
		// Пути результатов в http/журнале — «<out>», случайная часть — ***.
		const norm = (rawOuts) => (v) => {
			if (typeof v === 'string') {
				let s = v;
				for (const o of rawOuts) if (typeof o === 'string' && o) s = s.split(o).join('<out>');
				return maskRandom(s);
			}
			if (Array.isArray(v)) return v.map(norm(rawOuts));
			if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(rawOuts)(x)]));
			return v;
		};
		const maskOut = (v) => (Array.isArray(v) ? v.map((s) => maskRandom(s)) : v);
		return {
			v1: { output: maskOut(out1), error: err1, http: norm(out1 ?? [])(rec1.http), log: norm(out1 ?? [])(old.calls.log), status: old.calls.statusbar },
			v2: { output: maskOut(r.output), error: r.error, http: norm(r.output ?? [])(rec2.http), log: norm(r.output ?? [])(r.calls.log), status: r.calls.statusbar },
		};
	}

	let compared = 0;
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.2: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};
	/** Пара с известным РАЗЛИЧИЕМ путей: выходы — по ожиданиям, остальное одинаково. */
	const checkDiff = async (name, opts, want1, want2) => {
		const r = await both(opts);
		expectEqual(`${where}: путь 0.2 ${name}`, r.v1.output, want1);
		expectEqual(`${where}: путь 0.3 ${name}`, r.v2.output, want2);
		expectEqual(`${where}: кроме пути ${name}`, { error: r.v2.error, http: r.v2.http, log: r.v2.log, status: r.v2.status }, { error: r.v1.error, http: r.v1.http, log: r.v1.log, status: r.v1.status });
		compared++;
	};

	const r1 = await check('видео → Russian по умолчанию', {});
	expectEqual(`${where}: опорный выход — суффикс _ru`, r1.v2.output, [`${WORK}/clip (***)_ru.mp4`]);
	expectEqual(`${where}: опорный submit`, r1.v2.http.find((c) => c[0] === 'upload')?.[2], [
		{ field: 'target_language', value: 'ru' },
		{ field: 'source_language', value: 'auto' },
		{ field: 'num_speakers', value: '0' },
		{ field: 'drop_background_audio', value: 'false' },
	]);
	expectEqual(`${where}: скачивание видео`, r1.v2.http.find((c) => c[0] === 'download')?.[1], `${BASE}/api/dubbing/download/7`);
	await check('два языка', { langs: ['Russian', 'English'] });
	await check('звук — mp3 и download-audio', { files: ['song.mp3'], parts: ['out', '$fileName'] });
	await check('исходный язык Russian', { source: 'Russian' });
	await check('спикеры и фоновый звук', { speakers: 2, dropBg: true });
	await check('только звук по ответу сервиса', { mode: 'audioOnly' });
	await check('путь: связь', { link: '/links/dir' });
	await check('неизвестный язык', { langs: ['Klingon'] });
	await check('без языков', { langs: [] });
	await check('сервис недоступен', { mode: 'down' });
	await check('submit 500 — три попытки', { mode: 'submit500' });
	await check('дубляж failed — три попытки', { mode: 'failed' });
	await check('пустой вход', { files: [] });
	// Сторонний токен — strict-ошибка у обеих линий (движок масок общий).
	await check('сторонний токен $nope — strict у обеих', { parts: ['$nope'] });

	// $ISO/$language: у собранной 0.2 они НЕ работали (strict ронял путь), 0.3 раскрывает
	// их через vars — восстановление заявленного поведения, а не паритет ошибки.
	{
		const r = await both({ parts: ['out', '$language', '$ISO', '$clearName'], langs: ['Russian', 'English'] });
		expectEqual(`${where}: $ISO/$language у 0.2 — strict-ошибка`, typeof r.v1.error === 'string' && r.v1.error.includes('$ISO'), true);
		expectEqual(`${where}: $ISO/$language у 0.3 — раскрыты, без суффикса`, r.v2.output, [
			`${WORK}/out/Russian/ru/clip.mp4`,
			`${WORK}/out/English/en/clip.mp4`,
		]);
		expectEqual(`${where}: $ISO/$language у 0.3 — по скачиванию на язык`, r.v2.http.filter((c) => c[0] === 'download').length, 2);
		notes.push(`${where}: отличие от 0.2 — $ISO/$language: 0.2 → ошибка «нераскрытые маски» (strict); 0.3 → out/Russian/ru/clip.mp4, out/English/en/clip.mp4 (vars)`);
	}

	// Пустой путь: 0.2 звал запасное имя «$fileName …» (вход), 0.3 — «$clearName …» (элемент).
	await checkDiff('пустой путь, другое имя входа', { files: ['other.mp4'] }, [`${WORK}/other (***)_ru.mp4`], [`${WORK}/clip (***)_ru.mp4`]);
	await checkDiff('пустой путь, звук', { files: ['song.mp3'] }, [`${WORK}/song (***)_ru.mp3`], [`${WORK}/clip (***)_ru.mp3`]);
	notes.push(`${where}: отличие от 0.2 — пустое «Куда сохранить»: база имени $clearName элемента вместо $fileName входа`);

	notes.push(`${where}: сверено с 0.2 — ${compared} пар (языки × вход видео/звук × сбои × strict у сторонних токенов), http/журнал/статус совпадают`);
}
