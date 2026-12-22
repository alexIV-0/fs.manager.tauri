// Сопоставление слоёв для `apply` (design Д6, spec «Новая сцена применяется на лету»): слои — по
// `id`. Решение по каждому слою:
//   kept      — слой не менялся: продолжает играть с того же места;
//   changed   — поменялись рамка, прозрачность, видимость или свойства, но не источник: слой
//               продолжает играть, новые свойства — со следующего кадра (видео не перезапускается);
//   reloaded  — сменился тип или источник (файл, плагин и линия): новый слой грузится до
//               переключения, старый освобождается после;
//   added / removed — новые и удалённые.
// Смена `canvas` (размер, частота), версия не 1 и не 2, смена версии на лету — отказ: только перезапуском эфира.
// Сцена v2 (add-scene-widgets Д13) разбирается строго: незнакомый тип слоя, вид плашки или ключ верхнего уровня —
// отказ с причиной («обновите набор плагинов»), а не молчаливый пропуск, как у v1: так следующие изменения
// дополняют v2 в той же линии `0.2`, не рискуя, что старая сборка молча выкинет новое.

import { SCENE_LAYER_TYPES_V2, STREAM_SCENE_LIMITS_V2, type SceneLayerV1, type SceneLayerV2, type StreamScene } from '../../kit/plugin/contract';
import { isRecord, readBadgeKind, readFileRef, readPluginRef, stableJson } from './props';
import { readCharacterProps, readReactions } from './reactions/parse';

/** Ключи верхнего уровня сцены v2, которые знает эта сборка «Сцены». */
export const SCENE_KEYS_V2: readonly string[] = ['version', 'canvas', 'layers', 'fonts', 'reactions'];

export type ApplyPlan = {
	kept: string[];
	changed: string[];
	reloaded: string[];
	added: string[];
	removed: string[];
};

/** Причина отказа принять сцену или `null`. `current` — идущая сцена (нет — проверка первой). */
export function rejectReason(next: unknown, current: StreamScene | null): string | null {
	if (!isRecord(next) || (next.version !== 1 && next.version !== 2)) return 'версия сцены не 1 и не 2 — нужна другая линия «Сцены»';
	const canvas = isRecord(next.canvas) ? next.canvas : null;
	if (!canvas || !(Number(canvas.width) > 0) || !(Number(canvas.height) > 0) || !(Number(canvas.fps) > 0)) return 'у сцены нет размера и частоты кадра (canvas)';
	if (!Array.isArray(next.layers)) return 'у сцены нет списка слоёв';
	if (current && (canvas.width !== current.canvas.width || canvas.height !== current.canvas.height || canvas.fps !== current.canvas.fps)) {
		return 'размер и частота кадра (canvas) меняются только перезапуском эфира';
	}
	if (current && current.version !== next.version) return `версия сцены меняется (${current.version} → ${String(next.version)}) только перезапуском эфира — линия «Сцены» уже загружена`;
	const ids = new Set<string>();
	for (const key of Object.keys(next)) {
		if (next.version === 2 && !SCENE_KEYS_V2.includes(key)) return `у сцены v2 незнакомый ключ «${key}» — эта сборка «Сцены» его не знает, обновите набор плагинов`;
	}
	for (const layer of next.layers as unknown[]) {
		if (!isRecord(layer) || typeof layer.id !== 'string' || !layer.id) return 'у слоя нет id';
		if (ids.has(layer.id)) return `id слоя «${layer.id}» повторяется`;
		ids.add(layer.id);
		if (layer.type === 'camera' && layer.visible !== false) return `видимый слой камеры «${String(layer.name ?? layer.id)}» — камера только в программе, в сцене она выключена`;
		// Строгий разбор v2: незнакомый тип слоя и вид плашки — отказ (v1 пропускает незнакомое с предупреждением).
		if (next.version === 2 && !SCENE_LAYER_TYPES_V2.includes(layer.type as (typeof SCENE_LAYER_TYPES_V2)[number])) return `сборка «Сцены» не знает слой «${String(layer.name ?? layer.id)}» (тип «${String(layer.type)}») — обновите набор плагинов`;
		if (next.version === 2 && layer.type === 'badge' && !readBadgeKind(layer.props)) return `сборка «Сцены» не знает вид плашки «${String((isRecord(layer.props) ? layer.props.kind : undefined) ?? '')}» (слой «${String(layer.name ?? layer.id)}») — обновите набор плагинов`;
		// «Персонаж» и «Баннер» (add-stream-reactions Д2, Д7): свойства читаются строением — карточка персонажа обязательна.
		if (next.version === 2 && layer.type === 'character') {
			const props = readCharacterProps(layer.props);
			if (!props.ok) return `слой «${String(layer.name ?? layer.id)}» (персонаж): ${props.reason}`;
		}
	}
	if (next.version === 2) {
		// Пределы v2 на слои реакций.
		const count = (type: string) => (next.layers as unknown[]).filter((l) => isRecord(l) && l.type === type).length;
		if (count('character') > STREAM_SCENE_LIMITS_V2.maxCharacterLayers) return `слоёв «Персонаж» больше ${STREAM_SCENE_LIMITS_V2.maxCharacterLayers}`;
		if (count('banner') > STREAM_SCENE_LIMITS_V2.maxBannerLayers) return `слоёв «Баннер» больше ${STREAM_SCENE_LIMITS_V2.maxBannerLayers}`;
		// Реакции (Д2, Д3): строгий разбор — негодное правило отказывает сцене с причиной, а не пропускается молча.
		if (next.reactions !== undefined) {
			const parsed = readReactions(next.reactions);
			if (!parsed.ok) return `реакции сцены не разбираются: ${parsed.reason}`;
		}
	}
	return null;
}

/** Что у слоя считается источником: его смена — перезагрузка слоя. */
export function sourceKey(layer: SceneLayerV1 | SceneLayerV2): string {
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

export function planApply(current: StreamScene, next: StreamScene): ApplyPlan {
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
