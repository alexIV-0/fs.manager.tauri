// Сопоставление слоёв для `apply` (design Д6, spec «Новая сцена применяется на лету»): слои — по
// `id`. Решение по каждому слою:
//   kept      — слой не менялся: продолжает играть с того же места;
//   changed   — поменялись рамка, прозрачность, видимость или свойства, но не источник: слой
//               продолжает играть, новые свойства — со следующего кадра (видео не перезапускается);
//   reloaded  — сменился тип или источник (файл, плагин и линия): новый слой грузится до
//               переключения, старый освобождается после;
//   added / removed — новые и удалённые.
// Смена `canvas` (размер, частота) и версия не 1 — отказ: только перезапуском эфира.

import type { SceneLayerV1, StreamSceneV1 } from '../../kit/plugin/contract';
import { isRecord, readFileRef, readPluginRef, stableJson } from './props';

export type ApplyPlan = {
	kept: string[];
	changed: string[];
	reloaded: string[];
	added: string[];
	removed: string[];
};

/** Причина отказа принять сцену или `null`. `current` — идущая сцена (нет — проверка первой). */
export function rejectReason(next: unknown, current: StreamSceneV1 | null): string | null {
	if (!isRecord(next) || next.version !== 1) return 'версия сцены не 1 — нужна другая линия «Сцены»';
	const canvas = isRecord(next.canvas) ? next.canvas : null;
	if (!canvas || !(Number(canvas.width) > 0) || !(Number(canvas.height) > 0) || !(Number(canvas.fps) > 0)) return 'у сцены нет размера и частоты кадра (canvas)';
	if (!Array.isArray(next.layers)) return 'у сцены нет списка слоёв';
	if (current && (canvas.width !== current.canvas.width || canvas.height !== current.canvas.height || canvas.fps !== current.canvas.fps)) {
		return 'размер и частота кадра (canvas) меняются только перезапуском эфира';
	}
	const ids = new Set<string>();
	for (const layer of next.layers as unknown[]) {
		if (!isRecord(layer) || typeof layer.id !== 'string' || !layer.id) return 'у слоя нет id';
		if (ids.has(layer.id)) return `id слоя «${layer.id}» повторяется`;
		ids.add(layer.id);
		if (layer.type === 'camera' && layer.visible !== false) return `видимый слой камеры «${String(layer.name ?? layer.id)}» — камера только в программе, в сцене она выключена`;
	}
	return null;
}

/** Что у слоя считается источником: его смена — перезагрузка слоя. */
export function sourceKey(layer: SceneLayerV1): string {
	const props = layer.props as unknown;
	switch (layer.type) {
		case 'video':
		case 'image':
		case 'audio':
			return `${layer.type}:${stableJson(readFileRef(isRecord(props) ? props.src : null))}`;
		case 'plugin':
			return `plugin:${stableJson(readPluginRef(props))}`;
		default:
			return layer.type;
	}
}

export function planApply(current: StreamSceneV1, next: StreamSceneV1): ApplyPlan {
	const before = new Map(current.layers.map((l) => [l.id, l]));
	const plan: ApplyPlan = { kept: [], changed: [], reloaded: [], added: [], removed: [] };
	const nextIds = new Set<string>();
	for (const layer of next.layers) {
		nextIds.add(layer.id);
		const old = before.get(layer.id);
		if (!old) plan.added.push(layer.id);
		else if (sourceKey(old) !== sourceKey(layer)) plan.reloaded.push(layer.id);
		else if (stableJson(old) !== stableJson(layer)) plan.changed.push(layer.id);
		else plan.kept.push(layer.id);
	}
	for (const layer of current.layers) if (!nextIds.has(layer.id)) plan.removed.push(layer.id);
	return plan;
}
