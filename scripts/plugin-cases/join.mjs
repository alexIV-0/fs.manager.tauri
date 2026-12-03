// join 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 2, задача 5.2).
//
// Нода только машинная, поэтому всё — на машине: v1 — бандл distr-plugins/join@0.1 на
// подменённом ctx программы (harness.machineHost), v2 — шаг целиком (harness.machineRun:
// runPluginV2 + MachineContext + движок масок). Сервисы программы у обоих одинаковые:
// ffmpeg.getInfo (полный VideoFileInfo), ffmpeg без запуска, fs в памяти (входы на «диске»,
// запись списка concat — в памяти случая). Сверяются аргументы ffmpeg, выходы, текст списка
// concat, журнал, строка статуса и запросы сведений о файлах; пути результата — через
// harness.maskRandom, временные файлы — к общему виду `<tmp>/<имя>_conv<расш>` и
// `<tmp>/_concat_list.txt` (0.1 клал их рядом с результатом со случайной частью, 0.2 — в
// ctx.tmp).
//
// Входы: совместимые файлы (склейка копированием), разные fps / размер / звук (приведение к
// эталону), одинаковый и смешанный поворот, звук mp3 и wav, один файл, неподходящий и
// отсутствующий файл. Длительность 0 и ненулевая (из графа и со связи), переход 0 / 0.5 / 1,
// порядок по порядку и случайный (Math.random подменён одной последовательностью для обеих
// линий), маски пути: пусто, части, связь, части со связью.
//
// Отличия от 0.1 (шапка plugins-dev/join/run.ts) — отдельными проверками с ожиданием для
// каждой линии, и названы в notes.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';

/** Полный VideoFileInfo программы (то, что отдаёт ffmpeg.getInfo). */
function videoInfo(o) {
	const swapped = Math.abs(o.rotation ?? 0) % 180 === 90;
	return { durationInTimcode: '', rotation: 0, hasVideo: true, ...o, displayWidth: swapped ? o.height : o.width, displayHeight: swapped ? o.width : o.height };
}
const HD = {
	codec_name: 'h264',
	pix_fmt: 'yuv420p',
	fps: 25,
	avg_frame_rate: '25/1',
	r_frame_rate: '25/1',
	time_base: '1/12800',
	width: 1920,
	height: 1080,
	sar: '1:1',
	color_range: 'tv',
	color_space: 'bt709',
	color_primaries: 'bt709',
	color_transfer: 'bt709',
	hasAudio: true,
	audioCodec: 'aac',
	audioSampleRate: 48000,
	audioChannels: 2,
	audioChannelLayout: 'stereo',
	audioBitrate: 128000,
};
const AUDIO = { codec_name: '', width: 0, height: 0, fps: 0, hasVideo: false, hasAudio: true, audioCodec: 'mp3', audioSampleRate: 44100, audioChannels: 2, audioChannelLayout: 'stereo', audioBitrate: 320000 };

const MEDIA = {
	[`${IN}/a.mp4`]: videoInfo({ ...HD, durationInSeconds: 5 }),
	[`${IN}/b.mp4`]: videoInfo({ ...HD, durationInSeconds: 3 }),
	[`${IN}/c.mp4`]: videoInfo({ ...HD, durationInSeconds: 4.2 }),
	[`${IN}/d.mov`]: videoInfo({ ...HD, fps: 30, avg_frame_rate: '30/1', r_frame_rate: '30/1', time_base: '1/15360', width: 1280, height: 720, audioBitrate: 192000, durationInSeconds: 6 }),
	[`${IN}/e.mp4`]: videoInfo({ ...HD, hasAudio: false, audioCodec: undefined, audioSampleRate: undefined, audioChannels: undefined, audioChannelLayout: undefined, audioBitrate: undefined, durationInSeconds: 2 }),
	[`${IN}/f.mkv`]: videoInfo({ ...HD, codec_name: 'hevc', pix_fmt: 'yuv420p10le', sar: undefined, color_range: undefined, color_space: undefined, color_primaries: undefined, color_transfer: undefined, audioCodec: 'opus', durationInSeconds: 4 }),
	[`${IN}/phone.mp4`]: videoInfo({ ...HD, rotation: 90, fps: 29.97, avg_frame_rate: '30000/1001', r_frame_rate: '30000/1001', time_base: '1/30000', durationInSeconds: 4 }),
	[`${IN}/phone2.mp4`]: videoInfo({ ...HD, rotation: -270, fps: 29.97, avg_frame_rate: '30000/1001', r_frame_rate: '30000/1001', time_base: '1/30000', durationInSeconds: 3.5 }),
	[`${IN}/s1.mp3`]: videoInfo({ ...AUDIO, durationInSeconds: 10 }),
	[`${IN}/s2.mp3`]: videoInfo({ ...AUDIO, durationInSeconds: 7.5 }),
	[`${IN}/s3.wav`]: videoInfo({ ...AUDIO, audioCodec: 'pcm_s16le', audioSampleRate: 48000, audioChannels: 1, audioChannelLayout: 'mono', durationInSeconds: 4 }),
	[`${IN}/it's.mp4`]: videoInfo({ ...HD, durationInSeconds: 2.5 }),
};
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`No video/audio streams found in file: ${p}`);
	return MEDIA[p];
};
/** Что лежит на «диске»: все медиа и один текстовый файл. `missing.mp4` нет. */
const DISK = Object.fromEntries([...Object.keys(MEDIA), `${IN}/notes.txt`].map((p) => [p, '']));

/** Временные файлы к общему виду: папка — `<tmp>`, случайная часть и номер — убраны. */
function tmpForm(s) {
	return typeof s === 'string'
		? s.replace(/[^'\n]*\/([^/'\n]+)_conv_[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)/g, '<tmp>/$1_conv$2').replace(/[^'\n]*\/_concat_list[A-Za-z0-9_-]*\.txt/g, '<tmp>/_concat_list.txt')
		: s;
}

/** Строка статуса 0.1 в виде 0.2: тег — id плагина, одной строкой. */
const statusOfV1 = (s) => s.replace('[join VA] ', `[${ID}] `).replace(/\n/g, ' ');

/** Повторяемая «случайность»: одна и та же последовательность Math.random для обеих линий. */
function seeded(seed) {
	let s = seed >>> 0;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 4294967296;
	};
}
async function withRandom(seed, fn) {
	const real = Math.random;
	Math.random = seeded(seed);
	try {
		return await fn();
	} finally {
		Math.random = real;
	}
}

export default async function joinCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	/** Путь или текст к общему виду: временные файлы — `<tmp>/…`, случайная часть имени — `***`. */
	const norm = (s) => harness.maskRandom(tmpForm(s));
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.1 → 0.2 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(
			`${where}: upgrade как есть`,
			v2.upgrade({ targetPath: ['out', '$clearName'], joinType: 'Random', finalTimecode: 30, autoFade: 0.5 }, '0.1'),
			{ targetPath: ['out', '$clearName'], joinType: 'Random', finalTimecode: 30, autoFade: 0.5 },
		);
		expectEqual(
			`${where}: upgrade значений к видам полей`,
			v2.upgrade({ targetPath: '$clearName', joinType: ['Random'], finalTimecode: '00:01:30', autoFade: '1.5' }, '0.1'),
			{ targetPath: ['$clearName'], joinType: 'Random', finalTimecode: 90, autoFade: 1.5 },
		);
		expectEqual(`${where}: upgrade незнакомого`, v2.upgrade({ joinType: 'Shuffle', finalTimecode: -1, autoFade: 99 }, '0.1'), {
			joinType: 'Sequentially',
			finalTimecode: 0,
			autoFade: 10,
			targetPath: [],
		});
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { targetPath: [], joinType: 'Sequentially', finalTimecode: 0, autoFade: 0 });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ joinType: 'x' }, '0.2'), { joinType: 'x' });
	}

	// ── 2. Описание: id входа и полей — как у 0.1 ────────────────────────────
	expectEqual(
		`${where}: id как у 0.1`,
		[...v2.node.inputs.map((p) => p.id), ...v2.node.fields.map((f) => f.id)],
		['inputFile', 'targetPath', 'joinType', 'finalTimecode', 'autoFade'],
	);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `joinFileFunc`);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	/** Один шаг обеими линиями на одном execObj (id свойств у линий общие). */
	async function both(execObj, seed = 7) {
		const w1 = [];
		const old = harness.machineHost({ probe, files: DISK, fs: { write: async (p, text) => (w1.push([p, String(text)]), { success: true }) } });
		const want = await withRandom(seed, async () => {
			try {
				return (await v1(structuredClone(execObj), description, old.pluginCtx)).map(norm);
			} catch (e) {
				return `ошибка: ${e.message}`;
			}
		});
		const w2 = [];
		const r = await withRandom(seed, () =>
			harness.machineRun(t, { node: v2.node, run: v2.run, execObj: structuredClone(execObj), probe, files: DISK, fs: { write: async (p, text) => (w2.push([p, String(text)]), { success: true }) } }),
		);
		const got = r.error ? `ошибка: ${r.error}` : r.output.map(norm);
		return {
			raw: { v1: old.calls, v2: r.calls },
			v1: {
				output: want,
				ffmpeg: old.calls.ffmpeg.map((a) => a.map(norm)),
				written: w1.map(([p, s]) => [norm(p), norm(s)]),
				log: old.calls.log.map(([l, s]) => [l, norm(s)]),
				status: old.calls.statusbar.map((s) => norm(statusOfV1(s))),
				getInfo: old.calls.getInfo,
			},
			v2: {
				output: got,
				ffmpeg: r.calls.ffmpeg.map((a) => a.map(norm)),
				written: w2.map(([p, s]) => [norm(p), norm(s)]),
				log: r.calls.log.map(([l, s]) => [l, norm(s)]),
				status: r.calls.statusbar.map((s) => norm(s)),
				getInfo: r.calls.getInfo,
			},
		};
	}
	const step = ({ files, link, timecodeLink, ...fields }) => ({
		id: 'n1',
		targetPath: [],
		...fields,
		import: { inputFile: files.map((f) => (f.startsWith('/') ? f : `${IN}/${f}`)), ...(link ? { targetPath: [].concat(link) } : {}), ...(timecodeLink ? { finalTimecode: timecodeLink } : {}) },
	});

	// ── 3. v2 против v1 ─────────────────────────────────────────────────────
	const sets = [
		['a.mp4', 'b.mp4', 'c.mp4'],
		['a.mp4', 'd.mov'],
		['a.mp4', 'b.mp4', 'd.mov'],
		['a.mp4', 'e.mp4'],
		['b.mp4', 'f.mkv', 'e.mp4', 'a.mp4'],
		['phone.mp4', 'phone2.mp4'],
		['a.mp4', 'phone.mp4', 'b.mp4'],
		['s1.mp3', 's2.mp3', 's3.wav'],
		['s1.mp3', 's2.mp3'],
		['a.mp4'],
		['a.mp4', 'notes.txt', 'missing.mp4', `it's.mp4`],
		['notes.txt', 'missing.mp4'],
		[],
	];
	const settings = [];
	for (const finalTimecode of [0, 12, 20.5]) {
		for (const autoFade of [0, 0.5, 1]) {
			for (const joinType of ['Sequentially', 'Random']) settings.push({ finalTimecode, autoFade, joinType });
		}
	}
	let compared = 0;
	let rendered = 0;
	const check = async (name, execObj, seed) => {
		const r = await both(execObj, seed);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
		if (r.v1.ffmpeg.length > 0) rendered++;
		return r;
	};
	for (const files of sets) {
		for (const s of settings) await check(JSON.stringify({ files, ...s }), step({ files, ...s }));
	}
	// Случайный порядок на других «случайностях» — порядок тот же, что у 0.1.
	const orders = new Set();
	for (const seed of [1, 2, 3, 4, 5]) {
		const r = await check(`случайный порядок, seed ${seed}`, step({ files: ['a.mp4', 'b.mp4', 'c.mp4', 'd.mov', 'e.mp4'], joinType: 'Random' }), seed);
		orders.add(r.v2.getInfo.length ? JSON.stringify(r.v2.written) : '');
	}
	// Иначе сверка «случайного» порядка ничего не проверяла бы.
	expectEqual(`${where}: случайный порядок действительно разный`, orders.size > 1, true);
	// Маски пути, длительность со связи, пустые настройки.
	for (const [name, o] of Object.entries({
		'путь: части': { files: ['a.mp4', 'b.mp4'], targetPath: ['out', '$clearName'] },
		'путь: связь': { files: ['a.mp4', 'b.mp4'], link: '/links/dir' },
		'путь: части со связью': { files: ['s1.mp3', 's2.mp3'], targetPath: ['$mainFolderName', '$clearName joined'], link: '/links/dir' },
		'длительность со связи': { files: ['a.mp4', 'd.mov'], finalTimecode: 0, timecodeLink: [14] },
		'длительность со связи 0': { files: ['a.mp4', 'b.mp4'], finalTimecode: 20, timecodeLink: [0] },
		'без настроек': { files: ['a.mp4', 'b.mp4'], targetPath: undefined },
	})) {
		await check(name, step(o));
	}
	// Опорные значения — чтобы сверка не прошла на двух одинаково пустых прогонах.
	{
		const r = await both(step({ files: ['a.mp4', 'd.mov'] }));
		const out = `${WORK}/clip (join ***).mp4`;
		expectEqual(`${where}: опорный выход`, r.v2.output, [out]);
		expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg, [
			[
				'-y', '-noautorotate', '-i', `${IN}/a.mp4`, '-c:v', 'h264', '-pix_fmt', 'yuv420p',
				'-vf', 'fps=30,settb=1/30,setpts=N/(30*TB),scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1:1',
				'-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-video_track_timescale', '15360',
				'-c:a', 'aac', '-b:a', '192000', '-ac', '2', '-ar', '48000', '-movflags', '+faststart', '<tmp>/a_conv.mp4',
			],
			['-y', '-f', 'concat', '-safe', '0', '-i', '<tmp>/_concat_list.txt', '-c:v', 'copy', '-c:a', 'copy', out],
		]);
		expectEqual(`${where}: опорный список concat`, r.v2.written, [['<tmp>/_concat_list.txt', `file '<tmp>/a_conv.mp4'\nfile '${IN}/d.mov'`]]);
		expectEqual(`${where}: опорная строка статуса`, r.v2.status, [
			`Main / Proj: [${ID}] collecting info...`,
			`Main / Proj: [${ID}] analyze a.mp4`,
			`Main / Proj: [${ID}] analyze d.mov`,
			`Main / Proj: [${ID}] 1/2 a.mp4`,
			`Main / Proj: [${ID}] 2/2 d.mov`,
			`Main / Proj: [${ID}] concat → clip (join ***).mp4`,
		]);
	}
	notes.push(`${where}: сверено с 0.1 — ${compared} пар (входы × длительность × переход × порядок, пути, связи), из них с запуском ffmpeg — ${rendered}`);

	// ── 4. Отличия от 0.1 ───────────────────────────────────────────────────
	// Временные файлы: 0.1 — рядом с результатом, со случайной частью, удаляет их сам;
	// 0.2 — во временной папке шага, её убирает хозяин (runPluginV2).
	{
		const r = await both(step({ files: ['a.mp4', 'd.mov'] }));
		const v1Out = r.raw.v1.ffmpeg.at(-1).at(-1);
		const v1Conv = r.raw.v1.ffmpeg[0].at(-1);
		const v1List = r.raw.v1.ffmpeg[1][6];
		expectEqual(`${where}: временные файлы 0.1 — рядом с результатом`, [path.dirname(v1Conv), path.dirname(v1List)], [path.dirname(v1Out), path.dirname(v1Out)]);
		expectEqual(`${where}: временные файлы 0.1 — удаляет сам`, r.raw.v1.remove, [v1List, v1Conv]);
		const stepTmp = r.raw.v2.mkdir[0];
		const v2Conv = r.raw.v2.ffmpeg[0].at(-1);
		const v2List = r.raw.v2.ffmpeg[1][6];
		expectEqual(`${where}: временные файлы 0.2 — в папке шага`, [v2Conv, v2List], [`${stepTmp}/a_conv_1.mp4`, `${stepTmp}/_concat_list.txt`]);
		expectEqual(`${where}: временные файлы 0.2 — папку шага убирает хозяин`, r.raw.v2.remove, [stepTmp]);
		notes.push(`${where}: отличие от 0.1 — копии под эталон и список concat лежат во временной папке шага (${path.dirname(stepTmp)}/…), а не рядом с результатом`);
	}
	// Путь результата при абсолютной или относительной первой части: 0.1 всегда ставил перед
	// частями рабочую папку (или путь со связи); ctx.output — как copyFile v1. `$clearName` —
	// имя элемента обработки (description.clearName = «clip»), а не первого файла склейки.
	const differ = [
		{ targetPath: ['/abs/dir'], link: [], v1: `${WORK}/abs/dir.mp4`, v2: '/abs/dir/clip (join ***).mp4' },
		{ targetPath: ['/abs/dir', '$clearName'], link: [], v1: `${WORK}/abs/dir/clip.mp4`, v2: '/abs/dir/clip.mp4' },
		{ targetPath: ['$projectPathGD', 'OUT', '$clearName'], link: [], v1: `${WORK}/gd/Main/Proj/OUT/clip.mp4`, v2: '/gd/Main/Proj/OUT/clip.mp4' },
		{ targetPath: ['/abs/dir', '$clearName'], link: ['/links/dir'], v1: '/links/dir/abs/dir/clip.mp4', v2: '/abs/dir/clip.mp4' },
		{ targetPath: ['../renders', '$clearName'], link: [], v1: '/work/Main/Proj/renders/clip.mp4', v2: '/gd/Main/renders/clip.mp4' },
		{ targetPath: ['./sub', '$clearName'], link: [], v1: `${WORK}/sub/clip.mp4`, v2: '/gd/Main/Proj/sub/clip.mp4' },
	];
	for (const d of differ) {
		const r = await both(step({ files: ['a.mp4', 'b.mp4'], targetPath: d.targetPath, link: d.link.length ? d.link : undefined }));
		const label = JSON.stringify({ targetPath: d.targetPath, link: d.link });
		expectEqual(`${where}: путь 0.1 ${label}`, r.v1.output, [d.v1]);
		expectEqual(`${where}: путь 0.2 ${label}`, r.v2.output, [d.v2]);
		const swap = (x, from, to) => JSON.parse(JSON.stringify(x).split(from).join(to).split(path.basename(from)).join(path.basename(to)));
		expectEqual(`${where}: кроме пути — как 0.1 ${label}`, swap(r.v2, d.v2, '<out>'), swap(r.v1, d.v1, '<out>'));
		notes.push(`${where}: отличие от 0.1 — «Куда сохранить» ${label}: 0.1 → ${d.v1}, 0.2 → ${d.v2}`);
	}
	// Длительность со связи строкой таймкода.
	{
		const r = await both(step({ files: ['a.mp4', 'b.mp4'], timecodeLink: ['00:00:10'] }));
		const files = (calls) => calls.written.map(([, s]) => s.split('\n').length);
		const tail = (calls) => calls.ffmpeg.map((a) => a.slice(-3, -1));
		expectEqual(`${where}: длительность «00:00:10» со связи — 0.1 (NaN: без длительности)`, [files(r.v1), tail(r.v1)], [[2], [['-c:a', 'copy']]]);
		expectEqual(`${where}: длительность «00:00:10» со связи — 0.2 (10 с: по кругу)`, [files(r.v2), tail(r.v2)], [[3], [['-t', '10.000']]]);
		notes.push(`${where}: отличие от 0.1 — длительность со связи строкой «00:00:10»: 0.1 → NaN, склейка без длительности; 0.2 → 10 с`);
	}
}
