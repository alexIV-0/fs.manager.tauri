// keyingFFmpeg 0.2 против 0.1: одинаковые входы, настройки и подменённые сервисы.
// Сверяются ffmpeg args, выходы и probe; случайная часть запасного имени маскируется
// harness.maskRandom. Отдельно проверяются upgrade, опорная команда и отличие ctx.output.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';

const BASE = {
	chromakey: { enabled: true, color: '#00ff00', similarity: 0.1, blend: 0, yuv: false },
	colorkey: { enabled: false, color: '#00ff00', similarity: 0.1, blend: 0 },
	lumakey: { enabled: false, threshold: 0, tolerance: 0.1, softness: 0 },
	despill: { enabled: false, color: '#00ff00', mix: 0.5, expand: 0, brightness: 0 },
	edge: { erosion: 0, dilation: 0, blur: 0 },
};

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
	[`${IN}/clip.mp4`]: videoInfo({ width: 1920, height: 1080, durationInSeconds: 12.48, hasAudio: true }),
	[`${IN}/silent.mov`]: videoInfo({ width: 1280, height: 720, durationInSeconds: 4, codec_name: 'prores' }),
	[`${IN}/phone.MOV`]: videoInfo({ width: 1920, height: 1080, rotation: 90, durationInSeconds: 7.2, hasAudio: true, codec_name: 'hevc' }),
	[`${IN}/still.PNG`]: videoInfo({ width: 800, height: 600, durationInSeconds: 0.04, codec_name: 'png', pix_fmt: 'rgba' }),
	[`${IN}/still2.png`]: videoInfo({ width: 640, height: 640, durationInSeconds: 0.04, codec_name: 'png', pix_fmt: 'rgba' }),
};
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`нет ${p}`);
	return MEDIA[p];
};
const maskArgs = (calls, maskRandom) => calls.map((args) => args.map((arg) => maskRandom(arg)));

export default async function keyingCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// upgrade: комбинированное свойство 0.1 разделяется, но id медиа-входа остаётся прежним.
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		const old = { ...BASE, filePath: 'options/preview.mov', encode: { container: 'mov', codec: 'prores', preset: 'faster', crf: 22, pixFmt: 'yuva444p10le', alpha: true } };
		const upgraded = v2.upgrade({ keyingFFmpeg: JSON.stringify(old), targetPath: 'out' }, '0.1');
		expectEqual(`${where}: upgrade JSON 0.1`, [upgraded.targetPath, upgraded.keyingFFmpeg, upgraded.keyingSettings.chromakey, upgraded.keyingSettings.filePath, upgraded.keyingSettings.encode.codec], [['out'], undefined, BASE.chromakey, 'options/preview.mov', 'prores']);
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { targetPath: [], keyingSettings: {} });
		expectEqual(`${where}: upgrade битого JSON`, v2.upgrade({ keyingFFmpeg: '{' }, '0.1'), { targetPath: [], keyingSettings: {} });
		const fresh = { keyingSettings: 'уже новые' };
		expectEqual(`${where}: upgrade чужой линии`, v2.upgrade(fresh, '0.2'), fresh);
	}
	expectEqual(`${where}: id входа и полей`, [...v2.node.inputs.map((p) => p.id), ...v2.node.fields.map((f) => f.id)], ['keyingFFmpeg', 'targetPath', 'keyingSettings']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	expectEqual(`${where}: окно хранит объект`, [v2.node.fields.find((f) => f.id === 'keyingSettings')?.kind, v2.node.fields.find((f) => f.id === 'keyingSettings')?.default], ['window', {}]);
	expectEqual(`${where}: тип выхода как accepted 0.1`, v2.node.outputs[0].type, ['video', 'image']);

	// Оконные помощники: настоящие алгоритмы на моках, не проверка одного import.
	{
		const utils = await t.loadTs('plugins-dev/keyingFFmpeg/previewUtils.ts', 'keying-window-utils');
		const mediaHelpers = await t.loadTs('kit/media/windowMedia.ts', 'keying-window-media');
		const graph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);

		// Точный кадр: порт подключённого входа либо { path } ручного/сохранённого файла — тот же graph, что run.
		const portSpec = utils.keyingFrameSpec(BASE, mediaHelpers.portTarget('keyingFFmpeg'), 3.25);
		const manualSpec = utils.keyingFrameSpec(BASE, mediaHelpers.pathTarget('/manual/movie.mov'), 3.25);
		expectEqual(`${where}: точный кадр входа тем же graph`, [portSpec.inputs, portSpec.filterGraph, portSpec.time, portSpec.maxDim, portSpec.complex], [[{ port: 'keyingFFmpeg', seek: 3.25 }], graph.buildKeyingFilterString(BASE), 3.25, null, false]);
		expectEqual(`${where}: точный кадр ручного файла по path`, [manualSpec.inputs, manualSpec.filterGraph], [[{ path: '/manual/movie.mov', seek: 3.25 }], graph.buildKeyingFilterString(BASE)]);
		expectEqual(`${where}: path без port; без источника inputs пуст`, [Object.keys(manualSpec.inputs[0]).sort(), utils.keyingFrameSpec(BASE, null, 3.25).inputs, mediaHelpers.frameInputsOf(null, 1)], [['path', 'seek'], [], []]);
		expectEqual(`${where}: прежняя сетка render-bar`, [utils.keyingCellCount(0), utils.keyingCellCount(1), utils.keyingCellCount(12.48), utils.keyingCellCount(1000)], [1, 20, 50, 600]);
		expectEqual(`${where}: cellStates без ложной готовности`, utils.keyingLegacyCellStates({ 0: 'ready', 1: 'loading', 2: 'error', 3: 'idle' }), { 0: 'cached', 1: 'approx', 2: 'approx' });
		expectEqual(`${where}: слияние полос render-bar`, utils.mergeKeyingCells({ 0: 'cached', 1: 'cached', 3: 'approx' }, 10, 5), [{ start: 0, end: 4, state: 'cached' }, { start: 6, end: 8, state: 'approx' }]);
		expectEqual(`${where}: RGBA координаты и HEX`, [utils.keyingPixelCoordinates({ x: 55, y: 45 }, { left: 10, top: 10 }, { x: 5, y: 5, scale: 2 }, { w: 30, h: 30 }), utils.keyingPixelCoordinates({ x: 500, y: 45 }, { left: 10, top: 10 }, { x: 5, y: 5, scale: 2 }, { w: 30, h: 30 }), utils.rgbaHex({ r: 18, g: 52, b: 86 })], [{ x: 20, y: 15 }, null, '#123456']);
		expectEqual(`${where}: вход выигрывает у сохранённого файла`, [mediaHelpers.shouldResolveSavedMedia(true, false), mediaHelpers.shouldResolveSavedMedia(false, false), mediaHelpers.shouldResolveSavedMedia(false, true)], [false, true, false]);

		// media.pick / media.resolve: локальный путь + URL + storedPath для настроек (внутри проекта — относительный).
		const mediaCalls = { pick: [], resolve: [], url: [], input: [], inputUrl: [] };
		const mediaHost = { inputUrl: async (p) => { mediaCalls.inputUrl.push(p); return 'asset:poster.jpg'; }, media: {
			pick: async (opts) => { mediaCalls.pick.push(opts); return [{ path: '/proj/media/movie.mov', name: 'movie.mov', url: null, storedPath: 'media/movie.mov' }]; },
			input: async (p) => { mediaCalls.input.push(p); return null; },
			resolve: async (p) => { mediaCalls.resolve.push(p); return { path: `/proj/${p}`, name: 'saved.png', url: null, storedPath: p }; },
			url: async (p) => { mediaCalls.url.push(p); return `asset:${p}`; },
		} };
		const picked = await mediaHelpers.pickWindowMedia(mediaHost, ['mov']);
		expectEqual(`${where}: ручной pick + url + storedPath`, picked, { path: '/proj/media/movie.mov', name: 'movie.mov', url: 'asset:/proj/media/movie.mov', storedPath: 'media/movie.mov' });
		expectEqual(`${where}: сохранённый resolve + url + storedPath`, await mediaHelpers.resolveWindowMedia(mediaHost, 'media/saved.png'), { path: '/proj/media/saved.png', name: 'saved.png', url: 'asset:/proj/media/saved.png', storedPath: 'media/saved.png' });
		expectEqual(`${where}: media API args`, [mediaCalls.pick, mediaCalls.resolve, mediaCalls.url], [[{ multiple: false, extensions: ['mov'] }], ['media/saved.png'], ['/proj/media/movie.mov', '/proj/media/saved.png']]);
		expectEqual(`${where}: в настройки пишется storedPath`, [mediaHelpers.storedPathToSave(picked), mediaHelpers.storedPathToSave({ path: '/abs/out.mov', name: 'out.mov', url: null, storedPath: '/abs/out.mov' }), mediaHelpers.storedPathToSave({ path: '/abs/fallback.mov', name: 'fallback.mov', url: null })], ['media/movie.mov', '/abs/out.mov', '/abs/fallback.mov']);

		// media.input: исходный поток подключённого входа; inputUrl — только постер-fallback.
		const streamMedia = { path: '/in/clip.mp4', name: 'clip.mp4', url: 'asset:/in/clip.mp4', storedPath: 'IN/clip.mp4' };
		const streamHost = { media: { input: async (p) => { mediaCalls.input.push(p); return streamMedia; } }, inputUrl: async () => { throw new Error('постер не нужен'); } };
		expectEqual(`${where}: media.input даёт поток без постера`, await mediaHelpers.inputWindowMedia(streamHost, 'keyingFFmpeg'), { media: streamMedia, posterUrl: null });
		const noUrlMedia = { path: '/in/clip.mp4', name: 'clip.mp4', url: null, storedPath: 'IN/clip.mp4' };
		const posterHost = { media: { input: async () => noUrlMedia }, inputUrl: async (p) => { mediaCalls.inputUrl.push(p); return 'asset:poster.jpg'; } };
		expectEqual(`${where}: без потока — постер и путь`, [await mediaHelpers.inputWindowMedia(posterHost, 'keyingFFmpeg'), mediaCalls.inputUrl], [{ media: noUrlMedia, posterUrl: 'asset:poster.jpg' }, ['keyingFFmpeg']]);
		expectEqual(`${where}: media.input null / отказ / старый host`, [
			await mediaHelpers.inputWindowMedia({ media: { input: async () => null }, inputUrl: async () => null }, 'keyingFFmpeg'),
			await mediaHelpers.inputWindowMedia({ media: { input: async () => { throw new Error('no input'); } }, inputUrl: async () => { throw new Error('no poster'); } }, 'keyingFFmpeg'),
			await mediaHelpers.inputWindowMedia({ media: {}, inputUrl: async () => 'asset:poster.jpg' }, 'keyingFFmpeg'),
		], [{ media: null, posterUrl: null }, { media: null, posterUrl: null }, { media: null, posterUrl: 'asset:poster.jpg' }]);

		// Приоритет источника как в 0.1: ручной (липкий) → вход → сохранённый файл → пусто.
		const manualMedia = { path: '/m.mov', name: 'm.mov', url: 'asset:m', storedPath: 'm.mov' };
		const savedMedia = { path: '/proj/s.png', name: 's.png', url: 'asset:s', storedPath: 's.png' };
		const state = { manual: null, connected: true, connectedName: 'clip.mp4', input: { media: streamMedia, posterUrl: null }, port: 'keyingFFmpeg', savedPath: 's.png', saved: savedMedia };
		const sel = (patch = {}) => mediaHelpers.selectWindowSource({ ...state, ...patch });
		const inputKey = JSON.stringify(['input', 'keyingFFmpeg', 'clip.mp4']);
		expectEqual(`${where}: вход`, sel(), { kind: 'input', status: 'ready', key: inputKey, name: 'clip.mp4', path: '/in/clip.mp4', url: 'asset:/in/clip.mp4', posterUrl: null, target: { kind: 'port', port: 'keyingFFmpeg' } });
		expectEqual(`${where}: ручной перекрывает вход и сохранённый`, sel({ manual: manualMedia }), { kind: 'manual', status: 'ready', key: JSON.stringify(['manual', '/m.mov']), name: 'm.mov', path: '/m.mov', url: 'asset:m', posterUrl: null, target: { kind: 'path', path: '/m.mov' } });
		expectEqual(`${where}: без входа — сохранённый файл`, sel({ connected: false }), { kind: 'saved', status: 'ready', key: JSON.stringify(['saved', '/proj/s.png']), name: 's.png', path: '/proj/s.png', url: 'asset:s', posterUrl: null, target: { kind: 'path', path: '/proj/s.png' } });
		expectEqual(`${where}: вход грузится — точный кадр уже доступен по порту`, [sel({ input: null }).status, sel({ input: null }).target, sel({ input: null }).key], ['loading', { kind: 'port', port: 'keyingFFmpeg' }, inputKey]);
		expectEqual(`${where}: вход только постер`, sel({ input: { media: { ...streamMedia, url: null }, posterUrl: 'asset:poster.jpg' } }), { kind: 'input', status: 'ready', key: inputKey, name: 'clip.mp4', path: '/in/clip.mp4', url: null, posterUrl: 'asset:poster.jpg', target: { kind: 'port', port: 'keyingFFmpeg' } });
		expectEqual(`${where}: вход без файла`, sel({ input: { media: null, posterUrl: null } }), { kind: 'input', status: 'unavailable', key: inputKey, name: 'clip.mp4', path: null, url: null, posterUrl: null, target: null });
		expectEqual(`${where}: сохранённый грузится / недоступен / пусто`, [sel({ connected: false, saved: undefined }).status, sel({ connected: false, saved: undefined }).target, sel({ connected: false, saved: null }).status, sel({ connected: false, saved: null }).name, sel({ connected: false, saved: null }).target, mediaHelpers.selectWindowSource({ manual: null, connected: false, connectedName: '', input: null, port: 'keyingFFmpeg', savedPath: '', saved: undefined })], ['loading', null, 'unavailable', 's.png', null, { kind: 'idle', status: 'idle', key: '', name: '', path: null, url: null, posterUrl: null, target: null }]);

		// Очередь: ручной файл получает точный кадр по { path }; кеш и отмена устаревшего.
		const previewQueue = await t.loadTs('kit/plugin/previewQueue.ts', 'keying-window-queue');
		const renders = [];
		const queue = previewQueue.createPreviewQueue({ duration: 12.48, cellCount: 50, graphKey: 'keying-manual', debounceMs: 0, render: async (frame) => { renders.push(utils.keyingFrameSpec(BASE, mediaHelpers.pathTarget('/m.mov'), frame.time).inputs[0]); return `frame:${frame.time}`; } });
		const tick = () => new Promise((resolve) => setImmediate(resolve));
		queue.requestFrame(1.25);
		await tick();
		expectEqual(`${where}: previewQueue кадр ручного файла`, [renders, queue.getSnapshot().frameUrl, queue.getSnapshot().frameState, queue.getSnapshot().cellStates[previewQueue.previewCellForTime(1.25, 12.48, 50)]], [[{ path: '/m.mov', seek: 1.25 }], 'frame:1.25', 'ready', 'ready']);
		queue.requestFrame(1.25);
		await tick();
		expectEqual(`${where}: previewQueue cache`, renders.length, 1);
		const staleRenders = [];
		const stale = previewQueue.createPreviewQueue({ duration: 10, cellCount: 10, graphKey: 'keying-stale', debounceMs: 0, render: (frame) => new Promise((resolve) => staleRenders.push({ frame, resolve })) });
		stale.requestFrame(1);
		await tick();
		stale.requestFrame(4);
		await tick();
		staleRenders[1].resolve('frame:new');
		await tick();
		staleRenders[0].resolve('frame:old');
		await tick();
		expectEqual(`${where}: устаревший кадр не меняет экран`, [stale.getSnapshot().frameUrl, stale.getSnapshot().selectedTime, stale.getSnapshot().cellStates], ['frame:new', 4, { 1: 'ready', 4: 'ready' }]);
		stale.requestFrame(1);
		expectEqual(`${where}: поздний кадр остался в кеше своей ячейки`, [stale.getSnapshot().frameUrl, staleRenders.length], ['frame:old', 2]);
		stale.requestFrame(9);
		await tick();
		const inFlightSignal = staleRenders[2].frame.signal;
		stale.cancel();
		expectEqual(`${where}: cancel прерывает активный render`, [inFlightSignal.aborted, stale.getSnapshot().frameState], [true, 'idle']);
		stale.dispose();

		const canvasModule = await t.loadTs('kit/media/keyingPreviewCanvas.ts', 'keying-preview-canvas');
		const previousDocument = globalThis.document;
		let pixels = null;
		const context = { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([0, 255, 0, 255, 255, 0, 0, 255]) }), putImageData: (image) => { pixels = [...image.data]; } };
		globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) };
		try {
			const rendered = canvasModule.renderKeyingPreview({}, 2, 1, BASE);
			expectEqual(`${where}: перенесённый canvas keyer`, [!!rendered, pixels], [true, [0, 255, 0, 0, 255, 0, 0, 255]]);
		} finally {
			if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
		}

		// Настоящий production window.js: три состояния источника (пусто, вход грузится, сохранённый файл).
		const React = await import('react');
		const jsxRuntime = await import('react/jsx-runtime');
		const { renderToString } = await import('react-dom/server');
		const previousHost = globalThis.__ffwHost;
		globalThis.__ffwHost = { React: React.default ?? React, jsxRuntime };
		try {
			const productionWindow = (await import(pathToFileURL(path.join(v2.dir, 'window.js')).href + `?keying-case=${Date.now()}`)).default;
			const unavailable = { frame: async () => null, inputUrl: async () => null, probe: async () => null, fonts: async () => [], media: { pick: async () => [], input: async () => null, resolve: async () => null, url: async () => null, audio: async () => null }, fileKinds: async () => ({}), hardware: async () => null, fontFiles: { load: async () => null, ensureInProject: async () => null, stashInProject: async () => false }, temp: { writeText: async () => null, remove: async () => {} }, presets: { list: async () => [], read: async () => null, write: async () => false, remove: async () => false } };
			const render = (props) => renderToString(React.createElement(productionWindow, { onChange: () => {}, host: unavailable, lang: 'en', ...props }));
			const idle = render({ value: BASE, inputs: [] });
			const connected = render({ value: BASE, inputs: [{ port: 'keyingFFmpeg', type: 'video', name: 'clip.mp4' }] });
			const saved = render({ value: { ...BASE, filePath: 'media/saved.png' }, inputs: [] });
			expectEqual(`${where}: production window без источника`, [typeof productionWindow, idle.includes('Chromakey'), idle.includes('Edge Refinement'), idle.includes('Select file'), idle.includes('Connect a video or image'), idle.includes('Render bar')], ['function', true, true, true, true, false]);
			expectEqual(`${where}: production window с входом`, [connected.includes('Loading file'), connected.includes('clip.mp4'), connected.includes('Render bar'), connected.includes('Connect a video or image')], [true, true, true, false]);
			expectEqual(`${where}: production window с сохранённым файлом`, [saved.includes('Loading file'), saved.includes('saved.png'), saved.includes('Render bar')], [true, true, false]);
		} finally {
			if (previousHost === undefined) delete globalThis.__ffwHost; else globalThis.__ffwHost = previousHost;
		}
		notes.push(`${where}: окно — media.pick/resolve/input/url + storedPath, приоритет источника, FrameSpec по порту и path, queue cache/stale/cancel, canvas pixels и production SSR проверены на моках`);
	}

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка пропущена`);
		return;
	}
	const description = harness.machineDescription();

	async function both({ files = ['clip.mp4'], settings = BASE, targetPath = [], link, hwCaps = null } = {}) {
		const input = files.map((name) => name.startsWith('/') ? name : `${IN}/${name}`);
		const oldSettings = typeof settings === 'string' ? settings : settings === null ? null : JSON.stringify(settings);
		const common = { id: 'n1', targetPath, import: { keyingFFmpeg: input, ...(link ? { targetPath: Array.isArray(link) ? link : [link] } : {}) } };
		const old = harness.machineHost({ probe, machine: { hwCaps } });
		let oldOutput;
		try {
			oldOutput = (await v1({ ...structuredClone(common), keyingFFmpeg: oldSettings }, description, old.pluginCtx)).map((p) => harness.maskRandom(p));
		} catch (e) {
			oldOutput = `ошибка: ${e.message}`;
		}
		const r = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { ...structuredClone(common), keyingSettings: settings },
			probe,
			machine: { hwCaps },
		});
		const newOutput = r.error ? `ошибка: ${r.error}` : r.output.map((p) => harness.maskRandom(p));
		return {
			v1: { output: oldOutput, ffmpeg: maskArgs(old.calls.ffmpeg, harness.maskRandom), getInfo: old.calls.getInfo },
			v2: { output: newOutput, ffmpeg: maskArgs(r.calls.ffmpeg, harness.maskRandom), getInfo: r.calls.getInfo },
			raw: { old: old.calls, next: r.calls },
		};
	}

	const allFilters = {
		chromakey: { enabled: true, color: '#00ff00', similarity: 0.23, blend: 0.07, yuv: true },
		colorkey: { enabled: true, color: '#123456', similarity: 0.11, blend: 0.02 },
		lumakey: { enabled: true, threshold: 0.4, tolerance: 0.12, softness: 0.05 },
		despill: { enabled: true, color: '#0000ff', mix: 0.7, expand: 0.2, brightness: 0.1 },
		edge: { erosion: 2, dilation: 1, blur: 1.5 },
	};
	const greenDespill = structuredClone(BASE);
	greenDespill.chromakey.enabled = false;
	greenDespill.despill = { enabled: true, color: '#00ff00', mix: 0.4, expand: 0, brightness: 0 };
	const edgeOnly = structuredClone(BASE);
	for (const key of ['chromakey', 'colorkey', 'lumakey', 'despill']) edgeOnly[key].enabled = false;
	edgeOnly.edge = { erosion: 1, dilation: 2, blur: 0.5 };
	const disabled = structuredClone(edgeOnly);
	disabled.edge = { erosion: 0, dilation: 0, blur: 0 };
	const prores = structuredClone(BASE);
	prores.encode = { container: 'mov', codec: 'prores', preset: 'faster', crf: 22, pixFmt: 'yuva444p10le', alpha: true };
	const original = structuredClone(BASE);
	original.encode = { container: 'original', codec: 'h264', preset: 'faster', crf: 22, pixFmt: 'yuv420p' };
	const hardware = structuredClone(BASE);
	hardware.encode = { container: 'mp4', codec: 'h264', preset: 'faster', crf: 22, pixFmt: 'yuv420p', hw: true };
	const HW_CAPS = { encoders: [{ id: 'h264_nvenc', codec: 'h264', backend: 'cuda', quality_mode: 'cq' }] };

	const scenarios = [
		['умолчание Hap Q + звук', {}],
		['без звука', { files: ['silent.mov'] }],
		['повёрнутое видео', { files: ['phone.MOV'] }],
		['картинка PNG без probe', { files: ['still.PNG'] }],
		['несколько видео и картинка', { files: ['clip.mp4', 'silent.mov', 'still2.png'] }],
		['все фильтры, YUV и blue despill', { settings: allFilters }],
		['green despill без expand/brightness', { settings: greenDespill }],
		['только обработка края', { settings: edgeOnly }],
		['все эффекты выключены', { settings: disabled }],
		['ProRes 4444 alpha', { settings: prores }],
		['контейнер original', { files: ['phone.MOV'], settings: original }],
		['GPU NVENC', { settings: hardware, hwCaps: HW_CAPS }],
		['hw=true без пробы → CPU', { settings: hardware }],
		['путь частями', { targetPath: ['out', '$clearName'] }],
		['путь со связи', { targetPath: ['$clearName'], link: '/links/dir' }],
		['нет настроек', { settings: null }],
		['битый JSON настроек', { settings: '{' }],
		['нет входов', { files: [] }],
	];
	let compared = 0;
	for (const [name, input] of scenarios) {
		const r = await both(input);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
	}

	// Опорные выход и команда: проверка не проходит на двух одинаково пустых результатах.
	{
		const r = await both();
		const out = `${WORK}/clip (***).mov`;
		expectEqual(`${where}: опорный выход`, r.v2.output, [out]);
		expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg, [[
			'-y', '-i', `${IN}/clip.mp4`, '-vf', 'chromakey=0x00ff00:0.1:0,format=rgba',
			'-c:v', 'hap', '-format', 'hap_q', '-compressor', 'snappy', '-pix_fmt', 'rgba', '-c:a', 'copy', out,
		]]);
		expectEqual(`${where}: опорный probe`, r.v2.getInfo, [`${IN}/clip.mp4`]);
		const image = await both({ files: ['still.PNG'] });
		expectEqual(`${where}: опорная картинка`, image.v2.ffmpeg, [[
			'-y', '-i', `${IN}/still.PNG`, '-vf', 'chromakey=0x00ff00:0.1:0,format=rgba', '-frames:v', '1', `${WORK}/clip (***).png`,
		]]);
		expectEqual(`${where}: картинка не зовёт probe`, image.v2.getInfo, []);
		const graph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
		expectEqual(`${where}: graph.js exports`, [typeof graph.buildGraph, typeof graph.buildKeyingFilterString], ['function', 'function']);
		expectEqual(`${where}: graph.js повторяет команду run`, graph.buildGraph({ keyingSettings: BASE }, {
			inputFile: `${IN}/clip.mp4`, outputFile: out, isImage: false,
			info: { hasVideo: true, hasAudio: true, width: 1920, height: 1080, durationSec: 12.48, fps: 25 },
		}), r.v2.ffmpeg[0]);
	}

	// Явный GPU-паритет и одинаковый откат на CPU без аппаратной пробы.
	{
		const gpu = await both({ settings: hardware, hwCaps: HW_CAPS });
		const args = gpu.v2.ffmpeg[0];
		expectEqual(`${where}: GPU encode args`, args.slice(args.indexOf('-c:v'), args.indexOf('-c:a')), ['-c:v', 'h264_nvenc', '-preset', 'p3', '-rc', 'vbr', '-cq', '22', '-b:v', '0', '-pix_fmt', 'yuv420p']);
		const fallback = await both({ settings: hardware });
		expectEqual(`${where}: GPU без пробы → CPU`, fallback.v2.ffmpeg[0].includes('libx264'), true);
	}
	notes.push(`${where}: ffmpeg args/outputs/probe совпали с 0.1 — ${compared} сценариев, включая CPU/GPU, PNG, все фильтры и края`);

	// ctx.output намеренно разбирает абсолютную первую часть иначе, чем v1.
	{
		const r = await both({ targetPath: ['/abs/dir'] });
		expectEqual(`${where}: абсолютная папка 0.1`, r.v1.output, [`${WORK}/abs/dir.mov`]);
		expectEqual(`${where}: абсолютная папка 0.2`, r.v2.output, ['/abs/dir/clip (***).mov']);
		expectEqual(`${where}: кроме пути команда та же`, [r.v2.ffmpeg[0].slice(0, -1), r.v2.getInfo], [r.v1.ffmpeg[0].slice(0, -1), r.v1.getInfo]);
		notes.push(`${where}: отличие — абсолютная папка результата используется как есть и получает запасное имя`);
	}
}
