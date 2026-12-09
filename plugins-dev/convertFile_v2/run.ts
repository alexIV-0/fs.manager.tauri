// convertFile_v2 0.2 — исполнение через общий чистый graph.ts. Только машина: нода
// перекодирует файлы. Сборка и исходник 0.1 остаются для старых графов.
//
// Отличия от 0.1 (scripts/plugin-cases/convertFile_v2.mjs):
//   - convertSettingsWindow — объект вместо JSON; его outputExtension — единственный
//     источник расширения и типа выхода через typeFrom.by=extension для kind:'window';
//   - путь даёт ctx.output с прежним запасным именем «$clearName ($random(3))»; абсолютные
//     и ./ ../ части используются как путь (общее исправление хозяина v2);
//   - пустой вход и частичные настройки не роняют шаг; папку результата создаёт хозяин;
//   - подпись ffmpeg получает префикс хозяина «<infoText>: [convertFile_v2]».
// Аргументы, порядок probe и выходы на настроенных входах совпадают с 0.1.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { buildGraph } from './graph';
import { normalizeConvertSettings } from './settings';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const finalFile: string[] = [];
	const files = inputs.convertSettings ?? [];
	const settings = normalizeConvertSettings(params.convertSettingsWindow);
	const ext = settings.outputExtension.toLowerCase();

	for (const [index, fileFrom] of files.entries()) {
		ctx.signal.throwIfAborted();
		const fileTo = await ctx.output({ ext: `.${ext}`, from: fileFrom });
		const info = await ctx.ffmpeg.probe(fileFrom);
		const ffmpegArgs = buildGraph({ ...params, convertSettingsWindow: { ...settings, outputExtension: ext } }, { inputFile: fileFrom, outputFile: fileTo, info, fileKinds: ctx.fileKinds }, ctx.machine.ffmpeg.caps());
		await ctx.ffmpeg.run(ffmpegArgs, {
			durationSec: info.durationSec ?? 0,
			text: `[convert ${index + 1}/${files.length}]\n ${baseName(fileFrom)} → ${baseName(fileTo)}`,
		});
		finalFile.push(fileTo);
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { converted: finalFile };
});
