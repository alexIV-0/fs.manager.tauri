// Реестр типов объектов мира (design Д2): тип → фабрика. Объект — группа three.js в сцене;
// `frame(model)` раз в кадр раскладывает его по модели хозяина. Незнакомый тип движок пропускает
// (normalizeWorld уже предупредил). Следующие типы (`plane`, `model`, `text3d`, `particles`) —
// поздние группы плана.

import type * as THREE from 'three';
import type { Vec3, World3DObjectV1 } from '../types';
import { createChartObject } from './objects/chart';

export interface WorldObject3d {
	readonly group: THREE.Group;
	/** Свойства объекта поменялись (стиль). */
	update(obj: World3DObjectV1): void;
	/** Кадр: модель хозяина (у `chart` — `ChartObjectModel`); нет модели — объект пуст. */
	frame(model: unknown): void;
	/** Точка взгляда камеры (локальные координаты объекта). */
	target(part?: string): Vec3 | null;
	/** Середина объекта по высоте (локальная) — куда смотрит камера без следования. */
	restY(): number;
	/** Свечение пола под объектом: где (локально), каким цветом и насколько; нет — null. */
	glowAt(): { local: Vec3; color: string; amount: number } | null;
	/** «Шторм» кадра 0…1: покачивание камеры сильнее (`camera.sway.stormFactor`); нет метода или 0 — как обычно. */
	swayStorm?(): number;
	/** Рамка объекта в последнем кадре (локальная) — для прямоугольника элемента. */
	bounds(): THREE.Box3 | null;
	dispose(): void;
}

export const OBJECT_TYPES: Readonly<Record<string, () => WorldObject3d>> = {
	chart: createChartObject,
};
