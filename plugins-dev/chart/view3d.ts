// 3D-вид слоя «График» (openspec/changes/add-chart-3d, design Д3–Д9) — сторона `layer.js`, без
// three.js: загрузка части `view3d` через хозяина (`env.loadPart`), модель кадра объекта `chart`
// (`world.ts`), 3D-кадр от движка части и 2D вокруг него (`render/view3d.ts`), подписи и
// заголовок тем же кодом, что в плоском виде (`render/labels.ts`, `render/title.ts` — в строку и
// столбиком, add-chart-title-layout), элементы кадра (заголовок — один `title`).
//
// Нет `loadPart` у хозяина, часть не загрузилась или нет WebGL2 — вместо мира сообщение «3D
// недоступен: …», слой не падает (так его проверяет plugins:check в Node).
//
// Элементы кадра (id постоянные, снизу вверх; хозяин сопоставляет им свои разделы): `background` — весь
// кадр; `floor` — участок пола под графиком (рамка проекции углов участка вокруг видимых свечей; пол
// скрыт — элемента нет); `chart` — рамка свечей; `priceScale`; `bollinger`, `ema` — линии индикаторов (6.2,
// те же id, что в плоском виде) тонкими зонами по отрезкам выше графика: точка на линии находит линию, а не
// график, а рамка-объединение для подсветки считает хозяин; `priceTag`; `title` (один — в строку и
// столбиком), `caption` (add-chart-3d «Элементы 3D-кадра»).
//
// Линии индикаторов и состояния рынка (add-chart-3d 6.2): слой передаёт значения линий по слотам кадра
// (`IndicatorFrame` — те же числа, что в плоском виде) и данные слоя кадра (`signals(frame)`): из них —
// цвет полосы и пульс сжатия, тренд для свечения пола и «настроения», «шторм» для покачивания камеры.

import type { LayerContext2D, LayerElement, LayerEnv, LayerFrame, LayerSignals, Vec3 } from '../../kit/plugin/contract';
import { CHART_TAG_X, chartLiveX, chartMidY, chartPriceY } from '../../kit/world3d/chart-model';
import type { ChartLines3d, ChartVolume3d, ChartWax3d } from '../../kit/world3d/chart-model';
import { seedOfString } from '../../kit/world3d/noise';
import type { ChartObjectProps } from '../../kit/world3d/defaults';
import { normalizeChartProps } from '../../kit/world3d/normalize';
import type { World3dFrame, World3dRenderInput, createWorld3d } from '../../kit/world3d/engine/world';
import type { Change24 } from './market/change24';
import type { MediaFrame } from './media';
import { drawBackgroundMedia, drawForeground } from './render/background';
import { decimalsOf, significantDecimals } from './render/format';
import { drawCaption } from './render/labels';
import { computeLayout, type Rect } from './render/layout';
import { bandColorOf, squeezePulse, type IndicatorFrame } from './render/indicators';
import { drawTitle } from './render/title';
import { countdownText, drawCenterMessage, drawFrameShade, drawMood, drawPriceLabels, drawPriceTag, drawWorldBackground, priceTagSize, SCALE_GAP, scaleColumnWidth, type PriceScaleColumn } from './render/view3d';
import { needsIndicators, type ChartStyle } from './style';
import type { Candle } from './types';
import { intervalModel, liveModel, type LiveWorldState, type ModelExtras, type RibbonInput, type StormInput } from './world';
import type { ChartObjectModel } from '../../kit/world3d/chart-model';

type Engine = ReturnType<typeof createWorld3d>;
type Part = { createWorld3d: typeof createWorld3d };

export const VIEW3D_PART = 'view3d';

export type View3dInput = {
	style: ChartStyle;
	mode: 'live' | 'interval';
	/** Ролик: все свечи (с разгоном), длительность, разгон. */
	data: readonly Candle[];
	duration: number;
	lead: number;
	/** Живой: свечи ленты. */
	live: readonly Candle[];
	intervalMs: number;
	tick: number | null;
	title: string;
	/** Подзаголовок столбика — уже по шаблону (add-chart-title-layout). */
	subtitle: string;
	caption: string;
	baseOpen: number | null;
	/** Изменение за 24 ч (или за день) в момент кадра и направление последнего тика — как в плоском виде. */
	change24: Change24 | null;
	tickUp: boolean | null;
	message: string;
	bgMedia: MediaFrame | null;
	fgMedia: MediaFrame | null;
	/** Линии индикаторов по слотам кадра (6.2): когда включены; иначе null. */
	indicators: IndicatorFrame | null;
	/** Данные слоя того же кадра (`signals(frame)`): тренд, «шторм», сжатие — те же состояния, что у плашек и правил. */
	signals: LayerSignals | null;
	/** Тренд рынка (−1…1) в момент ролика — ряды данных слоя; для «настроения» (среднее за `mood.sec`). */
	trendAtTime: ((time: number) => number) | null;
};

/** Половина толщины ленты на точку толщины линии стиля: 1,5 точки → 0,0075 (ленты EMA образца), 1 → 0,005 (его кромки). */
export const LINE_HALF_PER_PT = 0.005;
/** Непрозрачность заливки полосы в 3D — тот же процент, что в плоском виде: на 1 % стиля приходится 0,01 (7 % → 0,07). */
export const LINE_FILL_PER_PCT = 0.01;

/**
 * Объём столбиками на полу (4а.2): «Объём» включён — насыщенность и высота графика из стиля (те же поля, что у
 * плоского объёма; способ показа в 3D один — столбики). Выключен — `null`, кадр как без объёма.
 */
export function chartVolume3d(s: Pick<ChartStyle, 'showVolume' | 'volumeIntensity' | 'volumeHeight'>): ChartVolume3d | null {
	if (!s.showVolume) return null;
	const pct = (v: unknown) => Math.min(1, Math.max(0, typeof v === 'number' && Number.isFinite(v) ? v / 100 : 0));
	return { intensity: pct(s.volumeIntensity), height: pct(s.volumeHeight) };
}

/**
 * Восковые свечи в 3D (4а.3): вид `wax` — те же поля стиля, что у плоского вида («Цвет воска», «Цвет пламени», «Ореол
 * пламени», «Дрожание пламени», «Потёки воска»); прочие виды — `null`, объект рисует свечи, как раньше. Часы пламени —
 * как у плоского (`layer.ts`): ролик — `t` и без усиления формирующейся, живой режим — `now / 1000` и с усилением; зерно
 * экземпляра — из id объекта (два графика в сцене дрожат по-разному).
 */
export function chartWax3d(s: Pick<ChartStyle, 'kind' | 'waxTone' | 'flameColorBy' | 'flameColor' | 'flameGlow' | 'flicker' | 'drips'>, objectId: string, clock: { time: number; forming: boolean }): ChartWax3d | null {
	if (s.kind !== 'wax') return null;
	const pct = (v: unknown) => Math.min(1, Math.max(0, typeof v === 'number' && Number.isFinite(v) ? v / 100 : 0));
	return {
		tone: Math.min(1, pct(s.waxTone) * 0.85),
		flameColor: s.flameColorBy === 'candle' ? null : s.flameColor,
		glow: pct(s.flameGlow),
		flicker: pct(s.flicker),
		drips: !!s.drips,
		time: Number.isFinite(clock.time) ? clock.time : 0,
		seed: seedOfString(objectId),
		forming: !!clock.forming,
	};
}

/**
 * Линия, область и комета в 3D (4а.4): те же поля стиля, что у плоского вида («Цвет линии», «Толщина линии», «Заливка
 * области», «Цвет кометы», «Длина хвоста», «Искры за головой»); прочие виды — `null`, объект рисует свечи, как раньше.
 * Толщина — та же шкала, что у лент индикаторов (0,005 мировой единицы на точку толщины, половина — не меньше 0,01);
 * цвет кометы — свой или «по движению» (то же правило, что в плоском виде: последнее закрытие окна ≥ первого открытия —
 * цвет роста), решается по окну в модели (`world.ts`);
 * время — часы кадра, зерно — из id объекта.
 */
export function chartRibbon3d(
	s: Pick<ChartStyle, 'kind' | 'lineColor' | 'lineWidth' | 'areaOpacity' | 'cometColorBy' | 'cometColor' | 'tailLength' | 'particles'>,
	objectId: string,
	clock: { time: number },
): RibbonInput | null {
	if (s.kind !== 'line' && s.kind !== 'area' && s.kind !== 'comet') return null;
	const pct = (v: unknown) => Math.min(1, Math.max(0, typeof v === 'number' && Number.isFinite(v) ? v / 100 : 0));
	const width = typeof s.lineWidth === 'number' && Number.isFinite(s.lineWidth) ? s.lineWidth : 0;
	const comet = s.kind === 'comet';
	return {
		kind: s.kind,
		color: comet ? (s.cometColorBy === 'trend' ? null : s.cometColor) : s.lineColor,
		half: Math.max(0.01, width * LINE_HALF_PER_PT),
		fill: s.kind === 'area' ? pct(s.areaOpacity) : 0,
		tail: comet ? Math.max(0.02, pct(s.tailLength)) : 0,
		sparks: comet ? Math.round(pct(s.particles) * 24) : 0,
		time: Number.isFinite(clock.time) ? clock.time : 0,
		seed: seedOfString(objectId),
	};
}

/**
 * Линии индикаторов объекта `chart` (6.2): значения по слотам — данные слоя того же кадра, что и плоские линии
 * (последняя точка — с текущей ценой); цвет полосы и пульс сжатия — тот же расчёт (`render/indicators.ts`);
 * толщина, непрозрачность и вид полосы — поля стиля. Линии выключены или данных нет — `null`.
 */
export function chartLines3d(s: ChartStyle, ind: IndicatorFrame | null): ChartLines3d | null {
	if (!ind || !needsIndicators(s)) return null;
	const pulse = squeezePulse(ind);
	return {
		fast: ind.fast,
		slow: ind.slow,
		upper: ind.upper,
		lower: ind.lower,
		fastColor: s.emaFastColor,
		slowColor: s.emaSlowColor,
		bandColor: bandColorOf(s, ind.squeeze),
		squeeze: ind.squeeze,
		pulse,
		ribbonHalf: s.emaWidth * LINE_HALF_PER_PT,
		edgeHalf: s.bbWidth * LINE_HALF_PER_PT,
		fillOpacity: s.bbFillOpacity * LINE_FILL_PER_PCT,
		ema: s.emaShow,
		band: s.bbShow,
		place: s.bbPlace3d === 'floor' ? 'floor' : 'curtain',
	};
}

/** Тренд данных слоя (−1…1) — для свечения пола и «настроения»: те же ряды, что у плашек сцены и правил. */
export const trendNumberOf = (sig: LayerSignals | null | undefined): number => (sig?.states.trend === 'bull' ? 1 : sig?.states.trend === 'bear' ? -1 : 0);

/** «Шторм» кадра по данным слоя: состояние «погоды» и его последняя смена (откуда и когда). */
export const stormOf = (sig: LayerSignals | null | undefined): StormInput | null => {
	if (!sig) return null;
	const change = sig.changes.weather;
	return { on: sig.states.weather === 'storm', from: change?.from ?? null, at: change?.at ?? null };
};

/** Полутолщина зоны наведения линии, px кадра при высоте 1080: в ленту толщиной 2–3 px нужно попасть. */
export const LINE_HIT_PAD = 4;
/** Та же полутолщина на мелком предпросмотре не меньше этой: 4 px при высоте 1080 на предпросмотре 268 px — это 1 px. */
export const LINE_HIT_PAD_MIN = 1.5;

/**
 * Зоны наведения и щелчка линии (элементы `ema`, `bollinger`): тонкий прямоугольник на каждые две соседние
 * точки ряда (шаг — свеча), обрезанные кадром. Не общая рамка: хозяин берёт верхний подходящий элемент, а рамка
 * линии накрыла бы свечи, и щелчок по линии открывал бы график. Ряд смыкается по последней свече окна (`n` свечей,
 * `x` — координата слота); `local` даёт локальную точку по координате, значению и слоту (у полосы на полу
 * глубина кромки дорожки — от слота). Точек в кадре нет — пусто.
 */
export function lineHits(
	project: (p: [number, number, number]) => Point,
	values: readonly (number | null)[],
	n: number,
	x: (i: number) => number,
	local: (x: number, v: number, i: number) => [number, number, number],
	width: number,
	height: number,
	pad: number,
): Rect[] {
	const off = n - Math.min(n, values.length);
	const points: (Point | null)[] = [];
	for (let i = off; i < n; i++) {
		const v = values[i - off];
		const p = typeof v === 'number' && Number.isFinite(v) ? project(local(x(i), v, i)) : null;
		points.push(p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null);
	}
	const hits: Rect[] = [];
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1];
		const b = points[i];
		if (!a || !b) continue;
		const x0 = Math.max(0, Math.min(a.x, b.x) - pad);
		const y0 = Math.max(0, Math.min(a.y, b.y) - pad);
		const x1 = Math.min(width, Math.max(a.x, b.x) + pad);
		const y1 = Math.min(height, Math.max(a.y, b.y) + pad);
		if (x1 > x0 && y1 > y0) hits.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
	}
	return hits;
}

/** Последний кадр 3D для замера (стенд, design Д16): время рисования мира и переноса, вызовы. */
export type View3dStats = { worldMs: number; blitMs: number; calls: number; triangles: number; width: number; height: number };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Участок пола под графиком: запас вдоль ленты (шагов свечей за края окна) и полуглубина от ленты, мировые единицы. */
const FLOOR_MARGIN_STEPS = 2;
const FLOOR_HALF_DEPTH = 2.5;

type Point = { x: number; y: number } | null;

/**
 * Рамка участка пола под графиком (элемент `floor`): четыре угла на полу (y = 0) вокруг видимых свечей с
 * запасом, в координатах объекта, — проекция каждого, общая рамка, обрезанная кадром. Углы за камерой
 * пропускаются; меньше двух или пустая рамка — `null`.
 */
export function floorRect(project: (x: number, y: number, z: number) => Point, props: Pick<ChartObjectProps, 'step'>, model: Pick<ChartObjectModel, 'candles' | 'rail'>, width: number, height: number): Rect | null {
	const liveX = chartLiveX(props, model.rail);
	const margin = FLOOR_MARGIN_STEPS * props.step;
	const x0 = liveX - Math.max(1, model.candles.length - 1) * props.step - margin;
	const x1 = liveX + margin;
	let ax = Infinity;
	let ay = Infinity;
	let bx = -Infinity;
	let by = -Infinity;
	let seen = 0;
	for (const [x, z] of [
		[x0, -FLOOR_HALF_DEPTH],
		[x1, -FLOOR_HALF_DEPTH],
		[x1, FLOOR_HALF_DEPTH],
		[x0, FLOOR_HALF_DEPTH],
	]) {
		const p = project(x, 0, z);
		if (!p) continue;
		seen++;
		ax = Math.min(ax, p.x);
		ay = Math.min(ay, p.y);
		bx = Math.max(bx, p.x);
		by = Math.max(by, p.y);
	}
	if (seen < 2) return null;
	ax = Math.max(0, ax);
	ay = Math.max(0, ay);
	bx = Math.min(width, bx);
	by = Math.min(height, by);
	return bx > ax && by > ay ? { x: ax, y: ay, w: bx - ax, h: by - ay } : null;
}

export class ChartView3d {
	private part: Part | null = null;
	private partError: string | null = null;
	private loading: Promise<void> | null = null;
	private engine: Engine | null = null;
	private liveState: LiveWorldState | null = null;
	private shown: LayerElement[] = [];
	/** Масштаб последнего удачного 3D-кадра (пиксели кадра 3D / кадра слоя) — для `project`. */
	private lastScale = 0;
	/** Часы для замера — только если хозяин их дал (стенд); в кадр не влияют. */
	stats: View3dStats | null = null;
	clock: (() => number) | null = null;

	constructor(private readonly env: LayerEnv) {}

	/** Загрузить часть (один раз). Ошибка — сообщение в кадре и предупреждение в журнал. */
	load(lang: 'ru' | 'en'): Promise<void> {
		if (this.part || this.partError) return Promise.resolve();
		if (this.loading) return this.loading;
		const loadPart = this.env.loadPart;
		if (typeof loadPart !== 'function') {
			this.partError = lang === 'en' ? '3D unavailable: the host cannot load build parts' : '3D недоступен: хозяин не загружает части сборки';
			this.env.log('warn', `График: ${this.partError}`);
			return Promise.resolve();
		}
		this.loading = loadPart(VIEW3D_PART)
			.then((mod) => {
				if (typeof mod?.createWorld3d !== 'function') throw new Error('в части view3d нет createWorld3d');
				this.part = mod as unknown as Part;
			})
			.catch((e) => {
				this.partError = `${lang === 'en' ? '3D unavailable' : '3D недоступен'}: ${message(e)}`;
				this.env.log('warn', `График: ${this.partError}`);
			})
			.finally(() => {
				this.loading = null;
			});
		return this.loading;
	}

	/** Мир больше не нужен (вид сменили на плоский): контекст WebGL освобождается. */
	release(): void {
		this.engine?.dispose();
		this.engine = null;
		this.liveState = null;
		this.lastScale = 0;
	}

	dispose(): void {
		this.release();
		this.part = null;
	}

	elements(): LayerElement[] {
		return this.shown.map((e) => ({ ...e }));
	}

	/**
	 * Точка (локально у объекта; без объекта — мир) → пиксели кадра и нормированная глубина — после
	 * первого удачного кадра; для стендов и проверок (`props.measure` у слоя). Нет мира — `null`.
	 */
	project(objectId: string | null, local: Vec3): { x: number; y: number; z: number } | null {
		if (!this.engine || !(this.lastScale > 0)) return null;
		const p = this.engine.project(objectId, local);
		return p ? { x: p.x / this.lastScale, y: p.y / this.lastScale, z: p.z } : null;
	}

	private ensureEngine(): Engine | null {
		if (this.engine || !this.part) return this.engine;
		try {
			this.engine = this.part.createWorld3d({ log: (level, text) => this.env.log(level, `График: ${text}`) });
		} catch (e) {
			this.partError = `3D: ${message(e)}`;
			this.env.log('warn', `График: ${this.partError}`);
		}
		return this.engine;
	}

	draw(ctx: LayerContext2D, frame: LayerFrame, input: View3dInput): void {
		const s = input.style;
		const world = s.world;
		const W = Math.max(0, frame.width);
		const H = Math.max(0, frame.height);
		const u = frame.pixelRatio > 0 && Number.isFinite(frame.pixelRatio) ? frame.pixelRatio : 1;
		const en = s.lang === 'en';
		const chartObj = world.objects.find((o) => o.type === 'chart');
		const props = normalizeChartProps(chartObj?.props);
		const moodSec = world.post.mood?.sec ?? 2.5;
		// Линии индикаторов и состояния рынка — данные слоя того же кадра.
		const lines = chartLines3d(s, input.indicators);
		const storm = stormOf(input.signals);
		const volume = chartVolume3d(s);
		// Воск: часы пламени — те же, что у плоского вида (ролик — `t`, живой — `now`), зерно — id объекта графика.
		const waxClock = input.mode === 'interval' ? { time: frame.t, forming: false } : { time: frame.now > 0 && Number.isFinite(frame.now) ? frame.now / 1000 : 0, forming: true };
		const wax = chartWax3d(s, chartObj?.id ?? '', waxClock);
		// Линия, область, комета: те же часы и то же зерно; цвет «по движению» решает модель по окну.
		const ribbon = chartRibbon3d(s, chartObj?.id ?? '', waxClock);

		// Модель кадра: ролик — функция t; живой — от now с состоянием.
		let model: ChartObjectModel | null = null;
		let extras: ModelExtras | null = null;
		if (input.mode === 'interval') {
			const r = intervalModel({ data: input.data, duration: input.duration, t: frame.t, windowSize: s.windowSize, lead: input.lead, intervalMs: input.intervalMs, tick: input.tick, props, up: s.upColor, down: s.downColor, moodSec, lines, volume, wax, ribbon, trendAtTime: input.trendAtTime, storm });
			model = r?.model ?? null;
			extras = r?.extras ?? null;
		} else {
			const r = liveModel({ candles: input.live, windowSize: s.windowSize, now: frame.now, intervalMs: input.intervalMs, tick: input.tick, props, up: s.upColor, down: s.downColor, moodSec, lines, volume, wax, ribbon, trend: trendNumberOf(input.signals), storm }, this.liveState);
			this.liveState = r?.state ?? null;
			model = r?.model ?? null;
			extras = r?.extras ?? null;
		}

		const out: LayerElement[] = [{ id: 'background', x: 0, y: 0, w: W, h: H }];
		const el = (id: string, r: Rect | null) => {
			if (r && r.w > 0 && r.h > 0) out.push({ id, x: r.x, y: r.y, w: r.w, h: r.h });
		};

		// Цена живой свечи, знаки и ярлык — до кадра мира: ширина ярлыка со шкалой нужна камере («держать в кадре»).
		const lastCandle = model ? model.candles[model.candles.length - 1] : null;
		const stepDec = model && model.grid.length > 1 ? decimalsOf(model.grid[1] - model.grid[0]) : 2;
		const decimals = input.tick && input.tick > 0 ? decimalsOf(input.tick) : s.priceDecimals !== 'auto' ? Number(s.priceDecimals) : Math.max(stepDec, 0);
		const tagDecimals = lastCandle && !(input.tick && input.tick > 0) && s.priceDecimals === 'auto' ? Math.max(stepDec, significantDecimals(lastCandle.c)) : decimals;
		const remain = extras?.remainMs != null ? countdownText(extras.remainMs) : null;
		ctx.save();
		const tagWidth = s.showLastPrice && lastCandle ? priceTagSize(ctx, s, lastCandle.c, tagDecimals, remain, u).w : 0;
		// Ширина столбца «ярлык + шкала» от точки ярлыка до правого края кадра, px (шкала цен выключена — ярлык и поле).
		const scaleColumn = lastCandle && model ? scaleColumnWidth(ctx, s, model.grid, decimals, tagWidth, u) : 0;
		ctx.restore();

		ctx.save();
		ctx.beginPath();
		ctx.rect(0, 0, W, H);
		ctx.clip();
		drawWorldBackground(ctx, world, W, H);
		drawBackgroundMedia(ctx, s, W, H, input.bgMedia);

		// Мир: размер 3D — сколько пикселей реально видно (хозяин может уменьшать кадр `setTransform`).
		let frame3d: World3dFrame | null = null;
		let scale = 1;
		const engine = this.part ? this.ensureEngine() : null;
		if (engine && model && W > 0 && H > 0) {
			const m = typeof (ctx as CanvasRenderingContext2D).getTransform === 'function' ? (ctx as CanvasRenderingContext2D).getTransform() : null;
			const k = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
			scale = Math.min(1, Math.max(0.25, Number.isFinite(k) && k > 0 ? k : 1));
			const w3 = Math.max(1, Math.round(W * scale));
			const h3 = Math.max(1, Math.round(H * scale));
			const midY = chartMidY(props);
			const renderInput: World3dRenderInput = {
				world,
				models: chartObj ? { [chartObj.id]: model } : {},
				time: input.mode === 'interval' ? frame.t : frame.now > 0 ? frame.now / 1000 : frame.t,
				now: input.mode === 'live' && frame.now > 0 ? frame.now : 0,
				width: w3,
				height: h3,
				// Ярлык цены со шкалой не вылезают за правый край (шкала вплотную к цене, решение владельца 2026-12-23):
				// камера держит точку ярлыка на ширине столбца от края — живая свеча стоит ближе к правому краю.
				keep: world.camera.keepInFrame?.includes('priceScale') ? { local: [CHART_TAG_X, midY, 0], x: w3 - scaleColumn * scale } : undefined,
			};
			const t0 = this.clock?.() ?? 0;
			frame3d = engine.render(renderInput);
			const t1 = this.clock?.() ?? 0;
			if (frame3d.ok) {
				this.lastScale = scale;
				ctx.drawImage(frame3d.image as CanvasImageSource, 0, 0, W, H);
				const t2 = this.clock?.() ?? 0;
				if (this.clock) this.stats = { worldMs: t1 - t0, blitMs: t2 - t1, calls: frame3d.calls, triangles: frame3d.triangles, width: w3, height: h3 };
			}
		}

		// Поверх мира, как слои HTML образца: «настроение», виньетка, затемнение слева.
		drawMood(ctx, world, extras?.mood ?? 0, s.upColor, s.downColor, W, H);
		drawFrameShade(ctx, world, W, H);

		const last = input.mode === 'interval' ? null : input.live[input.live.length - 1] ?? null;
		if (frame3d?.ok && engine && model && lastCandle && chartObj) {
			const id = chartObj.id;
			const range = model.range;
			const project = (x: number, y: number, z: number) => {
				const p = engine.project(id, [x, y, z]);
				return p ? { x: p.x / scale, y: p.y / scale } : null;
			};
			// Пол — под рамкой графика: щелчок по свече — график, по полу вокруг — пол («Фон»); пол скрыт — элемента нет.
			const floor = world.floor.visible ? floorRect(project, props, model, W, H) : null;
			el('chart', (() => {
				const r = engine.objectRect(id);
				return r ? { x: r.x / scale, y: r.y / scale, w: r.w / scale, h: r.h / scale } : null;
			})());
			if (floor) out.splice(1, 0, { id: 'floor', x: floor.x, y: floor.y, w: floor.w, h: floor.h });
			// Ярлык цены у живой свечи — первым: шкала встаёт столбцом сразу за ним и на его глубине (та же точка по x и z),
			// так числа стоят по высоте свечей, а правее и ниже ярлыка не уходят.
			const tagAt = project(CHART_TAG_X, chartPriceY(props, range, lastCandle.c), 0);
			const tagColor = s.lastPriceColorBy === 'custom' ? s.lastPriceColor : lastCandle.c >= lastCandle.o ? s.upColor : s.downColor;
			const tagRect = tagAt ? drawPriceTag(ctx, s, tagAt, lastCandle.c, tagDecimals, tagColor, remain, u) : null;
			const anchor = tagAt ?? project(CHART_TAG_X, chartMidY(props), 0);
			const labels = model.grid
				.map((value) => {
					const p = project(CHART_TAG_X, chartPriceY(props, range, value), 0);
					return p ? { x: p.x, y: p.y, value } : null;
				})
				.filter((x): x is { x: number; y: number; value: number } => x !== null);
			const column: PriceScaleColumn | null = anchor ? { x: anchor.x + (tagRect ? tagRect.w + SCALE_GAP * s.scaleSize * u : 0), skip: tagRect } : null;
			el('priceScale', column ? drawPriceLabels(ctx, s, labels, decimals, u, H, column) : null);
			// Линии индикаторов — тонкими зонами по отрезкам выше графика и шкалы: точка на линии находит линию
			// (щелчок открывает «Индикаторы»), а не график; общая рамка линии накрыла бы свечи. Полоса на полу — по
			// кромкам дорожки (её полуглубина — от слота), ярлык цены и заголовок — ещё выше.
			if (lines) {
				const n = model.candles.length;
				const x = (i: number) => (i - (n - 1) + model.rail) * props.step;
				const pt = (p: [number, number, number]) => project(p[0], p[1], p[2]);
				const pad = Math.max(LINE_HIT_PAD * (H / 1080), LINE_HIT_PAD_MIN);
				const onFloor = lines.place === 'floor';
				const clampY = (v: number) => Math.min(props.base + props.height + 0.25, Math.max(props.base - 0.25, chartPriceY(props, range, v)));
				const valueAt = (row: readonly (number | null)[] | undefined, i: number): number => {
					const v = row?.[i];
					return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
				};
				/** Полуглубина дорожки на полу в слоте — половина высоты полосы × 1,5 (как в движке). */
				const roadHalf = (i: number) => ((clampY(valueAt(lines.upper, i)) - clampY(valueAt(lines.lower, i))) / 2) * 1.5;
				if (lines.band) {
					const upper = lineHits(pt, lines.upper, n, x, (px, v, i) => (onFloor ? [px, 0.012, -roadHalf(i)] : [px, chartPriceY(props, range, v), 0]), W, H, pad);
					const lower = lineHits(pt, lines.lower, n, x, (px, v, i) => (onFloor ? [px, 0.012, roadHalf(i)] : [px, chartPriceY(props, range, v), 0]), W, H, pad);
					for (const r of [...upper, ...lower]) el('bollinger', r);
				}
				if (lines.ema) {
					const slow = lineHits(pt, lines.slow, n, x, (px, v) => [px, chartPriceY(props, range, v), 0], W, H, pad);
					const fast = lineHits(pt, lines.fast, n, x, (px, v) => [px, chartPriceY(props, range, v), 0], W, H, pad);
					for (const r of [...slow, ...fast]) el('ema', r);
				}
			}
			el('priceTag', tagRect);
		} else {
			const text = !this.part ? this.partError ?? (en ? 'loading 3D…' : 'загрузка 3D…') : frame3d && !frame3d.ok ? frame3d.message : input.message;
			drawCenterMessage(ctx, s, text, W, H);
		}

		// Заголовок и подпись — тем же кодом и в тех же строках, что в плоском виде: в строку или столбиком.
		const flat: ChartStyle = { ...s, showPriceScale: false, showTimeScale: false, showVolume: false };
		const range2d = model ? { min: model.range.lo, max: model.range.hi, volume: 0 } : { min: 0, max: 1, volume: 0 };
		const L = computeLayout(ctx, frame, flat, range2d, lastCandle?.c ?? null, input.tick);
		const titleCandle = lastCandle ? ({ t: 0, o: lastCandle.o, h: lastCandle.h, l: lastCandle.l, c: lastCandle.c, v: 0 } as Candle) : last;
		el('title', drawTitle(ctx, flat, L, { text: input.title, sub: input.subtitle, last: titleCandle, baseOpen: input.baseOpen, change24: input.change24, tickUp: input.tickUp }));
		el('caption', drawCaption(ctx, flat, L, input.caption));
		drawForeground(ctx, s, W, H, input.fgMedia);
		ctx.restore();
		this.shown = out;
	}
}
