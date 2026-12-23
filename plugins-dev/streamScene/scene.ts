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
//     (в офлайн-рендере — точная перемотка). `text` — шрифт `font.family` из `host.loadFonts(font.ref)` (карточка —
//     старые сцены; шрифт сайта — ссылку `site-font` подставляет сайт, файл уезжает машине с задачей),
//     запасной — с предупреждением (у общего семейства CSS без `ref`, `sans-serif` и т. п., — без).
//   - Шрифты кадра вне текстовых слоёв (`scene.fonts`: поля стиля слоёв плагинов вида `font`) — тоже через
//     `host.loadFonts`, до первого кадра и при `apply`; неудача — предупреждение в `ready()`, запасной шрифт.
//   - Звук (Д5) — от номера сэмпла: свой звук видимых видеослоёв (время по модулю длины плейлиста) и
//     видимые звуковые слои (треки карточки случайно, без повтора подряд, без пауз; зерно — `id`
//     слоя), у каждого свой `volume`; `onlyWhenNoVideoAudio` — огибающая ~0,5 с. Без приёмника
//     (`audioSink: false`) источники не запрашиваются и не сводятся.
//   - Слой плагина (договор `add-chart-plugin` Р1) рисует в свой холст размером с рамку; `props` —
//     как есть, кроме `plugin`; `style` — значения из карточки (`cards[cardId].values.style`, JSON)
//     или встроенного пресета (`presets` из `layer.js`). `apply` с другими свойствами — `update`, без
//     него — пересоздание. Части сборки слоя (`env.loadPart`, 3D-движок «Графика») и файлы поля
//     (`env.files`) слой получает от хозяина сцены (`host.layerPart`, `host.files`), если хозяин их даёт.
//   - `apply`: слои по `id` (diff.ts): неизменённые играют дальше, новое грузится до переключения,
//     удалённое освобождается после; смена `canvas` и видимая камера — отказ.
//   - Реакции (add-stream-reactions Д3, Д4; `reactions/`): сцена v2 с `reactions` — на каждом такте до рисования
//     шаг исполнителя по данным источников (слои правил опрашиваются вместе с плашками и текстами); действия —
//     наложения поверх сцены (видимость слоя, элемента через `act`, текст слоя, пресет через `update`) с `sec` и
//     снятием при выходе правила `while`; `apply` снимает наложения изменённых слоёв, пересозданный слой — новый
//     источник; `journal()` — сработавшие правила. Витрина `trigger(ruleId, data?)` (Д13) — действия правила сейчас,
//     без условий, баннер и реакции срочные, данные подставные; прогон на истории (`init.replay`, всегда офлайн) — слои
//     плагинов роликом за период со скоростью, часы такта — время истории, правила и плеер по времени такта; офлайн
//     источники готовятся до первого кадра (`signals` + `prepare`: разгон графика — до `ready()`, за кадрами сети нет).
//     Баннеры (Д5) — очередь сцены, рисует слой «Баннер»; звуки
//     событий (Д6) — источники с началом в такте срабатывания, до 8; приглушение музыки — действием правила и за
//     персонажа со звуком; «Персонаж» (Д7, Д8) — плеер по состояниям-полям одной карточки; музыка v2 (Д11) — сведение
//     равной мощности, тихие хвосты, громкость по разбору файла.

import type {
	CreateScene,
	LayerContext2D,
	LayerEnv,
	LayerFileRef,
	LayerFrame,
	LayerInstance,
	LayerModule,
	LayerModuleExports,
	LayerSignals,
	SceneAudioSource,
	SceneCards,
	SceneCharacterPropsV2,
	SceneFontsResult,
	SceneHost,
	SceneInit,
	SceneInstance,
	SceneMediaItem,
	SceneActionV1,
	SceneJournalEntry,
	SceneReactionsV1,
	SceneStyleRefV1,
	SceneWarnings,
	SignalDescriptor,
	StreamScene,
} from '../../kit/plugin/contract';
import type { LayerEffect } from '../../kit/plugin/contract';
import { SCENE_BANNER_DEFAULTS, SCENE_REACTIONS_DEFAULTS, sceneHomographyInverse, sceneLayerHomography, sceneLayerQuad, sceneLayerTransformed, type SceneLayerGeometry } from '../../kit/plugin/contract';
import { RATE, TrackSchedule, MusicSchedule, duckBlock, envelopeBlock, envelopeStep, gainOfDb, mixInto, pieceGain, playlistAt, playlistSegments, sampleStarts, softLimit, type Duck, type DuckState, type EnvelopeState } from './audio';
import { planApply, rejectReason } from './diff';
import { Runtime, layerName, message, newSurface, type Frame, type SceneLayer, type Surface } from './runtime';
import { BadgeRuntime } from './badge/runtime';
import { affineOf, fitRect, isProjective, quadBounds, type Rect } from './geometry';
import { fillSignals, readCatalog, templateSources, type BindContext, type BindResult, type BindSource, type SceneBind } from './bind';
import { isRecord, readAudio, readBadge, readBadgeSource, readBox, readImage, readPluginRef, readStyleRef, readText, readVideo, stableJson, type TextBind } from './props';
import { cssFont, drawText, isGenericFamily } from './text';
import { followVideo, seekExact, waitMedia } from './video';
import { GlWarper, drawMesh } from './warp';
import { initialEngineState, keepRules, resetSource, sceneClock as sceneClockOf, stepReactions as stepEngine, winners, type EngineState, type Fired } from './reactions/engine';
import { characterPlayerOf, readBannerProps, readCharacterProps, readReactions, reactionSources } from './reactions/parse';
import { fillActionText, sceneBindOf } from './reactions/text';
import { initialSfx, mixSfx, pushSfx, type SfxField, type SfxState } from './reactions/sfx';
import { bannerView as viewOf, emptyQueue, pushBanner, stepQueue, type QueueState } from './banner/queue';
import { BannerRuntime } from './banner/runtime';
import { CharacterRuntime } from './character/runtime';
import { BADGE_COLORS_DEFAULT } from './badge/kinds';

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
/** Записей в журнале сработавших правил (Д13). */
export const JOURNAL_MAX = 2000;
/** Сколько ждать первого кадра и длительности видео при загрузке. */
const MEDIA_TIMEOUT_MS = 20_000;


/** Геометрия слоя для расчётов договора: рамка с умолчаниями (`readBox`), поворот и углы как есть. */
export function layerGeometry(layer: SceneLayer): SceneLayerGeometry {
	const { x, y, w, h } = readBox(layer);
	return { x, y, w, h, rotation: layer.rotation, corners: layer.corners };
}

/** Предупреждения преобразования слоя. */
export const NOTE_NOT_CONVEX = 'углы перспективы перекрутились (четырёхугольник не выпуклый) — слой не рисуется';
export const NOTE_MESH = 'перспектива без WebGL — рисуется сеткой из треугольников';
/** Файл слоя с другого адреса без CORS: в WebGL его не загрузить (холст «испорчен») — сетка, как без WebGL. */
export const NOTE_MESH_CORS = 'файл слоя с другого адреса без CORS — перспектива рисуется сеткой из треугольников';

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

// ── Реакции: команды слою, стиль ссылкой, слои «Персонаж» и «Баннер» ─────────────────────────

/** Команда слою от правила (`instance.act`, add-chart-3d Д14): эффект или видимость элемента; `visible: null` — снять наложение (как в стиле). */
type LayerAct = { type: 'effect'; effect: LayerEffect; at?: string; dir?: 'up' | 'down'; color?: string; strength?: number } | { type: 'element'; element: string; visible: boolean | null };
type Actable = { act?: (action: LayerAct) => void };

/** Стиль ссылкой — значения: карточка (`cards[cardId].values.style`, JSON) или встроенный пресет (`presets` модуля); нет — `undefined` с предупреждением. */
function styleValuesOf(ref: SceneStyleRefV1, cards: SceneCards, exports: Readonly<Record<string, unknown>>, warn: (text: string) => void): unknown {
	if ('cardId' in ref) {
		const value = cards[ref.cardId]?.values?.style;
		if (typeof value !== 'string') {
			warn(`нет стиля карточки ${ref.cardId} — стиль плагина по умолчанию`);
			return undefined;
		}
		try {
			const parsed: unknown = JSON.parse(value);
			if (!isRecord(parsed)) {
				warn(`стиль карточки ${ref.cardId} — не объект`);
				return undefined;
			}
			return parsed;
		} catch {
			warn(`стиль карточки ${ref.cardId} — не JSON`);
			return undefined;
		}
	}
	const presets = Array.isArray(exports.presets) ? (exports.presets as unknown[]) : [];
	const found = presets.find((p) => isRecord(p) && p.id === ref.preset);
	if (isRecord(found) && isRecord(found.style)) return found.style;
	warn(`у плагина нет пресета «${ref.preset}» — стиль по умолчанию`);
	return undefined;
}


// ── Текст ───────────────────────────────────────────────────────────────────

class TextRuntime extends Runtime {
	async load(): Promise<void> {
		this.warnings = await this.core.fontWarnings(this.layer);
	}

	async retarget(next: SceneLayer): Promise<() => void> {
		const warnings = await this.core.fontWarnings(next);
		return () => {
			this.layer = next;
			this.warnings = warnings;
		};
	}

	/**
	 * Сцена v2 (add-scene-widgets Д12): есть `props.bind` — текст каждый такт проходит подстановку по данным
	 * источника (последние данные такта — у сцены, Д3); нет — текст как есть, фигурные скобки ничего не значат.
	 */
	draw(ctx: LayerContext2D, frame: Frame): void {
		const p = readText(this.layer.props);
		// Наложение текста правилом реакций (Д4): текст действия вместо текста слоя, пока правило его держит.
		const override = this.core.textOverrideOf(this.layer.id);
		const text = override ?? (p.bind ? this.core.fillText(p.text, p.bind).text : p.text);
		drawText(ctx, { ...p, text }, readBox(this.layer), cssFont(p.size, p.family));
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

	/** Слышен ли слой в начале блока: виден (с наложениями реакций), громкость > 0, у файла этого места есть дорожка. */
	audibleAt(from: number): boolean {
		const p = this.props;
		const starts = this.starts;
		if (!this.core.layerVisible(this.layer) || p.volume <= 0 || this.audioState !== 'ready' || !starts) return false;
		const seg = playlistSegments(starts, p.loop, from - this.originSample, 1)[0];
		return !!seg && !!this.sources[seg.file];
	}

	async mixAudio(from: number, count: number): Promise<Float32Array | null> {
		const p = this.props;
		const starts = this.starts;
		// Видимость — та же, что у рисования (с наложениями реакций): скрытый правилом слой не звучит.
		if (!this.core.layerVisible(this.layer) || p.volume <= 0 || this.audioState !== 'ready' || !starts) return null;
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
	private items: SceneMediaItem[] = [];
	private schedule: TrackSchedule | null = null;
	private music: MusicSchedule | null = null;
	private envelope: EnvelopeState | null = null;
	/** До какого сэмпла времени слоя музыка уже сведена (`mixAudio`); `null` — ещё не звучала. */
	private mixedTo: number | null = null;

	private get props() {
		return readAudio(this.layer.props);
	}

	async load(): Promise<void> {
		if (!readAudio(this.layer.props).src) this.warn('нет карточки с треками');
	}

	/** Длины, тихие хвосты, сведение и громкости треков по свойствам слоя (Д11). */
	private scheduleInputs() {
		const p = this.props;
		const lengths = this.sources.map((s) => (s && s.length > 0 ? Math.floor(s.length) : 0));
		const tails = this.items.map((item) => (p.useTails && typeof item.media?.tailSec === 'number' && item.media.tailSec > 0 ? Math.round(item.media.tailSec * RATE) : 0));
		const cross = Math.round(p.crossfadeSec * RATE);
		const gains = this.items.map((item) => gainOfDb(item.media?.gainDb));
		return { lengths, tails, cross, gains };
	}

	async loadAudio(): Promise<void> {
		const { src } = this.props;
		if (this.audioState !== 'idle' || !src) return;
		this.audioState = 'loading';
		const [list, items] = await Promise.all([this.core.audioSources(src, this), this.core.media(src, this)]);
		this.sources = list ?? [];
		this.items = items ?? [];
		const { lengths, tails, cross, gains } = this.scheduleInputs();
		// Зерно — id слоя: порядок треков одинаков в превью, эфире и офлайн-рендере.
		if (cross > 0 || tails.some((t) => t > 0)) this.music = new MusicSchedule(lengths, tails, cross, gains, this.layer.id);
		else this.schedule = new TrackSchedule(lengths, this.layer.id);
		if (lengths.some((len) => len > 0) && !this.schedule && this.music?.empty) this.music = null;
		if (this.sources.length && (this.schedule?.empty || this.music?.empty)) this.warn('в карточке нет треков со звуком');
		this.audioState = 'ready';
	}

	/**
	 * `apply` без смены источника (ревизия 2026-12-23): сменились сведение (`crossfadeSec`) или хвосты (`useTails`) —
	 * расписание перестраивается: уже начавшиеся треки звучат дальше с того же места (текущий не перезапускается),
	 * следующие — по новым правилам (`MusicSchedule.continueFrom`). Музыка ещё не звучала — расписание как при загрузке.
	 * Прочие поля (громкость, приглушение) читаются каждый блок сами.
	 */
	async retarget(next: SceneLayer): Promise<() => void> {
		return () => {
			const before = this.props;
			this.layer = next;
			const after = this.props;
			if (this.audioState !== 'ready' || (before.crossfadeSec === after.crossfadeSec && before.useTails === after.useTails)) return;
			const { lengths, tails, cross, gains } = this.scheduleInputs();
			const prev = this.music ?? this.schedule;
			if (this.mixedTo === null || !prev) {
				this.music = null;
				this.schedule = null;
				if (cross > 0 || tails.some((t) => t > 0)) this.music = new MusicSchedule(lengths, tails, cross, gains, this.layer.id);
				else this.schedule = new TrackSchedule(lengths, this.layer.id);
				if (this.music?.empty) this.music = null;
				return;
			}
			const music = new MusicSchedule(lengths, tails, cross, gains, this.layer.id);
			try {
				music.continueFrom(prev, this.mixedTo);
			} catch {
				// Другой ряд треков — не продолжить: новое расписание с начала времени слоя.
				this.music = new MusicSchedule(lengths, tails, cross, gains, this.layer.id);
				this.schedule = null;
				return;
			}
			this.music = music.empty ? null : music;
			this.schedule = null;
		};
	}

	private get empty(): boolean {
		return this.audioState !== 'ready' || (!!this.schedule && this.schedule.empty) || (!!this.music && this.music.empty);
	}

	async mixAudio(from: number, count: number, videoAudible: boolean): Promise<Float32Array | null> {
		const p = this.props;
		// Огибающая идёт всегда, даже у скрытого слоя: музыка возвращается без щелчка.
		const target = p.onlyWhenNoVideoAudio && videoAudible ? 0 : 1;
		const env = envelopeBlock(this.envelope, target, from, count, envelopeStep());
		this.envelope = env.state;
		const local = from - Math.round(this.origin * RATE);
		// Время расписания идёт и у скрытого слоя: «текущий трек» перенастройки — по последнему запрошенному блоку.
		if (this.audioState === 'ready') this.mixedTo = Math.max(this.mixedTo ?? 0, local + count);
		// Видимость — с наложениями реакций (действие «скрыть» глушит и звук слоя).
		if (!this.core.layerVisible(this.layer) || p.volume <= 0 || this.empty) return null;
		// Приглушение (Д6): действие «приглушить» и персонаж со звуком (`duckForCharacter`) — к цели за 0,15 с, назад за 0,5 с.
		const duck = this.core.duckGains(this, from, count);
		let out: Float32Array;
		if (this.music) {
			// Сведение равной мощности (Д11): входящий трек — sin, выходящий — cos; громкость трека — по разбору (`gainDb`);
			// затем огибающая и приглушение слоя — общим коэффициентом кадра.
			const pieces = this.music.pieces(local, count);
			const blocks = await Promise.all(pieces.map((pc) => readSource(this.sources[pc.file] as SceneAudioSource, pc.from, pc.count)));
			const out = new Float32Array(count * 2);
			pieces.forEach((pc, i) => {
				const g = new Float32Array(count);
				for (let k = 0; k < pc.count; k++) g[pc.outFrom + k] = pieceGain(pc, k);
				mixInto(out, blocks[i], g, pc.outFrom);
			});
			for (let k = 0; k < count; k++) {
				const g = env.gains[k] * duck[k] * p.volume;
				out[k * 2] *= g;
				out[k * 2 + 1] *= g;
			}
			return out;
		}
		if (!this.schedule) return null;
		const segments = this.schedule.segments(local, count).filter((sg) => this.sources[sg.file]);
		if (!segments.length) return null;
		out = new Float32Array(count * 2);
		const blocks = await Promise.all(segments.map((sg) => readSource(this.sources[sg.file] as SceneAudioSource, sg.from, sg.count)));
		// v1 (без сведения и хвостов): огибающая × громкость — тот же порядок операций, что раньше (приглушение — 1, умножение
		// на 1 точно), звук v1-сцены байт в байт как в линии 0.1.
		const gains = env.gains;
		for (let i = 0; i < gains.length; i++) gains[i] = gains[i] * duck[i] * p.volume;
		segments.forEach((sg, i) => mixInto(out, blocks[i], gains, sg.outFrom));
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
	if (ref) {
		const value = styleValuesOf(ref, cards, exports, warn);
		if (value !== undefined) out.style = value;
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
	/** Наложение пресета правилом реакций (add-stream-reactions Д4): стиль действия вместо стиля слоя, до снятия. */
	private styleOverride: SceneStyleRefV1 | null = null;

	/**
	 * Окружение слоя: окружение хозяина со своим сигналом — он гаснет и с сессией, и с самим слоем. Части
	 * сборки и файлы поля — от хозяина сцены, если он их даёт (add-chart-3d 2.5, design Д4, Д15):
	 * `loadPart` привязан к плагину и линии ЭТОГО слоя (`host.layerPart(id, line, name)` — часть той же
	 * сборки, что `layer.js`), `files` — `host.files(ref)`. У хозяина их нет — у слоя их нет: 3D-слой
	 * рисует сообщение «3D недоступен», остальное — как раньше.
	 */
	private makeEnv(layer: SceneLayer): { env: LayerEnv; controller: AbortController } {
		const base = this.core.host.layerEnv();
		const controller = new AbortController();
		if (base.signal?.aborted) controller.abort();
		else base.signal?.addEventListener?.('abort', () => controller.abort(), { once: true });
		const env: LayerEnv = { ...base, signal: controller.signal };
		const ref = readPluginRef(layer.props);
		const { layerPart, files } = this.core.host;
		if (ref && typeof layerPart === 'function') env.loadPart = (name) => layerPart(ref.id, ref.line, name);
		if (typeof files === 'function') env.files = (fileRef) => files(fileRef);
		return { env, controller };
	}

	private resolve(layer: SceneLayer, cards: SceneCards, warnings: string[]): Record<string, unknown> {
		const props = this.core.replayProps(pluginLayerProps(layer.props, cards, this.exports, (text) => warnings.push(`«${layerName(layer)}»: ${text}`)));
		// Наложение пресета (реакции): стиль действия — вместо стиля слоя, пока правило его держит.
		if (!this.styleOverride) return props;
		const style = styleValuesOf(this.styleOverride, cards, this.exports, (text) => warnings.push(`«${layerName(layer)}»: ${text}`));
		return style === undefined ? props : { ...props, style };
	}

	/**
	 * Сменить пресет наложением (действие «стиль», Д4): `update({ style })` слоя без пересоздания, как `apply`; `null` —
	 * вернуть стиль слоя. Без `update` у слоя — предупреждение (пресет не сменится). Возвращает фиксацию для проверки.
	 */
	async setStyleOverride(ref: SceneStyleRefV1 | null): Promise<void> {
		this.styleOverride = ref;
		if (!this.module || !this.instance) return;
		const warnings: string[] = [];
		const props = this.resolve(this.layer, this.core.cards, warnings);
		const key = stableJson(props);
		if (key === this.propsKey) return;
		if (!this.instance.update) {
			this.warn('слой не принимает новые свойства (нет update) — пресет правилом не сменить');
			return;
		}
		try {
			await this.instance.update(props);
			this.propsKey = key;
		} catch (e) {
			this.warn(`пресет правилом не применён: ${message(e)}`);
		}
	}

	/** Команда слою от правила (`instance.act`, add-chart-3d Д14): эффект или видимость элемента; слоя нет — пропускается. */
	act(action: LayerAct): void {
		const instance = this.instance as (LayerInstance & Actable) | null;
		if (!instance?.act || typeof instance.act !== 'function') return;
		try {
			instance.act(action);
		} catch (e) {
			this.warn(`команда правила не принята: ${message(e)}`);
		}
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
			const { env, controller } = this.makeEnv(this.layer);
			this.controller = controller;
			this.instance = await this.module.create(props, env);
			this.propsKey = stableJson(props);
		} catch (e) {
			this.controller?.abort();
			this.warn(`слой плагина ${ref.id}@${ref.line} не создан: ${message(e)}`);
			this.loadErrors = [this.warnings[this.warnings.length - 1]];
		}
	}

	async retarget(next: SceneLayer, cards: SceneCards): Promise<() => void> {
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
		const { env, controller } = this.makeEnv(next);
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

	/**
	 * Данные слоя на такт (`signals(frame)` договора, add-scene-widgets Д1, Д3): кадр — тот же, что получил бы
	 * `draw` (рамка слоя, `t`, `now`). У слоя без метода — `null`: слой не источник. Бросает — сцена гасит ошибку.
	 */
	signals(frame: Frame): LayerSignals | null {
		if (!this.instance?.signals) return null;
		const { w, h } = this.size();
		return this.instance.signals(this.frameOf(frame, w, h));
	}

	/** Каталог данных модуля (`signalCatalog` — именованный экспорт `layer.js`, Д2); нет или негодный — пустой. */
	get catalog(): SignalDescriptor[] {
		return readCatalog(this.exports.signalCatalog);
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

/** Подставные данные витрины (Д13): `value: 123`, `count: 4`, `window: 64`; `dir: 'up'` — баннер цветом по направлению и `{dir}` показывают рост. */
const SHOWCASE_SAMPLE: Record<string, number | string> = { value: 123, count: 4, window: 64, dir: 'up' };

/** Данные упавшего источника на такт: пустые (плашки рисуют прочерки). */
const NO_SIGNALS: LayerSignals = { ready: false, values: {}, states: {}, changes: {}, events: [] };

/**
 * На какие слои ссылается слой (design Д3): `source` плашки и `{слой.имя}` её своих подписей (`props.labels`, та же
 * грамматика `bind.ts`, ревизия 2026-12-23: `{chart2.price}` в плашке графика `chart1` опрашивает и `chart2`);
 * `bind.source` и `{слой.имя}` текста с подстановками. Только на эти слои сцена зовёт `signals(frame)`.
 */
export function sourceRefsOf(layer: SceneLayer): string[] {
	const out: string[] = [];
	if (layer.type === 'badge') {
		const source = readBadgeSource(layer.props);
		if (source) out.push(source);
		for (const template of Object.values(readBadge(layer.props).labels)) for (const id of templateSources(template)) if (!out.includes(id)) out.push(id);
	} else if (layer.type === 'text') {
		const p = readText(layer.props);
		if (p.bind?.source) out.push(p.bind.source);
		for (const id of templateSources(p.text)) out.push(id);
	}
	return out;
}

/**
 * Наложение действия правила поверх сцены (Д4): видимость слоя или элемента, текст слоя, пресет слоя. `until` — до
 * какого такта (`sec` действия); `null` — до следующего действия, конца правила `while` или `apply`.
 */
type Override =
	| { kind: 'visible'; layer: string; element?: string; value: boolean; ruleId: string; mode: 'once' | 'while'; until: number | null }
	| { kind: 'text'; layer: string; template: string; text: string; ruleId: string; mode: 'once' | 'while'; until: number | null }
	| { kind: 'style'; layer: string; ref: SceneStyleRefV1; ruleId: string; mode: 'once' | 'while'; until: number | null };

/** Наложение без служебных полей — что ставит действие. */
type OverrideDraft = Override extends infer O ? (O extends Override ? Omit<O, 'ruleId' | 'mode' | 'until'> : never) : never;
const overrideKey = (o: Override): string => (o.kind === 'visible' ? `visible:${o.layer}${o.element ? `#${o.element}` : ''}` : `${o.kind}:${o.layer}`);

/** Цель приглушения на момент `t` (с): действия «приглушить» и приглушение за персонажа. */
function duckTargetOf(ducks: readonly Duck[], t: number, characterLevel: number | null): number {
	let target = 1;
	for (const d of ducks) if (t >= d.from - 1e-9 && t < d.until) target = Math.min(target, Math.min(1, Math.max(0, d.level)));
	if (characterLevel !== null) target = Math.min(target, Math.min(1, Math.max(0, characterLevel)));
	return target;
}

class SceneCore {
	readonly host: SceneHost;
	readonly canvas: HTMLCanvasElement | OffscreenCanvas;
	readonly ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	scene: StreamScene;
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
	/** Данные источников последнего такта (add-scene-widgets Д3): id слоя → что отдал его `signals(frame)`. */
	private signalData: Record<string, LayerSignals> = {};
	/** Реакции сцены (add-stream-reactions Д3, Д4): правила (разобранные), память исполнителя и наложения действий. */
	private reactions: SceneReactionsV1 | null = null;
	private engineState: EngineState = initialEngineState();
	private overrides: Override[] = [];
	/** Очередь баннеров (Д5), звуки событий (Д6), приглушения музыки (Д6), базовые состояния персонажей от правил `while`. */
	private banners: QueueState = emptyQueue();
	private sfx: SfxState = initialSfx();
	private sfxFields = new Map<string, Promise<SfxField | null>>();
	private ducks: Duck[] = [];
	private readonly duckStates = new Map<Runtime, DuckState>();
	private characterBases = new Map<string, { state: string; ruleId: string }>();
	private readonly characterAudible = new Set<string>();
	/** Персонажи, у которых с прошлого шага плеера было событие «удивлённого возвращения». */
	private readonly characterSurprise = new Set<string>();
	/** Время последнего такта: на стене (мс) — для подстановок `{scene.clock}` и встроенных `clockMin` / `weekday`; в секундах — для `liveSec` / `quietSec`. */
	private frameNow = 0;
	private frameT = 0;
	/** Последние срабатывания такта (для проверок). */
	private lastFired: Fired[] = [];
	/** Журнал сработавших правил с начала (Д13): до `JOURNAL_MAX` записей. */
	private journal: SceneJournalEntry[] = [];
	/** Предупреждения «нет цели» — раз в минуту на ключ. */
	private readonly ruleWarnedAt = new Map<string, number>();
	/** Прогон на истории (Д13, только превью сайта): слои плагинов — роликом за период со скоростью; правила и плеер — по времени такта. */
	private replay: { from: number; to: number; speed: number } | null = null;
	/** Витрина (Д13): номер показа — зерно звуков; предупреждения «правила нет» — по id. */
	private showcaseCount = 0;
	private readonly showcaseWarned = new Set<string>();
	private lastFrame: Frame | null = null;
	/** Офлайн: источники, уже подготовленные до первого кадра (`primeSources`). */
	private readonly primed = new WeakSet<Runtime>();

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
		// Прогон на истории (Д13) — до создания слоёв: свойства слоёв плагинов разрешаются уже с наложением периода.
		const rp = init.replay;
		if (rp && Number.isFinite(rp.from) && Number.isFinite(rp.to) && Number.isFinite(rp.speed) && rp.to > rp.from && rp.speed > 0) this.replay = { from: rp.from, to: rp.to, speed: rp.speed };
		else if (rp) this.host.log('warn', 'прогон на истории: нужны from < to и speed > 0 — слои остаются в их режиме');
		// Прогон — всегда офлайн (Д13): кадр ждёт `prepare` слоёв и перемотку видео, даже если хозяин забыл `live: false`.
		this.offline = this.host.layerEnv().live === false || this.replay !== null;
		this.runtimes = init.scene.layers.map((layer) => this.makeRuntime(layer, 0));
		const reactions = init.scene.version === 2 ? init.scene.reactions : undefined;
		if (reactions !== undefined) {
			const parsed = readReactions(reactions);
			// `rejectReason` уже проверил; негодное здесь — только защита от вызова без проверки.
			this.reactions = parsed.ok ? parsed.value : null;
		}
		// Офлайн: источники готовятся до первого кадра (разгон и база 24 ч графика — до `ready()`, за кадрами сети нет).
		this.loading = this.loadAll(this.runtimes).then(() => this.primeSources());
		// Шрифты кадра (`scene.fonts`) — до первого кадра, вместе с загрузкой слоёв.
		this.loading = Promise.all([this.loading, this.loadSceneFonts(init.scene)]).then(() => undefined);
	}

	get closed(): boolean {
		return this.disposed;
	}

	get fps(): number {
		return this.host.fps > 0 ? this.host.fps : this.scene.canvas.fps;
	}

	private makeRuntime(layer: SceneLayer, origin: number): Runtime {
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
			case 'badge':
				return new BadgeRuntime(this, layer, origin);
			case 'character':
				return new CharacterRuntime(this, layer, origin);
			case 'banner':
				return new BannerRuntime(this, layer, origin);
			default:
				return new SkipRuntime(this, layer, origin);
		}
	}

	/**
	 * Опрос источников (add-scene-widgets Д3): до рисования такта — у каждого слоя, на который ссылается
	 * `source` плашки, `bind.source` или `{слой.имя}` текста, `signals(frame)` зовётся один раз за такт (и у скрытого);
	 * ответ лежит до следующего такта — плашки и тексты берут его оттуда. Слой без `signals` — не источник.
	 * Упавший источник — пустые данные на такт, в журнал — не чаще раза в минуту (как ошибки рисования).
	 */
	private pollSignals(frame: Frame, clock: number): void {
		const byId = new Map(this.runtimes.map((rt) => [rt.layer.id, rt] as const));
		const next: Record<string, LayerSignals> = {};
		for (const id of this.sourceIds()) {
			const src = byId.get(id);
			if (!(src instanceof PluginRuntime)) continue;
			try {
				const data = src.signals(frame);
				if (data) next[id] = data;
			} catch (e) {
				next[id] = NO_SIGNALS;
				const text = `источник «${layerName(src.layer)}» не отдал данные: ${message(e)}`;
				const last = this.errorLoggedAt.get(src.layer.id);
				if (last === undefined || clock - last >= ERROR_LOG_MS || clock < last) {
					this.errorLoggedAt.set(src.layer.id, clock);
					this.host.log('error', text);
				}
			}
		}
		this.signalData = next;
	}

	/**
	 * Id слоёв-источников сцены: `source` плашек, `bind.source` и `{слой.имя}` текстов, источники правил реакций (Д1, Д3:
	 * `when` / `and`) и события «удивлённого возвращения» персонажа — один опрос на слой за такт (и у скрытого).
	 */
	private sourceIds(): Set<string> {
		const ids = new Set<string>();
		for (const rt of this.runtimes) for (const id of sourceRefsOf(rt.layer)) ids.add(id);
		for (const id of reactionSources(this.reactions)) ids.add(id);
		for (const rt of this.runtimes) {
			if (rt.layer.type !== 'character') continue;
			const props = readCharacterProps(rt.layer.props);
			if (!props.ok) continue;
			for (const ref of this.characterSettingsOf(props.value).away.surpriseOn) if (ref && typeof ref === 'object' && 'layer' in ref) ids.add(ref.layer);
		}
		return ids;
	}

	/**
	 * Настройки плеера персонажа для сцены: события «удивлённого возвращения» из умолчаний — имена без слоя — привязаны к
	 * первому слою правил (Д8; заметки этапа 9a). Одна привязка у опроса источников и у проверки событий такта.
	 */
	private characterSettingsOf(props: SceneCharacterPropsV2) {
		return characterPlayerOf(props, reactionSources(this.reactions)[0] ?? null);
	}

	/**
	 * Офлайн (сборка ролика, прогон на истории Д13): до первого кадра (и после `apply` — до его ответа) каждый новый
	 * слой-источник (и скрытый) узнаёт, что его данные читают (`signals` такта 0), и готовит кадр (`prepare`): график
	 * начинает и дожидается загрузки разгона индикаторов и базы 24 ч — за кадрами сети нет. Подготовленный слой второй
	 * раз не трогается. Ошибка здесь — не ошибка: её назовёт кадр.
	 */
	private async primeSources(): Promise<void> {
		if (!this.offline || this.disposed) return;
		const ids = this.sourceIds();
		const replay = this.replay;
		const frame: Frame = { n: 0, t: 0, now: replay ? replay.from : 0, offline: true, frameSec: 1 / this.fps };
		await Promise.all(
			this.runtimes
				.filter((rt): rt is PluginRuntime => rt instanceof PluginRuntime && ids.has(rt.layer.id) && !this.primed.has(rt))
				.map(async (rt) => {
					this.primed.add(rt);
					try {
						rt.signals(frame);
						await rt.prepare(frame);
					} catch {
						// Кадр назовёт ошибку слоя сам.
					}
				}),
		);
	}

	/** Последние данные всех источников — редактору сайта (`SceneInstance.signals()`), копией: эфир не зовёт. */
	signals(): Record<string, LayerSignals> {
		return Object.fromEntries(Object.entries(this.signalData).map(([id, s]) => [id, { ...s, values: { ...s.values }, states: { ...s.states }, changes: { ...s.changes }, events: [...s.events] }]));
	}

	/** Данные источника последнего такта по id слоя; нет источника или слой не источник — `null`. */
	sourceSignals(id: string | null): LayerSignals | null {
		return id ? (this.signalData[id] ?? null) : null;
	}

	/** Контекст подстановок для плашки: источник по id, язык и пояс слоя. */
	bindContextOf(source: string | null, lang: 'en' | 'ru', utcOffset: number): BindContext {
		return { lang, source: source ? this.sourceOf(source) : null, byId: (id) => this.sourceOf(id), utcOffset, scene: this.sceneBind() };
	}

	/** Источник подстановок по id слоя: данные последнего такта и каталог модуля; слой не источник — `null`. */
	private sourceOf(id: string): BindSource | null {
		const rt = this.runtimes.find((r) => r.layer.id === id);
		if (!(rt instanceof PluginRuntime)) return null;
		return { signals: this.signalData[id] ?? null, catalog: rt.catalog };
	}

	/** Откуда текст берёт значения: `bind.source` и другие слои по id, язык и пояс слоя. */
	private bindContext(bind: TextBind): BindContext {
		return { lang: bind.lang ?? 'en', source: bind.source ? this.sourceOf(bind.source) : null, byId: (id) => this.sourceOf(id), utcOffset: 0, scene: this.sceneBind() };
	}

	/** Текст с подстановками на такте (данные — последнего опроса источников). */
	fillText(text: string, bind: TextBind): BindResult {
		return fillSignals(text, this.bindContext(bind));
	}

	/**
	 * Предупреждения подстановок текста — по шаблону без данных (в `ready()`, когда модули источников загружены):
	 * `{имя}` без источника, слой-источник не плагин, имя, которого нет в каталоге источника.
	 */
	private bindWarnings(layer: SceneLayer): string[] {
		if (layer.type !== 'text') return [];
		const p = readText(layer.props);
		if (!p.bind) return [];
		return fillSignals(p.text, this.bindContext(p.bind)).warnings.map((w) => `«${layerName(layer)}»: ${w}`);
	}

	/** Предупреждения шрифтов кадра (`scene.fonts`) последней загрузки — в `ready()`, вне слоёв. */
	private sceneFontWarnings: string[] = [];
	/**
	 * Шрифты кадра вне текстовых слоёв (`scene.fonts` — поля стиля слоёв слоёв плагинов вида `font`; решение владельца
	 * 2026-12-22): «Сцена» регистрирует каждый у хозяина (`loadFonts`) до первого кадра — те же файлы едут машине с
	 * задачей. Не загрузился — одно предупреждение на шрифт, слои плагинов рисуют запасным; кеш — как у текста.
	 */
	private async loadSceneFonts(scene: StreamScene): Promise<void> {
		const refs = (Array.isArray(scene.fonts) ? scene.fonts : []).filter((ref) => isRecord(ref) && typeof ref.kind === 'string') as LayerFileRef[];
		const lists = await Promise.all(
			refs.map(async (ref) => {
				const label = ref.kind === 'site-font' && typeof ref.family === 'string' ? `шрифт сайта «${ref.family}»` : `шрифты «${ref.kind}»`;
				const res = await this.fonts(ref);
				if (res instanceof Error) return [`${label} не загрузился (${res.message}) — запасной`];
				return res.failed.map((file) => `${label}: файл шрифта «${file}» не читается как шрифт — запасной`);
			}),
		);
		this.sceneFontWarnings = [...new Set(lists.flat())];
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

	/** Файлы слоя у хозяина; неудача — предупреждение слоя. С `missing` — имя поля в список вместо предупреждения. */
	async files(ref: LayerFileRef, missing: string[], name: string): Promise<SceneMediaItem[] | null> {
		try {
			const items = await this.host.media(ref);
			if (!items?.length) missing.push(name);
			return items;
		} catch {
			missing.push(name);
			return null;
		}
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

	/** Шрифты по ссылке (карточка, шрифт сайта) — один раз на ссылку за жизнь сцены. */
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

	/**
	 * Предупреждения шрифта текстового слоя (загружает шрифты по ссылке). Ссылка `site-font` — шрифт из списка
	 * шрифтов сайта (решение владельца 2026-12-22): сайт подставляет её сам, файл машине приходит с задачей, хозяин
	 * регистрирует его ПОД именем семейства. Карточка — старые сцены. Без файла — запасной шрифт `family`.
	 */
	async fontWarnings(layer: SceneLayer): Promise<string[]> {
		const p = readText(layer.props);
		return this.fontNotes(`«${layerName(layer)}»`, p);
	}

	/**
	 * Предупреждения шрифта плашки (7.2): `font` (подписи) и `numberFont` (цифры) — те же правила, что у текста;
	 * цифровой шрифт совпадает с основным — одно предупреждение. Сообщение о цифровом шрифте помечено «(цифры)».
	 */
	async badgeFontWarnings(layer: SceneLayer): Promise<string[]> {
		if (layer.type !== 'badge') return [];
		const p = readBadge(layer.props);
		const name = `«${layerName(layer)}»`;
		const same = !p.ref !== !p.numberRef && stableJson(p.ref) === stableJson(p.numberRef) && p.family.toLowerCase() === p.numberFamily.toLowerCase();
		const main = await this.fontNotes(name, { ref: p.ref, family: p.family });
		if (same) return main;
		return [...main, ...(await this.fontNotes(`${name} (цифры)`, { ref: p.numberRef, family: p.numberFamily }))];
	}

	/** Предупреждения одного шрифта по ссылке (карточка, шрифт сайта) — общее для текста и плашек. */
	private async fontNotes(name: string, p: { ref: LayerFileRef | null; family: string }): Promise<string[]> {
		if (!p.ref) return isGenericFamily(p.family) ? [] : [`${name}: у шрифта «${p.family}» нет файла (не из списка шрифтов сайта) — запасной (системный или программы)`];
		const site = p.ref.kind === 'site-font';
		const res = await this.fonts(p.ref);
		if (res instanceof Error)
			return [`${name}: ${site ? `шрифт сайта «${p.family}» не загрузился` : 'шрифты карточки не загрузились'} (${res.message}) — запасной «${p.family}»`];
		const out = res.failed.map((file) => `${name}: файл шрифта «${file}» не читается как шрифт`);
		const wanted = p.family.toLowerCase();
		if (!res.families.some((f) => f.toLowerCase() === wanted)) {
			out.push(
				site
					? `${name}: шрифт сайта «${p.family}» не зарегистрирован хозяином — запасной`
					: `${name}: в карточке нет шрифта «${p.family}»${res.families.length ? ` (есть: ${res.families.join(', ')})` : ''} — запасной`,
			);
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
			// Подстановки текста (сцена v2) — предупреждения по шаблону, когда модули источников уже загружены.
			const bind = this.bindWarnings(rt.layer);
			const list = rt.transformNote ? [...rt.warnings, ...bind, rt.transformNote] : [...rt.warnings, ...bind];
			if (!list.length) continue;
			byLayer[rt.layer.id] = [...list];
			warnings.push(...list);
		}
		// Шрифты кадра (`scene.fonts`) — вне слоёв: их рисуют слои плагинов.
		warnings.push(...this.sceneFontWarnings);
		// Баннеры (Д5): правило с баннером есть, слоя «Баннер» нет — баннеры не показываются.
		if (this.reactions?.rules.some((r) => r.enabled && r.actions.some((a) => a.type === 'banner')) && !this.runtimes.some((rt) => rt.layer.type === 'banner')) {
			warnings.push('в сцене нет слоя «Баннер» — баннеры правил не показываются');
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
		// Прогон на истории (Д13): часы такта — время внутри периода (`from + t × speed`), а не стенные: правила с часами
		// и тексты `{scene.clock}` — по истории; два прогона одного периода — один журнал.
		const replay = this.replay;
		const wall = replay ? replay.from + (n / this.fps) * replay.speed * 1000 : nowMs;
		const frame: Frame = { n, t: n / this.fps, now: wall, offline: this.offline, frameSec: 1 / this.fps };
		this.lastFrame = frame;
		const clock = Number.isFinite(wall) && wall > 0 ? wall : Date.now();
		const runtimes = this.runtimes;
		const failed = new Set<Runtime>();
		const prepared = new Set<Runtime>();
		/** Офлайн: подготовить кадр видимых слоёв, ещё не подготовленных на этом такте (перемотка видео, `prepare` слоя). */
		const prepareVisible = async () => {
			await Promise.all(
				runtimes
					.filter((rt) => !prepared.has(rt) && this.layerVisible(rt.layer))
					.map(async (rt) => {
						prepared.add(rt);
						try {
							await rt.prepare(frame);
						} catch (e) {
							failed.add(rt);
							layerErrors.push(this.logLayerError(rt, e, clock));
						}
					}),
			);
		};
		if (frame.offline) await prepareVisible();
		// Источники — до рисования такта (Д3): плашки и тексты этого кадра берут те же данные, что ярлык графика.
		this.pollSignals(frame, clock);
		// Реакции (Д3): шаг исполнителя — до рисования, действия этого такта видны в кадре.
		this.frameNow = frame.now;
		this.frameT = frame.t;
		this.stepRules(frame, clock);
		// Офлайн: слои, которые правила показали на этом такте (действие «показать», вышел срок «скрыть»), — тоже
		// подготовленными: иначе их первый кадр — без `prepare` и перемотки (ревизия 2026-12-23). Остальные — как были.
		if (frame.offline) await prepareVisible();
		const ctx = this.ctx;
		const { width, height } = this.scene.canvas;
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = 'source-over';
		ctx.fillStyle = '#000000';
		ctx.fillRect(0, 0, width, height);
		for (const rt of runtimes) {
			if (!this.layerVisible(rt.layer)) {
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
		// Звуки событий (Д6): играющие с началом в такте срабатывания, до 8 одновременно.
		const sfx = await mixSfx(this.sfx, fromSample, frames);
		this.sfx = sfx.state;
		if (sfx.out) mixInto(out, sfx.out, 1);
		for (let i = 0; i < out.length; i++) out[i] = softLimit(out[i]);
		return out;
	}

	/** Огибающая приглушения для звукового слоя (Д6): действия «приглушить» и персонаж со звуком — к цели за 0,15 с, назад за 0,5 с. */
	duckGains(rt: Runtime, from: number, count: number): Float32Array {
		const at = (t: number) => duckTargetOf(this.ducks, t, this.characterAudible.size > 0 && rt instanceof AudioRuntime && rt.layer.props ? readAudio(rt.layer.props).duckForCharacter : null);
		const r = duckBlock(this.duckStates.get(rt) ?? null, at, from, count);
		this.duckStates.set(rt, r.state);
		return r.gains;
	}

	/** Вид на очередь баннеров на такте (слой «Баннер» рисует по нему). */
	bannerView(t: number): { current: ReturnType<typeof viewOf>['current']; leaving: ReturnType<typeof viewOf>['leaving'] } {
		const r = this.reactions;
		const cfg = { max: r?.banners.max ?? SCENE_REACTIONS_DEFAULTS.banners.max, showSec: r?.banners.showSec ?? SCENE_REACTIONS_DEFAULTS.banners.showSec, gapSec: r?.banners.gapSec ?? SCENE_REACTIONS_DEFAULTS.banners.gapSec };
		this.banners = stepQueue(this.banners, t, cfg);
		return viewOf(this.banners, t, this.bannerEnterSec());
	}

	private bannerEnterSec(): number {
		const rt = this.runtimes.find((x) => x.layer.type === 'banner');
		if (!rt) return SCENE_BANNER_DEFAULTS.enterSec;
		const p = readBannerProps(rt.layer.props);
		return p.ok ? p.value.enterSec : SCENE_BANNER_DEFAULTS.enterSec;
	}

	/** Базовое состояние персонажа от правил `while` (на этот такт); нет — `null` (слой берёт `base`). */
	characterBase(layerId: string): string | null {
		return this.characterBases.get(layerId)?.state ?? null;
	}

	/** Рынок открыт по первому источнику правил (для перерыва персонажа); источника нет — открыт. */
	ruleSourceOpen(): boolean {
		const id = reactionSources(this.reactions)[0];
		const v = id ? this.signalData[id]?.values.marketOpen : undefined;
		return typeof v === 'boolean' ? v : true;
	}

	/** Было ли с прошлого шага плеера событие «удивлённого возвращения» у персонажа `layerId` (забирается его плеером). */
	takeCharacterSurprise(layerId: string): boolean {
		return this.characterSurprise.delete(layerId);
	}

	setCharacterAudible(layerId: string, on: boolean): void {
		if (on) this.characterAudible.add(layerId);
		else this.characterAudible.delete(layerId);
	}

	/** Звук события (Д6): файлы поля карточки — один раз на ссылку; источник — у хозяина, выравнивание — из `media.gainDb`. */
	private sfxField(ref: LayerFileRef): Promise<SfxField | null> {
		const key = stableJson(ref);
		let loading = this.sfxFields.get(key);
		if (!loading) {
			const rt = this.runtimes.find((x) => x.layer.type === 'banner') ?? this.runtimes[0];
			loading = (async () => {
				const [sources, items] = await Promise.all([rt ? this.audioSources(ref, rt) : Promise.resolve(null), rt ? this.media(ref, rt) : Promise.resolve(null)]);
				if (!sources?.length) return null;
				return { ref, sources, gainDb: items?.map((it) => it.media?.gainDb ?? 0) ?? [] };
			})().catch(() => null);
			this.sfxFields.set(key, loading);
		}
		return loading;
	}

	// ── Реакции (add-stream-reactions Д3, Д4) ─────────────────────────────────────────────────────

	/** Встроенные сигналы сцены для подстановок: часы по поясю реакций (умолчание 3), секунды эфира и тишины. */
	private sceneBind(): SceneBind {
		const utc = this.reactions?.utcOffset ?? SCENE_REACTIONS_DEFAULTS.utcOffset;
		const c = sceneClockOf(this.engineState, this.frameT, this.frameNow, utc);
		return sceneBindOf(this.frameNow, utc, c.liveSec, c.quietSec);
	}

	/**
	 * Видимость слоя с наложениями реакций (действие «показать / скрыть»): наложение важнее поля слоя. Одна на рисование
	 * и звук: скрытый правилом слой не рисуется и не звучит (видео, музыка, персонаж и приглушение за него).
	 */
	layerVisible(layer: SceneLayer): boolean {
		for (let i = this.overrides.length - 1; i >= 0; i--) {
			const o = this.overrides[i];
			if (o.kind === 'visible' && o.layer === layer.id && !o.element) return o.value;
		}
		return layer.visible;
	}

	/** Текст слоя с наложением действия «текст» (уже с подстановками этого такта); нет — `null`. */
	textOverrideOf(layerId: string): string | null {
		for (let i = this.overrides.length - 1; i >= 0; i--) {
			const o = this.overrides[i];
			if (o.kind === 'text' && o.layer === layerId) return o.text;
		}
		return null;
	}

	/** Слоя нет — предупреждение раз в минуту (на правило и цель), действие пропускается. */
	private ruleWarn(key: string, text: string, clock: number): void {
		const last = this.ruleWarnedAt.get(key);
		if (last !== undefined && clock - last < ERROR_LOG_MS && clock >= last) return;
		this.ruleWarnedAt.set(key, clock);
		this.host.log('warn', text);
	}

	/** Слой по id цели действия (только плагин, текст или любой для видимости); нет — предупреждение и `null`. */
	private targetOf(layerId: string, rule: Fired, what: string, clock: number): Runtime | null {
		const rt = this.runtimes.find((r) => r.layer.id === layerId);
		if (!rt) this.ruleWarn(`${rule.ruleId}:${layerId}`, `правило «${rule.ruleId}»: цель «${layerId}» (${what}) — такого слоя нет, действие пропущено`, clock);
		return rt ?? null;
	}

	/**
	 * Шаг исполнителя на такте (Д3): снять наложения, чей срок вышел или чьё правило `while` неактивно; применить действия
	 * сработавших (по приоритету) и длительные действия активных правил (на одну цель — лучшее по приоритету).
	 */
	private stepRules(frame: Frame, clock: number): void {
		const reactions = this.reactions;
		if (!reactions) return;
		const step = stepEngine({ reactions, state: this.engineState, signals: this.signalData, t: frame.t, nowMs: frame.now });
		this.engineState = step.state;
		this.lastFired = step.fired;
		for (const f of step.fired) {
			this.journal.push({ t: f.t, ruleId: f.ruleId, ...(f.data ? { data: { ...f.data } } : {}), actions: f.actions.map((a) => a.type) });
			if (this.journal.length > JOURNAL_MAX) this.journal.splice(0, this.journal.length - JOURNAL_MAX);
		}
		const active = winners(step.active);
		const activeIds = new Set(active.map((r) => r.ruleId));
		const keep: Override[] = [];
		for (const o of this.overrides) {
			const expired = o.until !== null && frame.t >= o.until - 1e-9;
			const released = o.mode === 'while' && o.until === null && !activeIds.has(o.ruleId);
			if (expired || released) this.release(o, clock);
			else keep.push(o);
		}
		this.overrides = keep;
		// Базовые состояния персонажей от правил `while`: чьё правило неактивно — прочь.
		for (const [layerId, b] of this.characterBases) if (!activeIds.has(b.ruleId)) this.characterBases.delete(layerId);
		// «Удивлённое возвращение» (Д8, правило 9): новое событие такта из `away.surpriseOn` персонажа — умолчания (имена без
		// слоя) привязаны к первому слою правил (ревизия 2026-12-23: прежде без привязки они отбрасывались); событие
		// считается, даже если правило на него не сработало (пауза, разогрев) или его нет. Отметка — своя у каждого персонажа.
		for (const rt of this.runtimes) {
			if (!(rt instanceof CharacterRuntime)) continue;
			if (this.characterSettingsOf(rt.props).away.surpriseOn.some((x) => 'layer' in x && (step.fresh[x.layer] ?? []).some((e) => e.id === x.signal))) this.characterSurprise.add(rt.layer.id);
		}
		for (const f of step.fired) {
			if (f.mode === 'once') for (const a of f.actions) this.applyAction(a, f, frame, clock, 'once');
		}
		for (const r of active) for (const a of r.actions) this.applyAction(a, r, frame, clock, 'while');
	}

	/** Снять наложение: элементу — команда «как в стиле», пресету — стиль слоя. */
	private release(o: Override, clock: number): void {
		if (o.kind === 'style') {
			const rt = this.runtimes.find((r) => r.layer.id === o.layer);
			if (rt instanceof PluginRuntime) void rt.setStyleOverride(null);
		} else if (o.kind === 'visible' && o.element) {
			const rt = this.runtimes.find((r) => r.layer.id === o.layer);
			if (rt instanceof PluginRuntime) rt.act({ type: 'element', element: o.element, visible: null });
		}
	}

	/** Поставить наложение (заменяет прежнее того же вида на ту же цель); `until` — до какого такта (`null` — до следующего действия или `apply`). */
	private setOverride(draft: OverrideDraft, until: number | null, mode: 'once' | 'while', rule: Fired): Override {
		const o: Override = { ...draft, ruleId: rule.ruleId, mode, until } as Override;
		const key = overrideKey(o);
		const old = this.overrides.find((x) => overrideKey(x) === key);
		if (old) {
			// Тот же вид и цель: прежнее наложение снимается (стиль — если ссылка другая, иначе слой не трогаем).
			this.overrides = this.overrides.filter((x) => x !== old);
		}
		this.overrides.push(o);
		return o;
	}

	/** Одно действие правила: эффект и видимость элемента — командой слою, видимость слоя / текст / пресет — наложением; персонаж, звук, баннер, приглушение, блок — 9b и позже. */
	private applyAction(a: SceneActionV1, f: Fired, frame: Frame, clock: number, mode: 'once' | 'while'): void {
			const sec = 'sec' in a ? a.sec : undefined;
		const until = mode === 'while' ? null : typeof sec === 'number' && Number.isFinite(sec) ? frame.t + Math.max(0, sec) : null;
		switch (a.type) {
			case 'visible': {
				const rt = this.targetOf(a.target.layer, f, 'видимость', clock);
				if (!rt) return;
				if (a.target.element) {
					// Элемент внутри слоя плагина (линии индикаторов, объект мира) — командой слою; наложение помечено у сцены,
					// чтобы снять его по сроку, при выходе правила или с изменением слоя.
					if (!(rt instanceof PluginRuntime)) return this.ruleWarn(`${f.ruleId}:${a.target.layer}`, `правило «${f.ruleId}»: у слоя «${a.target.layer}» нет элементов (не слой плагина) — видимость элемента пропущена`, clock);
					this.setOverride({ kind: 'visible', layer: a.target.layer, element: a.target.element, value: a.visible }, until, mode, f);
					rt.act({ type: 'element', element: a.target.element, visible: a.visible });
					return;
				}
				this.setOverride({ kind: 'visible', layer: a.target.layer, value: a.visible }, until, mode, f);
				return;
			}
			case 'text': {
				const rt = this.targetOf(a.layer, f, 'текст', clock);
				if (!rt) return;
				if (!(rt instanceof TextRuntime)) return this.ruleWarn(`${f.ruleId}:${a.layer}`, `правило «${f.ruleId}»: слой «${a.layer}» — не текстовый, текст пропущен`, clock);
				const source = f.source ? this.sourceOf(f.source) : null;
				const text = fillActionText(a.text, { lang: this.reactions?.lang ?? 'en', source, eventId: f.eventId, data: f.data, scene: this.sceneBind(), utcOffset: this.reactions?.utcOffset ?? 0 });
				this.setOverride({ kind: 'text', layer: a.layer, template: a.text, text }, until, mode, f);
				return;
			}
			case 'style': {
				const rt = this.targetOf(a.layer, f, 'пресет', clock);
				if (!(rt instanceof PluginRuntime)) return;
				this.setOverride({ kind: 'style', layer: a.layer, ref: a.style }, until, mode, f);
				void rt.setStyleOverride(a.style);
				return;
			}
			case 'effect': {
				const rt = this.targetOf(a.layer, f, 'эффект', clock);
				if (!(rt instanceof PluginRuntime)) return;
				const dir = a.dir === 'byEvent' ? (f.data?.dir === 'down' ? 'down' : 'up') : a.dir;
				rt.act({ type: 'effect', effect: a.effect, ...(a.at ? { at: a.at } : {}), ...(dir ? { dir } : {}), ...(typeof a.strength === 'number' ? { strength: a.strength } : {}), ...(a.color ? { color: a.color } : {}) });
				return;
			}
			case 'banner': {
				// Баннер (Д5): текст с подстановками, цвет — действия, рост / падение по `dir` события, нет — белый; срочный —
				// вперёд и обрывает обычный. Слоя «Баннер» нет — очередь всё равно идёт, предупреждение в `ready()`.
				const source = f.source ? this.sourceOf(f.source) : null;
				const text = (tpl: string) => fillActionText(tpl, { lang: this.reactions?.lang ?? 'en', source, eventId: f.eventId, data: f.data, scene: this.sceneBind(), utcOffset: this.reactions?.utcOffset ?? 0 });
				const color = a.color === 'byDir' ? (f.data?.dir === 'down' ? BADGE_COLORS_DEFAULT.down : f.data?.dir === 'up' ? BADGE_COLORS_DEFAULT.up : '#FFFFFF') : a.color ?? '#FFFFFF';
				const r = this.reactions;
				const cfg = { max: r?.banners.max ?? SCENE_REACTIONS_DEFAULTS.banners.max, showSec: r?.banners.showSec ?? SCENE_REACTIONS_DEFAULTS.banners.showSec, gapSec: r?.banners.gapSec ?? SCENE_REACTIONS_DEFAULTS.banners.gapSec };
				this.banners = pushBanner(this.banners, { title: text(a.title), ...(a.subtitle !== undefined ? { subtitle: text(a.subtitle) } : {}), color, urgent: f.urgent, ruleId: f.ruleId }, frame.t, cfg).state;
				return;
			}
			case 'sound': {
				// Звук события (Д6): файл поля карточки — случайный, не прошлый; до 8 одновременно.
				void this.sfxField(a.src).then((field) => {
					if (!field || this.disposed) return;
					const start = Math.round(frame.t * RATE);
					this.sfx = pushSfx(this.sfx, field, f.ruleId, f.count, start, a.volume, this.reactions?.sfxVolume ?? SCENE_REACTIONS_DEFAULTS.sfxVolume).state;
				});
				return;
			}
			case 'duck':
				// Приглушение музыки (Д6): до уровня на `sec`, вниз за 0,15 с, назад за 0,5 с; несколько — глубочайшее.
				this.ducks = this.ducks.filter((d) => d.until > frame.t).concat({ level: a.level, from: frame.t, until: frame.t + a.sec });
				return;
			case 'character': {
				// Персонаж (Д7, Д8): `once` — реакция (клип состояния, не дольше `sec`), `while` — базовое состояние, пока правило активно.
				const rt = this.targetOf(a.layer, f, 'персонаж', clock);
				if (!(rt instanceof CharacterRuntime)) return;
				if (mode === 'while') this.characterBases.set(a.layer, { state: a.state, ruleId: f.ruleId });
				// Витрина (Д13): реакция срочная — обрывает текущий клип сразу.
				else rt.pushReaction({ state: a.state, urgent: f.showcase === true || characterPlayerOf(rt.props).urgent.includes(a.state), sec: a.sec });
				return;
			}
			default:
				// Блок — add-scene-composition.
		}
	}

	/** `apply`: правила — новые, наложения изменённых слоёв сняты, пересозданные слои — новые источники. */
	private applyReactions(next: StreamScene, plan: { changed: string[]; reloaded: string[]; added: string[]; removed: string[] }): void {
		const touched = new Set([...plan.changed, ...plan.reloaded, ...plan.added, ...plan.removed]);
		const keep: Override[] = [];
		const clock = Date.now();
		for (const o of this.overrides) {
			if (!touched.has(o.layer)) {
				keep.push(o);
				continue;
			}
			// Изменённый слой остался тем же экземпляром — наложение снято командой (стиль — стиль слоя, элемент — как в стиле);
			// пересозданный и удалённый — освобождены со своим экземпляром.
			if (plan.changed.includes(o.layer)) this.release(o, clock);
		}
		this.overrides = keep;
		for (const id of [...plan.reloaded, ...plan.added]) this.engineState = resetSource(this.engineState, id);
		const reactions = next.version === 2 ? next.reactions : undefined;
		if (reactions !== undefined) {
			const parsed = readReactions(reactions);
			this.reactions = parsed.ok ? parsed.value : null;
		} else this.reactions = null;
		const ids = (this.reactions?.rules ?? []).map((r) => r.id);
		this.engineState = keepRules(this.engineState, ids);
		// Правило удалено — его наложения снимаются с отпуском у слоя (ревизия 2026-12-23): пресет — назад к стилю слоя
		// (`setStyleOverride(null)`), элемент — «как в стиле» (`act({ visible: null })`); иначе прежний пресет или видимость
		// элемента оставались бы в слое и после правила. Наложения изменённых и ушедших слоёв уже сняты выше.
		this.overrides = this.overrides.filter((o) => {
			if (o.ruleId === null || ids.includes(o.ruleId)) return true;
			this.release(o, clock);
			return false;
		});
	}

	/**
	 * Прогон на истории (Д13): свойства слоя плагина поверх его собственных, только на время прогона — ролик за период
	 * со скоростью (`mode: 'interval', from, to, duration = (to − from) / 1000 / speed`). Свечи периода даёт хозяин
	 * (в `candles` слоя — до первого кадра, без сети) или `env.fetch` слоя; без прогона — свойства как есть.
	 */
	replayProps(base: Record<string, unknown>): Record<string, unknown> {
		const r = this.replay;
		if (!r) return base;
		return { ...base, mode: 'interval', from: r.from, to: r.to, duration: (r.to - r.from) / 1000 / r.speed };
	}

	/**
	 * Витрина (Д13): выполнить действия правила сейчас, как будто оно сработало — без условий, пауз и разогрева (память
	 * исполнителя не трогается: пауз и тишины витрина не ставит); баннер — срочный (вперёд, обрывает текущий обычный,
	 * за срочным — ждёт), реакции персонажа — срочные; звук — с начала последнего такта, время записи — его `t`; данные —
	 * переданные или подставные. Правила нет — предупреждение (одно на id), ничего не срабатывает. В журнал — запись.
	 */
	trigger(ruleId: string, data?: Record<string, number | string>): void {
		if (this.disposed) return;
		const rules = this.reactions?.rules;
		const index = rules ? rules.findIndex((r) => r.id === ruleId) : -1;
		if (!rules || index < 0) {
			if (!this.showcaseWarned.has(ruleId)) {
				this.showcaseWarned.add(ruleId);
				this.host.log('warn', `витрина: правила «${ruleId}» в сцене нет — ничего не выполнено`);
			}
			return;
		}
		const rule = rules[index];
		const when = rule.when;
		const source = 'layer' in when ? when.layer : null;
		const eventId = 'layer' in when ? when.signal : null;
		const n = Math.round(this.frameT * this.fps);
		const frame: Frame = this.lastFrame ?? { n, t: this.frameT, now: this.frameNow, offline: this.offline, frameSec: 1 / this.fps };
		const f: Fired = {
			ruleId,
			index,
			t: frame.t,
			mode: 'once',
			urgent: true,
			priority: rule.priority,
			count: ++this.showcaseCount,
			source,
			eventId,
			data: data ? { ...data } : { ...SHOWCASE_SAMPLE },
			actions: rule.actions,
			showcase: true,
		};
		// Как сработавшее «однократное»: правило `while` в витрине — те же действия одним показом (наложение держится до
		// следующего действия или apply, персонаж — реакция, не базовое состояние): иначе следующий такт снял бы наложение
		// правила `while`, которое не активно.
		const clock = Number.isFinite(frame.now) && frame.now > 0 ? frame.now : Date.now();
		for (const a of rule.actions) this.applyAction(a, f, frame, clock, 'once');
		this.journal.push({ t: frame.t, ruleId, data: { ...f.data }, actions: rule.actions.map((a) => a.type) });
		if (this.journal.length > JOURNAL_MAX) this.journal.splice(0, this.journal.length - JOURNAL_MAX);
	}

	/** Журнал сработавших правил (`SceneInstance.journal`, Д13): время такта, правило, данные события, что сделано — копией. */
	journalEntries(): SceneJournalEntry[] {
		return this.journal.map((e) => ({ ...e, ...(e.data ? { data: { ...e.data } } : {}) }));
	}

	apply(next: StreamScene, cards: SceneCards): Promise<{ ok: true } | { ok: false; reason: string }> {
		const run = this.chain.then(() => this.doApply(next, cards ?? {}));
		this.chain = run.catch(() => {});
		return run;
	}

	private async doApply(next: StreamScene, cards: SceneCards): Promise<{ ok: true } | { ok: false; reason: string }> {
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
				this.loadSceneFonts(next),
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
		// Источники могли уйти — данные такта соберутся заново на первом кадре.
		this.signalData = {};
		// Реакции (Д1, Д4): правила — новые (память правил, которых больше нет, прочь; источники и паузы держатся);
		// наложения сняты со слоёв, что изменились или ушли (остальные держатся); пересозданный слой — новый источник:
		// его старые события не объявляются (первый ответ «уже виден»).
		this.applyReactions(next, plan);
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
		// Офлайн: новые источники (новые слои, слои, ставшие источниками новых правил) — до ответа `apply`.
		const priming = this.primeSources();
		this.loading = priming;
		await priming;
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
		signals: () => core.signals(),
		journal: () => core.journalEntries(),
		trigger: (ruleId, data) => core.trigger(ruleId, data),
		dispose: () => core.dispose(),
	};
};

export default createScene;
/** Тип ядра сцены — для модулей слоёв (`runtime.ts`, `badge/runtime.ts`); только тип, не значение. */
export type { SceneCore };
export { durationText, fillSignals, formatSignal, readCatalog, templateSources } from './bind';
export { SCENE_KEYS_V2 } from './diff';
export { badgeKinds, badgeKindOf, BADGE_COLORS_DEFAULT, BADGE_FONT_FAMILY_DEFAULT, BADGE_NUMBER_FAMILY_DEFAULT, BADGE_PANEL_DEFAULT } from './badge/kinds';
export { ICON_NAMES, drawIcon, iconPath, iconShape, withAlpha } from './badge/icons';
export { drawBadge, DIM_ALPHA, DASH } from './badge/draw';
export { CHANGE_SEC, PRICE_SEC, PULSE_SEC, SLIDER_SEC, blinkAlpha, mixColor, priceTick, progressAt, pulse, sliderValue, stateChange, zoneText } from './badge/anim';

/** Для хозяев, которым нужен тип модуля целиком. */
export type { LayerModuleExports };
