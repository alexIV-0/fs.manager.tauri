// ffSwitch 0.2 — исполнение через общий graph.ts. Только машина: композит перекодируется.
// На настроенных входах аргументы, probe и выход совпадают с 0.1 (plugin-cases/ffSwitch.mjs).
//
// Отличия 0.2:
//   - videoAdjustSettings — объект; пустые/битые настройки сохраняют пропуск 0.1, а новая
//     нода получает рабочее умолчание из описания;
//   - выбор Min/Max переехал из ddm в durationMode, потому что ddm остаётся timecode-входом;
//   - путь даёт ctx.output с прежним suffix switch; папку создаёт хозяин, абсолютные и ./ ../
//     части используются как путь; container=original получает расширение в нижнем регистре;
//   - hwCaps берётся из ctx.machine.ffmpeg.caps(), кодирование идёт через kit/media/ffmpegCaps;
//   - статус получает общий префикс хозяина «<infoText>: [ffSwitch]».

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { buildGraph, outputExtension } from './graph';
import { normalizeVideoAdjustSettings, videoAdjustSettingsObject } from './settings';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const fgFiles = (inputs.inputFG ?? []).filter(Boolean);
	const bgFiles = (inputs.inputBG ?? []).filter(Boolean);
	if (fgFiles.length === 0) {
		ctx.progress('no FG files, skipping');
		return { output: [] };
	}
	if (!videoAdjustSettingsObject(params.videoAdjustSettings)) {
		ctx.progress('ERROR: videoAdjustSettings not configured');
		return { output: [] };
	}
	const settings = normalizeVideoAdjustSettings(params.videoAdjustSettings);
	const fgCopies = Math.max(1, settings.fg.copies);
	const fgSlots = Array.from({ length: fgCopies }, (_, i) => fgFiles[i % fgFiles.length]);
	const hasBgFile = settings.useFgAsBg || bgFiles.length > 0;
	const bgFile = settings.useFgAsBg ? fgSlots[0] : (bgFiles[0] ?? null);

	ctx.progress(`analyze ${fgSlots.length} slot(s)`);
	const uniqueFgFiles = [...new Set(fgSlots)];
	const uniqueFgInfos = await Promise.all(uniqueFgFiles.map((file) => ctx.ffmpeg.probe(file)));
	const fgInfoByFile = new Map(uniqueFgFiles.map((file, i) => [file, uniqueFgInfos[i]]));
	const fgInfos = fgSlots.map((file) => fgInfoByFile.get(file)!);
	const bgInfo = hasBgFile && bgFile ? await ctx.ffmpeg.probe(bgFile) : null;

	const importedTimecode = inputs.ddm?.[0];
	let duration: number;
	if (importedTimecode != null && importedTimecode !== '') duration = Number(importedTimecode);
	else {
		const durationMode = typeof params.durationMode === 'string' ? params.durationMode : 'Min';
		duration = durationMode === 'Max'
			? Math.max(...fgInfos.map((i) => i.durationSec || 1))
			: Math.min(...fgInfos.map((i) => i.durationSec || 1));
	}

	let audioSlotIndex: number | null = null;
	let bestAudioDiff = Infinity;
	for (let i = 0; i < fgInfos.length; i++) {
		if (!fgInfos[i].hasAudio) continue;
		const diff = Math.abs((fgInfos[i].durationSec || 0) - duration);
		if (diff < bestAudioDiff) {
			bestAudioDiff = diff;
			audioSlotIndex = i;
		}
	}

	const outFile = await ctx.output({ ext: outputExtension(settings.encode, fgSlots[0]), from: fgSlots[0], suffix: 'switch' });
	ctx.progress(`render → ${baseName(outFile)}`);
	const args = buildGraph(
		{ ...params, videoAdjustSettings: settings as unknown as Record<string, unknown> },
		{ fgFiles: fgSlots, bgFile, outputFile: outFile, fgInfos, bgInfo, duration, audioSlotIndex },
		ctx.machine.ffmpeg.caps(),
	);
	await ctx.ffmpeg.run(args, { durationSec: duration, text: baseName(fgSlots[0]) });
	ctx.log('info', `Result:\n${outFile}`);
	return { output: [outFile] };
});
