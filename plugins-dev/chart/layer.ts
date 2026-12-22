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
//     нормализация и правка по пути поля.
//
// 3D-вид (`style.view: '3d'`, add-chart-3d design Д3–Д6): мир `style.world` рисует 3D-движок из
// части сборки `view3d.part.js` — её грузит хозяин (`env.loadPart('view3d')`) только для 3D-стиля;
// `update`/`create` ждут загрузку, `prepare` ролика — тоже. Нет `loadPart` или нет WebGL2 — вместо
// мира сообщение. Подробности — `view3d.ts`.
//
// Экземпляр (договор LayerInstance): draw, duration (ролик), update, elements, prepare, dispose.
//   - elements() — прямоугольники элементов последнего кадра в координатах кадра (как frame.width/
//     height): `background`, `chart`, `volume`, `priceScale`, `timeScale`, `title`, `caption`; снизу
//     вверх; скрытые стилем не отдаются; до первого кадра — пусто.
//   - prepare(frame) — ролик: видео фона и переднего плана перематываются к `t mod длительность`;
//     хозяин ждёт его перед draw при сборке ролика. Живой режим — сразу (видео играет само).
//
// Настройки слоя (`props`, design Р4): { instrument?, mode?: 'live' | 'interval', from?, to? (мс UTC),
// duration? (с), candles? (свечи, загруженные хозяином), lead? (0…1), utcOffset? (часы), style? }.
// В `instrument` хозяин передаёт и `title`, `tick` из `listInstruments` — название на графике и
// число знаков цены.
//   - «Старт с» (`lead`): свечи раньше `from` — разгон; слой оставляет последние
//     round(lead × windowSize), в первом кадре ролика окно кончается первой свечой периода.
//   - Пояс подписей — `utcOffset`; нет — пояс старого стиля (`style.utcOffset`), иначе UTC+3.
//   - Заголовок и подпись — шаблоны стиля (`titleText`, `captionText`, правила — `texts.ts`).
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

import type { LayerContext2D, LayerElement, LayerEnv, LayerFileRef, LayerFrame, LayerInstance, LayerModule } from '../../kit/plugin/contract';
import { loadCandles, needSource } from './data';
import { intervalMs } from './intervals';
import { LiveFeed, type PriceRange, easeRange } from './live';
import { type LoadedMedia, closeMedia, frameOf, nudgeVideo, openMedia, seekVideo, setPlaying } from './media';
import { candleOf, stitch } from './net';
import { drawChart } from './render';
import { sourceById } from './sources';
import { type ChartStyle, DEFAULT_CAPTION, DEFAULT_TITLE, readStyle } from './style';
import { ChartView3d, type View3dStats } from './view3d';
import { fillTemplate, templateVars } from './texts';
import { rangeOf, smoothRangeAt, timelineAt } from './timeline';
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

/** Длительность ролика, если хозяин её не задал, с. */
const DEFAULT_DURATION = 30;
/** Пояс подписей, если его не дали ни хозяин, ни старый стиль: UTC+3 (Москва). */
const DEFAULT_UTC_OFFSET = 3;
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

/** Заголовок и подпись по шаблонам стиля. */
function textsOf(p: Props): { title: string; caption: string } {
	const s = p.style;
	const vars = templateVars(p.instrument, p.instrument ? sourceById(p.instrument.source) : undefined, s.lang);
	return {
		title: fillTemplate(s.titleText.trim() ? s.titleText : DEFAULT_TITLE, vars),
		caption: fillTemplate(s.captionText.trim() ? s.captionText : DEFAULT_CAPTION, vars),
	};
}

type MediaSlot = 'bg' | 'fg';

/** Шаг свечей, если хозяин дал свечи без инструмента: наименьшая разница соседних. */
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
	private texts = { title: '', caption: '' };
	/** Элементы последнего кадра. */
	private shownElements: LayerElement[] = [];
	/** Живой режим: шкала, которую показали в прошлом кадре, и его `frame.now`. */
	private shown: PriceRange | null = null;
	private shownAt = 0;
	/** 3D-вид (часть `view3d`) — создаётся при первом 3D-стиле. */
	private view3d: ChartView3d | null = null;

	constructor(private readonly env: LayerEnv) {
		const instance: LayerInstance & { stats3d: () => View3dStats | null } = {
			draw: (ctx, frame) => this.draw(ctx, frame),
			update: (props) => this.update(props, false),
			elements: () => this.shownElements.map((e) => ({ ...e })),
			prepare: (frame) => this.prepare(frame),
			dispose: () => this.dispose(),
			// Замер (стенд, design Д16): время мира и переноса последнего 3D-кадра; только с `props.measure`.
			stats3d: () => this.view3d?.stats ?? null,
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
		} finally {
			this.syncPlayback();
		}
	}

	private async loadData(next: Props, rawCandles: unknown): Promise<void> {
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

	/** Ролик: видео — к `t` по кругу, ждём готовый кадр. Живой режим — сразу. */
	async prepare(frame: LayerFrame): Promise<void> {
		if (this.disposed || this.props?.mode !== 'interval') return;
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

		if (s.view === '3d' && this.view3d) {
			this.draw3d(ctx, frame, p, text);
			return;
		}

		// Оба режима рисуются одним `drawChart` — свеча живого графика и свеча ролика одинаковы.
		// Различие — откуда окно и шкала: ролик — функция от `t`, живой — последнее состояние ленты.
		if (p.mode === 'interval') {
			const view = timelineAt(this.data, p.duration, frame.t, s.windowSize, this.lead);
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
			message: text,
			// Пламя восковых свечей: ролик — от `t`, живой — от `frame.now` (без часов — не дрожит);
			// формирующаяся свеча живого графика дрожит сильнее.
			clock: p.mode === 'interval' ? { time: frame.t, formingLast: false } : { time: frame.now > 0 && Number.isFinite(frame.now) ? frame.now / 1000 : 0, formingLast: true },
			bgMedia: frameOf(this.media.bg.media),
			fgMedia: frameOf(this.media.fg.media),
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
		this.view3d!.draw(ctx, frame, {
			style: s,
			mode: p.mode,
			data: this.data,
			duration: p.duration,
			lead: this.lead,
			live,
			intervalMs: inst ? intervalMs(inst.interval) : stepOf(p.mode === 'interval' ? this.data : live),
			tick: inst?.tick ?? null,
			title: this.texts.title,
			caption: this.texts.caption,
			baseOpen: view && !view.visible.length ? null : baseOpen,
			message: text,
			bgMedia: frameOf(this.media.bg.media),
			fgMedia: frameOf(this.media.fg.media),
		});
		this.shownElements = this.view3d!.elements();
	}

	dispose(): void {
		this.disposed = true;
		this.view3d?.dispose();
		this.view3d = null;
		this.feed?.dispose();
		this.feed = null;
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
