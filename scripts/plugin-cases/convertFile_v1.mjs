// convertFile_v1 0.2 против 0.1 (openspec/changes/move-plugins-to-v2, волна 5, задача 10.1).
//
// Нода только машинная: v1 — бандл distr-plugins/convertFile_v1@0.1 на подменённом ctx
// программы (harness.machineHost), v2 — шаг целиком (harness.machineRun: настоящие
// runPluginV2 + MachineContext + движок масок). ffmpeg не запускается, fs — в памяти,
// ffmpeg.getInfo/probe подменены одним набором сведений. Сверяются аргументы ffmpeg,
// выходы и журнал; случайная часть имени — harness.maskRandom.
//
// Входы: один и несколько файлов, команда текстом поля / строкой со связи / файлом со
// связи, без команды, своё расширение, «Куда сохранить» — пусто, части, связь, части со
// связью, пустой вход. Отличия 0.2 (шапка run.ts) названы в notes: подпись прогона,
// папка результата от хозяина, подпись прогона с id плагина, пустой вход без падения.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';
const WORK = '/work/Main/Proj/03.12.2026_10-00';

const DISK = {
	[`${IN}/clip.mp4`]: 'v',
	[`${IN}/song.mp3`]: 'a',
	[`${IN}/cmd.txt`]: '-c:v libx264 -crf 23',
};
const MEDIA = {
	[`${IN}/clip.mp4`]: { hasVideo: true, hasAudio: true, width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080, durationInSeconds: 5, fps: 25 },
	[`${IN}/song.mp3`]: { hasVideo: false, hasAudio: true, width: 0, height: 0, displayWidth: 0, displayHeight: 0, durationInSeconds: 7.5, fps: 0 },
};
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`No video/audio streams found in file: ${p}`);
	return MEDIA[p];
};

export default async function convertFileCase(t) {
	const { root, fail, notes, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const { maskRandom } = harness;
	const mask = (v) => (Array.isArray(v) ? v.map(mask) : typeof v === 'string' ? maskRandom(v) : v);

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// ── 1. upgrade 0.1 → 0.2 ────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(`${where}: upgrade текста команды`, v2.upgrade({ targetPath: ['out'], fileExt: 'wav', ffmpegCommand: '-vn' }, '0.1'), {
			targetPath: ['out'],
			fileExt: 'wav',
			ffmpegCommandText: '-vn',
		});
		expectEqual(`${where}: upgrade расширения массивом`, v2.upgrade({ fileExt: ['mp3'] }, '0.1'), { fileExt: 'mp3', targetPath: [], ffmpegCommandText: '' });
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { targetPath: [], fileExt: 'mp4', ffmpegCommandText: '' });
		expectEqual(`${where}: upgrade строки пути`, v2.upgrade({ targetPath: '/abs/dir' }, '0.1'), { targetPath: ['/abs/dir'], fileExt: 'mp4', ffmpegCommandText: '' });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ fileExt: 'mov' }, '0.2'), { fileExt: 'mov' });
	}

	// ── 2. Нода в NODE_WIN: связи 0.1 на месте ───────────────────────────────
	const adapter = await loadTs('src/Utils/pluginNodeV2.ts', `${ID}-case-adapter`);
	const ui = adapter.uiNodeFromDescription(v2.node);
	const props = new Map(ui.data.properties.map((p) => [p.id, p]));
	expectEqual(`${where}: порядок свойств`, ui.data.properties.map((p) => p.id), ['inputFile', 'ffmpegCommand', 'targetPath', 'fileExt', 'ffmpegCommandText']);
	expectEqual(`${where}: входы 0.1 — входы 0.2`, ['inputFile', 'ffmpegCommand', 'targetPath'].map((id) => props.get(id)?.isInput === true), [true, true, true]);
	// Тип выхода, как у 0.1, — по «File Extension», независимо от входного файла.
	expectEqual(`${where}: выход — по расширению`, [ui.data.output?.sourceProperty, props.get('fileExt')?.outputType], ['fileExt', 'typeByExtension']);
	const previousLocalStorage = globalThis.localStorage;
	globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };
	try {
		const { getPropertyValueAndType } = await loadTs('src/NODE_WIN/utils/getPropertyData.ts', `${ID}-propertyData`);
		for (const [ext, type] of [['mp3', 'audio'], ['wav', 'audio'], ['png', 'image'], ['mp4', 'video'], ['mov', 'video'], ['strange', 'default']]) {
			const property = { ...props.get('fileExt'), controlProps: { ...props.get('fileExt').controlProps, value: [ext] } };
			expectEqual(`${where}: fileExt ${ext} → ${type}`, getPropertyValueAndType(property).type, type);
		}
	} finally {
		if (previousLocalStorage === undefined) delete globalThis.localStorage;
		else globalThis.localStorage = previousLocalStorage;
	}
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	// ── 3. v2 против v1 на одних входах ──────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, 'convertFile.js', 'convertFileFunc');
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}
	const description = harness.machineDescription();

	/** Один шаг обеими линиями. Текст команды: у 0.1 — ключ ffmpegCommand, у 0.2 — ffmpegCommandText. */
	async function both({ files, commandText, commandLink, ...fields }) {
		const imports = {
			inputFile: files.map((f) => `${IN}/${f}`),
			...(commandLink ? { ffmpegCommand: [commandLink] } : {}),
			...(fields.link ? { targetPath: [].concat(fields.link) } : {}),
		};
		const old = harness.machineHost({ probe, files: DISK });
		let out1 = null;
		let err1 = null;
		try {
			out1 = await v1({ ...fields, ...(commandText !== undefined ? { ffmpegCommand: commandText } : {}), import: imports }, description, old.pluginCtx);
		} catch (e) {
			err1 = e instanceof Error ? e.message : String(e);
		}
		const r = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { ...fields, ...(commandText !== undefined ? { ffmpegCommandText: commandText } : {}), import: imports },
			description,
			probe,
			files: DISK,
		});
		return {
			v1: { output: mask(out1), error: err1, ffmpeg: mask(old.calls.ffmpeg), log: mask(old.calls.log) },
			v2: { output: mask(r.output), error: r.error, ffmpeg: mask(r.calls.ffmpeg), log: mask(r.calls.log) },
			raw2: r,
		};
	}

	let compared = 0;
	const check = async (name, opts) => {
		const r = await both(opts);
		expectEqual(`${where} ↔ 0.1: ${name}`, r.v2, r.v1);
		compared++;
		return r;
	};

	const base = { targetPath: [], fileExt: 'mp4' };
	await check('команда текстом поля', { ...base, files: ['clip.mp4'], commandText: '-c:v libx264 -crf 23' });
	await check('команда строкой со связи', { ...base, files: ['clip.mp4'], commandLink: '-vn -c:a copy' });
	await check('команда файлом со связи', { ...base, files: ['clip.mp4'], commandLink: `${IN}/cmd.txt` });
	await check('без команды', { ...base, files: ['clip.mp4'], commandText: '' });
	await check('своё расширение', { ...base, files: ['song.mp3'], fileExt: 'wav', commandText: '-c:a pcm_s16le' });
	await check('несколько файлов', { ...base, files: ['clip.mp4', 'song.mp3'], commandText: '-vn' });
	await check('путь: части', { ...base, files: ['clip.mp4'], targetPath: ['out', '$clearName'], commandText: '-vn' });
	await check('путь: связь', { ...base, files: ['clip.mp4'], link: '/links/dir', commandText: '-vn' });
	await check('путь: части со связью', { ...base, files: ['clip.mp4'], targetPath: ['out', '$clearName'], link: '/links/dir', commandText: '-vn' });
	await check('пустой вход', { ...base, files: [], commandText: '-vn' });

	// Опорные значения — чтобы сверка не прошла на двух одинаково пустых прогонах.
	{
		const r = await both({ ...base, files: ['clip.mp4'], commandText: '-c:v libx264' });
		const out = `${WORK}/clip (***).mp4`;
		expectEqual(`${where}: опорный выход`, r.v2.output, [out]);
		expectEqual(`${where}: опорный ffmpeg`, r.v2.ffmpeg, [['-y', '-i', `${IN}/clip.mp4`, '-c:v', 'libx264', out]]);
		// Папку результата создаёт хозяин: первый mkdir — временная папка шага, второй — папка выхода.
		expectEqual(`${where}: папку результата создаёт хозяин`, r.raw2.calls.mkdir[1], WORK);
	}
	notes.push(`${where}: сверено с 0.1 — ${compared} пар (входы × источник команды × расширение × «Куда сохранить»)`);
	notes.push(`${where}: отличия от 0.1 — подпись прогона с [${ID}]; папку результата создаёт хозяин; пустой вход без падения; тип выхода по fileExt сохранён`);
}
