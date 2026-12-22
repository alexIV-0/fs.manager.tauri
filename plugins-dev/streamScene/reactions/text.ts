// Текст действий правил (add-stream-reactions Д4, Д9; баннеры — 9b, действие «текст» — 4.2): подстановки
// `{value}`, `{count}`, `{window}`, `{dir}`, `{price}` — из данных события и значений слоя-источника; `{имя}` слоя-
// источника и встроенные `{scene.clock}` / `{scene.liveSec}` / `{scene.quietSec}` — той же грамматикой, что текст
// с `bind` (`bind.ts`). Числа — форматом поля данных события из каталога источника (`signedPrice` — со знаком «+» у
// роста, типографским минусом и знаками цены источника; `integer`; `duration`); `{dir}` — «↑» / «↓». Нет данных —
// подстановка пустая вместе с соседним разделителем (правило `texts.ts` графика). Чистая функция.

import type { SignalDescriptor } from '../../../kit/plugin/contract';
import { durationText, fillSignals, formatSignal, type BindContext, type BindSource, type Lang, type SceneBind } from '../bind';
import type { Data } from './engine';

export type ActionTextContext = {
	lang: Lang;
	/** Слой-источник правила: данные последнего такта и каталог (формат полей события). */
	source: BindSource | null;
	/** Id события правила (`when.signal`) — по нему поле данных в каталоге источника. */
	eventId: string | null;
	/** Данные события. */
	data: Data | undefined;
	/** Встроенные сигналы сцены (`{scene.*}`); нет — как написано. */
	scene: SceneBind | null;
	utcOffset: number;
};

/** Значение по формату поля каталога; поля в каталоге нет — целое без знаков, дробное — двумя знаками. */
function dataText(value: number | string | undefined, descriptor: SignalDescriptor | undefined, lang: Lang, priceDigits: number | null): string {
	if (value === undefined) return '';
	const fallback: SignalDescriptor = { id: '', kind: 'value', title: { ru: '', en: '' }, ...(typeof value === 'number' ? (Number.isInteger(value) ? { format: 'integer' } : { format: 'number', digits: 2 }) : {}) };
	return formatSignal(value, descriptor ?? fallback, lang, { utcOffset: 0, priceDigits });
}

/** Имена подстановок действия: из данных события (value, count, window, dir) и значений источника (price); нет данных — пустое. */
const ACTION_NAMES = ['value', 'count', 'window', 'dir', 'price'];

/** Текст действия с подстановками (баннер: заголовок и подпись; действие «текст»). */
export function fillActionText(text: string, ctx: ActionTextContext): string {
	const catalog = ctx.source?.catalog ?? [];
	const eventDescriptor = ctx.eventId ? catalog.find((d) => d.id === ctx.eventId && d.kind === 'event') : undefined;
	const fields = new Map((eventDescriptor?.data ?? []).map((f) => [f.id, f]));
	const priceDigits = typeof ctx.source?.signals?.values.priceDigits === 'number' ? ctx.source.signals.values.priceDigits : null;
	const extras: Record<string, string | number | null> = {};
	// Нет данных — подстановка пустая (уходит вместе с соседним разделителем).
	for (const name of ACTION_NAMES) extras[name] = '';
	for (const [key, value] of Object.entries(ctx.data ?? {})) {
		const field = fields.get(key);
		const descriptor: SignalDescriptor | undefined = field ? { id: key, kind: 'value', title: field.title, ...(field.format ? { format: field.format } : {}) } : undefined;
		extras[key] = typeof value === 'number' ? dataText(value, descriptor, ctx.lang, priceDigits) : value;
	}
	if (typeof ctx.data?.dir === 'string') extras.dir = ctx.data.dir === 'up' ? '↑' : ctx.data.dir === 'down' ? '↓' : ctx.data.dir;
	const price = ctx.source?.signals?.values.price;
	if (price !== null && price !== undefined) extras.price = dataText(typeof price === 'number' ? price : String(price), catalog.find((d) => d.id === 'price'), ctx.lang, priceDigits);
	const bind: BindContext = { lang: ctx.lang, source: ctx.source, byId: () => null, utcOffset: ctx.utcOffset, scene: ctx.scene };
	return fillSignals(text, bind, extras).text;
}

/** Встроенные сигналы сцены для подстановок: часы «ЧЧ:ММ:СС» по поясу реакций, секунды эфира и тишины. */
export function sceneBindOf(nowMs: number, utcOffset: number, liveSec: number, quietSec: number): SceneBind {
	return { clock: formatSignal(nowMs, { id: 'clock', kind: 'value', title: { ru: 'Часы', en: 'Clock' }, format: 'time' }, 'en', { utcOffset }), liveSec, quietSec };
}

export { durationText };
