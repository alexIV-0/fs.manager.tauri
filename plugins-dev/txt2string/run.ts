// txt2string 0.2 — исполнение (формат v2). Один и тот же run.js выполняют программа на
// машине и сервер сайта.
//
// Где выполняется — машина и сайт: только текст и чтение текстового файла (`ctx.files`),
// возможностей машины не нужно.
//
// Поведение — как у 0.1 (сверяет plugins:check, scripts/plugin-cases/txt2string.mjs):
//   - пришло на вход — по каждому значению: файл — его текст, иначе строка как есть;
//   - ничего не пришло — свой текст из ноды, если он не пустой.
// Отличия от 0.1:
//   - свой текст лежит в поле «text», а не в «textedit» (переводит upgrade);
//   - на сайте «файл ли это» спрашивается у `ctx.files.kind`, а он пускает только входы и
//     временную папку: строка, похожая на путь вне неё, считается строкой (на машине — как у
//     0.1, любой существующий файл).

import type node from './node';
import { defineRun } from '../../kit/plugin/define';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const out: string[] = [];

	/** Есть ли такой файл. Сайт на путь вне своей папки отвечает ошибкой — значит, это строка. */
	const isFile = async (value: string): Promise<boolean> => {
		try {
			return (await ctx.files.kind(value)) === 'file';
		} catch {
			return false;
		}
	};

	const incoming = inputs.textedit ?? [];
	if (incoming.length > 0) {
		// Приоритет — пришедшее с другой ноды: файл или строка.
		for (const fileOrText of incoming) {
			ctx.signal.throwIfAborted();
			ctx.progress(fileOrText);
			out.push((await isFile(fileOrText)) ? await ctx.files.readText(fileOrText) : fileOrText);
		}
	} else {
		// Свой текст из ноды.
		const own = typeof params.text === 'string' ? params.text : '';
		if (own.trim()) out.push(own);
	}

	ctx.log('info', `Result:\n${out.join('\n')}`);
	return { text: out };
});
