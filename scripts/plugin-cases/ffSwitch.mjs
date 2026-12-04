// ffSwitch 0.2 против 0.1 на моках ffmpeg/probe/fs. Проверяются upgrade, старые связи,
// FG/BG-графы, длительность и выбор звука, кодирование CPU/GPU, пути через maskRandom.
//
// Окно (VideoAdjustEdit 0.1) — на моках host, без React-рендерера и настоящих медиа:
// media.pick/resolve/url/input и storedPath, приоритет ручной файл ↔ подключённый вход,
// FrameSpec.inputs path|port, render-bar, hardware, пиксельные алгоритмы канваса против
// src/Utils/canvasFilters.ts и production window.js через серверный React.

import { createHash } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const execFileAsync = promisify(execFile);

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';
function media(o) {
	const swapped = Math.abs(o.rotation ?? 0) % 180 === 90;
	return { hasVideo: true, hasAudio: true, width: 1920, height: 1080, durationInSeconds: 6, fps: 25, rotation: 0, ...o, displayWidth: swapped ? o.height : o.width, displayHeight: swapped ? o.width : o.height };
}
const MEDIA = {
	[`${IN}/clip.mp4`]: media({}),
	[`${IN}/portrait.mp4`]: media({ rotation: 90, durationInSeconds: 8 }),
	[`${IN}/second.mov`]: media({ width: 1280, height: 720, durationInSeconds: 4 }),
	[`${IN}/silent.mp4`]: media({ hasAudio: false, durationInSeconds: 5 }),
	[`${IN}/photo.jpg`]: media({ hasAudio: false, width: 800, height: 600, durationInSeconds: 0 }),
};
const DISK = Object.fromEntries(Object.keys(MEDIA).map((p) => [p, '']));
const probe = async (p) => { if (!MEDIA[p]) throw new Error(`нет ${p}`); return MEDIA[p]; };

export default async function ffSwitchCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	const base = v2.node.fields.find((f) => f.id === 'videoAdjustSettings')?.default;
	if (!base) return fail(where, 'нет умолчания videoAdjustSettings');
	const mask = (value) => Array.isArray(value) ? value.map(mask) : typeof value === 'string' ? harness.maskRandom(value) : value;

	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		const old = { ...base, autoFormat: false, finalFormat: [1280, 720], fg: { ...base.fg, copies: 3 }, bgFilePath: 'IN/bg.mp4' };
		const upgraded = v2.upgrade({ targetPath: '$clearName', ddm: 'Max', videoAdjustSettings: JSON.stringify(old) }, '0.1');
		expectEqual(`${where}: upgrade JSON + ddm`, [upgraded.durationMode, upgraded.ddm, upgraded.targetPath, upgraded.videoAdjustSettings.fg.copies, upgraded.videoAdjustSettings.bgFilePath], ['Max', undefined, ['$clearName'], 3, 'IN/bg.mp4']);
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { targetPath: [], videoAdjustSettings: {}, durationMode: 'Min' });
		const broken = v2.upgrade({ videoAdjustSettings: '{bad' }, '0.1');
		expectEqual(`${where}: upgrade битых`, [broken.targetPath, broken.videoAdjustSettings, broken.durationMode], [[], {}, 'Min']);
		expectEqual(`${where}: upgrade неизвестного режима`, v2.upgrade({ ddm: 'other' }, '0.1').durationMode, 'Min');
		const fresh = { durationMode: 'Max' };
		expectEqual(`${where}: upgrade чужой линии`, v2.upgrade(fresh, '0.2'), fresh);
	}

	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: входы 0.1`, ['inputFG', 'inputBG', 'targetPath', 'ddm'].map((id) => props.get(id)?.isInput), [true, true, true, true]);
	expectEqual(`${where}: timecode ddm`, props.get('ddm')?.acceptedTypes, ['timecode']);
	expectEqual(`${where}: литеральный режим`, [props.get('durationMode')?.controlType, props.get('durationMode')?.controlProps.value], ['ddm', 'Min']);
	expectEqual(`${where}: фиксированный выход video`, props.get(ui.data.output?.sourceProperty)?.outputType, 'video');
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	expectEqual(`${where}: старая сборка не удалена`, await t.exists(path.join(root, 'distr-plugins', `${ID}@0.1`, 'ffSwitch.js')), true);

	// ── Окно: ручные медиа, resolve, frame specs и hardware на моках ─────────
	const model = await loadTs('plugins-dev/ffSwitch/windowModel.ts', `${ID}-case-window-model`);
	const settingsModule = await loadTs('plugins-dev/ffSwitch/settings.ts', `${ID}-case-window-settings`);
	const PROJECT = '/project';
	const { storedPathOf } = ((project) => ({
		// Как storedPathOf хозяина: внутри проекта — относительный путь, вне — абсолютный.
		storedPathOf: (requested) => (requested.startsWith(`${project}/`) ? requested.slice(project.length + 1) : requested),
	}))(PROJECT);
	const saved = { ...structuredClone(base), fgFilePath: 'IN/manual fg.mp4', bgFilePath: '/abs/manual bg.mov' };
	const resolveCalls = [];
	const urlCalls = [];
	const resolveHost = {
		media: {
			resolve: async (stored) => {
				resolveCalls.push(stored);
				const resolved = stored.startsWith('/') ? stored : `${PROJECT}/${stored}`;
				// Хозяин отдаёт локальный путь и путь для сохранения; URL файла — media.url.
				return { path: resolved, name: resolved.split('/').pop(), url: null, storedPath: storedPathOf(resolved) };
			},
			url: async (resolved) => { urlCalls.push(resolved); return `asset://${resolved}`; },
		},
	};
	const resolved = await model.resolveSavedPreviewMedia(resolveHost, saved);
	expectEqual(`${where}: окно project-relative resolve`, [resolveCalls, resolved.fg.path, resolved.bg.path], [['IN/manual fg.mp4', '/abs/manual bg.mov'], `${PROJECT}/IN/manual fg.mp4`, '/abs/manual bg.mov']);
	expectEqual(`${where}: окно media.url для реального video`, [urlCalls, resolved.fg.url, resolved.bg.url], [[`${PROJECT}/IN/manual fg.mp4`, '/abs/manual bg.mov'], `asset://${PROJECT}/IN/manual fg.mp4`, 'asset:///abs/manual bg.mov']);
	// Повторное сохранение того же файла не меняет настройку: storedPath ↔ resolve идемпотентны, как toStoredPath 0.1.
	expectEqual(`${where}: storedPath ↔ resolve идемпотентны`, [
		model.withStoredPreviewPath(saved, 'fg', resolved.fg).fgFilePath,
		model.withStoredPreviewPath(saved, 'bg', resolved.bg).bgFilePath,
	], ['IN/manual fg.mp4', '/abs/manual bg.mov']);
	const missing = await model.resolveSavedPreviewMedia({ media: { resolve: async () => null, url: async () => null } }, saved);
	expectEqual(`${where}: отсутствующий сохранённый файл`, missing, { fg: null, bg: null });
	const failed = await model.resolveSavedPreviewMedia({ media: { resolve: async () => { throw new Error('нет ensureLocal'); }, url: async () => null } }, { ...saved, bgFilePath: undefined });
	expectEqual(`${where}: отказ хозяина не падает окном`, failed, { fg: null, bg: null });

	const pickCalls = [];
	const pickHostWith = (media) => ({ media: { pick: async (options) => { pickCalls.push(options); return [media]; }, url: async (picked) => `asset://${picked}` } });
	const inside = { path: `${PROJECT}/IN/picked.mov`, name: 'picked.mov', url: `asset://${PROJECT}/IN/picked.mov`, storedPath: 'IN/picked.mov' };
	const outside = { path: '/ext/outside.mp4', name: 'outside.mp4', url: 'asset:///ext/outside.mp4', storedPath: '/ext/outside.mp4' };
	// Хозяин без storedPath и без URL (или старый хост): остаётся абсолютный путь, URL даёт media.url.
	const legacy = { path: `${PROJECT}/IN/legacy.png`, name: 'legacy.png', url: null };
	const pickedFg = await model.pickPreviewMedia(pickHostWith(inside), base, 'fg');
	const pickedOutside = await model.pickPreviewMedia(pickHostWith(outside), base, 'fg');
	const pickedLegacy = await model.pickPreviewMedia(pickHostWith(legacy), base, 'bg');
	let changed = null;
	const onChange = (next) => { changed = next; };
	onChange(pickedFg.settings);
	expectEqual(`${where}: ручной выбор сохраняет storedPath внутри проекта`, [changed.fgFilePath, pickedFg.media.url, pickedOutside.settings.fgFilePath], ['IN/picked.mov', `asset://${PROJECT}/IN/picked.mov`, '/ext/outside.mp4']);
	expectEqual(`${where}: ручной BG без storedPath — абсолютный fallback + media.url`, [pickedLegacy.settings.bgFilePath, pickedLegacy.media.url], [`${PROJECT}/IN/legacy.png`, `asset://${PROJECT}/IN/legacy.png`]);
	expectEqual(`${where}: окно media.pick — прежний фильтр VideoAdjustPanel`, [...new Set(pickCalls.map((options) => JSON.stringify(options)))], [JSON.stringify({ multiple: false, extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mts', 'png', 'jpg', 'jpeg', 'gif', 'webp'] })]);
	expectEqual(`${where}: отмена pick не меняет настройки`, await model.pickPreviewMedia({ media: { pick: async () => [], url: async () => null } }, base, 'fg'), null);

	// ── Кто показывает файл: результат входа выигрывает у сохранённого, ручной выбор — у входа (0.1) ──
	expectEqual(`${where}: приоритет источников как useUpstreamPreview 0.1`, [
		model.manualPreviewActive(null, false, false), // файла нет
		model.manualPreviewActive(resolved.fg, false, false), // сохранённый, входа нет → показываем
		model.manualPreviewActive(resolved.fg, false, true), // сохранённый, вход подключён → вход
		model.manualPreviewActive(resolved.fg, true, true), // выбрали руками → ручной перекрывает вход
		model.manualPreviewActive(null, true, false), // выбор отменён/сброшен
	], [false, true, false, true, false]);

	const previewGraph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
	const fgDims = [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }, { width: 1920, height: 1080 }];
	const fgBgSettings = { ...structuredClone(base), fg: { ...base.fg, copies: 3 } };
	const fgBgGraph = previewGraph.buildFfSwitchGraph({ settings: fgBgSettings, fgDims, bgDims: { width: 1920, height: 1080 }, duration: 1 });
	const externalSettings = { ...structuredClone(base), useFgAsBg: false, fg: { ...base.fg, copies: 2 }, bg: { ...base.bg, copies: 3 } };
	const externalGraph = previewGraph.buildFfSwitchGraph({ settings: externalSettings, fgDims: fgDims.slice(0, 2), bgDims: { width: 1280, height: 720 }, duration: 1 });
	const solidGraph = previewGraph.buildFfSwitchGraph({ settings: externalSettings, fgDims: fgDims.slice(0, 2), bgDims: null, duration: 1 });

	// ── Точный кадр: подключённые входы — портом, ручные FG/BG — явным path ──
	const portSources = model.previewSlotSources(null, null, true, true);
	expectEqual(`${where}: подключённые входы — порты`, portSources, { fg: { port: 'inputFG' }, bg: { port: 'inputBG' } });
	// FG=BG + copies: все копии и BG читают один порт FG, как buildSpec 0.1.
	const fgBgSpec = model.buildFfSwitchFrameSpec(fgBgSettings, fgBgGraph, 2.5, portSources);
	expectEqual(`${where}: окно FG=BG + copies`, [fgBgSpec.inputs, fgBgSpec.maxDim, fgBgSpec.complex, fgBgSpec.outLabel], [Array.from({ length: 4 }, () => ({ port: 'inputFG', seek: 2.5 })), null, true, '[vout]']);
	expectEqual(`${where}: окно внешний BG + tiles`, model.buildFfSwitchFrameSpec(externalSettings, externalGraph, 1, portSources).inputs, [{ port: 'inputFG', seek: 1 }, { port: 'inputFG', seek: 1 }, { port: 'inputBG', seek: 1 }]);
	expectEqual(`${where}: окно solid BG без BG-входа`, model.buildFfSwitchFrameSpec(externalSettings, solidGraph, 0, model.previewSlotSources(null, null, true, false)).inputs.length, 2);
	const manualSources = model.previewSlotSources(resolved.fg, resolved.bg, true, true);
	const manualSpec = model.buildFfSwitchFrameSpec(externalSettings, externalGraph, 1.25, manualSources);
	expectEqual(`${where}: ручные FG/BG → FrameSpec.inputs.path`, manualSpec.inputs, [
		{ path: `${PROJECT}/IN/manual fg.mp4`, seek: 1.25 }, { path: `${PROJECT}/IN/manual fg.mp4`, seek: 1.25 }, { path: '/abs/manual bg.mov', seek: 1.25 },
	]);
	// В каждом входе ровно одно: path без port (у машины path имеет приоритет) и наоборот.
	expectEqual(`${where}: path и port не смешиваются`, [
		manualSpec.inputs.map((input) => Object.keys(input).sort().join(',')),
		fgBgSpec.inputs.map((input) => Object.keys(input).sort().join(',')),
	], [['path,seek', 'path,seek', 'path,seek'], ['port,seek', 'port,seek', 'port,seek', 'port,seek']]);
	expectEqual(`${where}: ручной FG + FG=BG → BG читает тот же path`, model.buildFfSwitchFrameSpec(fgBgSettings, fgBgGraph, 0, model.previewSlotSources(resolved.fg, null, false, false)).inputs, Array.from({ length: 4 }, () => ({ path: `${PROJECT}/IN/manual fg.mp4`, seek: 0 })));
	// Смешанные случаи: ручной слот перекрывает свой вход, второй остаётся портом.
	expectEqual(`${where}: ручной FG + входной BG`, model.buildFfSwitchFrameSpec(externalSettings, externalGraph, 0, model.previewSlotSources(resolved.fg, null, true, true)).inputs, [{ path: `${PROJECT}/IN/manual fg.mp4`, seek: 0 }, { path: `${PROJECT}/IN/manual fg.mp4`, seek: 0 }, { port: 'inputBG', seek: 0 }]);
	expectEqual(`${where}: входной FG + ручной BG`, model.buildFfSwitchFrameSpec(externalSettings, externalGraph, 0, model.previewSlotSources(null, resolved.bg, true, false)).inputs, [{ port: 'inputFG', seek: 0 }, { port: 'inputFG', seek: 0 }, { path: '/abs/manual bg.mov', seek: 0 }]);
	expectEqual(`${where}: без источника слот не подменяется`, model.previewSlotSources(null, resolved.bg, false, true), { fg: null, bg: { path: '/abs/manual bg.mov' } });
	// Без FG кадра нет; BG нужен, но его нет — кадра нет (buildSpec 0.1).
	expectEqual(`${where}: без FG кадра нет`, model.buildFfSwitchFrameSpec(externalSettings, externalGraph, 0, { fg: null, bg: { port: 'inputBG' } }), null);
	expectEqual(`${where}: без нужного BG кадра нет`, model.buildFfSwitchFrameSpec(externalSettings, externalGraph, 0, { fg: { port: 'inputFG' }, bg: null }), null);

	// ── Подключённый вход: media.input — исходное видео, inputUrl — только постер-fallback ──
	const inputCalls = [];
	const inputMedia = { path: `${IN}/clip.mp4`, name: 'clip.mp4', url: `asset://${IN}/clip.mp4`, storedPath: 'IN/clip.mp4' };
	const probeInfo = { width: 1920, height: 1080, durationSec: 6, fps: 25, hasVideo: true, hasAudio: true };
	const connectedHost = {
		media: {
			input: async (port) => { inputCalls.push(['input', port]); return port === 'inputFG' ? inputMedia : null; },
			url: async (filePath) => { inputCalls.push(['url', filePath]); return `asset://${filePath}`; },
		},
		inputUrl: async (port) => { inputCalls.push(['inputUrl', port]); return `asset://poster/${port}.jpg`; },
		probe: async (port) => { inputCalls.push(['probe', port]); return port === 'inputFG' ? probeInfo : null; },
	};
	const fgConnected = await model.loadConnectedPreviewMedia(connectedHost, 'inputFG');
	const bgUnconnected = await model.loadConnectedPreviewMedia(connectedHost, 'inputBG');
	expectEqual(`${where}: вход — реальный файл через media.input`, [fgConnected.media, fgConnected.info, inputCalls.filter((call) => call[0] === 'url')], [inputMedia, probeInfo, []]);
	expectEqual(`${where}: неподключённый порт — не постер под видом файла, а fallback`, [bgUnconnected.media, bgUnconnected.info], [{ path: 'inputBG', name: 'inputBG', url: 'asset://poster/inputBG.jpg' }, null]);
	const noUrlHost = { ...connectedHost, media: { input: async () => ({ path: `${IN}/clip.mp4`, name: 'clip.mp4', url: null }), url: async (filePath) => `asset://${filePath}` } };
	expectEqual(`${where}: вход без URL → media.url`, (await model.loadConnectedPreviewMedia(noUrlHost, 'inputFG')).media.url, `asset://${IN}/clip.mp4`);
	const posterOnlyHost = { ...connectedHost, media: { input: async () => null, url: async () => null } };
	expectEqual(`${where}: вход без файла — постер-fallback`, (await model.loadConnectedPreviewMedia(posterOnlyHost, 'inputFG')).media, { path: 'inputFG', name: 'inputFG', url: 'asset://poster/inputFG.jpg' });
	const unavailableHost = { media: { input: async () => { throw new Error('site: opaque only'); }, url: async () => null }, inputUrl: async () => null, probe: async () => null };
	expectEqual(`${where}: недоступный сервис не падает окном`, await model.loadConnectedPreviewMedia(unavailableHost, 'inputFG'), { media: null, info: null, fallback: false });
	// Чем читать слот: тип порта верен только для самого входа.
	const fgSlot = { media: inputMedia, info: probeInfo, fallback: false };
	const posterSlot = { media: { path: 'inputFG', name: 'inputFG', url: 'asset://poster/inputFG.jpg' }, info: null, fallback: true };
	expectEqual(`${where}: подсказка типа — только для настоящего входа`, [
		model.previewMediaHint(false, fgSlot, 'video'), model.previewMediaHint(false, posterSlot, 'video'), model.previewMediaHint(true, fgSlot, 'video'), model.previewMediaHint(false, fgSlot, undefined),
	], ['video', undefined, undefined, undefined]);
	expectEqual(`${where}: ручная PNG при видео-входе читается <img>, не <video>`, [
		model.previewMediaKind({ path: 'IN/still.png' }, model.previewMediaHint(true, fgSlot, 'video')),
		model.previewMediaKind(posterSlot.media, model.previewMediaHint(false, posterSlot, 'video')),
		model.previewMediaKind(fgSlot.media, model.previewMediaHint(false, fgSlot, 'video')),
	], ['image', 'unknown', 'video']);
	expectEqual(`${where}: fallback помечает постер входа`, [fgConnected.fallback, bgUnconnected.fallback, (await model.loadConnectedPreviewMedia(posterOnlyHost, 'inputFG')).fallback], [false, true, true]);
	expectEqual(`${where}: чем читать слот — <video> или <img>`, [
		model.previewMediaKind(inputMedia, 'video'), model.previewMediaKind({ path: 'IN/a.PNG', name: 'a.PNG' }), model.previewMediaKind({ path: `${PROJECT}/dir.d/clip` }),
		model.previewMediaKind({ path: 'inputFG' }, 'file'), model.previewMediaKind({ path: 'IN/clip.mp4' }, 'image'),
	], ['video', 'image', 'unknown', 'unknown', 'image']);

	// ── Live-canvas раскладывает кадр так же, как рендер: геометрия previewFrameLayout
	// (перенос VideoAdjustPreview.draw 0.1) против overlay/crop из filter_complex —
	// того самого, что сверен с 0.1 по аргументам ffmpeg. Допуск 1 px: канвас считает
	// субпиксель, граф округляет размеры слота до целых.
	{
		const near = (actual, expected) => Math.abs(actual - expected) <= 1;
		const graphGeometry = (filterComplex) => ({
			// [i:v]setpts=PTS-STARTPTS,scale=W:H,crop=W:H:X:Y[fgN]
			fg: [...filterComplex.matchAll(/\[(\d+):v\]setpts=PTS-STARTPTS,scale=(\d+):(\d+),crop=(\d+):(\d+):(\d+):(\d+)\[fg(\d+)\]/g)]
				.map((m) => ({ index: Number(m[8]), renderWidth: Number(m[2]), renderHeight: Number(m[3]), cropWidth: Number(m[4]), cropHeight: Number(m[5]) })),
			// [base][fgN]overlay=X:Y[vtmpK|vout] — тени ([vshadbaseN]) не совпадают
			fgOverlay: Object.fromEntries([...filterComplex.matchAll(/\]\[fg(\d+)\]overlay=(-?\d+):(-?\d+)\[(?:vtmp\d+|vout)\]/g)].map((m) => [Number(m[1]), [Number(m[2]), Number(m[3])]])),
			bgCell: [...filterComplex.matchAll(/crop=(\d+):(\d+)(?:,[^[]*)?\[bg(?:_final|cell\d+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]),
			bgOverlay: [...filterComplex.matchAll(/\[bg_(?:base|tmp\d+)\]\[bgcell(\d+)\]overlay=(-?\d+):(-?\d+)/g)].map((m) => ({ index: Number(m[1]), x: Number(m[2]), y: Number(m[3]) })),
		});
		const shadow = structuredClone(base.fg.shadow);
		const adjust = structuredClone(base.bg.adjust);
		const variants = [
			['умолчание FG=BG, портретный выход', { ...structuredClone(base) }, { w: 1920, h: 1080 }, { w: 1920, h: 1080 }],
			['FG=BG, портретный источник', { ...structuredClone(base) }, { w: 1080, h: 1920 }, { w: 1080, h: 1920 }],
			['3 FG + 3 BG, fit 65, фиксированный ландшафт', { ...structuredClone(base), autoFormat: false, finalFormat: [1920, 1080], useFgAsBg: false, fg: { copies: 3, fitPercent: 65, shadow }, bg: { copies: 3, adjust: { ...adjust, blur: 7.5 } } }, { w: 1280, h: 720 }, { w: 1920, h: 1080 }],
			['2 FG, fit 100 (заполнение с кропом)', { ...structuredClone(base), fg: { copies: 2, fitPercent: 100, shadow } }, { w: 1920, h: 1080 }, { w: 1920, h: 1080 }],
			['4 FG, fit 50, BG — только цвет', { ...structuredClone(base), useFgAsBg: false, fg: { copies: 4, fitPercent: 50, shadow } }, { w: 1080, h: 1920 }, null],
			['5 FG + 2 BG, 4K фон, фиксированный портрет', { ...structuredClone(base), autoFormat: false, finalFormat: [1080, 1920], useFgAsBg: false, fg: { copies: 5, fitPercent: 30, shadow }, bg: { copies: 2, adjust } }, { w: 1080, h: 1920 }, { w: 3840, h: 2160 }],
			['выход 1280×720, fit 0', { ...structuredClone(base), autoFormat: false, finalFormat: [1280, 720] }, { w: 800, h: 600 }, { w: 800, h: 600 }],
		];
		for (const [name, settings, fgSize, bgSize] of variants) {
			const bgSource = settings.useFgAsBg ? fgSize : bgSize;
			const built = previewGraph.buildFfSwitchGraph({
				settings,
				fgDims: Array.from({ length: Math.max(1, settings.fg.copies) }, () => ({ width: fgSize.w, height: fgSize.h })),
				bgDims: bgSource ? { width: bgSource.w, height: bgSource.h } : null,
				duration: 1,
			});
			const layout = model.previewFrameLayout(built.finalFormat, settings, { fg: fgSize, bg: bgSource });
			const geometry = graphGeometry(built.filterComplex);
			const slots = layout.fg.slots;
			expectEqual(`${where}: live-canvas = рендер: ${name}`, [
				// FG: размер масштабированного кадра и видимая область — как scale/crop графа
				slots.length === geometry.fg.length && geometry.fg.every((g, i) => near(slots[i].renderWidth, g.renderWidth) && near(slots[i].renderHeight, g.renderHeight) && near(slots[i].clipWidth, g.cropWidth) && near(slots[i].clipHeight, g.cropHeight)),
				// FG: позиция слота — как overlay графа
				geometry.fg.length > 0 && geometry.fg.every((g) => near(slots[g.index].clipLeft, geometry.fgOverlay[g.index][0]) && near(slots[g.index].clipTop, geometry.fgOverlay[g.index][1])),
				// BG: плитки — те же клетки и позиции, что crop + overlay графа; без источника — ни там, ни там.
				// При одной BG-копии граф кладёт источник в кадр напрямую, без overlay — позиция (0, 0).
				bgSource === null
					? layout.bg === null && geometry.bgCell.length === 0
					: (geometry.bgOverlay.length === geometry.bgCell.length || geometry.bgCell.length === 1)
						&& layout.bg.cells.length === geometry.bgCell.length && layout.bg.cells.length > 0
						&& layout.bg.cells.every((cell, i) => {
							const tile = geometry.bgOverlay[i] ?? { x: 0, y: 0 };
							return cell.width === geometry.bgCell[i][0] && cell.height === geometry.bgCell[i][1] && cell.x === tile.x && cell.y === tile.y;
						}),
			], [true, true, true]);
		}
		// Опорные числа умолчания: 1920×1080 в кадре 1080×1920 → слот 1080×607.5 на y=656 (в графе overlay=0:656).
		const reference = model.previewFrameLayout([1080, 1920], structuredClone(base), { fg: { w: 1920, h: 1080 }, bg: { w: 1920, h: 1080 } });
		expectEqual(`${where}: опорная раскладка слота`, [reference.fg.slots[0].clipLeft, reference.fg.slots[0].clipTop, reference.fg.slots[0].clipWidth, reference.fg.slots[0].clipHeight, reference.fg.slots[0].renderLeft, reference.fg.slots[0].renderTop], [0, 656, 1080, 607.5, 0, 656]);
		// Блюр фона: радиус ffmpeg — целый, буфер плитки уменьшен; без блюра — полный размер.
		const blurred = model.previewFrameLayout([1920, 1080], { ...structuredClone(base), useFgAsBg: false, bg: { copies: 2, adjust: { ...adjust, blur: 17.5 } } }, { fg: { w: 1280, h: 720 }, bg: { w: 1920, h: 1080 } });
		const sharp = model.previewFrameLayout([1920, 1080], { ...structuredClone(base), useFgAsBg: false, bg: { copies: 1, adjust } }, { fg: { w: 1280, h: 720 }, bg: { w: 1920, h: 1080 } });
		expectEqual(`${where}: буфер BG-плитки под блюром`, [blurred.bg.blurRadius, blurred.bg.shrink, blurred.bg.cells[0].width, blurred.bg.cells[0].bufferWidth, blurred.bg.cells[1].x, blurred.bg.cells[0].y, sharp.bg.shrink, sharp.bg.cells[0].bufferHeight], [17, 4, 960, 240, 960, 0, 1, 1080]);
	}

	// ── Вид при смене формата: kit/utils/viewTransform — то же, что useViewportTransform 0.1:
	// смена кадра сохраняет кратность приближения и точку в центре, resize области вписывает заново.
	{
		const view = await loadTs('kit/utils/viewTransform.ts', `${ID}-case-viewTransform`);
		const area = { w: 1000, h: 800 };
		const portrait = { w: 1080, h: 1920 };
		const landscape = { w: 1920, h: 1080 };
		const fitted = view.fitTransform({ source: portrait, area, padding: 20 });
		const zoomed = { scale: fitted.scale * 3, offsetX: fitted.offsetX, offsetY: fitted.offsetY };
		const refit = view.refitPreservingView({ prevSource: portrait, prevTransform: zoomed, source: landscape, area, padding: 20 });
		const plainFit = view.fitTransform({ source: landscape, area, padding: 20 });
		// Точка в центре экрана в долях кадра; округление до 6 знаков — сравнение буквальное.
		const centreShare = (transform, frame) => [
			((area.w / 2 - transform.offsetX) / (frame.w * transform.scale)).toFixed(6),
			((area.h / 2 - transform.offsetY) / (frame.h * transform.scale)).toFixed(6),
		];
		expectEqual(`${where}: смена формата сохраняет приближение 3×, а не вписывает заново`, [
			(zoomed.scale / fitted.scale).toFixed(6), (refit.scale / plainFit.scale).toFixed(6), refit.scale > plainFit.scale,
		], ['3.000000', '3.000000', true]);
		expectEqual(`${where}: смена формата сохраняет точку интереса (1/6 кадра)`, [centreShare(refit, landscape), centreShare(zoomed, portrait)], [['0.166667', '0.166667'], ['0.166667', '0.166667']]);
	}

	expectEqual(`${where}: render-bar сливает ячейки`, model.mergePreviewCells({ 0: 'ready', 1: 'ready', 3: 'loading', 4: 'error', 8: 'idle' }, 10, 10), [
		{ start: 0, end: 2, state: 'ready' }, { start: 3, end: 4, state: 'loading' }, { start: 4, end: 5, state: 'error' },
	]);
	expectEqual(`${where}: прежняя сетка render-bar`, [model.previewCellCount(0), model.previewCellCount(6), model.previewCellCount(1000)], [1, 24, 600]);
	const noHardware = settingsModule.videoAdjustHardwareView({ ...base.encode, hw: true }, null);
	const windowHwCaps = { encoders: [{ id: 'h264_nvenc', codec: 'h264', backend: 'cuda', quality_mode: 'cq' }] };
	const cqHardware = settingsModule.videoAdjustHardwareView({ ...base.encode, hw: true }, windowHwCaps);
	const bitrateCaps = { encoders: [{ id: 'h264_videotoolbox', codec: 'h264', backend: 'vt', quality_mode: 'bitrate' }] };
	const bitrateHardware = settingsModule.videoAdjustHardwareView({ ...base.encode, hw: true, pixFmt: 'yuv422p' }, bitrateCaps);
	expectEqual(`${where}: hardware только после пробы`, [noHardware.encoder, noHardware.enabled], [null, false]);
	expectEqual(`${where}: cq не показывает bitrate`, [cqHardware.encoder.id, cqHardware.showBitrate, cqHardware.pixFmtWarning], ['h264_nvenc', false, false]);
	expectEqual(`${where}: bitrate + pixfmt warning`, [bitrateHardware.showBitrate, bitrateHardware.pixFmtWarning], [true, true]);

	// ── Live-canvas: пиксельные алгоритмы общего kit/media/canvasFilters.ts (его
	// импортируют окна ffSwitch и convertFile_v2) не изменились при переносе из
	// src/Utils/canvasFilters.ts — сверка с эталоном из git до байта на поддельном
	// канвасе. Локальных копий в плагинах больше нет. Настоящие ffmpeg и медиа не нужны.
	{
		// Эталон — исходный модуль до переноса в kit; падение git = пропуск с пометкой.
		const referencePath = path.join(t.tmp, `${ID}-canvasFilters-reference.ts`);
		let legacyCanvas = null;
		try {
			const reference = await execFileAsync('git', ['show', 'HEAD:src/Utils/canvasFilters.ts'], { cwd: root });
			await fs.writeFile(referencePath, reference.stdout);
			legacyCanvas = await loadTs(path.relative(root, referencePath), `${ID}-case-legacy-canvasFilters`);
		} catch (e) {
			notes.push(`${where}: эталон canvasFilters из git недоступен — сверка алгоритмов с оригиналом пропущена (${e.message})`);
		}
		const portCanvas = await loadTs('kit/media/canvasFilters.ts', `${ID}-case-canvas`);
		// Минимальный 2D-контекст: буфер пикселей, put/get/clear и nearest-neighbour drawImage.
		class FakeCanvas {
			constructor() { this._w = 0; this._h = 0; this.data = new Uint8ClampedArray(0); }
			get width() { return this._w; }
			set width(value) { if (value !== this._w) { this._w = value; this.data = new Uint8ClampedArray(this._w * this._h * 4); } }
			get height() { return this._h; }
			set height(value) { if (value !== this._h) { this._h = value; this.data = new Uint8ClampedArray(this._w * this._h * 4); } }
			getContext() {
				const target = this;
				return {
					getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(target.data) }),
					createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
					putImageData: (image) => { target.data.set(image.data.subarray(0, target.data.length)); },
					clearRect: () => target.data.fill(0),
					drawImage: (source, sx, sy, sw, sh, dx, dy, dw, dh) => {
						for (let y = 0; y < dh; y++) {
							for (let x = 0; x < dw; x++) {
								const fromX = Math.min(source._w - 1, Math.floor(sx + ((x + 0.5) * sw) / dw));
								const fromY = Math.min(source._h - 1, Math.floor(sy + ((y + 0.5) * sh) / dh));
								const to = ((dy + y) * target._w + dx + x) * 4;
								const from = (fromY * source._w + fromX) * 4;
								for (let c = 0; c < 4; c++) target.data[to + c] = source.data[from + c];
							}
						}
					},
				};
			}
		}
		const seeded = (w, h, seed) => {
			const canvas = new FakeCanvas();
			canvas.width = w;
			canvas.height = h;
			let state = seed >>> 0;
			for (let i = 0; i < canvas.data.length; i++) {
				state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
				canvas.data[i] = state >>> 24;
			}
			return canvas;
		};
		const digest = (canvas) => createHash('sha256').update(Buffer.from(canvas.data.buffer, canvas.data.byteOffset, canvas.data.byteLength)).digest('hex');
		const previousDocument = globalThis.document;
		globalThis.document = { createElement: () => new FakeCanvas() };
		try {
			const filters = [
				['boxblur 3:1 — прямой проход', 'applyBoxBlur', [3, 1], true],
				['boxblur 17:1 — уменьшенный буфер', 'applyBoxBlur', [17, 1], true],
				['eq brightness/contrast/saturation', 'applyFfmpegEq', [{ brightness: 0.2, contrast: 1.3, saturation: 0.7 }], true],
				['eq brightness −0.39', 'applyFfmpegEq', [{ brightness: -0.39, contrast: 1, saturation: 1 }], true],
				['noop eq не трогает пиксели', 'applyFfmpegEq', [{ brightness: 0, contrast: 1, saturation: 1 }], false],
			];
			for (const [name, fn, args, changesPixels] of filters) {
				const source = seeded(97, 61, 7);
				const actual = seeded(97, 61, 7);
				portCanvas[fn](actual, ...args);
				// Сверка не пустая: фильтр действительно меняет (или сохраняет) пиксели.
				expectEqual(`${where}: canvas ${name} — сверка не пустая`, digest(actual) !== digest(source), changesPixels);
				if (legacyCanvas) {
					const expected = seeded(97, 61, 7);
					legacyCanvas[fn](expected, ...args);
					expectEqual(`${where}: canvas ${name} = исходный src/Utils/canvasFilters`, digest(actual), digest(expected));
				}
			}
			for (const [name, spec] of [
				['мягкая тень', { color: '#123456', opacity: 0.6, width: 1080, height: 608, pad: 26, radius: 12, power: 2 }],
				['жёсткая тень с spread', { color: '#ff0000', opacity: 0.8, width: 1120, height: 1960, pad: 0, radius: 0, power: 0 }],
				['цвет по умолчанию и клип прозрачности', { color: '', opacity: 2, width: 10, height: 10, pad: 0, radius: 0, power: 0 }],
			]) {
				const actual = portCanvas.makeShadowLayer(spec);
				// Опорная геометрия слоя тени: size + 2·pad, даже при нулевом радиусе.
				expectEqual(`${where}: canvas тень: ${name} — геометрия`, [actual.width, actual.height], [spec.width + spec.pad * 2, spec.height + spec.pad * 2]);
				if (legacyCanvas) {
					const expected = legacyCanvas.makeShadowLayer(spec);
					expectEqual(`${where}: canvas тень: ${name}`, [actual.width, actual.height, digest(actual)], [expected.width, expected.height, digest(expected)]);
				}
			}
		} finally {
			if (previousDocument === undefined) delete globalThis.document;
			else globalThis.document = previousDocument;
		}
	}

	// Production window.js монтируется через серверный React с полным unavailable-host.
	{
		const reactModule = await import('react');
		const jsxRuntime = await import('react/jsx-runtime');
		const { renderToStaticMarkup } = await import('react-dom/server');
		const React = reactModule.default ?? reactModule;
		const previousHost = globalThis.__ffwHost;
		globalThis.__ffwHost = { React, jsxRuntime };
		const unavailable = {
			frame: async () => null, inputUrl: async () => null, probe: async () => null, fonts: async () => [],
			media: { pick: async () => [], input: async () => null, resolve: async () => null, url: async () => null, audio: async () => null },
			fileKinds: async () => ({}), hardware: async () => null,
			fontFiles: { load: async () => null, ensureInProject: async () => null, stashInProject: async () => false },
			temp: { writeText: async () => null, remove: async () => {} },
			presets: { list: async () => [], read: async () => null, write: async () => false, remove: async () => false },
		};
		try {
			const production = await import(pathToFileURL(path.join(v2.dir, 'window.js')).href + `?case=${Date.now()}`);
			let writes = 0;
			const render = (value, inputs = []) => renderToStaticMarkup(React.createElement(production.default, { value, onChange: () => { writes++; }, inputs, host: unavailable, lang: 'ru' }));
			const html = render(base);
			// VideoAdjustPanel 0.1 (файловые кнопки, три секции), canvas-превью, render-bar и точный кадр.
			expectEqual(`${where}: production окно монтируется`, [
				html.includes('<canvas'), html.includes('FG: Select FG file'), html.includes('← same as FG'), html.includes('Select FG file to preview'),
				html.includes('Use FG as Background'), html.includes('Auto (opposite format)'), html.includes('Final Format (px) — auto'),
				html.includes('FG Layer'), html.includes('BG Layer'), html.includes('Output encoding'), html.includes('Точный кадр'),
				!html.includes('BG Color'), !html.includes('<video'), writes,
			], [true, true, true, true, true, true, true, true, true, true, true, true, true, 0]);
			// Без источника кадра точный рендер недоступен — кнопка выключена, как `disabled={!graph}` 0.1.
			expectEqual(`${where}: production без источника — точный кадр выключен`, /<button[^>]*disabled=""[^>]*title="Render the exact ffmpeg composite for the current frame"/.test(html), true);
			const external = { ...structuredClone(base), useFgAsBg: false };
			const noBackground = render(external);
			expectEqual(`${where}: production BG Color — только без BG (0.1)`, [noBackground.includes('BG Color'), noBackground.includes('Select BG file')], [true, true]);
			const linked = render(external, [{ port: 'inputBG', type: 'video', name: 'bg.mp4' }, { port: 'inputFG', type: 'video', name: 'clip.mp4' }]);
			expectEqual(`${where}: production подключённые входы — имена в панели, без BG Color`, [linked.includes('BG Color'), linked.includes('FG: clip.mp4'), linked.includes('BG: bg.mp4'), writes], [false, true, true, 0]);
		} finally {
			if (previousHost === undefined) delete globalThis.__ffwHost; else globalThis.__ffwHost = previousHost;
		}
		const windowCode = await fs.readFile(path.join(v2.dir, 'window.js'), 'utf8');
		expectEqual(`${where}: production окно без commands/сторов/src`, /commands\.|useProcessingStatus_store|typeOfFile_store|src\/NODE_WIN|@\/Utils/.test(windowCode), false);
	}
	notes.push(`${where}: window helpers — media.pick/resolve/url/input + storedPath, FrameSpec path|port, приоритет ручной/вход, canvas-алгоритмы = src/Utils/canvasFilters, previewQueue render-bar, hardware и production mount на моках`);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, 'ffSwitch.js', 'ffSwitchFunc');
	if (!v1) { notes.push(`${where}: нет distr-plugins/${ID}@0.1 — parity пропущен`); return; }
	const description = harness.machineDescription();
	async function both({ fg = ['clip.mp4'], bg = [], settings = base, legacyRaw, durationMode = 'Min', linkedDuration, targetPath = [], link, hwCaps = null } = {}) {
		const imports = {
			inputFG: fg.map((file) => `${IN}/${file}`), inputBG: bg.map((file) => `${IN}/${file}`),
			...(linkedDuration !== undefined ? { ddm: [String(linkedDuration)] } : {}),
			...(link ? { targetPath: Array.isArray(link) ? link : [link] } : {}),
		};
		const common = { id: 'n1', targetPath, import: imports };
		const oldRaw = legacyRaw !== undefined ? legacyRaw : JSON.stringify(settings);
		const nextValue = legacyRaw !== undefined ? legacyRaw : settings;
		const old = harness.machineHost({ probe, files: DISK, machine: { hwCaps } });
		let oldOutput = null, oldError = null;
		try { oldOutput = await v1({ ...structuredClone(common), ddm: durationMode, videoAdjustSettings: oldRaw }, description, old.pluginCtx); }
		catch (error) { oldError = error instanceof Error ? error.message : String(error); }
		const r = await harness.machineRun(t, {
			node: v2.node, run: v2.run, description, probe, files: DISK, machine: { hwCaps },
			execObj: { ...structuredClone(common), durationMode, videoAdjustSettings: nextValue },
		});
		return {
			v1: { output: mask(oldOutput), error: oldError, ffmpeg: mask(old.calls.ffmpeg), getInfo: old.calls.getInfo, log: mask(old.calls.log) },
			v2: { output: mask(r.output), error: r.error, ffmpeg: mask(r.calls.ffmpeg), getInfo: r.calls.getInfo, log: mask(r.calls.log) },
			raw: r,
		};
	}

	const externalBg = { ...structuredClone(base), useFgAsBg: false };
	const solidBg = { ...structuredClone(base), useFgAsBg: false, bgColor: '#1a2b3c' };
	const fixed = { ...structuredClone(base), autoFormat: false, finalFormat: [1920, 1080] };
	const tiles = {
		...structuredClone(base), autoFormat: false, finalFormat: [1920, 1080], useFgAsBg: false,
		fg: { copies: 3, fitPercent: 65, shadow: { enabled: true, blur: 12, spread: 9, offsetX: 10, offsetY: 20, opacity: 0.6, color: '#123456' } },
		bg: { copies: 3, adjust: { blur: 7.5, brightness: 0.2, contrast: 1.3, saturation: 0.7, hFlip: true } },
	};
	const hardShadow = { ...structuredClone(base), fg: { ...base.fg, copies: 2, shadow: { enabled: true, blur: 0, spread: 20, offsetX: 0, offsetY: 0, opacity: 0.8, color: '#ff0000' } } };
	const noShadow = { ...structuredClone(base), fg: { ...base.fg, shadow: { ...base.fg.shadow, enabled: true, opacity: 0 } } };
	const prores = { ...structuredClone(base), encode: { container: 'mov', codec: 'prores', preset: 'faster', crf: 22, pixFmt: 'yuva444p10le', alpha: true } };
	const original = { ...structuredClone(base), encode: { container: 'original', codec: 'h264', preset: 'faster', crf: 22, pixFmt: 'yuv420p' } };
	const hardware = { ...structuredClone(base), encode: { container: 'mp4', codec: 'h264', preset: 'faster', crf: 22, pixFmt: 'yuv420p', hw: true } };
	const HW_CAPS = { encoders: [{ id: 'h264_nvenc', codec: 'h264', backend: 'cuda', quality_mode: 'cq' }] };
	const scenarios = [
		['умолчание FG=BG', {}], ['внешний BG', { bg: ['second.mov'], settings: externalBg }],
		['solid BG', { settings: solidBg }], ['fixed landscape', { settings: fixed }],
		['auto portrait → landscape', { fg: ['portrait.mp4'] }],
		['3 FG + 3 BG + фильтры + тень', { fg: ['clip.mp4', 'portrait.mp4'], bg: ['second.mov'], settings: tiles }],
		['жёсткая тень со spread', { settings: hardShadow }], ['тень с opacity 0', { settings: noShadow }],
		['Max duration', { fg: ['clip.mp4', 'portrait.mp4'], settings: { ...structuredClone(base), fg: { ...base.fg, copies: 2 } }, durationMode: 'Max' }],
		['linked timecode', { fg: ['clip.mp4', 'portrait.mp4'], settings: { ...structuredClone(base), fg: { ...base.fg, copies: 2 } }, linkedDuration: 7 }],
		['без аудио', { fg: ['silent.mp4'] }], ['image input', { fg: ['photo.jpg'] }],
		['циклические FG slots', { fg: ['clip.mp4', 'portrait.mp4'], settings: { ...structuredClone(base), fg: { ...base.fg, copies: 4 } } }],
		['ProRes alpha', { settings: prores }], ['container original', { fg: ['second.mov'], settings: original }],
		['путь частями', { targetPath: ['out', '$clearName'] }], ['путь со связи', { targetPath: ['$clearName'], link: '/links/dir' }],
		['GPU NVENC', { settings: hardware, hwCaps: HW_CAPS }], ['hw без пробы → CPU', { settings: hardware }],
		['нет FG', { fg: [] }],
	];
	let compared = 0;
	for (const [name, input] of scenarios) {
		const r = await both(input);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
	}
	// Независимый опорный граф и полная команда по умолчанию.
	{
		const r = await both();
		const out = `${WORK}/clip (switch ***).mp4`;
		const filter = '[1:v]setpts=PTS-STARTPTS,scale=-1:1920,crop=1080:1920[bg_final];[0:v]setpts=PTS-STARTPTS,scale=1080:608,crop=1080:608:0:0[fg0];[bg_final][fg0]overlay=0:656[vout]';
		expectEqual(`${where}: опорный выход`, r.v2.output, [out]);
		expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg, [[
			'-y', '-i', `${IN}/clip.mp4`, '-i', `${IN}/clip.mp4`, '-filter_complex', filter,
			'-map', '[vout]', '-map', '0:a', '-c:a', 'aac', '-t', '6',
			'-c:v', 'libx264', '-preset', 'faster', '-crf', '22', '-pix_fmt', 'yuv420p', '-threads', '0', out,
		]]);
		const graph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
		expectEqual(`${where}: graph.js`, [typeof graph.buildGraph, typeof graph.buildFfSwitchGraph], ['function', 'function']);
		expectEqual(`${where}: окно собрано`, await t.exists(path.join(v2.dir, 'window.js')), true);
		const gpu = await both({ settings: hardware, hwCaps: HW_CAPS });
		const args = gpu.v2.ffmpeg[0];
		expectEqual(`${where}: GPU args`, args.slice(args.indexOf('-c:v'), args.indexOf('-threads')), ['-c:v', 'h264_nvenc', '-preset', 'p3', '-rc', 'vbr', '-cq', '22', '-b:v', '0', '-pix_fmt', 'yuv420p']);
	}
	// Пустые и битые настройки сохраняют пропуск 0.1; умолчание получают только новые ноды.
	for (const legacyRaw of ['', '{bad']) {
		const r = await both({ legacyRaw });
		expectEqual(`${where}: незаданные настройки ${JSON.stringify(legacyRaw)}`, [r.v1.output, r.v2.output, r.v2.ffmpeg], [[], [], []]);
	}
	notes.push(`${where}: ffmpeg args/outputs/probe/log совпали с 0.1 — ${compared} сценариев`);
	notes.push(`${where}: ddm остаётся timecode-входом, Min/Max переехал в durationMode; пустые настройки сохраняют пропуск 0.1; путь разбирает ctx.output`);
}
