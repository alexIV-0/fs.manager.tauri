// timecode 0.2 — исполнение (формат v2).
//
// Где выполняется — только машина (`hosts: ['machine']`): вариант «Scene timecode» ищет склейки
// сцен через `ctx.machine.ffmpeg.detectScenes` — возможность программы, у сайта её нет
// (design move-plugins-to-v2, решение 4: сцены — только через ctx.machine). Остальное — на
// договоре (`ctx.files`, `ctx.ffmpeg.probe`, `ctx.fileKinds`): когда у сайта появятся сцены,
// ноде хватит поменять hosts.
//
// Поведение — как у 0.1 (сверяет plugins:check, scripts/plugin-cases/timecode.mjs):
//   - файлов нет — свой таймкод (секунды);
//   - Scene timecode — склейки первого видео или звука и его длительность;
//   - иначе по каждому входу: видео и звук — длительность, не файл — строка как есть, файл
//     другого вида — пропуск; затем Max / Min / Summ одним числом, Set — как есть (пусто — свой
//     таймкод).
// Отличия от 0.1:
//   - таймкоды на выходе — строками («12.48», а не число 12.48): выход v2 по договору — строки.
//     Ноды ниже читают таймкод через Number / convertTimecodeToSeconds — значение то же;
//   - свой таймкод, сохранённый строкой («00:01:30»), в Set при неподходящих файлах — 90, а у
//     0.1 там было `+splitBy` = NaN (когда файлов нет, 0.1 тоже давал 90);
//   - тип выхода в NODE_WIN — строка: вида «таймкод» у портов договора нет (у 0.1 — `timecode`).
//     Это видно только при подключении в программе, не в исполнении.
// Как у 0.1 и оставлено: Max / Min, когда ни один файл не подошёл, дают Infinity / -Infinity.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, fileKindByExt } from '../../kit/utils/fileName';

const MEDIA = ['video', 'audio'];

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const op = (typeof params.operation === 'string' ? params.operation : 'Set').toLowerCase();
	const manual = typeof params.splitBy === 'number' && Number.isFinite(params.splitBy) ? params.splitBy : 0;
	const done = (list: (number | string)[]) => ({ timecode: list.map(String) });

	/** Существующий файл (не папка): так 0.1 отличал файл от строки-таймкода. */
	const isFile = async (value: string): Promise<boolean> => {
		try {
			return (await ctx.files.kind(value)) === 'file';
		} catch {
			return false;
		}
	};
	const isMedia = (file: string) => MEDIA.includes(fileKindByExt(file, ctx.fileKinds));

	const files = inputs.inputFile ?? [];
	if (!files.some((f) => f.trim() !== '')) {
		ctx.log('info', `[timecode] no input files, using manual value: ${manual}s`);
		return done([manual]);
	}

	let timeCodes: (number | string)[] = [];

	if (op === 'scene timecode') {
		for (const file of files) {
			ctx.signal.throwIfAborted();
			if (!(await isFile(file)) || !isMedia(file)) continue;
			ctx.progress(`get Scene Timecode: ${baseName(file)}`);
			const scenes = await ctx.machine.ffmpeg.detectScenes(file);
			const { durationSec } = await ctx.ffmpeg.probe(file);
			timeCodes = [...scenes, durationSec];
			break;
		}
		ctx.log('info', timeCodes.join(', '));
		return done(timeCodes);
	}

	for (const item of files) {
		ctx.signal.throwIfAborted();
		const file = await isFile(item);
		ctx.progress(`get Timecode: ${baseName(item)}`);
		if (file) {
			if (!isMedia(item)) continue;
			timeCodes.push((await ctx.ffmpeg.probe(item)).durationSec);
		} else {
			timeCodes.push(item);
		}
	}

	switch (op) {
		case 'summ':
			timeCodes = [timeCodes.reduce<number>((acc, v) => acc + (Number(v) || 0), 0)];
			break;
		case 'min':
			timeCodes = [Math.min(...timeCodes.map((v) => Number(v) || 0))];
			break;
		case 'max':
			timeCodes = [Math.max(...timeCodes.map((v) => Number(v) || 0))];
			break;
		case 'set':
			if (timeCodes.length === 0) timeCodes = [manual];
			break;
	}

	ctx.log('info', String(timeCodes));
	return done(timeCodes);
});
