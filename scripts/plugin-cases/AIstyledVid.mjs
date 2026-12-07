// AIstyledVid 0.3 против 0.2 (openspec/changes/move-plugins-to-v2, волна 5, задача 10.2).
//
// Нода только машинная: v1 — бандл distr-plugins/AIstyledVid@0.2 на harness.machineHost,
// v2 — шаг целиком (harness.machineRun). Подменены http (upload/статус/скачивание — вызовы
// записываются), ffmpeg.getInfo/probe (один набор сведений, с поворотом), таймеры опроса —
// мгновенные (локальный fastTimers). Сверяются выходы, http-последовательность (разрешение
// и video_length в config_overrides — тоже), журнал, статус и ошибки.
//
// Отличие 0.3 (шапка run.ts): длительность со связи учитывается (0.2 читал только своё
// поле) — отдельная проверка с разными ожиданиями для линий. Статус 0.3 — без перевода
// строки (нормализуется). Результат всегда «AI_<имя исходника>», случайных имён нет.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';
const BASE = 'https://api.video-transformer.tsp.ai';

const MEDIA = {
	[`${IN}/clip.mp4`]: { hasVideo: true, hasAudio: true, width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080, durationInSeconds: 5, fps: 25 },
	[`${IN}/phone.mp4`]: { hasVideo: true, hasAudio: true, width: 1920, height: 1080, displayWidth: 1080, displayHeight: 1920, rotation: 90, durationInSeconds: 4, fps: 30 },
	[`${IN}/square.mp4`]: { hasVideo: true, hasAudio: false, width: 1000, height: 1000, displayWidth: 1000, displayHeight: 1000, durationInSeconds: 3, fps: 25 },
};
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`нет сведений о ${p}`);
	return MEDIA[p];
};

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
			if (url.endsWith('/status')) {
				if (mode === 'failed') return { status: 200, ok: true, body: JSON.stringify({ status: 'failed', error: 'bad' }) };
				return { status: 200, ok: true, body: JSON.stringify({ status: 'finish', result: ['https://cdn.local/out_2026-12-03-10h00m00s.mp4'] }) };
			}
			return { status: 404, ok: false, body: '' };
		},
		upload: async (url, opts = {}) => {
			rec.http.push(['upload', url, opts.fields ?? [], (opts.files ?? []).map((f) => f.path)]);
			if (mode === 'upload500') return { status: 500, ok: false, body: 'boom' };
			return { status: 200, ok: true, body: JSON.stringify({ job_id: 'j1' }) };
		},
		download: async (url, dest) => {
			rec.http.push(['download', url, dest]);
			return 1;
		},
	};
}

/** video_length из записанного config_overrides. */
const lengthOf = (v) => JSON.parse(v.http.find((c) => c[0] === 'upload')?.[2]?.find((f) => f.field === 'config_overrides')?.value ?? '{}').video_length;
const resolutionOf = (v) => JSON.parse(v.http.find((c) => c[0] === 'upload')?.[2]?.find((f) => f.field === 'config_overrides')?.value ?? '{}').resolution;

export default async function styledCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.2 → 0.3 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.2'), { targetPath: [], modelName: 'default_video_generation_config', finalDuration: 0 });
		expectEqual(`${where}: upgrade таймкода строкой`, v2.upgrade({ finalDuration: '00:01:30' }, '0.2').finalDuration, 90);
		expectEqual(`${where}: upgrade значений`, v2.upgrade({ targetPath: ['a'], modelName: 'Default_light_test', finalDuration: 12 }, '0.2'), {
			targetPath: ['a'],
			modelName: 'Default_light_test',
			finalDuration: 12,
		});
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ finalDuration: 5 }, '0.3'), { finalDuration: 5 });
	}

	// ── 2. Нода в NODE_WIN ──────────────────────────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: id как у 0.2`, ui.data.properties.map((p) => p.id), ['inputFile', 'targetPath', 'modelName', 'finalDuration']);
	expectEqual(`${where}: длительность — со связью`, [props.get('finalDuration')?.isInput, props.get('finalDuration')?.acceptedTypes], [true, ['timecode', 'string', 'video', 'audio']]);
	expectEqual(`${where}: выход — видео, как 0.2`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'video']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	// ── 3. v2 против v1 на одних входах ──────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.2`, `${ID}.js`, 'AIstyledVidFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.2 — сверка с 0.2 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	async function both({ files, link, durationLink, mode = 'ok', ...fields }) {
		const exec = {
			targetPath: [],
			modelName: 'default_video_generation_config',
			finalDuration: 0,
			...fields,
			import: {
				inputFile: files.map((f) => `${IN}/${f}`),
				...(link ? { targetPath: [link] } : {}),
				...(durationLink ? { finalDuration: durationLink } : {}),
			},
		};
		const rec1 = { http: [] };
		const old = harness.machineHost({ probe, machine: { http: httpFake(rec1, mode) } });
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
			harness.machineRun(t, { node: v2.node, run: v2.run, execObj: structuredClone(exec), description, probe, machine: { http: httpFake(rec2, mode) } }),
		);
		return {
			v1: { output: out1, error: err1, http: rec1.http, log: old.calls.log, status: old.calls.statusbar.map((s) => s.replace('[AIstyledVid]\n ', '[AIstyledVid] ')) },
			v2: { output: r.output, error: r.error, http: rec2.http, log: r.calls.log, status: r.calls.statusbar },
		};
	}

	let compared = 0;
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.2: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};

	const r1 = await check('горизонтальное по умолчанию', { files: ['clip.mp4'] });
	expectEqual(`${where}: опорный выход — AI_<имя>`, r1.v2.output, [`${WORK}/AI_clip.mp4`]);
	expectEqual(`${where}: разрешение и кадры`, [resolutionOf(r1.v2), lengthOf(r1.v2)], ['832x480', 81]);
	expectEqual(`${where}: вертикаль с поворотом`, resolutionOf((await check('вертикальное', { files: ['phone.mp4'] })).v2), '480x832');
	expectEqual(`${where}: квадрат`, resolutionOf((await check('квадрат', { files: ['square.mp4'] })).v2), '512x512');
	await check('своя длительность', { files: ['clip.mp4'], finalDuration: 10 });
	await check('путь: части', { files: ['clip.mp4'], targetPath: ['out', '$clearName'] });
	await check('путь: связь', { files: ['clip.mp4'], link: '/links/dir' });
	await check('сервис недоступен', { files: ['clip.mp4'], mode: 'down' });
	await check('upload 500 — три попытки', { files: ['clip.mp4'], mode: 'upload500' });
	await check('задача failed — три попытки', { files: ['clip.mp4'], mode: 'failed' });
	await check('пустой вход', { files: [] });

	// Длительность со связи: 0.2 её не видел (читал только своё поле), 0.3 учитывает.
	{
		const r = await both({ files: ['clip.mp4'], durationLink: [10] });
		expectEqual(`${where}: длительность со связи — выходы одинаковые`, r.v2.output, r.v1.output);
		expectEqual(`${where}: длительность со связи 0.2 — из файла`, lengthOf(r.v1), 81);
		expectEqual(`${where}: длительность со связи 0.3 — 10 с`, lengthOf(r.v2), 161);
		const rs = await both({ files: ['clip.mp4'], durationLink: ['00:00:10'] });
		expectEqual(`${where}: таймкод строкой со связи 0.3 — 10 с`, lengthOf(rs.v2), 161);
		notes.push(`${where}: отличие от 0.2 — длительность со связи: 0.2 → из файла (81 кадр), 0.3 → 10 с (161 кадр); строка «00:00:10» тоже разбирается`);
	}

	notes.push(`${where}: сверено с 0.2 — ${compared} пар (форма кадра × длительность × пути × сбои сервиса), http/журнал совпадают`);
}
