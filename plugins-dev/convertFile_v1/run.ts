// convertFile_v1 0.2 — исполнение (формат v2, только машина). Ручная конвертация:
// ffmpeg с аргументами из поля/связи между входом и результатом.
//
// Команда — как у 0.1: связь «ffmpegCommand» важнее текста поля; пришёл путь к
// существующему файлу — читаем его содержимое, иначе строка идёт как есть. Без связи
// работает текст поля «ffmpegCommandText» (файлом он не читается — как у 0.1).
//
// Путь результата строит хозяин (`ctx.output`): части «Куда сохранить», связь в него —
// папка перед частями, пусто — `$clearName ($random(3))` в рабочей папке; расширение
// заменяется на «File Extension». Это ровно createPathForFileByPattern + замена
// расширения у 0.1.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/convertFile_v1.mjs):
//   - папку результата создаёт хозяин до запуска ffmpeg (у 0.1 — сама нода), плюс
//     временная папка шага (её создаёт и убирает хозяин);
//   - абсолютная или относительная (`./`, `../`) первая часть «Куда сохранить» берётся
//     как есть (у 0.1 она уезжала внутрь рабочей папки — общая ошибка v1, см. join 0.2);
//   - подпись прогона ffmpeg — `<infoText>: [convertFile_v1] [convert file i/n] …`
//     (у 0.1 — `<infoText>: [convert file i/n] …`, без id плагина);
//   - вход «ffmpegCommand» принимает любой файл (тип `file`), у 0.1 — только string/text;
//   - нет входных файлов — пустой выход (у 0.1 без ключа import.inputFile было падение).
// Тип выхода по «File Extension» сохранён через typeFrom.by = extension, как у 0.1.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs } = ctx.machine;
	const files = inputs.inputFile ?? [];
	const finalFile: string[] = [];

	// Команда одна на всю ноду — резолвим до цикла (файл читаем один раз), как у 0.1.
	const linked = (inputs.ffmpegCommand ?? [])[0];
	let command = '';
	if (linked) {
		command = (await fs.existsFile(linked)) ? await fs.read(linked) : linked;
	} else if (typeof params.ffmpegCommandText === 'string') {
		command = params.ffmpegCommandText;
	}
	const ffmpegArgs = command ? command.trim().split(/\s+/).filter(Boolean) : [];

	// У 0.1 пустое расширение давало имя с точкой на конце — сохраняем (умолчание «mp4»
	// подставляет хозяин из описания поля, а не этот код).
	const fileExt = typeof params.fileExt === 'string' ? params.fileExt : '';

	for (const [i, fileFrom] of files.entries()) {
		ctx.signal.throwIfAborted();
		const fileTo = await ctx.output({ ext: `.${fileExt}`, from: fileFrom });

		const duration = (await ctx.ffmpeg.probe(fileFrom)).durationSec;
		await ctx.ffmpeg.run(['-y', '-i', fileFrom, ...ffmpegArgs, fileTo], {
			durationSec: duration || 0,
			text: `[convert file ${i + 1}/${files.length}]\n ${baseName(fileFrom)} → ${baseName(fileTo)}`,
		});

		finalFile.push(fileTo);
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { converted: finalFile };
});
