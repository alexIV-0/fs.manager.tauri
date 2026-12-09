// keyingFFmpeg 0.2 — исполнение через общий graph.ts. Нода только машинная:
// перекодирует видео. Сборка 0.1 остаётся для старых графов и parity-проверки.
//
// При настроенных keyingSettings аргументы ffmpeg и выходы совпадают с 0.1
// (scripts/plugin-cases/keyingFFmpeg.mjs). Отличия 0.2:
//   - keyingSettings — объект вместо JSON-строки keyingFFmpeg; id медиа-входа сохранён;
//   - путь результата даёт ctx.output с прежним запасным именем «$clearName ($random(3))»;
//     абсолютная первая часть и ./ ../ разбираются общим хозяином, а не приклеиваются к
//     рабочей папке, как делал createPathForFileByPattern у 0.1;
//   - папку результата создаёт хозяин в ctx.output; временная папка шага — тоже хозяин;
//   - кодирование использует kit/media/ffmpegCaps.ts и hwCaps из ctx.machine;
//   - строка статуса — «<infoText>: [keyingFFmpeg] …» одной строкой, у 0.1 — [keying i/n]
//     с переносом. Метки ffmpeg/progress иначе короче, сами аргументы не меняются;
//   - у окна и рендера теперь действительно один filter builder: превью получает финальный
//     format=rgba, который старая панель строила отдельно и не добавляла.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, fileKindByExt } from '../../kit/utils/fileName';
import { buildGraph, keyingOutputExtension } from './graph';
import { keyingSettingsObject, readKeyingSettings } from './settings';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const done: string[] = [];
	const rawSettings = params.keyingSettings;
	const settings = readKeyingSettings(rawSettings);
	if (!settings) {
		ctx.progress(
			typeof rawSettings === 'string' && rawSettings && !keyingSettingsObject(rawSettings)
				? 'ERROR: failed to parse keying settings'
				: 'ERROR: keying settings not configured',
		);
		return { output: done };
	}

	const inputFiles = (inputs.keyingFFmpeg ?? []).filter(Boolean);
	if (inputFiles.length === 0) {
		ctx.progress('no input files, skipping');
		return { output: done };
	}

	for (let i = 0; i < inputFiles.length; i++) {
		ctx.signal.throwIfAborted();
		const inputFile = inputFiles[i];
		const isImage = fileKindByExt(inputFile, ctx.fileKinds) === 'image';
		ctx.progress(`keying ${i + 1}/${inputFiles.length} ${baseName(inputFile)}`);
		const info = isImage ? undefined : await ctx.ffmpeg.probe(inputFile);
		const outputFile = await ctx.output({
			ext: keyingOutputExtension(settings.encode, inputFile, isImage),
			from: inputFile,
		});
		const args = buildGraph({ ...params, keyingSettings: settings as unknown as Record<string, unknown> }, { inputFile, outputFile, isImage, info }, ctx.machine.ffmpeg.caps());
		ctx.progress(`render ${i + 1}/${inputFiles.length} → ${baseName(outputFile)}`);
		await ctx.ffmpeg.run(args, {
			durationSec: isImage ? 1 : info?.durationSec || 10,
			text: `keying ${i + 1}/${inputFiles.length} ${baseName(inputFile)}`,
		});
		done.push(outputFile);
	}

	ctx.log('info', `Result:\n${done.join('\n')}`);
	return { output: done };
});
