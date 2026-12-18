// Состояние окна эфира для Rust: `ready`, `error`, `info` (строка в журнал прогона).
// Первая ошибка завершает эфир; следующие не шлются — причина у сессии одна.
import { commands } from '@/Utils/specta';

let failed = false;

export function hasFailed(): boolean {
	return failed;
}

export function reportError(message: string): void {
	if (failed) return;
	failed = true;
	console.error('[STREAM_WIN]', message);
	void commands.streamWindowState('error', message).catch(() => {});
}

export function reportInfo(message: string): void {
	console.info('[STREAM_WIN]', message);
	void commands.streamWindowState('info', message).catch(() => {});
}

export async function reportReady(details: unknown): Promise<void> {
	const r = await commands.streamWindowState('ready', JSON.stringify(details));
	if (r.status === 'error') throw new Error(r.error);
}

/** Текст ошибки с местом, без `[object Object]`. */
export function describeError(e: unknown): string {
	if (e instanceof Error) return e.stack ? `${e.message}\n${e.stack}` : e.message;
	if (typeof e === 'string') return e;
	try {
		return JSON.stringify(e);
	} catch {
		return String(e);
	}
}

/** `error` / `unhandledrejection` окна → ошибка сессии (design Д4). */
export function installErrorTraps(): void {
	window.addEventListener('error', (ev) => {
		reportError(`ошибка в окне эфира: ${ev.message} (${ev.filename}:${ev.lineno})`);
	});
	window.addEventListener('unhandledrejection', (ev) => {
		reportError(`необработанный отказ в окне эфира: ${describeError(ev.reason)}`);
	});
}
