// merge2files 0.2 против 0.1 (move-plugins-to-v2, волна 2): upgrade, затем один и тот же граф на
// бандле 0.1 и на 0.2 целиком на машине (runPluginV2 + MachineContext) с одним подменённым ffprobe
// программы — команды ffmpeg, выходы и журнал совпадают с точностью до случайной части имени;
// тот же run.js на SiteContext сайта. Отличия от 0.1 (шапка run.ts) — отдельными проверками и в notes.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const IN = '/gd/Main/Proj/IN';

const info = (o) => ({ width: 0, height: 0, displayWidth: 0, displayHeight: 0, rotation: 0, fps: 0, hasVideo: false, hasAudio: false, codec_name: '', ...o });
/** VideoFileInfo программы — то, что отдаёт её ffmpeg.getInfo. */
const MEDIA = {
	[`${IN}/clip.mp4`]: info({ width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080, fps: 25, durationInSeconds: 12.48, hasVideo: true, hasAudio: true, codec_name: 'h264' }),
	[`${IN}/mute.mov`]: info({ width: 1080, height: 1920, displayWidth: 1080, displayHeight: 1920, fps: 30, durationInSeconds: 8, hasVideo: true, codec_name: 'h264' }),
	[`${IN}/still.png`]: info({ width: 801, height: 601, displayWidth: 801, displayHeight: 601, fps: 25, durationInSeconds: 0.04, hasVideo: true, codec_name: 'png' }),
	[`${IN}/voice.mp3`]: info({ durationInSeconds: 20.5, hasAudio: true }),
	[`${IN}/music.wav`]: info({ durationInSeconds: 9, hasAudio: true }),
};
const probe = async (p) => {
	if (!MEDIA[p]) throw new Error(`No video/audio streams found in file: ${p}`);
	return MEDIA[p];
};
const VA = [`${IN}/clip.mp4`, `${IN}/mute.mov`, `${IN}/still.png`, `${IN}/voice.mp3`];

/** Строка статуса 0.1 в виде 0.2: `[merge 2 files]` и перенос строки → `[merge2files] `. */
const v1Status = (text) => (typeof text === 'string' ? text.replace('[merge 2 files]\n', `[${ID}] `) : text);

/** Подменённый ffmpeg программы с памятью вызовов (команда, подпись, длительность для процентов). */
function fakeFfmpeg() {
	const rec = { run: [], text: [], duration: [] };
	const ffmpeg = {
		getInfo: probe,
		run: async (arg) => {
			rec.run.push(arg.command);
			rec.text.push(arg.text ?? null);
			rec.duration.push(typeof arg.duration === 'number' && arg.duration > 0 ? arg.duration : null);
			return { exit_code: 0, stdout: '', stderr: '', killed: false };
		},
	};
	return { ffmpeg, rec };
}
const A = [`${IN}/music.wav`, `${IN}/voice.mp3`];

export default async function pluginCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	const mask = (p) => harness.maskRandom(p);
	const maskAll = (list) => (Array.isArray(list) ? list.map((x) => (Array.isArray(x) ? x.map(mask) : mask(x))) : list);

	expectEqual(`${where}: hosts`, v2.node.hosts, ['machine', 'site']);
	expectEqual(
		`${where}: id входов и полей как у 0.1`,
		[v2.node.inputs.map((p) => p.id), v2.node.fields.map((f) => f.id)],
		[
			['inputVA', 'inputA'],
			['durationMode', 'changeVideoSpeed', 'mixAudio', 'outputFormat', 'targetPath'],
		],
	);

	// ── upgrade 0.1 → 0.2: «Duration Mode» у 0.1 не действовал — ставится video ──
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		const old = { targetPath: ['$clearName'], durationMode: 'max', changeVideoSpeed: true, mixAudio: false, outputFormat: 'mp3' };
		expectEqual(`${where}: upgrade`, v2.upgrade(old, '0.1'), { ...old, durationMode: 'video' });
		expectEqual(`${where}: upgrade пустых`, v2.upgrade({}, '0.1'), { durationMode: 'video' });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ durationMode: 'min' }, '0.2'), { durationMode: 'min' });
	}

	// ── 0.2 против 0.1 на машине ─────────────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	if (!v1) notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
	else {
		const PATHS = [
			{ targetPath: [], links: {} },
			{ targetPath: ['$clearName'], links: {} },
			{ targetPath: ['OUT', '$clearName (mix)'], links: {} },
			{ targetPath: ['$clearName'], links: { targetPath: ['/out'] } },
		];
		let compared = 0;
		let commands = 0;
		for (const durationMode of ['video', 'audio', 'min', 'max']) {
			for (const changeVideoSpeed of [false, true]) {
				for (const mixAudio of [false, true]) {
					for (const outputFormat of ['mp4', 'wav', 'mkv']) {
						const { targetPath, links } = PATHS[compared % PATHS.length];
						const settings = { targetPath, durationMode, changeVideoSpeed, mixAudio, outputFormat };
						const imports = { inputVA: VA, inputA: A, ...links };
						const label = `${where} ↔ 0.1: ${JSON.stringify({ ...settings, links })}`;

						const old = fakeFfmpeg();
						const host = harness.machineHost({ machine: { ffmpeg: old.ffmpeg } });
						let want;
						try {
							want = await v1({ id: 'n1', ...settings, import: imports }, harness.machineDescription(), host.pluginCtx);
						} catch (e) {
							want = `ошибка: ${e.message}`;
						}
						const neu = fakeFfmpeg();
						const execObj = { id: 'n1', ...v2.upgrade(settings, '0.1'), import: imports };
						const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj, machine: { ffmpeg: neu.ffmpeg } });

						expectEqual(`${label}: без ошибок`, got.error, null);
						expectEqual(`${label}: выходы`, maskAll(got.output), maskAll(want));
						expectEqual(`${label}: ffmpeg`, maskAll(neu.rec.run), maskAll(old.rec.run));
						expectEqual(`${label}: длительность для процентов`, neu.rec.duration, old.rec.duration);
						expectEqual(`${label}: подпись ffmpeg`, neu.rec.text, old.rec.text.map(v1Status));
						expectEqual(`${label}: строка статуса`, got.calls.statusbar, host.calls.statusbar.map(v1Status));
						expectEqual(`${label}: журнал`, got.calls.log.map(([l, x]) => [l, mask(x)]), host.calls.log.map(([l, x]) => [l, mask(x)]));
						compared++;
						commands += old.rec.run.length;
					}
				}
			}
		}
		if (commands < compared * VA.length * A.length) fail(where, `сверка с 0.1: запусков ffmpeg ${commands}, ждали ${compared * VA.length * A.length}`);
		notes.push(`${where}: сверено с 0.1 — ${compared} графов (длительность × скорость × смешивание × формат × путь), ${commands} запусков ffmpeg`);
	}

	// ── Отличия от 0.1 (шапка run.ts) ────────────────────────────────────────
	{
		// «Duration Mode» у новой ноды работает (0.1 всегда брал «по видео»).
		const got = await harness.machineRun(t, {
			node: v2.node,
			run: v2.run,
			execObj: { id: 'n1', durationMode: 'max', import: { inputVA: [`${IN}/clip.mp4`], inputA: [`${IN}/voice.mp3`] } },
			probe,
		});
		const args = got.calls.ffmpeg[0] ?? [];
		expectEqual(`${where}: «Duration Mode» max работает`, args[args.indexOf('-t') + 1], '20.5');
		notes.push(`${where}: отличие от 0.1 — «Duration Mode» работает (0.1 читал опечатку dyrationMode и всегда брал «по видео»); upgrade ставит video, результат обновлённой ноды тот же`);
		expectEqual(`${where}: строка статуса`, got.calls.statusbar, [`Main / Proj: [${ID}] clip.mp4 + voice.mp3`]);
		notes.push(`${where}: отличие от 0.1 — строка статуса и подпись ffmpeg «[${ID}] <видео> + <звук>», у 0.1 — «[merge 2 files]» с переносом строки`);
	}
	{
		// Абсолютный путь в «Куда сохранить»: 0.1 ставил его внутрь рабочей папки, 0.2 — как есть.
		const settings = { targetPath: ['/abs/dir', '$clearName'], durationMode: 'video', changeVideoSpeed: false, mixAudio: false, outputFormat: 'mp4' };
		const imports = { inputVA: [`${IN}/clip.mp4`], inputA: [`${IN}/music.wav`] };
		const host = harness.machineHost({ probe });
		const want = v1 ? await v1({ id: 'n1', ...settings, import: imports }, harness.machineDescription(), host.pluginCtx) : ['—'];
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { id: 'n1', ...settings, import: imports }, probe });
		expectEqual(`${where}: абсолютный путь — как есть`, got.output, ['/abs/dir/clip.mp4']);
		notes.push(`${where}: отличие от 0.1 — «Куда сохранить» ["/abs/dir","$clearName"]: 0.1 → ${want[0]}, 0.2 → ${got.output?.[0]}`);
	}
	{
		// Тип выхода в NODE_WIN — по входу (accepted), у 0.1 — по расширению «Формата».
		const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-pluginNodeV2`);
		const ui = adapter.uiNodeFromDescription(v2.node);
		const source = ui.data.properties.find((p) => p.id === ui.data.output?.sourceProperty);
		expectEqual(`${where}: выход в NODE_WIN — тип по входу`, [source?.id, source?.outputType], ['inputVA', 'accepted']);
		notes.push(`${where}: отличие от 0.1 — тип выхода в программе по входу (accepted), у 0.1 — по «Формату»: картинка → mp4 даёт image, видео → mp3 — video`);
	}

	// ── Тот же run.js на SiteContext сайта ───────────────────────────────────
	{
		const label = `${where}: сайт`;
		const media = async (p) => {
			const m = await probe(p);
			return { hasVideo: m.hasVideo, hasAudio: m.hasAudio, width: m.displayWidth, height: m.displayHeight, durationSec: m.durationInSeconds, fps: m.fps };
		};
		const { ctx, calls, dir } = await harness.siteCtx(t, { probe: media });
		const out = await v2.run({ inputs: { inputVA: [`${IN}/clip.mp4`, `${IN}/still.png`], inputA: [`${IN}/voice.mp3`] }, params: { durationMode: 'video', outputFormat: 'mp4' } }, ctx);
		const files = [path.join(dir, 'clip.mp4'), path.join(dir, 'still.mp4')];
		expectEqual(`${label}: выходы`, out, { file: files });
		// Видео + звук: видео не перекодируется (`-c:v copy`), длительность — «по видео».
		expectEqual(`${label}: ffmpeg видео + звук`, calls.ffmpeg[0], ['-y', '-i', `${IN}/clip.mp4`, '-i', `${IN}/voice.mp3`, '-c:v', 'copy', '-c:a', 'aac', '-map', '0:v', '-map', '1:a', '-t', '12.48', files[0]]);
		expectEqual(`${label}: картинка — стоп-кадр`, (calls.ffmpeg[1] ?? []).slice(0, 7), ['-y', '-loop', '1', '-i', `${IN}/still.png`, '-i', `${IN}/voice.mp3`]);
		expectEqual(`${label}: progress`, calls.progress, ['clip.mp4 + voice.mp3', 'still.png + voice.mp3']);

		const { ctx: ctx2, calls: calls2 } = await harness.siteCtx(t, { probe: media });
		expectEqual(`${label}: пустой вход`, [await v2.run({ inputs: { inputVA: [`${IN}/clip.mp4`] }, params: {} }, ctx2), calls2.ffmpeg.length], [{ file: [] }, 0]);
	}
}
