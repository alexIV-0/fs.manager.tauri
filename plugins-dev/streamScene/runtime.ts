// База слоёв «Сцены» (add-stream-runner, design Д6; вынесено из scene.ts ради `badge/runtime.ts`,
// add-scene-widgets Д11): кадр, имя слоя, холст слоя и абстрактный слой с его крючками. Сама сцена
// (`SceneCore`) остаётся в scene.ts — здесь только её тип.

import type { LayerContext2D, SceneCards, StreamScene } from '../../kit/plugin/contract';
import type { SceneCore } from './scene';

/** Кадр для слоёв. */
export type Frame = { n: number; t: number; now: number; offline: boolean; frameSec: number };
/** Слой сцены любой версии (v1 | v2): линия `0.2` читает обе. */
export type SceneLayer = StreamScene['layers'][number];

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const layerName = (layer: { id: string; name?: unknown }) => (typeof layer.name === 'string' && layer.name.trim() ? layer.name.trim() : layer.id);

/** Холст слоя для перспективы: рамка целиком, пиксель на пиксель (не меньше 1). */
export type Surface = { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: LayerContext2D };

export function newSurface(w: number, h: number): Surface {
	const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
	const ctx = canvas.getContext('2d') as LayerContext2D | null;
	if (!ctx) throw new Error('нет 2D-контекста для перспективы слоя');
	return { canvas, ctx };
}

/** Слой сцены во время работы. */
export abstract class Runtime {
	warnings: string[] = [];
	/** Предупреждение преобразования (`NOTE_*`): считается по рамке и углам при загрузке, `apply` и рисовании. */
	transformNote: string | null = null;
	/** Холст слоя «испорчен» файлом с другого адреса без CORS: WebGL его не берёт — перспектива сеткой. */
	taintedSurface = false;
	constructor(
		protected readonly core: SceneCore,
		public layer: SceneLayer,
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
	async retarget(next: SceneLayer, _cards: SceneCards): Promise<() => void> {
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

