// Общие правила плагинов внешних сервисов. Чистый kit-код без импорта src/;
// src/Utils/onlineService.ts реэкспортирует его для прежних плагинов и программы.

export interface AliveHttp {
	fetch(url: string, opts?: { headers?: [string, string][] }): Promise<{ status: number }>;
}

/** Сервис жив при любом HTTP-ответе ниже 500; сетевая ошибка и 5xx — недоступен. */
export async function ensureServiceAlive(http: AliveHttp, serviceName: string, url: string, headers: [string, string][] = []): Promise<void> {
	let status: number;
	try {
		status = (await http.fetch(url, { headers })).status;
	} catch (e: any) {
		throw new Error(`Сервис ${serviceName} недоступен (${url}): ${e?.message ?? String(e)}`);
	}
	if (status >= 500) throw new Error(`Сервис ${serviceName} не работает (${url}): HTTP ${status}`);
}

/** Текст финальной ошибки после исчерпания попыток — с причиной последней из них. */
export function attemptsExhaustedError(serviceName: string, attempts: number, lastError: unknown): Error {
	const reason = (lastError as any)?.message ?? String(lastError);
	return new Error(`${serviceName}: обработка не удалась после ${attempts} попыток — ${reason}`);
}
