// maskFFmpeg 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 2, задача 5.2).
//
// Нода только машинная, поэтому всё — на машине: v1 — бандл distr-plugins/maskFFmpeg@0.1 на
// подменённом ctx программы (harness.machineHost), v2 — шаг целиком (harness.machineRun:
// runPluginV2 + MachineContext + движок масок). Сервисы программы у обоих одинаковые:
// ffmpeg.getInfo (VideoFileInfo), ffmpeg без запуска, fs в памяти. Сверяются аргументы
// ffmpeg, выходы, журнал, строка статуса и запросы сведений о файлах; пути — через
// harness.maskRandom.
//
// Входы: видео разных размеров и fps (и fps 0), повёрнутое, без звука, картинка; маска —
// нет / картинка с нечётной стороной / видео / повёрнутое видео; наложение — нет / картинка /
// видео; несколько видео при одной маске; выбор маски, звук, маски пути.
//
// Отличия от 0.1 (шапка plugins-dev/maskFFmpeg/run.ts) — отдельными проверками с ожиданием
// для каждой линии, и названы в notes.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';

/** VideoFileInfo программы (то, что отдаёт ffmpeg.getInfo). */
function videoInfo(o) {
	const swapped = Math.abs(o.rotation ?? 0) % 180 === 90;
	return {
		durationInTimcode: '',
		rotation: 0,
		hasVideo: true,
		hasAudio: false,
		codec_name: 'h264',
		pix_fmt: 'yuv420p',
		...o,
		displayWidth: swapped ? o.height : o.width,
		displayHeight: swapped ? o.width : o.height,
	};
}

const MEDIA = {
	[`${IN}/clip.mp4`]: videoInfo({ width: 1920, height: 1080, fps: 25, durationInSeconds: 12.48, hasAudio: true }),
	[`${IN}/phone.MOV`]: videoInfo({ width: 1920, height: 1080, rotation: 90, fps: 29.97, durationInSeconds: 7.2, hasAudio: true, codec_name: 'hevc' }),
	[`${IN}/silent.mov`]: videoInfo({ width: 1280, height: 720, fps: 50, durationInSeconds: 4 }),
	[`${IN}/nofps.mkv`]: videoInfo({ width: 853, height: 479, fps: 0, durationInSeconds: 3, hasAudio: true }),
	[`${IN}/still.PNG`]: videoInfo({ width: 800, height: 600, fps: 25, durationInSeconds: 0.04, codec_name: 'png', pix_fmt: 'rgba' }),
	[`${IN}/mask.png`]: videoInfo({ width: 721, height: 721, fps: 25, durationInSeconds: 0.04, codec_name: 'png', pix_fmt: 'gray' }),
	[`${IN}/mask.mp4`]: videoInfo({ width: 1080, height: 1350, fps: 25, durationInSeconds: 2 }),
	[`${IN}/maskPhone.mov`]: videoInfo({ width: 1920, height: 1080, rotation: -90, fps: 30, durationInSeconds: 3 }),
	[`${IN}/frame.png`]: videoInfo({ width: 1080, height: 1080, fps: 25, durationInSeconds: 0.04, codec_name: 'png', pix_fmt: 'rgba' }),
	[`${IN}/ov.mov`]: videoInfo({ width: 1920, height: 1080, fps: 25, durationInSeconds: 1.5, codec_name: 'prores', pix_fmt: 'yuva444p10le' }),
};
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`No video/audio streams found in file: ${p}`);
	return MEDIA[p];
};

/** Строка статуса 0.1 в виде 0.2: тег — id плагина, одной строкой. */
const statusOfV1 = (s) => s.replace('[mask] ', `[${ID}] `).replace(/\n/g, ' ');
/** Журнал 0.1 без приписки о повороте — у MediaInfo договора поворота нет (отличие названо ниже). */
const logOfV1 = (s) => s.replace(/ \(поворот -?\d+°\)/, '');

export default async function maskFFmpegCase(t) {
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
			v2.upgrade({ maskPreset: 'Circle 1080x1080', originalSound: false, targetPath: ['out', '$clearName'] }, '0.1'),
			{ maskPreset: 'Circle 1080x1080', originalSound: false, targetPath: ['out', '$clearName'] },
		);
		expectEqual(
			`${where}: upgrade маски-списка и незнакомого`,
			[v2.upgrade({ maskPreset: ['Circle 1080x1080'] }, '0.1').maskPreset, v2.upgrade({ maskPreset: 'Square' }, '0.1').maskPreset],
			['Circle 1080x1080', 'Circle 1080x1080'],
		);
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { maskPreset: 'Circle 1080x1080', originalSound: true, targetPath: [] });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ maskPreset: 'x' }, '0.2'), { maskPreset: 'x' });
	}

	// ── 2. Описание: id входов и полей — как у 0.1 ───────────────────────────
	expectEqual(
		`${where}: id как у 0.1`,
		[...v2.node.inputs.map((p) => p.id), ...v2.node.fields.map((f) => f.id)],
		['inputVideo', 'inputMask', 'inputOverlay', 'maskPreset', 'originalSound', 'targetPath'],
	);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	/** Один шаг обеими линиями на одном execObj (id свойств у линий общие). */
	async function both(execObj) {
		const old = harness.machineHost({ probe });
		let want;
		try {
			want = (await v1(structuredClone(execObj), description, old.pluginCtx)).map((p) => harness.maskRandom(p));
		} catch (e) {
			want = `ошибка: ${e.message}`;
		}
		const r = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: structuredClone(execObj), probe });
		const got = r.error ? `ошибка: ${r.error}` : r.output.map((p) => harness.maskRandom(p));
		const mask = (list) => list.map((a) => a.map((x) => harness.maskRandom(x)));
		return {
			raw: { v1Log: old.calls.log, v2Log: r.calls.log },
			v1: { output: want, ffmpeg: mask(old.calls.ffmpeg), log: old.calls.log.map(([l, s]) => [l, harness.maskRandom(logOfV1(s))]), status: old.calls.statusbar.map((s) => harness.maskRandom(statusOfV1(s))), getInfo: old.calls.getInfo },
			v2: { output: got, ffmpeg: mask(r.calls.ffmpeg), log: r.calls.log.map(([l, s]) => [l, harness.maskRandom(s)]), status: r.calls.statusbar.map((s) => harness.maskRandom(s)), getInfo: r.calls.getInfo },
		};
	}
	const step = (o) => {
		const { video, mask, overlay, link, ...fields } = o;
		const imp = { inputVideo: [].concat(video ?? []) };
		if (mask) imp.inputMask = [].concat(mask);
		if (overlay) imp.inputOverlay = [].concat(overlay);
		if (link) imp.targetPath = [].concat(link);
		return { id: 'n1', targetPath: [], ...fields, import: imp };
	};

	// ── 3. v2 против v1: видео × маска × наложение × звук; пути; выбор маски ───
	const videos = ['clip.mp4', 'phone.MOV', 'silent.mov', 'nofps.mkv', 'still.PNG'].map((f) => `${IN}/${f}`);
	const masks = [undefined, `${IN}/mask.png`, `${IN}/mask.mp4`, `${IN}/maskPhone.mov`];
	const overlays = [undefined, `${IN}/frame.png`, `${IN}/ov.mov`];
	let compared = 0;
	let rendered = 0;
	const check = async (name, execObj) => {
		const r = await both(execObj);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
		if (r.v1.ffmpeg.length > 0) rendered++;
		return r;
	};
	for (const video of videos) {
		for (const mask of masks) {
			for (const overlay of overlays) {
				for (const originalSound of [true, false]) {
					await check(JSON.stringify({ video: path.basename(video), mask: mask && path.basename(mask), overlay: overlay && path.basename(overlay), originalSound }), step({ video, mask, overlay, originalSound }));
				}
			}
		}
	}
	const paths = [
		{ targetPath: ['out', '$clearName'] },
		{ link: '/links/dir' },
		{ targetPath: ['$mainFolderName', '$clearName alpha'], link: '/links/dir' },
	];
	for (const p of paths) await check(`путь ${JSON.stringify(p)}`, step({ video: `${IN}/clip.mp4`, ...p }));
	for (const [name, o] of Object.entries({
		'три видео, одна маска, два наложения': { video: [`${IN}/clip.mp4`, `${IN}/silent.mov`, `${IN}/still.PNG`], mask: `${IN}/mask.mp4`, overlay: [`${IN}/frame.png`, `${IN}/ov.mov`] },
		'маска списком': { video: `${IN}/clip.mp4`, maskPreset: ['Circle 1080x1080'] },
		'звук без галочки в графе': { video: `${IN}/clip.mp4`, originalSound: undefined },
		'без видео': { video: [] },
		'без настроек': { video: `${IN}/clip.mp4`, targetPath: undefined },
	})) {
		await check(name, step(o));
	}
	// Опорные значения — чтобы сверка не прошла на двух одинаково пустых прогонах.
	{
		const r = await both(step({ video: `${IN}/clip.mp4` }));
		const out = `${WORK}/clip (mask ***).mov`;
		expectEqual(`${where}: опорный выход`, r.v2.output, [out]);
		expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg[0]?.slice(0, 5), ['-y', '-i', `${IN}/clip.mp4`, '-filter_complex', r.v2.ffmpeg[0]?.[4]]);
		expectEqual(`${where}: опорный граф`, r.v2.ffmpeg[0]?.[4]?.startsWith('[0:v]fps=25,scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,setsar=1,format=yuva444p10le[src];color=r=25:c=black:s=1080x1080'), true);
		expectEqual(`${where}: опорный хвост`, r.v2.ffmpeg[0]?.slice(5), ['-map', '[base]', '-map', '0:a?', '-c:a', 'pcm_s16le', '-t', '12.48', '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16', '-vendor', 'apl0', out]);
		expectEqual(`${where}: опорная строка статуса`, r.v2.status, [`Main / Proj: [${ID}] 1/1 analyze clip.mp4`, `Main / Proj: [${ID}] render → clip (mask ***).mov`]);
	}
	notes.push(`${where}: сверено с 0.1 — ${compared} пар (видео × маска × наложение × звук, пути, выбор маски), из них с запуском ffmpeg — ${rendered}`);

	// ── 4. Отличия от 0.1 ───────────────────────────────────────────────────
	// Путь результата при абсолютной или относительной первой части: 0.1 всегда ставил перед
	// частями рабочую папку (или путь со связи); ctx.output — как copyFile v1.
	const differ = [
		{ targetPath: ['/abs/dir'], link: [], v1: `${WORK}/abs/dir.mov`, v2: '/abs/dir/clip (mask ***).mov' },
		{ targetPath: ['/abs/dir', '$clearName'], link: [], v1: `${WORK}/abs/dir/clip.mov`, v2: '/abs/dir/clip.mov' },
		{ targetPath: ['$projectPathGD', 'OUT', '$clearName'], link: [], v1: `${WORK}/gd/Main/Proj/OUT/clip.mov`, v2: '/gd/Main/Proj/OUT/clip.mov' },
		{ targetPath: ['/abs/dir', '$clearName'], link: ['/links/dir'], v1: '/links/dir/abs/dir/clip.mov', v2: '/abs/dir/clip.mov' },
		{ targetPath: ['../renders', '$clearName'], link: [], v1: '/work/Main/Proj/renders/clip.mov', v2: '/gd/Main/renders/clip.mov' },
		{ targetPath: ['./sub', '$clearName'], link: [], v1: `${WORK}/sub/clip.mov`, v2: '/gd/Main/Proj/sub/clip.mov' },
	];
	for (const d of differ) {
		const r = await both(step({ video: `${IN}/clip.mp4`, targetPath: d.targetPath, link: d.link.length ? d.link : undefined }));
		const label = JSON.stringify({ targetPath: d.targetPath, link: d.link });
		expectEqual(`${where}: путь 0.1 ${label}`, r.v1.output, [d.v1]);
		expectEqual(`${where}: путь 0.2 ${label}`, r.v2.output, [d.v2]);
		const swap = (x, from, to) => JSON.parse(JSON.stringify(x).split(from).join(to).split(path.basename(from)).join(path.basename(to)));
		expectEqual(`${where}: кроме пути — как 0.1 ${label}`, swap(r.v2, d.v2, '<out>'), swap(r.v1, d.v1, '<out>'));
		notes.push(`${where}: отличие от 0.1 — «Куда сохранить» ${label}: 0.1 → ${d.v1}, 0.2 → ${d.v2}`);
	}
	// Журнал: у повёрнутого видео 0.1 писал поворот, у 0.2 его нет (MediaInfo без поворота).
	{
		const r = await both(step({ video: `${IN}/phone.MOV` }));
		const line = (log) => log.find(([, s]) => s.startsWith('[mask] '))?.[1];
		expectEqual(`${where}: журнал 0.1 — с поворотом`, line(r.raw.v1Log), '[mask] phone.MOV 1080×1920 (поворот 90°) → 1080×1080, маска: Circle 1080x1080');
		expectEqual(`${where}: журнал 0.2 — без поворота`, line(r.raw.v2Log), '[mask] phone.MOV 1080×1920 → 1080×1080, маска: Circle 1080x1080');
		notes.push(`${where}: отличие от 0.1 — в журнале нет «(поворот N°)»: у MediaInfo договора поворота нет, аргументы ffmpeg те же`);
	}
	// Незнакомая встроенная маска: обе линии берут умолчание, а в журнале 0.1 — незнакомое имя.
	{
		const r = await both(step({ video: `${IN}/clip.mp4`, maskPreset: 'Square 720' }));
		expectEqual(`${where}: незнакомая маска — ffmpeg как 0.1`, [r.v2.ffmpeg, r.v2.output], [r.v1.ffmpeg, r.v1.output]);
		const line = (log) => log.find(([, s]) => s.startsWith('[mask] '))?.[1];
		expectEqual(`${where}: незнакомая маска — журнал`, [line(r.raw.v1Log), line(r.raw.v2Log)], [
			'[mask] clip.mp4 1920×1080 → 1080×1080, маска: Square 720',
			'[mask] clip.mp4 1920×1080 → 1080×1080, маска: Circle 1080x1080',
		]);
	}
}
