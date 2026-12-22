// Мир из сохранённых значений (design Д1): недостающее — умолчанием, чужие ключи — прочь, негодные
// числа — в пределы, объект или свет с занятым или неверным id — прочь с предупреждением, пределы
// 6 источников света и 16 объектов. Незнакомый тип объекта остаётся (сборка новее движка) —
// с предупреждением; рисует его тот движок, который его знает. Без three.js.

import { DEFAULT_CHART_PROPS, defaultWorld, type ChartObjectProps } from './defaults';
import { WORLD3D_ID, WORLD3D_LIMITS, type Vec3, type World3DAnchorV1, type World3DLightV1, type World3DObjectV1, type World3DTransformV1, type World3DV1 } from './types';

/** Известные этой сборке типы объектов. */
export const KNOWN_OBJECT_TYPES: readonly string[] = ['chart'];

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const toNumber = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

function num(v: unknown, def: number, min: number, max: number): number {
	const n = toNumber(v);
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}
const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
const color = (v: unknown, def: string) => (typeof v === 'string' && COLOR.test(v.trim()) ? v.trim() : def);
function oneOf<T extends string>(v: unknown, list: readonly T[], def: T): T {
	return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : def;
}
function vec3(v: unknown, def: Vec3, min = -1000, max = 1000): Vec3 {
	if (!Array.isArray(v)) return [...def] as Vec3;
	return [num(v[0], def[0], min, max), num(v[1], def[1], min, max), num(v[2], def[2], min, max)];
}
const text = (v: unknown, def: string, max = 80) => (typeof v === 'string' ? v.slice(0, max) : def);
const idOf = (v: unknown) => (typeof v === 'string' && WORLD3D_ID.test(v) ? v : null);

function transformOf(v: unknown): World3DTransformV1 {
	const t = isRecord(v) ? v : {};
	const scale = Array.isArray(t.scale) ? vec3(t.scale, [1, 1, 1], 0.001, 1000) : num(t.scale, 1, 0.001, 1000);
	return { position: vec3(t.position, [0, 0, 0]), rotation: vec3(t.rotation, [0, 0, 0], -360, 360), scale };
}

function anchorOf(v: unknown): World3DAnchorV1 | undefined {
	if (!isRecord(v)) return undefined;
	if (v.kind === 'world') return { kind: 'world' };
	const object = idOf(v.object);
	if (!object) return undefined;
	if (v.kind === 'object') return typeof v.part === 'string' && v.part ? { kind: 'object', object, part: v.part.slice(0, 32) } : { kind: 'object', object };
	if (v.kind === 'price') {
		const price = v.price === 'last' ? 'last' : toNumber(v.price);
		return price === 'last' || Number.isFinite(price) ? { kind: 'price', object, price } : undefined;
	}
	return undefined;
}

/**
 * Дальний план тумана для движка: `fade` — объекты вдали растворяются до прозрачности (при любом фоне),
 * `color` — красятся цветом тумана. Мир без поля (сохранён до него) — `fade`.
 */
export function fogModeOf(fog: Pick<World3DV1['fog'], 'fade'> | undefined): 'fade' | 'color' {
	return fog?.fade === 'color' ? 'color' : 'fade';
}

/** Свойства объекта `chart` в пределах. */
export function normalizeChartProps(v: unknown): ChartObjectProps {
	const p = isRecord(v) ? v : {};
	const d = DEFAULT_CHART_PROPS;
	return {
		source: 'layer',
		step: num(p.step, d.step, 0.1, 2),
		width: num(p.width, d.width, 0.02, 1.5),
		height: num(p.height, d.height, 0.5, 12),
		base: num(p.base, d.base, 0, 6),
		roughness: num(p.roughness, d.roughness, 0, 1),
		metalness: num(p.metalness, d.metalness, 0, 1),
		clearcoat: num(p.clearcoat, d.clearcoat, 0, 1),
		clearcoatRoughness: num(p.clearcoatRoughness, d.clearcoatRoughness, 0, 1),
		emissive: num(p.emissive, d.emissive, 0, 3),
		wick: num(p.wick, d.wick, 0.002, 0.2),
		liveEmissive: num(p.liveEmissive, d.liveEmissive, 0, 3),
		liveScale: num(p.liveScale, d.liveScale, 1, 2),
		growSec: num(p.growSec, d.growSec, 0, 5),
		rangeCandles: Math.round(num(p.rangeCandles, d.rangeCandles, 2, 500)),
		rangePad: num(p.rangePad, d.rangePad, 0, 200),
		gridLines: bool(p.gridLines, d.gridLines),
		gridColor: color(p.gridColor, d.gridColor),
		gridOpacity: num(p.gridOpacity, d.gridOpacity, 0, 1),
		priceLine: bool(p.priceLine, d.priceLine),
	};
}

function lightOf(v: Record<string, unknown>, def: World3DLightV1 | undefined, id: string): World3DLightV1 | null {
	const kind = oneOf(v.kind, ['directional', 'hemisphere', 'ambient', 'point'] as const, def?.kind ?? 'directional');
	const light: World3DLightV1 = {
		id,
		kind,
		color: color(v.color, def?.color ?? '#FFFFFF'),
		intensity: num(v.intensity, def?.intensity ?? 1, 0, 20),
	};
	if (kind === 'directional' || kind === 'point') light.position = vec3(v.position, def?.position ?? [0, 10, 0], -200, 200);
	if (kind === 'hemisphere') light.groundColor = color(v.groundColor, def?.groundColor ?? '#000000');
	return light;
}

function objectOf(v: Record<string, unknown>, id: string, warn: (text: string) => void): World3DObjectV1 | null {
	const type = typeof v.type === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(v.type) ? v.type : null;
	if (!type) {
		warn(`3D-мир: у объекта «${id}» нет типа — пропущен`);
		return null;
	}
	const known = KNOWN_OBJECT_TYPES.includes(type);
	if (!known) warn(`3D-мир: тип объекта «${type}» (${id}) этой сборке незнаком — не рисуется`);
	const obj: World3DObjectV1 = {
		id,
		type,
		name: text(v.name, id),
		visible: bool(v.visible, true),
		transform: transformOf(v.transform),
		props: type === 'chart' ? { ...normalizeChartProps(v.props) } : isRecord(v.props) ? JSON.parse(JSON.stringify(v.props)) : {},
	};
	const anchor = anchorOf(v.anchor);
	if (anchor) obj.anchor = anchor;
	return obj;
}

export type NormalizedWorld = { world: World3DV1; warnings: string[] };

/**
 * Мир из сохранённых значений. Пустой или негодный вход — `defaultWorld()`. Объект с занятым или
 * неверным id отброшен, первый остаётся. Результат — новый объект (вход не меняется).
 */
export function normalizeWorld(raw: unknown): NormalizedWorld {
	const warnings: string[] = [];
	const warn = (t: string) => warnings.push(t);
	const d = defaultWorld();
	// Нет мира — умолчания тем же путём: порядок ключей у результата всегда один (сравнение по JSON).
	if (!isRecord(raw)) raw = d as unknown as Record<string, unknown>;
	if (!isRecord(raw)) return { world: d, warnings };

	const c = isRecord(raw.camera) ? raw.camera : {};
	const dc = d.camera;
	const target = isRecord(c.target) ? c.target : null;
	const sway = isRecord(c.sway) ? c.sway : {};
	const kick = isRecord(c.kick) ? c.kick : {};
	const camera: World3DV1['camera'] = {
		fov: num(c.fov, dc.fov, 10, 100),
		target: target
			? {
					...(idOf(target.object) ? { object: idOf(target.object)! } : {}),
					...(typeof target.part === 'string' && target.part ? { part: target.part.slice(0, 32) } : {}),
					...(Array.isArray(target.point) ? { point: vec3(target.point, [0, 0, 0]) } : {}),
				}
			: { ...dc.target },
		azimuth: num(c.azimuth, dc.azimuth, -Math.PI * 2, Math.PI * 2),
		height: num(c.height, dc.height, -50, 50),
		distance: num(c.distance, dc.distance, 0.5, 200),
		lookOffset: vec3(c.lookOffset, dc.lookOffset, -100, 100),
		sway: { amount: num(sway.amount, dc.sway.amount, 0, 10), stormFactor: num(sway.stormFactor, dc.sway.stormFactor, 1, 10) },
		follow: num(c.follow, dc.follow, 0, 1),
		kick: { zoom: num(kick.zoom, dc.kick.zoom, 0, 0.5), decaySec: num(kick.decaySec, dc.kick.decaySec, 0.05, 10) },
	};
	const keep = Array.isArray(c.keepInFrame) ? c.keepInFrame.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 32).slice(0, 8) : dc.keepInFrame;
	if (keep) camera.keepInFrame = [...keep];

	// Свет: список по id; первый с id остаётся.
	let lights: World3DLightV1[];
	if (Array.isArray(raw.lights)) {
		lights = [];
		const seen = new Set<string>();
		for (const item of raw.lights) {
			if (!isRecord(item)) continue;
			const id = idOf(item.id);
			if (!id || seen.has(id)) {
				warn(`3D-мир: источник света с ${id ? `повторным id «${id}»` : 'неверным id'} пропущен`);
				continue;
			}
			if (lights.length >= WORLD3D_LIMITS.lights) {
				warn(`3D-мир: источников света больше ${WORLD3D_LIMITS.lights} — лишние пропущены`);
				break;
			}
			seen.add(id);
			const light = lightOf(item, d.lights.find((l) => l.id === id), id);
			if (light) lights.push(light);
		}
	} else lights = d.lights;

	const e = isRecord(raw.environment) ? raw.environment : {};
	const de = d.environment;
	const bg = isRecord(e.background) ? e.background : {};
	const bgColors = Array.isArray(bg.colors) ? bg.colors.map((x, i) => color(x, de.background.colors[i] ?? '#000000')).slice(0, 4) : [...de.background.colors];
	while (bgColors.length < 2) bgColors.push(de.background.colors[bgColors.length] ?? '#000000');
	const environment: World3DV1['environment'] = {
		reflections: oneOf(e.reflections, ['room', 'none'] as const, de.reflections),
		intensity: num(e.intensity, de.intensity, 0, 5),
		background: { kind: oneOf(bg.kind, ['transparent', 'color', 'radial'] as const, de.background.kind), colors: bgColors },
		toneMapping: oneOf(e.toneMapping, ['aces', 'none'] as const, de.toneMapping),
		exposure: num(e.exposure, de.exposure, 0.05, 5),
	};

	const f = isRecord(raw.floor) ? raw.floor : {};
	const df = d.floor;
	const repeat = Array.isArray(f.repeat) ? f.repeat : [];
	const floor: World3DV1['floor'] = {
		visible: bool(f.visible, df.visible),
		grid: bool(f.grid, df.grid),
		repeat: [num(repeat[0], df.repeat[0], 0.25, 64), num(repeat[1], df.repeat[1], 0.25, 64)],
		color: color(f.color, df.color),
		opacity: num(f.opacity, df.opacity, 0, 1),
		gridColor: color(f.gridColor, df.gridColor),
		gridOpacity: num(f.gridOpacity, df.gridOpacity, 0, 1),
		glow: num(f.glow, df.glow, 0, 2),
	};
	// Свечение пола: ключ есть — его значение («» — без свечения); нет ключа — умолчание.
	const glowUnder = 'glowUnder' in f ? idOf(f.glowUnder) : df.glowUnder;
	if (glowUnder) floor.glowUnder = glowUnder;

	const fg = isRecord(raw.fog) ? raw.fog : {};
	const near = num(fg.near, d.fog.near, 0, 500);
	const fog: World3DV1['fog'] = {
		visible: bool(fg.visible, d.fog.visible),
		color: color(fg.color, d.fog.color),
		near,
		far: Math.max(near + 0.1, num(fg.far, d.fog.far, 0.1, 1000)),
		// Дальний план: мир без поля — растворяется (как до поля при прозрачном фоне).
		fade: oneOf(fg.fade, ['transparent', 'color'] as const, d.fog.fade),
	};

	const p = isRecord(raw.post) ? raw.post : {};
	const dp = d.post;
	const bloom = isRecord(p.bloom) ? p.bloom : {};
	const msaaN = toNumber(p.msaa);
	const post: World3DV1['post'] = {
		bloom: {
			enabled: bool(bloom.enabled, dp.bloom.enabled),
			strength: num(bloom.strength, dp.bloom.strength, 0, 5),
			radius: num(bloom.radius, dp.bloom.radius, 0, 1),
			threshold: num(bloom.threshold, dp.bloom.threshold, 0, 2),
		},
		msaa: msaaN === 0 || msaaN === 2 || msaaN === 4 ? msaaN : dp.msaa,
		vignette: num(p.vignette, dp.vignette, 0, 1),
		leftShade: num(p.leftShade, dp.leftShade, 0, 1),
	};
	if ('mood' in p) {
		const m = isRecord(p.mood) ? p.mood : null;
		const object = m ? idOf(m.object) : null;
		if (m && object) post.mood = { object, sec: num(m.sec, dp.mood!.sec, 0, 30), strength: num(m.strength, dp.mood!.strength, 0, 1) };
	} else if (dp.mood) post.mood = { ...dp.mood };

	// Объекты: первый с id остаётся; повтор и неверный id — прочь.
	let objects: World3DObjectV1[];
	if (Array.isArray(raw.objects)) {
		objects = [];
		const seen = new Set<string>();
		for (const item of raw.objects) {
			if (!isRecord(item)) continue;
			const id = idOf(item.id);
			if (!id || seen.has(id)) {
				warn(`3D-мир: объект с ${id ? `повторным id «${id}»` : `неверным id ${JSON.stringify(item.id ?? null)}`} пропущен`);
				continue;
			}
			if (objects.length >= WORLD3D_LIMITS.objects) {
				warn(`3D-мир: объектов больше ${WORLD3D_LIMITS.objects} — лишние пропущены`);
				break;
			}
			seen.add(id);
			const obj = objectOf(item, id, warn);
			if (obj) objects.push(obj);
		}
	} else objects = d.objects;

	return {
		world: { version: 1, camera, lights, environment, floor, fog, post, quality: oneOf(raw.quality, ['high', 'medium', 'low'] as const, d.quality), objects },
		warnings,
	};
}
