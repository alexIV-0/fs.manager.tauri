// JSONnormalizeTranscribe 0.2 — исполнение (формат v2, только машина).
// Облегчает пословный jsonFull whisper в { lang, dur, words?, sentences }; разбор и сборка
// предложений — kit/utils/whisperTranscript (перенесено из src/Utils/whisperTranscript.ts,
// там остался переэкспорт). Битые/нечитаемые/не-json входы — в журнал и пропуск, как у 0.1.
//
// Путь результата — хозяин (`ctx.output`, suffix 'normalized'); при нескольких входах к
// имени добавляется `_N` по порядку обработанных — как у 0.1. Если маску разобрать нельзя
// (нераскрытый токен) — запасной путь рядом с исходником «<имя> (normalized).json», как у 0.1.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/JSONnormalizeTranscribe.mjs):
//   - пустое «Куда сохранить»: имя «$clearName (normalized $random(3))» — со случайной
//     частью (у 0.1 — «$clearName (normalized)», повторный запуск перезаписывал файл);
//   - абсолютная или относительная (`./`, `../`) первая часть пути — как есть (у 0.1 она
//     уезжала внутрь рабочей папки — общая ошибка v1, см. join 0.2);
//   - вход принимает любой файл (тип `file`; `text` в v2 — строка, а не текстовый файл),
//     у 0.1 — только text; не-json по-прежнему пропускается с записью в журнал;
//   - папку результата создаёт хозяин; временная папка шага — тоже он.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';
import { parseTranscript, buildSentences } from '../../kit/utils/whisperTranscript';

/** Тот же путь с другим именем файла (делитель сохраняется). */
function withName(p: string, name: string): string {
	return p.slice(0, p.length - baseName(p).length) + name;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs } = ctx.machine;
	const finalFiles: string[] = [];

	const includeWords = !(params.words === false || (params.words as unknown) === 'false');
	const maxLineLength = Math.max(0, Number(params.maxLineLength) || 0);
	const maxLine = (() => {
		const v = Number(params.maxLine);
		return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1;
	})();

	const inputFiles = inputs.inputFile ?? [];
	if (!inputFiles.length) {
		ctx.log('warn', '[normalize] нет входных файлов');
		return { normalized: [] };
	}

	let iteration = 1;
	for (const fileFrom of inputFiles) {
		ctx.signal.throwIfAborted();
		if (extName(fileFrom).toLowerCase() !== '.json') {
			ctx.log('warn', `[normalize] пропуск (не .json): ${fileFrom}`);
			continue;
		}

		let raw: string;
		try {
			raw = await fs.read(fileFrom);
		} catch (e: any) {
			ctx.log('error', `[normalize] не читается ${fileFrom}: ${e?.message ?? String(e)}`);
			continue;
		}

		let lang: string | null;
		let dur: number;
		let words: ReturnType<typeof parseTranscript>['words'];
		try {
			({ lang, dur, words } = parseTranscript(raw));
		} catch (e: any) {
			ctx.log('error', `[normalize] битый JSON ${fileFrom}: ${e?.message ?? String(e)}`);
			continue;
		}
		if (!words.length) {
			ctx.log('warn', `[normalize] ни одного слова не извлечено: ${fileFrom}`);
			continue;
		}

		const sentences = buildSentences(words, { maxLineLength, maxLine });

		const out: Record<string, any> = { lang, dur };
		if (includeWords) {
			out.words = words;
			out.sentences = sentences;
		} else {
			// без слоя words указатель w повисает — убираем.
			out.sentences = sentences.map(({ w, ...rest }) => rest);
		}

		let fileTo: string;
		try {
			fileTo = await ctx.output({ ext: '.json', from: fileFrom, suffix: 'normalized' });
		} catch {
			const base = baseName(fileFrom, extName(fileFrom));
			fileTo = withName(fileFrom, `${base} (normalized).json`);
			await fs.mkdir(withName(fileTo, ''));
		}
		if (inputFiles.length > 1) {
			const ext = extName(fileTo);
			const base = baseName(fileTo, ext);
			fileTo = withName(fileTo, `${base}_${iteration}${ext}`);
			iteration++;
		}

		try {
			await fs.write(fileTo, JSON.stringify(out, null, 2));
			ctx.log(
				'info',
				`[normalize] ${baseName(fileFrom)} → ${words.length} слов, ${sentences.length} предложений (words: ${includeWords ? 'on' : 'off'}) → ${fileTo}`,
			);
			finalFiles.push(fileTo);
		} catch (e: any) {
			ctx.log('error', `[normalize] не записать ${fileTo}: ${e?.message ?? String(e)}`);
		}
	}

	return { normalized: finalFiles };
});
