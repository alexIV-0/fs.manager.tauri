// Подстановки данных источника в текст (add-scene-widgets 2.2, 6.3; design Д12): общий для текстового слоя
// с `props.bind` и для подписей плашек. Чистая функция: шаблон + данные источников → текст и предупреждения.
//
// Грамматика: `{имя}` — значение источника слоя (его `source`); `{слой.имя}` — значение другого слоя по id (id может
// содержать `~` — развёрнутые id вложенных сцен; разделитель — последняя точка); `{имя:N}` — N знаков после запятой;
// `{имя:raw}` — без форматирования; `{{` и `}}` — фигурные скобки. Незнакомое или негодное — остаётся как написано,
// с предупреждением (его показывает `ready()`).
//
// Форматы — из каталога источника (`signalCatalog`, design Д2): `price` — знаков `priceDigits` источника, разряды;
// `signedPrice` / `signedPercent` — «+» у роста, типографский минус; `percent` — две цифры, EN «0.52%», RU «0,52 %»
// (значение уже в процентах: 0,52 = 0,52 %); `integer`; `number` — `digits` каталога; `duration` — «м:сс», от часа
// «ч:мм:сс»; `time` — «ЧЧ:ММ:СС» по `utcOffset` слоя; `text`; `boolean` — подписи языка; состояние — подпись из
// каталога на языке слоя. Числа печатает `kit/text/format.ts` — та же функция, что у шкалы графика (RU — разряды
// обычным пробелом, как у графика). Пустое: число `null` — «—»; пустой текст исчезает вместе с соседним разделителем
// (правило заголовка графика, `kit/text/template.ts`).

import { localText, type LayerSignals, type SignalDescriptor, type SignalValue } from '../../kit/plugin/contract';
import { formatNumber, timeText, type Lang } from '../../kit/text/format';
import { fillTemplate } from '../../kit/text/template';

export type { Lang };

/** Источник подстановок: данные слоя на такт и каталог его модуля. */
export type BindSource = {
	signals: LayerSignals | null;
	catalog: readonly SignalDescriptor[];
};

/** Откуда брать значения: источник слоя, другие слои по id, язык, пояс и время. */
export type BindContext = {
	lang: Lang;
	/** Источник самого слоя (`bind.source` плашки или текста); нет — `null`. */
	source: BindSource | null;
	/** Другой слой по id (`{слой.имя}`); нет — `null`. */
	byId: (id: string) => BindSource | null;
	/** Часы от UTC для формата `time`. */
	utcOffset: number;
	/** Встроенные сигналы сцены (`{scene.*}`); нет — подстановка как написано, с предупреждением. */
	scene?: SceneBind | null;
};

/** Встроенные сигналы сцены (add-stream-reactions Д9): `{scene.clock}` — готовый текст, `{scene.liveSec}` / `{scene.quietSec}` — секунды (печатаются «м:сс»). */
export type SceneBind = { clock: string; liveSec: number; quietSec: number };
const SCENE_NAMES: readonly (keyof SceneBind)[] = ['clock', 'liveSec', 'quietSec'];

export type BindResult = {
	text: string;
	/** Предупреждения подстановки: незнакомые имена, слой без источника, негодный формат. */
	warnings: string[];
};

/** Значения, которые слой добавляет от себя (у плашки `live` — `clock`, `zone`): имя → готовый текст. */
export type BindExtras = Record<string, string | number | null>;

const DASH = '—';
/** Ключ-заголовок для `fillTemplate`: символ, которого в тексте слоя не бывает. */
const KEY = '\u0001';
export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Каталог `signalCatalog` модуля слоя (именованный экспорт `layer.js`): массив записей с `id`, иначе — пустой. */
export function readCatalog(value: unknown): SignalDescriptor[] {
	if (!Array.isArray(value)) return [];
	return value.filter((d): d is SignalDescriptor => isRecord(d) && typeof d.id === 'string' && (d.kind === 'value' || d.kind === 'state' || d.kind === 'event'));
}

export const isDescriptor = (v: unknown): v is SignalDescriptor => isRecord(v) && typeof v.id === 'string' && (v.kind === 'value' || v.kind === 'state' || v.kind === 'event');

/** Поля каталога: подписи состояний и формат — с проверкой формы. */
const stateTitle = (d: SignalDescriptor, state: string, lang: Lang): string | null => {
	const list = Array.isArray(d.states) ? d.states : [];
	const hit = list.find((s) => isRecord(s) && s.id === state);
	return hit ? localText(hit.title, lang) : null;
};
const noneTitle = (d: SignalDescriptor, lang: Lang): string => {
	const list = Array.isArray(d.states) ? d.states : [];
	const hit = list.find((s) => isRecord(s) && s.id === 'none');
	return hit ? localText(hit.title, lang) : DASH;
};
const formatOf = (d: SignalDescriptor | undefined): SignalDescriptor['format'] => (d && typeof d.format === 'string' ? d.format : undefined);
const digitsOf = (d: SignalDescriptor | undefined): number | null => (d && typeof d.digits === 'number' && Number.isFinite(d.digits) ? d.digits : null);

const toLang = (v: unknown): Lang => (v === 'ru' ? 'ru' : 'en');

/** «м:сс», от часа «ч:мм:сс»; негодное — прочерк. */
export function durationText(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return DASH;
	const total = Math.round(seconds);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const p2 = (n: number) => String(n).padStart(2, '0');
	return h ? `${h}:${p2(m)}:${p2(s)}` : `${m}:${p2(s)}`;
}

/** Число форматом каталога: разряды и знак — по языку. */
function numberText(v: number, format: SignalDescriptor['format'] | undefined, digits: number, lang: Lang, descriptor: SignalDescriptor | undefined): string {
	switch (format) {
		case 'integer':
			return formatNumber(Math.round(v), 0, lang);
		case 'price':
		case 'signedPrice':
			return `${v > 0 && format === 'signedPrice' ? '+' : ''}${formatNumber(v, digits, lang)}`;
		case 'percent':
			return `${formatNumber(v, 2, lang)}${lang === 'ru' ? ' %' : '%'}`;
		case 'signedPercent':
			return `${v > 0 ? '+' : ''}${formatNumber(v, 2, lang)}${lang === 'ru' ? ' %' : '%'}`;
		case 'number':
			return formatNumber(v, digitsOf(descriptor) ?? 2, lang);
		case 'duration':
			return durationText(v);
		default:
			return formatNumber(v, digits, lang);
	}
}

/** Одно значение по формату каталога (или `:raw`); `null` — прочерк. */
export function formatSignal(value: SignalValue | undefined, descriptor: SignalDescriptor | undefined, lang: Lang, opts: { decimals?: number; raw?: boolean; utcOffset?: number; priceDigits?: number | null } = {}): string {
	if (opts.raw) return value === null || value === undefined ? DASH : String(value);
	if (descriptor?.kind === 'state') {
		if (value === null || value === undefined || value === '') return noneTitle(descriptor, lang);
		return stateTitle(descriptor, String(value), lang) ?? DASH;
	}
	if (typeof value === 'boolean') return value ? (lang === 'ru' ? 'да' : 'yes') : (lang === 'ru' ? 'нет' : 'no');
	if (typeof value === 'string') return value;
	if (value === null || value === undefined) return DASH;
	const format = formatOf(descriptor);
	if (format === 'time') return timeText(value, opts.utcOffset ?? 0, true);
	if (format === 'duration') return durationText(value);
	// Явные `{имя:N}` — число с N знаками (формат каталога по знакам отступает); иначе знаков — `priceDigits`
	// источника для цен, у целого — 0, у числа — `digits` каталога.
	if (opts.decimals !== undefined) return formatNumber(value, opts.decimals, lang);
	const digits = format === 'price' || format === 'signedPrice' ? (typeof opts.priceDigits === 'number' ? opts.priceDigits : 2) : 2;
	return numberText(value, format, digits, lang, descriptor);
}

type Token = { key: string; text: string; warning?: string };

/**
 * Разобрать шаблон для `fillTemplate`: каждая переменная → свой ключ (`vars`), шаблон с ключами — `text`;
 * негодное и незнакомое остаётся как написано (и даёт предупреждение).
 */
function tokensOf(template: string, ctx: BindContext, extras: BindExtras): { text: string; vars: Record<string, string>; warnings: string[] } {
	const vars: Record<string, string> = {};
	const warnings: string[] = [];
	let out = '';
	let i = 0;
	let n = 0;
	const put = (text: string) => {
		n++;
		const key = `${KEY}${n}`;
		vars[key] = text;
		out += `{${key}}`;
	};
	while (i < template.length) {
		const ch = template[i];
		if (ch === '{' && template[i + 1] === '{') {
			put('{');
			i += 2;
			continue;
		}
		if (ch === '}' && template[i + 1] === '}') {
			put('}');
			i += 2;
			continue;
		}
		if (ch !== '{') {
			out += ch;
			i++;
			continue;
		}
		const rest = template.slice(i + 1);
		const m = /^([A-Za-z0-9_~.]+)(?::([^}]*))?\}/.exec(rest);
		if (!m) {
			out += ch;
			i++;
			continue;
		}
		const whole = `{${m[0]}`;
		i += 1 + m[0].length;
		const name = m[1];
		const spec = m[2];
		if (spec !== undefined && spec !== 'raw' && !/^\d{1,2}$/.test(spec)) {
			warnings.push(`«${whole}»: незнакомый формат «:${spec}» — оставлено как написано`);
			out += whole;
			continue;
		}
		const dot = name.lastIndexOf('.');
		const layerId = dot > 0 ? name.slice(0, dot) : '';
		const id = dot > 0 ? name.slice(dot + 1) : name;
		if (dot > 0 && !id) {
			out += whole;
			continue;
		}
		if (layerId === 'scene') {
			// Встроенные имена сцены: часы, секунды эфира и тишины.
			const scene = ctx.scene ?? null;
			if (!scene || !(SCENE_NAMES as readonly string[]).includes(id)) {
				warnings.push(`«${whole}»: ${id === 'clock' || SCENE_NAMES.includes(id as keyof SceneBind) ? 'у сцены нет реакций — подстановки сцены не работают' : `сцена не отдаёт «${id}»`} — оставлено как написано`);
				out += whole;
				continue;
			}
			if (id === 'clock') put(scene.clock);
			else {
				const sec = id === 'liveSec' ? scene.liveSec : scene.quietSec;
				put(Number.isFinite(sec) && sec >= 0 ? durationText(sec) : DASH);
			}
			continue;
		}
		let source: BindSource | null | undefined;
		if (layerId) source = ctx.byId(layerId);
		else source = ctx.source;
		if (layerId && !source) {
			warnings.push(`«${whole}»: нет слоя-источника «${layerId}» — оставлено как написано`);
			out += whole;
			continue;
		}
		if (!source) {
			warnings.push(`«${whole}»: у слоя не задан источник — оставлено как написано`);
			out += whole;
			continue;
		}
		if (extras && id in extras) {
			const v = extras[id];
			put(v === null || v === undefined ? DASH : String(v));
			continue;
		}
		const values = source.signals?.values ?? {};
		const states = source.signals?.states ?? {};
		const inValues = Object.prototype.hasOwnProperty.call(values, id);
		const inStates = Object.prototype.hasOwnProperty.call(states, id);
		const descriptor = source.catalog.find((d) => d.id === id);
		// Имени нет ни в данных, ни в каталоге источника — незнакомое: как написано, с предупреждением. Есть в каталоге,
		// но данных пока нет — «—» (у состояния — подпись none).
		if (!inValues && !inStates && !descriptor) {
			warnings.push(`«${whole}»: источник не отдаёт «${id}» — оставлено как написано`);
			out += whole;
			continue;
		}
		const value = inValues ? values[id] : inStates ? states[id] : null;
		const decimals = spec && /^\d/.test(spec) ? Number(spec) : undefined;
		const text = formatSignal(value, descriptor, ctx.lang, { decimals, raw: spec === 'raw', utcOffset: ctx.utcOffset, priceDigits: typeof values.priceDigits === 'number' ? values.priceDigits : null });
		put(text);
	}
	return { text: out, vars, warnings };
}

/**
 * Шаблон с подстановками → текст и предупреждения. Переменные уходят в `fillTemplate` (`kit/text`): пустое значение
 * исчезает вместе с соседним разделителем, прочерк и литерал остаются. `extras` — готовые значения слоя
 * (у плашки `live` — `clock`, `zone`): они важнее источника.
 */
export function fillSignals(template: string, ctx: BindContext, extras: BindExtras = {}): BindResult {
	const { text, vars, warnings } = tokensOf(template, ctx, extras);
	return { text: fillTemplate(text, vars), warnings };
}

/** Id слоёв, на которые ссылается шаблон (`{слой.имя}`) — их опрашивает сцена (design Д3). */
export function templateSources(template: string): string[] {
	const out: string[] = [];
	for (const m of template.matchAll(/\{([A-Za-z0-9_~]+)\.([A-Za-z0-9_]+)(?::[^}]*)?\}/g)) if (m[1] !== 'scene' && !out.includes(m[1])) out.push(m[1]);
	return out;
}

/** Имена `{имя}` без слоя — для предупреждения «без источника» ещё до данных. */
export function templateNames(template: string): string[] {
	const out: string[] = [];
	for (const m of template.matchAll(/\{([A-Za-z0-9_]+)(?::[^}]*)?\}/g)) if (!out.includes(m[1])) out.push(m[1]);
	return out;
}
