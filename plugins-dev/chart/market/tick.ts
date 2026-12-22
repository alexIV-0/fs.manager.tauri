// Направление последнего тика (add-chart-title-layout — цвет цены «по тику»; общее с сигналом `tick` из
// add-scene-widgets Д7: «равная цена не меняет tick»). Чистые функции без часов: ролик — функция от `t`.

import { timelineAt } from '../timeline';
import type { Candle } from '../types';

/** Шаг «предыдущий кадр» в ролике, с: кадр при 60 к/с (самый частый кадр «Графиков»). */
export const TICK_STEP = 1 / 60;

/**
 * Куда сдвинулась цена: вверх — `true`, вниз — `false`; цена та же или одной из цен нет — `null` (вызывающий
 * берёт направление свечи). Живой режим: `after` — цена последнего тика, `before` — цена предыдущего.
 */
export function tickDirection(before: number | null | undefined, after: number | null | undefined): boolean | null {
	const a = before ?? 0;
	const b = after ?? 0;
	if (!(a > 0) || !(b > 0)) return null;
	return a === b ? null : b > a;
}

/**
 * Ролик: куда сдвинулась цена между `t − TICK_STEP` и `t` — по цене пути формирования свечи в эти моменты (та же
 * цена, что в кадре). Первый кадр ролика и равная цена — `null`: цвет — по свече.
 */
export function tickUpAt(candles: readonly Candle[], duration: number, t: number, windowSize: number, lead = 0): boolean | null {
	const priceAt = (at: number) => {
		const visible = timelineAt(candles, duration, at, windowSize, lead).visible;
		return visible.length ? visible[visible.length - 1].c : null;
	};
	return tickDirection(priceAt(Math.max(0, t - TICK_STEP)), priceAt(t));
}
