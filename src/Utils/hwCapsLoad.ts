// src/Utils/hwCapsLoad.ts
//
// Загрузчик пробы аппаратного ускорения: IPC-половина `hwaccel.ts`.
//
// Разделены намеренно. `hwaccel.ts` бандлится esbuild'ом внутрь каждого плагина через
// `ffmpegCaps.ts`, и тащить туда `@/bindings` с рантаймом Tauri нельзя. Здесь же —
// только приложение: и главное окно (раннер), и окно нод (панель настроек), у каждого
// свой JS-realm и свой экземпляр модуля, поэтому и загрузка своя.

import { commands } from '@/Utils/specta';
import { getHwCaps, setHwCaps, type HwCaps } from './hwaccel';

let inflight: Promise<HwCaps | null> | null = null;

/**
 * Возвращает возможности машины, загрузив их при первом обращении.
 *
 * Rust кеширует пробу по версии ffmpeg, так что повторные вызовы — чтение файла, а не
 * запуск ffmpeg. Здесь схлопываются только параллельные вызовы внутри одного окна:
 * панель настроек и старт прогона легко приходят одновременно.
 *
 * Ошибка не бросается наружу: «пробы нет» и «железа нет» для вызывающего кода одно и
 * то же — кодируем на CPU.
 */
export async function ensureHwCaps(force = false): Promise<HwCaps | null> {
	if (!force) {
		const have = getHwCaps();
		if (have) return have;
		if (inflight) return inflight;
	}

	inflight = (async () => {
		try {
			const r = await commands.ffmpegHwProbe(force);
			const caps = r.status === 'ok' ? r.data : null;
			if (r.status === 'error') console.warn('[hwCaps] проба вернула ошибку:', r.error);
			setHwCaps(caps);
			return caps;
		} catch (e) {
			console.warn('[hwCaps] проба не выполнилась:', e);
			setHwCaps(null);
			return null;
		} finally {
			inflight = null;
		}
	})();

	return inflight;
}
