// autoPostVK 0.2 — исполнение v2, только машина.
// Публикует один входной файл через video.save → upload → wall.post, пишет _post,
// затем применяет afterPost. Аккаунт, HTTP, маски и файлы — ctx.machine; чистые
// afterPost/журнал — kit/posting.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/autoPostVK.mjs):
//   - description со связи приходит через params: пустая ПОДКЛЮЧЁННАЯ строка теперь
//     не даёт вернуться к напечатанному полю (0.1 в этом краею брал поле);
//   - ctx.log/ctx.progress вместо sendToMW: у статуса приставка `<infoText>: [autoPostVK]`;
//   - журнал/cooldown идут через kit поверх тех же машинных fs/invoke;
//   - временная папка шага создаётся и убирается хозяином v2.

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { joinPath } from '../../kit/utils/filePath';
import { isAbsolutePath, resolveAfterPost } from '../../kit/posting/afterPost';
import { appendRecord, machinePostLogIO, writeCooldown, type PostRecord } from '../../kit/posting/postLog';
import { videoCheck } from './_videoCheck';
import { publishVideo, VkApiError } from './_publisher';

const PLATFORM = 'vk';

function clearName(filename: string): string {
	return filename.replace(/\.[^.]+$/, '');
}

function vkErrorHint(code: number): string {
	switch (code) {
		case 5: return 'токен невалиден/протух — перелогинься / вставь свежий токен.';
		case 6: return 'слишком много запросов в секунду — увеличь интервал на Finder.';
		case 9: return 'flood control — слишком много однотипных постов подряд, увеличь интервал.';
		case 14: return 'VK требует капчу (частое для Kate Mobile при повторных заливах) — пости реже.';
		case 15: return 'доступ запрещён — проверь права аккаунта/scope.';
		case 17: return 'нужна валидация аккаунта (подтверждение в браузере).';
		case 29: return 'достигнут суточный лимит метода (rate limit reached) — пауза до завтра.';
		case 100: return 'неверный параметр запроса (invalid parameter).';
		case 200: return 'нет доступа к альбому/видео.';
		case 214: return 'постинг на стену запрещён: суточный лимит (50/сут), права или премодерация сообщества.';
		case 219: return 'рекламный пост недавно добавлен — подожди.';
		default: return '';
	}
}

function cooldownSecForCode(code: number): number {
	switch (code) {
		case 5: return 12 * 3600;
		case 6: return 5 * 60;
		case 9: return 60 * 60;
		case 14: return 60 * 60;
		case 29: return 6 * 3600;
		case 214: return 6 * 3600;
		default: return 0;
	}
}

function mask(ctx: MachineContext, name: string): string {
	return ctx.machine.masks.format({ string: name });
}

/** Судьба оригинала после успешной публикации; ошибка переноса не отменяет пост. */
async function applyAfterPost(file: string, raw: unknown, ctx: MachineContext): Promise<string[]> {
	const { fs } = ctx.machine;
	const plan = resolveAfterPost(raw);
	if (plan.reason) ctx.log('warn', `[autoPostVK] afterPost: ${plan.reason}`);
	if (plan.action === 'keep') return [file];

	if (plan.action === 'delete') {
		try {
			await fs.remove(file);
			ctx.log('info', `[autoPostVK] afterPost: оригинал удалён — ${baseName(file)}`);
			return [];
		} catch (e) {
			ctx.log('warn', `[autoPostVK] afterPost: не удалось удалить ${baseName(file)}: ${String(e)}`);
			return [file];
		}
	}

	let folder: string;
	try {
		folder = ctx.machine.masks.format({ string: plan.folder, file, strict: true });
	} catch (e) {
		ctx.log('warn', `[autoPostVK] afterPost: путь «${plan.folder}» не раскрылся (${String(e)}) — файл оставлен на месте`);
		return [file];
	}

	const projectPath = mask(ctx, '$projectPathGD');
	if (!isAbsolutePath(folder) && !projectPath) {
		ctx.log('warn', '[autoPostVK] afterPost: неизвестен путь проекта — файл оставлен на месте');
		return [file];
	}
	const dest = isAbsolutePath(folder) ? joinPath(folder, baseName(file)) : joinPath(projectPath, folder, baseName(file));
	try {
		await fs.move(file, dest, { overwrite: false });
		ctx.log('info', `[autoPostVK] afterPost: перенесён → ${dest}`);
		return [dest];
	} catch (e) {
		ctx.log('warn', `[autoPostVK] afterPost: не удалось перенести ${baseName(file)} → ${dest}: ${String(e)}`);
		return [file];
	}
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { http, accounts, invoke } = ctx.machine;
	const file = inputs.inputFile?.[0];
	if (!file) {
		ctx.log('error', '[autoPostVK] нет входного файла (inputFile)');
		return { posted: [] };
	}

	const descText = typeof params.description === 'string' ? params.description.trim() : '';
	const account = typeof params.account === 'string' ? params.account.trim() : '';
	const target = typeof params.target === 'string' ? params.target.trim() : 'Profile';
	const mainFolderName = mask(ctx, '$mainFolderName');
	const projectPathGD = mask(ctx, '$projectPathGD');
	const projectName = mask(ctx, '$projectName');

	if (!account) {
		ctx.log('error', '[autoPostVK] не выбран аккаунт');
		return { posted: [] };
	}

	const check = await videoCheck(file, 'video', ctx.machine);
	if (!check.ok) {
		ctx.log('error', `[autoPostVK] ${baseName(file)} не подходит: ${check.reason}`);
		return { posted: [] };
	}

	let token: string;
	try {
		token = await accounts.getToken(mainFolderName, PLATFORM, account);
	} catch (e) {
		ctx.log('error', '[autoPostVK] токен: ' + String(e));
		return { posted: [] };
	}

	let groupId: number | undefined;
	if (target && target !== 'Profile') {
		try {
			const groups = await invoke('vk_groups_get', { token });
			const group = (Array.isArray(groups) ? groups : []).find((x: any) => String(x.name) === target);
			if (!group) {
				ctx.log('error', `[autoPostVK] сообщество "${target}" не найдено среди админ-групп`);
				return { posted: [] };
			}
			groupId = Number(group.id);
		} catch (e) {
			ctx.log('error', '[autoPostVK] groups.get: ' + String(e));
			return { posted: [] };
		}
	}

	try {
		ctx.progress(`Постинг в VK: ${baseName(file)}…`);
		const res = await publishVideo(
			token,
			file,
			{ name: clearName(baseName(file)), description: descText, groupId, onLog: (msg) => ctx.log('info', `[autoPostVK] ${msg}`) },
			http,
		);

		const ts = Math.floor(Date.now() / 1000);
		const rec: PostRecord = {
			ts,
			publishedAt: ts,
			project: projectName,
			platform: PLATFORM,
			account,
			file: baseName(file),
			mode: 'video',
			ownerId: res.ownerId,
			videoId: res.videoId,
			postId: res.postId,
			permalink: res.permalink,
			status: 'published',
		};
		const postIO = machinePostLogIO(ctx.machine);
		if (projectPathGD) await appendRecord(projectPathGD, rec, postIO);
		ctx.log('info', `[autoPostVK] ✅ опубликовано: ${res.permalink}`);
		return { posted: await applyAfterPost(file, params.afterPost, ctx) };
	} catch (e) {
		const err = e as any;
		const step = err instanceof VkApiError ? ` на шаге ${err.method}` : '';
		ctx.log('error', `[autoPostVK] ❌ постинг${step}: ${String(err?.message ?? err)}`);
		if (err instanceof VkApiError) {
			const hint = vkErrorHint(err.code);
			if (hint) ctx.log('warn', `[autoPostVK] ↳ code ${err.code}: ${hint}`);
			if (err.captchaSid) ctx.log('warn', `[autoPostVK] ↳ captcha_sid=${err.captchaSid}`);
			const cd = cooldownSecForCode(err.code);
			if (cd > 0 && account && projectPathGD) {
				const until = Math.floor(Date.now() / 1000) + cd;
				await writeCooldown(projectPathGD, account, until, err.code, err.message, machinePostLogIO(ctx.machine)).catch(() => {});
				ctx.log('warn', `[autoPostVK] ⏳ пауза аккаунта «${account}» до ${new Date(until * 1000).toLocaleString()} (VK code ${err.code})`);
			}
		}
		throw err;
	}
});
