// Плагин «График» (chart 0.2) — слой сцены `layer.js` (openspec/changes/add-chart-plugin). Только
// слой: нода «Ролик графика» потом встанет рядом. Один код рисует на сайте (инструмент «Графики»,
// редактор стрима) и в программе (скрытое окно эфира); сеть, файлы и холст даёт хозяин.
//
// Наружу (именованные экспорты — для хозяина, который знает плагин, design Р1):
//   default            { type: 'chart', create } — LayerModule;
//   sources            справочник источников: id, название, задержка, интервалы;
//   listGroups(источник, env), listInstruments(источник, группа, env) — каскад; у инструмента —
//     `activity` (сделки и оборот сегодня или за 24 ч, задача 9.7): один общий запрос на группу,
//     кеш 5 минут, неудача — список без неё (`sources/activity.ts`);
//   loadCandles(инструмент, from, to, env, onProgress?) — история по страницам; MAX_CANDLES — потолок;
//     ошибки — ChartSourceError (сообщение начинается с названия источника) и ChartCapError
//     (name 'ChartCapError', code 'too-many-candles');
//   styleFields, styleGroups, styleFileFields, defaultStyle, normalizeStyle, presets — стиль;
//   INTERVALS — общие обозначения интервалов; timelineAt — что видно в кадре ролика;
//   MAX_BASE_CANDLES — потолок 1s-свечей для интервалов, собранных из 1s (Binance 5s–30s);
//   openLiveFeed(инструмент, env) — живая лента свечей без рисования (`candles`, `dispose()`);
//   leadInStart(инструмент, from, lead, стиль) — с какого времени догрузить свечи разгона для «Старт с».
//   worldSchema, defaultWorld, normalizeWorld, worldValue, setWorldValue — 3D-мир для редактора
//     хозяина (линия 0.2, openspec/changes/add-chart-3d): поля по разделам, умолчания образца,
//     нормализация и правка по пути поля;
//   signalCatalog — каталог данных слоя (add-scene-widgets Д2): значения и состояния с подписями ru / en
//     и форматом для подстановок; по нему сайт предлагает значения плашкам, текстам и правилам.
//
// 3D-вид (`style.view: '3d'`, add-chart-3d design Д3–Д6): мир `style.world` рисует 3D-движок из
// части сборки `view3d.part.js` — её грузит хозяин (`env.loadPart('view3d')`) только для 3D-стиля;
// `update`/`create` ждут загрузку, `prepare` ролика — тоже. Нет `loadPart` или нет WebGL2 — вместо
// мира сообщение. Подробности — `view3d.ts`.
//
// Экземпляр (договор LayerInstance): draw, duration (ролик), update, elements, signals, prepare, dispose.
//   - signals(frame) (add-scene-widgets Д1, Д4–Д8): данные слоя на кадр — `LayerSignals` (готовность,
//     значения и состояния по каталогу, смены состояний, события — add-stream-reactions Д1: `market/events.ts`,
//     по фронту на той же сетке `evalMs`, до 32 последних, с `seq`; рывок — по кольцу цен сделок ленты `priceAgo`,
//     в ролике — по пути формирования свечи). Их считают чистые модули
//     `market/` (`indicators.ts`, `states.ts`, `market.ts`) и собирают `signals.ts` — те же числа, что рисует
//     кадр: цена — закрытие живой свечи / цена пути формирования, EMA и полосы — последние точки линий,
//     тик — направление цвета цены «по тику», изменение за 24 ч — база заголовка. Ролик: функция от `t` и
//     истории (два рендера и обратный порядок кадров дают одно и то же); состояния с гистерезисом — свёртка по
//     сетке `evalMs` времени кадра. Живой: цена и тик — каждый кадр, состояния — по сетке `frame.now`.
//     Разгон индикаторов ролика — 120 свечей до начала периода (`loadWarmup`), пока линии включены (в плоском
//     виде и в 3D) или слой звали `signals`; тот, кто звал `signals`, — читатель базы 24 ч (она грузится и без
//     строки заголовка).
//   - Индикаторы на графике (add-chart-3d 6.1, 6.2): EMA и полосы Боллинджера за свечами — в плоском виде
//     `render/indicators.ts`, в 3D — ленты и полоса объекта `chart` (`view3d.ts`); элементы `ema`, `bollinger`;
//     поля группы «Индикаторы» (`indicators`). Числа — данные слоя того же кадра (`signals(frame)`).
//   - elements() — прямоугольники элементов последнего кадра в координатах кадра (как frame.width/
//     height): `background`, `bollinger`, `ema`, `chart`, `volume`, `priceScale`, `timeScale`, `title`, `caption`; снизу
//     вверх; скрытые стилем не отдаются; до первого кадра — пусто. Заголовок — всегда один элемент
//     `title`: в строку и столбиком (все четыре строки — щелчок по любой открывает «Заголовок»).
//   - prepare(frame) — ролик: видео фона и переднего плана перематываются к `t mod длительность`;
//     хозяин ждёт его перед draw при сборке ролика. Живой режим — сразу (видео играет само). Ролик, у
//     которого уже звали `signals`, — ждёт и начатую тем вызовом загрузку базы 24 ч и разгона индикаторов
//     (прогон на истории, add-stream-reactions Д13: офлайн-кадры без сети).
//
// Настройки слоя (`props`, design Р4): { instrument?, mode?: 'live' | 'interval', from?, to? (мс UTC),
// duration? (с), candles? (свечи, загруженные хозяином), lead? (0…1), utcOffset? (часы), style? }.
// В `instrument` хозяин передаёт и `title`, `tick` из `listInstruments` — название на графике и
// число знаков цены.
//   - «Старт с» (`lead`): свечи раньше `from` — разгон; слой оставляет последние
//     round(lead × windowSize), в первом кадре ролика окно кончается первой свечой периода.
//   - Пояс подписей — `utcOffset`; нет — пояс старого стиля (`style.utcOffset`), иначе UTC+3.
//   - Заголовок и подпись — шаблоны стиля (`titleText`, `captionText`, правила — `texts.ts`).
//   - Заголовок столбиком (add-chart-title-layout, `titleLayout: 'stack'`): пара, подзаголовок
//     (`titleSubText`), крупная цена цветом по тику и изменение за 24 ч — `render/title.ts`. Данные
//     строк — `change24-feed.ts`: живой режим — тикер источника (`ticker24h`) или часовые свечи, ролик —
//     часовые свечи за `[from − 25 ч, to]` (обновление ждёт загрузку до первого кадра); кадр ролика —
//     функция от `t` и истории, без часов. Направление тика: живой — лента (`LiveFeed.tickUp`), ролик —
//     цена в `t` против `t − 1/60 с` (`market/tick.ts`). Нет базы (истории меньше суток, не загрузилось) —
//     строка изменения скрыта, причина — в журнале. Грузится только когда стиль показывает эти строки.
//   - Без настроек слой создаётся и рисует фон и «нет данных» (так его проверяет plugins:check).
//   - Режим не задан — по `env.live`.
//   - Ролик: свечи из `candles`, иначе `loadCandles` прямо в create; ошибка источника — отказ create.
//     `duration` — из настроек (по умолчанию 30 с). Кадр — функция от `t` (design Р7).
//   - Живой: история и поток (`env.openSocket`) или опрос (`env.fetch`); рисуется последнее
//     состояние; обрыв — переподключение с паузой, без ошибки на кадре (design Р8). Последнюю
//     свечу двигает каждая сделка (`live.ts`); шкала цены едет к окну плавно по `frame.now`
//     (хозяин без часов, `now` ≤ 0, — без сглаживания). Ролик от `now` не зависит.
//   - update(props): ключи, которых нет, остаются прежними. Стиль — без перезагрузки данных и без
//     нового соединения; инструмент, режим или период — перезагрузка.
//   - Картинка или видео фона и переднего плана (`style.bgMedia`, `style.fgMedia` — LayerFileRef)
//     открываются в create/update через `env.fileUrl` (`media.ts`); в draw не ждём ничего. Хозяин
//     без `fileUrl` — без файлов, с предупреждением.

import type { LayerContext2D, LayerElement, LayerEnv, LayerFileRef, LayerFrame, LayerInstance, LayerModule, LayerSignalEvent, LayerSignals, Vec3 } from '../../kit/plugin/contract';
import { Change24Feed } from './change24-feed';
import { loadCandles, needSource } from './data';
import { intervalMs } from './intervals';
import { LiveFeed, type PriceRange, easeRange } from './live';
import type { Change24 } from './market/change24';
import { tickUpAt } from './market/tick';
import { foldStates, indicatorSeries, marketNumbers, stepStates, stepValues, trendOfNumbers, type FoldMemo, type FrameInput, type IndicatorSeries, type MarketNumbers, type ValueMemo } from './market/market';
import { pushEvents, stepEvents, type EventFrame, type EventMemo } from './market/events';
import type { Hysteresis } from './market/states';
import { type LoadedMedia, closeMedia, frameOf, nudgeVideo, openMedia, seekVideo, setPlaying } from './media';
import { pairCodes } from './names';
import { candleOf, stitch } from './net';
import { decimalsOf, significantDecimals } from './render/format';
import type { IndicatorFrame } from './render/indicators';
import { drawChart } from './render';
import { noSignals, signalsOf, trendOf, type FeedState, type SignalsFrame, type TickState } from './signals';
import { sourceById } from './sources';
import { type ChartStyle, DEFAULT_CAPTION, DEFAULT_SUBTITLE, DEFAULT_TITLE, eventParamsOf, indicatorParamsOf, indicatorThresholdsOf, needsChange24, needsIndicators, needsTick, readStyle } from './style';
import { ChartView3d, type View3dStats } from './view3d';
import { fillTemplate, templateVars } from './texts';
import { formingCandle, rangeOf, smoothRangeAt, timelineAt, timelinePoint, type TimelineView } from './timeline';
import type { Candle, ChartInstrument, ChartMode } from './types';

export type { Candle, ChartGroup, ChartInstrument, ChartInstrumentInfo, ChartMode, ChartProps, ChartSourceInfo, InstrumentActivity } from './types';
export type { ChartStyle } from './style';
export type { TimelineView } from './timeline';
export { MAX_BASE_CANDLES, MAX_CANDLES, listGroups, listInstruments, loadCandles, sources } from './data';
export { defaultStyle, normalizeStyle, presets, styleFields, styleFileFields, styleGroups } from './style';
export { ChartCapError, ChartSourceError } from './net';
export { INTERVALS } from './intervals';
export { timelineAt } from './timeline';
export { openLiveFeed } from './live';
export type { LiveFeed } from './live';
export { worldSchema } from '../../kit/world3d/schema';
export { defaultWorld } from '../../kit/world3d/defaults';
export { normalizeWorld } from '../../kit/world3d/normalize';
export { setWorldValue, worldValue } from '../../kit/world3d/path';
export type { World3DV1 } from '../../kit/world3d/types';
export { signalCatalog } from './catalog';

/** Длительность ролика, если хозяин её не задал, с. */
const DEFAULT_DURATION = 30;
/** Пояс подписей, если его не дали ни хозяин, ни старый стиль: UTC+3 (Москва). */
const DEFAULT_UTC_OFFSET = 3;
/** Разгон индикаторов ролика (add-scene-widgets Д6): свечей до начала периода, не показываются. */
const WARMUP_CANDLES = 120;
/** Москва, мс от UTC: торговый день источников без круглосуточных торгов. */
const MSK = 3 * 3_600_000;
const DAY = 86_400_000;

type Props = {
	instrument: ChartInstrument | null;
	mode: ChartMode;
	from: number | null;
	to: number | null;
	duration: number;
	candles: Candle[] | null;
	/** «Старт с», 0…1. */
	lead: number;
	/** Пояс подписей от хозяина, часы; нет — null. */
	utcOffset: number | null;
	style: ChartStyle;
};

function isRecord(v: unknown): v is Record<string, unknown> {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}

function message(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

function readInstrument(v: unknown): ChartInstrument | null {
	if (!isRecord(v)) return null;
	const { source, group, symbol, interval, title, tick } = v;
	if (!(typeof source === 'string' && typeof group === 'string' && typeof symbol === 'string' && typeof interval === 'string' && source && symbol && interval)) return null;
	const out: ChartInstrument = { source, group, symbol, interval };
	if (typeof title === 'string' && title.trim()) out.title = title.trim().slice(0, 200);
	if (typeof tick === 'number' && Number.isFinite(tick) && tick > 0) out.tick = tick;
	return out;
}

function readCandles(v: unknown): Candle[] | null {
	if (!Array.isArray(v)) return null;
	const out: Candle[] = [];
	for (const c of v) {
		if (!isRecord(c)) continue;
		const x = candleOf(c.t, c.o, c.h, c.l, c.c, c.v);
		if (x) out.push(x);
	}
	return stitch(out);
}

const finiteOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);

function readProps(raw: Record<string, unknown>, env: LayerEnv): Props {
	const duration = finiteOrNull(raw.duration);
	const lead = finiteOrNull(raw.lead);
	const off = finiteOrNull(raw.utcOffset);
	return {
		instrument: readInstrument(raw.instrument),
		mode: raw.mode === 'live' || raw.mode === 'interval' ? raw.mode : env.live ? 'live' : 'interval',
		from: finiteOrNull(raw.from),
		to: finiteOrNull(raw.to),
		duration: duration !== null && duration > 0 ? duration : DEFAULT_DURATION,
		candles: readCandles(raw.candles),
		lead: lead === null ? 0 : clamp01(lead),
		utcOffset: off !== null && off >= -12 && off <= 14 ? off : null,
		style: readStyle(raw.style),
	};
}

/** Сколько свечей разгона нужно для «Старт с»: round(lead × windowSize). */
function leadCount(lead: number, windowSize: number): number {
	return Math.round(clamp01(Number.isFinite(lead) ? lead : 0) * Math.max(1, Math.floor(windowSize)));
}

/**
 * С какого времени (мс UTC) хозяину грузить свечи разгона для «Старт с» (`props.lead`): свечи
 * `[leadInStart(…), from)` + свечи периода — в `props.candles`; лишние слой отрежет сам.
 *   - Круглосуточные торги — ровно round(lead × windowSize) свечей и одна про запас (месяц — 31 сутки).
 *   - Торги с перерывами (Мосбиржа) — вдвое больше, а у интервалов меньше суток ещё 4 дня: ночь и
 *     выходные без свечей.
 * Удобнее грузить разгон отдельным `loadCandles(инструмент, leadInStart(…), from)`: потолок свечей
 * периода он не трогает. `lead` 0 (или нет интервала) — `from`.
 */
export function leadInStart(instrument: ChartInstrument, from: number, lead: number, style?: unknown): number {
	const n = leadCount(lead, readStyle(style).windowSize);
	const ms = intervalMs(instrument?.interval);
	if (!n || !(ms > 0) || !Number.isFinite(from)) return from;
	if (sourceById(instrument.source)?.roundTheClock) return from - (n + 1) * (instrument.interval === '1M' ? 31 * DAY : ms);
	return from - 2 * n * ms - (ms < DAY ? 4 * DAY : 0);
}

/**
 * Что требует перезагрузки данных: инструмент (без названия и шага цены), режим и период; если слой
 * грузит ролик сам — и начало разгона.
 */
function dataKeyOf(p: Props): string {
	const i = p.instrument;
	const selfLead = p.mode === 'interval' && !p.candles && i && p.from !== null && p.lead > 0 ? leadInStart(i, p.from, p.lead, p.style) : null;
	return JSON.stringify([i ? [i.source, i.group, i.symbol, i.interval] : null, p.mode, p.from, p.to, selfLead]);
}

/** Заголовок, подзаголовок столбика и подпись по шаблонам стиля. */
function textsOf(p: Props): { title: string; caption: string; subtitle: string } {
	const s = p.style;
	const vars = templateVars(p.instrument, p.instrument ? sourceById(p.instrument.source) : undefined, s.lang);
	return {
		title: fillTemplate(s.titleText.trim() ? s.titleText : DEFAULT_TITLE, vars),
		caption: fillTemplate(s.captionText.trim() ? s.captionText : DEFAULT_CAPTION, vars),
		subtitle: fillTemplate(s.titleSubText.trim() ? s.titleSubText : DEFAULT_SUBTITLE, vars),
	};
}

type MediaSlot = 'bg' | 'fg';

/** Шаг свечей, если хозяин дал свечи без инструмента: наименьшая разница соседних. */
/** Шкала цены — с запасом под включённые линии индикаторов: полосы Боллинджера и средние выходят за свечи окна. */
function rangeWithLines(range: PriceRange, ind: IndicatorFrame, s: Pick<ChartStyle, 'emaShow' | 'bbShow'>): PriceRange {
	let min = range.min;
	let max = range.max;
	const lists = [...(s.emaShow ? [ind.fast, ind.slow] : []), ...(s.bbShow ? [ind.upper, ind.lower] : [])];
	for (const list of lists) for (const v of list) if (typeof v === 'number' && Number.isFinite(v)) {
		if (v < min) min = v;
		if (v > max) max = v;
	}
	return min === range.min && max === range.max ? range : { ...range, min, max };
}

function stepOf(candles: readonly Candle[]): number {
	let step = 0;
	for (let i = 1; i < Math.min(candles.length, 50); i++) {
		const d = candles[i].t - candles[i - 1].t;
		if (d > 0 && (!step || d < step)) step = d;
	}
	return step;
}

class ChartLayer {
	readonly instance: LayerInstance;
	private raw: Record<string, unknown> = {};
	private props: Props | null = null;
	private dataKey = '';
	private rawCandles: unknown = undefined;
	/** Ролик: все загруженные свечи (с разгоном до `from`, если он есть). */
	private all: Candle[] = [];
	/** Ролик: разгон (последние `lead` свечей до `from`) + свечи периода. */
	private data: Candle[] = [];
	/** Ролик: свечей разгона в начале `data`. */
	private lead = 0;
	private feed: LiveFeed | null = null;
	/** Картинка или видео фона и переднего плана; `key` — ссылка на файл (JSON), по ней не грузим дважды. */
	private media: Record<MediaSlot, { key: string; media: LoadedMedia | null }> = { bg: { key: '', media: null }, fg: { key: '', media: null } };
	private disposed = false;
	private texts = { title: '', caption: '', subtitle: '' };
	/** База изменения за 24 ч для заголовка столбиком (add-chart-title-layout). */
	private readonly change24: Change24Feed;
	/** Элементы последнего кадра. */
	private shownElements: LayerElement[] = [];
	/** Живой режим: шкала, которую показали в прошлом кадре, и его `frame.now`. */
	private shown: PriceRange | null = null;
	private shownAt = 0;
	/** 3D-вид (часть `view3d`) — создаётся при первом 3D-стиле. */
	private view3d: ChartView3d | null = null;
	/** Хозяин просил замер (`props.measure`): стендам и проверкам доступны `stats3d` и `project3d`. */
	private measured = false;
	/** Слой звали `signals` (плашки, текст, правила): базе 24 ч и разгону индикаторов можно грузиться (Д6, Д7). */
	private signalsUsed = false;
	/** База изменения за 24 ч включена (строке заголовка или читателю `signals`). */
	private change24On = false;
	/** Ролик: разгон индикаторов — свечи до начала данных, не показываются (design Д6). */
	private warmup: Candle[] = [];
	private warmKey = '';
	private warmLoading: Promise<void> | null = null;
	/** Загрузка базы 24 ч и разгона, начатая первым читателем `signals`; `prepare` ролика её ждёт. */
	private signalsLoading: Promise<void> | null = null;
	/** Ряды индикаторов: один раз на набор закрытых свечей (разгон + данные) и параметров. */
	private series: { candles: Candle[]; key: string; value: IndicatorSeries } | null = null;
	/** Ролик: память свёртки состояний по сетке времени (design Д6). */
	private foldMemo: FoldMemo | null = null;
	/** Живой режим: состояния с гистерезисом — время последней проверки по `frame.now` и последние смены. */
	private liveEval: { at: number; hysteresis: Hysteresis; values: ValueMemo; changes: Record<string, { at: number; from: string }> } | null = null;
	/**
	 * Тик живого режима: нынешнее направление и последняя его смена (каждая сделка, не по сетке) — уходит в `changes.tick`
	 * каждого кадра до следующей смены, с временем кадра сделки (`at` — секунды кадра): цвет цены плашки — 0,3 с.
	 */
	private liveTick: { value: TickState | null; change: { at: number; from: string } | null } = { value: null, change: null };
	/** События живого режима (add-stream-reactions Д1): последний шаг (на часах хозяина), память и кольцо последних событий. */
	private liveEvents: { at: number; memo: EventMemo | null; list: LayerSignalEvent[] } | null = null;
	/** Живой режим: начало сжатия в часах пульса (`frame.now`, секунды) — пульс идёт только первые секунды сжатия; сжатия нет — `null`. */
	private liveSqueezeAt: number | null = null;
	private liveSqueezeOn = false;
	/** Последний ответ `signals(frame)`: тот же кадр и те же данные — тот же ответ без пересчёта. */
	private lastSignals: { key: string; value: LayerSignals } | null = null;
	/** Счётчик изменений данных и стиля — часть ключа кеша. */
	private rev = 0;

	constructor(private readonly env: LayerEnv) {
		this.change24 = new Change24Feed(env);
		const instance: LayerInstance & { stats3d: () => View3dStats | null; project3d: (objectId: string | null, local: Vec3) => { x: number; y: number; z: number } | null } = {
			draw: (ctx, frame) => this.draw(ctx, frame),
			update: (props) => this.update(props, false),
			elements: () => this.shownElements.map((e) => ({ ...e })),
			// Данные слоя на кадр (add-scene-widgets Д1): тот же кадр — тот же ответ, копия на каждый вызов.
			signals: (frame) => this.signals(frame),
			prepare: (frame) => this.prepare(frame),
			dispose: () => this.dispose(),
			// Замер (стенд, design Д16): время мира и переноса последнего 3D-кадра; только с `props.measure`.
			stats3d: () => this.view3d?.stats ?? null,
			// Проекция точки мира в пиксели кадра (пробы тумана и пола, `scripts/plugin-cases/world3d.mjs`); только с `props.measure`.
			project3d: (objectId, local) => (this.measured ? this.view3d?.project(objectId, local) ?? null : null),
		};
		this.instance = instance;
		env.signal?.addEventListener?.('abort', () => this.dispose(), { once: true });
	}

	async update(props: Record<string, unknown>, first: boolean): Promise<void> {
		if (this.disposed) return;
		// Ключей, которых нет, update не трогает: `update({ style })` меняет только стиль.
		const raw = first ? { ...(isRecord(props) ? props : {}) } : { ...this.raw, ...(isRecord(props) ? props : {}) };
		const next = readProps(raw, this.env);
		const key = dataKeyOf(next);
		this.measured = raw.measure === true;
		// 3D: часть сборки грузится до первого кадра; плоский вид освобождает контекст WebGL.
		if (next.style.view === '3d') {
			this.view3d ??= new ChartView3d(this.env);
			this.view3d.clock = raw.measure === true && typeof globalThis.performance?.now === 'function' ? () => globalThis.performance.now() : null;
			await this.view3d.load(next.style.lang);
		} else this.view3d?.release();
		try {
			await Promise.all([this.loadMedia('bg', next.style.bgMedia), this.loadMedia('fg', next.style.fgMedia)]);
			if (first || key !== this.dataKey || (next.mode === 'interval' && raw.candles !== this.rawCandles)) {
				await this.loadData(next, raw.candles);
			}
			this.raw = raw;
			this.props = next;
			this.dataKey = key;
			this.texts = textsOf(next);
			this.applyLead(next);
			this.instance.duration = next.mode === 'interval' ? next.duration : undefined;
			// Разгон индикаторов ролика — до первого кадра, пока линии включены (в плоском виде и в 3D) или слой
			// звали `signals` (design Д6).
			if (next.mode === 'interval' && (needsIndicators(next.style) || this.signalsUsed)) await this.loadWarmup(next);
			// База изменения за 24 ч: строке заголовка или читателю `signals`; ролик — ждём загрузки до первого кадра,
			// живой — опрос в сторонке.
			await this.prepareTitleData(next, this.signalsUsed);
			this.rev++;
		} finally {
			this.syncPlayback();
		}
	}

	/**
	 * Данные строк заголовка столбиком (add-chart-title-layout): загрузка только когда стиль их показывает.
	 * Ролик — часовые свечи за период (без `from`/`to` — по времени свечей, которые дал хозяин); живой —
	 * тикер источника или часовые свечи, опрос.
	 */
	private async prepareTitleData(p: Props, forSignals = false): Promise<void> {
		this.change24On = needsChange24(p.style) || forSignals;
		if (!this.change24On) {
			if (p.mode !== 'interval') this.change24.startLive(null);
			else await this.change24.prepareInterval(null, null, null);
			return;
		}
		if (p.mode !== 'interval') {
			this.change24.startLive(p.instrument);
			return;
		}
		if (!p.instrument) {
			// Свечи дал хозяин, а спросить историю не у кого.
			this.change24.noteOnce('График: изменение за 24 ч недоступно — у слоя нет инструмента, нечего спросить у источника');
			await this.change24.prepareInterval(null, null, null);
			return;
		}
		const all = this.all;
		const last = all.length ? all[all.length - 1] : null;
		const step = intervalMs(p.instrument.interval);
		const from = p.from ?? all[0]?.t ?? null;
		const to = p.to ?? (last && step > 0 ? last.t + step : null);
		await this.change24.prepareInterval(p.instrument, from, to);
	}

	/**
	 * Строка изменения за 24 ч и направление последнего тика для заголовка столбика. Ролик — функция от `t`
	 * и истории (часов нет): время цены — открытие последней видимой свечи плюс пройденная доля её формирования;
	 * живой — часы хозяина (`frame.now`), без них — конец последней свечи.
	 */
	private titleData(p: Props, frame: LayerFrame, view: TimelineView | null, step: number): { change24: Change24 | null; tickUp: boolean | null } {
		const s = p.style;
		const out: { change24: Change24 | null; tickUp: boolean | null } = { change24: null, tickUp: null };
		const list = p.mode === 'interval' ? (view ? view.visible : []) : this.feed?.candles ?? [];
		const last = list.length ? list[list.length - 1] : null;
		if (!last) return out;
		const utcOffset = p.utcOffset ?? s.utcOffset ?? DEFAULT_UTC_OFFSET;
		if (p.mode === 'interval') {
			if (needsTick(s)) out.tickUp = tickUpAt(this.data, p.duration, frame.t, s.windowSize, this.lead);
			if (needsChange24(s) && view) out.change24 = this.change24.at(p.instrument, last.t + (view.complete < this.data.length ? view.fraction : 1) * step, last.c, utcOffset);
		} else {
			if (needsTick(s)) out.tickUp = this.feed?.tickUp ?? null;
			if (needsChange24(s)) {
				const now = frame.now > 0 && Number.isFinite(frame.now) ? frame.now : last.t + step;
				out.change24 = this.change24.at(p.instrument, now, last.c, utcOffset);
			}
		}
		return out;
	}

	/**
	 * Разгон индикаторов ролика (design Д6): 120 свечей до начала периода отдельной загрузкой — не показываются
	 * и отдельно от «Старт с». Не загрузились — без разгона: значения `null`, пока своих свечей не хватит.
	 */
	private async loadWarmup(p: Props): Promise<void> {
		const inst = p.instrument;
		const from = p.from;
		const ms = inst ? intervalMs(inst.interval) : 0;
		if (!inst || from === null || !(ms > 0)) {
			this.warmKey = 'none';
			return;
		}
		const key = JSON.stringify([inst.source, inst.group, inst.symbol, inst.interval, from]);
		if (this.warmKey === key) return this.warmLoading ?? Promise.resolve();
		const task = (async () => {
			try {
				const got = await loadCandles(inst, from - WARMUP_CANDLES * ms, from, this.env);
				if (this.disposed) return;
				this.warmup = got;
				this.series = null;
				this.foldMemo = null;
				this.rev++;
			} catch (e) {
				if (!(e instanceof Error && e.name === 'AbortError') && !this.disposed) this.env.log('warn', `График: свечи разгона индикаторов не загрузились — индикаторы с начала периода (${message(e)})`);
			} finally {
				this.warmLoading = null;
			}
		})();
		this.warmLoading = task;
		this.warmKey = key;
		await task;
	}

	/** Ролик: закрытые свечи индикаторов — разгон индикаторов + данные слоя, по возрастанию; `offset` — где в них начинаются данные слоя. */
	private history(): { candles: Candle[]; offset: number } {
		const data = this.data;
		if (!this.warmup.length || !data.length) return { candles: data, offset: 0 };
		const all = stitch([...this.warmup, ...data]);
		let offset = 0;
		while (offset < all.length && all[offset].t < data[0].t) offset++;
		return { candles: all, offset };
	}

	/** Ряды индикаторов по закрытым свечам (кеш по набору свечей и параметрам стиля). */
	private seriesOf(s: ChartStyle, candles: Candle[]): IndicatorSeries {
		const params = indicatorParamsOf(s);
		const key = JSON.stringify(params);
		if (this.series && this.series.candles === candles && this.series.key === key) return this.series.value;
		const value = indicatorSeries(candles, params);
		this.series = { candles, key, value };
		return value;
	}

	/** Ролик в момент `time`: сколько закрылось, цена пути формирования и живая свеча (в координатах истории). */
	private videoFrame(p: Props, offset: number, time: number): { at: number; price: number | null; live: Candle | null; fraction: number } {
		const data = this.data;
		const n = data.length;
		if (!n) return { at: offset, price: null, live: null, fraction: 0 };
		const { complete, fraction } = timelinePoint(n, p.duration, time, this.lead);
		if (complete < n) {
			const live = formingCandle(data[complete], fraction);
			return { at: offset + complete, price: live.c, live, fraction };
		}
		// Всё закрылось: последняя свеча — текущая, до закрытия 0.
		return { at: offset + n, price: data[n - 1].c, live: data[n - 1], fraction: 1 };
	}

	/** Конец свечи, открытой в `t`: месяц — календарный. */
	private static candleEnd(t: number, interval: string | undefined): number {
		if (interval === '1M') {
			const d = new Date(t);
			return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
		}
		return t + (interval ? intervalMs(interval) : 0);
	}

	/** Знаков у цены — как у шкалы графика: по шагу инструмента, иначе около пяти значащих цифр. */
	private static priceDigitsOf(s: ChartStyle, inst: ChartInstrument | null, price: number): number {
		const auto = s.priceDecimals === 'auto';
		const tick = inst?.tick ?? null;
		if (auto && tick !== null && tick > 0 && Number.isFinite(tick)) return decimalsOf(tick);
		return auto ? Math.max(0, significantDecimals(price)) : Number(s.priceDecimals);
	}

	/**
	 * Поток данных живого режима (design Д8): `loading` — истории ещё нет, `error` — источник отказал, `closed` —
	 * рынок закрыт (Мосбиржа: ночь и выходные по Москве), `stale` — обновлений нет дольше max(30 с, 2 × опрос).
	 */
	private feedState(p: Props, now: number): FeedState {
		const feed = this.feed;
		if (!feed) return 'loading';
		if (feed.state === 'loading') return 'loading';
		if (feed.state === 'error') return 'error';
		const src = p.instrument ? sourceById(p.instrument.source) : undefined;
		if (src && src.roundTheClock === false && now > 0) {
			const d = new Date(now + MSK);
			const day = d.getUTCDay();
			if (day === 6 || day === 0 || d.getUTCHours() < 9) return 'closed';
		}
		const limit = Math.max(30_000, 2 * (src?.pollMs ?? 5_000));
		if (now > 0 && feed.updatedAt > 0 && now - feed.updatedAt > limit) return 'stale';
		return 'live';
	}

	/**
	 * Данные слоя на кадр (add-scene-widgets Д1, Д4–Д8). Ролик — функция от `t` и истории: состояния с
	 * гистерезисом — свёртка по сетке `evalMs` (`foldStates`: память вперёд, кадр раньше — с нуля); живой — цена и
	 * тик каждый кадр, состояния по сетке `frame.now`. Числа те же, что рисует кадр.
	 */
	private computeSignals(p: Props, frame: LayerFrame): LayerSignals {
		const s = p.style;
		const inst = p.instrument;
		const src = inst ? sourceById(inst.source) : undefined;
		const params = indicatorParamsOf(s);
		const thresholds = indicatorThresholdsOf(s);
		const vars = templateVars(inst, src, s.lang);
		const texts = { symbol: inst?.symbol ?? '', name: vars.name, source: vars.source, interval: inst?.interval ?? '', delay: vars.delay };
		const interval = inst?.interval;
		const stepMs = interval ? intervalMs(interval) : 0;
		const utcOffset = p.utcOffset ?? s.utcOffset ?? DEFAULT_UTC_OFFSET;
		const now = frame.now > 0 && Number.isFinite(frame.now) ? frame.now : 0;

		let numbers: MarketNumbers | null = null;
		let hysteresis: Hysteresis;
		let changes: Record<string, { at: number; from: string }>;
		let feed: FeedState;
		let price: number | null = null;
		let live: Candle | null = null;
		let closed = 0;
		let tick: TickState | null = null;
		let change24: Change24 | null = null;
		let time: number | null = null;
		let events: LayerSignalEvent[] = [];
		// Шаг состояний живого режима в этом кадре — тогда же считаются события (по состояниям той же точки).
		let evaluated = false;
		/** Ряд закрытых свечей живого режима — полоса и ATR последней закрытой для событий. */
		let closedSeries: IndicatorSeries | null = null;
		/** Свечи ленты живого режима: закрытые и живая (последняя) — `candles` кадра событий. */
		let liveCandles: readonly Candle[] = [];
		// Пункт событий (add-stream-reactions Д1): поле «Пункт» пресета → шаг цены инструмента → по знакам цены (как у шкалы).
		const pointAt = (price: number | null): number | null => {
			if (s.point > 0) return s.point;
			if (inst && inst.tick && inst.tick > 0) return inst.tick;
			if (price === null) return null;
			const digits = ChartLayer.priceDigitsOf(s, inst, price);
			return digits >= 4 ? 0.0001 : digits === 3 ? 0.01 : 1;
		};
		const eventParams = eventParamsOf(s);

		if (p.mode === 'interval') {
			const { candles, offset } = this.history();
			const series = this.seriesOf(s, candles);
			const vf = this.videoFrame(p, offset, frame.t);
			numbers = candles.length ? marketNumbers(series, { at: vf.at, price: vf.price, live: vf.live, window: s.windowSize }, params) : null;
			const pumpSec = eventParams.pumpWindowSec;
			const fold = foldStates(
				series,
				params,
				thresholds,
				s.evalMs,
				frame.t,
				(g) => {
					const f = this.videoFrame(p, offset, g);
					const lastIdx = f.at - 1;
					return {
						at: f.at,
						price: f.price,
						live: f.live,
						window: s.windowSize,
						tick: f.price === null ? null : tickUpAt(this.data, p.duration, g, s.windowSize, this.lead) ? 'up' : 'down',
						// События (Д1): цена W назад — по пути формирования свечи (повторяемо, грубее живого), история — от начала ролика.
						events: {
							candles: series.candles,
							point: pointAt(f.price),
							atr: series.atr[lastIdx]?.value ?? null,
							band: series.boll[lastIdx] ?? { upper: null, lower: null },
							priceAgo: g >= pumpSec ? this.videoFrame(p, offset, g - pumpSec).price : null,
							historySec: g,
							window: s.windowSize,
							intervalMs: stepMs > 0 ? stepMs : null,
							ready: f.at >= s.minCandles && f.price !== null,
						},
					};
				},
				`${this.series?.key ?? ''}#${this.rev}`,
				this.foldMemo,
				eventParams,
			);
			this.foldMemo = fold.memo;
			hysteresis = fold.hysteresis;
			changes = fold.changes;
			events = fold.events;
			// Ролик: в момент `t` есть свеча — `live`, иначе `closed` (design Д8).
			feed = vf.price === null ? 'closed' : 'live';
			price = vf.price;
			live = vf.live;
			closed = vf.at;
			if (live && stepMs > 0) {
				// Время истории в момент `t` — как у строки изменения заголовка (то же число изменения за 24 ч).
				time = live.t + vf.fraction * stepMs;
				if (this.change24On && inst && price !== null) change24 = this.change24.at(inst, time, price, utcOffset);
			}
			// Тик — направление цвета цены «по тику» (`market/tick.ts`): тот же, что у заголовка столбиком.
			const up = price === null ? null : tickUpAt(this.data, p.duration, frame.t, s.windowSize, this.lead);
			tick = up === null ? null : up ? 'up' : 'down';
		} else {
			const list = this.feed?.candles ?? [];
			liveCandles = list;
			const at = Math.max(0, list.length - 1);
			live = list.length ? list[list.length - 1] : null;
			price = live ? live.c : null;
			closed = at;
			closedSeries = list.length ? this.seriesOf(s, list.slice(0, at)) : null;
			numbers = closedSeries ? marketNumbers(closedSeries, { at, price, live, window: s.windowSize }, params) : null;
			// Состояния — по сетке `frame.now` (design Д6): раз в `evalMs`; без часов — каждый кадр; часы назад — с нуля.
			const evalState = this.liveEval;
			const keep = evalState && now > 0 && now >= evalState.at;
			if (!numbers) {
				this.liveEval = null;
				this.liveTick = { value: null, change: null };
			}
			else if (!evalState || now === 0 || now < evalState.at || now - evalState.at >= s.evalMs) {
				// Прежние состояния — когда часы не ушли назад (или часов нет и состояние уже есть).
				const kept = evalState && (keep || now === 0) ? evalState : null;
				const step = stepStates(numbers, thresholds, kept ? kept.hysteresis : null, frame.t);
				// Тренд и RSI — с временем точки сетки (тик живого режима — ниже, каждой сделкой).
				const stepChanges = { ...(kept ? kept.changes : {}), ...step.changes };
				const values = stepValues(numbers, kept ? kept.values : null, null, frame.t, stepChanges);
				this.liveEval = { at: now, hysteresis: step.hysteresis, values, changes: stepChanges };
				evaluated = true;
			}
			hysteresis = this.liveEval?.hysteresis ?? { heat: 'normal', weather: 'active', squeeze: 'off' };
			changes = this.liveEval?.changes ?? {};
			feed = this.feedState(p, now);
			if (live) {
				// Часы источника — медиана (now − время сделки) по последним сделкам; без сделок — часы хозяина (design Д7).
				const times = this.feed?.tradeTimes ?? [];
				const lag = [...times].sort((a, b) => a - b);
				const offsetMs = now > 0 && lag.length ? now - (lag.length % 2 ? lag[(lag.length - 1) / 2] : (lag[lag.length / 2 - 1] + lag[lag.length / 2]) / 2) : 0;
				time = now > 0 ? now - offsetMs : live.t + stepMs;
				if (this.change24On && inst) change24 = this.change24.at(inst, time, live.c, utcOffset);
				const up = this.feed?.tickUp ?? null;
				tick = up === null || up === undefined ? null : up ? 'up' : 'down';
			}
			// Тик — каждая сделка, не по сетке: смена направления — с временем кадра (`at` — секунды кадра), для цвета
			// цены плашки (0,3 с); запись держится до следующей смены. Тика не стало (нет данных) — прежнее направление
			// забыто, новое направление — не смена.
			if (tick && this.liveTick.value && this.liveTick.value !== tick) this.liveTick.change = { at: frame.t, from: this.liveTick.value };
			if (tick) this.liveTick.value = tick;
			if (this.liveTick.change) changes = { ...changes, tick: this.liveTick.change };
		}

		const priceDigits = price !== null ? ChartLayer.priceDigitsOf(s, inst, price) : null;
		const point = pointAt(price);
		if (p.mode !== 'interval' && (evaluated || this.liveEvents === null)) {
			// События живого режима (add-stream-reactions Д1) — в точке шага состояний: цена W назад — по кольцу цен сделок,
			// история — сколько её есть; источник не готов (мало свечей, рынок закрыт, данных нет) — память с нуля.
			const pumpMs = eventParams.pumpWindowSec * 1000;
			const ready = closed >= s.minCandles && feed !== 'closed' && numbers !== null && closedSeries !== null;
			if (!ready || !closedSeries || !numbers) this.liveEvents = { at: now, memo: null, list: [] };
			else {
				const lastIdx = closed - 1;
				// `at` — число закрытых, `candles[at]` — живая свеча (как у ролика): ряд ленты целиком, а не только закрытые
				// (ревизия 2026-12-23: с рядом закрытых `candles[at]` был пуст — закрытие свечи, крупная свеча и серия в
				// живом режиме не объявлялись никогда). Полоса и ATR — по закрытым.
				const ef: EventFrame = {
					at: closed,
					price,
					candles: liveCandles,
					point,
					atr: closedSeries.atr[lastIdx]?.value ?? null,
					band: closedSeries.boll[lastIdx] ?? { upper: null, lower: null },
					priceAgo: this.feed ? this.feed.priceAgo(pumpMs, now) : null,
					historySec: this.feed ? this.feed.priceHistoryMs(now) / 1000 : 0,
					window: s.windowSize,
					intervalMs: stepMs > 0 ? stepMs : null,
					trend: trendOf(numbers),
					heat: hysteresis.heat,
					weather: hysteresis.weather,
					squeeze: hysteresis.squeeze,
				};
				const ev = stepEvents(ef, eventParams, this.liveEvents?.memo ?? null, frame.t);
				this.liveEvents = { at: now, memo: ev.memo, list: pushEvents(evaluated ? this.liveEvents?.list ?? [] : [], ev.events) };
			}
		}
		events = p.mode === 'interval' ? events : (this.liveEvents?.list ?? []);
		const quoteAsset = src?.roundTheClock === false ? 'RUB' : inst ? (pairCodes(inst.title, inst.symbol)?.[1] ?? null) : null;
		const countdown = live && time !== null ? Math.max(0, (ChartLayer.candleEnd(live.t, interval) - time) / 1000) : null;
		const sf: SignalsFrame = {
			known: feed !== 'loading' && feed !== 'error',
			ready: closed >= s.minCandles && feed !== 'closed',
			numbers,
			trend: trendOf(numbers),
			hysteresis,
			changes,
			price,
			priceDigits,
			tick,
			change24,
			live,
			time,
			countdown,
			intervalMs: stepMs > 0 ? stepMs : null,
			point,
			quoteAsset,
			feed,
			texts,
			events,
		};
		return signalsOf(sf);
	}

	/** Данные кадра по кешу (тот же кадр и те же данные — тот же ответ) — для `signals()` и линий индикаторов; без побочных эффектов. */
	private frameSignals(p: Props, frame: LayerFrame): LayerSignals {
		const key = `${p.mode}|${frame.t}|${frame.now}|${this.rev}|${this.feed?.version ?? 0}`;
		if (this.lastSignals?.key !== key) this.lastSignals = { key, value: this.computeSignals(p, frame) };
		return this.lastSignals.value;
	}

	/**
	 * `signals(frame)`: с первым читателем база 24 ч и разгон индикаторов грузятся и без строки заголовка
	 * (design Д6, Д7). Копия на каждый вызов; тот же кадр — те же данные.
	 */
	private signals(frame: LayerFrame): LayerSignals {
		const p = this.props;
		if (!p || this.disposed) return noSignals('loading');
		this.signalsUsed = true;
		if (!this.signalsLoading && (!this.change24On || (p.mode === 'interval' && this.warmKey === '' && !this.warmLoading))) {
			const task: Promise<void> = this.prepareTitleData(p, true)
				.then(() => (p.mode === 'interval' ? this.loadWarmup(p) : undefined))
				.catch(() => {})
				.finally(() => {
					if (this.signalsLoading === task) this.signalsLoading = null;
				});
			this.signalsLoading = task;
		}
		const value = this.frameSignals(p, frame);
		return { ...value, values: { ...value.values }, states: { ...value.states }, changes: { ...value.changes }, events: value.events.map((e) => ({ ...e, ...(e.data ? { data: { ...e.data } } : {}) })) };
	}

	/**
	 * Линии индикаторов по видимым слотам (add-chart-3d 6.1): закрытые свечи — точки рядов, живая (формирующаяся)
	 * — живая точка из данных слоя того же кадра (те же числа, что `signals(frame).values`).
	 */
	private indicatorFrame(p: Props, view: TimelineView, sig: LayerSignals, clock: number | null): IndicatorFrame | null {
		const s = p.style;
		const n = view.visible.length;
		const fast: (number | null)[] = [];
		const slow: (number | null)[] = [];
		const upper: (number | null)[] = [];
		const lower: (number | null)[] = [];
		const num = (id: string): number | null => (typeof sig.values[id] === 'number' ? (sig.values[id] as number) : null);
		let series: IndicatorSeries;
		let first: number;
		if (p.mode === 'interval') {
			const h = this.history();
			series = this.seriesOf(s, h.candles);
			first = h.offset + view.first;
		} else {
			const list = this.feed?.candles ?? [];
			series = this.seriesOf(s, list.slice(0, Math.max(0, list.length - 1)));
			first = list.length - n;
		}
		for (let j = 0; j < n; j++) {
			if (j === n - 1 && sig.values.price !== null) {
				fast.push(num('emaFast'));
				slow.push(num('emaSlow'));
				upper.push(num('bbUpper'));
				lower.push(num('bbLower'));
				continue;
			}
			const idx = first + j;
			if (idx < 0) {
				fast.push(null);
				slow.push(null);
				upper.push(null);
				lower.push(null);
				continue;
			}
			fast.push(idx + 1 >= s.emaFastPeriod ? series.fast[idx] : null);
			slow.push(idx + 1 >= s.emaSlowPeriod ? series.slow[idx] : null);
			upper.push(series.boll[idx]?.upper ?? null);
			lower.push(series.boll[idx]?.lower ?? null);
		}
		// Начало сжатия в часах пульса: ролик — время смены состояния свёртки (функция `t`); живой — смена записывается
		// в секундах кадра (`t`), а часы пульса — `now`: начало помним здесь, с первого кадра, где сжатие увидено.
		const squeeze = sig.states.squeeze === 'on';
		let squeezeAt: number | null = null;
		if (squeeze) {
			if (p.mode === 'interval') {
				const change = sig.changes.squeeze;
				squeezeAt = change && change.from === 'off' && Number.isFinite(change.at) ? change.at : null;
			} else {
				if (!this.liveSqueezeOn || this.liveSqueezeAt === null) this.liveSqueezeAt = clock;
				squeezeAt = this.liveSqueezeAt;
			}
		} else this.liveSqueezeAt = null;
		this.liveSqueezeOn = squeeze;
		return { fast, slow, upper, lower, squeeze, clock, squeezeAt };
	}

	/**
	 * Линии индикаторов кадра по видимым слотам — когда стиль их рисует (add-chart-3d 6.1, 6.2: плоский вид и
	 * 3D); иначе `null`. Ролик — окно `view` кадра; живой — окно свечей ленты. Числа — данные слоя того же кадра
	 * (`frameSignals`); пульс сжатия: ролик — от `t`, живой — от часов кадра (без часов — не пульсирует).
	 */
	private indicatorsOf(p: Props, frame: LayerFrame, view: TimelineView | null, visible: readonly Candle[]): IndicatorFrame | null {
		if (!needsIndicators(p.style)) return null;
		const tape: TimelineView = view ?? { visible: [...visible], first: Math.max(0, (this.feed?.candles ?? []).length - visible.length), complete: 0, fraction: 0, progress: 0 };
		const clock = p.mode === 'interval' ? frame.t : frame.now > 0 && Number.isFinite(frame.now) ? frame.now / 1000 : null;
		return this.indicatorFrame(p, tape, this.frameSignals(p, frame), clock);
	}

	/**
	 * Тренд рынка в момент ролика `time` (−1…1) — те же ряды, что у `signals(frame)` (закрытые свечи без текущей
	 * цены, `trendOfNumbers`): для свечения пола и «настроения» 3D.
	 */
	private trendAtTime(p: Props, time: number): number {
		const { candles, offset } = this.history();
		if (!candles.length) return 0;
		const vf = this.videoFrame(p, offset, time);
		const n = marketNumbers(this.seriesOf(p.style, candles), { at: vf.at, price: vf.price, live: vf.live, window: p.style.windowSize }, indicatorParamsOf(p.style));
		const t = trendOfNumbers(n);
		return t === 'bull' ? 1 : t === 'bear' ? -1 : 0;
	}

	private async loadData(next: Props, rawCandles: unknown): Promise<void> {
		this.series = null;
		this.foldMemo = null;
		this.liveEval = null;
		this.liveTick = { value: null, change: null };
		this.liveEvents = null;
		if (next.mode === 'live') {
			this.feed?.dispose();
			this.feed = null;
			this.all = [];
			this.rawCandles = undefined;
			this.shown = null;
			if (!next.instrument) return;
			const feed = new LiveFeed(needSource(next.instrument.source), next.instrument, this.env);
			this.feed = feed;
			await feed.start();
			return;
		}
		let data: Candle[] = [];
		if (next.candles) data = next.candles;
		else if (next.instrument && next.from !== null && next.to !== null) {
			data = await loadCandles(next.instrument, next.from, next.to, this.env);
			const start = next.lead > 0 ? leadInStart(next.instrument, next.from, next.lead, next.style) : next.from;
			// Разгон — отдельной загрузкой: потолок периода он не трогает, а его ошибка — не ошибка ролика.
			if (start < next.from) {
				try {
					data = stitch([...(await loadCandles(next.instrument, start, next.from, this.env)), ...data]);
				} catch (e) {
					this.env.log('warn', `График: свечи до начала периода не загрузились — старт с пустого края (${message(e)})`);
				}
			}
		}
		// Новые данные — только после удачной загрузки: при ошибке остаётся прежний кадр.
		this.feed?.dispose();
		this.feed = null;
		this.all = data;
		this.rawCandles = rawCandles;
		this.warmup = [];
		this.warmKey = '';
	}

	/** Разгон «Старт с»: из свечей до `from` остаются последние round(lead × windowSize). */
	private applyLead(p: Props): void {
		if (p.mode !== 'interval') {
			this.data = [];
			this.lead = 0;
			return;
		}
		const all = this.all;
		let i = 0;
		if (p.from !== null) {
			const from = p.from;
			while (i < all.length && all[i].t < from) i++;
		}
		const keep = Math.min(i, leadCount(p.lead, p.style.windowSize));
		this.data = i - keep > 0 ? all.slice(i - keep) : all;
		this.lead = keep;
	}

	private async loadMedia(slot: MediaSlot, ref: LayerFileRef | null): Promise<void> {
		const key = ref ? JSON.stringify(ref) : '';
		const cur = this.media[slot];
		if (key === cur.key) return;
		closeMedia(cur.media);
		cur.key = key;
		cur.media = null;
		if (!ref) return;
		const what = slot === 'bg' ? 'фона' : 'переднего плана';
		if (!this.env.fileUrl) {
			this.env.log('warn', `График: хозяин не даёт файлы — без картинки ${what}`);
			return;
		}
		try {
			const media = await openMedia(await this.env.fileUrl(ref));
			if (this.media[slot].key === key && !this.disposed) this.media[slot].media = media;
			else closeMedia(media);
		} catch (e) {
			this.env.log('warn', `График: файл ${what} не открылся — ${message(e)}`);
		}
	}

	/** Видео играет только в живом режиме; в ролике кадр ставит `prepare`. */
	private syncPlayback(): void {
		const live = !this.disposed && this.props?.mode === 'live';
		for (const slot of ['bg', 'fg'] as const) setPlaying(this.media[slot].media, live);
	}

	private videos(): LoadedMedia[] {
		return [this.media.bg.media, this.media.fg.media].filter((m): m is LoadedMedia => m?.kind === 'video');
	}

	/** Ролик: видео — к `t` по кругу, ждём готовый кадр; база 24 ч и разгон для `signals` — до кадра. Живой режим — сразу. */
	async prepare(frame: LayerFrame): Promise<void> {
		if (this.disposed || this.props?.mode !== 'interval') return;
		if (this.signalsLoading) await this.signalsLoading;
		if (this.props.style.view === '3d') await this.view3d?.load(this.props.style.lang);
		await Promise.all(this.videos().map((m) => seekVideo(m, frame.t)));
	}

	/**
	 * Шкала живого графика: к окну свечей плавно по `frame.now` (`easeRange`). Хозяин без часов
	 * (`now` ≤ 0) — сразу окно, как раньше.
	 */
	private liveRange(target: PriceRange, now: number): PriceRange {
		if (!(now > 0) || !Number.isFinite(now)) {
			this.shown = null;
			return target;
		}
		const range = easeRange(this.shown, target, this.shown ? now - this.shownAt : 0);
		this.shown = Number.isFinite(range.min) && Number.isFinite(range.max) ? range : null;
		this.shownAt = now;
		return range;
	}

	private draw(ctx: LayerContext2D, frame: LayerFrame): void {
		const p = this.props;
		if (!p) return;
		const s = p.style;
		const inst = p.instrument;
		const en = s.lang === 'en';
		let visible: Candle[];
		let prevT: number | null;
		let range: PriceRange;
		let baseOpen: number | null;
		let text = en ? 'no data' : 'нет данных';
		let step: number;
		let view: TimelineView | null = null;

		if (s.view === '3d' && this.view3d) {
			this.draw3d(ctx, frame, p, text);
			return;
		}

		// Оба режима рисуются одним `drawChart` — свеча живого графика и свеча ролика одинаковы.
		// Различие — откуда окно и шкала: ролик — функция от `t`, живой — последнее состояние ленты.
		if (p.mode === 'interval') {
			view = timelineAt(this.data, p.duration, frame.t, s.windowSize, this.lead);
			visible = view.visible;
			prevT = view.first > 0 ? this.data[view.first - 1].t : null;
			range = smoothRangeAt(this.data, p.duration, frame.t, s.windowSize, this.lead);
			// Изменение в заголовке — от открытия периода, не разгона.
			baseOpen = this.data.length > this.lead ? this.data[this.lead].o : null;
			step = inst ? intervalMs(inst.interval) : stepOf(this.data);
			// Предпросмотр без `prepare`: видео догоняет `t` само (при сборке ролика оно уже на месте).
			for (const m of this.videos()) nudgeVideo(m, frame.t);
		} else {
			const list = this.feed?.candles ?? [];
			const first = Math.max(0, list.length - Math.floor(s.windowSize));
			visible = list.slice(first);
			prevT = first > 0 ? list[first - 1].t : null;
			range = this.liveRange(rangeOf(visible), frame.now);
			baseOpen = visible.length ? visible[0].o : null;
			step = inst ? intervalMs(inst.interval) : stepOf(list);
			if (this.feed?.state === 'loading') text = en ? 'loading…' : 'загрузка…';
			else if (this.feed?.state === 'error') text = this.feed.error;
		}

		// Линии индикаторов за свечами (add-chart-3d 6.1): когда включены; числа — те же, что `signals(frame)`
		// того же кадра. Шкала цены плоского вида — с запасом под включённые линии (полосы Боллинджера выходят
		// за свечи). Пульс сжатия: ролик — от `t`, живой — от часов кадра (без часов — не пульсирует).
		const indicators = this.indicatorsOf(p, frame, view, visible);
		if (indicators) range = rangeWithLines(range, indicators, s);

		// Заголовок столбиком: изменение за 24 ч и тик (строке не нужны — null, без расчёта).
		const titleData = this.titleData(p, frame, view, step);
		this.shownElements = drawChart(ctx, frame, {
			style: s,
			visible,
			prevT,
			range,
			intervalMs: step,
			utcOffset: p.utcOffset ?? s.utcOffset ?? DEFAULT_UTC_OFFSET,
			title: this.texts.title,
			caption: this.texts.caption,
			tick: inst?.tick ?? null,
			baseOpen,
			subtitle: this.texts.subtitle,
			change24: titleData.change24,
			tickUp: titleData.tickUp,
			message: text,
			// Пламя восковых свечей: ролик — от `t`, живой — от `frame.now` (без часов — не дрожит);
			// формирующаяся свеча живого графика дрожит сильнее.
			clock: p.mode === 'interval' ? { time: frame.t, formingLast: false } : { time: frame.now > 0 && Number.isFinite(frame.now) ? frame.now / 1000 : 0, formingLast: true },
			bgMedia: frameOf(this.media.bg.media),
			fgMedia: frameOf(this.media.fg.media),
			indicators,
		});
	}

	/** 3D-кадр (`view3d.ts`): данные те же, что у плоского вида. */
	private draw3d(ctx: LayerContext2D, frame: LayerFrame, p: Props, emptyText: string): void {
		const s = p.style;
		const inst = p.instrument;
		const en = s.lang === 'en';
		const live = p.mode === 'live' ? this.feed?.candles ?? [] : [];
		let text = emptyText;
		if (p.mode === 'live' && this.feed?.state === 'loading') text = en ? 'loading…' : 'загрузка…';
		else if (p.mode === 'live' && this.feed?.state === 'error') text = this.feed.error;
		if (p.mode === 'interval') for (const m of this.videos()) nudgeVideo(m, frame.t);
		const view = p.mode === 'interval' ? timelineAt(this.data, p.duration, frame.t, s.windowSize, this.lead) : null;
		const baseOpen = p.mode === 'interval' ? (this.data.length > this.lead ? this.data[this.lead].o : null) : live.length ? live[Math.max(0, live.length - Math.floor(s.windowSize))].o : null;
		const stepMs = inst ? intervalMs(inst.interval) : stepOf(p.mode === 'interval' ? this.data : live);
		// Заголовок — тот же, что в плоском виде (в строку и столбиком), данные строк — те же.
		const titleData = this.titleData(p, frame, view, stepMs);
		this.view3d!.draw(ctx, frame, {
			style: s,
			mode: p.mode,
			data: this.data,
			duration: p.duration,
			lead: this.lead,
			live,
			intervalMs: stepMs,
			tick: inst?.tick ?? null,
			title: this.texts.title,
			subtitle: this.texts.subtitle,
			caption: this.texts.caption,
			baseOpen: view && !view.visible.length ? null : baseOpen,
			change24: titleData.change24,
			tickUp: titleData.tickUp,
			message: text,
			bgMedia: frameOf(this.media.bg.media),
			fgMedia: frameOf(this.media.fg.media),
			// Линии индикаторов и состояния рынка (6.2): данные слоя того же кадра, что в плоском виде.
			indicators: this.indicatorsOf(p, frame, view, p.mode === 'live' ? live.slice(Math.max(0, live.length - Math.floor(s.windowSize))) : []),
			signals: this.frameSignals(p, frame),
			trendAtTime: (time) => this.trendAtTime(p, time),
		});
		this.shownElements = this.view3d!.elements();
	}

	dispose(): void {
		this.disposed = true;
		this.view3d?.dispose();
		this.view3d = null;
		this.feed?.dispose();
		this.feed = null;
		this.change24.dispose();
		for (const slot of ['bg', 'fg'] as const) {
			closeMedia(this.media[slot].media);
			this.media[slot] = { key: '', media: null };
		}
	}
}

async function create(props: Record<string, unknown>, env: LayerEnv): Promise<LayerInstance> {
	const layer = new ChartLayer(env);
	try {
		await layer.update(props, true);
	} catch (e) {
		layer.dispose();
		throw e;
	}
	return layer.instance;
}

export default { type: 'chart', create } satisfies LayerModule;
