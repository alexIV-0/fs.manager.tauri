// Исполнитель правил (add-stream-reactions Д3, задача 4.1): чистый модуль без DOM — один шаг на такт по данным
// источников. Время правил — номер такта (`t`, с); часы на стене — только для встроенных `clockMin` / `weekday`
// (в прогоне хозяин подставляет время истории). Случайности нет: один и тот же ряд сигналов и состояний даёт те же
// срабатывания — превью, эфир и прогон совпадают.
//
//   - событие (`op: 'event'`, с отбором `match`) — каждое новое событие слоя (номер `seq` больше виденного) срабатывает
//     один раз; первый ответ слоя после старта или пересоздания — «уже видено», без объявления старых;
//   - состояние и число — по фронту «было ложно → стало верно» (`once`), с выдержкой `holdSec`; число — с гистерезисом
//     (`gt 70, hysteresis 5`: входит > 70, выходит < 65); `while` — активно, пока верно (событие — один такт);
//   - `and` — до трёх дополнительных условий (не события), верны в тот же такт;
//   - пауза правила — от последнего срабатывания; общая пауза — после не срочного правила с баннером, звуком или
//     эффектом прочие такие же ждут, срочные идут сразу; разогрев — первые `warmupSec` правила `once` не срабатывают
//     (фронты запоминаются, события — consumed), `while` считаются сразу;
//   - приоритет — больше раньше, при равенстве — порядок в списке (так и идут `fired`); общая пауза проверяется в том же
//     порядке: из одновременных обычных правил с баннером / звуком / эффектом срабатывает старшее по приоритету;
//   - источник `!ready` (мало свечей, рынок закрыт) — условия по нему не проверяются; встроенные сигналы сцены
//     (`liveSec`, `quietSec`, `clockMin`, `weekday`) — всегда;
//   - правило с `block` (вложенная сцена, add-scene-composition) проверяется, только когда блок показан.

import type { LayerSignalEvent, LayerSignals, SceneActionV1, SceneConditionV1, SceneReactionsV1, SceneRuleV1, SceneSignalRef } from '../../../kit/plugin/contract';

export type Data = Record<string, number | string>;

/** Память правила. */
export type RuleState = {
	/** Условие верно было верно в прошлой точке — фронт для `once`. */
	prev: boolean;
	/** Фронт уже отработан: с выдержкой правило срабатывает один раз на фронт — когда выдержка вышла. */
	edgeDone: boolean;
	/** С какого такта условие верно подряд (выдержка); `null` — неверно. */
	heldSince: number | null;
	lastFiredAt: number | null;
	/** Правило `while` активно с этого такта; `null` — не активно. */
	activeSince: number | null;
	/** Число срабатываний — номер для зерна звука. */
	count: number;
	/** Гистерезис чисел: внутри ли условие (`when`, `and0`…). */
	inside: Record<string, boolean>;
};

/** Память исполнителя — от такта к такту; новая сцена — `initialEngineState()`. */
export type EngineState = {
	rules: Record<string, RuleState>;
	/** Последний виденный номер события по слоям; слоя нет — первый ответ «уже виден». */
	seen: Record<string, number>;
	startedAt: number | null;
	/** Последнее не срочное срабатывание с баннером, звуком или эффектом — от него общая пауза. */
	lastLoudAt: number | null;
	/** Последнее срабатывание с баннером — от него `quietSec`. */
	lastBannerAt: number | null;
};

/** Срабатывание на такте: действия с данными события (для подстановок). */
export type Fired = { ruleId: string; index: number; t: number; mode: 'once' | 'while'; urgent: boolean; priority: number; count: number; source: string | null; eventId: string | null; data?: Data; actions: SceneActionV1[]; showcase?: boolean };

/** Активное правило `while` на такте: длительные действия держатся, пока правило в списке. */
export type ActiveRule = Fired & { since: number };

export type StepInput = {
	reactions: SceneReactionsV1;
	state: EngineState;
	/** Данные слоёв-источников последнего опроса (id слоя → `signals(frame)`); скрытые — тоже. */
	signals: Record<string, LayerSignals>;
	/** Время такта, с. */
	t: number;
	/** Время на стене, мс: `clockMin` / `weekday` (в прогоне — время истории). */
	nowMs: number;
	/** Показанные блоки вложенных сцен: правило с `block` проверывается, только когда его блок показан. */
	shownBlocks?: readonly string[];
};

/** Встроенные сигналы сцены на такте. */
export type SceneClock = { liveSec: number; quietSec: number; clockMin: number; weekday: number };

export const initialEngineState = (): EngineState => ({ rules: {}, seen: {}, startedAt: null, lastLoudAt: null, lastBannerAt: null });

const EPS = 1e-9;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isEvent = (c: SceneConditionV1): c is Extract<SceneConditionV1, { op: 'event' }> => c.op === 'event';

/** У правила (с `block` — из вложенной сцены) есть блок: пока тот не показан, правило не проверяется. */
export const ruleBlock = (rule: SceneRuleV1): string | null => {
	const block = (rule as { block?: unknown }).block;
	return typeof block === 'string' && block ? block : null;
};

/** Правило с действием «баннер», «звук» или «эффект» — участвует в общей паузе. */
const loud = (rule: SceneRuleV1): boolean => rule.actions.some((a) => a.type === 'banner' || a.type === 'sound' || a.type === 'effect');
const withBanner = (rule: SceneRuleV1): boolean => rule.actions.some((a) => a.type === 'banner');

/** Встроенные сигналы сцены: минуты суток по поясу сцены и день недели 1…7 (понедельник — 1) — по времени на стене. */
export function sceneClock(state: EngineState, t: number, nowMs: number, utcOffset: number): SceneClock {
	const liveSec = state.startedAt === null ? 0 : Math.max(0, t - state.startedAt);
	const quietSec = state.lastBannerAt === null ? liveSec : Math.max(0, t - state.lastBannerAt);
	const local = nowMs + utcOffset * 3_600_000;
	const day = Math.floor(local / 86_400_000);
	const ms = local - day * 86_400_000;
	const clockMin = Math.floor(ms / 60_000);
	// 1 января 1970 — четверг: день недели 1…7 с понедельника.
	const weekday = ((day + 3) % 7 + 7) % 7 + 1;
	return { liveSec, quietSec, clockMin, weekday };
}

/** Слой пересоздан (`apply`): его старые события не объявляются — первый новый ответ «уже виден». */
export function resetSource(state: EngineState, layerId: string): EngineState {
	if (!(layerId in state.seen)) return state;
	const seen = { ...state.seen };
	delete seen[layerId];
	return { ...state, seen };
}

/** Правила сменились (`apply`): память правил, которых больше нет, прочь; источники и паузы держатся. */
export function keepRules(state: EngineState, ids: readonly string[]): EngineState {
	const rules: Record<string, RuleState> = {};
	for (const id of ids) if (state.rules[id]) rules[id] = state.rules[id];
	return { ...state, rules };
}

const fresh = (): RuleState => ({ prev: false, edgeDone: false, heldSince: null, lastFiredAt: null, activeSince: null, count: 0, inside: {} });

/** Событие подходит отбору: каждое поле `match` равно полю данных (числа — как числа). */
export function eventMatches(event: LayerSignalEvent, match: Record<string, string | number> | undefined): boolean {
	if (!match) return true;
	for (const key of Object.keys(match)) {
		const want = match[key];
		const got = event.data?.[key];
		if (typeof want === 'number') {
			if (!(typeof got === 'number' && got === want)) return false;
		} else if (String(got) !== want) return false;
	}
	return true;
}

/**
 * «Равно» (условие `state`) — для состояний и для значений (булевых и чисел), как у сайта: булево — `true` / `false`
 * строкой (так `equals: 'false'` или `equals: false` против `marketOpen`); число — числом (`'70'` и `70` равны 70,
 * `'0.5'` — 0,5; нечисловая строка числу не равна); строка — точно. `null` / значения нет — не равно ничему.
 */
export function stateEquals(value: unknown, equals: readonly (string | number | boolean)[]): boolean {
	if (value === undefined || value === null) return false;
	const asText = (e: string | number | boolean): string => (typeof e === 'string' ? e : String(e));
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) return false;
		return equals.some((e) => {
			if (typeof e === 'number') return Number.isFinite(e) && e === value;
			const text = asText(e);
			return text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) === value : String(value) === text;
		});
	}
	const text = String(value);
	return equals.some((e) => asText(e) === text);
}

/** Число с гистерезисом: `inside` — было ли условие верно в прошлой точке. */
export function numberHolds(op: 'gt' | 'lt' | 'gte' | 'lte' | 'between', value: number, c: { value?: number; from?: number; to?: number; hysteresis?: number }, inside: boolean): boolean {
	const h = num(c.hysteresis) && c.hysteresis > 0 ? c.hysteresis : 0;
	switch (op) {
		case 'gt':
			return inside ? value > (c.value ?? 0) - h : value > (c.value ?? 0);
		case 'gte':
			return inside ? value >= (c.value ?? 0) - h : value >= (c.value ?? 0);
		case 'lt':
			return inside ? value < (c.value ?? 0) + h : value < (c.value ?? 0);
		case 'lte':
			return inside ? value <= (c.value ?? 0) + h : value <= (c.value ?? 0);
		default:
			return inside ? value >= (c.from ?? 0) - h && value <= (c.to ?? 0) + h : value >= (c.from ?? 0) && value <= (c.to ?? 0);
	}
}

type Ref = SceneSignalRef;
type Eval = { ready: boolean; holds: boolean; events: LayerSignalEvent[]; value: unknown };

/** Значение сигнала слоя: число или строка по id (значения, потом состояния); нет — `undefined`. */
const signalValue = (s: LayerSignals, id: string): unknown => (Object.prototype.hasOwnProperty.call(s.values, id) ? s.values[id] : Object.prototype.hasOwnProperty.call(s.states, id) ? s.states[id] : undefined);

/** Условие по ссылке: готовность, событие или значение; гистерезис числа — в памяти `rs.inside` по ключу `key`. */
function evaluate(ref: Ref & { cond: SceneConditionV1 }, key: string, rs: RuleState, ctx: { signals: Record<string, LayerSignals>; fresh: Record<string, LayerSignalEvent[]>; clock: SceneClock }): Eval {
	const sceneValue = 'scene' in ref ? ctx.clock[ref.scene] : undefined;
	const cond: SceneConditionV1 = ref.cond;
	const src = 'layer' in ref ? ctx.signals[ref.layer] : undefined;
	if ('scene' in ref) {
		if (isEvent(cond)) return { ready: false, holds: false, events: [], value: undefined };
		const c: SceneConditionV1 = cond;
		if (c.op === 'state') return { ready: true, holds: stateEquals(sceneValue, Array.isArray(c.equals) ? c.equals : [c.equals]), events: [], value: sceneValue };
		const inside = rs.inside[key] === true;
		const holds = num(sceneValue) && numberHolds(c.op, sceneValue, c, inside);
		rs.inside[key] = holds;
		return { ready: true, holds, events: [], value: sceneValue };
	}
	// Неготовый источник (мало свечей, рынок закрыт): его сигналы не проверяются — кроме `marketOpen`: «рынок закрыт →
	// сонный» работает именно тогда, когда источник не готов (Д3).
	if (!src || (!src.ready && !(ref.signal === 'marketOpen' && !isEvent(cond)))) return { ready: false, holds: false, events: [], value: undefined };
	if (isEvent(cond)) {
		const events = (ctx.fresh[ref.layer] ?? []).filter((e) => e.id === ref.signal && eventMatches(e, cond.match));
		return { ready: true, holds: events.length > 0, events, value: undefined };
	}
	const value = signalValue(src as LayerSignals, ref.signal);
	const c = cond;
	if (c.op === 'state') return { ready: true, holds: value !== undefined && value !== null && stateEquals(value, Array.isArray(c.equals) ? c.equals : [c.equals]), events: [], value };
	const inside = rs.inside[key] === true;
	const holds = num(value) && numberHolds(c.op, value, c, inside);
	rs.inside[key] = holds;
	return { ready: true, holds, events: [], value };
}

/**
 * Шаг исполнителя на такте. Возвращает новое состояние (вход не меняется), срабатывания — по приоритету (больше
 * раньше, при равенстве — по списку) — и активные правила `while`; `fresh` — новые события такта по слоям (их видят
 * не только правила: «удивлённое возвращение» персонажа, Д8 правило 9).
 *
 * Два прохода (ревизия 2026-12-23, Д3 «Приоритет»): сначала каждое правило решает по своим условиям, разогреву и своей
 * паузе, хочет ли сработать; затем желающие — по приоритету (больше раньше), при равенстве — по списку, каждое событие
 * правила — по порядку — проходят общую паузу и срабатывают. Так из двух одновременных обычных правил с баннером,
 * звуком или эффектом срабатывает правило с большим приоритетом, а не стоящее выше в списке.
 */
export function stepReactions(input: StepInput): { state: EngineState; fired: Fired[]; active: ActiveRule[]; fresh: Record<string, LayerSignalEvent[]> } {
	const { reactions } = input;
	const t = num(input.t) ? input.t : 0;
	const rules = reactions.rules;
	const state: EngineState = { rules: { ...input.state.rules }, seen: { ...input.state.seen }, startedAt: input.state.startedAt ?? t, lastLoudAt: input.state.lastLoudAt, lastBannerAt: input.state.lastBannerAt };
	const startedAt = input.state.startedAt ?? t;
	const clock = sceneClock({ ...state, startedAt }, t, num(input.nowMs) ? input.nowMs : 0, num(reactions.utcOffset) ? reactions.utcOffset : 0);
	const warmup = num(reactions.warmupSec) && reactions.warmupSec > 0 ? reactions.warmupSec : 0;
	const warm = t - startedAt < warmup - EPS;
	const globalCd = num(reactions.globalCooldownSec) && reactions.globalCooldownSec > 0 ? reactions.globalCooldownSec : 0;
	// Новые события по слоям: номер больше виденного; первый ответ слоя — запомнить, не объявляя.
	const freshEvents: Record<string, LayerSignalEvent[]> = {};
	for (const [layer, sig] of Object.entries(input.signals)) {
		const events = Array.isArray(sig.events) ? sig.events : [];
		const top = events.reduce((m, e) => (num(e.seq) && e.seq > m ? e.seq : m), 0);
		if (!(layer in state.seen)) state.seen[layer] = top;
		else {
			const seen = state.seen[layer];
			const next = events.filter((e) => num(e.seq) && e.seq > seen);
			if (next.length) {
				state.seen[layer] = next[next.length - 1].seq;
				freshEvents[layer] = next;
			}
		}
	}
	const ctx = { signals: input.signals, fresh: freshEvents, clock };
	const shown: ReadonlySet<string> = input.shownBlocks ? new Set(input.shownBlocks) : new Set();
	const fired: Fired[] = [];
	const active: ActiveRule[] = [];
	/** Желающие сработать на такте (первый проход): правило, его место, данные события, начало ли это `while`. */
	const wanted: { rule: SceneRuleV1; index: number; priority: number; cooldown: number; source: string | null; eventId: string | null; data: Data | undefined; starts: boolean }[] = [];
	/** Один шаг правила: новую память возвращает, входную память не меняет. */
	const stepRule = (rule: SceneRuleV1, index: number): RuleState => {
		const block = ruleBlock(rule);
		let rs: RuleState = { ...(state.rules[rule.id] ?? fresh()), inside: { ...(state.rules[rule.id]?.inside ?? {}) } };
		if (!rule.enabled || (block !== null && !shown.has(block))) return { ...rs, activeSince: null, prev: false, edgeDone: false, heldSince: null };
		const cooldown = num(rule.cooldownSec) && rule.cooldownSec > 0 ? rule.cooldownSec : 0;
		const holdSec = num(rule.holdSec) && rule.holdSec > 0 ? rule.holdSec : 0;
		const source = 'layer' in rule.when ? rule.when.layer : null;
		const eventId = 'layer' in rule.when && isEvent(rule.when.cond) ? rule.when.signal : null;
		const when = evaluate(rule.when, 'when', rs, ctx);
		// Неготовый источник: условие ложно, правило `while` выходит, фронт и гистерезис сбрасываются.
		if (!when.ready) return { ...rs, prev: false, edgeDone: false, heldSince: null, activeSince: null, inside: {} };
		let ok = when.holds;
		for (const [k, extra] of (rule.and ?? []).entries()) {
			if (!ok) break;
			const e = evaluate(extra, `and${k}`, rs, ctx);
			if (!e.ready) {
				ok = false;
				break;
			}
			ok = ok && e.holds;
		}
		// Хочет сработать: разогрев — здесь; своя пауза и общая — во втором проходе, по приоритету.
		const fire = (data: Data | undefined, starts = false): void => {
			if (warm && rule.mode === 'once') return;
			wanted.push({ rule, index, priority: num(rule.priority) ? rule.priority : 0, cooldown, source, eventId, data, starts });
		};
		// Выдержка: с какого такта условие верно подряд; верно уже `holdSec` — можно срабатывать.
		const held = (holds: boolean): boolean => {
			if (!holds) {
				if (rs.heldSince !== null) rs = { ...rs, heldSince: null };
				return false;
			}
			if (rs.heldSince === null) {
				rs = { ...rs, heldSince: t };
				return holdSec <= EPS;
			}
			return t - rs.heldSince >= holdSec - EPS;
		};
		if (rule.mode === 'once') {
			if (isEvent(rule.when.cond)) {
				// Каждое новое событие — своё срабатывание (в пределах пауз).
				for (const e of when.events) fire(e.data);
				return rs;
			}
			// Фронт с выдержкой: один раз на фронт — в той точке, где условие верно уже `holdSec`.
			const readyAfterHold = held(ok);
			const want = ok && readyAfterHold;
			rs = { ...rs, prev: ok, edgeDone: ok ? rs.edgeDone : false };
			if (want && !rs.edgeDone) {
				rs = { ...rs, edgeDone: true };
				fire(undefined);
			}
			return rs;
		}
		// `while`: активно, пока условие верно (с выдержкой); событие — верно один такт. Вход — срабатывание (второй
		// проход): не прошло паузы — правило не активно и попробует войти на следующем такте.
		const event = isEvent(rule.when.cond);
		const readyAfterHold = event || held(ok);
		const want = ok && readyAfterHold;
		const wasActive = rs.activeSince !== null;
		if (want && !wasActive) {
			fire(when.events.length ? when.events[when.events.length - 1].data : undefined, true);
			return { ...rs, activeSince: null };
		}
		if (!want && wasActive) rs = { ...rs, activeSince: null };
		else if (want && wasActive) active.push({ ruleId: rule.id, index, t, mode: 'while', urgent: rule.urgent === true, priority: num(rule.priority) ? rule.priority : 0, count: rs.count, source, eventId, data: undefined, actions: rule.actions, since: rs.activeSince ?? t });
		return rs;
	};
	rules.forEach((rule, index) => {
		state.rules[rule.id] = stepRule(rule, index);
	});
	// Второй проход: по приоритету (больше раньше), при равенстве — по списку, события правила — по порядку (сортировка
	// устойчивая). Своя пауза — от срабатывания этого же такта тоже (два события подряд при паузе — одно срабатывание).
	wanted.sort((a, b) => b.priority - a.priority || a.index - b.index);
	for (const w of wanted) {
		const { rule } = w;
		const rs = state.rules[rule.id];
		if (rs.lastFiredAt !== null && t - rs.lastFiredAt < w.cooldown - EPS) continue;
		if (!rule.urgent && globalCd > 0 && loud(rule) && state.lastLoudAt !== null && t - state.lastLoudAt < globalCd - EPS) continue;
		const next: RuleState = { ...rs, lastFiredAt: t, count: rs.count + 1, ...(w.starts ? { activeSince: t } : {}) };
		state.rules[rule.id] = next;
		if (!rule.urgent && loud(rule)) state.lastLoudAt = t;
		if (withBanner(rule)) state.lastBannerAt = t;
		const f: Fired = { ruleId: rule.id, index: w.index, t, mode: rule.mode, urgent: rule.urgent === true, priority: w.priority, count: next.count, source: w.source, eventId: w.eventId, data: w.data ? { ...w.data } : undefined, actions: rule.actions };
		fired.push(f);
		if (w.starts) active.push({ ...f, since: t });
	}
	state.rules = { ...state.rules };
	fired.sort((a, b) => b.priority - a.priority || a.index - b.index);
	active.sort((a, b) => b.priority - a.priority || a.index - b.index);
	return { state, fired, active, fresh: freshEvents };
}

/** Ключ длительного действия: вид + цель (слой, элемент). */
export const lastingKey = (a: SceneActionV1): string | null => {
	switch (a.type) {
		case 'character':
		case 'style':
		case 'text':
			return `${a.type}:${a.layer}`;
		case 'visible':
			return `visible:${a.target.layer}${a.target.element ? `#${a.target.element}` : ''}`;
		default:
			return null;
	}
};

/**
 * Длительные действия одного вида на одну цель (состояние персонажа, видимость слоя или элемента, текст, пресет): среди
 * активных правил побеждает правило с большим приоритетом (при равенстве — выше по списку), остальные ждут. Возвращает
 * активные правила с теми действиями, что применяются.
 */
export function winners(active: readonly ActiveRule[]): ActiveRule[] {
	// По приоритету (больше раньше, при равенстве — по списку): чьё правило встретилось первым у цели, тот и владеет ею.
	const sorted = [...active].sort((a, b) => b.priority - a.priority || a.index - b.index);
	const owner = new Map<string, string>();
	for (const r of sorted) for (const a of r.actions) {
		const key = lastingKey(a);
		if (key !== null && !owner.has(key)) owner.set(key, r.ruleId);
	}
	const out: ActiveRule[] = [];
	for (const r of sorted) {
		if (r.actions.every((a) => lastingKey(a) === null)) {
			out.push(r);
			continue;
		}
		const actions = r.actions.filter((a) => lastingKey(a) === null || owner.get(lastingKey(a) as string) === r.ruleId);
		if (actions.length) out.push({ ...r, actions });
	}
	return out;
}
