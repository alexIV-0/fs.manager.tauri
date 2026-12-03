// Резолв «читаемая метка → адрес в Telegram» по каталогу бота.
// Общий чистый код программы и плагинов v2 autoPostTG/tgSend. Порядок предпочтений
// (@username важнее числового id) и трактовка незнакомой метки как сырого chat_id
// остаются прежними: расхождение здесь означало бы пост не в тот канал.

/** Нужная часть каталога аккаунтов программы; секретов здесь нет. */
export interface TgAccountInfo {
	name: string;
	channels?: Array<{
		id?: number | string;
		username?: string;
		title?: string;
		topics?: Array<{ name?: string; threadId?: number }>;
	}>;
}

/** Адрес доставки: канал/чат, опционально тема форум-группы. */
export interface TgTarget {
	chatId: string;
	threadId?: number | null;
}

/**
 * Переводит метки, выбранные в ноде, в адреса Bot API.
 * Метка, которой нет в каталоге, возвращается как есть: ручной ввод `@username` /
 * `-100…` и канал со сменившимся title продолжают работать.
 */
export function resolveTgTargets(accountsList: TgAccountInfo[], accountName: string, labels: string[]): TgTarget[] {
	const acc = (Array.isArray(accountsList) ? accountsList : []).find((a) => a?.name === accountName);
	const catalog = Array.isArray(acc?.channels) ? acc.channels : [];

	const byLabel = new Map<string, TgTarget>();
	for (const c of catalog) {
		// `@username` предпочтительнее числового id: он стабилен и читаем в логах.
		const chatId = c?.username ? `@${c.username}` : c?.id != null ? String(c.id) : '';
		if (!chatId) continue;

		const label = c?.title || (c?.username ? `@${c.username}` : String(c?.id ?? ''));
		if (label) byLabel.set(label, { chatId, threadId: null });

		// Темы форум-группы адресуются тем же chatId плюс threadId.
		for (const t of Array.isArray(c?.topics) ? c.topics : []) {
			const topicLabel = t?.name || (t?.threadId != null ? `Topic #${t.threadId}` : '');
			if (topicLabel && t?.threadId != null) byLabel.set(topicLabel, { chatId, threadId: Number(t.threadId) });
		}
	}

	return labels.map((label) => byLabel.get(label) ?? { chatId: label });
}
