// Интервалы свечей в общих обозначениях (design Р5): источник переводит их в свои коды и
// предлагает только те, что умеет. Набор — как у бирж (2026-12-17, доработка после проверки
// владельцем): секунды, минуты, часы, сутки, неделя, месяц.

const S = 1_000;
const M = 60_000;
const H = 3_600_000;
const D = 86_400_000;

/** Длина интервала, мс. Месяц — 30 суток: только для оценки числа свечей и шага подписей. */
const INTERVAL_MS: Readonly<Record<string, number>> = {
	'1s': S,
	'5s': 5 * S,
	'10s': 10 * S,
	'15s': 15 * S,
	'30s': 30 * S,
	'1m': M,
	'3m': 3 * M,
	'5m': 5 * M,
	'15m': 15 * M,
	'30m': 30 * M,
	'1h': H,
	'2h': 2 * H,
	'4h': 4 * H,
	'6h': 6 * H,
	'8h': 8 * H,
	'12h': 12 * H,
	'1d': D,
	'3d': 3 * D,
	'1w': 7 * D,
	'1M': 30 * D,
};

/** Все общие обозначения по возрастанию. */
export const INTERVALS: readonly string[] = Object.keys(INTERVAL_MS);

/** Длина интервала, мс; незнакомый — 0. */
export function intervalMs(interval: string): number {
	return INTERVAL_MS[interval] ?? 0;
}

/** Интервалы из набора в порядке `INTERVALS` (для `sources[].intervals`). */
export function inOrder(has: (interval: string) => boolean): string[] {
	return INTERVALS.filter(has);
}
