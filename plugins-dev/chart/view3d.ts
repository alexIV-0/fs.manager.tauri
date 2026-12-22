// 3D-вид слоя «График» (openspec/changes/add-chart-3d, design Д3–Д9) — сторона `layer.js`, без
// three.js: загрузка части `view3d` через хозяина (`env.loadPart`), модель кадра объекта `chart`
// (`world.ts`), 3D-кадр от движка части и 2D вокруг него (`render/view3d.ts`), подписи и
// заголовок тем же кодом, что в плоском виде (`render/labels.ts`), элементы кадра.
//
// Нет `loadPart` у хозяина, часть не загрузилась или нет WebGL2 — вместо мира сообщение «3D
// недоступен: …», слой не падает (так его проверяет plugins:check в Node).

import type { LayerContext2D, LayerElement, LayerEnv, LayerFrame } from '../../kit/plugin/contract';
import { CHART_GRID_Z, CHART_LABEL_X, CHART_TAG_X, chartMidY, chartPriceY } from '../../kit/world3d/chart-model';
import { normalizeChartProps } from '../../kit/world3d/normalize';
import type { World3dFrame, World3dRenderInput, createWorld3d } from '../../kit/world3d/engine/world';
import type { MediaFrame } from './media';
import { drawBackgroundMedia, drawForeground } from './render/background';
import { decimalsOf, significantDecimals } from './render/format';
import { drawCaption, drawTitle } from './render/labels';
import { computeLayout, type Rect } from './render/layout';
import { countdownText, drawCenterMessage, drawFrameShade, drawMood, drawPriceLabels, drawPriceTag, drawWorldBackground } from './render/view3d';
import type { ChartStyle } from './style';
import type { Candle } from './types';
import { intervalModel, liveModel, type LiveWorldState, type ModelExtras } from './world';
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
	caption: string;
	baseOpen: number | null;
	message: string;
	bgMedia: MediaFrame | null;
	fgMedia: MediaFrame | null;
};

/** Последний кадр 3D для замера (стенд, design Д16): время рисования мира и переноса, вызовы. */
export type View3dStats = { worldMs: number; blitMs: number; calls: number; triangles: number; width: number; height: number };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class ChartView3d {
	private part: Part | null = null;
	private partError: string | null = null;
	private loading: Promise<void> | null = null;
	private engine: Engine | null = null;
	private liveState: LiveWorldState | null = null;
	private shown: LayerElement[] = [];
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
	}

	dispose(): void {
		this.release();
		this.part = null;
	}

	elements(): LayerElement[] {
		return this.shown.map((e) => ({ ...e }));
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

		// Модель кадра: ролик — функция t; живой — от now с состоянием.
		let model: ChartObjectModel | null = null;
		let extras: ModelExtras | null = null;
		if (input.mode === 'interval') {
			const r = intervalModel({ data: input.data, duration: input.duration, t: frame.t, windowSize: s.windowSize, lead: input.lead, intervalMs: input.intervalMs, tick: input.tick, props, up: s.upColor, down: s.downColor, moodSec });
			model = r?.model ?? null;
			extras = r?.extras ?? null;
		} else {
			const r = liveModel({ candles: input.live, windowSize: s.windowSize, now: frame.now, intervalMs: input.intervalMs, tick: input.tick, props, up: s.upColor, down: s.downColor, moodSec }, this.liveState);
			this.liveState = r?.state ?? null;
			model = r?.model ?? null;
			extras = r?.extras ?? null;
		}

		const out: LayerElement[] = [{ id: 'background', x: 0, y: 0, w: W, h: H }];
		const el = (id: string, r: Rect | null) => {
			if (r && r.w > 0 && r.h > 0) out.push({ id, x: r.x, y: r.y, w: r.w, h: r.h });
		};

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
				// Подписи цен справа не вылезают за кадр (Den: правый край − 150 px при 1920).
				keep: world.camera.keepInFrame?.includes('priceScale') ? { local: [CHART_LABEL_X, midY, CHART_GRID_Z], x: w3 - ((150 * s.scaleSize) / 14) * u * scale } : undefined,
			};
			const t0 = this.clock?.() ?? 0;
			frame3d = engine.render(renderInput);
			const t1 = this.clock?.() ?? 0;
			if (frame3d.ok) {
				ctx.drawImage(frame3d.image as CanvasImageSource, 0, 0, W, H);
				const t2 = this.clock?.() ?? 0;
				if (this.clock) this.stats = { worldMs: t1 - t0, blitMs: t2 - t1, calls: frame3d.calls, triangles: frame3d.triangles, width: w3, height: h3 };
			}
		}

		// Поверх мира, как слои HTML образца: «настроение», виньетка, затемнение слева.
		drawMood(ctx, world, extras?.mood ?? 0, s.upColor, s.downColor, W, H);
		drawFrameShade(ctx, world, W, H);

		const last = input.mode === 'interval' ? null : input.live[input.live.length - 1] ?? null;
		const lastCandle = model ? model.candles[model.candles.length - 1] : null;
		if (frame3d?.ok && engine && model && lastCandle && chartObj) {
			const id = chartObj.id;
			const range = model.range;
			const project = (x: number, y: number, z: number) => {
				const p = engine.project(id, [x, y, z]);
				return p ? { x: p.x / scale, y: p.y / scale } : null;
			};
			// Знаков: шаг цены инструмента, иначе по шагу сетки и цене.
			const stepDec = model.grid.length > 1 ? decimalsOf(model.grid[1] - model.grid[0]) : 2;
			const decimals = input.tick && input.tick > 0 ? decimalsOf(input.tick) : s.priceDecimals !== 'auto' ? Number(s.priceDecimals) : Math.max(stepDec, 0);
			const tagDecimals = input.tick && input.tick > 0 ? decimals : s.priceDecimals !== 'auto' ? decimals : Math.max(stepDec, significantDecimals(lastCandle.c));
			const labels = model.grid
				.map((value) => {
					const p = project(CHART_LABEL_X, chartPriceY(props, range, value), CHART_GRID_Z);
					return p ? { x: p.x, y: p.y, value } : null;
				})
				.filter((x): x is { x: number; y: number; value: number } => x !== null);
			el('chart', (() => {
				const r = engine.objectRect(id);
				return r ? { x: r.x / scale, y: r.y / scale, w: r.w / scale, h: r.h / scale } : null;
			})());
			el('priceScale', drawPriceLabels(ctx, s, labels, decimals, u, H));
			const tagAt = project(CHART_TAG_X, chartPriceY(props, range, lastCandle.c), 0);
			if (tagAt) {
				const color = s.lastPriceColorBy === 'custom' ? s.lastPriceColor : lastCandle.c >= lastCandle.o ? s.upColor : s.downColor;
				const remain = extras?.remainMs != null ? countdownText(extras.remainMs) : null;
				el('priceTag', drawPriceTag(ctx, s, tagAt, lastCandle.c, tagDecimals, color, remain, u));
			}
		} else {
			const text = !this.part ? this.partError ?? (en ? 'loading 3D…' : 'загрузка 3D…') : frame3d && !frame3d.ok ? frame3d.message : input.message;
			drawCenterMessage(ctx, s, text, W, H);
		}

		// Заголовок и подпись — тем же кодом и в тех же строках, что в плоском виде.
		const flat: ChartStyle = { ...s, showPriceScale: false, showTimeScale: false, showVolume: false };
		const range2d = model ? { min: model.range.lo, max: model.range.hi, volume: 0 } : { min: 0, max: 1, volume: 0 };
		const L = computeLayout(ctx, frame, flat, range2d, lastCandle?.c ?? null, input.tick);
		const titleCandle = lastCandle ? ({ t: 0, o: lastCandle.o, h: lastCandle.h, l: lastCandle.l, c: lastCandle.c, v: 0 } as Candle) : last;
		el('title', drawTitle(ctx, flat, L, input.title, titleCandle, input.baseOpen));
		el('caption', drawCaption(ctx, flat, L, input.caption));
		drawForeground(ctx, s, W, H, input.fgMedia);
		ctx.restore();
		this.shown = out;
	}
}
