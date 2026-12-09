// src/Utils/hwaccel.ts — состояние пробы в realm приложения + совместимые экспорты.
// Чистый выбор энкодера и аргументы переехали в kit/media/hwEncode.ts: плагин v2 получает
// hwCaps через ctx и не должен бандлить эту переменную caps или загрузчик пробы.

import type { HwCaps, HwEncoder } from '@/bindings';

export type { HwCaps, HwEncoder };
export { buildHwEncodeArgs, HW_DEFAULT_BITRATE_MBPS, hwEncodeAvailable, pickHwEncoder } from '../../kit/media/hwEncode';
export type { HwQualityInput } from '../../kit/media/hwEncode';

let caps: HwCaps | null = null;

/** Кладёт результат пробы. Зовёт приложение (`startProcessing`, окно настроек ноды). */
export function setHwCaps(next: HwCaps | null): void {
	caps = next;
}

/** Возможности машины или null; processItem передаёт их плагину через ctx.hwCaps. */
export function getHwCaps(): HwCaps | null {
	return caps;
}
