// tgSend 0.2 — исполнение v2, только машина. Каждый вход отправляется во все цели;
// первая цель получает multipart-файл, остальные — file_id. Метод выбирает _send.ts
// по расширению, для видео учитывается sendAs. Резолвер меток — kit/posting/telegramTargets.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/tgSend.mjs):
//   - ctx.log/ctx.progress вместо sendToMW: статус получает `<infoText>: [tgSend]`;
//   - временная папка шага создаётся и убирается хозяином v2, хотя нода в неё не пишет.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { resolveTgTargets } from '../../kit/posting/telegramTargets';
import { sendFileToTargets, type SendAs, type SendTarget } from './_send';

const PLATFORM = 'telegram';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { http, accounts, telegram } = ctx.machine;
	const inputFiles = inputs.inputFile ?? [];
	if (inputFiles.length === 0) return { sent: [] };

	const accountName = typeof params.account === 'string' ? params.account : '';
	const mainFolderName = ctx.machine.masks.format({ string: '$mainFolderName' });
	const caption = (inputs.caption?.[0] ?? '').trim();
	const sendAs: SendAs = params.sendAs === 'Document' ? 'document' : 'video';
	const channels = Array.isArray(params.channels) ? params.channels.filter((v): v is string => typeof v === 'string' && Boolean(v)) : [];

	if (!accountName) {
		ctx.log('error', '[tgSend] не выбран бот');
		return { sent: [] };
	}
	if (channels.length === 0) {
		ctx.log('error', '[tgSend] не выбран канал/чат/тема');
		return { sent: [] };
	}

	let token: string;
	try {
		token = await accounts.getToken(mainFolderName, PLATFORM, accountName);
	} catch (e) {
		ctx.log('error', '[tgSend] токен: ' + String(e));
		return { sent: [] };
	}

	let targets: SendTarget[] = channels.map((chatId) => ({ chatId }));
	try {
		targets = resolveTgTargets(await accounts.list(mainFolderName, PLATFORM), accountName, channels);
	} catch (e) {
		ctx.log('warn', '[tgSend] каталог: ' + String(e));
	}

	const sent: string[] = [];
	for (const file of inputFiles) {
		ctx.signal.throwIfAborted();
		ctx.progress(`Отправка в Telegram: ${baseName(file)}…`);
		const baseUrl = await telegram.baseUrl();
		const results = await sendFileToTargets(
			token,
			file,
			{ caption, sendAs, targets, baseUrl, onStatus: (text) => ctx.progress(text) },
			http,
		);

		const ok = results.filter((result) => result.ok).length;
		for (const failed of results.filter((result) => !result.ok)) {
			ctx.log('error', `[tgSend] цель ${failed.chatId} упала: ${failed.error}`);
		}
		if (ok > 0) {
			const links = results.filter((result) => result.ok).map((result) => result.permalink).join(', ');
			ctx.log('info', `[tgSend] ✅ ${baseName(file)} → ${ok}/${results.length}: ${links}`);
			sent.push(file);
		} else {
			ctx.log('error', `[tgSend] не отправлено: ${baseName(file)}`);
		}
	}

	return { sent };
});
