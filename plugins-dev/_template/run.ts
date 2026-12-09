// ЗАГОТОВКА плагина v2 — исполнение (см. шапку node.ts).
//
// Один и тот же run.js выполняют программа на машине и сервер сайта. Нода с `site` в hosts
// получает SiteContext: ctx.machine в ней не скомпилируется. Импорт — только kit/ и свой код
// (src/, path, node:* — сборка падает).
//
// При переводе с v1 сюда, в шапку, пишется, чем новая линия отличается от прошлой (если
// отличается), а случай проверки это отличие называет.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';

const FORMATS = ['jpg', 'png'];

/** Значение поля — FieldValue: тип сужать самому, на всякий случай с умолчанием. */
const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const time = Math.max(0, num(params.time, 0));
	const format = typeof params.format === 'string' && FORMATS.includes(params.format) ? params.format : 'jpg';

	// Вход — всегда список строк: пути файлов (на сайте — уже скачанные во временную папку).
	const files = inputs.inputFile ?? [];
	const frames: string[] = [];

	for (const [i, input] of files.entries()) {
		ctx.signal.throwIfAborted();
		ctx.progress(`${i + 1}/${files.length} ${baseName(input)}`);

		// Стороны кадра — с учётом поворота, длительность — в секундах.
		const info = await ctx.ffmpeg.probe(input);
		if (!info.hasVideo) {
			ctx.log('warn', `нет видео, пропуск: ${input}`);
			continue;
		}
		// Момент за концом видео — последний кадр.
		const last = info.durationSec > 0 ? Math.max(0, info.durationSec - 1 / (info.fps || 25)) : time;
		const at = Math.min(time, last);

		// Путь результата даёт хозяин: на машине — по полю «Куда сохранить» (маски разбирает он),
		// на сайте — новый файл во временной папке. Папки создаёт тоже он.
		const out = await ctx.output({ ext: `.${format}`, from: input, suffix: 'frame' });
		await ctx.ffmpeg.run(['-y', '-ss', at.toFixed(3), '-i', input, '-frames:v', '1', ...(format === 'jpg' ? ['-q:v', '2'] : []), out]);
		frames.push(out);
	}

	ctx.log('info', `кадров: ${frames.length}`);
	// Ключ — id выхода из node.ts, значение — список.
	return { image: frames };
});
