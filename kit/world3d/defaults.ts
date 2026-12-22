// Умолчания мира — числа образца Den Classic Live (innovation-hub/docs/STREAM_REFERENCE_DEN.md §3,
// исходник `den_live.html`; design Д7). Без three.js: их берёт и лёгкий `layer.js`. Порядок ключей —
// как у `normalizeWorld` (сравнение стилей идёт по JSON).

import type { World3DObjectV1, World3DV1 } from './types';

/** Свойства объекта `chart` (design Д7, Д8): размеры, материал свечей, живая свеча, масштаб цены. */
export type ChartObjectProps = {
	/** `layer` — график берёт данные у самого слоя (инструмент, режим, период — у слоя). */
	source: 'layer';
	/** Шаг свечей вдоль ленты. */
	step: number;
	/** Ширина и глубина тела свечи. */
	width: number;
	/** Высота шкалы цены (от низа до верха масштаба). */
	height: number;
	/** Высота низа шкалы над полом. */
	base: number;
	roughness: number;
	metalness: number;
	/** Лак (clearcoat) и его шероховатость. */
	clearcoat: number;
	clearcoatRoughness: number;
	/** Свечение тела цветом свечи. */
	emissive: number;
	/** Толщина тени свечи. */
	wick: number;
	/** Живая свеча: свечение и масштаб. */
	liveEmissive: number;
	liveScale: number;
	/** Вырастание новой свечи, с. */
	growSec: number;
	/** Масштаб цены — по последним N свечам и запас, %. */
	rangeCandles: number;
	rangePad: number;
	/** Линии цен (сетка за свечами) и линия текущей цены. */
	gridLines: boolean;
	gridColor: string;
	gridOpacity: number;
	priceLine: boolean;
};

export const DEFAULT_CHART_PROPS: ChartObjectProps = {
	source: 'layer',
	step: 0.42,
	width: 0.27,
	height: 3.6,
	base: 1.0,
	roughness: 0.22,
	metalness: 0.05,
	clearcoat: 1,
	clearcoatRoughness: 0.12,
	emissive: 0.16,
	wick: 0.032,
	liveEmissive: 0.7,
	liveScale: 1.12,
	growSec: 0.5,
	rangeCandles: 36,
	rangePad: 20,
	gridLines: true,
	gridColor: '#8FA3BF',
	gridOpacity: 0.13,
	priceLine: true,
};

/** Объект-график мира пресета графика: «это сам слой». */
export function defaultChartObject(): World3DObjectV1 {
	return {
		id: 'chart',
		type: 'chart',
		name: 'График',
		visible: true,
		transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 },
		props: { ...DEFAULT_CHART_PROPS },
	};
}

/** Мир «как в образце»: камера ¾ на живой свече, свет, пол с сеткой, туман 9–25, свечение, MSAA ×4. */
export function defaultWorld(): World3DV1 {
	return {
		version: 1,
		camera: {
			fov: 30,
			target: { object: 'chart', part: 'liveCandle' },
			azimuth: 1.0,
			height: 1.1,
			distance: 9.4,
			lookOffset: [-3.4, 0, 0],
			sway: { amount: 1, stormFactor: 2.2 },
			follow: 0.4,
			kick: { zoom: 0.06, decaySec: 0.8 },
			keepInFrame: ['priceScale'],
		},
		lights: [
			{ id: 'key', kind: 'directional', color: '#FFFFFF', intensity: 2.3, position: [-4, 10, 9] },
			{ id: 'rim', kind: 'directional', color: '#7FB2FF', intensity: 1.2, position: [6, 3, -8] },
			{ id: 'sky', kind: 'hemisphere', color: '#9FB4D0', intensity: 0.35, groundColor: '#05070B' },
		],
		environment: {
			reflections: 'room',
			intensity: 0.5,
			// Цвет, а не пятно: у образца (three r169) свечение делало кадр непрозрачным — радиальный фон
			// страницы под миром не был виден, кадр — почти чёрный. Пятно — выбором («Фон: пятно»).
			background: { kind: 'color', colors: ['#05070B', '#101724'] },
			toneMapping: 'aces',
			exposure: 1,
		},
		floor: { visible: true, grid: true, repeat: [4, 2], color: '#05070B', opacity: 1, gridColor: '#788CAA', gridOpacity: 0.22, glow: 0.32, glowUnder: 'chart' },
		// Туман 9–25; дальний план растворяется до прозрачности (владелец, 2026-12-22: «в конце график уходит в чёрное»).
		fog: { visible: true, color: '#05070B', near: 9, far: 25, fade: 'transparent' },
		post: {
			bloom: { enabled: true, strength: 0.6, radius: 0.55, threshold: 0.8 },
			msaa: 4,
			vignette: 0.7,
			leftShade: 0.97,
			mood: { object: 'chart', sec: 2.5, strength: 0.16 },
		},
		quality: 'high',
		objects: [defaultChartObject()],
	};
}
