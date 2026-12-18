// Оживлённость торгов в списке инструментов (задача 9.7, design «Активность инструментов»):
// владелец выбирает инструмент, который сегодня торгуется живо.
//
// Правила:
//   - один общий запрос на группу источника (все инструменты сразу), никаких запросов по каждому;
//   - ответ хранится в модуле ACTIVITY_TTL_MS (5 минут) — повторное раскрытие группы его не
//     повторяет; одновременные раскрытия ждут один запрос; неудача не хранится;
//   - активность не ломает список: ошибка, непонятный ответ или долгий ответ — список без неё
//     (`withActivity`), с предупреждением в журнал хозяина.
// Мосбиржа берёт активность из того же запроса, что и список (`iss.only=securities,marketdata`),
// здесь ей нужен только разбор; металлам (список без сети) — один запрос marketdata через кеш.

import type { LayerEnv } from '../../../kit/plugin/contract';
import { num, type SourceRef, sourceName } from '../net';
import type { ChartInstrumentInfo, InstrumentActivity } from '../types';

/** Сколько хранится активность группы, мс. */
export const ACTIVITY_TTL_MS = 5 * 60_000;
/** Сколько список ждёт активность после того, как пришёл сам, мс; дольше — список без неё. */
export const ACTIVITY_GRACE_MS = 3_000;

/** Активность по коду инструмента. */
export type ActivityMap = Map<string, InstrumentActivity>;

const cache = new Map<string, { until: number; value: Promise<ActivityMap> }>();

/**
 * Активность группы: из кеша или одним запросом `load`. Ошибка — отказ (кеш её не держит, следующее
 * раскрытие спросит снова).
 */
export function cachedActivity(key: string, load: () => Promise<ActivityMap>): Promise<ActivityMap> {
	const now = Date.now();
	const hit = cache.get(key);
	if (hit && hit.until > now) return hit.value;
	const value = load();
	cache.set(key, { until: now + ACTIVITY_TTL_MS, value });
	value.catch(() => {
		if (cache.get(key)?.value === value) cache.delete(key);
	});
	return value;
}

/** Ждать обещание (которое не отклоняется) не дольше `ms`; не дождались — null. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
	return new Promise<T | null>((resolve) => {
		const timer = setTimeout(() => resolve(null), ms);
		void promise.then((v) => {
			clearTimeout(timer);
			resolve(v);
		});
	});
}

/**
 * Список инструментов и активность группы — параллельно. Список главный: его ошибка — ошибка;
 * активность после списка ждём не дольше ACTIVITY_GRACE_MS, её ошибка — список без неё.
 * `currencyOf` — валюта оборота инструмента (котировка пары), если источник её не дал.
 */
export async function withActivity(
	src: SourceRef,
	env: LayerEnv,
	list: Promise<ChartInstrumentInfo[]>,
	activity: Promise<ActivityMap>,
	currencyOf: (symbol: string) => string | undefined = () => undefined,
): Promise<ChartInstrumentInfo[]> {
	// Отказ активности не должен стать «необработанным», пока ждём список.
	const settled = activity.then(
		(map) => ({ map, error: null as unknown }),
		(error: unknown) => ({ map: null, error }),
	);
	const items = await list;
	const got = await within(settled, ACTIVITY_GRACE_MS);
	if (!got) {
		env.log('warn', `График: активность торгов (${sourceName(src)}) не пришла за ${ACTIVITY_GRACE_MS / 1000} с — список без неё`);
		return items;
	}
	if (!got.map) {
		const text = got.error instanceof Error ? got.error.message : String(got.error);
		env.log('warn', `График: активность торгов не загрузилась — список без неё (${text})`);
		return items;
	}
	return attachActivity(items, got.map, currencyOf);
}

/** Активность — к инструментам списка (чужие коды из общего ответа отбрасываются). */
export function attachActivity(items: ChartInstrumentInfo[], map: ActivityMap, currencyOf: (symbol: string) => string | undefined = () => undefined): ChartInstrumentInfo[] {
	return items.map((item) => {
		const a = map.get(item.symbol);
		if (!a) return item;
		const currency = a.turnover !== undefined ? (a.currency ?? currencyOf(item.symbol)) : undefined;
		return { ...item, activity: shaped(a.trades, a.turnover, currency, a.at, a.estimate) };
	});
}

/** Счётчик из ответа: число не меньше нуля (0 — сделок не было); иначе — не известно. */
export function countOf(v: unknown): number | undefined {
	if (v === null || v === undefined) return undefined;
	const n = num(v);
	return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Время из ответа (мс или строка с мс); не время — `fallback`. */
export function timeOf(v: unknown, fallback: number): number {
	const n = num(v);
	return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Ключи — в порядке типа (`trades`, `turnover`, `currency`, `estimate`, `at`); валюта и пометка оценки —
 * только при обороте.
 */
function shaped(trades: number | undefined, turnover: number | undefined, currency: string | undefined, at: number, estimate?: boolean): InstrumentActivity {
	const out: InstrumentActivity = {} as InstrumentActivity;
	if (trades !== undefined) out.trades = trades;
	if (turnover !== undefined) {
		out.turnover = turnover;
		if (currency) out.currency = currency;
		if (estimate) out.estimate = true;
	}
	out.at = at;
	return out;
}

/** Активность из найденного; ни сделок, ни оборота — null (не приклеивать пустое). `estimate` — оборот оценочный. */
export function activityOf(trades: number | undefined, turnover: number | undefined, at: number, currency?: string, estimate?: boolean): InstrumentActivity | null {
	if (trades === undefined && turnover === undefined) return null;
	return shaped(trades, turnover, currency, at, estimate);
}
