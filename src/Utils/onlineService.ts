// Общие правила для плагинов, которые отдают работу внешнему сервису (ComfyUI, ai-video-parse,
// video-transformer и т.п.).
//
// ── Зачем
//
// Сервис может быть просто выключен. Раньше плагин тратил три попытки на загрузку файла,
// а потом возвращал пустой результат — нода считалась «done», и ошибку ловил уже СЛЕДУЮЩИЙ
// шаг («Invalid directory» у getFileFromFolder). На сайте виновата оказывалась не та нода.
//
// Правило: и «сервис не отвечает», и «исчерпаны попытки» — это ошибка ЭТОЙ ноды, т.е. throw
// с настоящей причиной в тексте. Раннер сам отправит её на сайт как ошибку шага.

import type { PluginContext } from '../PluginAPI/host';

/**
 * Проверка перед началом работы: сервис вообще отвечает.
 *
 * Живым считаем любой HTTP-ответ ниже 500 — даже 404/401 на корне значит, что сервер поднят
 * и запросы принимает (у большинства этих API на `/` ничего нет). 5xx — это обычно прокси
 * перед выключенным бэкендом (502/503/504), а сетевая ошибка — сервер недоступен вовсе.
 */
export async function ensureServiceAlive(
	http: PluginContext['http'],
	serviceName: string,
	url: string,
	headers: [string, string][] = [],
): Promise<void> {
	let status: number;
	try {
		status = (await http.fetch(url, { headers })).status;
	} catch (e: any) {
		throw new Error(`Сервис ${serviceName} недоступен (${url}): ${e?.message ?? String(e)}`);
	}
	if (status >= 500) {
		throw new Error(`Сервис ${serviceName} не работает (${url}): HTTP ${status}`);
	}
}

/** Текст финальной ошибки после исчерпания попыток — с причиной последней из них. */
export function attemptsExhaustedError(serviceName: string, attempts: number, lastError: unknown): Error {
	const reason = (lastError as any)?.message ?? String(lastError);
	return new Error(`${serviceName}: обработка не удалась после ${attempts} попыток — ${reason}`);
}
