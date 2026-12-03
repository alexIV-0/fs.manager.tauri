// maskFFmpeg 0.2 — исполнение (формат v2). Обрезка видео по ЧБ-маске в MOV ProRes 4444 с альфой.
// Кадр результата = кадр маски; оригинал и наложение «заполняют» его (cover) и режутся по центру.
// Длительность = оригинал; маска и наложение зациклены (-loop 1 у картинок, -stream_loop -1 у видео).
// Нода только машинная: перекодирует видео.
//
// Аргументы ffmpeg и выходы — как у линии 0.1 (сверяет scripts/plugin-cases/maskFFmpeg.mjs).
// Отличия от 0.1:
//   - Путь результата строит хозяин (`ctx.output`, запасное имя `$clearName (mask $random(3))`, как
//     у 0.1). Пустое «Куда сохранить», маски с именем и путь со связи — тот же путь. Иначе — когда
//     первая часть пути абсолютная (`Custom Folder...`, `$projectPathGD/…`) или от папки проекта
//     (`./`, `../`): 0.1 приклеивал её к рабочей папке (`/work/…/$findTime` + `/abs/dir` →
//     `/work/…/abs/dir…`), 0.2 кладёт файл по этому пути; последняя часть-папка получает запасное
//     имя. Правила — `outputPath` в src/PluginAPI/machineContext.ts.
//   - Сведения о файлах — `ctx.ffmpeg.probe` (MediaInfo договора): стороны кадра уже с поворотом
//     (у 0.1 — `displayWidth || width`), длительность, fps, звук. Поворота в MediaInfo нет, поэтому
//     в журнале нет приписки «(поворот N°)» — на сами аргументы ffmpeg это не влияет.
//   - Строка статуса — `<infoText>: [maskFFmpeg] …` одной строкой (у 0.1 — `[mask] …`, с переводом
//     строки перед именем файла).
//   - Незнакомая встроенная маска в настройках: в журнале — имя умолчания (0.1 писал незнакомое
//     имя, а маску брал тоже умолчание: хозяин теперь приводит выбор к вариантам сам).
//   - ffmpeg на машине идёт через `ctx.ffmpeg.run` без длительности и подписи: процентов в строке
//     статуса во время прогона нет (у 0.1 были — `text`/`duration` у `ffmpeg.run` программы).

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';

/** Картинки по расширению — свой список 0.1 (от него зависит, как зацикливается вход). */
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif']);

interface Preset {
	w: number;
	h: number;
	/** Источник маски для filter_complex (один кадр, дальше зацикливается). */
	source: string;
}

const PRESETS: Record<string, Preset> = {
	'Circle 1080x1080': {
		w: 1080,
		h: 1080,
		// Чёткий край: 255 внутри радиуса, 0 снаружи. geq считается один раз — кадр потом повторяет loop.
		source:
			"color=c=black:s=1080x1080:d=1,format=gray,geq=lum='if(lte(hypot(X-539.5\\,Y-539.5)\\,540)\\,255\\,0)'," +
			'trim=end_frame=1,loop=loop=-1:size=1:start=0,setpts=N/FRAME_RATE/TB',
	},
};
const DEFAULT_PRESET = 'Circle 1080x1080';

const isImage = (file: string): boolean => IMAGE_EXT.has(extName(file).toLowerCase());

function loopArgs(file: string): string[] {
	return isImage(file) ? ['-loop', '1'] : ['-stream_loop', '-1'];
}

/** cover + crop по центру под W×H. */
function fit(w: number, h: number): string {
	return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const done: string[] = [];

	const videos = (inputs.inputVideo ?? []).filter(Boolean);
	const masks = (inputs.inputMask ?? []).filter(Boolean);
	const overlays = (inputs.inputOverlay ?? []).filter(Boolean);
	if (videos.length === 0) {
		ctx.progress('no input video, skipping');
		return { masked: done };
	}

	const presetName = typeof params.maskPreset === 'string' && params.maskPreset !== '' ? params.maskPreset : DEFAULT_PRESET;
	const preset = PRESETS[presetName] ?? PRESETS[DEFAULT_PRESET];
	const keepAudio = params.originalSound !== false;

	for (let i = 0; i < videos.length; i++) {
		ctx.signal.throwIfAborted();
		const src = videos[i];
		const mask = masks.length ? masks[Math.min(i, masks.length - 1)] : undefined;
		const overlay = overlays.length ? overlays[Math.min(i, overlays.length - 1)] : undefined;
		ctx.progress(`${i + 1}/${videos.length} analyze ${baseName(src)}`);

		const srcInfo = await ctx.ffmpeg.probe(src);
		const srcIsImage = isImage(src);
		const duration = srcIsImage ? 5 : srcInfo.durationSec;
		const fps = srcInfo.fps > 0 ? srcInfo.fps : 25;

		let W = preset.w;
		let H = preset.h;
		if (mask) {
			// Стороны кадра с учётом поворота — то же, что `displayWidth || width` у 0.1.
			const mInfo = await ctx.ffmpeg.probe(mask);
			W = mInfo.width;
			H = mInfo.height;
		}
		// ProRes/yuv требуют чётные стороны.
		W -= W % 2;
		H -= H % 2;

		const inputArgs: string[] = [...(srcIsImage ? ['-loop', '1'] : []), '-i', src];
		const graph: string[] = [`[0:v]fps=${fps},${fit(W, H)},format=yuva444p10le[src]`];
		if (mask) {
			inputArgs.push(...loopArgs(mask), '-i', mask);
			graph.push(`[1:v]fps=${fps},${fit(W, H)},format=gray[m]`);
		} else {
			graph.push(`${preset.source.replace('color=', `color=r=${fps}:`)}[m]`);
		}
		graph.push('[src][m]alphamerge[base]');

		let outLabel = '[base]';
		if (overlay) {
			const idx = mask ? 2 : 1;
			inputArgs.push(...loopArgs(overlay), '-i', overlay);
			graph.push(`[${idx}:v]fps=${fps},${fit(W, H)},format=yuva444p10le[ov]`);
			graph.push('[base][ov]overlay=0:0:format=auto,format=yuva444p10le[v]');
			outLabel = '[v]';
		}

		const audioArgs = keepAudio && srcInfo.hasAudio && !srcIsImage ? ['-map', '0:a?', '-c:a', 'pcm_s16le'] : ['-an'];

		const outFile = await ctx.output({ ext: '.mov', from: src, suffix: 'mask' });

		ctx.log(
			'info',
			`[mask] ${baseName(src)} ${srcInfo.width}×${srcInfo.height}` +
				` → ${W}×${H}, маска: ${mask ? baseName(mask) : presetName}` +
				(overlay ? `, наложение: ${baseName(overlay)}` : ''),
		);

		ctx.progress(`render → ${baseName(outFile)}`);
		await ctx.ffmpeg.run([
			'-y',
			...inputArgs,
			'-filter_complex',
			graph.join(';'),
			'-map',
			outLabel,
			...audioArgs,
			'-t',
			String(duration),
			'-c:v',
			'prores_ks',
			'-profile:v',
			'4444',
			'-pix_fmt',
			'yuva444p10le',
			'-alpha_bits',
			'16',
			'-vendor',
			'apl0',
			outFile,
		], { durationSec: duration || 10, text: `render → ${baseName(outFile)}` });
		done.push(outFile);
	}

	ctx.log('info', `Result:\n${done.join('\n')}`);
	return { masked: done };
});
