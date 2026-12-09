// Общие настройки addTitle 0.2: upgrade, run, graph и минимальное окно.
// Сам ASS-движок не копируется: он живёт в kit/media/titleAss и общий с программой.

import { normalizeTitleSettings, type TitleSettings } from '../../kit/media/titleAss';

function object(value: unknown): Record<string, unknown> | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * Значение поля 0.2 для upgrade. Пустое, битое или не-объект → {}, как у остальных окон v2.
 * Нормализация здесь намеренно не выполняется: она остаётся общей с run и прежним TitleEdit.
 */
export function titleSettingsObject(raw: unknown): Record<string, unknown> {
	let value = raw;
	if (typeof value === 'string') {
		if (!value) return {};
		try {
			value = JSON.parse(value);
		} catch {
			return {};
		}
	}
	return object(value) ?? {};
}

/**
 * Прочитать настройки рендера с прежними ошибками 0.1.
 *
 * Пустой объект — декларативное умолчание нового window-поля, а не настройки пользователя;
 * он соответствует пустой JSON-строке 0.1 и получает ту же ошибку «не заданы». Непустое
 * значение проходит тот же normalizeTitleSettings, включая его ошибки на битой структуре.
 */
export function readTitleSettings(raw: unknown): TitleSettings | null {
	if (!raw || (object(raw) && Object.keys(raw as Record<string, unknown>).length === 0)) return null;
	try {
		const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
		return normalizeTitleSettings(value as TitleSettings);
	} catch (e) {
		throw new Error(`[addTitle] Настройки титров не разбираются: ${e}`);
	}
}
