// ЗАГОТОВКА случая проверки плагина v2 для `npm run plugins:check`. Копируется в
// scripts/plugin-cases/<id>.mjs: id плагина — имя этого файла, линия — version из
// plugins-dev/<id>/plugin.json. Править под свой плагин — входы, поля и ожидания ниже.
//
// Случай получает `t` от scripts/plugins-check.mjs:
//   { root, distr, tmp, fail, ok, notes, expectEqual, loadTs, exists, harness }
// harness — scripts/plugin-cases/_harness.mjs (описание помощников — в его шапке): loadV2 (сборка
// v2), loadV1 (бандл v1), siteCtx (SiteContext сайта), machineRun (шаг на машине целиком),
// machineHost (ctx программы — общий для v1 и v2), maskRandom (путь без случайной части имени).
//
// Здесь: run.js на SiteContext и на машине — аргументы ffmpeg, путь результата, умолчания полей,
// пропуск неподходящего входа. Нода только `machine` — блоки с siteCtx убрать. Перевод с v1
// добавляет upgrade и сверку с v1 на тех же входах (в конце файла).
// Импорты — только модули Node: относительные пути при копировании сломаются.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');

export default async function pluginCase(t) {
	const { root, fail, expectEqual, loadTs, harness } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;

	const v2 = await harness.loadV2(t, ID, LINE);
	if (!v2) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);

	// Параметры — как их даёт хозяин: умолчания из описания, скрытое условием не приходит.
	const { effectiveParams } = await loadTs('kit/plugin/fields.ts', `fields-${ID}`);
	const call = (inputs, params = {}) => ({ inputs, params: effectiveParams(v2.node.fields, params) });

	// Подменённый ffprobe: MediaInfo из договора.
	const media = {
		'/m/clip.mp4': { hasVideo: true, hasAudio: true, width: 1920, height: 1080, durationSec: 12.48, fps: 25 },
		'/m/song.mp3': { hasVideo: false, hasAudio: true, width: 0, height: 0, durationSec: 181.3, fps: 0 },
	};
	const probe = async (p) => {
		if (!media[p]) throw new Error(`нет сведений о ${p}`);
		return media[p];
	};

	// 1. Умолчания: момент 0, jpg; имя результата — от входа и suffix.
	{
		const { ctx, calls, dir } = await harness.siteCtx(t, { probe });
		const out = await v2.run(call({ inputFile: ['/m/clip.mp4'] }), ctx);
		const file = path.join(dir, 'clip (frame).jpg');
		expectEqual(`${where}: выход по умолчанию`, out, { image: [file] });
		expectEqual(`${where}: ffmpeg по умолчанию`, calls.ffmpeg, [['-y', '-ss', '0.000', '-i', '/m/clip.mp4', '-frames:v', '1', '-q:v', '2', file]]);
		expectEqual(`${where}: progress`, calls.progress, ['1/1 clip.mp4']);
	}

	// 2. Момент за концом видео — последний кадр; png без -q:v.
	{
		const { ctx, calls, dir } = await harness.siteCtx(t, { probe });
		await v2.run(call({ inputFile: ['/m/clip.mp4'] }, { time: 60, format: 'png' }), ctx);
		expectEqual(`${where}: последний кадр`, calls.ffmpeg, [['-y', '-ss', '12.440', '-i', '/m/clip.mp4', '-frames:v', '1', path.join(dir, 'clip (frame).png')]]);
	}

	// 3. Вход без видео пропускается с предупреждением; пустой вход — пустой выход.
	{
		const { ctx, calls } = await harness.siteCtx(t, { probe });
		const out = await v2.run(call({ inputFile: ['/m/song.mp3'] }), ctx);
		expectEqual(`${where}: без видео`, [out, calls.ffmpeg.length, calls.log.some(([level]) => level === 'warn')], [{ image: [] }, 0, true]);
		expectEqual(`${where}: пустой вход`, await v2.run(call({}), (await harness.siteCtx(t, { probe })).ctx), { image: [] });
	}

	// 4. Машина целиком (runPluginV2 + MachineContext + движок масок; сервисы программы подменены):
	//    пустое «Куда сохранить» — рабочая папка и запасное имя, путь со связи — папка перед маской.
	// VideoFileInfo программы — то, что отдаёт её ffmpeg.getInfo; вход — файл папки проекта (machineDescription).
	const clip = { width: 1920, height: 1080, displayWidth: 1920, displayHeight: 1080, rotation: 0, fps: 25, durationInSeconds: 12.48, hasVideo: true, hasAudio: true, codec_name: 'h264' };
	const input = '/gd/Main/Proj/IN/clip.mp4';
	{
		const run = (execObj) => harness.machineRun(t, { node: v2.node, run: v2.run, execObj, probe: async () => clip });

		const empty = await run({ import: { inputFile: [input] } });
		const out = empty.output?.[0];
		expectEqual(`${where}: машина, без ошибок`, empty.error, null);
		expectEqual(`${where}: машина, путь по умолчанию`, harness.maskRandom(out), '/work/Main/Proj/03.12.2026_10-00/clip (frame ***).jpg');
		expectEqual(`${where}: машина, ffmpeg`, empty.calls.ffmpeg, [['-y', '-ss', '0.000', '-i', input, '-frames:v', '1', '-q:v', '2', out]]);
		expectEqual(`${where}: машина, строка статуса`, empty.calls.statusbar, [`Main / Proj: [${ID}] 1/1 clip.mp4`]);

		const linked = await run({ format: 'png', import: { inputFile: [input], targetPath: ['/out'] } });
		expectEqual(`${where}: машина, путь со связи`, harness.maskRandom(linked.output?.[0]), '/out/clip (frame ***).png');
	}

	// Со второй линии — перевод настроек прошлой (export function upgrade в node.ts):
	// expectEqual(`${where}: upgrade`, v2.upgrade({ ext: 'png' }, '0.1'), { format: 'png' });
	//
	// Перевод с v1 — бандл прошлой линии (distr-plugins/<id>@0.1/) на тех же входах и том же
	// подменённом ctx программы; аргументы ffmpeg и выходы совпадают с точностью до maskRandom:
	// const v1 = await harness.loadV1(t, `${ID}@0.1`, `${ID}.js`, `${ID}Func`);
	// if (!v1) t.notes.push(`${where}: нет сборки v1 — сверка с v1 пропущена`);
	// else {
	// 	const execObj = { targetPath: [], import: { inputFile: [input] } };
	// 	const old = harness.machineHost({ probe: async () => clip });
	// 	const want = await v1(execObj, harness.machineDescription(), old.pluginCtx);
	// 	const got = await harness.machineRun(t, { node: v2.node, run: v2.run, execObj, probe: async () => clip });
	// 	expectEqual(`${where}: как v1`, got.output.map((p) => harness.maskRandom(p)), want.map((p) => harness.maskRandom(p)));
	// 	expectEqual(`${where}: ffmpeg как v1`, got.calls.ffmpeg.map((a) => a.map((x) => harness.maskRandom(x))), old.calls.ffmpeg.map((a) => a.map((x) => harness.maskRandom(x))));
	// }
	// Живые образцы — scripts/plugin-cases/fileInfo.mjs и случаи переведённых плагинов.
}
