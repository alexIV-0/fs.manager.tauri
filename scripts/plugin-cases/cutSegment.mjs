// Случай проверки cutSegment (npm run plugins:check): run.js на SiteContext и шаг на машине целиком.
// ffmpeg подменён: список ключевых кадров (framecrc) кладётся файлом, результат «создаётся» пустым.
// Живой прогон на настоящем ffmpeg — openspec/changes/add-cut-segment-plugin/tasks.md, 1.4.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

/** framecrc видео 40 с: tb 1/12800, ключевой кадр каждые 2 с, между ними — неключевые (F=0x0). */
function framecrc() {
	const lines = ['#software: Lavf61.7.100', '#tb 0: 1/12800', '#media_type 0: video', '#codec_id 0: h264'];
	for (let k = 0; k < 20; k++) {
		const pts = k * 25600;
		lines.push(`0, ${String(pts - 1024).padStart(10)}, ${String(pts).padStart(10)}, 512, 5382, 0xd7ee26cf`);
		lines.push(`0, ${String(pts - 512).padStart(10)}, ${String(pts + 1536).padStart(10)}, 512, 550, 0xe6240a1a, F=0x0`);
	}
	return lines.join('\n') + '\n';
}

/** Последний аргумент ffmpeg — выход: список кадров пишется текстом, медиафайл — пустым. */
async function fakeFfmpeg(args) {
	const out = args[args.length - 1];
	await fs.mkdir(path.dirname(out), { recursive: true });
	await fs.writeFile(out, args.includes('framecrc') ? framecrc() : '');
}

/** Math.random на время вызова — случайное начало воспроизводимо. */
async function withRandom(value, fn) {
	const real = Math.random;
	Math.random = () => value;
	try {
		return await fn();
	} finally {
		Math.random = real;
	}
}

export default async function pluginCase(t) {
	const { root, fail, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	expectEqual(`${where}: машина и сайт`, v2.node.hosts, ['machine', 'site']);

	const { effectiveParams } = await loadTs('kit/plugin/fields.ts', `fields-${ID}`);
	const call = (inputs, params = {}) => ({ inputs, params: effectiveParams(v2.node.fields, params) });

	const media = {
		'/m/clip.mp4': { hasVideo: true, hasAudio: true, width: 640, height: 360, durationSec: 40, fps: 25, codec: 'h264', pixFmt: 'yuv420p' },
		'/m/short.mp4': { hasVideo: true, hasAudio: true, width: 640, height: 360, durationSec: 5, fps: 25, codec: 'h264', pixFmt: 'yuv420p' },
		'/m/song.mp3': { hasVideo: true, hasAudio: true, width: 500, height: 500, durationSec: 40, fps: 0, codec: 'mp3' },
	};
	const probe = async (p) => {
		if (!media[p]) throw new Error(`нет сведений о ${p}`);
		return media[p];
	};
	const site = () => harness.siteCtx(t, { probe, run: fakeFfmpeg });
	const copyTail = ['-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-avoid_negative_ts', 'make_zero'];

	// 1. Умолчания: случайное начало, по ключевому кадру; длина 6,75 — как её даст хозяин за связь-аудио
	//    (секундами; на машине — проверка 7). Math.random 0.5 →
	//    диапазон 0…33,25, ключевые кадры в нём 0…32 (17 штук) → 9-й — 16 с.
	{
		const { ctx, calls, dir } = await site();
		const out = await withRandom(0.5, () => v2.run(call({ source: ['/m/clip.mp4'] }, { segmentLength: 6.75 }), ctx));
		const file = path.join(dir, 'clip (segment).mp4');
		expectEqual(`${where}: выход по умолчанию`, out, { segment: [file], segmentStart: ['16'] });
		expectEqual(`${where}: ffmpeg по умолчанию`, calls.ffmpeg, [
			['-y', '-v', 'error', '-i', '/m/clip.mp4', '-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', path.join(dir, 'keyframes-1.txt')],
			['-y', '-ss', '16.0010', '-i', '/m/clip.mp4', '-t', '6.75', ...copyTail, '-movflags', '+faststart', file],
		]);
	}

	// 2. Задано 13,37 → последний ключевой кадр не позже — 12; длина таймкодом связью строкой.
	{
		const { ctx, calls } = await site();
		const out = await v2.run(call({ source: ['/m/clip.mp4'] }, { segmentLength: '00:00:10', startMode: 'value', startAt: 13.37 }), ctx);
		expectEqual(`${where}: задано → ключевой кадр`, [out.segmentStart, calls.ffmpeg[1].slice(1, 6)], [['12'], ['-ss', '12.0010', '-i', '/m/clip.mp4', '-t']]);
		expectEqual(`${where}: длина строкой таймкода`, calls.ffmpeg[1][6], '10');
	}

	// 3. Задано у конца: 35 + 10 > 40 → сдвиг к 30, ключевой 30; запись о сдвиге в журнале.
	{
		const { ctx, calls } = await site();
		const out = await v2.run(call({ source: ['/m/clip.mp4'] }, { segmentLength: 10, startMode: 'value', startAt: 35 }), ctx);
		expectEqual(`${where}: сдвиг назад`, [out.segmentStart, calls.log.some(([, s]) => s.includes('сдвинуто'))], [['30'], true]);
	}

	// 4. Случайное с отступами: длина 10, отступы 10/10 → диапазон 10…20, ключевые кадры 10…20;
	//    отступы не помещаются — отброшены с предупреждением.
	{
		const pick = async (random, params) => {
			const { ctx, calls } = await site();
			const out = await withRandom(random, () => v2.run(call({ source: ['/m/clip.mp4'] }, { ...params }), ctx));
			return [out.segmentStart[0], calls.log.filter(([level]) => level === 'warn').length];
		};
		expectEqual(`${where}: отступы — нижняя граница`, await pick(0, { segmentLength: 10, skipHead: 10, skipTail: 10 }), ['10', 0]);
		expectEqual(`${where}: отступы — верхняя граница`, await pick(0.999, { segmentLength: 10, skipHead: 10, skipTail: 10 }), ['20', 0]);
		expectEqual(`${where}: отступы не помещаются`, await pick(0, { segmentLength: 30, skipHead: 10, skipTail: 10 }), ['0', 1]);
	}

	// 5. С конца; звуковой исходник без поиска кадров; обложка mp3 — не видео; без звука.
	{
		const { ctx, calls } = await site();
		const out = await v2.run(call({ source: ['/m/clip.mp4'] }, { segmentLength: 10, startMode: 'end' }), ctx);
		expectEqual(`${where}: с конца`, [out.segmentStart, calls.ffmpeg[1]?.slice(1, 3)], [['30'], ['-ss', '30.0010']]);
	}
	{
		const { ctx, calls, dir } = await site();
		const out = await v2.run(call({ source: ['/m/song.mp3'] }, { segmentLength: 10, startMode: 'value', startAt: 12.3 }), ctx);
		expectEqual(`${where}: звук — без кадров и перекодирования`, [out, calls.ffmpeg], [
			{ segment: [path.join(dir, 'song (segment).mp3')], segmentStart: ['12.3'] },
			[['-y', '-ss', '12.3010', '-i', '/m/song.mp3', '-t', '10', '-map', '0:a:0', '-c', 'copy', '-avoid_negative_ts', 'make_zero', path.join(dir, 'song (segment).mp3')]],
		]);
	}
	{
		const { ctx, calls } = await site();
		await v2.run(call({ source: ['/m/clip.mp4'] }, { segmentLength: 10, startMode: 'value', startAt: 0, keepAudio: false }), ctx);
		expectEqual(`${where}: без звука, с нуля`, calls.ffmpeg[1].slice(1, 9), ['-i', '/m/clip.mp4', '-t', '10', '-map', '0:v:0', '-c', 'copy']);
	}

	// 6. Короткий исходник: весь файл / ошибка; «Точно» и «Продлить» на сайте — отказ без ffmpeg.
	{
		const { ctx, calls, dir } = await site();
		const out = await v2.run(call({ source: ['/m/short.mp4'] }, { segmentLength: 6.75 }), ctx);
		expectEqual(`${where}: короче — весь файл`, [out.segmentStart, calls.ffmpeg], [['0'], [['-y', '-i', '/m/short.mp4', ...copyTail, '-movflags', '+faststart', path.join(dir, 'short (segment).mp4')]]]);
	}
	const refuse = async (title, inputs, params, text) => {
		const { ctx, calls } = await site();
		let error = '';
		try {
			await v2.run(call(inputs, params), ctx);
		} catch (e) {
			error = String(e?.message ?? e);
		}
		expectEqual(`${where}: ${title}`, [error.includes(text), calls.ffmpeg.length], [true, 0]);
	};
	await refuse('короче — ошибка', { source: ['/m/short.mp4'] }, { segmentLength: 6.75, ifShort: 'error' }, 'короче нужной длины');
	await refuse('«Точно» на сайте', { source: ['/m/clip.mp4'] }, { segmentLength: 6.75, accuracy: 'exact' }, 'только в программе');
	await refuse('«Продлить» на сайте', { source: ['/m/short.mp4'] }, { segmentLength: 6.75, ifShort: 'pad' }, 'только в программе');
	await refuse('нет длины', { source: ['/m/clip.mp4'] }, {}, 'Задайте «Длину»');

	// 7. Машина целиком: аудио связью в «Длину» — хозяин подставляет его длительность (6,75);
	//    путь по «Куда сохранить» (пусто — рабочая папка, запасное имя); «Точно» и «Продлить»
	//    перекодируют кодеком исходника.
	const input = '/gd/Main/Proj/IN/clip.mp4';
	const clipInfo = { width: 640, height: 360, displayWidth: 640, displayHeight: 360, rotation: 0, fps: 25, durationInSeconds: 40, hasVideo: true, hasAudio: true, codec_name: 'h264', pix_fmt: 'yuv420p' };
	const voice = '/gd/Main/Proj/IN/voice.wav';
	const voiceInfo = { width: 0, height: 0, displayWidth: 0, displayHeight: 0, rotation: 0, fps: 0, durationInSeconds: 6.75, hasVideo: false, hasAudio: true, codec_name: 'pcm_s16le' };
	const made = new Set();
	const machine = (execObj) =>
		harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj,
			probe: async (p) => (p === voice ? voiceInfo : clipInfo),
			ffmpeg: async (args) => made.add(args[args.length - 1]),
			fs: {
				exists: async (p) => made.has(p),
				existsFile: async (p) => made.has(p),
				stat: async (p) => {
					if (!made.has(p)) throw new Error(`нет такого пути: ${p}`);
					return { size: 1, mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0, isFile: true, isDir: false, isSymlink: false };
				},
			},
		});
	{
		const r = await machine({ accuracy: 'exact', startMode: 'value', startAt: 13.37, import: { source: [input], segmentLength: [voice] } });
		const out = r.output?.[0];
		expectEqual(`${where}: машина, без ошибок`, r.error, null);
		expectEqual(`${where}: машина, путь по умолчанию`, harness.maskRandom(out), '/work/Main/Proj/03.12.2026_10-00/clip (segment ***).mp4');
		expectEqual(`${where}: машина, «Точно»`, r.calls.ffmpeg, [
			['-y', '-ss', '13.37', '-i', input, '-t', '6.75', '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'h264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', out],
		]);
		const linked = await machine({ accuracy: 'exact', import: { source: [input], segmentLength: [voice], targetPath: ['/out'] } });
		// Таймкод связью — как есть, без getInfo; связь перекрывает число поля.
		const byTimecode = await machine({ accuracy: 'exact', segmentLength: 99, import: { source: [input], segmentLength: ['00:00:05.5'] } });
		expectEqual(`${where}: машина, таймкод связью`, [byTimecode.calls.ffmpeg[0]?.[6], byTimecode.calls.getInfo.includes(voice)], ['5.5', false]);
		// Файл, у которого не узнать длительность, — понятная ошибка до run.
		const broken = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { import: { source: [input], segmentLength: [voice] } }, probe: async (p) => (p === voice ? { ...voiceInfo, durationInSeconds: 0 } : clipInfo) });
		expectEqual(`${where}: машина, длительность не узнали`, [String(broken.error).includes('Не удалось узнать длительность'), broken.calls.ffmpeg.length], [true, 0]);
		expectEqual(`${where}: машина, путь со связи`, harness.maskRandom(linked.output?.[0]), '/out/clip (segment ***).mp4');
	}
	{
		const short = { ...clipInfo, durationInSeconds: 5 };
		const r = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { ifShort: 'pad', import: { source: [input], segmentLength: [voice] } },
			probe: async (p) => (p === voice ? voiceInfo : short),
			ffmpeg: async (args) => made.add(args[args.length - 1]),
			fs: { exists: async (p) => made.has(p), existsFile: async (p) => made.has(p), stat: async () => ({ size: 1, mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0, isFile: true, isDir: false, isSymlink: false }) },
		});
		expectEqual(`${where}: машина, «Продлить»`, r.calls.ffmpeg[0]?.slice(1, 13), [
			'-i', input, '-map', '0:v:0', '-map', '0:a:0', '-vf', 'tpad=stop_mode=clone:stop_duration=1.75', '-af', 'apad=whole_dur=6.75', '-c:v', 'h264',
		]);
	}
}
