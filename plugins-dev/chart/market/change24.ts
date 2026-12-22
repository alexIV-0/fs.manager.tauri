// Изменение за 24 часа (add-chart-title-layout; общее с плашкой `change` из add-scene-widgets Д4, Д7 — одна
// функция, одно число в заголовке и на плашке). Чистые функции без сети и часов: всё — из аргументов.
//
// База:
//   '24h' — открытие свечи опорного ряда, в которую попадает «время − 24 ч» (часовые свечи: точность — час;
//           живой Binance — открытие скользящих 24 ч биржи, `ticker24h`);
//   'day' — закрытие прошлого торгового дня (источники без круглосуточных торгов — Мосбиржа): последняя
//           свеча опорного ряда раньше начала текущего дня в поясе источника.
// Изменение — от той же цены, что в кадре (а не готовое `priceChange` биржи, которое отстаёт).
// Опорный ряд — по возрастанию `t`; дыр в нём нет требований: «24 ч назад» — последняя свеча, открывшаяся
// не позже этого момента (торгов не было — последняя известная цена до него).

import type { Candle } from '../types';
import { formatNumber, type Lang } from '../render/format';

export type Change24Basis = '24h' | 'day';
export type Change24 = { basis: Change24Basis; base: number; change: number; pct: number };

const DAY = 86_400_000;
const HOUR = 3_600_000;

/**
 * Открытие свечи ряда `ref` (по возрастанию `t`), в которую попадает `timeMs − 24 ч`: последняя свеча, начавшаяся не
 * позже этого момента. Момент раньше всех свечей — `null` (истории не хватает).
 */
export function open24hAt(ref: readonly Candle[], timeMs: number): number | null {
	const at = timeMs - DAY;
	let lo = 0;
	let hi = ref.length - 1;
	let found = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (ref[mid].t <= at) {
			found = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	return found >= 0 && Number.isFinite(ref[found].o) ? ref[found].o : null;
}

/** Закрытие прошлого торгового дня: последняя свеча, начавшаяся раньше полуночи дня `timeMs` в поясе `utcOffset` ч. */
export function previousDayClose(ref: readonly Candle[], timeMs: number, utcOffset: number): number | null {
	const shift = utcOffset * HOUR;
	const dayStart = Math.floor((timeMs + shift) / DAY) * DAY - shift;
	for (let i = ref.length - 1; i >= 0; i--) if (ref[i].t < dayStart) return Number.isFinite(ref[i].c) ? ref[i].c : null;
	return null;
}

/** Изменение цены `price` от базы; база негодна — `null`. */
export function changeFrom(price: number, base: number | null, basis: Change24Basis): Change24 | null {
	if (base === null || !(base > 0) || !Number.isFinite(base) || !Number.isFinite(price)) return null;
	const change = price - base;
	return { basis, base, change, pct: (change / base) * 100 };
}

/** Изменение за 24 ч (или за день) в момент `timeMs` по опорному ряду. */
export function change24At(ref: readonly Candle[], timeMs: number, price: number, basis: Change24Basis, utcOffset = 3): Change24 | null {
	if (!ref.length || !Number.isFinite(timeMs)) return null;
	return changeFrom(price, basis === 'day' ? previousDayClose(ref, timeMs, utcOffset) : open24hAt(ref, timeMs), basis);
}

/**
 * Изменение ценой со знаком — «+0.0035», «−0.0035», «+0.00»: столько же знаков, сколько у цены (шаг инструмента),
 * знак всегда (ноль — с плюсом), минус типографский. То же — на плашке `change` (`signedPrice`).
 */
export function signedChange(change: number, decimals: number, lang: Lang): string {
	return `${change >= 0 ? '+' : '−'}${formatNumber(Math.abs(change), decimals, lang)}`;
}

/** Изменение в процентах со знаком и двумя знаками — «+0.33%» / «+0,33%» (плашка `change`: `signedPercent`). */
export function signedPercent(pct: number, lang: Lang): string {
	return `${pct >= 0 ? '+' : '−'}${formatNumber(Math.abs(pct), 2, lang)}%`;
}
