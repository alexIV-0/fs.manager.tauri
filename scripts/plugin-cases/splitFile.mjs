// splitFile 0.2 против 0.1: upgrade, затем одни входы на бандле 0.1 и на полном
// машинном шаге 0.2 (runPluginV2 + MachineContext). getInfo/run/detectScenes/
// detectBlackFrames подменены, реальный ffmpeg не вызывается. Случайная длительность
// получает одинаковый Math.random в обеих линиях; случайная часть имени — maskRandom.
// Сверяются выходы, ffmpeg args, probe/стыки, длительность, подписи и журнал.
// Отличия путей без связи и абсолютной папки проверяются отдельно и названы в notes.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const CLIP = `${IN}/clip.mp4`;
const LONG = `${IN}/long take.mov`;

function mediaInfo(durationInSeconds, extra = {}) {
	return { durationInSeconds, durationInTimcode: '', width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080, rotation: 0, fps: 25, hasVideo: true, hasAudio: true, codec_name: 'h264', pix_fmt: 'yuv420p', ...extra };
}
const MEDIA = {
	[CLIP]: mediaInfo(12),
	[LONG]: mediaInfo(9, { codec_name: 'prores', pix_fmt: 'yuv422p10le' }),
};
const SCENES = { [CLIP]: [0, 2.5, 5, 9], [LONG]: [0, 4] };
const BLACK = { [CLIP]: [1.5, 8], [LONG]: [6] };
const HW_CAPS = { encoders: [{ id: 'h264_nvenc', codec: 'h264', backend: 'cuda', quality_mode: 'cq' }] };

function fakeFfmpeg() {
	const rec = { run: [], text: [], duration: [], getInfo: [], scenes: [], black: [] };
	const ffmpeg = {
		getInfo: async (p) => {
			rec.getInfo.push(p);
			if (!MEDIA[p]) throw new Error(`нет ${p}`);
			return MEDIA[p];
		},
		run: async (arg) => {
			const args = Array.isArray(arg) ? arg : (arg?.command ?? []);
			rec.run.push(args);
			rec.text.push(arg?.text ?? null);
			const duration = arg?.duration;
			rec.duration.push(typeof duration === 'number' && duration > 0 ? duration : null);
			return { exit_code: 0, stdout: '', stderr: '', killed: false };
		},
		detectScenes: async (p) => {
			rec.scenes.push(p);
			return [...(SCENES[p] ?? [0])];
		},
		detectBlackFrames: async (p) => {
			rec.black.push(p);
			return [...(BLACK[p] ?? [])];
		},
	};
	return { ffmpeg, rec };
}

async function withRandom(values, fn) {
	const original = Math.random;
	let index = 0;
	Math.random = () => values[Math.min(index++, values.length - 1)] ?? 0;
	try {
		return await fn();
	} finally {
		Math.random = original;
	}
}

const oldText = (text) => typeof text === 'string' ? text.replace('[split file]\n', `[${ID}] `) : text;

export default async function splitFileCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	const { maskRandom } = harness;
	const mask = (value) => {
		if (typeof value === 'string') return maskRandom(value);
		if (Array.isArray(value)) return value.map(mask);
		if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mask(item)]));
		return value;
	};

	// ── upgrade 0.1 → 0.2 ────────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		const custom = { container: 'mov', codec: 'prores', preset: 'faster', crf: 22, pixFmt: 'yuva444p10le', alpha: true };
		expectEqual(`${where}: upgrade`, v2.upgrade({ targetPath: '$clearName', splitBy: 5, sceneDetection: 'true', blackFrames: false, encode: JSON.stringify(custom) }, '0.1'), {
			targetPath: ['$clearName'], splitBy: [5, 5], sceneDetection: true, blackFrames: false, encode: custom,
		});
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), {
			targetPath: [], splitBy: [0, 0], sceneDetection: false, blackFrames: false,
			encode: { container: 'mp4', codec: 'h264', preset: 'superfast', crf: 23, pixFmt: 'yuv420p' },
		});
		expectEqual(`${where}: upgrade диапазона`, v2.upgrade({ splitBy: ['2.5', 7] }, '0.1').splitBy, [2.5, 7]);
		const fresh = { splitBy: [3, 4], encode: { container: 'mp4' } };
		expectEqual(`${where}: upgrade чужой линии`, v2.upgrade(fresh, '0.2'), fresh);
	}

	// ── Описание и прежний выход ──────────────────────────────────────────────
	expectEqual(`${where}: id как у 0.1`, [...v2.node.inputs.map((p) => p.id), ...v2.node.fields.map((f) => f.id)], ['inputFile', 'targetPath', 'splitBy', 'sceneDetection', 'blackFrames', 'encode']);
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);
	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: выход по типу входа`, [ui.data.output?.sourceProperty, props.get('inputFile')?.outputType], ['inputFile', 'accepted']);
	expectEqual(`${where}: encode стал переносимым окном`, [props.get('encode')?.controlType, props.get('encode')?.controlProps.value.preset], ['pluginWindow', 'superfast']);
	const graph = await import(pathToFileURL(path.join(v2.dir, 'graph.js')).href);
	expectEqual(`${where}: graph.js экспортирует buildGraph/buildSplitSpans`, [typeof graph.buildGraph, typeof graph.buildSplitSpans], ['function', 'function']);

	// ── Окно EncodeSettingsPanel: одна проба с run и те же условия контролов ──
	const windowSettings = await t.loadTs('plugins-dev/splitFile/settings.ts', `${ID}-case-window-settings`);
	const encodeBase = windowSettings.defaultSplitEncode();
	const noHardware = windowSettings.splitHardwareView({ ...encodeBase, hw: true }, null);
	const cqHardware = windowSettings.splitHardwareView({ ...encodeBase, hw: true }, HW_CAPS);
	const bitrateHardware = windowSettings.splitHardwareView({ ...encodeBase, hw: true, pixFmt: 'yuv422p' }, { encoders: [{ id: 'h264_videotoolbox', codec: 'h264', backend: 'vt', quality_mode: 'bitrate' }] });
	expectEqual(`${where}: окно encoder только после пробы`, [noHardware.encoder, noHardware.enabled, noHardware.showBitrate], [null, false, false]);
	expectEqual(`${where}: окно cq не показывает bitrate`, [cqHardware.encoder.id, cqHardware.enabled, cqHardware.showBitrate, cqHardware.pixFmtWarning], ['h264_nvenc', true, false, false]);
	expectEqual(`${where}: окно bitrate только quality_mode=bitrate + pixfmt warning`, [bitrateHardware.enabled, bitrateHardware.showBitrate, bitrateHardware.pixFmtWarning], [true, true, true]);
	const alphaHardware = windowSettings.splitHardwareView({ ...encodeBase, container: 'mov', codec: 'prores', pixFmt: 'yuva444p10le', alpha: true, hw: true }, HW_CAPS);
	expectEqual(`${where}: окно alpha не предлагает encoder`, alphaHardware.encoder, null);
	expectEqual(`${where}: окно container сохраняет совместимый codec`, windowSettings.changeSplitContainer({ ...encodeBase, codec: 'h265' }, 'mov').codec, 'h265');
	expectEqual(`${where}: окно container заменяет несовместимый codec`, windowSettings.changeSplitContainer({ ...encodeBase, codec: 'prores' }, 'mp4').codec, 'h264');
	{
		const reactModule = await import('react');
		const jsxRuntime = await import('react/jsx-runtime');
		const { renderToStaticMarkup } = await import('react-dom/server');
		const React = reactModule.default ?? reactModule;
		const previousHost = globalThis.__ffwHost;
		globalThis.__ffwHost = { React, jsxRuntime };
		const unavailable = {
			frame: async () => null, inputUrl: async () => null, probe: async () => null, fonts: async () => [],
			media: { pick: async () => [], resolve: async () => null, url: async () => null, audio: async () => null },
			fileKinds: async () => ({}), hardware: async () => null,
			fontFiles: { load: async () => null, ensureInProject: async () => null, stashInProject: async () => false },
			temp: { writeText: async () => null, remove: async () => {} },
			presets: { list: async () => [], read: async () => null, write: async () => false, remove: async () => false },
		};
		try {
			const production = await import(pathToFileURL(path.join(v2.dir, 'window.js')).href + `?case=${Date.now()}`);
			let writes = 0;
			const html = renderToStaticMarkup(React.createElement(production.default, { value: encodeBase, onChange: () => { writes++; }, inputs: [], host: unavailable, lang: 'ru' }));
			expectEqual(`${where}: production encode-окно монтируется`, [html.includes('container'), html.includes('codec'), html.includes('pix_fmt'), writes], [true, true, true, 0]);
		} finally {
			if (previousHost === undefined) delete globalThis.__ffwHost; else globalThis.__ffwHost = previousHost;
		}
		const windowCode = await fs.readFile(path.join(v2.dir, 'window.js'), 'utf8');
		expectEqual(`${where}: production encode-окно без commands/сторов/src`, /commands\.|useProcessingStatus_store|typeOfFile_store|src\/NODE_WIN|@\/Utils/.test(windowCode), false);
	}
	notes.push(`${where}: encode window helpers и production mount — probe/cq/bitrate/pixFmt/container на моках`);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка пропущена`);
		return;
	}
	const description = harness.machineDescription();

	async function both({ files = [CLIP], targetPath = [], splitBy = [0, 0], sceneDetection = false, blackFrames = false, encode = '', link = IN, hwCaps = null, random = [0] } = {}) {
		const imports = { inputFile: files, ...(link ? { targetPath: [link] } : {}) };
		const oldParams = { targetPath, splitBy, sceneDetection, blackFrames, encode };
		const old = fakeFfmpeg();
		const host1 = harness.machineHost({ machine: { ffmpeg: old.ffmpeg, hwCaps } });
		let output1 = null;
		let error1 = null;
		await withRandom(random, async () => {
			try {
				output1 = await v1({ id: 'n1', ...structuredClone(oldParams), import: structuredClone(imports) }, description, host1.pluginCtx);
			} catch (error) {
				error1 = error instanceof Error ? error.message : String(error);
			}
		});

		const next = fakeFfmpeg();
		const result = await withRandom(random, () => harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { id: 'n1', ...v2.upgrade(structuredClone(oldParams), '0.1'), import: structuredClone(imports) },
			description,
			machine: { ffmpeg: next.ffmpeg, hwCaps },
		}));
		return {
			v1: mask({ output: output1, error: error1, ffmpeg: old.rec.run, text: old.rec.text.map(oldText), duration: old.rec.duration, getInfo: old.rec.getInfo, scenes: old.rec.scenes, black: old.rec.black, status: host1.calls.statusbar.map(oldText), log: host1.calls.log }),
			v2: mask({ output: result.output, error: result.error, ffmpeg: next.rec.run, text: next.rec.text, duration: next.rec.duration, getInfo: next.rec.getInfo, scenes: next.rec.scenes, black: next.rec.black, status: result.calls.statusbar, log: result.calls.log }),
			raw: { old, next, result, host1 },
		};
	}

	const prores = JSON.stringify({ container: 'mov', codec: 'prores', preset: 'faster', crf: 22, pixFmt: 'yuva444p10le', alpha: true });
	const original = JSON.stringify({ container: 'original', codec: 'h264', preset: 'superfast', crf: 23, pixFmt: 'yuv420p' });
	const hardware = JSON.stringify({ container: 'mp4', codec: 'h264', preset: 'superfast', crf: 23, pixFmt: 'yuv420p', hw: true });
	const scenarios = [
		['по умолчанию — сцены', {}],
		['фиксированные 2 секунды', { splitBy: [2, 2] }],
		['случайный диапазон без сцен', { splitBy: [2, 4], random: [0, 0.5, 0.9, 0.2, 0.7] }],
		['сцены с пределом 4', { splitBy: [4, 4], sceneDetection: true }],
		['сцены + чёрные кадры', { sceneDetection: true, blackFrames: true }],
		['только чёрные кадры с пределом', { splitBy: [5, 5], blackFrames: true }],
		['оба детектора и случайный диапазон', { splitBy: [3, 6], sceneDetection: true, blackFrames: true, random: [0.2, 0.8, 0.4, 0.6] }],
		['два входа', { files: [CLIP, LONG], splitBy: [6, 6] }],
		['контейнер original и MOV', { files: [LONG], splitBy: [3, 3], encode: original }],
		['ProRes alpha', { files: [LONG], splitBy: [4, 4], encode: prores }],
		['GPU NVENC', { splitBy: [4, 4], encode: hardware, hwCaps: HW_CAPS }],
		['hw=true без пробы → CPU', { splitBy: [4, 4], encode: hardware }],
		['маски пути и связь', { splitBy: [4, 4], targetPath: ['out', '$clearName'], link: '/links/dir' }],
		['старый числовой splitBy', { splitBy: 5 }],
		['один сегмент на весь файл → источник', { splitBy: [12, 12] }],
		['пустой вход', { files: [] }],
	];
	let compared = 0;
	let ffmpegCalls = 0;
	for (const [name, options] of scenarios) {
		const result = await both(options);
		expectEqual(`${where} ↔ 0.1: ${name}`, result.v2, result.v1);
		compared++;
		ffmpegCalls += result.v1.ffmpeg.length;
	}
	if (ffmpegCalls < 30) fail(where, `слишком мало команд ffmpeg в parity (${ffmpegCalls})`);

	// Опорные значения: не две одинаково пустые сверки.
	{
		const result = await both({ splitBy: [2, 2] });
		const first = `${IN}/clip (split ***)-1.mp4`;
		expectEqual(`${where}: опорный выход`, result.v2.output.slice(0, 2), [first, `${IN}/clip (split ***)-2.mp4`]);
		expectEqual(`${where}: опорный ffmpeg`, result.v2.ffmpeg[0], ['-y', '-ss', '0', '-i', CLIP, '-c:v', 'libx264', '-preset', 'superfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-t', '2', first]);
		const rendered = await both({ splitBy: [4, 4], encode: hardware, hwCaps: HW_CAPS });
		const args = rendered.v2.ffmpeg[0];
		expectEqual(`${where}: GPU args`, args.slice(args.indexOf('-c:v'), args.indexOf('-c:a')), ['-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'vbr', '-cq', '23', '-b:v', '0', '-pix_fmt', 'yuv420p']);
	}
	notes.push(`${where}: ffmpeg args/outputs/probe/detectors совпали с 0.1 — ${compared} сценариев, ${ffmpegCalls} вызовов ffmpeg`);

	// source-prefix повторяет папку источника и прежнюю нормализацию всех особых частей.
	{
		const result = await both({ splitBy: [4, 4], link: null });
		expectEqual(`${where}: без связи — папка источника`, result.v2.output.slice(0, 2), [`${IN}/clip (split ***)-1.mp4`, `${IN}/clip (split ***)-2.mp4`]);
		expectEqual(`${where}: без связи — полный паритет`, [result.v2.output, result.v2.ffmpeg], [result.v1.output, result.v1.ffmpeg]);
	}
	for (const targetPath of [['/abs/dir'], ['./sub', '$clearName'], ['../renders', '$clearName']]) {
		const rendered = await both({ splitBy: [4, 4], targetPath, link: null });
		expectEqual(`${where}: source-prefix ${targetPath.join('/')}`, [rendered.v2.output, rendered.v2.ffmpeg, rendered.v2.error], [rendered.v1.output, rendered.v1.ffmpeg, rendered.v1.error]);
	}
	{
		const result = await both({ splitBy: [12, 12], targetPath: ['/abs/dir'], link: null });
		expectEqual(`${where}: ранний источник остаётся паритетным`, [result.v2.output, result.v2.error], [result.v1.output, result.v1.error]);
	}
	notes.push(`${where}: source-prefix совпал с 0.1 — пустой путь, связь, /abs, ./ и ../`);
}
