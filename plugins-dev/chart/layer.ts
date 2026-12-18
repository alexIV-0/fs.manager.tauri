// Плагин «График» (chart 0.1) — слой сцены `layer.js` (openspec/changes/add-chart-plugin). Только
// слой: нода «Ролик графика» потом встанет рядом. Один код рисует на сайте (инструмент «Графики»,
// редактор стрима) и в программе (скрытое окно эфира); сеть, файлы и холст даёт хозяин.
//
// Наружу (именованные экспорты — для хозяина, который знает плагин, design Р1):
//   default            { type: 'chart', create } — LayerModule;
//   sources            справочник источников: id, название, задержка, интервалы;
//   listGroups(источник, env), listInstruments(источник, группа, env) — каскад;
//   loadCandles(инструмент, from, to, env, onProgress?) — история по страницам; MAX_CANDLES — потолок;
//     ошибки — ChartSourceError (сообщение начинается с названия источника) и ChartCapError
//     (name 'ChartCapError', code 'too-many-candles');
//   styleFields, styleGroups, styleFileFields, defaultStyle, normalizeStyle, presets — стиль;
//   INTERVALS — общие обозначения интервалов; timelineAt — что видно в кадре ролика;
//   MAX_BASE_CANDLES — потолок 1s-свечей для интервалов, собранных из 1s (Binance 5s–30s);
//   openLiveFeed(инструмент, env) — живая лента свечей без рисования (`candles`, `dispose()`).
//
// Настройки слоя (`props`, design Р4): { instrument?, mode?: 'live' | 'interval', from?, to? (мс UTC),
// duration? (с), candles? (свечи периода, загруженные хозяином), style? }. В `instrument` хозяин
// передаёт и `title`, `tick` из `listInstruments` — название на графике и число знаков цены.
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
//   - Картинка фона (`style.bgImage` — LayerFileRef) грузится в create/update через `env.fileUrl`,
//     в draw не ждём ничего.

import type { LayerContext2D, LayerEnv, LayerFrame, LayerInstance, LayerModule } from '../../kit/plugin/contract';
import { loadCandles, needSource } from './data';
import { intervalMs } from './intervals';
import { LiveFeed, type PriceRange, easeRange } from './live';
import { candleOf, stitch } from './net';
import { type BackgroundImage, drawChart } from './render';
import { sourceById } from './sources';
import { type ChartStyle, DEFAULT_CAPTION, readStyle } from './style';
import { fillTemplate, templateVars } from './texts';
import { rangeOf, smoothRangeAt, timelineAt } from './timeline';
import type { Candle, ChartInstrument, ChartMode } from './types';

export type { Candle, ChartGroup, ChartInstrument, ChartInstrumentInfo, ChartMode, ChartProps, ChartSourceInfo } from './types';
export type { ChartStyle } from './style';
export type { TimelineView } from './timeline';
export { MAX_BASE_CANDLES, MAX_CANDLES, listGroups, listInstruments, loadCandles, sources } from './data';
export { defaultStyle, normalizeStyle, presets, styleFields, styleFileFields, styleGroups } from './style';
export { ChartCapError, ChartSourceError } from './net';
export { INTERVALS } from './intervals';
export { timelineAt } from './timeline';
export { openLiveFeed } from './live';
export type { LiveFeed } from './live';

/** Длительность ролика, если хозяин её не задал, с. */
const DEFAULT_DURATION = 30;

type Props = {
	instrument: ChartInstrument | null;
	mode: ChartMode;
	from: number | null;
	to: number | null;
	duration: number;
	candles: Candle[] | null;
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

function readProps(raw: Record<string, unknown>, env: LayerEnv): Props {
	const duration = finiteOrNull(raw.duration);
	return {
		instrument: readInstrument(raw.instrument),
		mode: raw.mode === 'live' || raw.mode === 'interval' ? raw.mode : env.live ? 'live' : 'interval',
		from: finiteOrNull(raw.from),
		to: finiteOrNull(raw.to),
		duration: duration !== null && duration > 0 ? duration : DEFAULT_DURATION,
		candles: readCandles(raw.candles),
		style: readStyle(raw.style),
	};
}

/** Что требует перезагрузки данных: инструмент (без названия и шага цены), режим и период. */
function dataKeyOf(p: Props): string {
	const i = p.instrument;
	return JSON.stringify([i ? [i.source, i.group, i.symbol, i.interval] : null, p.mode, p.from, p.to]);
}

/** Заголовок и подпись источника по шаблонам стиля. */
function textsOf(p: Props): { title: string; caption: string } {
	const s = p.style;
	const vars = templateVars(p.instrument, p.instrument ? sourceById(p.instrument.source) : undefined, s.lang);
	return {
		title: fillTemplate(s.titleText.trim() ? s.titleText : '{name}', vars),
		caption: fillTemplate(s.captionText.trim() ? s.captionText : DEFAULT_CAPTION, vars),
	};
}

/** Картинка по адресу хозяина: Image в окне, ImageBitmap во внеэкранном холсте. */
async function decodeImage(url: string): Promise<BackgroundImage> {
	const g = globalThis as { Image?: typeof Image; createImageBitmap?: typeof createImageBitmap; fetch?: typeof fetch };
	if (typeof g.Image === 'function') {
		const img = new g.Image();
		// Картинка с чужого адреса без CORS «испортила» бы холст — ролик из него не собрать.
		img.crossOrigin = 'anonymous';
		const loaded = new Promise<void>((resolve, reject) => {
			img.onload = () => resolve();
			img.onerror = () => reject(new Error('файл не открылся как картинка'));
		});
		img.src = url;
		await loaded;
		return { source: img, width: img.naturalWidth, height: img.naturalHeight };
	}
	if (typeof g.createImageBitmap === 'function' && typeof g.fetch === 'function') {
		const res = await g.fetch(url);
		if (!res.ok) throw new Error(`ответ ${res.status}`);
		const bitmap = await g.createImageBitmap(await res.blob());
		return { source: bitmap, width: bitmap.width, height: bitmap.height };
	}
	throw new Error('у хозяина нет способа открыть картинку');
}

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
	/** Свечи периода (ролик). */
	private data: Candle[] = [];
	private feed: LiveFeed | null = null;
	private image: BackgroundImage | null = null;
	private imageKey = '';
	private disposed = false;
	private texts = { title: '', caption: '' };
	/** Живой режим: шкала, которую показали в прошлом кадре, и его `frame.now`. */
	private shown: PriceRange | null = null;
	private shownAt = 0;

	constructor(private readonly env: LayerEnv) {
		this.instance = {
			draw: (ctx, frame) => this.draw(ctx, frame),
			update: (props) => this.update(props, false),
			dispose: () => this.dispose(),
		};
		env.signal?.addEventListener?.('abort', () => this.dispose(), { once: true });
	}

	async update(props: Record<string, unknown>, first: boolean): Promise<void> {
		if (this.disposed) return;
		// Ключей, которых нет, update не трогает: `update({ style })` меняет только стиль.
		const raw = first ? { ...(isRecord(props) ? props : {}) } : { ...this.raw, ...(isRecord(props) ? props : {}) };
		const next = readProps(raw, this.env);
		const key = dataKeyOf(next);
		await this.loadImage(next.style);
		if (first || key !== this.dataKey || (next.mode === 'interval' && raw.candles !== this.rawCandles)) {
			await this.loadData(next, raw.candles);
		}
		this.raw = raw;
		this.props = next;
		this.dataKey = key;
		this.texts = textsOf(next);
		this.instance.duration = next.mode === 'interval' ? next.duration : undefined;
	}

	private async loadData(next: Props, rawCandles: unknown): Promise<void> {
		if (next.mode === 'live') {
			this.feed?.dispose();
			this.feed = null;
			this.data = [];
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
		else if (next.instrument && next.from !== null && next.to !== null) data = await loadCandles(next.instrument, next.from, next.to, this.env);
		// Новые данные — только после удачной загрузки: при ошибке остаётся прежний кадр.
		this.feed?.dispose();
		this.feed = null;
		this.data = data;
		this.rawCandles = rawCandles;
	}

	private async loadImage(style: ChartStyle): Promise<void> {
		const ref = style.bgKind === 'image' ? style.bgImage : null;
		const key = ref ? JSON.stringify(ref) : '';
		if (key === this.imageKey) return;
		this.imageKey = key;
		this.image = null;
		if (!ref) return;
		if (!this.env.fileUrl) {
			this.env.log('warn', 'График: хозяин не даёт файлы — фон без картинки');
			return;
		}
		try {
			const image = await decodeImage(await this.env.fileUrl(ref));
			if (this.imageKey === key && !this.disposed) this.image = image;
		} catch (e) {
			this.env.log('warn', `График: картинка фона не загрузилась — ${message(e)}`);
		}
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

		// Оба режима рисуются одним `drawChart` — свеча живого графика и свеча ролика одинаковы.
		// Различие — откуда окно и шкала: ролик — функция от `t`, живой — последнее состояние ленты.
		if (p.mode === 'interval') {
			const view = timelineAt(this.data, p.duration, frame.t, s.windowSize);
			visible = view.visible;
			prevT = view.first > 0 ? this.data[view.first - 1].t : null;
			range = smoothRangeAt(this.data, p.duration, frame.t, s.windowSize);
			baseOpen = this.data.length ? this.data[0].o : null;
			step = inst ? intervalMs(inst.interval) : stepOf(this.data);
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

		drawChart(ctx, frame, {
			style: s,
			visible,
			prevT,
			range,
			intervalMs: step,
			title: this.texts.title,
			caption: this.texts.caption,
			tick: inst?.tick ?? null,
			baseOpen,
			message: text,
			image: this.image,
		});
	}

	dispose(): void {
		this.disposed = true;
		this.feed?.dispose();
		this.feed = null;
		this.image = null;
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
