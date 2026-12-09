// getPicFromFileByTime 0.2 против 0.1 (move-plugins-to-v2, волна 2): upgrade, затем один и тот же
// граф на бандле 0.1 и на 0.2 целиком на машине (runPluginV2 + MachineContext) с одним подменённым
// ffmpeg программы (getInfo, run, detectScenes) — команды ffmpeg, выходы, стыки и журнал совпадают
// с точностью до случайной части имени. Нода только `machine` — SiteContext не проверяется.
// Отличия от 0.1 (шапка run.ts) — внизу, отдельными проверками и в notes.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

const CLIP = '/gd/Main/Proj/IN/clip.mp4';
const LONG = '/gd/Main/Proj/IN/long take.mov';
const TC_FILE = '/gd/Main/Proj/tc.txt';

/** VideoFileInfo программы — то, что отдаёт её ffmpeg.getInfo. */
const MEDIA = {
	[CLIP]: { width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080, rotation: 0, fps: 25, durationInSeconds: 12.48, hasVideo: true, hasAudio: true, codec_name: 'h264' },
	[LONG]: { width: 1080, height: 1920, displayWidth: 1080, displayHeight: 1920, rotation: 0, fps: 30, durationInSeconds: 61.2, hasVideo: true, hasAudio: false, codec_name: 'h264' },
};
/** Стыки сцен, как их отдал бы detectScenes программы (ноль в начале). */
const SCENES = { [CLIP]: [0, 2.5, 3.1, 7.8, 9], [LONG]: [0, 10.2, 30, 45.5] };

/** Строка статуса 0.1 в виде 0.2: `[get pic from video]` и перенос строки → `[getPicFromFileByTime] `. */
const v1Status = (text) => (typeof text === 'string' ? text.replace('[get pic from video]\n', `[${ID}] `) : text);

/** Подменённый ffmpeg программы с памятью вызовов: один на запуск. */
function fakeFfmpeg() {
	const rec = { getInfo: [], run: [], text: [], duration: [], scenes: [] };
	const ffmpeg = {
		getInfo: async (p) => {
			rec.getInfo.push(p);
			if (!MEDIA[p]) throw new Error(`No video/audio streams found in file: ${p}`);
			return MEDIA[p];
		},
		run: async (arg) => {
			rec.run.push(arg.command);
			rec.text.push(arg.text ?? null);
			// 0 и «нет» у хозяина — одно и то же: процентов нет.
			rec.duration.push(typeof arg.duration === 'number' && arg.duration > 0 ? arg.duration : null);
			return { exit_code: 0, stdout: '', stderr: '', killed: false };
		},
		detectScenes: async (p) => {
			rec.scenes.push(p);
			return [...(SCENES[p] ?? [0])];
		},
	};
	return { ffmpeg, rec };
}

export default async function pluginCase(t) {
	const { root, fail, notes, expectEqual, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	const mask = (p) => harness.maskRandom(p);
	const maskAll = (list) => (Array.isArray(list) ? list.map((x) => (Array.isArray(x) ? x.map(mask) : mask(x))) : list);

	// ── Описание ─────────────────────────────────────────────────────────────
	expectEqual(`${where}: hosts — только машина (сцены)`, v2.node.hosts, ['machine']);
	expectEqual(
		`${where}: id входов и полей`,
		[v2.node.inputs.map((p) => p.id), v2.node.fields.map((f) => f.id)],
		[
			['inputFile', 'splitBy'],
			['duration', 'sceneDetection', 'outputFormat', 'qualityPic', 'targetPath'],
		],
	);

	// ── upgrade 0.1 → 0.2 ────────────────────────────────────────────────────
	if (!v2.upgrade) fail(where, 'нет upgrade (node.js)');
	else {
		expectEqual(
			`${where}: upgrade — значение «Duration» в duration`,
			v2.upgrade({ targetPath: ['$clearName'], splitBy: 5, sceneDetection: true, outputFormat: 'png', qualityPic: 3 }, '0.1'),
			{ targetPath: ['$clearName'], sceneDetection: true, outputFormat: 'png', qualityPic: 3, duration: 5 },
		);
		expectEqual(`${where}: upgrade строки-числа`, v2.upgrade({ splitBy: '7.5' }, '0.1'), { duration: 7.5 });
		expectEqual(`${where}: upgrade пустых настроек`, v2.upgrade({}, '0.1'), { duration: 0 });
		expectEqual(`${where}: upgrade уже новых`, v2.upgrade({ duration: 3, outputFormat: 'jpg' }, '0.2'), { duration: 3, outputFormat: 'jpg' });
	}

	// ── 0.2 против 0.1 на машине ─────────────────────────────────────────────
	const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, ID);
	if (!v1) {
		notes.push(`${where}: нет distr-plugins/${ID}@0.1 — сверка с 0.1 пропущена (исходник — в истории git)`);
		return;
	}
	const files = { [TC_FILE]: '00:00:01.5\n0:05, 00.00.09; 20\nне таймкод\n' };

	/** Настройки ноды 0.1 и связи — как их кладёт сборка очереди; 0.2 — после upgrade. */
	const CASES = [
		{ name: 'по умолчанию — сцены', settings: { splitBy: 0 }, links: {} },
		{ name: 'сцены с шагом 2', settings: { splitBy: 2, sceneDetection: true }, links: {} },
		{ name: 'шаг 3 без сцен, png', settings: { splitBy: 3, outputFormat: 'png', qualityPic: 5 }, links: {} },
		{
			name: 'пришедшие таймкоды и файл с ними',
			settings: { splitBy: 5 },
			links: { splitBy: ['00:00:04', '1.5', 4, TC_FILE, '/нет/такого.txt', '00:01:30'] },
		},
		{ name: 'свой формат PNG, качество 0', settings: { splitBy: 4, outputFormat: 'PNG', qualityPic: 0 }, links: {} },
		{ name: 'незнакомый формат — jpeg', settings: { splitBy: 6, outputFormat: 'gif' }, links: {} },
		{ name: 'маска имени', settings: { splitBy: 5, targetPath: ['OUT', '$clearName'] }, links: {} },
		{ name: 'путь со связи', settings: { splitBy: 5, targetPath: ['$clearName (shots)'] }, links: { targetPath: ['/out'] } },
	];

	let compared = 0;
	let frames = 0;
	for (const c of CASES) {
		const label = `${where} ↔ 0.1: ${c.name}`;
		const v1Item = { id: 'n1', targetPath: [], splitBy: 0, sceneDetection: false, outputFormat: 'jpeg', qualityPic: 2, ...c.settings };
		const imports = { inputFile: [CLIP, LONG], ...c.links };

		const old = fakeFfmpeg();
		const host = harness.machineHost({ files, machine: { ffmpeg: old.ffmpeg } });
		let want;
		try {
			want = await v1({ ...v1Item, import: imports }, harness.machineDescription(), host.pluginCtx);
		} catch (e) {
			want = `ошибка: ${e.message}`;
		}

		const { id: _id, ...settings } = v1Item;
		const execObj = { id: 'n1', ...v2.upgrade(settings, '0.1'), import: imports };
		const neu = fakeFfmpeg();
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj, files, machine: { ffmpeg: neu.ffmpeg } });

		expectEqual(`${label}: без ошибок`, got.error, null);
		expectEqual(`${label}: выходы`, maskAll(got.output), maskAll(want));
		expectEqual(`${label}: ffmpeg`, maskAll(neu.rec.run), maskAll(old.rec.run));
		expectEqual(`${label}: сцены`, neu.rec.scenes, old.rec.scenes);
		expectEqual(`${label}: длительность для процентов`, neu.rec.duration, old.rec.duration);
		// Подпись: id плагина вместо «get pic from video», без переноса строки (отличие от 0.1).
		expectEqual(`${label}: подпись ffmpeg`, neu.rec.text, old.rec.text.map(v1Status));
		expectEqual(`${label}: строка статуса`, got.calls.statusbar, host.calls.statusbar.map(v1Status));
		expectEqual(`${label}: журнал`, got.calls.log.map(([l, x]) => [l, mask(x)]), host.calls.log.map(([l, x]) => [l, mask(x)]));
		compared++;
		frames += old.rec.run.length;
	}
	if (frames < 20) fail(where, `сверка с 0.1 почти без кадров (${frames}) — случай ничего не проверяет`);
	notes.push(`${where}: сверено с 0.1 — ${compared} графов по 2 входа, ${frames} запусков ffmpeg`);

	// ── Отличия от 0.1 (шапка run.ts) ────────────────────────────────────────
	{
		// Подпись и строка статуса: id плагина вместо «get pic from video», без переноса строки.
		const neu = fakeFfmpeg();
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { id: 'n1', duration: 5, import: { inputFile: [CLIP] } }, machine: { ffmpeg: neu.ffmpeg } });
		expectEqual(`${where}: строка статуса и подпись`, [got.calls.statusbar, neu.rec.text[0], neu.rec.duration], [[`Main / Proj: [${ID}] clip.mp4`], `Main / Proj: [${ID}] clip.mp4 (1/3)`, [5, 5, 12.48 - 10]]);
		notes.push(`${where}: отличие от 0.1 — строка статуса и подпись ffmpeg «[${ID}] <файл>», у 0.1 — «[get pic from video]» с переносом строки`);
	}
	{
		// Абсолютный путь в «Куда сохранить»: 0.1 ставил его внутрь рабочей папки, 0.2 — как есть.
		const v1Item = { id: 'n1', targetPath: ['/abs/shots'], splitBy: 5, sceneDetection: false, outputFormat: 'jpeg', qualityPic: 2 };
		const old = fakeFfmpeg();
		const host = harness.machineHost({ machine: { ffmpeg: old.ffmpeg } });
		const want = await v1({ ...v1Item, import: { inputFile: [CLIP] } }, harness.machineDescription(), host.pluginCtx);
		const neu = fakeFfmpeg();
		const { id: _id, ...settings } = v1Item;
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { id: 'n1', ...v2.upgrade(settings, '0.1'), import: { inputFile: [CLIP] } }, machine: { ffmpeg: neu.ffmpeg } });
		expectEqual(
			`${where}: абсолютный путь — отличие от 0.1`,
			[mask(want[0]), mask(got.output?.[0])],
			['/work/Main/Proj/03.12.2026_10-00/abs/1 [00.00.00] shots.jpeg', '/abs/shots/1 [00.00.00] clip (pics ***).jpeg'],
		);
		notes.push(`${where}: отличие от 0.1 — «Куда сохранить» ["/abs/shots"]: 0.1 → ${mask(want[0])}, 0.2 → ${mask(got.output?.[0])}`);
	}
	{
		// Связь «Duration» 0.1 стала входом «Таймкоды» с тем же id и теми же типами (таймкод, строка, текстовый файл).
		const adapter = await t.loadTs('src/Utils/pluginNodeV2.ts', `${ID}-pluginNodeV2`);
		const prop = adapter.uiNodeFromDescription(v2.node).data.properties.find((p) => p.id === 'splitBy');
		expectEqual(`${where}: вход «Таймкоды» принимает типы связи 0.1`, ['timecode', 'string', 'text'].every((x) => prop?.acceptedTypes?.includes(x)), true);
		notes.push(`${where}: отличие от 0.1 — связь «Duration» (splitBy) стала входом «Таймкоды» с тем же id, значение поля — полем duration (upgrade)`);
	}

	// Отрицательный шаг: 0.1 зацикливался, 0.2 — как 0 (по сценам).
	{
		const neu = fakeFfmpeg();
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { id: 'n1', duration: -1, import: { inputFile: [CLIP] } }, machine: { ffmpeg: neu.ffmpeg } });
		expectEqual(`${where}: отрицательный шаг — по сценам`, [got.error, neu.rec.scenes, got.output?.length], [null, [CLIP], 5]);
	}
	// Пустой вход — пустой выход без ffmpeg.
	{
		const neu = fakeFfmpeg();
		const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj: { id: 'n1', import: {} }, machine: { ffmpeg: neu.ffmpeg } });
		expectEqual(`${where}: пустой вход`, [got.error, got.output, neu.rec.run.length], [null, [], 0]);
	}
}
