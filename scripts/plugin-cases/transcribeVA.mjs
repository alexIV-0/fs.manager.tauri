// transcribeVA 0.2 против 0.1: upgrade, assets, NODE_WIN и одинаковые графы на
// бандле 0.1 / полном machineRun 0.2. whisper-cli, ffmpeg, fs и часы подменены;
// настоящий whisper и внешние сервисы не запускаются. Сверяются exec/ffmpeg, JSON,
// тайминги, содержимое файлов, выходы, логи и ошибки. Отличия названы в notes.

import fs from 'fs/promises';

const ID = 'transcribeVA';
const where = 'transcribeVA 0.2 ↔ 0.1';
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';
const PROJECT = '/gd/Main/Proj';
const MODELS = '/models/whisper';
const A = `${IN}/a.mp4`;
const B = `${IN}/b.mp4`;
const clone = (v) => structuredClone(v);

const DEFAULT_WORDS = [
	{ text: 'Hello', from: 100, to: 250 },
	{ text: 'world.', from: 400, to: 700 },
	{ text: 'Broken', from: 0, to: 0 },
	{ text: 'tail', from: 1000, to: 1200 },
];
function transcript(words = DEFAULT_WORDS) {
	return JSON.stringify({
		transcription: words.map((w) => ({
			text: w.text,
			offsets: { from: w.from === 0 && w.to === 0 ? 9999 : w.from, to: w.from === 0 && w.to === 0 ? 9999 : w.to },
			tokens: [{ text: w.text, offsets: { from: w.from, to: w.to } }],
		})),
	});
}
const VAD_TWO = [
	{ o0: 1000, o1: 2000, v0: 0, v1: 1000 },
	{ o0: 4000, o1: 5000, v0: 1000, v1: 2000 },
];
const vadLine = (s) => `vad_segment_info: orig_start: ${s.o0 / 1000}, orig_end: ${s.o1 / 1000}, vad_start: ${s.v0 / 1000}, vad_end: ${s.v1 / 1000}`;

async function loadPluginMasks(t) {
	const stub = {
		name: 'host-ipc-stub',
		setup(b) {
			b.onResolve({ filter: /Utils\/(tauri-api|storageSeam|projectFonts)$/ }, (a) => ({ path: a.path, namespace: 'host-ipc-stub' }));
			b.onLoad({ filter: /.*/, namespace: 'host-ipc-stub' }, () => ({
				contents: 'export const tauriAPI = {}; export const listFolder = () => {}; export const ensureLocal = async (p) => p; export const ensureProjectFont = () => {};' +
					' export const normalizeFontName = (s) => s; export const projectFontsDir = () => "";',
				loader: 'js',
			}));
		},
	};
	return (await t.loadTs('src/PluginAPI/host.ts', `${ID}-case-host`, [stub])).pluginMasks;
}

async function withClock(fn) {
	const RealDate = Date;
	const at = RealDate.parse('2026-12-03T12:00:00');
	class FixedDate extends RealDate {
		constructor(...args) { super(...(args.length ? args : [at])); }
		static now() { return at; }
	}
	globalThis.Date = FixedDate;
	try { return await fn(); } finally { globalThis.Date = RealDate; }
}

/** Подмена машины: JSON whisper пишется в общую память fs, никаких процессов. */
function fakeRuntime(behavior = {}) {
	const files = new Map(Object.entries(behavior.files ?? {}));
	const dirs = new Set();
	const calls = { exec: [], ffmpeg: [], ffmpegText: [], getInfo: [], mkdir: [], remove: [] };
	const model = behavior.model ?? 'ggml-large-v3-turbo.bin';
	const available = behavior.availableModels ?? ['ggml-tiny.bin', model];
	const write = (p, text) => {
		files.set(p, String(text));
		dirs.add(p.replace(/[\\/][^\\/]*$/, ''));
	};
	const fsFake = {
		exists: async (p) => {
			if (p.endsWith('/whisper-cli') || p.endsWith('/whisper-cli.exe')) return !behavior.missingBinary;
			if (p.includes('/whisper/vad/')) return !behavior.noVad && p.endsWith('ggml-silero-v6.2.0.bin');
			if (p.startsWith(`${MODELS}/`)) return available.includes(p.slice(MODELS.length + 1));
			return files.has(p) || dirs.has(p);
		},
		read: async (p) => {
			if (!files.has(p)) throw new Error(`нет файла ${p}`);
			return files.get(p);
		},
		write: async (p, text) => write(p, text),
		append: async (p, text) => write(p, (files.get(p) ?? '') + String(text)),
		mkdir: async (p) => { calls.mkdir.push(p); dirs.add(p); },
		remove: async (p) => {
			calls.remove.push(p);
			for (const k of [...files.keys()]) if (k === p || k.startsWith(`${p}/`)) files.delete(k);
			for (const d of [...dirs]) if (d === p || d.startsWith(`${p}/`)) dirs.delete(d);
			return true;
		},
	};
	const ffmpeg = {
		getInfo: async (p) => {
			calls.getInfo.push(p);
			if (behavior.mediaThrows) throw new Error('bad media');
			return { hasAudio: behavior.hasAudio !== false, durationInSeconds: 6, durationInTimcode: '00:00:06,000' };
		},
		run: async (arg) => {
			const args = Array.isArray(arg) ? arg : arg.command;
			calls.ffmpeg.push(args);
			calls.ffmpegText.push(Array.isArray(arg) ? null : (arg.text ?? null));
			if (behavior.ffmpegThrows) throw new Error('ffmpeg failed');
			return { exit_code: 0, stdout: '', stderr: '', killed: false };
		},
	};
	const exec = async (bin, args) => {
		calls.exec.push([bin, [...args]]);
		if (args.includes('--detect-language')) {
			if (behavior.probeThrows) throw new Error('probe failed');
			const map = behavior.vadMap ?? [];
			return {
				exit_code: 0, killed: false,
				stdout: behavior.noLanguage ? 'no language here\n' : `auto-detected language: ${behavior.language ?? 'ru'}\n`,
				stderr: map.map(vadLine).join('\n'),
			};
		}
		if (behavior.transcribeThrows) throw new Error('whisper crashed');
		if (behavior.transcribeExit) return { exit_code: behavior.transcribeExit, stdout: '', stderr: 'bad transcription', killed: false };
		if (!behavior.missingJson) {
			const outputAt = args.indexOf('--output-file');
			const pieces = outputAt >= 0 ? [`${args[outputAt + 1]}.json`] : args.filter((a) => a.endsWith('.wav')).map((p) => `${p}.json`);
			pieces.forEach((p, i) => {
				const custom = behavior.jsonFor?.(p, i);
				write(p, behavior.invalidJson ? '{not json' : (custom ?? transcript()));
			});
		}
		return { exit_code: 0, stdout: '', stderr: behavior.mainLanguageLog ? 'auto-detected language: ru\n' : '', killed: false };
	};
	const machine = {
		fs: fsFake,
		ffmpeg,
		exec,
		system: { cpuCount: async () => 8 },
		paths: {
			tmpdir: async () => '/tmp',
			platformTarget: async () => behavior.platform ?? 'mac-arm64',
			pluginInstallPath: async () => behavior.noRoot || behavior.devRoot ? null : '/plugin',
			pluginsDev: async () => {
				if (behavior.noRoot) throw new Error('no dev root');
				return '/dev';
			},
		},
	};
	return { machine, fs: fsFake, calls, files };
}

function tempForm(s) {
	return s
		.replace(/\/tmp\/whisper\/[A-Za-z0-9_-]+/g, '<tmp>')
		.replace(/\/tmp\/ffw-plugins\/processing\/transcribeVA-n1-[A-Za-z0-9_-]+\/whisper_[A-Za-z0-9_-]+/g, '<tmp>');
}
function norm(v, harness) {
	if (typeof v === 'string') return harness.maskRandom(tempForm(v));
	if (Array.isArray(v)) return v.map((x) => norm(x, harness));
	if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [norm(k, harness), norm(x, harness)]));
	return v;
}

const settings = (over = {}) => ({
	targetPath: [], whisperModel: 'ggml-large-v3-turbo.bin', vadThreshold: 0,
	crossContext: false, promptHint: '', outputFormat: 'JSONfull', ...over,
});
const makeExec = (files = [A], over = {}) => ({
	id: 'n1', ...settings(over),
	import: { inputFile: files, ...(over.targetLink ? { targetPath: over.targetLink } : {}) },
});

export default async function transcribeVACase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const v2 = await harness.loadV2(t, ID, '0.2');
	if (!v2) return fail(where, `нет сборки ${ID}@0.2 — npm run plug:build ${ID}`);

	// Ресурсы — не только наличие каталога: ключевые файлы совпадают по размеру.
	const assets = ['mac-arm64/whisper-cli', 'mac-x64/whisper-cli', 'win-x64/whisper-cli.exe', 'win-x64/whisper.dll', 'vad/ggml-silero-v6.2.0.bin'];
	for (const rel of assets) {
		const [a, b] = await Promise.all([
			fs.stat(`${root}/plugins-dev/${ID}/whisper/${rel}`),
			fs.stat(`${root}/distr-plugins/${ID}@0.2/whisper/${rel}`),
		]);
		expectEqual(`${where}: asset ${rel}`, [a.isFile(), b.isFile(), b.size], [true, true, a.size]);
	}

	expectEqual(`${where}: hosts`, v2.node.hosts, ['machine']);
	expectEqual(`${where}: id входа и полей`, [v2.node.inputs.map((p) => p.id), v2.node.fields.map((f) => f.id)], [['inputFile'], ['targetPath', 'whisperModel', 'vadThreshold', 'crossContext', 'promptHint', 'outputFormat']]);
	if (!v2.upgrade) fail(where, 'нет upgrade');
	else {
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), settings({ vadThreshold: 0.3 }));
		expectEqual(`${where}: upgrade значений`, v2.upgrade({ targetPath: 'OUT', whisperModel: ['ggml-base.bin'], vadThreshold: '9', crossContext: 1, promptHint: ['Имена'], outputFormat: 'bad' }, '0.1'), {
			targetPath: ['OUT'], whisperModel: 'ggml-base.bin', vadThreshold: 0.9, crossContext: true, promptHint: 'Имена', outputFormat: 'JSONfull',
		});
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ outputFormat: 'txt' }, '0.2'), { outputFormat: 'txt' });
	}

	const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: модель — прежний DDM`, [props.get('whisperModel')?.controlType, props.get('whisperModel')?.controlProps.options], ['ddm', ['#whisperModels', 'Custom File...']]);
	expectEqual(`${where}: saveTo со связью`, [props.get('targetPath')?.controlType, props.get('targetPath')?.isInput], ['autocomplete', true]);
	expectEqual(`${where}: тип выхода от outputFormat`, [ui.data.output?.sourceProperty, props.get('outputFormat')?.outputType], ['outputFormat', 'typeByExtension']);

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'transcribeAudioFunc');
	if (!v1) return fail(where, 'нет старой сборки transcribeVA@0.1');
	const pluginMasks = await loadPluginMasks(t);
	const description = harness.machineDescription({ folderPath: { whisper: [MODELS] }, pathForDelete: `${IN}/clip.mp4` });

	const runBoth = async (input, behavior = {}, desc = description) => {
		const oldRt = fakeRuntime(behavior);
		const newRt = fakeRuntime(behavior);
		let want = null;
		let err1 = null;
		let old;
		await withClock(async () => {
			old = harness.machineHost({ fs: oldRt.fs, machine: { ...oldRt.machine, masks: pluginMasks(desc) } });
			try { want = await v1(clone(input), desc, old.pluginCtx); } catch (e) { err1 = e.message; }
		});
		const got = await withClock(() => harness.machineRun(t, {
			node: v2.node, run: v2.run, execObj: clone(input), description: desc,
			fs: newRt.fs, machine: { ...newRt.machine, masks: pluginMasks(desc) },
		}));
		const oldStatus = old.calls.statusbar.map((s) => s.replace('Main / Proj: [whisper] transcribe', 'Main / Proj: [transcribeVA] transcribe'));
		const oldText = oldRt.calls.ffmpegText.map((s) => typeof s === 'string' ? s.replace('Main / Proj: [whisper] ', 'Main / Proj: [transcribeVA] ') : s);
		const view = (output, error, rt, calls, status, ffmpegText) => norm({
			output, error, exec: rt.calls.exec, ffmpeg: rt.calls.ffmpeg, ffmpegText,
			getInfo: rt.calls.getInfo, log: calls.log, status, files: Object.fromEntries(rt.files),
		}, harness);
		return {
			v1: view(want, err1, oldRt, old.calls, oldStatus, oldText),
			v2: view(got.output, got.error, newRt, got.calls, got.calls.statusbar, newRt.calls.ffmpegText),
			raw: { v1: oldRt, v2: newRt, got, old },
		};
	};

	const variants = [
		['JSONfull, VAD off', makeExec([A]), {}],
		['JSONfull, VAD on без карты', makeExec([A], { vadThreshold: 0.3 }), {}],
		['SRT', makeExec([A], { outputFormat: 'srt' }), {}],
		['VTT', makeExec([A], { outputFormat: 'vtt' }), {}],
		['фразы JSON', makeExec([A], { outputFormat: 'json' }), {}],
		['проза TXT', makeExec([A], { outputFormat: 'txt' }), {}],
		['Detect Language', makeExec([A], { outputFormat: 'Detect Language', vadThreshold: 0.3 }), {}],
		['два входа', makeExec([A, B], { outputFormat: 'srt' }), {}],
		['VAD один блок', makeExec([A], { vadThreshold: 0.3, outputFormat: 'json' }), { vadMap: [VAD_TWO[0]] }],
		['VAD два блока и смещения', makeExec([A], { vadThreshold: 0.3, outputFormat: 'JSONfull' }), {
			vadMap: VAD_TWO,
			jsonFor: (p, i) => transcript(i === 0 ? [{ text: 'First', from: 100, to: 300 }, { text: 'block.', from: 400, to: 700 }] : [{ text: 'Second', from: 100, to: 250 }, { text: 'block.', from: 300, to: 600 }]),
		}],
		['контекст и prompt', makeExec([A], { crossContext: true, promptHint: '  Имена и пунктуация.  ' }), {}],
		['квантизованная модель DTW', makeExec([A], { whisperModel: 'ggml-large-v3-turbo-q8_0.bin' }), { model: 'ggml-large-v3-turbo-q8_0.bin' }],
		['неизвестный DTW', makeExec([A], { whisperModel: 'custom.bin' }), { model: 'custom.bin' }],
		['без лёгкой probe-модели', makeExec([A]), { availableModels: ['ggml-large-v3-turbo.bin'] }],
		['язык не найден', makeExec([A]), { noLanguage: true }],
		['probe бросил', makeExec([A]), { probeThrows: true }],
		['без VAD-модели', makeExec([A], { vadThreshold: 0.3 }), { noVad: true }],
		['лог языка основного прогона', makeExec([A]), { mainLanguageLog: true }],
		['transcribe exit 2', makeExec([A]), { transcribeExit: 2 }],
		['transcribe бросил', makeExec([A]), { transcribeThrows: true }],
		['битый JSON', makeExec([A], { outputFormat: 'srt' }), { invalidJson: true }],
		['JSON не записан', makeExec([A]), { missingJson: true }],
		['нет аудио', makeExec([A]), { hasAudio: false }],
		['probe media бросил', makeExec([A]), { mediaThrows: true }],
		['ffmpeg бросил', makeExec([A]), { ffmpegThrows: true }],
		['нет выбранной модели', makeExec([A]), { availableModels: ['ggml-tiny.bin'] }],
		['нет бинарника', makeExec([A]), { missingBinary: true }],
		['Windows binary', makeExec([A]), { platform: 'win-x64' }],
		['dev fallback root', makeExec([A]), { devRoot: true }],
		['пустой вход', makeExec([]), {}],
		['saveTo части', makeExec([A], { targetPath: ['OUT', '$clearName'] }), {}],
		['saveTo связь и части', makeExec([A], { targetPath: ['OUT', '$clearName'], targetLink: ['/linked'] }), {}],
		['нераскрытая маска → fallback', makeExec([A], { targetPath: ['$nope', '$clearName'] }), {}],
	];

	let compared = 0;
	let successful = 0;
	for (const [name, input, behavior] of variants) {
		const r = await runBoth(input, behavior);
		expectEqual(`${where}: ${name}`, r.v2, r.v1);
		compared++;
		if (r.v2.output?.length) successful++;
	}
	expectEqual(`${where}: сверка не на пустых выходах`, successful > 20, true);

	// Нет папки моделей / корня плагина — одинаковые ранние выходы.
	for (const [name, desc, behavior] of [
		['без папки моделей', harness.machineDescription({ folderPath: {}, pathForDelete: A }), {}],
		['без корня плагина', description, { noRoot: true }],
	]) {
		const r = await runBoth(makeExec([A]), behavior, desc);
		expectEqual(`${where}: ${name}`, r.v2, r.v1);
		compared++;
	}

	// Разные пути saveTo, которые ctx.output намеренно считает иначе, чем 0.1.
	for (const d of [
		{ parts: ['/abs'], old: `${WORK}/abs (whisper).json`, neu: `/abs/clip (***) (whisper).json` },
		{ parts: ['./sub', '$clearName'], old: `${WORK}/sub/clip (whisper).json`, neu: `${PROJECT}/sub/clip (whisper).json` },
		{ parts: ['/abs', '$clearName'], old: `${WORK}/abs/clip (whisper).json`, neu: `/abs/clip (whisper).json` },
	]) {
		const r = await runBoth(makeExec([A], { targetPath: d.parts }));
		expectEqual(`${where}: путь 0.1 ${JSON.stringify(d.parts)}`, r.v1.output, [d.old]);
		expectEqual(`${where}: путь 0.2 ${JSON.stringify(d.parts)}`, r.v2.output, [d.neu]);
		notes.push(`${where}: отличие saveTo ${JSON.stringify(d.parts)}: 0.1 → ${d.old}; 0.2 → ${d.neu}`);
	}

	// Временные папки действительно разные; внутри case они нормализованы для parity.
	{
		const r = await runBoth(makeExec([A]));
		const oldPcm = r.raw.v1.calls.exec[0][1][r.raw.v1.calls.exec[0][1].indexOf('-f') + 1];
		const newPcm = r.raw.v2.calls.exec[0][1][r.raw.v2.calls.exec[0][1].indexOf('-f') + 1];
		expectEqual(`${where}: 0.1 tmp — /tmp/whisper`, oldPcm.startsWith('/tmp/whisper/'), true);
		expectEqual(`${where}: 0.2 tmp — внутри ctx.tmp`, newPcm.startsWith('/tmp/ffw-plugins/processing/transcribeVA-n1-'), true);
		notes.push(`${where}: отличие — WAV/JSON перенесены из /tmp/whisper/<random> в ASCII-папку внутри ctx.tmp; очистка finally сохранена`);
	}

	expectEqual(`${where}: число parity-пар`, compared, 35);
	notes.push(`${where}: сверено ${compared} пар; форматы, VAD/DTW, блоки, тайминги, stdout/JSON, ошибки, пути и содержимое`);
	notes.push(`${where}: assets — ${assets.length} ключевых файлов сверены по размеру; всего 11 файлов в copyAssets whisper`);
	notes.push(`${where}: отличие — статус/ffmpeg подписи получают [transcribeVA]; ctx.output создаёт папку до probe`);
}
