// addTitle 0.2 против 0.1: полный машинный шаг на одном PluginContext.
// Сверяются outputs, ffmpeg args+metadata, probe, fs, logs/status, project fonts и сам ASS
// до его finally-удаления. Случайные output/tmp-части маскируются, содержимое ASS — нет.
// Шрифт — репозиторный src/fonts/Montserrat-Regular.otf; fetch возвращает только его байты
// либо локальную ошибку. Сеть, системные шрифты, настоящие ffmpeg/GPU не вызываются.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';
const FONT_PATH = '/fixture/fonts/Montserrat-Regular.otf';
const FONT_DIR = '/fixture/fonts';
const HW_CAPS = { encoders: [{ id: 'h264_nvenc', codec: 'h264', backend: 'cuda', quality_mode: 'cq' }] };

const SRT = '1\n00:00:01,000 --> 00:00:03,200\nHello <i>world</i> from a deterministic subtitle.\n\n2\n00:00:04,000 --> 00:00:05,500\nSecond cue stays here';
const VTT = 'WEBVTT\n\n00:00:00.500 --> 00:00:02.500\nA &amp; B <i>portrait</i>\n\n00:00:03.000 --> 00:00:04.000\nNext line';
const JSON_FULL = JSON.stringify({
	transcription: [{
		text: ' Hello animated world ',
		offsets: { from: 100, to: 1800 },
		tokens: [
			{ text: '[_BEG_]', offsets: { from: 0, to: 50 } },
			{ text: ' Hello', offsets: { from: 100, to: 500 } },
			{ text: ' animated', offsets: { from: 550, to: 1100 } },
			{ text: ' world', offsets: { from: 1150, to: 1800 } },
		],
	}],
});

const DISK = {
	[`${IN}/titles.srt`]: SRT,
	[`${IN}/titles.vtt`]: VTT,
	[`${IN}/full.json`]: JSON_FULL,
	[`${IN}/notes.txt`]: 'не файл титров',
	[`${IN}/empty.srt`]: '',
	[`${IN}/broken.json`]: '{',
};

function videoInfo(o) {
	const swapped = Math.abs(o.rotation ?? 0) % 180 === 90;
	return {
		durationInTimcode: '', rotation: 0, hasVideo: true, hasAudio: true, codec_name: 'h264', pix_fmt: 'yuv420p', fps: 25,
		...o,
		displayWidth: swapped ? o.height : o.width,
		displayHeight: swapped ? o.width : o.height,
	};
}

const MEDIA = {
	[`${IN}/clip.mp4`]: videoInfo({ width: 1920, height: 1080, durationInSeconds: 12.48 }),
	[`${IN}/portrait.mp4`]: videoInfo({ width: 1080, height: 1920, durationInSeconds: 4 }),
	[`${IN}/square.mov`]: videoInfo({ width: 1000, height: 1000, durationInSeconds: 5, codec_name: 'prores' }),
	[`${IN}/phone.MOV`]: videoInfo({ width: 1920, height: 1080, rotation: 90, durationInSeconds: 7.25, codec_name: 'hevc' }),
	[`${IN}/zero.mp4`]: videoInfo({ width: 0, height: 1080, durationInSeconds: 2 }),
};
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`probe fixture: нет ${p}`);
	return MEDIA[p];
};
const isAss = (p) => /(?:^|[\\/])addTitle_\d+\.ass$/.test(p);

/** machineHost + захват текстовых записей и полного аргумента ffmpeg.run. */
function captureHost(harness, opts) {
	const host = harness.machineHost(opts);
	const writes = [];
	const ffmpegMeta = [];
	const write = host.pluginCtx.fs.write.bind(host.pluginCtx.fs);
	host.pluginCtx.fs.write = async (p, text) => {
		writes.push([p, String(text)]);
		return write(p, text);
	};
	const run = host.pluginCtx.ffmpeg.run.bind(host.pluginCtx.ffmpeg);
	host.pluginCtx.ffmpeg.run = async (arg) => {
		ffmpegMeta.push(structuredClone(arg));
		return run(arg);
	};
	return { ...host, writes, ffmpegMeta };
}

function deepMap(value, mapString) {
	if (typeof value === 'string') return mapString(value);
	if (Array.isArray(value)) return value.map((v) => deepMap(v, mapString));
	if (value && typeof value === 'object') {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepMap(v, mapString)]));
	}
	return value;
}

/** Видимый результат прогона; host-owned tmp step отдельно проверяется ниже. */
function snapshot(run, harness) {
	const assPaths = run.writes.map(([p]) => p).filter(isAss);
	const stepTmp = run.calls.mkdir.find((p) => /[\\/]ffw-plugins[\\/]processing[\\/]addTitle-/.test(p)) ?? null;
	const normString = (input) => {
		let s = harness.maskRandom(input);
		for (const ass of assPaths) s = s.split(ass).join('<ASS>');
		if (stepTmp) s = s.split(stepTmp).join('<STEP_TMP>');
		return s;
	};
	const norm = (value) => deepMap(value, normString);
	return {
		output: run.error ? `ошибка: ${run.error}` : norm(run.output),
		ffmpeg: norm(run.calls.ffmpeg),
		ffmpegMeta: norm(run.ffmpegMeta),
		probe: norm(run.calls.getInfo),
		status: norm(run.calls.statusbar),
		logs: norm(run.calls.log),
		fonts: norm(run.fontCalls),
		fs: {
			write: norm(run.calls.write),
			mkdir: norm(run.calls.mkdir.filter((p) => p !== stepTmp)),
			remove: norm(run.calls.remove.filter((p) => p !== stepTmp)),
			files: norm([...run.files.entries()].sort(([a], [b]) => a.localeCompare(b))),
		},
		ass: run.writes.filter(([p]) => isAss(p)).map(([p, text]) => ({ path: normString(p), text })),
	};
}

export default async function addTitleCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const manifest = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const LINE = manifest.version;
	const where = `${ID} ${LINE}`;
	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	expectEqual(`${where}: manifest`, [manifest.apiVersion, manifest.cost, manifest.costUnit], [2, '0', 'run']);
	expectEqual(`${where}: hosts и прежние порты`, [
		v2.node.hosts,
		v2.node.inputs.map((p) => [p.id, p.type, p.required]),
		v2.node.outputs.map((p) => [p.id, p.type]),
	], [
		['machine'],
		[['inputFile', 'video', true], ['inputTitle', ['text', 'title'], true]],
		[['output', 'video']],
	]);
	expectEqual(`${where}: id и виды полей`, v2.node.fields.map((f) => [f.id, f.kind, f.input, f.default]), [
		['targetPath', 'saveTo', true, []],
		['titleSettings', 'window', undefined, {}],
	]);

	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', 'add-title-node-adapter');
	const ui = adapter.uiNodeFromDescription(v2.node);
	const uiProps = Object.fromEntries(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: NODE_WIN связи и выход`, [
		ui.data.output,
		uiProps.inputFile.acceptedTypes,
		uiProps.inputTitle.acceptedTypes,
		uiProps.inputFile.outputType,
		uiProps.targetPath.isInput,
		uiProps.targetPath.acceptedTypes,
		uiProps.titleSettings.controlType,
	], [
		{ sourceProperty: 'inputFile' },
		['video'],
		['string', 'title'],
		'video',
		true,
		['path'],
		'pluginWindow',
	]);

	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		const titleAss = await t.loadTs('kit/media/titleAss/index.ts', 'add-title-upgrade-kit');
		const oldSettings = titleAss.defaultTitleSettings();
		oldSettings.landscape.text.size = 73;
		oldSettings.landscape.background.padding = 19;
		delete oldSettings.landscape.background.paddingX;
		delete oldSettings.landscape.background.paddingY;
		oldSettings.encode = { container: 'mov', codec: 'prores', preset: 'faster', crf: 22, pixFmt: 'yuv422p10le' };
		const upgraded = v2.upgrade({ targetPath: '$clearName', titleSettings: JSON.stringify(oldSettings) }, '0.1');
		expectEqual(`${where}: upgrade JSON 0.1`, upgraded, { targetPath: ['$clearName'], titleSettings: oldSettings });
		for (const empty of ['', null, '{', 'null', '[]', 0]) {
			expectEqual(`${where}: upgrade пустого/битого ${JSON.stringify(empty)}`, v2.upgrade({ titleSettings: empty }, '0.1'), { titleSettings: {}, targetPath: [] });
		}
		const fresh = { titleSettings: 'уже новые' };
		expectEqual(`${where}: upgrade чужой линии`, v2.upgrade(fresh, '0.2'), fresh);
	}

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, ID);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка пропущена`);
		return;
	}
	const titleAss = await t.loadTs('kit/media/titleAss/index.ts', 'add-title-case-kit');
	const runPluginV2Module = await t.loadTs('src/PROCESSING/runPluginV2.ts', 'add-title-runPluginV2');
	const fontBytes = await fs.readFile(path.join(root, 'src/fonts/Montserrat-Regular.otf'));
	const fontBuffer = fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength);

	const base = titleAss.defaultTitleSettings();
	for (const key of ['landscape', 'portrait', 'square']) {
		base[key].text.font = 'Fixture Font';
		base[key].background.enabled = true;
		base[key].background.color = '#102030';
		base[key].background.opacity = 0.65;
		base[key].shadow.enabled = true;
		base[key].shadow.color = '#203040';
	}
	base.landscape.text.size = 64;
	base.portrait.text.size = 72;
	base.square.text.size = 58;

	const fonted = (font) => {
		const settings = structuredClone(base);
		for (const key of ['landscape', 'portrait', 'square']) settings[key].text.font = font;
		return settings;
	};
	const encoded = (encode) => ({ ...structuredClone(base), encode });
	const hardware = encoded({ container: 'mp4', codec: 'h264', preset: 'fast', crf: 18, pixFmt: 'yuv420p', hw: true });
	const original = encoded({ container: 'original', codec: 'h264', preset: 'fast', crf: 18, pixFmt: 'yuv420p' });
	const animated = structuredClone(base);
	for (const key of ['landscape', 'portrait', 'square']) animated[key].animation.type = 'word_highlight';

	const originalFetch = globalThis.fetch;
	globalThis.fetch = async (url) => {
		const value = String(url);
		if (!value.startsWith('fixture:')) throw new Error(`сетевой fetch запрещён в addTitle case: ${value}`);
		if (value.includes('Broken.otf')) return { ok: false, status: 403, statusText: 'Fixture Forbidden', arrayBuffer: async () => new ArrayBuffer(0) };
		if (value !== `fixture:${FONT_PATH}`) return { ok: false, status: 404, statusText: 'Fixture Not Found', arrayBuffer: async () => new ArrayBuffer(0) };
		return { ok: true, status: 200, statusText: 'OK', arrayBuffer: async () => fontBuffer.slice(0) };
	};

	try {
		async function both({
			videos = ['clip.mp4'], titleFiles = ['titles.srt'], settings = base, nextSettings,
			targetPath = [], link, hwCaps = null, ffmpegError = false, description,
		} = {}) {
			const paths = (list) => list.map((name) => name.startsWith('/') ? name : `${IN}/${name}`);
			const inputFile = paths(videos);
			const inputTitle = paths(titleFiles);
			const common = {
				id: 'n1', targetPath,
				import: { inputFile, inputTitle, ...(link ? { targetPath: Array.isArray(link) ? link : [link] } : {}) },
			};
			const desc = description ?? harness.machineDescription();
			const oldSettings = typeof settings === 'string' || settings === null ? settings : JSON.stringify(settings);

			const fontCallsFor = () => {
				const calls = [];
				return {
					calls,
					service: {
						ensure: async (name, projectPath) => {
							calls.push(['ensure', name, projectPath]);
							if (name.startsWith('Missing')) return null;
							if (name === 'Broken Font') return { name: 'Broken', path: '/fixture/fonts/Broken.otf', loadable: true };
							return { name: 'Montserrat-Regular', path: FONT_PATH, loadable: true };
						},
						dir: async () => {
							calls.push(['dir']);
							return '/app/fonts';
						},
						projectDir: (projectPath) => {
							calls.push(['projectDir', projectPath]);
							return `${projectPath}/options/fonts`;
						},
					},
				};
			};
			const oldFonts = fontCallsFor();
			const nextFonts = fontCallsFor();
			const options = (fonts) => ({
				probe,
				files: DISK,
				fs: { toFetchUrl: (p) => `fixture:${p}` },
				ffmpeg: ffmpegError ? async () => { throw new Error('fixture ffmpeg failure'); } : undefined,
				machine: { hwCaps, fonts },
			});

			const old = { ...captureHost(harness, options(oldFonts.service)), fontCalls: oldFonts.calls };
			let oldOutput = null;
			let oldError = null;
			try {
				oldOutput = await v1({ ...structuredClone(common), titleSettings: oldSettings }, desc, old.pluginCtx);
			} catch (e) {
				oldError = e instanceof Error ? e.message : String(e);
			}

			const nextHost = captureHost(harness, options(nextFonts.service));
			let newOutput = null;
			let newError = null;
			try {
				newOutput = await runPluginV2Module.runPluginV2({
					execObj: { ...structuredClone(common), titleSettings: nextSettings === undefined ? settings : nextSettings },
					node: v2.node,
					run: v2.run,
					pluginCtx: nextHost.pluginCtx,
					runId: 'processing',
					description: desc,
				});
			} catch (e) {
				newError = e instanceof Error ? e.message : String(e);
			}
			const next = { ...nextHost, output: newOutput, error: newError, fontCalls: nextFonts.calls };
			const previous = { ...old, output: oldOutput, error: oldError };
			return { v1: snapshot(previous, harness), v2: snapshot(next, harness), raw: { old: previous, next } };
		}

		const scenarios = [
			['SRT landscape CPU', {}],
			['VTT portrait', { videos: ['portrait.mp4'], titleFiles: ['titles.vtt'] }],
			['JSONFull square + word highlight', { videos: ['square.mov'], titleFiles: ['full.json'], settings: animated }],
			['rotation 90 и original container', { videos: ['phone.MOV'], settings: original }],
			['несколько видео и форматов', { videos: ['clip.mp4', 'portrait.mp4', 'square.mov'] }],
			['несколько титров: первый подходящий', { titleFiles: ['notes.txt', 'titles.vtt', 'titles.srt'] }],
			['путь частями', { targetPath: ['out', '$clearName'] }],
			['путь со связи', { targetPath: ['$clearName'], link: '/links/dir' }],
			['запасное имя со связи', { link: '/links/dir' }],
			['абсолютная папка 0.1', { targetPath: ['/abs/dir'] }],
			['абсолютный путь и имя 0.1', { targetPath: ['/abs/dir', '$clearName'] }],
			['абсолютный путь со связью 0.1', { targetPath: ['/abs/dir', '$clearName'], link: '/links/dir' }],
			['относительный ./ путь 0.1', { targetPath: ['./sub', '$clearName'] }],
			['относительный ../ путь 0.1', { targetPath: ['../renders', '$clearName'] }],
			['относительный ../ путь со связью 0.1', { targetPath: ['../renders', '$clearName'], link: '/links/dir' }],
			['маска раскрывается в absolute 0.1', { targetPath: ['$projectPathGD', 'OUT', '$clearName'] }],
			['последняя относительная часть без fallback 0.1', { targetPath: ['out', '../clip'] }],
			['GPU NVENC', { settings: hardware, hwCaps: HW_CAPS }],
			['GPU без пробы → CPU', { settings: hardware }],
			['нет видео: прежний пустой результат', { videos: [] }],
			['нет титров', { titleFiles: [] }],
			['неподходящий вход титров', { titleFiles: ['notes.txt'] }],
			['отсутствующий файл титров', { titleFiles: ['missing.srt'] }],
			['пустой SRT', { titleFiles: ['empty.srt'] }],
			['битый JSONFull', { titleFiles: ['broken.json'] }],
			['ошибка probe', { videos: ['probe-error.mp4'] }],
			['нулевые стороны кадра', { videos: ['zero.mp4'] }],
			['settings null', { settings: null }],
			['пустая строка settings', { settings: '' }],
			['битый JSON settings', { settings: '{' }],
			['JSON {} settings сохраняет ошибку normalize', { settings: '{}' }],
			['отсутствующий шрифт', { settings: fonted('Missing Font') }],
			['отсутствующий шрифт без project path', { settings: fonted('Missing Font'), description: harness.machineDescription({ projectPathGD: '' }) }],
			['ошибка resolveAssFontName', { settings: fonted('Broken Font') }],
			['ошибка ffmpeg + finally ASS', { ffmpegError: true }],
		];
		let compared = 0;
		for (const [name, input] of scenarios) {
			const r = await both(input);
			expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
			compared++;
		}

		// Декларативный {} нового поля соответствует пустой строке 0.1, а не рабочему умолчанию.
		{
			const r = await both({ settings: '', nextSettings: {} });
			expectEqual(`${where}: пустой объект = пустые настройки 0.1`, r.v2, r.v1);
			expectEqual(`${where}: пустой объект — опорная ошибка`, r.v2.output, 'ошибка: [addTitle] Настройки титров не заданы — нечего накладывать.');
		}

		// Опорные output/ASS/ffmpeg: два одинаково пустых результата не считаются успехом.
		{
			const r = await both();
			const out = `${WORK}/clip (***).mp4`;
			expectEqual(`${where}: опорный output`, r.v2.output, [out]);
			expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg, [[
				'-y', '-i', `${IN}/clip.mp4`, '-vf', `ass=<ASS>:fontsdir=${FONT_DIR}`,
				'-c:a', 'copy', '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', out,
			]]);
			expectEqual(`${where}: опорный probe`, r.v2.probe, [`${IN}/clip.mp4`]);
			expectEqual(`${where}: ASS реально построен`, [
				r.v2.ass.length,
				r.v2.ass[0]?.text.includes('[V4+ Styles]'),
				r.v2.ass[0]?.text.includes('Style: Default,Montserrat,64,'),
				r.v2.ass[0]?.text.includes('PlayResX: 1920'),
				r.v2.ass[0]?.text.includes('Dialogue:'),
				r.v2.ass[0]?.text.includes('Hello'),
			], [1, true, true, true, true, true]);
			const actualAss = r.raw.next.writes[0][0];
			const actualOut = r.raw.next.output[0];
			const graph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
			expectEqual(`${where}: graph.js = run`, graph.buildGraph({ titleSettings: base }, {
				inputFile: `${IN}/clip.mp4`, outputFile: actualOut, assFile: actualAss, fontsDir: FONT_DIR,
			}, null), r.raw.next.calls.ffmpeg[0]);
			expectEqual(`${where}: ASS удалён после успеха`, [
				r.raw.next.calls.remove.includes(actualAss),
				[...r.raw.next.files.keys()].some(isAss),
			], [true, false]);
			expectEqual(`${where}: project fonts.ensure`, r.v2.fonts.filter((c) => c[0] === 'ensure'), [['ensure', 'Fixture Font', '/gd/Main/Proj']]);
		}

		{
			const pathCases = [
				[{ targetPath: ['/abs/dir'] }, [`${WORK}/abs/dir.mp4`]],
				[{ targetPath: ['/abs/dir', '$clearName'] }, [`${WORK}/abs/dir/clip.mp4`]],
				[{ targetPath: ['/abs/dir', '$clearName'], link: '/links/dir' }, ['/links/dir/abs/dir/clip.mp4']],
				[{ targetPath: ['./sub', '$clearName'] }, [`${WORK}/sub/clip.mp4`]],
				[{ targetPath: ['../renders', '$clearName'] }, ['/work/Main/Proj/renders/clip.mp4']],
				[{ targetPath: ['../renders', '$clearName'], link: '/links/dir' }, ['/links/renders/clip.mp4']],
				[{ targetPath: ['$projectPathGD', 'OUT', '$clearName'] }, [`${WORK}/gd/Main/Proj/OUT/clip.mp4`]],
				[{ targetPath: ['out', '../clip'] }, [`${WORK}/clip.mp4`]],
			];
			for (const [input, expected] of pathCases) {
				const r = await both(input);
				expectEqual(`${where}: опорный прежний путь ${JSON.stringify(input)}`, r.v2.output, expected);
			}
		}

		{
			const r = await both({ videos: ['phone.MOV'] });
			expectEqual(`${where}: rotation в ASS и журнале`, [
				r.v2.ass[0]?.text.includes('PlayResX: 1080'),
				r.v2.ass[0]?.text.includes('PlayResY: 1920'),
				r.v2.logs.some(([, text]) => text.includes('поток 1920×1080, поворот 90°')),
			], [true, true, true]);
		}

		{
			const gpu = await both({ settings: hardware, hwCaps: HW_CAPS });
			const args = gpu.v2.ffmpeg[0];
			expectEqual(`${where}: опорный GPU`, args.slice(args.indexOf('-c:v'), -1), [
				'-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '18', '-b:v', '0', '-pix_fmt', 'yuv420p',
			]);
			const cpu = await both({ settings: hardware });
			expectEqual(`${where}: GPU fallback CPU`, cpu.v2.ffmpeg[0].includes('libx264'), true);
		}

		{
			const r = await both({ ffmpegError: true });
			expectEqual(`${where}: ffmpeg ошибка не проглатывается`, r.v2.output, 'ошибка: fixture ffmpeg failure');
			expectEqual(`${where}: ffmpeg ошибка в журнале`, r.v2.logs.at(-1), ['error', '[addTitle] ffmpeg не справился: Error: fixture ffmpeg failure']);
			const actualAss = r.raw.next.writes[0]?.[0];
			expectEqual(`${where}: ASS удалён после ошибки`, [
				Boolean(actualAss),
				actualAss ? r.raw.next.calls.remove.includes(actualAss) : false,
				[...r.raw.next.files.keys()].some(isAss),
			], [true, true, false]);
		}

		// Переносимое окно: шрифт/ASS, temp+frame finally, queue и пресеты на конкретных моках.
		{
			const previewModule = await t.loadTs('plugins-dev/addTitle/useTitleAssPreview.ts', 'add-title-window-preview');
			const presetModule = await t.loadTs('plugins-dev/addTitle/presets.ts', 'add-title-window-presets');
			const queueModule = await t.loadTs('kit/plugin/previewQueue.ts', 'add-title-window-preview-queue');
			const calls = { ensure: [], load: [], tempWrite: [], tempRemove: [], frame: [], stash: [] };
			const tempFiles = new Map();
			let failFrame = false;
			const presetFiles = new Map();
			const host = {
				fonts: async () => [{ family: 'Montserrat-Regular', name: 'Montserrat-Regular', path: FONT_PATH }],
				fontFiles: {
					ensureInProject: async (name) => { calls.ensure.push(name); return { family: 'Montserrat-Regular', name: 'Montserrat-Regular', path: FONT_PATH }; },
					load: async (p) => { calls.load.push(p); return { family: 'Montserrat-Regular', url: `fixture:${FONT_PATH}` }; },
					stashInProject: async (names) => { calls.stash.push(names); return true; },
				},
				temp: {
					writeText: async (name, content) => { const p = `/window-tmp/${name}`; calls.tempWrite.push([p, content]); tempFiles.set(p, content); return p; },
					remove: async (p) => { calls.tempRemove.push(p); tempFiles.delete(p); },
				},
				frame: async (spec) => { calls.frame.push(spec); if (failFrame) throw new Error('window frame fixture failure'); return 'asset:exact-frame'; },
				presets: {
					list: async (kind) => { const raw = presetFiles.get(`${kind}:index`); return raw ? JSON.parse(raw) : []; },
					read: async (kind, id) => presetFiles.get(`${kind}:${id}`) ?? null,
					write: async (kind, id, content) => { presetFiles.set(`${kind}:${id}`, content); return true; },
					remove: async (kind, id) => { presetFiles.delete(`${kind}:${id}`); return true; },
				},
			};
			const prepared = await previewModule.prepareTitleAssPreview(host, base.landscape, 'Preview text', 960, 540);
			const preparedAgain = await previewModule.prepareTitleAssPreview(host, base.landscape, 'Preview text', 960, 540);
			expectEqual(`${where}: окно — проектный шрифт и ASS`, [
				prepared.fontName, prepared.fontPath, prepared.fontsDir, prepared.graphKey === preparedAgain.graphKey,
				prepared.content.includes('PlayResX: 960'), prepared.content.includes('PlayResY: 540'),
				prepared.content.includes('Style: Default,Montserrat,32,'), prepared.content.includes('Preview text'),
			], ['Montserrat', FONT_PATH, FONT_DIR, true, true, true, true, true]);
			expectEqual(`${where}: окно — ensure/load шрифта`, [calls.ensure[0], calls.load[0]], ['Fixture Font', FONT_PATH]);

			const url = await previewModule.renderTitleAssFrame(host, prepared, 1.25, 5, new AbortController().signal);
			expectEqual(`${where}: окно — точный frame spec`, [url, calls.frame.at(-1)], ['asset:exact-frame', {
				inputs: [{ port: 'inputFile', seek: 1.25 }],
				filterGraph: `ass=/window-tmp/fsm-title-preview-${prepared.graphKey}-5-1250.ass:fontsdir=${FONT_DIR}`,
				complex: false, time: 1.25, maxDim: null,
			}]);
			expectEqual(`${where}: окно — ASS записан и удалён после success`, [
				calls.tempWrite.at(-1)[1] === prepared.content,
				calls.tempRemove.includes(calls.tempWrite.at(-1)[0]), tempFiles.size,
			], [true, true, 0]);

			failFrame = true;
			let frameError = '';
			try { await previewModule.renderTitleAssFrame(host, prepared, 2, 6, new AbortController().signal); }
			catch (e) { frameError = e.message; }
			failFrame = false;
			expectEqual(`${where}: окно — finally temp после ошибки frame`, [frameError, calls.tempRemove.at(-1) === calls.tempWrite.at(-1)[0], tempFiles.size], ['window frame fixture failure', true, 0]);

			const queue = queueModule.createPreviewQueue({
				duration: 4, cellCount: 8, graphKey: prepared.graphKey, debounceMs: 0,
				render: (frame) => previewModule.renderTitleAssFrame(host, prepared, frame.time, frame.cellIndex, frame.signal),
			});
			queue.requestFrame(1);
			await new Promise((resolve) => setTimeout(resolve, 20));
			const queueState = queue.getSnapshot();
			expectEqual(`${where}: окно — previewQueue готовый кадр и temp cleanup`, [queueState.frameState, queueState.frameUrl, queueState.cellStates[2], tempFiles.size], ['ready', 'asset:exact-frame', 'ready', 0]);
			queue.dispose();

			// Ручная подложка: точный ASS-кадр идёт в host.frame с явным path (полный паритет TitleEdit).
			{
				const specs = [];
				const manualHost = { ...host, frame: async (spec) => { specs.push(spec); return 'asset:manual-frame'; } };
				const url = await previewModule.renderTitleAssFrame(manualHost, await previewModule.prepareTitleAssPreview(host, base.landscape, 'Ручная подложка', 1920, 1080), 3.5, 14, new AbortController().signal, { path: '/local/project/IN/manual.mp4' });
				expectEqual(`${where}: окно — ручная подложка получает точный кадр`, [url, specs.length, specs[0]?.inputs, specs[0]?.filterGraph.startsWith('ass='), tempFiles.size], ['asset:manual-frame', 1, [{ path: '/local/project/IN/manual.mp4', seek: 3.5 }], true, 0]);
			}

			const saved = await presetModule.saveNewPreset(host.presets, 'Hero', 'desc', base, 'data:image/png;base64,fixture');
			expectEqual(`${where}: пресет — данные и index`, [
				/^title_\d+_[a-z0-9]{5}$/.test(saved.id),
				(await presetModule.loadPresetData(host.presets, saved.id)).landscape.text.size,
				await presetModule.loadPresetIndex(host.presets),
			], [true, 64, [saved]]);
			await presetModule.updatePreset(host.presets, saved.id, 'Renamed', 'next', { ...base, portrait: { ...base.portrait, text: { ...base.portrait.text, size: 91 } } }, 'preview2');
			expectEqual(`${where}: пресет — update`, [
				(await presetModule.loadPresetIndex(host.presets))[0],
				(await presetModule.loadPresetData(host.presets, saved.id)).portrait.text.size,
			], [{ ...saved, name: 'Renamed', description: 'next', preview: 'preview2' }, 91]);
			await presetModule.deletePreset(host.presets, saved.id);
			expectEqual(`${where}: пресет — delete data`, await presetModule.loadPresetData(host.presets, saved.id), null);
			await presetModule.savePresetIndex(host.presets, []);
			expectEqual(`${where}: пресет — index delete`, await presetModule.loadPresetIndex(host.presets), []);
		}

		notes.push(`${where}: полные output/ffmpeg+metadata/probe/fs/logs/status/fonts/ASS совпали с 0.1 — ${compared + 1} сценариев; репозиторный OTF, без сети и настоящего ffmpeg/GPU`);
	} finally {
		globalThis.fetch = originalFetch;
	}

	// Production window.js: полное TitleEdit-окно монтируется с недоступным host (сайт/заглушка),
	// с настройками и без них; в бандле нет команд программы, сторов и src.
	{
		const reactModule = await import('react');
		const jsxRuntime = await import('react/jsx-runtime');
		const { renderToStaticMarkup } = await import('react-dom/server');
		const React = reactModule.default ?? reactModule;
		const previousHost = globalThis.__ffwHost;
		globalThis.__ffwHost = { React, jsxRuntime };
		const calls = { fonts: 0, resolve: 0, frame: 0, temp: 0, presets: 0, ensure: 0, stash: 0 };
		const unavailable = {
			frame: async () => { calls.frame++; return null; },
			inputUrl: async () => null,
			probe: async () => null,
			fonts: async () => { calls.fonts++; return []; },
			media: { pick: async () => [], input: async () => null, resolve: async () => { calls.resolve++; return null; }, url: async () => null, audio: async () => null },
			fileKinds: async () => ({}),
			hardware: async () => null,
			fontFiles: { load: async () => null, ensureInProject: async () => { calls.ensure++; return null; }, stashInProject: async () => { calls.stash++; return false; } },
			temp: { writeText: async () => { calls.temp++; return null; }, remove: async () => {} },
			presets: { list: async () => { calls.presets++; return []; }, read: async () => null, write: async () => false, remove: async () => false },
		};
		try {
			const production = await import(pathToFileURL(path.join(v2.dir, 'window.js')).href + `?case=${Date.now()}`);
			const configured = await (async () => { const m = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href); return m; })();
			expectEqual(`${where}: production graph.js exports`, [typeof configured.buildGraph, typeof configured.buildTitleAssFilter], ['function', 'function']);
			let writes = 0;
			const html = renderToStaticMarkup(React.createElement(production.default, { value: base, onChange: () => { writes++; }, inputs: [], host: unavailable, lang: 'ru' }));
			const emptyHtml = renderToStaticMarkup(React.createElement(production.default, { value: {}, onChange: () => { writes++; }, inputs: [], host: unavailable, lang: 'ru' }));
			// Секции прежней панели, форматы, пресеты и заглушка без входа — всё на месте.
			expectEqual(`${where}: production title-окно монтируется с настройками`, [html.includes('Landscape'), html.includes('Portrait'), html.includes('Square'), html.length > 2000, writes], [true, true, true, true, 0]);
			// Без сохранённых настроек окно, как прежний TitleEdit, показывает редактор с умолчанием
			// (черновик до onChange) и заглушку превью — и ничего не записывает в граф.
			expectEqual(`${where}: production title-окно без настроек — редактор-черновик и заглушка превью`, [
				emptyHtml.includes('Text'), emptyHtml.includes('Background'), emptyHtml.includes('Outline'), emptyHtml.includes('Shadow'), emptyHtml.includes('Animation'),
				emptyHtml.includes('Видео для превью'), writes,
			], [true, true, true, true, true, true, 0]);
		} finally {
			if (previousHost === undefined) delete globalThis.__ffwHost; else globalThis.__ffwHost = previousHost;
		}
		await new Promise((resolve) => setImmediate(resolve));
		const windowCode = await fs.readFile(path.join(v2.dir, 'window.js'), 'utf8');
		expectEqual(`${where}: production title-окно без commands/сторов/src/process`, [
			/commands\.|useProcessingStatus_store|typeOfFile_store|pathPattern_store|src\/NODE_WIN|@\/Utils/.test(windowCode),
			/\bprocess\.env\b/.test(windowCode),
		], [false, false]);
		notes.push(`${where}: production window.js смонтирован с unavailable-host (с настройками и без); бандл без команд, сторов и process`);
	}
}
