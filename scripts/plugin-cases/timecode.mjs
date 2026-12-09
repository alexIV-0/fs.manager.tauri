// timecode 0.2 против 0.1 (move-plugins-to-v2, волна 1): upgrade 0.1 → 0.2; бандл 0.1 и run.js 0.2
// на одном подменённом ctx программы (harness.machineHost / machineRun) — выходы. Нода только
// машинная (склейки сцен — ctx.machine), поэтому без SiteContext.
//
// Отличия от 0.1 (шапка plugins-dev/timecode/run.ts): таймкоды на выходе — строками; свой таймкод
// строкой («00:01:30») в Set при неподходящих файлах — 90 (у 0.1 NaN).

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

/** VideoFileInfo программы — то, что отдаёт её ffmpeg.getInfo. */
const info = (durationInSeconds, hasVideo = true) => ({
	width: hasVideo ? 1920 : 0,
	height: hasVideo ? 1080 : 0,
	displayWidth: hasVideo ? 1920 : 0,
	displayHeight: hasVideo ? 1080 : 0,
	rotation: 0,
	fps: hasVideo ? 25 : 0,
	durationInSeconds,
	hasVideo,
	hasAudio: true,
	codec_name: 'h264',
});

const MEDIA = {
	'/m/clip.mp4': info(12.48),
	'/m/song.mp3': info(181.3, false),
	'/m/b.MOV': info(7.2),
};
const SCENES = { '/m/clip.mp4': [0, 3.2, 8.4], '/m/song.mp3': [0], '/m/b.MOV': [0, 2] };
/** Файлы, которые «есть» в подменённой fs (картинка и текст — есть, но не видео и не звук). */
const FILES = { '/m/clip.mp4': '', '/m/song.mp3': '', '/m/b.MOV': '', '/m/pic.png': '', '/m/doc.txt': 'x' };

/** ffmpeg программы с поиском склеек: один и тот же для 0.1 и 0.2. */
const machine = () => ({
	ffmpeg: {
		getInfo: async (p) => {
			if (!MEDIA[p]) throw new Error(`No video/audio streams found in file: ${p}`);
			return MEDIA[p];
		},
		run: async () => ({ exit_code: 0, stdout: '', stderr: '', killed: false }),
		detectScenes: async (p) => [...(SCENES[p] ?? [0])],
	},
});

export default async function timecodeCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	if (!v2.upgrade) return fail(where, 'нет upgrade (node.js) — перевод с 0.1');
	expectEqual(`${where}: только машина`, v2.node.hosts, ['machine']);

	// ── upgrade 0.1 → 0.2 ──────────────────────────────────────────────────────
	expectEqual(`${where}: upgrade как есть`, v2.upgrade({ operation: 'Max', splitBy: 30 }, '0.1'), { operation: 'Max', splitBy: 30 });
	expectEqual(`${where}: upgrade варианта списком`, v2.upgrade({ operation: ['Scene timecode'] }, '0.1'), { operation: 'Scene timecode' });
	expectEqual(`${where}: upgrade незнакомого`, v2.upgrade({ operation: 'Avg', splitBy: '00:01:30' }, '0.1'), { operation: 'Set', splitBy: '00:01:30' });
	expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({}, '0.1'), { operation: 'Set' });
	expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ operation: 'x' }, '0.2'), { operation: 'x' });

	// ── v2 против бандла v1 на одном ctx программы ─────────────────────────────
	const inputs = [
		undefined,
		[],
		[''],
		['/m/clip.mp4'],
		['/m/clip.mp4', '/m/song.mp3', '/m/b.MOV'],
		['/m/pic.png'],
		['/m/pic.png', '/m/doc.txt'],
		['/m/missing.mp4'],
		['12.5', '/m/song.mp3'],
		['/m/pic.png', '/m/b.MOV', '/m/clip.mp4'],
		['00:00:10', ''],
	];
	const operations = ['Set', 'Max', 'Min', 'Summ', 'Scene timecode'];
	const splitBys = [0, 15, 2.5];

	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, 'getTimecodeFunc');
	if (!v1) notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
	else {
		const runV1 = async (execObj) => {
			const old = harness.machineHost({ files: FILES, machine: machine() });
			try {
				return (await v1(execObj, harness.machineDescription(), old.pluginCtx)).map(String);
			} catch (e) {
				return `ошибка: ${e.message}`;
			}
		};
		const runV2 = async (execObj) => {
			const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj, files: FILES, machine: machine() });
			return got.error ? `ошибка: ${got.error}` : got.output;
		};

		let pairs = 0;
		for (const input of inputs) {
			for (const operation of operations) {
				for (const splitBy of splitBys) {
					const imported = input === undefined ? {} : { inputFile: input };
					const want = await runV1({ operation, splitBy, import: imported });
					const got = await runV2({ ...v2.upgrade({ operation, splitBy }, '0.1'), import: imported });
					expectEqual(`${where}: как 0.1 на ${JSON.stringify(input)} ${operation} ${splitBy}`, got, want);
					pairs++;
				}
			}
		}
		// Свой таймкод строкой, когда файлов нет: и 0.1, и 0.2 переводят его в секунды.
		for (const operation of operations) {
			const execObj = { operation, splitBy: '00:01:30', import: {} };
			expectEqual(`${where}: как 0.1, таймкод строкой без файлов, ${operation}`, await runV2({ ...v2.upgrade(execObj, '0.1') }), await runV1(execObj));
			pairs++;
		}
		notes.push(`${where}: сверено с 0.1 — ${pairs} пар (входы × вариант × свой таймкод)`);

		// Известное отличие: Set, файлы не подошли, свой таймкод строкой.
		const execObj = { operation: 'Set', splitBy: '00:01:30', import: { inputFile: ['/m/pic.png'] } };
		expectEqual(`${where}: Set без подходящих файлов, таймкод строкой`, [await runV1(execObj), await runV2(execObj)], [['NaN'], ['90']]);
		notes.push(`${where}: отличие от 0.1 — Set без подходящих файлов и свой таймкод строкой «00:01:30»: 0.1 → NaN, 0.2 → 90; выход — строками`);
	}

	// ── Машина: строка статуса, склейки, умолчания ──────────────────────────────
	{
		const got = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { operation: 'Scene timecode', import: { inputFile: ['/m/pic.png', '/m/clip.mp4'] } },
			files: FILES,
			machine: machine(),
		});
		expectEqual(`${where}: машина, склейки и строка статуса`, [got.output, got.calls.statusbar], [['0', '3.2', '8.4', '12.48'], ['Main / Proj: [timecode] get Scene Timecode: clip.mp4']]);
	}
	{
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { import: {} }, files: FILES, machine: machine() });
		expectEqual(`${where}: машина, умолчания без файлов`, got.output, ['0']);
	}
}
