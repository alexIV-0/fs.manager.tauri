// overlayAndOffset 0.2 против 0.1: одинаковые пары BG/FG, настройки и пути.
// Сверяются ffmpeg args, выходы и probe на подменённом MachineContext. Пути со случайной
// частью приводятся harness.maskRandom. Отличия пути/пустых настроек — отдельные проверки.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';

function videoInfo(o) {
	const swapped = Math.abs(o.rotation ?? 0) % 180 === 90;
	return {
		durationInTimcode: '', rotation: 0, hasVideo: true, hasAudio: false, codec_name: 'h264', pix_fmt: 'yuv420p', fps: 25,
		...o,
		displayWidth: swapped ? o.height : o.width,
		displayHeight: swapped ? o.width : o.height,
	};
}

const MEDIA = {
	[`${IN}/bg.mp4`]: videoInfo({ width: 1920, height: 1080, durationInSeconds: 8, hasAudio: true }),
	[`${IN}/bg2.mov`]: videoInfo({ width: 1280, height: 720, durationInSeconds: 5, codec_name: 'prores', pix_fmt: 'yuv422p10le' }),
	[`${IN}/zero.mp4`]: videoInfo({ width: 1920, height: 1080, durationInSeconds: 0, hasAudio: true }),
	[`${IN}/portrait.mp4`]: videoInfo({ width: 1920, height: 1080, rotation: 90, durationInSeconds: 4, hasAudio: true }),
	[`${IN}/logo.png`]: videoInfo({ width: 600, height: 300, durationInSeconds: 0, codec_name: 'png', pix_fmt: 'rgba' }),
	[`${IN}/front.mov`]: videoInfo({ width: 500, height: 500, durationInSeconds: 3, hasAudio: true, codec_name: 'prores', pix_fmt: 'yuva420p' }),
	[`${IN}/full.mov`]: videoInfo({ width: 1920, height: 1080, durationInSeconds: 6, hasAudio: true, codec_name: 'prores', pix_fmt: 'yuva444p10le' }),
	[`${IN}/four3.mp4`]: videoInfo({ width: 1440, height: 1080, durationInSeconds: 5, hasAudio: true }),
	[`${IN}/nearsq.mp4`]: videoInfo({ width: 1080, height: 1060, durationInSeconds: 5, hasAudio: true }),
};
const DISK = Object.fromEntries(Object.keys(MEDIA).map((p) => [p, '']));
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`нет ${p}`);
	return MEDIA[p];
};
const normArgs = (calls, maskRandom) => calls.map((args) => args.map((a) => maskRandom(a)));

export default async function overlayCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	const base = v2.node.fields.find((f) => f.id === 'overlaySettings')?.default;
	if (!base) return fail(where, 'нет умолчания overlaySettings');

	// upgrade: старая JSON-строка становится объектом, остальные id и значения сохраняются.
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		const old = { ...base, landscape: { ...base.landscape, posX: 17 }, encode: { container: 'mov', codec: 'prores', preset: 'faster', crf: 22, pixFmt: 'yuv422p10le' } };
		const upgraded = v2.upgrade({ targetPath: '$clearName', originalSoundFG: 'true', originalSoundBG: 'false', offsetBG: true, overlaySettings: JSON.stringify(old) }, '0.1');
		expectEqual(`${where}: upgrade JSON 0.1`, [upgraded.targetPath, upgraded.originalSoundFG, upgraded.originalSoundBG, upgraded.offsetBG, upgraded.overlaySettings.landscape.posX, upgraded.overlaySettings.encode.codec], [['$clearName'], true, false, true, 17, 'prores']);
		// Старые настройки без ключей подгонки — поведение 0.1 (растянуть, слой тянется по осям).
		const legacy = { ...base, bgFit: 'stretch', keepFgAspect: false };
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { targetPath: [], originalSoundFG: false, originalSoundBG: true, offsetBG: false, overlaySettings: legacy });
		expectEqual(`${where}: умолчание новой ноды — пропорции FG сохраняются`, [base.bgFit, base.keepFgAspect], ['stretch', true]);
		const fresh = { overlaySettings: 'уже новые' };
		expectEqual(`${where}: upgrade чужой линии`, v2.upgrade(fresh, '0.2'), fresh);
	}
	expectEqual(`${where}: id как у 0.1`, [...v2.node.inputs.map((p) => p.id), ...v2.node.fields.map((f) => f.id)], ['inputFG', 'inputBG', 'targetPath', 'originalSoundFG', 'originalSoundBG', 'offsetBG', 'overlaySettings']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка пропущена`);
		return;
	}
	const description = harness.machineDescription();

	async function both({ bg = ['bg.mp4'], fg = ['front.mov'], settings = base, originalSoundFG = false, originalSoundBG = true, offsetBG = false, targetPath = [], link, hwCaps = null } = {}) {
		const paths = (list) => list.map((name) => name.startsWith('/') ? name : `${IN}/${name}`);
		const common = {
			id: 'n1', targetPath, originalSoundFG, originalSoundBG, offsetBG,
			import: { inputBG: paths(bg), inputFG: paths(fg), ...(link ? { targetPath: Array.isArray(link) ? link : [link] } : {}) },
		};
		const old = harness.machineHost({ probe, files: DISK, machine: { hwCaps } });
		let oldOutput;
		try {
			oldOutput = (await v1({ ...structuredClone(common), overlaySettings: typeof settings === 'string' ? settings : JSON.stringify(settings) }, description, old.pluginCtx)).map((p) => harness.maskRandom(p));
		} catch (e) {
			oldOutput = `ошибка: ${e.message}`;
		}
		const r = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { ...structuredClone(common), overlaySettings: settings }, probe, files: DISK, machine: { hwCaps } });
		const newOutput = r.error ? `ошибка: ${r.error}` : r.output.map((p) => harness.maskRandom(p));
		return {
			v1: { output: oldOutput, ffmpeg: normArgs(old.calls.ffmpeg, harness.maskRandom), getInfo: old.calls.getInfo },
			v2: { output: newOutput, ffmpeg: normArgs(r.calls.ffmpeg, harness.maskRandom), getInfo: r.calls.getInfo },
			raw: { old: old.calls, next: r.calls },
		};
	}

	const graphMod = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
	const fitBackgroundOf = (fmt, dims) => graphMod.fitBackground(fmt, dims, 'crop');
	const custom = structuredClone(base);
	// Без поворота: поворот у 0.2 другой (прозрачные углы, вокруг центра) — отдельная проверка ниже.
	for (const format of ['landscape', 'portrait', 'square']) Object.assign(custom[format], { posX: -20.5, posY: 33.25, scaleW: format === 'portrait' ? 1200 : 2100, scaleH: format === 'portrait' ? 1300 : 1250, rotation: 0 });
	const rotated = structuredClone(custom);
	for (const format of ['landscape', 'portrait', 'square']) rotated[format].rotation = 30;
	const prores = structuredClone(base);
	prores.encode = { container: 'mov', codec: 'prores', preset: 'faster', crf: 22, pixFmt: 'yuva444p10le', alpha: true };
	const original = structuredClone(base);
	original.encode = { container: 'original', codec: 'h264', preset: 'faster', crf: 22, pixFmt: 'yuv420p' };
	const hardware = structuredClone(base);
	hardware.encode = { container: 'mp4', codec: 'h264', preset: 'faster', crf: 22, pixFmt: 'yuv420p', hw: true };
	const HW_CAPS = { encoders: [{ id: 'h264_nvenc', codec: 'h264', backend: 'cuda', quality_mode: 'cq' }] };
	const scenarios = [
		['умолчание, оба звука', {}],
		['только звук BG', { originalSoundFG: false, originalSoundBG: true }],
		['только звук FG', { originalSoundFG: true, originalSoundBG: false }],
		['без звука', { originalSoundFG: false, originalSoundBG: false }],
		['картинка FG', { fg: ['logo.png'] }],
		['длительность от FG', { bg: ['zero.mp4'], originalSoundFG: true }],
		['поворот BG', { bg: ['portrait.mp4'], fg: ['logo.png'], settings: custom }],
		['offset BG', { fg: ['full.mov'], settings: custom, offsetBG: true, originalSoundFG: true }],
		['повтор последней пары', { bg: ['bg.mp4', 'bg2.mov'], fg: ['logo.png'] }],
		['путь частями', { targetPath: ['out', '$clearName'] }],
		['путь со связи', { targetPath: ['$clearName'], link: '/links/dir' }],
		['ProRes alpha', { bg: ['bg2.mov'], settings: prores }],
		['контейнер original', { bg: ['bg2.mov'], settings: original }],
		['GPU NVENC', { settings: hardware, hwCaps: HW_CAPS }],
		['hw=true без пробы → CPU', { settings: hardware }],
		['нет входов', { bg: [], fg: [] }],
	];
	let compared = 0;
	for (const [name, input] of scenarios) {
		const r = await both(input);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
	}

	// Опорный выход и команда: сверка не проходит на двух одинаково пустых результатах.
	{
		const r = await both();
		const out = `${WORK}/clip (overlay ***).mp4`;
		expectEqual(`${where}: опорный выход`, r.v2.output, [out]);
		expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg, [[
			'-y', '-i', `${IN}/bg.mp4`, '-i', `${IN}/front.mov`, '-filter_complex',
			'[1:v]setparams=color_trc=bt709:color_primaries=bt709:colorspace=bt709,format=yuva420p,format=rgba,scale=1152:648[fg];[0:v][fg]overlay=384:216,format=yuv420p[v]',
			'-map', '[v]', '-map', '0:a', '-t', '8', '-c:v', 'libx264', '-preset', 'faster', '-crf', '22', '-pix_fmt', 'yuv420p', out,
		]]);
		const graph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
		expectEqual(`${where}: graph.js экспортирует buildGraph`, typeof graph.buildGraph, 'function');
	}
	// Явный GPU-паритет: обе линии получают одну пробу и обязаны выбрать NVENC,
	// а при отсутствии пробы — одинаково откатиться на libx264.
	{
		const gpu = await both({ settings: hardware, hwCaps: HW_CAPS });
		const args = gpu.v2.ffmpeg[0];
		expectEqual(`${where}: GPU encode args`, args.slice(args.indexOf('-c:v'), -1), ['-c:v', 'h264_nvenc', '-preset', 'p3', '-rc', 'vbr', '-cq', '22', '-b:v', '0', '-pix_fmt', 'yuv420p']);
		const fallback = await both({ settings: hardware });
		expectEqual(`${where}: GPU без пробы → CPU`, fallback.v2.ffmpeg[0].includes('libx264'), true);
		notes.push(`${where}: GPU-паритет — h264_nvenc p3/cq 22 с поддельными hwCaps совпал с 0.1; без пробы обе линии на CPU`);
	}
	notes.push(`${where}: ffmpeg args/outputs/probe совпали с 0.1 — ${compared} сценариев`);

	// Отличие поворота: углы рамки повёрнутого слоя прозрачные (`c=none`), а не чёрные, и слой
	// вращается вокруг своего центра, как в окне: левый верхний угол рамки сдвинут на половину её
	// прироста. У 0.1 в posX/posY стоял угол рамки — слой уезжал вправо-вниз. Остальное — как у 0.1.
	{
		const filterOf = (args) => args[args.indexOf('-filter_complex') + 1];
		const expected = (v1Filter) => {
			const [, w, h] = v1Filter.match(/scale=(\d+):(\d+)/) ?? [];
			return v1Filter
				.replace(/(rotate=[^[]*?)\[fg\]/, '$1:c=none[fg]')
				.replace(/overlay=(-?[\d.]+):(-?[\d.]+)/, (_, x, y) => `overlay=x='${x}-(overlay_w-${w})/2':y='${y}-(overlay_h-${h})/2'`);
		};
		for (const [name, input] of [
			['поворот', { bg: ['portrait.mp4'], fg: ['logo.png'], settings: rotated }],
			['поворот + offset BG', { fg: ['full.mov'], settings: rotated, offsetBG: true, originalSoundFG: true }],
		]) {
			const r = await both(input);
			const v1Args = r.v1.ffmpeg[0];
			const v2Args = r.v2.ffmpeg[0];
			expectEqual(`${where}: ${name} — граф`, filterOf(v2Args), expected(filterOf(v1Args)));
			expectEqual(`${where}: ${name} — остальное как у 0.1`, [v2Args.filter((a) => a !== filterOf(v2Args)), r.v2.output, r.v2.getInfo], [v1Args.filter((a) => a !== filterOf(v1Args)), r.v1.output, r.v1.getInfo]);
		}
		expectEqual(
			`${where}: поворот — опорный граф`,
			filterOf((await both({ fg: ['logo.png'], settings: rotated })).v2.ffmpeg[0]),
			"[1:v]setparams=color_trc=bt709:color_primaries=bt709:colorspace=bt709,format=rgba,scale=2100:1250,rotate=0.523599:ow='rotw(0.523599)':oh='roth(0.523599)':c=none[fg];[0:v][fg]overlay=x='-20-(overlay_w-2100)/2':y='33-(overlay_h-1250)/2',format=yuv420p[v]",
		);
		notes.push(`${where}: отличие — поворот: прозрачные углы и вращение вокруг центра слоя (как в окне)`);
	}
	// Фон другой пропорции (4:3 при шаблоне 16:9). Шаблон: слой 1152×648 в центре кадра 1920×1080.
	{
		const filterOf = (args) => args[args.indexOf('-filter_complex') + 1];
		const NORM = '[1:v]setparams=color_trc=bt709:color_primaries=bt709:colorspace=bt709,format=yuva420p,format=rgba,';
		const stretch = { ...base, bgFit: 'stretch', keepFgAspect: false };
		const keep = { ...base, bgFit: 'stretch', keepFgAspect: true };
		const crop = { ...base, bgFit: 'crop', keepFgAspect: false };
		const old = await both({ bg: ['four3.mp4'], settings: stretch });
		expectEqual(`${where}: 4:3, растянуть — как 0.1`, old.v2, old.v1);
		expectEqual(`${where}: 4:3, растянуть — слой искажён (864×648)`, filterOf(old.v2.ffmpeg[0]), `${NORM}scale=864:648[fg];[0:v][fg]overlay=288:216,format=yuv420p[v]`);
		const kept = await both({ bg: ['four3.mp4'], settings: keep });
		expectEqual(`${where}: 4:3, пропорции FG — 864×486 по центру, фон целиком`, filterOf(kept.v2.ffmpeg[0]), `${NORM}scale=864:486[fg];[0:v][fg]overlay=288:297,format=yuv420p[v]`);
		const cropped = await both({ bg: ['four3.mp4'], settings: crop });
		expectEqual(
			`${where}: 4:3, под формат — фон 1440×810 (верх и низ по 135), слой 864×486`,
			filterOf(cropped.v2.ffmpeg[0]),
			`[0:v]crop=1440:810:0:135[bgfit];${NORM}scale=864:486[fg];[bgfit][fg]overlay=288:162,format=yuv420p[v]`,
		);
		// Угол: логотип у правого верхнего края остаётся у края с тем же пропорциональным отступом.
		const corner = structuredClone(keep);
		Object.assign(corner.landscape, { posX: 1560, posY: 60, scaleW: 300, scaleH: 300 });
		const c = await both({ bg: ['four3.mp4'], fg: ['logo.png'], settings: corner });
		expectEqual(`${where}: 4:3, логотип в углу — у края, квадратный`, filterOf(c.v2.ffmpeg[0]).replace(/^.*scale=/, 'scale='), 'scale=225:225[fg];[0:v][fg]overlay=1170:45,format=yuv420p[v]');
		// Широкий фон под формат — режутся бока: 2560×1080 → 1920×1080.
		const wide = fitBackgroundOf(base.landscape, { width: 2560, height: 1080 });
		expectEqual(`${where}: шире формата — режутся бока`, wide, { width: 1920, height: 1080, crop: 'crop=1920:1080:320:0' });
		// Почти квадрат (1080×1060) — шаблон square (у 0.1 — landscape, слой сплющивался).
		const sq = await both({ bg: ['nearsq.mp4'], settings: stretch });
		expectEqual(`${where}: почти квадрат → square`, filterOf(sq.v2.ffmpeg[0]).includes('scale=648:636'), true);
		notes.push(`${where}: отличие — фон другой пропорции: «как есть» с пропорциями FG (умолчание новой ноды) или «под формат» (обрезка по центру); старые настройки — как 0.1; почти квадрат (±5%) — square`);
	}
	// Отличие абсолютной папки: у 0.2 её разбирает общий ctx.output.
	{
		const r = await both({ targetPath: ['/abs/dir'] });
		expectEqual(`${where}: абсолютная папка 0.1`, r.v1.output, [`${WORK}/abs/dir.mp4`]);
		expectEqual(`${where}: абсолютная папка 0.2`, r.v2.output, ['/abs/dir/clip (overlay ***).mp4']);
		expectEqual(`${where}: кроме выходного пути команда та же`, [r.v2.ffmpeg[0].slice(0, -1), r.v2.getInfo], [r.v1.ffmpeg[0].slice(0, -1), r.v1.getInfo]);
		notes.push(`${where}: отличие — абсолютная папка результата используется как есть и получает запасное имя`);
	}
	// Пустые настройки: новая линия имеет рабочее умолчание, 0.1 пропускала шаг.
	{
		const r = await both({ settings: '' });
		expectEqual(`${where}: пустые настройки 0.1`, r.v1.output, []);
		expectEqual(`${where}: пустые настройки 0.2 — один результат`, Array.isArray(r.v2.output) && r.v2.output.length, 1);
		notes.push(`${where}: отличие — пустые/битые настройки заменяются умолчанием`);
	}
}
