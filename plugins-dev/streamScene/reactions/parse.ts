// Разбор реакций сцены (add-stream-reactions Д2, задача 4.2) и свойств слоёв «Персонаж» и «Баннер», как их читает
// «Сцена» (рисование слоёв — 9b). Строго по строению: незнакомый вид условия или действия, негодное значение
// перечисления, правило без id или условия, повтор id, превышение пределов v2 (`STREAM_SCENE_LIMITS_V2`) — отказ с
// причиной (сцена не принимается), а не молчаливый пропуск. Числа — не строже сайта (zod: секунды 0…86 400,
// приоритет — целое 0…100, сила 0…10, `banners.max` 1…10): вышедшее за пределы подгоняется, неизвестные ключи внутри
// известных объектов игнорируются. Чего нет — умолчания договора.

import { readFileRef } from '../props';
import { SCENE_BANNER_DEFAULTS, SCENE_CHARACTER_PLAYER_DEFAULTS, SCENE_REACTIONS_DEFAULTS, STREAM_SCENE_LIMITS_V2, type LayerEffect, type SceneActionV1, type SceneBannerPropsV2, type SceneCharacterLayerV2, type SceneCharacterPlayerSettings, type SceneCharacterPropsV2, type LayerFileRef, type SceneConditionV1, type SceneReactionsV1, type SceneRuleV1, type SceneSignalRef, type SceneStyleRefV1 } from '../../../kit/plugin/contract';

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

const DAY = 86_400;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Число в пределах `[lo, hi]`; нет или негодное — умолчание, вышедшее — на границу. */
const clamp = (v: unknown, lo: number, hi: number, fallback: number): number => (finite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const sec = (v: unknown, fallback: number): number => clamp(v, 0, DAY, fallback);
const unit = (v: unknown, fallback: number): number => clamp(v, 0, 1, fallback);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const SCENE_SIGNALS = ['liveSec', 'quietSec', 'clockMin', 'weekday'] as const;
const OPS = ['event', 'state', 'gt', 'lt', 'gte', 'lte', 'between'];
const EFFECTS: readonly LayerEffect[] = ['flash', 'shockwave', 'particles', 'cameraKick'];

/** Файл-ссылка на поле карточки (звук события); негодная — `null`. */
export function readCardFileRef(v: unknown): LayerFileRef | null {
	if (!isRecord(v) || v.kind !== 'library-card' || !str(v.cardId) || !str(v.field)) return null;
	return { kind: 'library-card', cardId: v.cardId, field: v.field };
}

/** Стиль ссылкой: карточка или встроенный пресет; негодный — `null`. */
export function readStyleRefOf(v: unknown): SceneStyleRefV1 | null {
	if (!isRecord(v)) return null;
	if (str(v.cardId)) return { cardId: v.cardId };
	if (str(v.preset)) return { preset: v.preset };
	return null;
}

function readCondition(raw: unknown, where: string, allowEvent: boolean): Parsed<SceneConditionV1> {
	if (!isRecord(raw)) return { ok: false, reason: `${where}: условия нет` };
	const hyst = raw.hysteresis === undefined ? undefined : clamp(raw.hysteresis, 0, 1e12, 0);
	switch (raw.op) {
		case 'event': {
			if (!allowEvent) return { ok: false, reason: `${where}: дополнительное условие — событие (события только в «когда»)` };
			const match: Record<string, string | number> = {};
			if (raw.match !== undefined) {
				if (!isRecord(raw.match)) return { ok: false, reason: `${where}: отбор событий (match) — не объект` };
				for (const [k, v] of Object.entries(raw.match)) {
					if (typeof v === 'string' || finite(v)) match[k] = v;
					else return { ok: false, reason: `${where}: отбор «${k}» — не число и не строка` };
				}
			}
			return { ok: true, value: { op: 'event', ...(Object.keys(match).length ? { match } : {}) } };
		}
		case 'state': {
			// «Равно» годится и для значения (булево, число), и для состояния: `equals` — строки, числа или булевы (как у сайта);
			// приводятся к строке (`false` → «false», 70 → «70») — движок сравнивает число с числом.
			const rawIds = Array.isArray(raw.equals) ? raw.equals : [raw.equals];
			const ids = rawIds.map((x) => (typeof x === 'string' && x ? x : typeof x === 'number' && Number.isFinite(x) ? String(x) : typeof x === 'boolean' ? String(x) : null));
			if (!ids.length || ids.some((x) => x === null)) return { ok: false, reason: `${where}: состояние — назовите значение (equals)` };
			return { ok: true, value: { op: 'state', equals: Array.isArray(raw.equals) ? (ids as string[]) : (ids[0] as string) } };
		}
		case 'gt':
		case 'lt':
		case 'gte':
		case 'lte':
			if (!finite(raw.value)) return { ok: false, reason: `${where}: сравнение «${String(raw.op)}» — нет числа (value)` };
			return { ok: true, value: { op: raw.op, value: raw.value, ...(hyst !== undefined ? { hysteresis: hyst } : {}) } };
		case 'between':
			if (!finite(raw.from) || !finite(raw.to)) return { ok: false, reason: `${where}: «between» — нужны числа (from, to)` };
			return { ok: true, value: { op: 'between', from: raw.from, to: raw.to, ...(hyst !== undefined ? { hysteresis: hyst } : {}) } };
		default:
			return { ok: false, reason: `${where}: незнакомый вид условия «${String(raw.op)}» — обновите набор плагинов` };
	}
}

function readRef(raw: unknown, where: string, allowEvent: boolean): Parsed<SceneSignalRef & { cond: SceneConditionV1 }> {
	if (!isRecord(raw)) return { ok: false, reason: `${where}: сигнала нет` };
	const cond = readCondition(raw.cond, where, allowEvent);
	if (!cond.ok) return cond;
	if (str(raw.layer) && str(raw.signal)) return { ok: true, value: { layer: raw.layer, signal: raw.signal, cond: cond.value } };
	if (typeof raw.scene === 'string' && (SCENE_SIGNALS as readonly string[]).includes(raw.scene)) return { ok: true, value: { scene: raw.scene as (typeof SCENE_SIGNALS)[number], cond: cond.value } };
	return { ok: false, reason: `${where}: нужен слой и сигнал (layer, signal) или встроенный сигнал сцены (scene)` };
}

function readAction(raw: unknown, where: string): Parsed<SceneActionV1> {
	if (!isRecord(raw)) return { ok: false, reason: `${where}: действия нет` };
	switch (raw.type) {
		case 'banner':
			if (typeof raw.title !== 'string') return { ok: false, reason: `${where}: у баннера нет заголовка (title)` };
			return { ok: true, value: { type: 'banner', title: raw.title, ...(typeof raw.subtitle === 'string' ? { subtitle: raw.subtitle } : {}), ...(str(raw.color) ? { color: raw.color } : {}) } };
		case 'sound': {
			const src = readCardFileRef(raw.src);
			if (!src) return { ok: false, reason: `${where}: у звука нет файла поля карточки (src)` };
			return { ok: true, value: { type: 'sound', src, volume: unit(raw.volume, 1) } };
		}
		case 'effect': {
			if (!str(raw.layer)) return { ok: false, reason: `${where}: у эффекта нет слоя (layer)` };
			if (!EFFECTS.includes(raw.effect as LayerEffect)) return { ok: false, reason: `${where}: незнакомый эффект «${String(raw.effect)}» — обновите набор плагинов` };
			const dir: { dir: 'up' | 'down' | 'byEvent' } | {} = raw.dir === 'up' || raw.dir === 'down' || raw.dir === 'byEvent' ? { dir: raw.dir } : {};
			return { ok: true, value: { type: 'effect', layer: raw.layer, effect: raw.effect as LayerEffect, ...(str(raw.at) ? { at: raw.at } : {}), ...dir, ...(finite(raw.strength) ? { strength: clamp(raw.strength, 0, 10, 1) } : {}), ...(str(raw.color) ? { color: raw.color } : {}) } };
		}
		case 'character': {
			if (!str(raw.layer) || !str(raw.state)) return { ok: false, reason: `${where}: у реакции персонажа нужны слой (layer) и состояние (state)` };
			return { ok: true, value: { type: 'character', layer: raw.layer, state: raw.state, ...(finite(raw.sec) ? { sec: sec(raw.sec, 0) } : {}) } };
		}
		case 'visible': {
			const target = isRecord(raw.target) ? raw.target : null;
			if (!target || !str(target.layer) || typeof raw.visible !== 'boolean') return { ok: false, reason: `${where}: у видимости нужна цель (target.layer) и visible (да / нет)` };
			return { ok: true, value: { type: 'visible', target: { layer: target.layer, ...(str(target.element) ? { element: target.element } : {}) }, visible: raw.visible, ...(finite(raw.sec) ? { sec: sec(raw.sec, 0) } : {}) } };
		}
		case 'style': {
			const style = readStyleRefOf(raw.style);
			if (!str(raw.layer) || !style) return { ok: false, reason: `${where}: у смены пресета нужны слой (layer) и стиль (style: карточка или пресет)` };
			return { ok: true, value: { type: 'style', layer: raw.layer, style } };
		}
		case 'text':
			if (!str(raw.layer) || typeof raw.text !== 'string') return { ok: false, reason: `${where}: у текста нужны слой (layer) и текст (text)` };
			return { ok: true, value: { type: 'text', layer: raw.layer, text: raw.text, ...(finite(raw.sec) ? { sec: sec(raw.sec, 0) } : {}) } };
		case 'duck':
			if (!finite(raw.sec)) return { ok: false, reason: `${where}: у приглушения нет длительности (sec)` };
			return { ok: true, value: { type: 'duck', level: unit(raw.level, 1), sec: sec(raw.sec, 0) } };
		case 'block': {
			if (!str(raw.block)) return { ok: false, reason: `${where}: у переключения нет блока (block)` };
			const tr = isRecord(raw.transition) ? raw.transition : null;
			const transition = tr && (tr.kind === 'fade' || tr.kind === 'cut') && finite(tr.sec) ? { kind: tr.kind as 'fade' | 'cut', sec: sec(tr.sec, 0) } : undefined;
			return { ok: true, value: { type: 'block', block: raw.block, ...(transition ? { transition } : {}), ...(finite(raw.sec) ? { sec: sec(raw.sec, 0) } : {}) } };
		}
		default:
			return { ok: false, reason: `${where}: незнакомый вид действия «${String(raw.type)}» — обновите набор плагинов` };
	}
}

function readRule(raw: unknown, index: number, ids: Set<string>): Parsed<SceneRuleV1 & { block?: string }> {
	const where = `правило №${index + 1}`;
	if (!isRecord(raw)) return { ok: false, reason: `${where}: не объект` };
	if (!str(raw.id)) return { ok: false, reason: `${where}: нет id` };
	if (ids.has(raw.id)) return { ok: false, reason: `правило «${raw.id}» повторяется` };
	ids.add(raw.id);
	const at = `правило «${raw.id}»`;
	const when = readRef(raw.when, at, true);
	if (!when.ok) return when;
	const and: (SceneSignalRef & { cond: Exclude<SceneConditionV1, { op: 'event' }> })[] = [];
	for (const [k, item] of list(raw.and).entries()) {
		if (k >= STREAM_SCENE_LIMITS_V2.maxRuleAnd) return { ok: false, reason: `${at}: дополнительных условий больше ${STREAM_SCENE_LIMITS_V2.maxRuleAnd}` };
		const extra = readRef(item, `${at}, дополнительное условие №${k + 1}`, false);
		if (!extra.ok) return extra;
		and.push(extra.value as (SceneSignalRef & { cond: Exclude<SceneConditionV1, { op: 'event' }> }));
	}
	if (raw.mode !== undefined && raw.mode !== 'once' && raw.mode !== 'while') return { ok: false, reason: `${at}: незнакомый режим «${String(raw.mode)}»` };
	const actions: SceneActionV1[] = [];
	for (const [k, item] of list(raw.actions).entries()) {
		if (k >= STREAM_SCENE_LIMITS_V2.maxActionsPerRule) return { ok: false, reason: `${at}: действий больше ${STREAM_SCENE_LIMITS_V2.maxActionsPerRule}` };
		const action = readAction(item, `${at}, действие №${k + 1}`);
		if (!action.ok) return action;
		actions.push(action.value);
	}
	return {
		ok: true,
		value: {
			id: raw.id,
			name: typeof raw.name === 'string' ? raw.name : '',
			enabled: raw.enabled !== false,
			when: when.value,
			...(and.length ? { and } : {}),
			mode: raw.mode === 'while' ? 'while' : 'once',
			...(finite(raw.holdSec) ? { holdSec: sec(raw.holdSec, 0) } : {}),
			cooldownSec: sec(raw.cooldownSec, 0),
			priority: Number.isInteger(raw.priority) ? clamp(raw.priority, 0, 100, 50) : 50,
			urgent: raw.urgent === true,
			actions,
			...(str(raw.block) ? { block: raw.block } : {}),
		},
	};
}

/** Реакции сцены (`scene.reactions`): настройки с умолчаниями договора и правила (строго). */
export function readReactions(raw: unknown): Parsed<SceneReactionsV1> {
	if (!isRecord(raw)) return { ok: false, reason: 'реакции сцены — не объект' };
	const rules = list(raw.rules);
	if (rules.length > STREAM_SCENE_LIMITS_V2.maxRules) return { ok: false, reason: `правил больше ${STREAM_SCENE_LIMITS_V2.maxRules}` };
	const ids = new Set<string>();
	const out: SceneRuleV1[] = [];
	for (const [index, rule] of rules.entries()) {
		const parsed = readRule(rule, index, ids);
		if (!parsed.ok) return { ok: false, reason: parsed.reason };
		const { block: _block, ...rest } = parsed.value;
		out.push(rest);
	}
	const banners = isRecord(raw.banners) ? raw.banners : {};
	const bannerDefaults = SCENE_REACTIONS_DEFAULTS.banners;
	return {
		ok: true,
		value: {
			warmupSec: sec(raw.warmupSec, SCENE_REACTIONS_DEFAULTS.warmupSec),
			globalCooldownSec: sec(raw.globalCooldownSec, SCENE_REACTIONS_DEFAULTS.globalCooldownSec),
			sfxVolume: unit(raw.sfxVolume, SCENE_REACTIONS_DEFAULTS.sfxVolume),
			banners: {
				max: Number.isInteger(banners.max) ? clamp(banners.max, 1, 10, bannerDefaults.max) : bannerDefaults.max,
				showSec: sec(banners.showSec, bannerDefaults.showSec),
				gapSec: sec(banners.gapSec, bannerDefaults.gapSec),
			},
			utcOffset: clamp(raw.utcOffset, -12, 14, SCENE_REACTIONS_DEFAULTS.utcOffset),
			lang: raw.lang === 'ru' ? 'ru' : 'en',
			rules: out,
		},
	};
}

/** Слои, на которые ссылаются правила (`when`, `and`) — их опрашивает сцена. */
export function reactionSources(reactions: SceneReactionsV1 | null | undefined): string[] {
	const out: string[] = [];
	for (const rule of reactions?.rules ?? []) {
		for (const ref of [rule.when, ...(rule.and ?? [])]) if ('layer' in ref && !out.includes(ref.layer)) out.push(ref.layer);
	}
	return out;
}

/**
 * Настройки плеера персонажа слоя: заданное поверх умолчаний Д8. В умолчаниях `away.surpriseOn` — имена событий без слоя
 * (`'pumpUp'`…): сцена привязывает их к слою-источнику графика (`bindLayer` — слой, на который ссылаются правила); слоя
 * нет — событие не привязано и не опрашивается.
 */
export function characterPlayerOf(props: SceneCharacterPropsV2, bindLayer: string | null = null): SceneCharacterPlayerSettings {
	const p = (props.player ?? {}) as Partial<SceneCharacterPlayerSettings>;
	const rawAway = { ...SCENE_CHARACTER_PLAYER_DEFAULTS.away, ...(p.away ?? {}) };
	const surpriseOn: SceneSignalRef[] = [];
	for (const item of Array.isArray(rawAway.surpriseOn) ? rawAway.surpriseOn : []) {
		if (typeof item === 'string') {
			if (bindLayer) surpriseOn.push({ layer: bindLayer, signal: item });
		} else if (item && typeof item === 'object' && 'layer' in item && 'signal' in item) surpriseOn.push(item as SceneSignalRef);
	}
	const away = { ...rawAway, surpriseOn } as SceneCharacterPlayerSettings['away'];
	return { ...SCENE_CHARACTER_PLAYER_DEFAULTS, ...p, away } as SceneCharacterPlayerSettings;
}

/** Свойства слоя «Персонаж» (Д7): карточка обязательна, остальное — умолчания. */
export function readCharacterProps(raw: unknown): Parsed<SceneCharacterPropsV2> {
	const r = isRecord(raw) ? raw : {};
	if (!isRecord(r.card) || !str(r.card.cardId)) return { ok: false, reason: 'у персонажа нет карточки (props.card.cardId)' };
	const states = list(r.states).filter((s): s is string => str(s)).slice(0, 60);
	const feather = isRecord(r.feather) ? r.feather : {};
	const featherByState: Record<string, { top: number; bottom: number }> = {};
	if (isRecord(r.featherByState)) for (const [k, v] of Object.entries(r.featherByState)) if (isRecord(v)) featherByState[k] = { top: unit(v.top, 0), bottom: unit(v.bottom, 0) };
	const cameraClips = list(r.cameraClips).filter((s): s is string => str(s));
	return {
		ok: true,
		value: {
			card: { cardId: r.card.cardId },
			states,
			base: str(r.base) ? r.base : 'idle',
			volume: unit(r.volume, 1),
			feather: { top: unit(feather.top, 0), bottom: unit(feather.bottom, 0.22) },
			...(Object.keys(featherByState).length ? { featherByState } : {}),
			...(cameraClips.length ? { cameraClips } : {}),
			...(isRecord(r.player) ? { player: r.player as Partial<SceneCharacterPlayerSettings> } : {}),
		},
	};
}

/** Свойства слоя «Баннер» (Д5): рамка и стиль с умолчаниями образца. */
export function readBannerProps(raw: unknown): Parsed<SceneBannerPropsV2> {
	const r = isRecord(raw) ? raw : {};
	const font = isRecord(r.font) ? r.font : {};
	return {
		ok: true,
		value: {
			font: { family: str(font.family) ? font.family.trim() : SCENE_BANNER_DEFAULTS.font.family, ...(readFileRef(font.ref) ? { ref: readFileRef(font.ref) as LayerFileRef } : {}) },
			titleSize: clamp(r.titleSize, 8, 1000, SCENE_BANNER_DEFAULTS.titleSize),
			subtitleSize: clamp(r.subtitleSize, 8, 1000, SCENE_BANNER_DEFAULTS.subtitleSize),
			glow: r.glow !== false,
			uppercaseSubtitle: r.uppercaseSubtitle !== false,
			enterSec: clamp(r.enterSec, 0, 5, SCENE_BANNER_DEFAULTS.enterSec),
		},
	};
}

/** Тип слоя «Персонаж» для плеера — после `readCharacterProps`. */
export type CharacterLayer = SceneCharacterLayerV2;
