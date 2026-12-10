// overlayAndOffset 0.2 — исполнение через общий graph.ts. Нода только машинная:
// перекодирует видео. Сборка 0.1 и старое окно остаются для старых графов.
//
// При настроенных overlaySettings и ctx.hwCaps = null аргументы ffmpeg и выходы совпадают
// с 0.1 (scripts/plugin-cases/overlayAndOffset.mjs). Отличия 0.2:
//   - overlaySettings — объект, а не JSON-строка; пустые/битые настройки → умолчание,
//     поэтому нода рендерит сразу (0.1 без настроек пропускала файлы);
//   - путь результата даёт ctx.output с тем же запасным именем «overlay $random(3)»;
//     абсолютная первая часть и ./ ../ теперь используются как путь, а не приклеиваются
//     к рабочей папке (общее исправление хозяина v2);
//   - кодирование использует общий kit/media/ffmpegCaps.ts и hwCaps из ctx.machine:
//     CPU и GPU-команды совпадают с v1, проба/IPC в run.js не попадают;
//   - MediaInfo не содержит поворот и цветовые поля источника: размеры уже с поворотом,
//     но журнал короче; на фильтры это не влияет;
//   - фон другой пропорции, чем формат (graph.ts, fitBackground): «как есть» с сохранением
//     пропорций слоя (умолчание новой ноды) или «под формат» — обрезка фона по центру; старые
//     настройки без этих ключей — растяжение по осям, как у 0.1;
//   - почти квадратный фон (разница сторон до 5%) — формат square, у 0.1 — landscape/portrait;
//   - строка статуса — «<infoText>: [overlayAndOffset] …» одной строкой, у 0.1 — [overlay]
//     с переносами. Папку результата создаёт хозяин в ctx.output.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { buildGraph, buildOverlayGraph, encodeExtension } from './graph';
import { normalizeOverlaySettings } from './settings';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const done: string[] = [];
	const bgFiles = (inputs.inputBG ?? []).filter(Boolean);
	const fgFiles = (inputs.inputFG ?? []).filter(Boolean);
	if (!bgFiles.length || !fgFiles.length) {
		ctx.progress('no input files, skipping');
		return { output: done };
	}
	const settings = normalizeOverlaySettings(params.overlaySettings);
	const totalPairs = Math.max(bgFiles.length, fgFiles.length);
	for (let i = 0; i < totalPairs; i++) {
		ctx.signal.throwIfAborted();
		const bgFile = bgFiles[Math.min(i, bgFiles.length - 1)];
		const fgFile = fgFiles[Math.min(i, fgFiles.length - 1)];
		ctx.progress(`pair ${i + 1}/${totalPairs}, analyze ${baseName(bgFile)}`);
		const bgInfo = await ctx.ffmpeg.probe(bgFile);
		ctx.progress(`analyze ${baseName(fgFile)}`);
		const fgInfo = await ctx.ffmpeg.probe(fgFile);
		const finalDuration = bgInfo.durationSec > 0 ? bgInfo.durationSec : fgInfo.durationSec;
		const { fgNormalization } = buildOverlayGraph({
			overlaySettings: settings,
			bgDims: { width: bgInfo.width, height: bgInfo.height },
			fgPixFmt: fgInfo.pixFmt ?? '',
			offsetBG: params.offsetBG === true,
		});
		ctx.log(
			'info',
			`[overlay] BG ${bgInfo.width}×${bgInfo.height}; FG normalize: codec=${fgInfo.codec ?? '-'} pix_fmt=${fgInfo.pixFmt ?? '-'} → ${fgNormalization}`,
		);
		const outputFile = await ctx.output({ ext: encodeExtension(settings.encode, bgFile), from: bgFile, suffix: 'overlay' });
		ctx.progress(`render → ${baseName(outputFile)}`);
		const args = buildGraph({ ...params, overlaySettings: settings as unknown as Record<string, unknown> }, { bgFile, fgFile, outputFile, bgInfo, fgInfo }, ctx.machine.ffmpeg.caps());
		await ctx.ffmpeg.run(args, { durationSec: finalDuration || 10, text: baseName(outputFile) });
		done.push(outputFile);
	}
	ctx.log('info', `Result:\n${done.join('\n')}`);
	return { output: done };
});
