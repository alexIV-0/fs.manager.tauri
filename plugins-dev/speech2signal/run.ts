// speech2signal 0.2 — исполнение (формат v2). Голосовой стем → сигнальный JSON:
//   { dur, hopMs, speech[], energyPeak, arousal[] }
// arousal — прокси возбуждённости: уровень + вариативность энергии по блокам. Огибающая — тем
// же проходом ffmpeg astats, что у music2signal; разбор — kit/media/audioEnvelope.ts.
//
// Где выполняется — машина и сайт: звук, видео не перекодируется, машинного не нужно.
// stdout ffmpeg плагину v2 не приходит, поэтому `ametadata=print:file=<tmp>` и
// `ctx.files.readText` вместо `file=-` и stdout у 0.1 — вывод фильтра тот же (проверено ffmpeg 7.1).
//
// Отличия от 0.1 (случай scripts/plugin-cases/speech2signal.mjs их называет):
//   - Частота дискретизации: в `MediaInfo` договора её нет, поэтому перед основным проходом —
//     короткий проход ffmpeg (`framecrc`, kit/media/sampleRate.ts). Окно в сэмплах то же, что
//     у 0.1 с частотой из `ffmpeg.getInfo`; не удалось узнать — 44100, как у 0.1.
//   - Пустое «Куда сохранить»: хозяин даёт `$clearName (speech2signal $random(3))`, у 0.1 было
//     `$clearName (speech2signal)` без случайной части (повторный запуск писал в тот же файл).
//     Запасного имени без `$random` у `ctx.output` нет. С заданным путём имена те же.
//   - Ошибка ffmpeg — одной строкой `ffmpeg fail: …` (у 0.1 код выхода — отдельной `ffmpeg exit N`).
//     «Стоп» / отмена останавливают ноду, а не пропускают файл.
//   - Подпись ffmpeg та же (`<infoText>: [speech2signal] <файл>`); она же — в строке статуса (`ctx.progress`):
//     у сайта подписи ffmpeg нет.

import type node from './node';
import type { MediaInfo, SiteContext } from '../../kit/plugin/contract';
import { defineRun } from '../../kit/plugin/define';
import { arousal, energyPeak, parseAstatsEnvelope, presentIntervals } from '../../kit/media/audioEnvelope';
import { escapeFilterPath } from '../../kit/media/ffmpegFilter';
import { sampleRateFromFramecrc, sampleRateProbeArgs } from '../../kit/media/sampleRate';
import { baseName, extName } from '../../kit/utils/fileName';

const TAG = '[speech2signal]';

function clampWindow(v: number): number {
	return Number.isFinite(v) && v >= 20 && v <= 500 ? Math.round(v) : 100;
}
function clampBlock(v: number): number {
	return Number.isFinite(v) && v >= 250 && v <= 4000 ? Math.round(v) : 1000;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** «Стоп» на машине (HostAbortError) или отмена запуска — не ошибка файла, а конец ноды. */
const stopped = (ctx: SiteContext, e: unknown): boolean => ctx.signal.aborted || (e instanceof Error && e.name === 'HostAbortError');

/** Частота звука файла (kit/media/sampleRate.ts); не вышло — 44100, как у 0.1 без `audioSampleRate`. */
async function sampleRate(ctx: SiteContext, input: string, n: number): Promise<number> {
	const file = ctx.tmp.file(`rate-${n}.txt`);
	try {
		await ctx.ffmpeg.run(sampleRateProbeArgs(input, file));
		return sampleRateFromFramecrc(await ctx.files.readText(file)) ?? 44100;
	} catch (e) {
		if (stopped(ctx, e)) throw e;
		return 44100;
	}
}

/** Путь с номером входа перед расширением: `a.json` → `a_2.json` (несколько входов, как у 0.1). */
function numbered(p: string, n: number): string {
	const ext = extName(p);
	return `${p.slice(0, p.length - ext.length)}_${n}${ext}`;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const results: string[] = [];
	const windowMs = clampWindow(Number(params.windowMs));
	const blockMs = clampBlock(Number(params.arousalBlockMs));
	const saveToFile = !(params.saveToFile === false || params.saveToFile === 'false');

	const inputFiles = inputs.inputFile ?? [];
	if (!inputFiles.length) {
		ctx.log('warn', `${TAG} нет входных файлов`);
		return { signal: [] };
	}

	let iteration = 1;
	for (const [index, fileFrom] of inputFiles.entries()) {
		ctx.signal.throwIfAborted();
		let info: MediaInfo;
		try {
			info = await ctx.ffmpeg.probe(fileFrom);
		} catch (e) {
			if (stopped(ctx, e)) throw e;
			ctx.log('error', `${TAG} probe fail ${fileFrom}: ${message(e)}`);
			continue;
		}
		if (!info.hasAudio) {
			ctx.log('warn', `${TAG} нет аудио: ${fileFrom}`);
			continue;
		}
		const sr = await sampleRate(ctx, fileFrom, index + 1);
		const durMs = Math.round((info.durationSec || 0) * 1000);
		const n = Math.max(1, Math.round((sr * windowMs) / 1000));

		// Метаданные astats — в файл временной папки (у 0.1 — `file=-`, в stdout).
		const statsFile = ctx.tmp.file(`astats-${index + 1}.txt`);
		ctx.progress(baseName(fileFrom));
		try {
			await ctx.ffmpeg.run(
				[
					'-hide_banner',
					'-i',
					fileFrom,
					'-af',
					`asetnsamples=n=${n}:p=0,astats=metadata=1:reset=1,ametadata=print:file=${escapeFilterPath(statsFile)}`,
					'-f',
					'null',
					'-',
				],
				{ text: baseName(fileFrom) },
			);
		} catch (e) {
			if (stopped(ctx, e)) throw e;
			ctx.log('error', `${TAG} ffmpeg fail: ${message(e)}`);
			continue;
		}

		let stats = '';
		try {
			stats = await ctx.files.readText(statsFile);
		} catch {
			// Файла нет — огибающая пустая, ниже это предупреждение.
		}
		const env = parseAstatsEnvelope(stats, -90, durMs || undefined);
		if (!env.rms.length) {
			ctx.log('warn', `${TAG} пустая огибающая: ${fileFrom}`);
			continue;
		}

		const out = {
			dur: env.dur,
			hopMs: env.hopMs,
			speech: presentIntervals(env, -50, 300),
			energyPeak: energyPeak(env),
			arousal: arousal(env, blockMs),
		};

		const jsonStr = JSON.stringify(out, null, 2);
		if (!saveToFile) {
			// Режим строки: JSON дальше как есть (для инжекта содержимым в promptUpdater).
			results.push(jsonStr);
			ctx.log('info', `${TAG} ${baseName(fileFrom)} → строка, без файла (${env.rms.length} окон)`);
			continue;
		}

		// Маски имени — от `<имя входа>.json` рядом со входом, как у 0.1.
		const from = `${fileFrom.slice(0, fileFrom.length - extName(fileFrom).length)}.json`;
		let fileTo = '';
		try {
			fileTo = await ctx.output({ ext: '.json', from, suffix: 'speech2signal' });
			if (inputFiles.length > 1) fileTo = numbered(fileTo, iteration++);
			await ctx.files.writeText(fileTo, jsonStr);
			ctx.log('info', `${TAG} ${baseName(fileFrom)} → ${env.rms.length} окон, речь ${out.speech.length} интервалов, arousal ${out.arousal.length} блоков → ${fileTo}`);
			results.push(fileTo);
		} catch (e) {
			if (stopped(ctx, e)) throw e;
			ctx.log('error', `${TAG} не записать ${fileTo}: ${message(e)}`);
		}
	}

	return { signal: results };
});
