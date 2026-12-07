// autoPostTG 0.2 — исполнение v2, только машина.
// За вызов: гейт расписания и дедуп → первый подходящий файл (≤50 МБ, есть видео) →
// пост во все каналы (одна multipart-загрузка, затем file_id) → записи в _post → файл на выход.
// Проект и главная папка берутся из сервиса масок ctx.machine.masks: он уже связан с
// description этого шага. Журнал и резолвер каналов — общие kit/posting/*.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/autoPostTG.mjs):
//   - журнал вызывается через kit поверх тех же ctx.machine.fs/invoke; API программы
//     остаётся на прежнем адаптере src/PROCESSING/autoPost/postLog.ts;
//   - ctx.log вместо sendToMW('log'), ctx.progress вместо ручной строки статуса: у 0.2
//     к статусу добавляется `<infoText>: [autoPostTG]`;
//   - временная папка шага создаётся и убирается хозяином v2, хотя нода сама в неё не пишет.

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { resolveTgTargets } from '../../kit/posting/telegramTargets';
import {
	lastPublishedAt,
	machinePostLogIO,
	postedFileSet,
	readAllRecords,
	type PostRecord,
} from '../../kit/posting/postLog';
import { videoCheck } from './_videoCheck';
import { publishToChannels, type PostTarget, type SendAs } from './_publisher';

const PLATFORM = 'telegram';
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dayAllowed(now: Date, days: unknown): boolean {
	const list = Array.isArray(days) ? days.filter((v): v is string => typeof v === 'string') : [];
	if (list.length === 0) return true;
	return list.includes(DAY_LABELS[now.getDay()]);
}

function windowAllowed(now: Date, win: unknown): boolean {
	if (!Array.isArray(win) || win.length < 2) return true;
	const start = Number(win[0]);
	const end = Number(win[1]);
	if (!(end > start)) return true;
	const cur = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
	return cur >= start && cur < end;
}

async function sortByOrder(files: string[], order: string, fs: MachineContext['machine']['fs']): Promise<string[]> {
	const arr = [...files];
	if (order === 'by Name') return arr.sort((a, b) => baseName(a).toLowerCase().localeCompare(baseName(b).toLowerCase()));
	if (order === 'Random') {
		for (let i = arr.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[arr[i], arr[j]] = [arr[j], arr[i]];
		}
		return arr;
	}
	const mtimes = await Promise.all(
		arr.map(async (file) => {
			try {
				return (await fs.stat(file)).mtimeMs;
			} catch {
				return 0;
			}
		}),
	);
	return arr.map((file, i) => ({ file, mtime: mtimes[i] })).sort((a, b) => a.mtime - b.mtime).map((x) => x.file);
}

function mask(ctx: MachineContext, name: string): string {
	return ctx.machine.masks.format({ string: name });
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, http, accounts, telegram } = ctx.machine;
	const inputFiles = inputs.inputFile ?? [];
	if (inputFiles.length === 0) return { posted: [] };

	const accountName = typeof params.account === 'string' ? params.account : '';
	const projectPathGD = mask(ctx, '$projectPathGD');
	const mainFolderName = mask(ctx, '$mainFolderName');
	const projectName = mask(ctx, '$projectName');
	const caption = (inputs.caption?.[0] ?? '').trim();
	const sendAs: SendAs = params.sendAs === 'Document' ? 'document' : 'video';
	const channels = Array.isArray(params.channels) ? params.channels.filter((v): v is string => typeof v === 'string' && Boolean(v)) : [];

	if (!accountName) {
		ctx.log('error', '[autoPostTG] не выбран бот');
		return { posted: [] };
	}
	if (channels.length === 0) {
		ctx.log('error', '[autoPostTG] не выбран ни один канал');
		return { posted: [] };
	}

	let token: string;
	try {
		token = await accounts.getToken(mainFolderName, PLATFORM, accountName);
	} catch (e) {
		ctx.log('error', '[autoPostTG] токен: ' + String(e));
		return { posted: [] };
	}

	const postIO = machinePostLogIO(ctx.machine);
	const records = await readAllRecords(projectPathGD, postIO);
	const order = typeof params.order === 'string' ? params.order : 'by Time';
	const now = new Date();
	if (!dayAllowed(now, params.daysOfWeek)) {
		ctx.log('info', '[autoPostTG] сегодня не постим (день недели)');
		return { posted: [] };
	}
	if (!windowAllowed(now, params.window)) {
		ctx.log('info', '[autoPostTG] сейчас вне окна постинга');
		return { posted: [] };
	}
	const intervalSec = typeof params.interval === 'number' ? params.interval : Number(params.interval) || 0;
	const last = lastPublishedAt(records, PLATFORM, accountName);
	if (last && Date.now() / 1000 - last < intervalSec) {
		ctx.log('info', '[autoPostTG] интервал ещё не истёк — пропускаю');
		return { posted: [] };
	}

	const posted = postedFileSet(records, PLATFORM);
	let candidates = inputFiles.filter((file) => !posted.has(baseName(file)));
	candidates = await sortByOrder(candidates, order, fs);
	if (candidates.length === 0) {
		ctx.log('info', '[autoPostTG] все файлы уже запощены');
		return { posted: [] };
	}

	let targets: PostTarget[] = channels.map((chatId) => ({ chatId }));
	try {
		targets = resolveTgTargets(await accounts.list(mainFolderName, PLATFORM), accountName, channels);
	} catch (e) {
		ctx.log('warn', '[autoPostTG] не удалось прочитать каталог: ' + String(e));
	}

	for (const file of candidates) {
		ctx.signal.throwIfAborted();
		const check = await videoCheck(file, ctx.machine);
		if (!check.ok) {
			ctx.log('warn', `[autoPostTG] ${baseName(file)} не подходит: ${check.reason} — пропускаю`);
			continue;
		}

		ctx.progress(`Постинг в Telegram: ${baseName(file)}…`);
		const baseUrl = await telegram.baseUrl();
		const results = await publishToChannels(
			token,
			file,
			{ caption, targets, sendAs, baseUrl, onStatus: (text) => ctx.progress(text) },
			http,
		);

		const ts = Math.floor(Date.now() / 1000);
		for (const result of results) {
			const rec: PostRecord = {
				ts,
				publishedAt: ts,
				project: projectName,
				platform: PLATFORM,
				account: accountName,
				file: baseName(file),
				mode: sendAs,
				chatId: result.chatId,
				channel: result.channel,
				messageId: result.messageId,
				permalink: result.permalink,
				status: result.ok ? 'published' : 'failed',
				error: result.error,
			};
			await ctx.machine.postLog({ ...rec, projectPath: projectPathGD });
		}

		const okCount = results.filter((result) => result.ok).length;
		for (const failed of results.filter((result) => !result.ok)) {
			ctx.log('error', `[autoPostTG] канал ${failed.chatId} упал: ${failed.error}`);
		}
		if (okCount === 0) {
			ctx.log('error', `[autoPostTG] ни один канал не принял ${baseName(file)}`);
			return { posted: [] };
		}

		const links = results.filter((result) => result.ok).map((result) => result.permalink).join(', ');
		ctx.log('info', `[autoPostTG] ✅ опубликовано в ${okCount}/${results.length} каналов: ${links}`);
		return { posted: [file] };
	}

	ctx.log('info', '[autoPostTG] нет подходящих файлов для постинга');
	return { posted: [] };
});
