// music2signal 0.2 против 0.1 (move-plugins-to-v2, волна 2). Общая часть сверки огибающей —
// `signalCase` — здесь же; ей пользуется и scripts/plugin-cases/speech2signal.mjs.
//
// Что сверяется:
//   - kit/media/ffmpegFilter (экранирование пути в фильтре) и kit/media/sampleRate (частота из framecrc);
//   - upgrade 0.1 → 0.2;
//   - один и тот же граф на бандле 0.1 и на 0.2 целиком на машине (runPluginV2 + MachineContext) с одним
//     подменённым ffmpeg: он «пишет» вывод astats — у 0.1 в stdout (`ffmpeg.exec`), у 0.2 в файл из
//     `ametadata=print:file=<путь>` — и шапку framecrc (частоту) у 0.2. Совпадают: аргументы astats
//     (путь вывода приведён к `<OUT>`), окно в сэмплах, выходы, записанный JSON, журнал, строка статуса;
//   - тот же run.js на SiteContext сайта (файлы настоящие, во временной папке);
//   - отличия от 0.1 (шапка run.ts) — отдельными проверками и в notes.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';

/** Файлы входа: VideoFileInfo программы и огибающая, которую «снимет» astats (dBFS по окнам; null — тишина). */
function rmsProfile(kind) {
	const out = [];
	const push = (count, value) => {
		for (let i = 0; i < count; i++) out.push(typeof value === 'function' ? value(i) : value);
	};
	if (kind === 'music') {
		push(10, null); // тишина — onset после неё
		push(30, (i) => -30 + (i % 3) * 0.4);
		push(20, (i) => -30 + i * 0.8); // buildup
		push(20, -4); // drop
		push(20, null); // dropout
		push(20, (i) => -25 - (i % 4));
	} else {
		push(5, null);
		push(40, (i) => -28 + ((i * 7) % 11)); // речь с вариативностью
		push(15, null);
		push(40, (i) => -18 + ((i * 5) % 9));
	}
	return out;
}

const MEDIA = {
	[`${IN}/song.mp3`]: { info: { hasAudio: true, hasVideo: false, audioSampleRate: 48000, durationInSeconds: 12, fps: 0, width: 0, height: 0 }, rms: 'music' },
	[`${IN}/stem 2.wav`]: { info: { hasAudio: true, hasVideo: false, audioSampleRate: 44100, durationInSeconds: 10.03, fps: 0, width: 0, height: 0 }, rms: 'speech' },
	[`${IN}/novoice.mp4`]: { info: { hasAudio: false, hasVideo: true, durationInSeconds: 5, fps: 25, width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080 } },
	[`${IN}/quiet.wav`]: { info: { hasAudio: true, hasVideo: false, audioSampleRate: 22050, durationInSeconds: 1, fps: 0, width: 0, height: 0 }, rms: 'none' },
	[`${IN}/fail.wav`]: { info: { hasAudio: true, hasVideo: false, audioSampleRate: 44100, durationInSeconds: 3, fps: 0, width: 0, height: 0 }, fail: true },
};
const INPUTS = [`${IN}/song.mp3`, `${IN}/stem 2.wav`, `${IN}/novoice.mp4`, `${IN}/broken.wav`, `${IN}/quiet.wav`];

/** Вывод `ametadata=print` после `astats` — как у ffmpeg (кадр, pts, RMS по каналу и общий). */
function astatsText(file, n) {
	const media = MEDIA[file];
	const sr = media.info.audioSampleRate;
	if (media.rms === 'none') return '';
	const lines = [];
	rmsProfile(media.rms).forEach((v, i) => {
		const level = v === null ? '-inf' : v.toFixed(6);
		lines.push(`frame:${i}    pts:${i * n}       pts_time:${+((i * n) / sr).toFixed(6)}`);
		lines.push(`lavfi.astats.1.DC_offset=0.000002`, `lavfi.astats.1.RMS_level=${level}`, `lavfi.astats.Overall.RMS_level=${level}`);
	});
	return lines.join('\n') + '\n';
}

/** Снять экранирование пути фильтра (два уровня — kit/media/ffmpegFilter). */
const unescapeFilter = (s) => s.replace(/\\(.)/g, '$1').replace(/\\(.)/g, '$1');
/** Путь вывода метаданных в аргументах → общий вид: у 0.1 `file=-`, у 0.2 — файл временной папки. */
const sameOut = (args) => args.map((a) => (typeof a === 'string' ? a.replace(/print:file=.*$/, 'print:file=<OUT>') : a));
const windowOf = (args) => Number(String(args.find((a) => String(a).startsWith('asetnsamples=')) ?? '').match(/n=(\d+)/)?.[1]);
const isRateProbe = (args) => args.includes('framecrc');

/**
 * Подменённый ffmpeg программы с памятью вызовов. `exec` — для 0.1 (stdout), `run` — для 0.2
 * (пишет вывод фильтра и framecrc в `store`, откуда их читает подменённая fs). Ненулевой код у
 * `run` — ошибка, как у хозяина программы.
 */
function fakeFfmpeg() {
	const rec = { getInfo: [], exec: [], status: [], run: [], text: [] };
	const store = new Map();
	const input = (args) => args[args.indexOf('-i') + 1];
	const ffmpeg = {
		getInfo: async (p) => {
			rec.getInfo.push(p);
			if (!MEDIA[p]) throw new Error(`No video/audio streams found in file: ${p}`);
			return MEDIA[p].info;
		},
		exec: async (args, opts = {}) => {
			rec.exec.push(args);
			rec.status.push(opts.statusText ?? '');
			const file = input(args);
			if (MEDIA[file]?.fail) return { exit_code: 1, stdout: '', stderr: 'Invalid data found when processing input', killed: false };
			return { exit_code: 0, stdout: astatsText(file, windowOf(args)), stderr: '', killed: false };
		},
		run: async (arg) => {
			const args = arg.command;
			rec.run.push(args);
			if (!isRateProbe(args)) rec.text.push(arg.text ?? '');
			const file = input(args);
			if (MEDIA[file]?.fail && !isRateProbe(args)) throw new Error('ffmpeg exited with code 1\nInvalid data found when processing input');
			if (isRateProbe(args)) {
				const sr = MEDIA[file].info.audioSampleRate;
				store.set(args[args.length - 1], `#software: Lavf61.7.100\n#tb 0: 1/${sr}\n#media_type 0: audio\n#codec_id 0: pcm_s16le\n#sample_rate 0: ${sr}\n`);
			} else {
				const af = args[args.indexOf('-af') + 1];
				store.set(unescapeFilter(af.match(/print:file=(.*)$/)[1]), astatsText(file, windowOf(args)));
			}
			return { exit_code: 0, stdout: '', stderr: '', killed: false };
		},
	};
	const read = async (p) => {
		if (!store.has(p)) throw new Error(`нет файла ${p}`);
		return store.get(p);
	};
	return { ffmpeg, rec, read };
}

/**
 * Сверка плагина огибающей. spec: { id, exportName, defaults, cases: [{ name, settings, links?, inputs? }],
 * upgrades: [[params, fromLine, ждём]], suffix, pick(json) → чем проверить, что сигнал не пустой }.
 */
export async function signalCase(t, spec) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { id } = spec;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', id, 'plugin.json'), 'utf8'));
	const where = `${id} ${LINE}`;
	const v2 = await harness.loadV2(t, id, LINE);
	if (!v2) return fail(where, `нет сборки ${id}@${LINE} — npm run plug:build ${id}`);
	const mask = (p) => harness.maskRandom(p);
	const maskList = (list) => (Array.isArray(list) ? list.map(mask) : list);

	expectEqual(`${where}: hosts`, v2.node.hosts, ['machine', 'site']);
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else for (const [params, from, want] of spec.upgrades) expectEqual(`${where}: upgrade ${JSON.stringify(params)} с ${from}`, v2.upgrade(params, from), want);

	// ── 0.2 против 0.1 на машине ─────────────────────────────────────────────
	const v1 = await harness.loadV1(t, `${id}@0.1`, `${id}.js`, spec.exportName);
	let machineJson = null;
	if (!v1) notes.push(`${where}: нет distr-plugins/${id}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
	else {
		let compared = 0;
		let signals = 0;
		for (const c of spec.cases) {
			const label = `${where} ↔ 0.1: ${c.name}`;
			const settings = { targetPath: [], ...spec.defaults, ...c.settings };
			const imports = { inputFile: c.inputs ?? INPUTS, ...c.links };

			const old = fakeFfmpeg();
			const host = harness.machineHost({ machine: { ffmpeg: old.ffmpeg } });
			let want;
			try {
				want = await v1({ id: 'n1', ...settings, import: imports }, harness.machineDescription(), host.pluginCtx);
			} catch (e) {
				want = `ошибка: ${e.message}`;
			}

			const neu = fakeFfmpeg();
			const execObj = { id: 'n1', ...v2.upgrade(settings, '0.1'), import: imports };
			const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj, machine: { ffmpeg: neu.ffmpeg }, fs: { read: neu.read } });

			// Пустое «Куда сохранить»: у 0.2 в запасном имени есть случайная часть, у 0.1 — нет.
			const fallback = (p) => (c.fallbackName ? String(p).replace(`(${spec.suffix})`, `(${spec.suffix} ***)`) : p);
			const astats = neu.rec.run.filter((a) => !isRateProbe(a));
			expectEqual(`${label}: без ошибок`, got.error, null);
			expectEqual(`${label}: выходы`, maskList(got.output), Array.isArray(want) ? want.map((p) => mask(fallback(p))) : want);
			expectEqual(`${label}: ffmpeg astats`, astats.map(sameOut), old.rec.exec.map(sameOut));
			expectEqual(`${label}: окно в сэмплах`, astats.map(windowOf), old.rec.exec.map(windowOf));
			expectEqual(`${label}: проход частоты на каждый файл со звуком`, neu.rec.run.filter(isRateProbe).length, old.rec.exec.length);
			const written = (list, files) => (Array.isArray(list) ? list.map((p) => files.get(p) ?? p) : list);
			const json = written(got.output, got.files);
			expectEqual(`${label}: сигнальный JSON`, json, written(want, host.files));
			// Подпись ffmpeg (statusText у 0.1) — та же; она же в строке статуса через progress.
			expectEqual(`${label}: подпись ffmpeg`, neu.rec.text, old.rec.status);
			expectEqual(`${label}: строка статуса`, got.calls.statusbar, old.rec.status);
			// Ошибка ffmpeg у 0.2 — одной строкой (отличие от 0.1, проверено ниже).
			const sameLog = (log, v1Log) =>
				log.filter(([, x]) => !x.includes('ffmpeg exit') && !x.includes('ffmpeg fail')).map(([l, x]) => [l, mask(v1Log ? fallback(x) : x)]);
			expectEqual(`${label}: журнал`, sameLog(got.calls.log, false), sameLog(host.calls.log, true));
			compared++;
			for (const j of Array.isArray(json) ? json : []) {
				try {
					if (spec.pick(JSON.parse(j))) signals++;
				} catch {
					// не JSON — сравнение выше уже упало бы
				}
				machineJson ??= j;
			}
		}
		if (signals < spec.cases.length) fail(where, `сверка с 0.1 почти без сигналов (${signals}) — случай ничего не проверяет`);
		notes.push(`${where}: сверено с 0.1 — ${compared} графов по ${INPUTS.length} входов (звук 48 и 44,1 кГц, без звука, битый, пустая огибающая), сигналов: ${signals}`);
	}

	// ── Отличия от 0.1 (шапка run.ts) ────────────────────────────────────────
	{
		const label = `${where}: ошибка ffmpeg`;
		const old = fakeFfmpeg();
		const host = harness.machineHost({ machine: { ffmpeg: old.ffmpeg } });
		await v1?.({ id: 'n1', targetPath: [], ...spec.defaults, import: { inputFile: [`${IN}/fail.wav`] } }, harness.machineDescription(), host.pluginCtx);
		const neu = fakeFfmpeg();
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { id: 'n1', import: { inputFile: [`${IN}/fail.wav`] } }, machine: { ffmpeg: neu.ffmpeg }, fs: { read: neu.read } });
		const tag = `[${id}]`;
		expectEqual(`${label}: 0.2 пропускает файл`, [got.error, got.output], [null, []]);
		expectEqual(`${label}: 0.2 — одной строкой`, got.calls.log, [['error', `${tag} ffmpeg fail: ffmpeg exited with code 1\nInvalid data found when processing input`]]);
		if (v1) {
			expectEqual(`${label}: у 0.1`, host.calls.log, [['error', `${tag} ffmpeg exit 1:\nInvalid data found when processing input`]]);
			notes.push(`${where}: отличие от 0.1 — ошибка ffmpeg в журнале «ffmpeg fail: ffmpeg exited with code N…», у 0.1 — «ffmpeg exit N:…»`);
		}
	}
	notes.push(`${where}: отличие от 0.1 — пустое «Куда сохранить»: «<имя> (${spec.suffix} XXX).json» (у 0.1 без случайной части); перед astats — проход ffmpeg framecrc за частотой (в MediaInfo её нет)`);

	// ── Тот же run.js на SiteContext сайта ───────────────────────────────────
	{
		const label = `${where}: сайт`;
		const song = `${IN}/song.mp3`;
		const media = (p) => {
			const m = MEDIA[p];
			if (!m) throw new Error(`нет сведений о ${p}`);
			return { hasVideo: m.info.hasVideo, hasAudio: m.info.hasAudio, width: m.info.width, height: m.info.height, durationSec: m.info.durationInSeconds, fps: m.info.fps };
		};
		// Вывод подменённого ffmpeg — в настоящие файлы временной папки сайта (их читает ctx.files).
		const fake = fakeFfmpeg();
		const { ctx, calls, dir } = await harness.siteCtx(t, {
			probe: async (p) => media(p),
			run: async (args) => {
				await fake.ffmpeg.run({ command: args });
				const out = isRateProbe(args) ? args[args.length - 1] : unescapeFilter(args[args.indexOf('-af') + 1].match(/print:file=(.*)$/)[1]);
				await fs.writeFile(out, await fake.read(out));
			},
		});
		const out = await v2.run({ inputs: { inputFile: [song] }, params: { ...spec.defaults } }, ctx);
		const file = path.join(dir, `song (${spec.suffix}).json`);
		expectEqual(`${label}: выход — файл во временной папке`, out, { signal: [file] });
		const args = calls.ffmpeg.find((a) => !isRateProbe(a)) ?? [];
		const af = args[args.indexOf('-af') + 1] ?? '';
		expectEqual(`${label}: вывод astats — файл временной папки`, unescapeFilter(af.match(/print:file=(.*)$/)?.[1] ?? '').startsWith(dir), true);
		expectEqual(`${label}: окно в сэмплах по частоте из framecrc`, windowOf(args), Math.round((48000 * (spec.defaults.windowMs ?? 100)) / 1000));
		const siteJson = await fs.readFile(file, 'utf8').catch(() => null);
		if (machineJson !== null) expectEqual(`${label}: тот же JSON, что на машине`, siteJson, machineJson);
		else expectEqual(`${label}: JSON записан`, typeof siteJson, 'string');
		expectEqual(`${label}: progress`, calls.progress, ['song.mp3']);

		const { ctx: ctx2 } = await harness.siteCtx(t, { probe: async (p) => media(p), run: async () => {} });
		expectEqual(`${label}: пустой вход`, await v2.run({ inputs: {}, params: {} }, ctx2), { signal: [] });
	}
}

export default async function music2signalCase(t) {
	const { loadTs, expectEqual } = t;

	// ── kit/media: экранирование пути в фильтре и частота из framecrc ─────────
	{
		const where = 'kit/media/ffmpegFilter';
		const { escapeFilterPath } = await loadTs('kit/media/ffmpegFilter.ts', 'kit-ffmpegFilter');
		// Как было у src/Utils/titleAss: путь без особых символов не меняется.
		expectEqual(`${where}: POSIX`, escapeFilterPath('/tmp/ffw-plugins/processing/music2signal-n1-aB_3-x/astats-1.txt'), '/tmp/ffw-plugins/processing/music2signal-n1-aB_3-x/astats-1.txt');
		expectEqual(`${where}: диск Windows`, escapeFilterPath('C:\\Users\\Me\\AppData\\Local\\Temp\\a.txt'), 'C\\\\:/Users/Me/AppData/Local/Temp/a.txt');
		// Апостроф, запятая, точка с запятой, скобки — два уровня (проверено живым ffmpeg 7.1).
		expectEqual(`${where}: особые символы`, escapeFilterPath("/t/it's, [x];y/a:1.txt"), "/t/it\\\\\\'s\\, \\[x\\]\\;y/a\\\\:1.txt");
		expectEqual(`${where}: обратно`, unescapeFilter(escapeFilterPath("/t/it's, [x];y/a:1.txt")), "/t/it's, [x];y/a:1.txt");
		const { escapeFilterPath: old } = await loadTs('src/Utils/titleAss/buildAss.ts', 'titleAss-buildAss');
		expectEqual(`${where}: переэкспорт в src/Utils/titleAss`, old('C:\\a\\b.ass'), escapeFilterPath('C:\\a\\b.ass'));
	}
	{
		const where = 'kit/media/sampleRate';
		const { sampleRateFromFramecrc, sampleRateProbeArgs } = await loadTs('kit/media/sampleRate.ts', 'kit-sampleRate');
		expectEqual(`${where}: #sample_rate`, sampleRateFromFramecrc('#software: Lavf61\n#tb 0: 1/48000\n#media_type 0: audio\n#sample_rate 0: 48000\n0, 0, 0, 47, 94, 0x1\n'), 48000);
		expectEqual(`${where}: только #tb`, sampleRateFromFramecrc('#tb 0: 1/22050\n'), 22050);
		expectEqual(`${where}: нет шапки`, sampleRateFromFramecrc('Stream map matches no streams'), null);
		expectEqual(`${where}: аргументы`, sampleRateProbeArgs('/a b.wav', '/t/r.txt'), ['-hide_banner', '-v', 'error', '-i', '/a b.wav', '-map', '0:a:0', '-frames:a', '1', '-f', 'framecrc', '-y', '/t/r.txt']);
	}

	await signalCase(t, {
		id: ID,
		exportName: 'music2signalFunc',
		suffix: 'music2signal',
		defaults: { windowMs: 100, saveToFile: true },
		pick: (json) => json.events?.length > 0 && json.present?.length > 0,
		upgrades: [
			[{ windowMs: 200, saveToFile: false, targetPath: ['$clearName'] }, '0.1', { windowMs: 200, saveToFile: false, targetPath: ['$clearName'] }],
			[{ windowMs: '150', saveToFile: 'false' }, '0.1', { windowMs: 150, saveToFile: false }],
			[{ saveToFile: 'true' }, '0.1', { saveToFile: true }],
			[{ windowMs: '150' }, '0.2', { windowMs: '150' }],
		],
		cases: [
			{ name: 'по умолчанию, запасное имя', settings: {}, fallbackName: true },
			{ name: 'окно 250, маска имени', settings: { windowMs: 250, targetPath: ['$clearName'] } },
			{ name: 'строкой, без файла', settings: { saveToFile: false } },
			{ name: 'галочка строкой «false»', settings: { saveToFile: 'false', windowMs: '120' } },
			{ name: 'окно вне границ — 100, своя папка', settings: { windowMs: 7, targetPath: ['OUT', '$clearName (sig)'] } },
			{ name: 'путь со связи', settings: { targetPath: ['$clearName'] }, links: { targetPath: ['/out'] } },
			{ name: 'один вход — без номера', settings: { targetPath: ['$clearName'] }, inputs: [`${IN}/song.mp3`] },
		],
	});
}
