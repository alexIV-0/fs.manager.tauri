// fileInfo 0.2 — исполнение (формат v2). Один и тот же run.js выполняют программа на
// машине и сервер сайта, поэтому здесь только SiteContext: без path, модулей программы
// и возможностей машины. Результаты для тех же входов — как у 0.1 (сверяет plugins:check).
//
// Отличие от 0.1, которое видно только при правленых настройках машины: вид файла
// (видео / картинка) определяется по словарю расширений по умолчанию (kit/utils/fileName),
// а не по словарю из настроек программы — словаря настроек нет у сайта.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName, fileKindByExt } from '../../kit/utils/fileName';
import { convertSecondsToTimecode } from '../../kit/utils/timecode';

// ── Разбор имени файла ──────────────────────────────────────────────────────

const removeEmoji = (str: string): string =>
	str
		.replace(/\p{Extended_Pictographic}/gu, '')
		.replace(/\s{2,}/g, ' ')
		.trim();

const textInSquare = (str: string): string =>
	(str.match(/\[([^\]]*)\]/g) ?? [])
		.map((m) => m.slice(1, -1).trim())
		.filter(Boolean)
		.join(' ');

const textInRound = (str: string): string =>
	(str.match(/\(([^)]*)\)/g) ?? [])
		.map((m) => m.slice(1, -1).trim())
		.filter(Boolean)
		.join(' ');

const withoutRound = (str: string): string =>
	str
		.replace(/\([^)]*\)/g, '')
		.replace(/\s{2,}/g, ' ')
		.trim();

const withoutSquare = (str: string): string =>
	str
		.replace(/\[[^\]]*\]/g, '')
		.replace(/\s{2,}/g, ' ')
		.trim();

const withoutBoth = (str: string): string =>
	str
		.replace(/\([^)]*\)/g, '')
		.replace(/\[[^\]]*\]/g, '')
		.replace(/\s{2,}/g, ' ')
		.trim();

const frameFormat = (w: number, h: number): string => (w > h ? 'horizontal' : h > w ? 'vertical' : 'square');

// ── Исполнение ──────────────────────────────────────────────────────────────

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const extractType = typeof params.extract === 'string' ? params.extract : 'frameFormat';
	const done = (text: string) => ({ text: [text] });

	const input = inputs.inputFile?.[0];
	if (input === undefined) return done('');

	const ext = extName(input);
	const isPlainString = ext === '' && !input.includes('/') && !input.includes('\\');
	const fileType = isPlainString ? 'string' : fileKindByExt(input);

	const cleanName = removeEmoji(isPlainString ? input : baseName(input, ext));

	let result = '';
	switch (extractType) {
		case 'text in []':
			result = textInSquare(cleanName);
			break;
		case 'text in ()':
			result = textInRound(cleanName);
			break;
		case 'text without ()':
			result = withoutRound(cleanName);
			break;
		case 'text without []':
			result = withoutSquare(cleanName);
			break;
		case 'text without ()[]':
			result = withoutBoth(cleanName);
			break;

		case 'frameFormat':
		case 'width':
		case 'height': {
			if (!['video', 'image'].includes(fileType)) return done('');
			// Стороны кадра — с учётом поворота (так их видят фильтры следующих нод).
			const info = await ctx.ffmpeg.probe(input);
			if (extractType === 'frameFormat') result = frameFormat(info.width, info.height);
			else if (extractType === 'width') result = String(info.width);
			else result = String(info.height);
			break;
		}

		case 'duration In Seconds':
		case 'duration in Timecode':
		case 'frame Rate': {
			if (fileType !== 'video') return done('');
			const info = await ctx.ffmpeg.probe(input);
			if (extractType === 'duration In Seconds') result = String(info.durationSec);
			// Таймкод — в кадрах по `fps || 25`, как всегда было у этой ноды: поле видно
			// пользователю, формат не меняем.
			else if (extractType === 'duration in Timecode') result = convertSecondsToTimecode(info.durationSec, info.fps || 25);
			else result = String(info.fps);
			break;
		}

		default:
			return done('');
	}

	ctx.log('info', `fileInfo [${extractType}] → "${result}"`);
	return done(result);
});
