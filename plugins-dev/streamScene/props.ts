// Свойства слоёв сцены v1 и v2 с умолчаниями (таблица add-stream-tool Д14 = типы договора). Сцену
// проверяют сайт и программа до «Сцены», но рисовать она обязана и неполную: недостающее —
// умолчанием, негодное — как нет. Сцена v2 (add-scene-widgets Д12, Д13): у текста — `bind`
// (подстановки данных источника), слой `badge` (плашка; раскладка и умолчания вида — `badge/kinds.ts`).

import { SCENE_BADGE_KINDS, type LayerFileRef, type SceneBadgeColorsV2, type SceneBadgeKind, type SceneImageFit, type SceneStyleRefV1, type SceneTextAlign } from '../../kit/plugin/contract';
import { BADGE_COLORS_DEFAULT, BADGE_FONT_FAMILY_DEFAULT, BADGE_NUMBER_FAMILY_DEFAULT } from './badge/kinds';

export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
export const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);

/** Ссылка на файл слоя или `null`. */
export function readFileRef(v: unknown): LayerFileRef | null {
	if (!isRecord(v)) return null;
	if (v.kind === 'library-card' && str(v.cardId) && str(v.field)) return { kind: 'library-card', cardId: v.cardId, field: v.field };
	if (v.kind === 'project-file' && str(v.projectId) && str(v.fileId)) return { kind: 'project-file', projectId: v.projectId, fileId: v.fileId };
	// Шрифт из списка шрифтов сайта (решение владельца 2026-12-22): ссылку подставляет сайт, файл машине приходит с задачей.
	if (v.kind === 'site-font' && str(v.family)) return { kind: 'site-font', family: v.family };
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

/** Подстановки текста (сцена v2, `props.bind`): нет объекта — текст как есть. */
export type TextBind = { source: string | null; lang: 'en' | 'ru' };
export function readBind(v: unknown): TextBind | null {
	if (!isRecord(v)) return null;
	return { source: str(v.source) ? v.source : null, lang: v.lang === 'ru' ? 'ru' : 'en' };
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
	bind: TextBind | null;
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
		bind: readBind(r.bind),
	};
}

/** Вид плашки (`props.kind`): незнакомый — `null` (сцена v2 с таким слоем не принимается). */
export function readBadgeKind(p: unknown): SceneBadgeKind | null {
	const kind = isRecord(p) ? p.kind : undefined;
	return SCENE_BADGE_KINDS.includes(kind as SceneBadgeKind) ? (kind as SceneBadgeKind) : null;
}

/** id слоя-источника плашки (`props.source`); нет — `null`. */
export function readBadgeSource(p: unknown): string | null {
	return isRecord(p) && str(p.source) ? p.source : null;
}

export type BadgePanel = { radius: number; padding: number; borderWidth: number };

/** Свойства плашки с умолчаниями (design Д10, Д11): цвет — по ключу, шрифт цифр — `numberFont`, нет — `font`. */
export type BadgeProps = {
	kind: SceneBadgeKind;
	source: string | null;
	lang: 'en' | 'ru';
	labels: Record<string, string>;
	/** Подписи: семейство и файл (`font`). */
	family: string;
	ref: LayerFileRef | null;
	/** Цифры: семейство и файл (`numberFont`; нет — те же, что `font`). */
	numberFamily: string;
	numberRef: LayerFileRef | null;
	colors: SceneBadgeColorsV2;
	panel: BadgePanel | null;
	align: 'left' | 'center' | 'right';
	animate: boolean;
	utcOffset: number;
};

const isColorKey = (k: string): k is keyof SceneBadgeColorsV2 => ['text', 'muted', 'up', 'down', 'hot', 'cold', 'warn', 'panel', 'border'].includes(k);
const readFont = (v: unknown, fallback: string): { family: string; ref: LayerFileRef | null } => {
	const r = isRecord(v) ? v : {};
	return { family: str(r.family) ? r.family.trim() : fallback, ref: readFileRef(r.ref) };
};

export function readBadge(p: unknown): BadgeProps {
	const r = isRecord(p) ? p : {};
	const font = readFont(r.font, BADGE_FONT_FAMILY_DEFAULT);
	// Цифровой шрифт: задан — свой; не задан, а шрифт подписей задан — тот же, что подписи (Д10); не заданы оба — умолчание `monospace` (Д11).
	const number = isRecord(r.numberFont) ? readFont(r.numberFont, BADGE_NUMBER_FAMILY_DEFAULT) : isRecord(r.font) ? { family: font.family, ref: font.ref } : { family: BADGE_NUMBER_FAMILY_DEFAULT, ref: null };
	const raw = isRecord(r.colors) ? r.colors : {};
	const colors = { ...BADGE_COLORS_DEFAULT };
	for (const key of Object.keys(BADGE_COLORS_DEFAULT)) if (isColorKey(key) && str(raw[key])) colors[key] = raw[key];
	const labels: Record<string, string> = {};
	if (isRecord(r.labels)) for (const [key, value] of Object.entries(r.labels)) if (typeof value === 'string') labels[key] = value;
	const panel = isRecord(r.panel) && r.panel !== null ? { radius: Math.max(0, num(r.panel.radius, 12)), padding: Math.max(0, num(r.panel.padding, 10)), borderWidth: Math.max(0, num(r.panel.borderWidth, 1)) } : null;
	return {
		kind: readBadgeKind(r) ?? 'price',
		source: readBadgeSource(r),
		lang: r.lang === 'ru' ? 'ru' : 'en',
		labels,
		family: font.family,
		ref: font.ref,
		numberFamily: number.family,
		numberRef: number.ref,
		colors,
		panel,
		align: r.align === 'center' || r.align === 'right' ? r.align : 'left',
		animate: r.animate !== false,
		utcOffset: num(r.utcOffset, 0),
	};
}

/**
 * Звуковой слой: v1 — `src`, `volume`, `onlyWhenNoVideoAudio`; v2 (add-stream-reactions Д6, Д11) — сведение `crossfadeSec`
 * (0 — как в v1), хвосты `useTails` (тихий хвост файла `media.tailSec` не играется, следующий трек вступает раньше) и
 * приглушение за персонажа `duckForCharacter` (до доли 0…1; `null` — не приглушать). Умолчания — 0 / true / 0,72:
 * без сведений файлов и персонажа на звук v1-сцены они не влияют.
 */
export type AudioProps = { src: LayerFileRef | null; volume: number; onlyWhenNoVideoAudio: boolean; crossfadeSec: number; useTails: boolean; duckForCharacter: number | null };
export function readAudio(p: unknown): AudioProps {
	const r = isRecord(p) ? p : {};
	const duck = r.duckForCharacter;
	return {
		src: readFileRef(r.src),
		volume: clamp01(num(r.volume, 1)),
		onlyWhenNoVideoAudio: r.onlyWhenNoVideoAudio === true,
		crossfadeSec: Math.max(0, num(r.crossfadeSec, 0)),
		useTails: r.useTails !== false,
		duckForCharacter: duck === null ? null : clamp01(num(duck, 0.72)),
	};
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
