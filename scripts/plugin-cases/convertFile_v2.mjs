// convertFile_v2 0.2 против 0.1: реальные runPluginV2/MachineContext и бандл v1,
// подменены только ffmpeg/probe/fs. Сверяются upgrade, динамический тип выхода, аргументы,
// выходы, probe и Result-лог; случайная часть пути нормализуется harness.maskRandom.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';

function media(o) {
	const swapped = Math.abs(o.rotation ?? 0) % 180 === 90;
	return {
		hasVideo: true, hasAudio: true, width: 1920, height: 1080, durationInSeconds: 6, fps: 25, rotation: 0,
		...o, displayWidth: swapped ? o.height : o.width, displayHeight: swapped ? o.width : o.height,
	};
}
const MEDIA = {
	[`${IN}/clip.mp4`]: media({}),
	[`${IN}/second.mov`]: media({ width: 1280, height: 720, durationInSeconds: 4 }),
	[`${IN}/portrait.mp4`]: media({ rotation: 90, durationInSeconds: 8 }),
	[`${IN}/song.wav`]: media({ hasVideo: false, width: 0, height: 0, durationInSeconds: 7.5 }),
	[`${IN}/photo.jpg`]: media({ hasAudio: false, width: 800, height: 600, durationInSeconds: 0 }),
};
const DISK = Object.fromEntries(Object.keys(MEDIA).map((p) => [p, '']));
const probe = async (p) => { if (!MEDIA[p]) throw new Error(`нет ${p}`); return MEDIA[p]; };
const TYPES = {
	video: ['avi', 'mov', 'mp4', 'mpeg', 'mpg', 'm2v', 'm4v', 'ts', 'mxf', 'mkv', 'webm'],
	audio: ['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus'],
	image: ['jpg', 'jpeg', 'png', 'tiff', 'tga', 'pdf', 'gif', 'pgf', 'webp', 'bmp'],
};

export default async function convertFileV2Case(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	const base = v2.node.fields.find((f) => f.id === 'convertSettingsWindow')?.default;
	if (!base) return fail(where, 'нет умолчания convertSettingsWindow');
	const mask = (value) => Array.isArray(value) ? value.map(mask) : typeof value === 'string' ? harness.maskRandom(value) : value;

	// upgrade: старый общий id остаётся входом; JSON и расширение получают поля v2.
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		const old = { ...base, outputExtension: 'png', image: { ...base.image, quality: 62 }, filePath: 'IN/source.jpg' };
		const upgraded = v2.upgrade({ targetPath: '$clearName', convertSettings: JSON.stringify(old) }, '0.1');
		expectEqual(`${where}: upgrade JSON`, [upgraded.outputExtension, upgraded.convertSettingsWindow.outputExtension, upgraded.convertSettingsWindow.image.quality, upgraded.convertSettingsWindow.filePath, upgraded.targetPath, upgraded.convertSettings], [undefined, 'png', 62, 'IN/source.jpg', ['$clearName'], undefined]);
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { targetPath: [], convertSettingsWindow: base });
		expectEqual(`${where}: upgrade битых`, v2.upgrade({ convertSettings: '{bad' }, '0.1'), { targetPath: [], convertSettingsWindow: base });
		const fresh = { outputExtension: 'mov' };
		expectEqual(`${where}: upgrade чужой линии`, v2.upgrade(fresh, '0.2'), fresh);
	}

	// NODE_WIN: прежние связи convertSettings/targetPath и тип по Output Extension.
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: входы 0.1`, [props.get('convertSettings')?.isInput, props.get('targetPath')?.isInput], [true, true]);
	expectEqual(`${where}: выход по расширению окна`, [ui.data.output?.sourceProperty, props.get('convertSettingsWindow')?.outputType, props.get('outputExtension')], ['convertSettingsWindow', 'typeByExtension', undefined]);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	const previousLocalStorage = globalThis.localStorage;
	globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };
	try {
		const { getPropertyValueAndType } = await loadTs('src/NODE_WIN/utils/getPropertyData.ts', `${ID}-propertyData`);
		for (const [ext, type] of [['mp3', 'audio'], ['png', 'image'], ['mp4', 'video'], ['strange', 'default']]) {
			const property = { ...props.get('convertSettingsWindow'), controlProps: { ...props.get('convertSettingsWindow').controlProps, value: { ...base, outputExtension: ext } } };
			expectEqual(`${where}: ${ext} → ${type || 'empty'}`, getPropertyValueAndType(property).type, type);
		}
	} finally {
		if (previousLocalStorage === undefined) delete globalThis.localStorage;
		else globalThis.localStorage = previousLocalStorage;
	}
	expectEqual(`${where}: старая сборка не удалена`, await t.exists(path.join(root, 'distr-plugins', `${ID}@0.1`, 'convertFileV2.js')), true);

	// Восстановленное окно: формат/тип, media/LUT, hardware, FrameSpec, audio-region и production SSR.
	{
		const model = await loadTs('plugins-dev/convertFile_v2/windowModel.ts', 'convert-window-model');
		const audioModule = await loadTs('plugins-dev/convertFile_v2/audioRegion.ts', 'convert-audio-region');
		const mediaHelpers = await loadTs('kit/media/windowMedia.ts', 'convert-window-media');
		const graph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
		expectEqual(`${where}: живые группы fileKinds`, model.convertExtensionGroups({ video: ['mp4', 'ts', 'cine'], audio: ['mp3', 'aac'], image: ['png', 'pdf', 'raw'] }), [{ key: 'video', extensions: ['mp4', 'cine'] }, { key: 'audio', extensions: ['mp3', 'aac'] }, { key: 'image', extensions: ['png', 'raw'] }]);
		const webm = model.convertSettingsForExtension({ ...structuredClone(base), video: { ...base.video, codec: 'h265' } }, 'webm');
		const wav = model.convertSettingsForExtension({ ...structuredClone(base), audio: { ...base.audio, codec: 'aac' } }, '.wav');
		expectEqual(`${where}: формат синхронно чинит кодеки`, [webm.outputExtension, webm.video.codec, wav.outputExtension, wav.audio.codec], ['webm', 'vp9', 'wav', 'pcm_s16le']);
		expectEqual(`${where}: тип выхода из того же объекта`, [webm.outputExtension, graph.outputModeForExtension(webm.outputExtension, TYPES), wav.outputExtension, graph.outputModeForExtension(wav.outputExtension, TYPES)], ['webm', 'video', 'wav', 'audio']);

		// media.pick / media.input / media.resolve: путь, URL и storedPath (внутри проекта — относительный).
		const mediaCalls = { pick: [], resolve: [], url: [], input: [], audio: [] };
		const songMedia = { path: '/gd/Main/Proj/IN/song.wav', name: 'song.wav', url: 'asset:song', storedPath: 'IN/song.wav' };
		const mediaHost = { inputUrl: async () => { throw new Error('постер не нужен'); }, media: {
			pick: async (opts) => { mediaCalls.pick.push(opts); return [{ path: '/gd/Main/Proj/IN/clip.mov', name: 'clip.mov', url: null, storedPath: 'IN/clip.mov' }]; },
			input: async (p) => { mediaCalls.input.push(p); return songMedia; },
			resolve: async (p) => { mediaCalls.resolve.push(p); return { path: `/gd/Main/Proj/${p}`, name: 'saved.jpg', url: null, storedPath: p }; },
			url: async (p) => { mediaCalls.url.push(p); return `asset:${p}`; },
			audio: async (o) => { mediaCalls.audio.push(o); return 'asset:region.wav'; },
		} };
		const pickedFile = await mediaHelpers.pickWindowMedia(mediaHost, ['mov']);
		expectEqual(`${where}: ручной файл через media`, [pickedFile, mediaHelpers.storedPathToSave(pickedFile)], [{ path: '/gd/Main/Proj/IN/clip.mov', name: 'clip.mov', url: 'asset:/gd/Main/Proj/IN/clip.mov', storedPath: 'IN/clip.mov' }, 'IN/clip.mov']);
		const savedFile = await mediaHelpers.resolveWindowMedia(mediaHost, 'IN/saved.jpg');
		expectEqual(`${where}: сохранённый файл через resolve`, [savedFile, mediaHelpers.storedPathToSave(savedFile)], [{ path: '/gd/Main/Proj/IN/saved.jpg', name: 'saved.jpg', url: 'asset:/gd/Main/Proj/IN/saved.jpg', storedPath: 'IN/saved.jpg' }, 'IN/saved.jpg']);
		const connectedMedia = await mediaHelpers.inputWindowMedia(mediaHost, 'convertSettings');
		expectEqual(`${where}: подключённый вход — исходный поток, не постер`, [connectedMedia, mediaCalls.input, mediaCalls.pick, mediaCalls.resolve, mediaCalls.url], [{ media: songMedia, posterUrl: null }, ['convertSettings'], [{ multiple: false, extensions: ['mov'] }], ['IN/saved.jpg'], ['/gd/Main/Proj/IN/clip.mov', '/gd/Main/Proj/IN/saved.jpg']]);
		const posterMedia = { path: '/gd/Main/Proj/IN/clip.mp4', name: 'clip.mp4', url: null, storedPath: 'IN/clip.mp4' };
		expectEqual(`${where}: вход без потока — постер inputUrl`, await mediaHelpers.inputWindowMedia({ media: { input: async () => posterMedia }, inputUrl: async (p) => `asset:poster:${p}` }, 'convertSettings'), { media: posterMedia, posterUrl: 'asset:poster:convertSettings' });
		const lutHost = { media: { pick: async (opts) => { mediaCalls.pick.push(opts); return [{ path: '/LUTS/film.cube', name: 'film.cube', url: null }]; } } };
		expectEqual(`${where}: LUT picker`, [await model.pickConvertLut(lutHost), mediaCalls.pick[1]], ['/LUTS/film.cube', { multiple: false, extensions: ['cube', '3dl'] }]);

		// Приоритет источника как в 0.1: ручной (липкий) → вход → сохранённый файл → пусто.
		const selState = { manual: null, connected: true, connectedName: 'song.wav', input: connectedMedia, port: 'convertSettings', savedPath: 'IN/saved.jpg', saved: savedFile };
		const sourceOf = (patch = {}) => mediaHelpers.selectWindowSource({ ...selState, ...patch });
		expectEqual(`${where}: источник — вход с путём для аудио и портом для кадра`, sourceOf(), { kind: 'input', status: 'ready', key: JSON.stringify(['input', 'convertSettings', 'song.wav']), name: 'song.wav', path: '/gd/Main/Proj/IN/song.wav', url: 'asset:song', posterUrl: null, target: { kind: 'port', port: 'convertSettings' } });
		expectEqual(`${where}: ручной перекрывает вход`, sourceOf({ manual: pickedFile }), { kind: 'manual', status: 'ready', key: JSON.stringify(['manual', '/gd/Main/Proj/IN/clip.mov']), name: 'clip.mov', path: '/gd/Main/Proj/IN/clip.mov', url: 'asset:/gd/Main/Proj/IN/clip.mov', posterUrl: null, target: { kind: 'path', path: '/gd/Main/Proj/IN/clip.mov' } });
		expectEqual(`${where}: без входа — сохранённый`, [sourceOf({ connected: false }).kind, sourceOf({ connected: false }).target], ['saved', { kind: 'path', path: '/gd/Main/Proj/IN/saved.jpg' }]);
		expectEqual(`${where}: вход грузится / недоступен / пусто`, [sourceOf({ input: null }).status, sourceOf({ input: null }).target, sourceOf({ input: { media: null, posterUrl: 'asset:poster' } }).posterUrl, sourceOf({ input: { media: null, posterUrl: null } }).status, sourceOf({ input: { media: null, posterUrl: null } }).target, sourceOf({ connected: false, savedPath: '' }).kind], ['loading', { kind: 'port', port: 'convertSettings' }, 'asset:poster', 'unavailable', null, 'idle']);

		const info = { hasVideo: true, hasAudio: true, width: 1920, height: 1080, durationSec: 6, fps: 25 };
		const portSpec = model.convertFrameSpec(base, 'video', info, 2.5, mediaHelpers.portTarget('convertSettings'));
		const manualSpec = model.convertFrameSpec(base, 'video', info, 2.5, mediaHelpers.pathTarget('/gd/Main/Proj/IN/clip.mov'));
		const resolved = graph.resolveOriginalFrame(base, 'video', info);
		expectEqual(`${where}: convert FrameSpec = render graph`, [portSpec.inputs, portSpec.filterGraph, portSpec.time, portSpec.maxDim], [[{ port: 'convertSettings', seek: 2.5 }], graph.buildPreviewFilterString(resolved, 'video'), 2.5, null]);
		expectEqual(`${where}: ручной файл — кадр по path тем же графом`, [manualSpec.inputs, manualSpec.filterGraph], [[{ path: '/gd/Main/Proj/IN/clip.mov', seek: 2.5 }], graph.buildPreviewFilterString(resolved, 'video')]);
		expectEqual(`${where}: оригинал для Compare и кадр без источника`, [model.convertOriginalFrameSpec(mediaHelpers.pathTarget('/m.mov'), 2.5), model.convertFrameSpec(base, 'video', info, 2.5, null).inputs], [{ inputs: [{ path: '/m.mov', seek: 2.5 }], filterGraph: '', complex: false, time: 2.5, maxDim: null }, []]);
		// Полоса кэша — общий таймлайн kit/plugin/preview: ячейки очереди без перевода, idle — голая дорожка.
		const timelineModel = await loadTs('kit/plugin/preview/timelineModel.ts', 'convert-timeline-model');
		expectEqual(`${where}: render-bar сливает ячейки очереди`, timelineModel.mergePreviewCells({ 0: 'ready', 1: 'ready', 2: 'loading', 3: 'error', 4: 'idle' }, 10, 10), [
			{ start: 0, end: 2, state: 'ready' }, { start: 2, end: 3, state: 'loading' }, { start: 3, end: 4, state: 'error' },
		]);
		expectEqual(`${where}: время и линейка таймлайна`, [timelineModel.formatPreviewTime(75.9), timelineModel.formatPreviewTime(NaN), timelineModel.previewRuler(10, 550).labels, timelineModel.previewRuler(0, 550).minor], ['1:15', '0:00', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], []]);

		// Вид превью: вписывание и перенос вида совпадают с useViewportTransform 0.1 до знака.
		{
			const legacyView = await loadTs('src/NODE_WIN/utils/viewTransform.ts', 'convert-view-legacy');
			const area = { w: 1100, h: 440 };
			const samples = [
				{ prevSource: { w: 1920, h: 1080 }, prevTransform: legacyView.fitTransform({ source: { w: 1920, h: 1080 }, area, padding: 20 }), source: { w: 960, h: 540 } },
				{ prevSource: { w: 400, h: 300 }, prevTransform: { scale: 2, offsetX: -100, offsetY: -30 }, source: { w: 300, h: 400 } },
				{ prevSource: { w: 0, h: 0 }, prevTransform: { scale: 1, offsetX: 0, offsetY: 0 }, source: { w: 100, h: 50 } },
				{ prevSource: { w: 640, h: 480 }, prevTransform: { scale: 0.5, offsetX: 3000, offsetY: -2000 }, source: { w: 1920, h: 1080 } },
			];
			const same = samples.map((x) => JSON.stringify(mediaHelpers.refitPreservingView({ ...x, area, padding: 20 })) === JSON.stringify(legacyView.refitPreservingView({ ...x, area, padding: 20 })));
			const fitArgs = { source: { w: 400, h: 300 }, area, padding: 20 };
			expectEqual(`${where}: перенос вида = 0.1`, [same, mediaHelpers.fitTransform(fitArgs), legacyView.fitTransform(fitArgs), mediaHelpers.fitTransform({ source: { w: 0, h: 300 }, area, padding: 20 })], [[true, true, true, true], { scale: 420 / 300, offsetX: (1100 - 400 * (420 / 300)) / 2, offsetY: 10 }, legacyView.fitTransform(fitArgs), null]);
		}

		const HW = { encoders: [{ id: 'h264_nvenc', codec: 'h264', backend: 'cuda', quality_mode: 'cq' }] };
		const hwSettings = { ...structuredClone(base), video: { ...base.video, hw: true } };
		const tenBit = { ...hwSettings, video: { ...hwSettings.video, pixFmt: 'yuv420p10le' } };
		expectEqual(`${where}: pickHwEncoder в окне`, [model.convertHardwareEncoder(hwSettings, HW)?.id, model.convertHardwareEncoder(tenBit, HW), model.convertHardwareEncoder(hwSettings, null)], ['h264_nvenc', null, null]);
		const mediaGraph = { inputFile: `${IN}/clip.mp4`, outputFile: `${WORK}/gpu.mp4`, info, fileKinds: TYPES };
		const gpuArgs = graph.buildGraph({ convertSettingsWindow: hwSettings }, mediaGraph, HW);
		const cpuArgs = graph.buildGraph({ convertSettingsWindow: hwSettings }, mediaGraph, null);
		expectEqual(`${where}: один hardware graph у окна/run`, [gpuArgs.includes('h264_nvenc'), gpuArgs.includes('libx264'), cpuArgs.includes('libx264'), cpuArgs.includes('h264_nvenc')], [true, false, true, false]);
		const hwRun = await harness.machineRun(t, { node: v2.node, run: v2.run, description: harness.machineDescription({ typeOfFile: TYPES }), probe, files: DISK, machine: { hwCaps: HW }, execObj: { id: 'n1', targetPath: [], import: { convertSettings: [`${IN}/clip.mp4`] }, convertSettingsWindow: hwSettings } });
		expectEqual(`${where}: run использует ctx.machine.hwCaps`, [hwRun.error, hwRun.calls.ffmpeg[0].includes('h264_nvenc')], [null, true]);

		// Аудио-регион: путь подключённого входа → media.audio; Filtered = -af окна, Orig = пустая цепочка.
		const loudAudio = { ...structuredClone(base), audio: { ...base.audio, filters: [{ id: 'v', type: 'volume', db: -6 }] } };
		const audioRequests = [];
		const hostAudio = audioModule.createAudioRegionLoader(async (request) => { audioRequests.push(request); return mediaHost.media.audio(request); });
		const region = { start: 1, duration: 2 };
		await hostAudio.play({ path: songMedia.path, ...region, filter: graph.buildAudioFilterString(loudAudio.audio) });
		await hostAudio.play({ path: songMedia.path, ...region, filter: '' });
		expectEqual(`${where}: Orig/Filtered регион входа через media.audio`, [audioRequests, mediaCalls.audio, graph.buildAudioFilterString(base.audio)], [[{ path: '/gd/Main/Proj/IN/song.wav', start: 1, duration: 2, filter: 'volume=-6dB' }, { path: '/gd/Main/Proj/IN/song.wav', start: 1, duration: 2, filter: '' }], audioRequests, '']);

		const states = [];
		const pending = [];
		let renders = 0;
		const loader = audioModule.createAudioRegionLoader((request) => { renders++; return new Promise((resolve) => pending.push({ request, resolve })); }, (state) => states.push(state));
		const regionA = { path: '/a.wav', start: 0, duration: 1, filter: 'volume=-3dB' };
		const regionB = { path: '/a.wav', start: 2, duration: 1, filter: 'volume=-3dB' };
		const first = loader.play(regionA);
		const second = loader.play(regionB);
		pending[0].resolve('audio-old');
		expectEqual(`${where}: stale аудио отброшен`, await first, null);
		pending[1].resolve('audio-new');
		expectEqual(`${where}: свежий аудио-регион готов`, await second, 'audio-new');
		expectEqual(`${where}: stale не стал ready`, states.some((state) => state.status === 'ready' && state.url === 'audio-old'), false);
		expectEqual(`${where}: audio cache повтор`, [await loader.play(regionB), renders, loader.cacheSize()], ['audio-new', 2, 1]);
		const cancelled = loader.play({ ...regionB, start: 4 });
		loader.cancel(); pending[2].resolve('audio-cancelled');
		expectEqual(`${where}: cancel + поздний ответ`, [await cancelled, states[states.length - 1].status], [null, 'idle']);
		loader.dispose();
		const failedStates = [];
		const failed = audioModule.createAudioRegionLoader(async () => { throw new Error('mock audio failure'); }, (state) => failedStates.push(state));
		expectEqual(`${where}: audio error не готов`, [await failed.play(regionA), failedStates[failedStates.length - 1].status], [null, 'error']);
		failed.dispose();

		// Очередь кадров: устаревший ответ и cancel не подменяют выбранный кадр; кеш остаётся.
		const previewQueue = await loadTs('kit/plugin/previewQueue.ts', 'convert-window-queue');
		const tick = () => new Promise((resolve) => setImmediate(resolve));
		const frameRenders = [];
		const queue = previewQueue.createPreviewQueue({ duration: 10, cellCount: 10, graphKey: 'convert-manual', debounceMs: 0, render: (frame) => new Promise((resolve) => frameRenders.push({ frame, resolve })) });
		queue.requestFrame(1);
		await tick();
		queue.requestFrame(4);
		await tick();
		frameRenders[1].resolve('frame:new');
		await tick();
		frameRenders[0].resolve('frame:old');
		await tick();
		expectEqual(`${where}: устаревший кадр не меняет экран`, [queue.getSnapshot().frameUrl, queue.getSnapshot().selectedTime, queue.getSnapshot().cellStates], ['frame:new', 4, { 1: 'ready', 4: 'ready' }]);
		expectEqual(`${where}: поздний кадр взят из кеша`, [frameRenders.length, (queue.requestFrame(1), queue.getSnapshot().frameUrl)], [2, 'frame:old']);
		queue.requestFrame(9);
		await tick();
		const inFlight = frameRenders[2].frame.signal;
		queue.cancel();
		expectEqual(`${where}: cancel прерывает активный render`, [inFlight.aborted, queue.getSnapshot().frameState], [true, 'idle']);
		queue.dispose();

		// Настоящий production window.js: пусто, вход (видео и звук), сохранённый файл.
		const React = await import('react');
		const jsxRuntime = await import('react/jsx-runtime');
		const { renderToString } = await import('react-dom/server');
		const previousHost = globalThis.__ffwHost;
		globalThis.__ffwHost = { React: React.default ?? React, jsxRuntime };
		try {
			const productionWindow = (await import(pathToFileURL(path.join(v2.dir, 'window.js')).href + `?convert-case=${Date.now()}`)).default;
			const unavailable = { frame: async () => null, inputUrl: async () => null, probe: async () => null, fonts: async () => [], media: { pick: async () => [], input: async () => null, resolve: async () => null, url: async () => null, audio: async () => null }, fileKinds: async () => ({}), hardware: async () => null, fontFiles: { load: async () => null, ensureInProject: async () => null, stashInProject: async () => false }, temp: { writeText: async () => null, remove: async () => {} }, presets: { list: async () => [], read: async () => null, write: async () => false, remove: async () => false } };
			const render = (props) => renderToString(React.createElement(productionWindow, { onChange: () => {}, host: unavailable, lang: 'en', ...props }));
			const idle = render({ value: base, inputs: [] });
			const video = render({ value: base, inputs: [{ port: 'convertSettings', type: 'video', name: 'clip.mp4' }] });
			const audio = render({ value: { ...base, outputExtension: 'mp3' }, inputs: [{ port: 'convertSettings', type: 'audio', name: 'song.wav' }] });
			const saved = render({ value: { ...base, filePath: 'IN/saved.jpg', outputExtension: 'png' }, inputs: [] });
			expectEqual(`${where}: production window без источника`, [typeof productionWindow, idle.includes('Output Format'), idle.includes('Select file'), idle.includes('Accurate frame'), idle.includes('Compare'), idle.includes('Loading file')], ['function', true, true, true, true, false]);
			expectEqual(`${where}: production window с видео-входом`, [video.includes('Loading file'), video.includes('clip.mp4'), video.includes('Preview File'), video.includes('Video')], [true, true, true, true]);
			expectEqual(`${where}: production window со звуковым входом`, [audio.includes('Loading file'), audio.includes('song.wav'), audio.includes('Audio Settings'), audio.includes('Codec')], [true, true, true, true]);
			expectEqual(`${where}: production window с сохранённым файлом`, [saved.includes('Loading file'), saved.includes('saved.jpg'), saved.includes('Image Settings')], [true, true, true]);
		} finally {
			if (previousHost === undefined) delete globalThis.__ffwHost; else globalThis.__ffwHost = previousHost;
		}
		notes.push(`${where}: окно — fileKinds/output type, media pick/input/resolve + storedPath, приоритет источника, LUT, hardware CPU/GPU, FrameSpec по порту и path, аудио-регион Orig/Filtered, stale/cancel/cache, queue и production SSR проверены на моках`);
	}

	const v1 = await harness.loadV1(t, `${ID}@0.1`, 'convertFileV2.js', 'convertFileV2Func');
	if (!v1) { notes.push(`${where}: нет distr-plugins/${ID}@0.1 — parity пропущен`); return; }
	const description = harness.machineDescription({ typeOfFile: TYPES });

	async function both({ files = ['clip.mp4'], settings = base, legacyRaw, outputExtension, targetPath = [], link } = {}) {
		const effective = settings ?? base;
		const ext = outputExtension ?? effective.outputExtension ?? 'mp4';
		const oldRaw = legacyRaw !== undefined ? legacyRaw : JSON.stringify({ ...effective, outputExtension: ext });
		const nextValue = legacyRaw !== undefined ? legacyRaw : { ...effective, outputExtension: ext };
		const imports = {
			convertSettings: files.map((file) => `${IN}/${file}`),
			...(link ? { targetPath: Array.isArray(link) ? link : [link] } : {}),
		};
		const common = { id: 'n1', targetPath, import: imports };
		const old = harness.machineHost({ probe, files: DISK });
		let oldOutput = null;
		let oldError = null;
		try { oldOutput = await v1({ ...structuredClone(common), convertSettings: oldRaw }, description, old.pluginCtx); }
		catch (error) { oldError = error instanceof Error ? error.message : String(error); }
		const r = await harness.machineRun(t, {
			node: v2.node, run: v2.run, description, probe, files: DISK,
			execObj: { ...structuredClone(common), convertSettingsWindow: nextValue },
		});
		return {
			v1: { output: mask(oldOutput), error: oldError, ffmpeg: mask(old.calls.ffmpeg), getInfo: old.calls.getInfo, log: mask(old.calls.log) },
			v2: { output: mask(r.output), error: r.error, ffmpeg: mask(r.calls.ffmpeg), getInfo: r.calls.getInfo, log: mask(r.calls.log) },
			raw: r,
		};
	}

	const complex = structuredClone(base);
	complex.outputExtension = 'mov';
	complex.video = {
		...complex.video, codec: 'prores', alpha: true, pixFmt: 'yuva444p10le',
		frame: { mode: 'fixed', width: 1080, height: 1920, lockAspect: false },
		filters: [
			{ id: 'scale', type: 'scale', enabled: true, mode: 'pct', widthPct: 73, heightPct: 61, fixedW: 1920, fixedH: 1080, lockAspect: false },
			{ id: 'crop', type: 'crop', enabled: true, x: 2, y: 3, w: 90, h: 80, unit: 'pct' },
			{ id: 'blur', type: 'blur', sigma: 2.5 }, { id: 'deinterlace', type: 'deinterlace', mode: 'bwdif' },
			{ id: 'eq', type: 'eq', brightness: 0.1, contrast: 1.2, saturation: 0.8, gamma: 1.1 },
			{ id: 'hflip', type: 'hflip' }, { id: 'vflip', type: 'vflip', enabled: false },
			{ id: 'fps', type: 'fps', value: 30, smooth: true },
			{ id: 'unsharp', type: 'unsharp', method: 'cas', strength: 0.6, lumaAmount: 1.5, lumaSize: 5 },
			{ id: 'denoise', type: 'denoise', method: 'nlmeans', strength: 3 }, { id: 'pixfmt', type: 'pixfmt', value: 'yuv422p' },
			{ id: 'rotate', type: 'rotate', angle: 90 }, { id: 'position', type: 'position', xPct: 55, yPct: 45 },
			{ id: 'bgcolor', type: 'bgcolor', color: '#112233' }, { id: 'deband', type: 'deband', strength: 20 },
			{ id: 'cleanup', type: 'cleanup', deblock: true, chromaNr: true }, { id: 'hue', type: 'hue', degrees: 20, saturation: 1.2 },
			{ id: 'curves', type: 'curves', preset: 'vintage' }, { id: 'colormix', type: 'colormix', preset: 'sepia' },
			{ id: 'colorbalance', type: 'colorbalance', rs: 0.1, gs: 0, bs: -0.1, rm: 0, gm: 0.2, bm: 0, rh: 0, gh: 0, bh: 0.3 },
			{ id: 'lut', type: 'lut3d', file: '/LUTS/test.cube' }, { id: 'vignette', type: 'vignette', amount: 30 },
			{ id: 'opacity', type: 'opacity', alpha: 65 },
		],
	};
	complex.audio.filters = [
		{ id: 'ln', type: 'loudnorm', target: -23, range: 11, tp: -1 }, { id: 'vol', type: 'volume', db: -3 },
		{ id: 'hp', type: 'highpass', freq: 80 }, { id: 'lp', type: 'lowpass', freq: 16000 },
		{ id: 'at', type: 'atempo', factor: 1.1 }, { id: 'ac', type: 'acompressor', threshold: -18, ratio: 3 },
		{ id: 'al', type: 'alimiter', limitDb: -1 }, { id: 'ag', type: 'agate', thresholdDb: -40 },
		{ id: 'af', type: 'afftdn', noiseFloor: -25 }, { id: 'sn', type: 'speechnorm', peak: 0.95 },
		{ id: 'dn', type: 'dynaudnorm', strength: 50 }, { id: 'eq', type: 'equalizer', freq: 1000, gain: 2 },
		{ id: 'rb', type: 'rubberband', tempo: 1.1, pitch: 0.9 },
	];
	const image = structuredClone(base);
	image.outputExtension = 'jpg'; image.image.quality = 77;
	image.image.filters = [
		{ id: 's', type: 'scale', mode: 'fixed', fixedW: 640, fixedH: 480, lockAspect: false, widthPct: 100, heightPct: 100 },
		{ id: 'c', type: 'crop', x: 0, y: 0, w: 100, h: 100, unit: 'pct' },
		{ id: 'e', type: 'eq', brightness: 0.05, contrast: 1, saturation: 1, gamma: 1 },
		{ id: 'o', type: 'opacity', alpha: 50 },
	];
	const audio = structuredClone(base);
	audio.outputExtension = 'mp3'; audio.audio.codec = 'mp3'; audio.audio.bitrate = '320k';
	audio.audio.filters = [{ id: 'v', type: 'volume', db: -6 }, { id: 'r', type: 'rubberband', tempo: 1.2, pitch: 0.8 }];
	const videoOnly = structuredClone(base); videoOnly.audio.enabled = false;
	const audioOnly = structuredClone(base); audioOnly.video.enabled = false;
	const copy = structuredClone(base); copy.video.codec = 'copy'; copy.audio.codec = 'copy';
	const hap = structuredClone(base); hap.outputExtension = 'mov'; hap.video.codec = 'hap'; hap.video.alpha = true;
	const hapQ = structuredClone(base); hapQ.outputExtension = 'mov'; hapQ.video.codec = 'hap_q';
	const scenarios = [
		['умолчание', {}], ['поворот original', { files: ['portrait.mp4'] }],
		['fixed frame', { settings: { ...structuredClone(base), video: { ...base.video, frame: { mode: 'fixed', width: 1080, height: 1920, lockAspect: false } } } }],
		['все видео/аудио фильтры + ProRes alpha', { settings: complex }],
		['без звука', { settings: videoOnly }], ['без видео', { settings: audioOnly }],
		['stream copy', { settings: copy }], ['Hap alpha', { settings: hap }], ['Hap Q', { settings: hapQ }],
		['JPEG + image filters', { files: ['photo.jpg'], settings: image }],
		['PNG quality', { files: ['photo.jpg'], settings: { ...image, outputExtension: 'png' } }],
		['WebP quality', { files: ['photo.jpg'], settings: { ...image, outputExtension: 'webp' } }],
		['MP3 + audio filters', { files: ['song.wav'], settings: audio }],
		['WAV PCM', { files: ['song.wav'], settings: { ...audio, outputExtension: 'wav', audio: { ...audio.audio, codec: 'pcm_s16le' } } }],
		['несколько файлов', { files: ['clip.mp4', 'second.mov'] }],
		['путь частями', { targetPath: ['out', '$clearName'] }],
		['путь со связи', { targetPath: ['$clearName'], link: '/links/dir' }],
		['пустые настройки', { legacyRaw: '' }], ['битый JSON', { legacyRaw: '{bad' }],
		['пустой вход', { files: [] }],
	];
	let compared = 0;
	for (const [name, input] of scenarios) {
		const r = await both(input);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
	}
	// Опорная команда не даёт пройти на двух пустых/одинаково ошибочных результатах.
	{
		const r = await both();
		const out = `${WORK}/clip (***).mp4`;
		expectEqual(`${where}: опорный выход`, r.v2.output, [out]);
		expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg, [[
			'-y', '-i', `${IN}/clip.mp4`, '-vf', 'scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080',
			'-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', out,
		]]);
		const graph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
		expectEqual(`${where}: graph.js`, typeof graph.buildGraph, 'function');
		expectEqual(`${where}: окно собрано`, await t.exists(path.join(v2.dir, 'window.js')), true);
	}
	notes.push(`${where}: ffmpeg args/outputs/probe/log совпали с 0.1 — ${compared} сценариев`);
	notes.push(`${where}: convertSettings разделён на вход и convertSettingsWindow; outputExtension живёт только внутри pluginWindow и определяет тип выхода; абсолютный путь разбирает ctx.output`);
}
