// retimeVA 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 2, задача 5.2).
//
// Нода только машинная, поэтому всё — на машине: v1 — бандл distr-plugins/retimeVA@0.1 на
// подменённом ctx программы (harness.machineHost), v2 — шаг целиком (harness.machineRun:
// runPluginV2 + MachineContext + движок масок). Сервисы программы у обоих одинаковые:
// ffmpeg.getInfo (VideoFileInfo), ffmpeg без запуска, fs в памяти. Сверяются аргументы
// ffmpeg, выходы, журнал, строка статуса и запросы сведений о файлах; пути — через
// harness.maskRandom.
//
// Входы: видео со звуком / без звука / с альфой / hap / без кодека, повёрнутое, звук mp3 и
// wav, нулевая длительность, неподходящий файл. Таймкоды 0 и ненулевые, из графа и со связи;
// все сочетания галочек; маски пути: пусто, части, связь, части со связью.
//
// Отличия от 0.1 (шапка plugins-dev/retimeVA/run.ts) — отдельными проверками с ожиданием
// для каждой линии, и названы в notes.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';

/** VideoFileInfo программы (то, что отдаёт ffmpeg.getInfo) по пути. */
function videoInfo(o) {
	const swapped = Math.abs(o.rotation ?? 0) % 180 === 90;
	return {
		durationInTimcode: '',
		rotation: 0,
		hasVideo: true,
		hasAudio: false,
		codec_name: '',
		...o,
		displayWidth: swapped ? o.height : o.width,
		displayHeight: swapped ? o.width : o.height,
	};
}

const MEDIA = {
	[`${IN}/clip.mp4`]: videoInfo({ width: 1920, height: 1080, fps: 25, durationInSeconds: 12.48, hasAudio: true, codec_name: 'h264', pix_fmt: 'yuv420p' }),
	[`${IN}/silent.mov`]: videoInfo({ width: 1080, height: 1920, fps: 30, durationInSeconds: 4, codec_name: 'prores', pix_fmt: 'yuva444p10le' }),
	[`${IN}/phone.MOV`]: videoInfo({ width: 1920, height: 1080, rotation: 90, fps: 29.97, durationInSeconds: 7.2, hasAudio: true, codec_name: 'hevc', pix_fmt: 'yuv420p10le' }),
	[`${IN}/logo.mov`]: videoInfo({ width: 512, height: 512, fps: 25, durationInSeconds: 6, codec_name: 'hap', pix_fmt: 'rgba' }),
	[`${IN}/raw.mkv`]: videoInfo({ width: 640, height: 480, fps: 24, durationInSeconds: 3 }),
	[`${IN}/song.mp3`]: videoInfo({ width: 0, height: 0, fps: 0, durationInSeconds: 181.3, hasVideo: false, hasAudio: true }),
	[`${IN}/VOICE.WAV`]: videoInfo({ width: 0, height: 0, fps: 0, durationInSeconds: 3.2, hasVideo: false, hasAudio: true }),
	[`${IN}/empty.mp4`]: videoInfo({ width: 1920, height: 1080, fps: 25, durationInSeconds: 0, hasAudio: true, codec_name: 'h264', pix_fmt: 'yuv420p' }),
};
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`No video/audio streams found in file: ${p}`);
	return MEDIA[p];
};

/**
 * Диск шага: ffmpeg «создаёт» файл-результат (последний аргумент), fs его видит. Нужен,
 * потому что обе линии отдают файл, только если он после ffmpeg есть (`existsFile` у 0.1,
 * `ctx.files.kind` у 0.2). `fails` — ffmpeg ничего не создаёт.
 */
function disk(fails = false) {
	const made = new Set();
	const stat = async (p) => {
		if (!made.has(p)) throw new Error(`нет такого пути: ${p}`);
		return { size: 1, mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0, isFile: true, isDir: false, isSymlink: false };
	};
	return {
		ffmpeg: async (args) => {
			if (!fails) made.add(args[args.length - 1]);
		},
		fs: { exists: async (p) => made.has(p), existsFile: async (p) => made.has(p), stat },
	};
}

/** Строка статуса 0.1 в виде 0.2: тег — id плагина, без перевода строки. */
const statusOfV1 = (s) => s.replace('[retime VA]\n', `[${ID}] `);

export default async function retimeVACase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.1 → 0.2 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(
			`${where}: upgrade как есть`,
			v2.upgrade({ timecode: 12.5, targetPath: ['out', '$clearName'], speedUp: true, SlowDown: false }, '0.1'),
			{ timecode: 12.5, targetPath: ['out', '$clearName'], speedUp: true, SlowDown: false },
		);
		expectEqual(
			`${where}: upgrade значений к видам полей`,
			v2.upgrade({ timecode: '00:01:30', targetPath: '$clearName', speedUp: 'yes', SlowDown: 'true' }, '0.1'),
			{ timecode: 90, targetPath: ['$clearName'], speedUp: false, SlowDown: true },
		);
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { timecode: 0, targetPath: [], speedUp: false, SlowDown: false });
		expectEqual(`${where}: upgrade отрицательного таймкода`, v2.upgrade({ timecode: -3 }, '0.1').timecode, 0);
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ timecode: '5' }, '0.2'), { timecode: '5' });
	}

	// ── 2. Описание: id входа и полей — как у 0.1 ────────────────────────────
	expectEqual(
		`${where}: id как у 0.1`,
		[...v2.node.inputs.map((p) => p.id), ...v2.node.fields.map((f) => f.id)],
		['inputVA', 'timecode', 'targetPath', 'speedUp', 'SlowDown'],
	);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	/** Один шаг обеими линиями на одном execObj (id свойств у линий общие). */
	async function both(execObj, { fails = false } = {}) {
		const d1 = disk(fails);
		const old = harness.machineHost({ probe, ffmpeg: d1.ffmpeg, fs: d1.fs });
		let want;
		try {
			want = (await v1(structuredClone(execObj), description, old.pluginCtx)).map((p) => harness.maskRandom(p));
		} catch (e) {
			want = `ошибка: ${e.message}`;
		}
		const d2 = disk(fails);
		const r = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: structuredClone(execObj), probe, ffmpeg: d2.ffmpeg, fs: d2.fs });
		const got = r.error ? `ошибка: ${r.error}` : r.output.map((p) => harness.maskRandom(p));
		const mask = (list) => list.map((a) => a.map((x) => harness.maskRandom(x)));
		return {
			v1: { output: want, ffmpeg: mask(old.calls.ffmpeg), log: old.calls.log.map(([l, s]) => [l, harness.maskRandom(s)]), status: old.calls.statusbar.map(statusOfV1), getInfo: old.calls.getInfo },
			v2: { output: got, ffmpeg: mask(r.calls.ffmpeg), log: r.calls.log.map(([l, s]) => [l, harness.maskRandom(s)]), status: r.calls.statusbar, getInfo: r.calls.getInfo },
		};
	}

	// ── 3. v2 против v1: все входы × таймкоды × галочки × пути ──────────────
	const files = Object.keys(MEDIA);
	const settings = [];
	for (const timecode of [10, 3600, 1, 12.48]) {
		for (const [speedUp, SlowDown] of [
			[false, false],
			[true, false],
			[false, true],
			[true, true],
		]) {
			settings.push({ timecode, speedUp, SlowDown });
		}
	}
	const paths = [
		{ targetPath: [], link: [] },
		{ targetPath: ['out', '$clearName'], link: [] },
		{ targetPath: [], link: ['/links/dir'] },
		{ targetPath: ['$mainFolderName', '$clearName retimed'], link: ['/links/dir'] },
	];
	let compared = 0;
	let rendered = 0;
	for (const file of files) {
		for (const s of settings) {
			// Пути — на одном наборе галочек, чтобы не множить пары без нужды.
			const pathSet = s.speedUp === false && s.SlowDown === false ? paths : [paths[0]];
			for (const p of pathSet) {
				const execObj = { id: 'n1', ...s, targetPath: p.targetPath, import: { inputVA: [file], ...(p.link.length ? { targetPath: p.link } : {}) } };
				const r = await both(execObj);
				expectEqual(`${where} ↔ 0.1: ${JSON.stringify({ file: path.basename(file), ...s, ...p })}`, r.v2, r.v1);
				compared++;
				if (r.v1.ffmpeg.length > 0) rendered++;
			}
		}
	}

	// Таймкод со связи (число) перекрывает таймкод в ноде; несколько файлов разом, один не подходит.
	for (const [name, execObj] of Object.entries({
		'таймкод со связи': { id: 'n1', timecode: 0, targetPath: [], speedUp: true, SlowDown: false, import: { inputVA: [`${IN}/clip.mp4`], timecode: [5] } },
		'таймкод со связи 0': { id: 'n1', timecode: 7, targetPath: [], import: { inputVA: [`${IN}/clip.mp4`], timecode: [0] } },
		'несколько файлов': {
			id: 'n1',
			timecode: 8,
			targetPath: ['out', '$clearName'],
			SlowDown: true,
			import: { inputVA: [`${IN}/clip.mp4`, `${IN}/notes.txt`, `${IN}/song.mp3`, `${IN}/empty.mp4`, `${IN}/raw.mkv`] },
		},
		'таймкод 0': { id: 'n1', timecode: 0, targetPath: [], import: { inputVA: [`${IN}/clip.mp4`] } },
		'без входа': { id: 'n1', timecode: 5, targetPath: [], import: {} },
		'без настроек': { id: 'n1', import: { inputVA: [`${IN}/clip.mp4`] } },
	})) {
		const r = await both(execObj);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
	}
	// ffmpeg не создал файл — обе линии его не отдают.
	{
		const r = await both({ id: 'n1', timecode: 5, targetPath: [], import: { inputVA: [`${IN}/clip.mp4`] } }, { fails: true });
		expectEqual(`${where} ↔ 0.1: результата нет после ffmpeg`, r.v2, r.v1);
		expectEqual(`${where}: результата нет — пустой выход`, r.v2.output, []);
		compared++;
	}
	// Опорные значения — чтобы сверка не прошла на двух одинаково пустых прогонах.
	{
		const r = await both({ id: 'n1', timecode: 10, targetPath: [], speedUp: true, import: { inputVA: [`${IN}/clip.mp4`] } });
		const out = `${WORK}/clip (***).mp4`;
		expectEqual(`${where}: опорный выход`, r.v2.output, [out]);
		expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg, [
			['-y', '-i', `${IN}/clip.mp4`, '-filter_complex', '[0:v]setpts=0.801282*PTS[v];[0:a]atempo=1.248000[a]', '-map', '[v]', '-map', '[a]', '-c:v', 'h264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out],
		]);
		expectEqual(`${where}: опорная строка статуса`, r.v2.status, [`Main / Proj: [${ID}] clip.mp4`]);
	}
	notes.push(`${where}: сверено с 0.1 — ${compared} пар (вход × таймкод × галочки × путь), из них с запуском ffmpeg — ${rendered}`);

	// ── 4. Отличия от 0.1 — путь результата при абсолютной или относительной первой части ──
	// 0.1 всегда ставил перед частями рабочую папку (или путь со связи); ctx.output — как
	// copyFile v1: абсолютный путь — как есть, `./` `../` — от папки проекта, последняя
	// часть-папка получает запасное имя.
	const differ = [
		{ targetPath: ['/abs/dir'], link: [], v1: `${WORK}/abs/dir.mp4`, v2: '/abs/dir/clip (***).mp4' },
		{ targetPath: ['/abs/dir', '$clearName'], link: [], v1: `${WORK}/abs/dir/clip.mp4`, v2: '/abs/dir/clip.mp4' },
		{ targetPath: ['$projectPathGD', 'OUT', '$clearName'], link: [], v1: `${WORK}/gd/Main/Proj/OUT/clip.mp4`, v2: '/gd/Main/Proj/OUT/clip.mp4' },
		{ targetPath: ['/abs/dir', '$clearName'], link: ['/links/dir'], v1: '/links/dir/abs/dir/clip.mp4', v2: '/abs/dir/clip.mp4' },
		{ targetPath: ['../renders', '$clearName'], link: [], v1: '/work/Main/Proj/renders/clip.mp4', v2: '/gd/Main/renders/clip.mp4' },
		{ targetPath: ['./sub', '$clearName'], link: [], v1: `${WORK}/sub/clip.mp4`, v2: '/gd/Main/Proj/sub/clip.mp4' },
	];
	for (const d of differ) {
		const r = await both({ id: 'n1', timecode: 10, targetPath: d.targetPath, import: { inputVA: [`${IN}/clip.mp4`], ...(d.link.length ? { targetPath: d.link } : {}) } });
		const label = JSON.stringify({ targetPath: d.targetPath, link: d.link });
		expectEqual(`${where}: путь 0.1 ${label}`, r.v1.output, [d.v1]);
		expectEqual(`${where}: путь 0.2 ${label}`, r.v2.output, [d.v2]);
		// Всё, кроме пути, — как у 0.1.
		const swap = (x, from, to) => JSON.parse(JSON.stringify(x).split(from).join(to));
		expectEqual(`${where}: кроме пути — как 0.1 ${label}`, swap(r.v2, d.v2, '<out>'), swap(r.v1, d.v1, '<out>'));
		notes.push(`${where}: отличие от 0.1 — «Куда сохранить» ${label}: 0.1 → ${d.v1}, 0.2 → ${d.v2}`);
	}

	// ── 5. Отличие: таймкод со связи строкой ────────────────────────────────
	{
		const r = await both({ id: 'n1', timecode: 0, targetPath: [], import: { inputVA: [`${IN}/clip.mp4`], timecode: ['00:00:10'] } });
		const tail = (calls) => calls.map((a) => a.slice(3, -1));
		expectEqual(`${where}: таймкод «00:00:10» со связи — 0.1 (NaN)`, tail(r.v1.ffmpeg), [['-c:v', 'copy', '-c:a', 'copy', '-t', 'NaN']]);
		expectEqual(`${where}: таймкод «00:00:10» со связи — 0.2 (10 с)`, tail(r.v2.ffmpeg), [['-c:v', 'copy', '-c:a', 'copy', '-t', '10']]);
		notes.push(`${where}: отличие от 0.1 — таймкод со связи строкой «00:00:10»: 0.1 → -t NaN (Number), 0.2 → -t 10`);
	}
}
