// Свойства слоёв сцены v1 с умолчаниями (таблица add-stream-tool Д14 = типы договора). Сцену
// проверяют сайт и программа до «Сцены», но рисовать она обязана и неполную: недостающее —
// умолчанием, негодное — как нет.

import type { LayerFileRef, SceneImageFit, SceneStyleRefV1, SceneTextAlign } from '../../kit/plugin/contract';

export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
export const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);

/** Ссылка на файл слоя или `null`. */
export function readFileRef(v: unknown): LayerFileRef | null {
	if (!isRecord(v)) return null;
	if (v.kind === 'library-card' && str(v.cardId) && str(v.field)) return { kind: 'library-card', cardId: v.cardId, field: v.field };
	if (v.kind === 'project-file' && str(v.projectId) && str(v.fileId)) return { kind: 'project-file', projectId: v.projectId, fileId: v.fileId };
	return null;
}

/** JSON с ключами по алфавиту: одинаковые данные — одна строка, как бы ни шли ключи. */
export function stableJson(v: unknown): string {
	if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
	if (isRecord(v)) {
		return `{${Object.keys(v)
			.filter((k) => v[k] !== undefined)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`)
			.join(',')}}`;
	}
	return JSON.stringify(v) ?? 'null';
}

/** Цвет данных сцены: `#RGB`, `#RRGGBB`, `#RRGGBBAA`; иное — запасной. */
export function readColor(v: unknown, fallback: string): string {
	return typeof v === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? v : fallback;
}

const FITS: readonly SceneImageFit[] = ['contain', 'cover', 'fill'];
const readFit = (v: unknown, fallback: SceneImageFit): SceneImageFit => (FITS.includes(v as SceneImageFit) ? (v as SceneImageFit) : fallback);

export type VideoProps = { src: LayerFileRef | null; loop: boolean; volume: number; fit: SceneImageFit };
export function readVideo(p: unknown): VideoProps {
	const r = isRecord(p) ? p : {};
	// `fit` в договоре у видео нет — кадр вписывается целиком (`contain`); поле читается про запас.
	return { src: readFileRef(r.src), loop: r.loop !== false, volume: clamp01(num(r.volume, 1)), fit: readFit(r.fit, 'contain') };
}

export type ImageProps = { src: LayerFileRef | null; fit: SceneImageFit };
export function readImage(p: unknown): ImageProps {
	const r = isRecord(p) ? p : {};
	return { src: readFileRef(r.src), fit: readFit(r.fit, 'contain') };
}

export type TextProps = {
	text: string;
	family: string;
	ref: LayerFileRef | null;
	size: number;
	color: string;
	align: SceneTextAlign;
	outline: { color: string; width: number } | null;
	shadow: { color: string; blur: number; dx: number; dy: number } | null;
};
export function readText(p: unknown): TextProps {
	const r = isRecord(p) ? p : {};
	const font = isRecord(r.font) ? r.font : {};
	const outline = isRecord(r.outline) && num(r.outline.width, 0) > 0 ? { color: readColor(r.outline.color, '#000000'), width: num(r.outline.width, 0) } : null;
	const shadow = isRecord(r.shadow) ? { color: readColor(r.shadow.color, '#00000080'), blur: Math.max(0, num(r.shadow.blur, 0)), dx: num(r.shadow.dx, 0), dy: num(r.shadow.dy, 0) } : null;
	return {
		text: typeof r.text === 'string' ? r.text : '',
		family: str(font.family) ? font.family.trim() : 'sans-serif',
		ref: readFileRef(font.ref),
		size: Math.max(1, num(r.size, 48)),
		color: readColor(r.color, '#FFFFFF'),
		align: r.align === 'center' || r.align === 'right' ? r.align : 'left',
		outline,
		shadow,
	};
}

export type AudioProps = { src: LayerFileRef | null; volume: number; onlyWhenNoVideoAudio: boolean };
export function readAudio(p: unknown): AudioProps {
	const r = isRecord(p) ? p : {};
	return { src: readFileRef(r.src), volume: clamp01(num(r.volume, 1)), onlyWhenNoVideoAudio: r.onlyWhenNoVideoAudio === true };
}

export type PluginRef = { id: string; line: string };
export function readPluginRef(p: unknown): PluginRef | null {
	const r = isRecord(p) ? p : {};
	return isRecord(r.plugin) && str(r.plugin.id) && str(r.plugin.line) ? { id: r.plugin.id, line: r.plugin.line } : null;
}

/** Стиль слоя плагина ссылкой (`SceneStyleRefV1`); прежнее `styleCardId` (design Д6) — тоже карточка. */
export function readStyleRef(p: unknown): SceneStyleRefV1 | null {
	const r = isRecord(p) ? p : {};
	if (isRecord(r.style) && str(r.style.cardId)) return { cardId: r.style.cardId };
	if (isRecord(r.style) && str(r.style.preset)) return { preset: r.style.preset };
	if (str(r.styleCardId)) return { cardId: r.styleCardId };
	return null;
}

/** Общие поля слоя: рамка и прозрачность. */
export function readBox(layer: { x?: unknown; y?: unknown; w?: unknown; h?: unknown; opacity?: unknown }) {
	return { x: num(layer.x, 0), y: num(layer.y, 0), w: Math.max(0, num(layer.w, 0)), h: Math.max(0, num(layer.h, 0)), opacity: clamp01(num(layer.opacity, 1)) };
}
