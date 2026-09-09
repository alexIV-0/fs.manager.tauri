// autoPostVK — нода Poster (постинг видео в VK). Настоящий плагин, исполняется через processItem.
//
// Вход: inputFile (видео) — от ноды-источника Finder по графу.
// Вход: description (textedit+isInput) — текст поста; СВЯЗЬ главнее напечатанного поля.
// Конфиг: account (VK-аккаунт), target (Profile | сообщество #vkGroups).
// Выход: inputFile (запощенный файл) → дальше в copyFile/любую ноду.
//
// Конфиг: afterPost — судьба ОРИГИНАЛА после успешной публикации (оставить / удалить /
// перенести по пути от корня проекта). Живёт здесь, а не у Finder'а: решение принимается
// по итогу публикации, а Finder к тому моменту своё дело сделал.
//
// Выбор файла/папка/интервал/расписание — НЕ здесь, а в ноде Finder + драйвере
// постинга. Здесь только публикация одного полученного файла.

import path from 'path';
import type { PluginContext } from '../../src/PluginAPI/host';
import { videoCheck } from './_videoCheck';
import { publishVideo, VkApiError } from './_publisher';
import { appendRecord, writeCooldown } from '../../src/PROCESSING/autoPost/postLog';
import { resolveAfterPost, isAbsolutePath } from '../../src/PROCESSING/autoPost/afterPost';
import { formatNameByPattern } from '../../src/Utils/formatNameByPattern';
import type { PostRecord } from '../../src/PROCESSING/autoPost/types';


const PLATFORM = 'vk';

function toArr(v: any): string[] {
	if (Array.isArray(v)) return v.filter(Boolean).map(String);
	return v ? [String(v)] : [];
}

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

// Пауза аккаунта (сек) после жёсткой ошибки VK — чтобы не долбить API и не поймать бан токена.
// 0 = ошибка транзиентная/логическая, паузу не ставим.
function cooldownSecForCode(code: number): number {
	switch (code) {
		case 5: return 12 * 3600; // токен невалиден — до ручного перелогина
		case 6: return 5 * 60; // too many/s
		case 9: return 60 * 60; // flood control
		case 14: return 60 * 60; // captcha
		case 29: return 6 * 3600; // суточный лимит метода
		case 214: return 6 * 3600; // суточный лимит постов (50/сут)
		default: return 0;
	}
}

/**
 * Судьба оригинала после успешной публикации. Возвращает то, что нода отдаёт НА ВЫХОД:
 * путь файла там, где он теперь лежит (или пусто, если удалён).
 *
 * Ошибку переноса НЕ роняем в исключение: пост уже ушёл, площадка его приняла, запись в
 * `_post`-лог сделана. Уронить шаг тут значило бы пометить успешную публикацию ошибкой —
 * и драйвер попробовал бы запостить тот же файл снова. Поэтому жалуемся в лог и оставляем
 * файл на месте: дедуп по логу не даст запостить его второй раз.
 */
async function applyAfterPost(file: string, _item: any, _description: any, ctx: PluginContext): Promise<string[]> {
	const { fs, sendToMW } = ctx;
	const plan = resolveAfterPost(_item?.afterPost);

	// «Перенести» выродилось в «оставить» (путь неполный/слишком высокий) — сказать вслух:
	// молча оставленный файл выглядит как несработавшая настройка.
	if (plan.reason) sendToMW('log', { level: 'warn', text: `[autoPostVK] afterPost: ${plan.reason}` });

	if (plan.action === 'keep') return [file];

	if (plan.action === 'delete') {
		try {
			// `fs.remove` убирает облачный исходник И из каталога: иначе он остался бы
			// «только онлайн» и вернулся бы в работу при первой же гидрации.
			await fs.remove(file);
			sendToMW('log', { level: 'info', text: `[autoPostVK] afterPost: оригинал удалён — ${path.basename(file)}` });
			// Файла больше нет: отдавать его дальше по графу нечего. Пустой выход —
			// законный (шаг успешен), downstream просто не получит чего копировать.
			return [];
		} catch (e) {
			sendToMW('log', { level: 'warn', text: `[autoPostVK] afterPost: не удалось удалить ${path.basename(file)}: ${String(e)}` });
			return [file];
		}
	}

	// ── move ────────────────────────────────────────────────────────────────
	// Маски раскрываем ПОСЛЕ разбора структуры пути: сегменты задаёт человек чипами,
	// и маска, развернувшаяся в «../», не должна тайком уводить файл выше разрешённого.
	// strict — чтобы нераскрытый токен не стал настоящей папкой `$footage`.
	let folder: string;
	try {
		folder = formatNameByPattern({ string: plan.folder, description: _description, file, strict: true });
	} catch (e) {
		sendToMW('log', { level: 'warn', text: `[autoPostVK] afterPost: путь «${plan.folder}» не раскрылся (${String(e)}) — файл оставлен на месте` });
		return [file];
	}

	const projectPath: string = _description?.projectPathGD ?? '';
	if (!isAbsolutePath(folder) && !projectPath) {
		sendToMW('log', { level: 'warn', text: '[autoPostVK] afterPost: неизвестен путь проекта — файл оставлен на месте' });
		return [file];
	}

	// Имя файла НЕ меняем: это перенос, а не переименование. Папку создаст `move_item`
	// (он делает create_dir_all для родителя назначения).
	const dest = isAbsolutePath(folder)
		? path.join(folder, path.basename(file))
		: path.join(projectPath, folder, path.basename(file));

	try {
		await fs.move(file, dest, { overwrite: false });
		sendToMW('log', { level: 'info', text: `[autoPostVK] afterPost: перенесён → ${dest}` });
		return [dest]; // на выход отдаём НОВЫЙ путь, иначе downstream ищет файл там, где его уже нет
	} catch (e) {
		sendToMW('log', { level: 'warn', text: `[autoPostVK] afterPost: не удалось перенести ${path.basename(file)} → ${dest}: ${String(e)}` });
		return [file];
	}
}

export async function autoPostVKFunc(_item: any, _description: any, ctx: PluginContext): Promise<string[]> {
	const { fs, http, sendToMW, accounts, invoke } = ctx;
	const file = toArr(_item?.import?.inputFile)[0];
	if (!file) {
		sendToMW('log', { level: 'error', text: '[autoPostVK] нет входного файла (inputFile)' });
		return [];
	}

	// Описание: связь (import.description) главнее напечатанного поля (_item.description).
	const linked = toArr(_item?.import?.description)[0];
	const descText = ((linked ?? '').trim() || String(_item?.description ?? '').trim());

	const account: string = String(_item?.account ?? '').trim();
	const target: string = String(_item?.target ?? 'Profile').trim();
	const mainFolderName: string = _description?.mainFolderName;
	const projectPathGD: string = _description?.projectPathGD;

	if (!account) {
		sendToMW('log', { level: 'error', text: '[autoPostVK] не выбран аккаунт' });
		return [];
	}

	// Проверка пригодности (мягкая для video: есть видеопоток, ≤2 ГБ).
	const check = await videoCheck(file, 'video', ctx);
	if (!check.ok) {
		sendToMW('log', { level: 'error', text: `[autoPostVK] ${path.basename(file)} не подходит: ${check.reason}` });
		return [];
	}

	let token: string;
	try {
		token = await accounts.getToken(mainFolderName, PLATFORM, account);
	} catch (e) {
		sendToMW('log', { level: 'error', text: '[autoPostVK] токен: ' + String(e) });
		return [];
	}

	// target → groupId (Profile = своя стена).
	let groupId: number | undefined;
	if (target && target !== 'Profile') {
		try {
			const groups = await invoke('vk_groups_get', { token });
			const g = (Array.isArray(groups) ? groups : []).find((x: any) => String(x.name) === target);
			if (!g) {
				sendToMW('log', { level: 'error', text: `[autoPostVK] сообщество "${target}" не найдено среди админ-групп` });
				return [];
			}
			groupId = Number(g.id);
		} catch (e) {
			sendToMW('log', { level: 'error', text: '[autoPostVK] groups.get: ' + String(e) });
			return [];
		}
	}

	try {
		sendToMW('statusbar', { text: `Постинг в VK: ${path.basename(file)}…` });
		const res = await publishVideo(token, file, {
			name: clearName(path.basename(file)),
			description: descText,
			groupId,
			onLog: (msg) => sendToMW('log', { level: 'info', text: `[autoPostVK] ${msg}` }),
		}, http);

		// Запись в _post-лог (дедуп + тайминг интервала драйвера).
		const ts = Math.floor(Date.now() / 1000);
		const rec: PostRecord = {
			ts,
			publishedAt: ts,
			project: _description?.projectName,
			platform: PLATFORM,
			account,
			file: path.basename(file),
			mode: 'video',
			ownerId: res.ownerId,
			videoId: res.videoId,
			postId: res.postId,
			permalink: res.permalink,
			status: 'published',
		};
		if (projectPathGD) await appendRecord(projectPathGD, rec);

		sendToMW('log', { level: 'info', text: `[autoPostVK] ✅ опубликовано: ${res.permalink}` });

		// Судьба оригинала — только ПОСЛЕ записи в `_post`-лог: сначала факт публикации
		// должен быть зафиксирован, иначе упавший между делом процесс оставил бы файл
		// перенесённым (или удалённым) без следа о том, что он уже запощен.
		return applyAfterPost(file, _item, _description, ctx);
	} catch (e) {
		const err = e as any;
		const step = err instanceof VkApiError ? ` на шаге ${err.method}` : '';
		sendToMW('log', { level: 'error', text: `[autoPostVK] ❌ постинг${step}: ${String(err?.message ?? err)}` });
		if (err instanceof VkApiError) {
			const hint = vkErrorHint(err.code);
			if (hint) sendToMW('log', { level: 'warn', text: `[autoPostVK] ↳ code ${err.code}: ${hint}` });
			if (err.captchaSid) sendToMW('log', { level: 'warn', text: `[autoPostVK] ↳ captcha_sid=${err.captchaSid}` });

			// Жёсткий лимит/капча/флуд → ставим паузу аккаунта (драйвер её уважает), чтобы не
			// долбить VK и не поймать бан токена. Транзиентные ошибки cooldown не ставят.
			const cd = cooldownSecForCode(err.code);
			if (cd > 0 && account && projectPathGD) {
				const until = Math.floor(Date.now() / 1000) + cd;
				await writeCooldown(projectPathGD, account, until, err.code, err.message).catch(() => {});
				sendToMW('log', {
					level: 'warn',
					text: `[autoPostVK] ⏳ пауза аккаунта «${account}» до ${new Date(until * 1000).toLocaleString()} (VK code ${err.code})`,
				});
			}
		}
		throw err; // пробрасываем → processItem пометит шаг как error, исходник не удалится
	}
}
