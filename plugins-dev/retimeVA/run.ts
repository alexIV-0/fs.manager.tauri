// retimeVA 0.2 — исполнение (формат v2). Подгоняет видео или звук под длительность:
// ускоряет / замедляет (setpts + atempo), продлевает (tpad + apad) или обрезает (-t).
// Нода только машинная: перекодирует видео.
//
// Аргументы ffmpeg и выходы — как у линии 0.1 (сверяет scripts/plugin-cases/retimeVA.mjs).
// Отличия от 0.1:
//   - Путь результата строит хозяин (`ctx.output`, запасное имя `$clearName ($random(3))`, как у
//     0.1). Пустое «Куда сохранить», маски с именем и путь со связи — тот же путь. Иначе — когда
//     первая часть пути абсолютная (`Custom Folder...`, `$projectPathGD/…`) или от папки проекта
//     (`./`, `../`): 0.1 приклеивал её к рабочей папке (`/work/…/$findTime` + `/abs/dir` →
//     `/work/…/abs/dir…`), 0.2 кладёт файл по этому пути; последняя часть-папка получает запасное
//     имя. Правила — `outputPath` в src/PluginAPI/machineContext.ts.
//   - Сведения о файле — `ctx.ffmpeg.probe` (MediaInfo договора): длительность, звук, кодек и
//     pix_fmt — те же поля, что 0.1 брал из `ffmpeg.getInfo`.
//   - Строка статуса — `<infoText>: [retimeVA] <имя>` (у 0.1 — `[retime VA]\n<имя>`).
//   - ffmpeg на машине идёт через `ctx.ffmpeg.run` без длительности и подписи: процентов в строке
//     статуса во время прогона нет (у 0.1 были — `text`/`duration` у `ffmpeg.run` программы).
//   - Таймкод со связи строкой (`00:00:10`) — секунды (хозяин разбирает таймкод); 0.1 делал
//     `Number(...)` и получал NaN.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName, fileKindByExt } from '../../kit/utils/fileName';

/** Число из значения поля; не число — `fallback`. */
const num = (value: unknown, fallback: number): number => {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
	return Number.isFinite(n) ? n : fallback;
};

/** Фильтр atempo ограничен 0.5…2.0; значения вне — цепочкой. */
function buildAtempoChain(tempo: number): string {
	if (tempo === 1) return 'atempo=1';
	const chain: number[] = [];
	let t = tempo;
	while (t < 0.5) {
		chain.push(0.5);
		t /= 0.5;
	}
	while (t > 2) {
		chain.push(2);
		t /= 2;
	}
	chain.push(t);
	return chain.map((v) => `atempo=${v.toFixed(6)}`).join(',');
}

function pickAudioCodec(ext: string): string {
	const e = ext.toLowerCase();
	if (e === '.wav') return 'pcm_s16le';
	if (e === '.mp3') return 'libmp3lame';
	if (e === '.flac') return 'flac';
	return 'aac';
}

/** Аргументы ffmpeg между входом и выходом — ровно как у 0.1. */
function retimeArgs(o: {
	isAudio: boolean;
	ext: string;
	curDuration: number;
	targetDuration: number;
	speedUp: boolean;
	slowDown: boolean;
	hasAudio: boolean;
	codec?: string;
	pixFmt?: string;
}): string[] {
	const { isAudio, ext, curDuration, targetDuration, speedUp, slowDown, hasAudio, codec, pixFmt: srcPixFmt } = o;
	const coefficient = curDuration / targetDuration;
	const hasAlpha = srcPixFmt?.toLowerCase().includes('a') ?? false;

	if (isAudio) {
		const audioCodec = pickAudioCodec(ext);
		const needSpeedUp = curDuration > targetDuration && speedUp;
		const needSlowDown = curDuration < targetDuration && slowDown;
		if (needSpeedUp || needSlowDown) {
			return ['-filter_complex', `[0:a]${buildAtempoChain(coefficient)}[a]`, '-map', '[a]', '-c:a', audioCodec];
		}
		if (curDuration < targetDuration) {
			return ['-af', `apad=whole_dur=${targetDuration}`, '-c:a', audioCodec, '-t', String(targetDuration)];
		}
		return ['-c:a', 'copy', '-t', String(targetDuration)];
	}

	let videoCodec = '';
	if (codec === 'hap' && hasAlpha) videoCodec = 'hap -format hap_alpha';
	else if (codec) videoCodec = codec;
	else videoCodec = hasAlpha ? 'qtrle' : 'prores_ks';

	const pixFmt = srcPixFmt && codec !== 'hap' ? srcPixFmt : hasAlpha ? 'argb' : 'yuv422p10le';
	const alpha = hasAlpha ? ',format=rgba' : '';

	if ((curDuration > targetDuration && speedUp) || (curDuration < targetDuration && slowDown)) {
		const setpts = `[0:v]setpts=${(1 / coefficient).toFixed(6)}*PTS${alpha}[v]`;
		return hasAudio
			? ['-filter_complex', `${setpts};[0:a]${buildAtempoChain(coefficient)}[a]`, '-map', '[v]', '-map', '[a]', '-c:v', videoCodec, '-pix_fmt', pixFmt, '-c:a', 'aac']
			: ['-filter_complex', setpts, '-map', '[v]', '-c:v', videoCodec, '-pix_fmt', pixFmt];
	}
	if (curDuration < targetDuration) {
		const tpad = `tpad=stop_mode=clone:stop_duration=${targetDuration - curDuration}${alpha}`;
		return hasAudio
			? ['-vf', tpad, '-af', `apad=whole_dur=${targetDuration}`, '-c:v', videoCodec, '-pix_fmt', pixFmt, '-c:a', 'aac', '-t', String(targetDuration)]
			: ['-vf', tpad, '-c:v', videoCodec, '-pix_fmt', pixFmt, '-t', String(targetDuration)];
	}
	return ['-c:v', 'copy', ...(hasAudio ? ['-c:a', 'copy'] : []), '-t', String(targetDuration)];
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const done: string[] = [];

	const files = inputs.inputVA ?? [];
	if (files.length === 0) {
		ctx.log('warn', '[retimeVA] inputVA is empty, skipping');
		return { retimed: done };
	}

	const targetDuration = num(params.timecode, 0);
	if (targetDuration <= 0) {
		ctx.log('warn', '[retimeVA] targetDuration is 0 or not set, skipping');
		return { retimed: done };
	}

	const speedUp = params.speedUp === true;
	const slowDown = params.SlowDown === true;

	for (const curFile of files) {
		ctx.signal.throwIfAborted();
		const kind = fileKindByExt(curFile, ctx.fileKinds);
		const isVideo = kind === 'video';
		const isAudio = kind === 'audio';
		if (!isVideo && !isAudio) {
			ctx.log('warn', `[retimeVA] Unsupported file type: ${baseName(curFile)}`);
			continue;
		}

		const info = await ctx.ffmpeg.probe(curFile);
		const curDuration = info.durationSec;
		if (curDuration <= 0) {
			ctx.log('warn', `[retimeVA] No duration: ${baseName(curFile)}`);
			continue;
		}

		ctx.progress(baseName(curFile));

		const ext = extName(curFile);
		// Запасное имя без приставки — как у 0.1: `$clearName ($random(3))`.
		const fileTo = await ctx.output({ ext, from: curFile });

		const args = retimeArgs({
			isAudio,
			ext,
			curDuration,
			targetDuration,
			speedUp,
			slowDown,
			hasAudio: info.hasAudio,
			codec: info.codec,
			pixFmt: info.pixFmt,
		});
		await ctx.ffmpeg.run(['-y', '-i', curFile, ...args, fileTo], { durationSec: targetDuration, text: baseName(curFile) });

		if ((await ctx.files.kind(fileTo)) === 'file') done.push(fileTo);
	}

	ctx.log('info', `Result:\n${done.join('\n')}`);
	return { retimed: done };
});
