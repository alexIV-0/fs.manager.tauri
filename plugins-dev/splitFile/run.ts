// splitFile 0.2 — нарезка по длительности или стыкам сцен/чёрных кадров.
// Только машина: файл перекодируется, detectScenes/detectBlackFrames живут в ctx.machine.
// Алгоритм границ и аргументы ffmpeg общие с graph.ts и совпадают с 0.1 на parity-cases.
//
// Отличия 0.2:
//   - encode — объект окна, а не JSON-строка невидимого encodeSettings; профиль fastCut тот же;
//   - базовый путь даёт ctx.output({ suffix: 'split', prefix: 'source' }), затем к имени добавляется -N;
//     связь либо папка источника ставится перед частями до нормализации, поэтому пустой, абсолютный,
//     относительный и обычный путь совпадают с 0.1;
//   - статус и подпись ffmpeg — одной строкой с [splitFile] вместо [split file] и переноса;
//   - папку результата создаёт хозяин в ctx.output, временную папку шага убирает тоже хозяин.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { buildGraph, buildSplitSpans, encodeExtension, type SplitSpan } from './graph';
import { normalizeSplitEncode } from './settings';

function range(value: unknown): [number, number] {
	if (Array.isArray(value)) {
		const lo = typeof value[0] === 'number' && Number.isFinite(value[0]) ? value[0] : 0;
		const hi = typeof value[1] === 'number' && Number.isFinite(value[1]) ? value[1] : 0;
		return [lo, hi];
	}
	const n = typeof value === 'number' && Number.isFinite(value) ? value : 0;
	return [n, n];
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const finalFile: string[] = [];
	const sceneDetection = params.sceneDetection === true;
	const blackFrames = params.blackFrames === true;
	const splitBy = range(params.splitBy);
	const encode = normalizeSplitEncode(params.encode);
	const isSceneMode = splitBy[0] === 0 && splitBy[1] === 0;

	for (const fileFrom of inputs.inputFile ?? []) {
		ctx.signal.throwIfAborted();
		const ext = encodeExtension(encode, fileFrom);
		// Один вызов на исходный файл задаёт и папку, и базовое имя всех его сегментов.
		const base = await ctx.output({ ext, from: fileFrom, suffix: 'split', prefix: 'source' });
		const dir = base.slice(0, base.length - baseName(base).length);
		const fileName = baseName(base, ext);

		const fileInfo = await ctx.ffmpeg.probe(fileFrom);
		ctx.progress(baseName(fileFrom));

		let blackFrameTimes: number[] = [];
		let sceneTimes: number[] = [];
		if (blackFrames) blackFrameTimes = await ctx.machine.ffmpeg.detectBlackFrames(fileFrom);
		if (sceneDetection || isSceneMode) sceneTimes = await ctx.machine.ffmpeg.detectScenes(fileFrom);

		const spans: SplitSpan[] = buildSplitSpans({
			durationSec: fileInfo.durationSec,
			splitBy,
			sceneDetection,
			blackFrames,
			sceneTimes,
			blackFrameTimes,
		});

		// Как 0.1: единственный сегмент ровно на весь файл возвращает сам источник.
		// Ранний return намеренно сохранён, включая его поведение на списке входов.
		if (spans.length === 1 && spans[0].sceneDuration === fileInfo.durationSec) return { output: [fileFrom] };

		for (const [index, span] of spans.entries()) {
			ctx.signal.throwIfAborted();
			const outputFile = `${dir}${fileName}-${index + 1}${ext}`;
			const args = buildGraph({ ...params, encode: encode as unknown as Record<string, unknown> }, { inputFile: fileFrom, outputFile, span }, ctx.machine.ffmpeg.caps());
			await ctx.ffmpeg.run(args, {
				durationSec: span.sceneDuration,
				text: `${baseName(fileFrom)} → ${baseName(outputFile)} (${index + 1}/${spans.length})`,
			});
			finalFile.push(outputFile);
		}
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { output: finalFile };
});
