// Плагин «Сцена» (streamScene 0.1) — `scene.js` (openspec/changes/add-stream-runner, design Д5, Д6).
// Один код рисует превью редактора стрима на сайте и эфир в скрытом окне программы (решение
// владельца 2026-12-17), годится и для офлайн-рендера. Внутри — только веб-API (Canvas 2D,
// `OffscreenCanvas`, `<video>`, `<img>`, `createImageBitmap`); адреса файлов, шрифты, звук, слои
// плагинов, сеть и журнал даёт хозяин (`SceneHost` договора).
//
// Наружу:
//   default  createScene(init) → SceneInstance (`CreateScene` договора);
//   чистые части для хозяев и проверки (`scripts/plugin-cases/streamScene.mjs`): fitRect,
//   quadBounds / triangleAffine / expandTriangle / meshTriangles / isProjective, layerGeometry, расчёты
//   перспективы договора (sceneLayerQuad, sceneLayerHomography, sceneProject, sceneHomographyInverse,
//   isConvexQuad),
//   planApply / rejectReason, playlistSegments / playlistAt / sampleStarts, TrackSchedule /
//   nextTrack, envelopeBlock / envelopeStep, mixInto / mixSources / softLimit, followAction,
//   layoutLines / cssFont, seedOf / seededRandom.
//
// Как устроено:
//   - Время кадра — `n / host.fps`, не часы страницы. Слой, добавленный `apply`, начинает своё время
//     (видео, музыка) со следующего кадра; слои первой сцены — с нуля.
//   - Кадр: чёрный фон, слои по порядку (первый — снизу), `opacity`, `visible`. Упавший слой
//     пропускается в этом кадре и называется в `layerErrors`; в журнал — не чаще раза в минуту.
//   - Поворот и перспектива (`rotation`, `corners`) — у слоя любого вида на холсте, по матрице договора
//     `sceneLayerHomography` (один расчёт с редактором сайта). Только поворот (и углы параллелограммом) —
//     матрица аффинная: она ставится холсту (`setTransform`), слой рисует как обычно; смещение тени
//     текста она не поворачивает (так устроен Canvas 2D). Перспектива — слой рисуется в свой холст
//     размером с рамку, потом переносится на четырёхугольник: одним WebGL-контекстом сцены (warp.ts,
//     проективно в шейдере, край сглажен, рисуется только охватывающий прямоугольник), без WebGL или
//     после потери контекста — сеткой 12 × 12
//     аффинных треугольников с предупреждением у слоя. Невыпуклый четырёхугольник не рисуется —
//     предупреждение. Холст сцены — любой из `STREAM_SCENE_LIMITS_V1.canvases` (16:9, 9:16): размер
//     берётся из `scene.canvas`.
//   - `image` — `createImageBitmap`, `fit` (`contain` по умолчанию). `video` — `<video muted>`, кадр
//     вписан целиком, плейлист из файлов поля карточки (по кругу при `loop`), следование такту по Д6
//     (в офлайн-рендере — точная перемотка). `text` — шрифт `font.family` из `host.loadFonts(font.ref)`,
//     запасной — с предупреждением (у общего семейства CSS без `ref`, `sans-serif` и т. п., — без).
//   - Звук (Д5) — от номера сэмпла: свой звук видимых видеослоёв (время по модулю длины плейлиста) и
//     видимые звуковые слои (треки карточки случайно, без повтора подряд, без пауз; зерно — `id`
//     слоя), у каждого свой `volume`; `onlyWhenNoVideoAudio` — огибающая ~0,5 с. Без приёмника
//     (`audioSink: false`) источники не запрашиваются и не сводятся.
//   - Слой плагина (договор `add-chart-plugin` Р1) рисует в свой холст размером с рамку; `props` —
//     как есть, кроме `plugin`; `style` — значения из карточки (`cards[cardId].values.style`, JSON)
//     или встроенного пресета (`presets` из `layer.js`). `apply` с другими свойствами — `update`, без
//     него — пересоздание.
//   - `apply`: слои по `id` (diff.ts): неизменённые играют дальше, новое грузится до переключения,
//     удалённое освобождается после; смена `canvas` и видимая камера — отказ.

import type {
	CreateScene,
	LayerContext2D,
	LayerEnv,
	LayerFileRef,
	LayerFrame,
	LayerInstance,
	LayerModule,
	LayerModuleExports,
	SceneAudioSource,
	SceneCards,
	SceneFontsResult,
	SceneHost,
	SceneInit,
	SceneInstance,
	SceneLayerV1,
	SceneMediaItem,
	SceneWarnings,
	StreamSceneV1,
} from '../../kit/plugin/contract';
import { sceneHomographyInverse, sceneLayerHomography, sceneLayerQuad, sceneLayerTransformed, type SceneLayerGeometry } from '../../kit/plugin/contract';
import { RATE, TrackSchedule, envelopeBlock, envelopeStep, mixInto, playlistAt, playlistSegments, sampleStarts, softLimit, type EnvelopeState } from './audio';
import { planApply, rejectReason } from './diff';
import { affineOf, fitRect, isProjective, quadBounds, type Rect } from './geometry';
import { isRecord, readAudio, readBox, readImage, readPluginRef, readStyleRef, readText, readVideo, stableJson } from './props';
import { cssFont, drawText, isGenericFamily } from './text';
import { followVideo, seekExact, waitMedia } from './video';
import { GlWarper, drawMesh } from './warp';

export { MESH_CELLS, affineOf, expandTriangle, fitRect, isProjective, meshTriangles, quadBounds, triangleAffine } from './geometry';
export type { Affine, FitPlacement, MeshTriangle, Point, Rect } from './geometry';
export { MESH_BLEED, drawMesh } from './warp';
export { isConvexQuad, sceneHomographyInverse, sceneLayerHomography, sceneLayerQuad, sceneProject } from '../../kit/plugin/contract';
export { planApply, rejectReason, sourceKey } from './diff';
export type { ApplyPlan } from './diff';
export { FADE_SEC, LIMIT_KNEE, RATE, TrackSchedule, envelopeBlock, envelopeStep, mixInto, mixSources, nextTrack, playlistAt, playlistSegments, sampleStarts, softLimit } from './audio';
export type { EnvelopeState, Segment } from './audio';
export { seedOf, seededRandom } from './random';
export { NUDGE_RATE, NUDGE_SEC, SEEK_SEC, followAction, loopDrift } from './video';
export { LINE_HEIGHT, cssFont, isGenericFamily, layoutLines } from './text';
export { stableJson } from './props';

/** Ошибка одного и того же слоя — в журнал не чаще. */
export const ERROR_LOG_MS = 60_000;
/** Сколько ждать первого кадра и длительности видео при загрузке. */
const MEDIA_TIMEOUT_MS = 20_000;

/** Кадр для слоёв. */
type Frame = { n: number; t: number; now: number; offline: boolean; frameSec: number };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const layerName = (layer: SceneLayerV1) => (typeof layer.name === 'string' && layer.name.trim() ? layer.name.trim() : layer.id);
/** Геометрия слоя для расчётов договора: рамка с умолчаниями (`readBox`), поворот и углы как есть. */
export function layerGeometry(layer: SceneLayerV1): SceneLayerGeometry {
	const { x, y, w, h } = readBox(layer);
	return { x, y, w, h, rotation: layer.rotation, corners: layer.corners };
}

/** Предупреждения преобразования слоя. */
export const NOTE_NOT_CONVEX = 'углы перспективы перекрутились (четырёхугольник не выпуклый) — слой не рисуется';
export const NOTE_MESH = 'перспектива без WebGL — рисуется сеткой из треугольников';
/** Файл слоя с другого адреса без CORS: в WebGL его не загрузить (холст «испорчен») — сетка, как без WebGL. */
export const NOTE_MESH_CORS = 'файл слоя с другого адреса без CORS — перспектива рисуется сеткой из треугольников';

/** Холст слоя для перспективы: рамка целиком, пиксель на пиксель (не меньше 1). */
type Surface = { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: LayerContext2D };

function newSurface(w: number, h: number): Surface {
	const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
	const ctx = canvas.getContext('2d') as LayerContext2D | null;
	if (!ctx) throw new Error('нет 2D-контекста для перспективы слоя');
	return { canvas, ctx };
}

/** Слой сцены во время работы. */
abstract class Runtime {
	warnings: string[] = [];
	/** Предупреждение преобразования (`NOTE_*`): считается по рамке и углам при загрузке, `apply` и рисовании. */
	transformNote: string | null = null;
	/** Холст слоя «испорчен» файлом с другого адреса без CORS: WebGL его не берёт — перспектива сеткой. */
	taintedSurface = false;
	constructor(
		protected readonly core: SceneCore,
		public layer: SceneLayerV1,
		/** Начало времени слоя, с (время сцены, с которого он играет). */
		readonly origin: number,
	) {}

	protected warn(text: string): void {
		this.warnings.push(`«${layerName(this.layer)}»: ${text}`);
	}

	/** Загрузить всё для первого кадра; не бросает — неудачи уходят в предупреждения. */
	abstract load(): Promise<void>;

	/**
	 * Новые свойства без смены источника (`apply`): подготовить всё, что нужно (шрифты, `update` слоя
	 * плагина), и вернуть фиксацию — её сцена зовёт в момент переключения.
	 */
	async retarget(next: SceneLayerV1, _cards: SceneCards): Promise<() => void> {
		return () => {
			this.layer = next;
		};
	}

	abstract draw(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, frame: Frame): void;
	/** Офлайн-рендер: подготовить кадр (перемотка видео, `prepare` слоя плагина). */
	async prepare(_frame: Frame): Promise<void> {}
	/** Слой не рисуется в этом кадре (скрыт). */
	idle(): void {}
	/** Звук слоя на блок или `null`. */
	async mixAudio(_from: number, _count: number, _videoAudible: boolean): Promise<Float32Array | null> {
		return null;
	}
	/** Загрузить источники звука (только при приёмнике звука хозяина). */
	async loadAudio(): Promise<void> {}
	dispose(): void {}
}

/** Слой без отрисовки: скрытая камера, неизвестный тип. */
class SkipRuntime extends Runtime {
	async load(): Promise<void> {
		if (this.layer.type !== 'camera') this.warn(`тип слоя «${String(this.layer.type)}» этой линии «Сцены» неизвестен — слой пропущен`);
	}
	draw(): void {}
}

// ── Картинка ────────────────────────────────────────────────────────────────

type Picture = ImageBitmap | HTMLImageElement;
const pictureSize = (p: Picture) => ('naturalWidth' in p ? { w: p.naturalWidth, h: p.naturalHeight } : { w: p.width, h: p.height });

async function loadPicture(item: SceneMediaItem): Promise<Picture> {
	const img = new Image();
	if (item.crossOrigin) img.crossOrigin = item.crossOrigin;
	img.decoding = 'async';
	img.src = item.url;
	await img.decode();
	if (typeof createImageBitmap === 'function') return createImageBitmap(img);
	return img;
}

class ImageRuntime extends Runtime {
	private picture: Picture | null = null;

	async load(): Promise<void> {
		const { src } = readImage(this.layer.props);
		if (!src) return this.warn('нет файла картинки');
		const items = await this.core.media(src, this);
		const item = items?.[0];
		if (!item) return;
		try {
			this.picture = await loadPicture(item);
		} catch (e) {
			this.warn(`картинка «${item.name ?? item.url}» не читается: ${message(e)}`);
		}
	}

	draw(ctx: LayerContext2D): void {
		if (!this.picture) return;
		const { fit } = readImage(this.layer.props);
		const size = pictureSize(this.picture);
		const at = fitRect(fit, size.w, size.h, readBox(this.layer));
		if (at) ctx.drawImage(this.picture, at.sx, at.sy, at.sw, at.sh, at.dx, at.dy, at.dw, at.dh);
	}

	dispose(): void {
		if (this.picture && 'close' in this.picture) this.picture.close();
		this.picture = null;
	}
}

// ── Текст ───────────────────────────────────────────────────────────────────

class TextRuntime extends Runtime {
	async load(): Promise<void> {
		this.warnings = await this.core.fontWarnings(this.layer);
	}

	async retarget(next: SceneLayerV1): Promise<() => void> {
		const warnings = await this.core.fontWarnings(next);
		return () => {
			this.layer = next;
			this.warnings = warnings;
		};
	}

	draw(ctx: LayerContext2D): void {
		const p = readText(this.layer.props);
		drawText(ctx, p, readBox(this.layer), cssFont(p.size, p.family));
	}
}

// ── Звук: общее у видео и музыки ────────────────────────────────────────────

type AudioState = 'idle' | 'loading' | 'ready';

async function readSource(source: SceneAudioSource, from: number, count: number): Promise<Float32Array> {
	return await source.read(from, count);
}

// ── Видео ───────────────────────────────────────────────────────────────────

class VideoRuntime extends Runtime {
	private items: SceneMediaItem[] = [];
	private elements: HTMLVideoElement[] = [];
	private durations: number[] = [];
	private current = -1;
	/**
	 * Последний кадр перед перемоткой или сменой файла плейлиста: пока `<video>` ищет новое место
	 * (кадра нет), рисуется он — без чёрных кадров. Копия делается только перед перемоткой и сменой.
	 */
	private hold: OffscreenCanvas | HTMLCanvasElement | null = null;
	private holdReady = false;
	private audioState: AudioState = 'idle';
	private sources: (SceneAudioSource | null)[] = [];

	private get props() {
		return readVideo(this.layer.props);
	}

	/** Все длительности известны — плейлист готов. */
	private get starts(): number[] | null {
		return this.durations.length && this.durations.every((d) => d > 0 && Number.isFinite(d)) ? sampleStarts(this.durations) : null;
	}

	async load(): Promise<void> {
		const { src } = this.props;
		if (!src) return this.warn('нет файла видео');
		this.items = (await this.core.media(src, this)) ?? [];
		// Сцену закрыли, пока хозяин искал файлы, — элементы не создаём.
		if (!this.items.length || this.core.closed) return;
		const box = this.core.mediaBox();
		this.elements = this.items.map((item, i) => {
			const el = document.createElement('video');
			el.muted = true;
			el.defaultMuted = true;
			el.playsInline = true;
			el.loop = this.items.length === 1 && this.props.loop;
			el.preload = i < 2 ? 'auto' : 'metadata';
			if (item.crossOrigin) el.crossOrigin = item.crossOrigin;
			el.src = item.url;
			box?.appendChild(el);
			return el;
		});
		const meta = await Promise.all(this.elements.map((el) => waitMedia(el, ['loadedmetadata'], () => el.readyState >= 1, MEDIA_TIMEOUT_MS)));
		this.durations = this.elements.map((el, i) => (meta[i] && el.duration > 0 && Number.isFinite(el.duration) ? el.duration : 0));
		this.durations.forEach((d, i) => {
			if (!(d > 0)) this.warn(`видео «${this.items[i].name ?? this.items[i].url}» не читается (нет длительности) — пропущено`);
		});
		const first = this.durations.findIndex((d) => d > 0);
		if (first < 0) return;
		const el = this.elements[first];
		if (!(await waitMedia(el, ['loadeddata'], () => el.readyState >= 2, MEDIA_TIMEOUT_MS))) {
			this.warn(`видео «${this.items[first].name ?? this.items[first].url}» не отдало первый кадр`);
		}
	}

	async loadAudio(): Promise<void> {
		const { src } = this.props;
		if (this.audioState !== 'idle' || !src) return;
		this.audioState = 'loading';
		const list = await this.core.audioSources(src, this);
		this.sources = list ?? [];
		this.audioState = 'ready';
	}

	/** Номер сэмпла начала времени слоя. */
	private get originSample(): number {
		return Math.round(this.origin * RATE);
	}

	/** Слышен ли слой в начале блока: виден, громкость > 0, у файла этого места есть дорожка. */
	audibleAt(from: number): boolean {
		const p = this.props;
		const starts = this.starts;
		if (!this.layer.visible || p.volume <= 0 || this.audioState !== 'ready' || !starts) return false;
		const seg = playlistSegments(starts, p.loop, from - this.originSample, 1)[0];
		return !!seg && !!this.sources[seg.file];
	}

	async mixAudio(from: number, count: number): Promise<Float32Array | null> {
		const p = this.props;
		const starts = this.starts;
		if (!this.layer.visible || p.volume <= 0 || this.audioState !== 'ready' || !starts) return null;
		const segments = playlistSegments(starts, p.loop, from - this.originSample, count).filter((s) => this.sources[s.file]);
		if (!segments.length) return null;
		const out = new Float32Array(count * 2);
		const blocks = await Promise.all(segments.map((s) => readSource(this.sources[s.file] as SceneAudioSource, s.from, s.count)));
		segments.forEach((s, i) => mixInto(out, blocks[i], p.volume, s.outFrom));
		return out;
	}

	/** Запомнить текущий кадр `el` (если он есть) — его рисуем, пока `<video>` ищет. */
	private snapshot(el: HTMLVideoElement): void {
		if (el.readyState < 2 || el.seeking || !(el.videoWidth > 0 && el.videoHeight > 0)) return;
		const w = el.videoWidth;
		const h = el.videoHeight;
		if (!this.hold) this.hold = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
		if (this.hold.width !== w) this.hold.width = w;
		if (this.hold.height !== h) this.hold.height = h;
		const hctx = this.hold.getContext('2d') as LayerContext2D | null;
		if (!hctx) return;
		hctx.drawImage(el, 0, 0, w, h);
		this.holdReady = true;
	}

	/** Сделать текущим файл `file` плейлиста. */
	private select(file: number): HTMLVideoElement {
		if (file !== this.current) {
			const old = this.elements[this.current];
			if (old) {
				this.snapshot(old);
				old.pause();
				if (this.elements.length > 1) old.currentTime = 0;
			}
			this.current = file;
			this.elements[file].preload = 'auto';
			const next = this.elements[(file + 1) % this.elements.length];
			if (next) next.preload = 'auto';
		}
		return this.elements[file];
	}

	private position(t: number) {
		return this.starts ? playlistAt(this.durations, this.props.loop, t - this.origin) : null;
	}

	async prepare(frame: Frame): Promise<void> {
		const pos = this.position(frame.t);
		if (!pos) return;
		const el = this.select(pos.file);
		if (!(await seekExact(el, pos.offset, frame.frameSec))) throw new Error(`видео не перемоталось к ${pos.offset.toFixed(3)} с`);
	}

	draw(ctx: LayerContext2D, frame: Frame): void {
		const pos = this.position(frame.t);
		if (!pos) return;
		const el = this.select(pos.file);
		if (!frame.offline) {
			const duration = this.durations[pos.file];
			if (pos.ended) {
				if (!el.paused) el.pause();
			} else if (!(el.ended && pos.offset > duration - 0.25)) {
				followVideo(el, pos.offset, this.elements.length === 1 && this.props.loop ? duration : Infinity, () => this.snapshot(el));
			}
		}
		// Пока ролик ищет (перемотка, новый файл плейлиста), кадра у него нет — рисуем запомненный.
		const live = el.readyState >= 2 && !el.seeking;
		const source: CanvasImageSource | null = live ? el : this.holdReady ? this.hold : null;
		if (!source) return;
		const w = live ? el.videoWidth : (this.hold as OffscreenCanvas | HTMLCanvasElement).width;
		const h = live ? el.videoHeight : (this.hold as OffscreenCanvas | HTMLCanvasElement).height;
		const at = fitRect(this.props.fit, w, h, readBox(this.layer));
		if (!at) return;
		ctx.drawImage(source, at.sx, at.sy, at.sw, at.sh, at.dx, at.dy, at.dw, at.dh);
	}

	idle(): void {
		const el = this.elements[this.current];
		if (el && !el.paused) el.pause();
	}

	dispose(): void {
		for (const el of this.elements) {
			el.pause();
			el.removeAttribute('src');
			el.load();
			el.remove();
		}
		this.elements = [];
		this.hold = null;
		this.holdReady = false;
		for (const s of this.sources) s?.dispose?.();
		this.sources = [];
	}
}

// ── Фоновая музыка ──────────────────────────────────────────────────────────

class AudioRuntime extends Runtime {
	private audioState: AudioState = 'idle';
	private sources: (SceneAudioSource | null)[] = [];
	private schedule: TrackSchedule | null = null;
	private envelope: EnvelopeState | null = null;

	async load(): Promise<void> {
		if (!readAudio(this.layer.props).src) this.warn('нет карточки с треками');
	}

	async loadAudio(): Promise<void> {
		const { src } = readAudio(this.layer.props);
		if (this.audioState !== 'idle' || !src) return;
		this.audioState = 'loading';
		const list = (await this.core.audioSources(src, this)) ?? [];
		this.sources = list;
		// Зерно — id слоя: порядок треков одинаков в превью, эфире и офлайн-рендере.
		this.schedule = new TrackSchedule(
			list.map((s) => (s && s.length > 0 ? Math.floor(s.length) : 0)),
			this.layer.id,
		);
		if (list.length && this.schedule.empty) this.warn('в карточке нет треков со звуком');
		this.audioState = 'ready';
	}

	async mixAudio(from: number, count: number, videoAudible: boolean): Promise<Float32Array | null> {
		const p = readAudio(this.layer.props);
		// Огибающая идёт всегда, даже у скрытого слоя: музыка возвращается без щелчка.
		const target = p.onlyWhenNoVideoAudio && videoAudible ? 0 : 1;
		const env = envelopeBlock(this.envelope, target, from, count, envelopeStep());
		this.envelope = env.state;
		if (!this.layer.visible || p.volume <= 0 || this.audioState !== 'ready' || !this.schedule || this.schedule.empty) return null;
		const segments = this.schedule.segments(from - Math.round(this.origin * RATE), count);
		if (!segments.length) return null;
		const gains = env.gains;
		for (let i = 0; i < gains.length; i++) gains[i] *= p.volume;
		const out = new Float32Array(count * 2);
		const blocks = await Promise.all(segments.map((s) => readSource(this.sources[s.file] as SceneAudioSource, s.from, s.count)));
		segments.forEach((s, i) => mixInto(out, blocks[i], gains, s.outFrom));
		return out;
	}

	draw(): void {}

	dispose(): void {
		for (const s of this.sources) s?.dispose?.();
		this.sources = [];
	}
}

// ── Слой плагина ────────────────────────────────────────────────────────────

/** `default` модуля слоя; хозяин может отдать и сам модуль договора. */
function layerModuleOf(value: unknown): { module: LayerModule; exports: Readonly<Record<string, unknown>> } | null {
	if (isRecord(value) && isRecord(value.default) && typeof value.default.create === 'function') return { module: value.default as LayerModule, exports: value };
	if (isRecord(value) && typeof value.create === 'function' && typeof value.type === 'string') return { module: value as LayerModule, exports: {} };
	return null;
}

/**
 * Свойства для `create` / `update` слоя плагина: всё, кроме `plugin`; стиль — значениями из карточки
 * (`cards[cardId].values.style`, JSON) или встроенного пресета (`presets` модуля). Нет — без `style`.
 */
export function pluginLayerProps(props: unknown, cards: SceneCards, exports: Readonly<Record<string, unknown>>, warn: (text: string) => void = () => {}): Record<string, unknown> {
	const raw = isRecord(props) ? props : {};
	const { plugin: _plugin, style, styleCardId: _legacy, ...rest } = raw;
	const out: Record<string, unknown> = { ...rest };
	const ref = readStyleRef(raw);
	if (ref && 'cardId' in ref) {
		const value = cards[ref.cardId]?.values?.style;
		if (typeof value !== 'string') warn(`нет стиля карточки ${ref.cardId} — стиль плагина по умолчанию`);
		else {
			try {
				const parsed: unknown = JSON.parse(value);
				if (isRecord(parsed)) out.style = parsed;
				else warn(`стиль карточки ${ref.cardId} — не объект`);
			} catch {
				warn(`стиль карточки ${ref.cardId} — не JSON`);
			}
		}
	} else if (ref && 'preset' in ref) {
		const presets = Array.isArray(exports.presets) ? (exports.presets as unknown[]) : [];
		const found = presets.find((p) => isRecord(p) && p.id === ref.preset);
		if (isRecord(found) && isRecord(found.style)) out.style = found.style;
		else warn(`у плагина нет пресета «${ref.preset}» — стиль по умолчанию`);
	} else if (isRecord(style)) {
		// Стиль значениями (не ссылкой) — как есть.
		out.style = style;
	}
	return out;
}

class PluginRuntime extends Runtime {
	private module: LayerModule | null = null;
	private exports: Readonly<Record<string, unknown>> = {};
	private instance: LayerInstance | null = null;
	private controller: AbortController | null = null;
	private propsKey = '';
	/** Предупреждения загрузки модуля и создания слоя — переживают `apply` без смены плагина. */
	private loadErrors: string[] = [];
	private surface: OffscreenCanvas | HTMLCanvasElement | null = null;
	private surfaceCtx: LayerContext2D | null = null;

	/** Окружение слоя: окружение хозяина со своим сигналом — он гаснет и с сессией, и с самим слоем. */
	private makeEnv(): { env: LayerEnv; controller: AbortController } {
		const base = this.core.host.layerEnv();
		const controller = new AbortController();
		if (base.signal?.aborted) controller.abort();
		else base.signal?.addEventListener?.('abort', () => controller.abort(), { once: true });
		return { env: { ...base, signal: controller.signal }, controller };
	}

	private resolve(layer: SceneLayerV1, cards: SceneCards, warnings: string[]): Record<string, unknown> {
		return pluginLayerProps(layer.props, cards, this.exports, (text) => warnings.push(`«${layerName(layer)}»: ${text}`));
	}

	async load(): Promise<void> {
		const ref = readPluginRef(this.layer.props);
		if (!ref) return this.warn('не указан плагин слоя (props.plugin)');
		try {
			const loaded = layerModuleOf(await this.core.host.layer(ref.id, ref.line));
			if (!loaded) throw new Error(`layer.js плагина ${ref.id}@${ref.line} — не модуль слоя { type, create }`);
			this.module = loaded.module;
			this.exports = loaded.exports;
			const props = this.resolve(this.layer, this.core.cards, this.warnings);
			const { env, controller } = this.makeEnv();
			this.controller = controller;
			this.instance = await this.module.create(props, env);
			this.propsKey = stableJson(props);
		} catch (e) {
			this.controller?.abort();
			this.warn(`слой плагина ${ref.id}@${ref.line} не создан: ${message(e)}`);
			this.loadErrors = [this.warnings[this.warnings.length - 1]];
		}
	}

	async retarget(next: SceneLayerV1, cards: SceneCards): Promise<() => void> {
		const warnings: string[] = [];
		const keep = (extra: () => void = () => {}) => () => {
			this.layer = next;
			this.warnings = [...this.loadErrors, ...warnings];
			extra();
		};
		if (!this.module || !this.instance) return keep();
		const props = this.resolve(next, cards, warnings);
		const key = stableJson(props);
		if (key === this.propsKey) return keep();
		if (this.instance.update) {
			try {
				await this.instance.update(props);
				this.propsKey = key;
			} catch (e) {
				warnings.push(`«${layerName(next)}»: новые свойства не приняты: ${message(e)}`);
			}
			return keep();
		}
		// update нет — новый экземпляр до переключения, старый освобождается после.
		const { env, controller } = this.makeEnv();
		let created: LayerInstance;
		try {
			created = await this.module.create(props, env);
		} catch (e) {
			controller.abort();
			warnings.push(`«${layerName(next)}»: слой с новыми свойствами не создан: ${message(e)}`);
			return keep();
		}
		return keep(() => {
			const old = this.instance;
			const oldController = this.controller;
			this.instance = created;
			this.controller = controller;
			this.propsKey = key;
			try {
				old?.dispose?.();
			} finally {
				oldController?.abort();
			}
		});
	}

	private frameOf(frame: Frame, width: number, height: number): LayerFrame {
		return { t: frame.t, now: frame.now, width, height, pixelRatio: 1 };
	}

	private size(): { w: number; h: number } {
		const box = readBox(this.layer);
		return { w: Math.max(1, Math.round(box.w)), h: Math.max(1, Math.round(box.h)) };
	}

	async prepare(frame: Frame): Promise<void> {
		const { w, h } = this.size();
		await this.instance?.prepare?.(this.frameOf(frame, w, h));
	}

	draw(ctx: LayerContext2D, frame: Frame): void {
		if (!this.instance) return;
		const box = readBox(this.layer);
		if (!(box.w > 0 && box.h > 0)) return;
		const { w, h } = this.size();
		if (!this.surface || !this.surfaceCtx) {
			this.surface = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
			this.surfaceCtx = this.surface.getContext('2d') as LayerContext2D | null;
			if (!this.surfaceCtx) throw new Error('нет 2D-контекста для слоя плагина');
		}
		if (this.surface.width !== w) this.surface.width = w;
		if (this.surface.height !== h) this.surface.height = h;
		const sctx = this.surfaceCtx;
		sctx.setTransform(1, 0, 0, 1, 0, 0);
		sctx.globalAlpha = 1;
		sctx.globalCompositeOperation = 'source-over';
		sctx.clearRect(0, 0, w, h);
		sctx.save();
		try {
			this.instance.draw(sctx, this.frameOf(frame, w, h));
		} finally {
			sctx.restore();
		}
		ctx.drawImage(this.surface, box.x, box.y, box.w, box.h);
	}

	dispose(): void {
		try {
			this.instance?.dispose?.();
		} finally {
			this.controller?.abort();
			this.instance = null;
			this.surface = null;
			this.surfaceCtx = null;
		}
	}
}

// ── Сцена ───────────────────────────────────────────────────────────────────

class SceneCore {
	readonly host: SceneHost;
	readonly canvas: HTMLCanvasElement | OffscreenCanvas;
	readonly ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	scene: StreamSceneV1;
	cards: SceneCards;
	private runtimes: Runtime[] = [];
	private loading: Promise<void> = Promise.resolve();
	private chain: Promise<unknown> = Promise.resolve();
	private readonly fontCache = new Map<string, Promise<SceneFontsResult | Error>>();
	private readonly errorLoggedAt = new Map<string, number>();
	private box: HTMLElement | null | undefined;
	private lastT: number | null = null;
	private disposed = false;
	/** Офлайн-рендер (`layerEnv().live === false`): перед кадром ждать перемотку видео и `prepare`. */
	private readonly offline: boolean;
	/** WebGL сцены для перспективы: `undefined` — ещё не пробовали, `null` — нет (сетка треугольников). */
	private gl: GlWarper | null | undefined;
	/** Холсты слоёв с перспективой и промежуточный холст сетки (у слоя с прозрачностью). */
	private readonly surfaces = new Map<Runtime, Surface>();
	private meshSurface: Surface | null = null;
	/** Какие предупреждения преобразования уже ушли в журнал (слой + текст). */
	private readonly notesLogged = new Set<string>();

	constructor(init: SceneInit) {
		this.host = init.host;
		this.canvas = init.canvas;
		this.scene = init.scene;
		this.cards = init.cards ?? {};
		const { width, height } = init.scene.canvas;
		if (this.canvas.width !== width) this.canvas.width = width;
		if (this.canvas.height !== height) this.canvas.height = height;
		const ctx = this.canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
		if (!ctx) throw new Error('холст не дал 2D-контекст');
		this.ctx = ctx;
		this.offline = this.host.layerEnv().live === false;
		this.runtimes = init.scene.layers.map((layer) => this.makeRuntime(layer, 0));
		this.loading = this.loadAll(this.runtimes);
	}

	get closed(): boolean {
		return this.disposed;
	}

	get fps(): number {
		return this.host.fps > 0 ? this.host.fps : this.scene.canvas.fps;
	}

	private makeRuntime(layer: SceneLayerV1, origin: number): Runtime {
		switch (layer.type) {
			case 'image':
				return new ImageRuntime(this, layer, origin);
			case 'video':
				return new VideoRuntime(this, layer, origin);
			case 'text':
				return new TextRuntime(this, layer, origin);
			case 'audio':
				return new AudioRuntime(this, layer, origin);
			case 'plugin':
				return new PluginRuntime(this, layer, origin);
			default:
				return new SkipRuntime(this, layer, origin);
		}
	}

	private async loadAll(runtimes: Runtime[]): Promise<void> {
		await Promise.all(
			runtimes.map(async (rt) => {
				try {
					await rt.load();
				} catch (e) {
					rt.warnings.push(`«${layerName(rt.layer)}»: не загрузился: ${message(e)}`);
				}
				if (this.host.audioSink) await this.loadAudioOf(rt);
			}),
		);
		for (const rt of runtimes) for (const w of rt.warnings) this.host.log('warn', w);
		for (const rt of runtimes) this.noteTransform(rt);
	}

	/** WebGL сцены для перспективы — создаётся при первой нужде; потерян — `null` (дальше сетка). */
	private warper(): GlWarper | null {
		if (this.gl === undefined) this.gl = GlWarper.create(this.scene.canvas.width, this.scene.canvas.height);
		if (this.gl && !this.gl.ok) {
			this.gl.dispose();
			this.gl = null;
		}
		return this.gl;
	}

	/** Предупреждение преобразования слоя по его рамке и углам (и есть ли WebGL); новое — в журнал. */
	private noteTransform(rt: Runtime, forceMesh = false): void {
		const geo = layerGeometry(rt.layer);
		let note: string | null = null;
		if (rt.layer.type !== 'audio' && rt.layer.type !== 'camera' && geo.w > 0 && geo.h > 0 && sceneLayerTransformed(geo)) {
			const m = sceneLayerHomography(geo);
			if (!m) note = NOTE_NOT_CONVEX;
			else if (isProjective(m) && rt.taintedSurface) note = NOTE_MESH_CORS;
			else if (isProjective(m) && (forceMesh || !this.warper())) note = NOTE_MESH;
		}
		rt.transformNote = note ? `«${layerName(rt.layer)}»: ${note}` : null;
		if (rt.transformNote) {
			const key = `${rt.layer.id}\u0000${rt.transformNote}`;
			if (!this.notesLogged.has(key)) {
				this.notesLogged.add(key);
				this.host.log('warn', rt.transformNote);
			}
		}
	}

	/** Холст слоя для перспективы размером с рамку. */
	private surfaceOf(rt: Runtime, w: number, h: number): Surface {
		let surface = this.surfaces.get(rt);
		if (!surface) {
			surface = newSurface(w, h);
			this.surfaces.set(rt, surface);
		}
		if (surface.canvas.width !== w) surface.canvas.width = w;
		if (surface.canvas.height !== h) surface.canvas.height = h;
		return surface;
	}

	/**
	 * Слой с перспективой: нарисовать его в свой холст (рамка целиком), потом перенести на
	 * четырёхугольник — WebGL сцены, а без него сеткой треугольников. Прозрачность слоя (`globalAlpha`
	 * у `ctx`) — при переносе.
	 */
	private drawProjective(rt: Runtime, frame: Frame, geo: SceneLayerGeometry, m: number[]): void {
		const rect: Rect = { x: geo.x, y: geo.y, w: geo.w, h: geo.h };
		const { width, height } = this.scene.canvas;
		const bounds = quadBounds(sceneLayerQuad(geo), width, height);
		if (!bounds) return;
		const sw = Math.max(1, Math.ceil(rect.w));
		const sh = Math.max(1, Math.ceil(rect.h));
		const surface = this.surfaceOf(rt, sw, sh);
		const sctx = surface.ctx;
		sctx.setTransform(1, 0, 0, 1, 0, 0);
		sctx.globalAlpha = 1;
		sctx.globalCompositeOperation = 'source-over';
		sctx.clearRect(0, 0, sw, sh);
		sctx.save();
		try {
			sctx.setTransform(sw / rect.w, 0, 0, sh / rect.h, (-rect.x * sw) / rect.w, (-rect.y * sh) / rect.h);
			rt.draw(sctx, frame);
		} finally {
			sctx.restore();
		}
		const ctx = this.ctx;
		const inv = sceneHomographyInverse(m as Parameters<typeof sceneHomographyInverse>[0]);
		const gl = inv && !rt.taintedSurface ? this.warper() : null;
		let warped = false;
		if (gl && inv) {
			try {
				warped = gl.warp(surface.canvas, inv, rect, bounds);
			} catch (e) {
				// Холст слоя «испорчен» файлом с другого адреса без CORS (превью сайта): WebGL его не берёт,
				// а 2D-холст кадра — берёт; дальше этот слой — сеткой, остальные — по-прежнему WebGL.
				if (!(e instanceof Error && (e.name === 'SecurityError' || /tainted|cross-origin/i.test(e.message)))) throw e;
				rt.taintedSurface = true;
				this.noteTransform(rt);
			}
		}
		if (warped && gl) {
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.drawImage(gl.canvas, 0, 0, bounds.w, bounds.h, bounds.x, bounds.y, bounds.w, bounds.h);
			return;
		}
		// Без WebGL (или контекст потерян только что) — сетка; предупреждение у слоя.
		if (!rt.transformNote) this.noteTransform(rt, true);
		if (ctx.globalAlpha >= 1) {
			drawMesh(ctx, surface.canvas, rect, m);
			return;
		}
		// С прозрачностью куски сетки перекрывались бы двойной заливкой: сначала целиком, потом с `globalAlpha`.
		if (!this.meshSurface) this.meshSurface = newSurface(bounds.w, bounds.h);
		const mesh = this.meshSurface;
		if (mesh.canvas.width < bounds.w) mesh.canvas.width = bounds.w;
		if (mesh.canvas.height < bounds.h) mesh.canvas.height = bounds.h;
		mesh.ctx.setTransform(1, 0, 0, 1, 0, 0);
		mesh.ctx.globalAlpha = 1;
		mesh.ctx.clearRect(0, 0, mesh.canvas.width, mesh.canvas.height);
		drawMesh(mesh.ctx, surface.canvas, rect, m, [bounds.x, bounds.y]);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(mesh.canvas, 0, 0, bounds.w, bounds.h, bounds.x, bounds.y, bounds.w, bounds.h);
	}

	private async loadAudioOf(rt: Runtime): Promise<void> {
		try {
			await rt.loadAudio();
		} catch (e) {
			rt.warnings.push(`«${layerName(rt.layer)}»: звук не загрузился: ${message(e)}`);
		}
	}

	/** Контейнер для `<video>`: скрытый, в документе (иначе WebKit может не отдавать кадры). */
	mediaBox(): HTMLElement | null {
		if (this.box !== undefined) return this.box;
		this.box = null;
		if (typeof document !== 'undefined' && document.body && typeof document.createElement === 'function') {
			const box = document.createElement('div');
			box.setAttribute('data-stream-scene', 'media');
			box.style.cssText = 'position:fixed;left:-4px;top:-4px;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none;';
			document.body.appendChild(box);
			this.box = box;
		}
		return this.box;
	}

	/** Файлы слоя у хозяина; неудача — предупреждение слоя. */
	async media(ref: LayerFileRef, rt: Runtime): Promise<SceneMediaItem[] | null> {
		try {
			const items = await this.host.media(ref);
			if (!items?.length) rt.warnings.push(`«${layerName(rt.layer)}»: файл не найден`);
			return items;
		} catch (e) {
			rt.warnings.push(`«${layerName(rt.layer)}»: файл недоступен: ${message(e)}`);
			return null;
		}
	}

	/** Источники звука слоя у хозяина; неудача — предупреждение слоя. */
	async audioSources(ref: LayerFileRef, rt: Runtime): Promise<(SceneAudioSource | null)[] | null> {
		try {
			const list = await this.host.audio(ref);
			if (list === null) rt.warnings.push(`«${layerName(rt.layer)}»: звук недоступен`);
			return list;
		} catch (e) {
			rt.warnings.push(`«${layerName(rt.layer)}»: звук недоступен: ${message(e)}`);
			return null;
		}
	}

	/** Шрифты поля карточки — один раз на ссылку за жизнь сцены. */
	private fonts(ref: LayerFileRef): Promise<SceneFontsResult | Error> {
		const key = stableJson(ref);
		let cached = this.fontCache.get(key);
		if (!cached) {
			cached = this.host.loadFonts(ref).then(
				(r) => ({ families: Array.isArray(r?.families) ? r.families : [], failed: Array.isArray(r?.failed) ? r.failed : [] }),
				(e: unknown) => (e instanceof Error ? e : new Error(String(e))),
			);
			this.fontCache.set(key, cached);
		}
		return cached;
	}

	/** Предупреждения шрифта текстового слоя (загружает шрифты карточки). */
	async fontWarnings(layer: SceneLayerV1): Promise<string[]> {
		const p = readText(layer.props);
		const name = `«${layerName(layer)}»`;
		if (!p.ref) return isGenericFamily(p.family) ? [] : [`${name}: шрифт «${p.family}» не из карточки — запасной (системный или программы)`];
		const res = await this.fonts(p.ref);
		if (res instanceof Error) return [`${name}: шрифты карточки не загрузились (${res.message}) — запасной «${p.family}»`];
		const out = res.failed.map((file) => `${name}: файл шрифта «${file}» не читается как шрифт`);
		const wanted = p.family.toLowerCase();
		if (!res.families.some((f) => f.toLowerCase() === wanted)) {
			out.push(`${name}: в карточке нет шрифта «${p.family}»${res.families.length ? ` (есть: ${res.families.join(', ')})` : ''} — запасной`);
		}
		return out;
	}

	/** Догрузить звук, если хозяин включил приёмник после создания сцены. */
	private ensureAudio(): void {
		for (const rt of this.runtimes) void this.loadAudioOf(rt);
	}

	async ready(): Promise<SceneWarnings> {
		await this.loading;
		const byLayer: Record<string, string[]> = {};
		const warnings: string[] = [];
		for (const rt of this.runtimes) {
			const list = rt.transformNote ? [...rt.warnings, rt.transformNote] : rt.warnings;
			if (!list.length) continue;
			byLayer[rt.layer.id] = [...list];
			warnings.push(...list);
		}
		return { warnings, byLayer };
	}

	private logLayerError(rt: Runtime, e: unknown, now: number): string {
		const text = `«${layerName(rt.layer)}»: ${message(e)}`;
		const last = this.errorLoggedAt.get(rt.layer.id);
		if (last === undefined || now - last >= ERROR_LOG_MS || now < last) {
			this.errorLoggedAt.set(rt.layer.id, now);
			this.host.log('error', `слой пропущен — ${text}`);
		}
		return text;
	}

	async renderFrame(n: number, nowMs: number): Promise<{ layerErrors: string[] }> {
		const layerErrors: string[] = [];
		if (this.disposed) return { layerErrors };
		const frame: Frame = { n, t: n / this.fps, now: nowMs, offline: this.offline, frameSec: 1 / this.fps };
		const clock = Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();
		const runtimes = this.runtimes;
		const failed = new Set<Runtime>();
		if (frame.offline) {
			await Promise.all(
				runtimes
					.filter((rt) => rt.layer.visible)
					.map(async (rt) => {
						try {
							await rt.prepare(frame);
						} catch (e) {
							failed.add(rt);
							layerErrors.push(this.logLayerError(rt, e, clock));
						}
					}),
			);
		}
		const ctx = this.ctx;
		const { width, height } = this.scene.canvas;
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = 'source-over';
		ctx.fillStyle = '#000000';
		ctx.fillRect(0, 0, width, height);
		for (const rt of runtimes) {
			if (!rt.layer.visible) {
				rt.idle();
				continue;
			}
			if (failed.has(rt)) continue;
			ctx.save();
			try {
				ctx.globalAlpha = readBox(rt.layer).opacity;
				// Поворот и перспектива — матрицей договора, одним расчётом с редактором сайта.
				const geo = layerGeometry(rt.layer);
				if (!sceneLayerTransformed(geo)) rt.draw(ctx, frame);
				else {
					const m = sceneLayerHomography(geo);
					// Нет матрицы — пустая рамка или невыпуклые углы (предупреждение у слоя): не рисуем.
					if (m && !isProjective(m)) {
						const [a, b, c, d, e, f] = affineOf(m);
						ctx.setTransform(a, b, c, d, e, f);
						rt.draw(ctx, frame);
					} else if (m) this.drawProjective(rt, frame, geo, m);
				}
			} catch (e) {
				layerErrors.push(this.logLayerError(rt, e, clock));
			} finally {
				ctx.restore();
			}
		}
		ctx.restore();
		this.lastT = frame.t;
		return { layerErrors };
	}

	async audio(fromSample: number, count: number): Promise<Float32Array> {
		const frames = Math.max(0, Math.floor(count));
		const out = new Float32Array(frames * 2);
		if (this.disposed || !this.host.audioSink || frames === 0) return out;
		this.ensureAudio();
		const runtimes = this.runtimes;
		const videoAudible = runtimes.some((rt) => rt instanceof VideoRuntime && rt.audibleAt(fromSample));
		const parts = await Promise.all(
			runtimes.map(async (rt) => {
				try {
					return await rt.mixAudio(fromSample, frames, videoAudible);
				} catch (e) {
					this.logLayerError(rt, e, Date.now());
					return null;
				}
			}),
		);
		for (const part of parts) if (part) mixInto(out, part, 1);
		for (let i = 0; i < out.length; i++) out[i] = softLimit(out[i]);
		return out;
	}

	apply(next: StreamSceneV1, cards: SceneCards): Promise<{ ok: true } | { ok: false; reason: string }> {
		const run = this.chain.then(() => this.doApply(next, cards ?? {}));
		this.chain = run.catch(() => {});
		return run;
	}

	private async doApply(next: StreamSceneV1, cards: SceneCards): Promise<{ ok: true } | { ok: false; reason: string }> {
		if (this.disposed) return { ok: false, reason: 'сцена закрыта' };
		const reason = rejectReason(next, this.scene);
		if (reason) return { ok: false, reason };
		const plan = planApply(this.scene, next);
		const reuse = new Set([...plan.kept, ...plan.changed]);
		const byId = new Map(this.runtimes.map((rt) => [rt.layer.id, rt]));
		// Новое начинает своё время со следующего кадра.
		const origin = this.lastT === null ? 0 : this.lastT + 1 / this.fps;
		const created: Runtime[] = [];
		const nextRuntimes = next.layers.map((layer) => {
			const old = byId.get(layer.id);
			if (old && reuse.has(layer.id)) return old;
			const rt = this.makeRuntime(layer, origin);
			created.push(rt);
			return rt;
		});
		const previousCards = this.cards;
		let commits: (() => void)[];
		try {
			this.cards = cards; // новые слои плагинов берут стиль из новых карточек
			const [, retargeted] = await Promise.all([
				this.loadAll(created),
				Promise.all(next.layers.filter((l) => reuse.has(l.id)).map((l) => (byId.get(l.id) as Runtime).retarget(l, cards))),
			]);
			commits = retargeted;
		} catch (e) {
			this.cards = previousCards;
			for (const rt of created) rt.dispose();
			return { ok: false, reason: `новая сцена не загрузилась: ${message(e)}` };
		}
		if (this.disposed) {
			for (const rt of created) rt.dispose();
			return { ok: false, reason: 'сцена закрыта' };
		}
		for (const commit of commits) commit();
		const keep = new Set(nextRuntimes);
		const dropped = this.runtimes.filter((rt) => !keep.has(rt));
		this.runtimes = nextRuntimes;
		this.scene = next;
		// Рамку и углы могли поменять — предупреждения преобразования заново.
		for (const rt of nextRuntimes) this.noteTransform(rt);
		for (const rt of dropped) {
			this.surfaces.delete(rt);
			try {
				rt.dispose();
			} catch (e) {
				this.host.log('warn', `«${layerName(rt.layer)}»: освобождение: ${message(e)}`);
			}
		}
		this.loading = Promise.resolve();
		return { ok: true };
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		for (const rt of this.runtimes) {
			try {
				rt.dispose();
			} catch {
				// освобождаем остальное
			}
		}
		this.runtimes = [];
		this.surfaces.clear();
		this.meshSurface = null;
		this.gl?.dispose();
		this.gl = null;
		this.box?.remove();
		this.box = null;
	}
}

/** `export default` — `CreateScene` договора. */
const createScene: CreateScene = async (init: SceneInit): Promise<SceneInstance> => {
	const reason = rejectReason(init?.scene, null);
	if (reason) throw new Error(reason);
	const core = new SceneCore(init);
	return {
		ready: () => core.ready(),
		renderFrame: (n, nowMs) => core.renderFrame(n, nowMs),
		audio: (fromSample, count) => core.audio(fromSample, count),
		apply: (scene, cards) => core.apply(scene, cards),
		dispose: () => core.dispose(),
	};
};

export default createScene;

/** Для хозяев, которым нужен тип модуля целиком. */
export type { LayerModuleExports };
