// autoPostYT 0.2 — исполнение v2, только машина. Access token обновляет и upload/
// thumbnail выполняет существующий Rust-шов через ctx.machine.invoke; журнал — kit/posting.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/autoPostYT.mjs):
//   - пустая ПОДКЛЮЧЁННАЯ строка title/description/tags/thumbnail перекрывает поле;
//     0.1 в этом краею возвращался к напечатанному значению;
//   - thumbnail — выбор пути со связью image; относительный ручной путь хозяин v2
//     разворачивает от папки проекта, 0.1 передавал его как есть;
//   - ctx.log/ctx.progress вместо sendToMW: статус получает `<infoText>: [autoPostYT]`;
//   - временная папка шага создаётся и убирается хозяином v2.

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';
import { appendRecord, machinePostLogIO, writeCooldown, type PostRecord } from '../../kit/posting/postLog';

const PLATFORM = 'youtube';

function clearName(filename: string): string {
	return filename.replace(/\.[^.]+$/, '');
}

function parseCategoryId(value: unknown): string {
	const match = String(value ?? '').match(/^\s*(\d+)/);
	return match ? match[1] : '22';
}

function mask(ctx: MachineContext, name: string, file?: string): string {
	return ctx.machine.masks.format({ string: name, ...(file ? { file } : {}) });
}

/** Текст поля/связи уже выбран хозяином; здесь раскрываются маски по файлу. */
function resolveText(value: unknown, ctx: MachineContext, file: string): string {
	const raw = typeof value === 'string' ? value.trim() : '';
	return raw ? mask(ctx, raw, file) : '';
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { invoke } = ctx.machine;
	const file = inputs.inputFile?.[0];
	if (!file) {
		ctx.log('error', '[autoPostYT] нет входного файла (inputFile)');
		return { posted: [] };
	}

	const account = typeof params.account === 'string' ? params.account.trim() : '';
	const mainFolderName = mask(ctx, '$mainFolderName');
	const projectPathGD = mask(ctx, '$projectPathGD');
	const projectName = mask(ctx, '$projectName');
	if (!account) {
		ctx.log('error', '[autoPostYT] не выбран канал (account)');
		return { posted: [] };
	}

	let title = resolveText(params.title, ctx, file) || clearName(baseName(file));
	title = title.slice(0, 100);
	const description = resolveText(params.description, ctx, file).slice(0, 5000);
	const tagsText = resolveText(params.tags, ctx, file);
	const tags = tagsText ? tagsText.split(',').map((tag) => tag.trim()).filter(Boolean) : [];
	const categoryId = parseCategoryId(params.categoryId);
	const madeForKids = params.madeForKids === true;

	let accessToken: string;
	try {
		accessToken = await invoke('youtube_get_access_token', { mainFolderName, name: account });
	} catch (e) {
		ctx.log('error', '[autoPostYT] токен: ' + String(e));
		return { posted: [] };
	}

	try {
		ctx.progress(`Постинг на YouTube: ${baseName(file)}…`);
		const res: any = await invoke('youtube_upload_video', {
			accessToken,
			filePath: file,
			meta: { title, description, tags, categoryId, privacyStatus: 'public', madeForKids },
		});

		const thumbnail = typeof params.thumbnail === 'string' ? params.thumbnail.trim() : '';
		if (thumbnail && res?.videoId) {
			try {
				await invoke('youtube_set_thumbnail', { accessToken, videoId: res.videoId, imagePath: thumbnail });
				ctx.log('info', '[autoPostYT] обложка установлена');
			} catch (e) {
				ctx.log('warn', `[autoPostYT] обложка не поставилась (нужен канал с подтв. телефоном?): ${String(e)}`);
			}
		}

		const ts = Math.floor(Date.now() / 1000);
		const rec: PostRecord = {
			ts,
			publishedAt: ts,
			project: projectName,
			platform: PLATFORM,
			account,
			file: baseName(file),
			mode: 'video',
			videoId: res?.videoId,
			permalink: res?.url ?? '',
			status: 'published',
		};
		if (projectPathGD) await appendRecord(projectPathGD, rec, machinePostLogIO(ctx.machine));
		ctx.log('info', `[autoPostYT] ✅ опубликовано: ${res?.url}`);
		return { posted: [file] };
	} catch (e) {
		const msg = String((e as any)?.message ?? e);
		ctx.log('error', `[autoPostYT] ❌ постинг: ${msg}`);
		if (/quota|exceeded|rate|429|403/i.test(msg) && account && projectPathGD) {
			const until = Math.floor(Date.now() / 1000) + 6 * 3600;
			await writeCooldown(projectPathGD, account, until, 429, msg, machinePostLogIO(ctx.machine)).catch(() => {});
			ctx.log('warn', `[autoPostYT] ⏳ пауза канала «${account}» до ${new Date(until * 1000).toLocaleString()} (лимит API)`);
		}
		throw e;
	}
});
