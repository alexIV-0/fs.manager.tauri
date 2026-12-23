// Плеер персонажа (add-stream-reactions Д8, задача 7.1): чистый модуль — `stepPlayer(state, inputs, t, rand)` без DOM.
// Правила §6 образца — настройками слоя с умолчаниями Д8 (`SCENE_CHARACTER_PLAYER_DEFAULTS`). Решение владельца:
// все реакции — одна карточка, поле = состояние, в поле несколько клипов; клип берётся только из файлов названного
// поля (`clips[state]`), никогда из всей карточки; поле пустое — запасная цепочка (`fallback`), последнее звено —
// базовое состояние. Случайность — генератор с зерном (слой + номер решения): превью, эфир и прогон повторяются.
//
//   1. Клип: не текущий и не прошлый, из «давно не игравшей» половины (`freshHalf`), случайно.
//   2. Пустое поле → запасное по цепочке.
//   3. Срочные (`urgent`) обрывают сразу; шок не перебивает шок (`noSelfInterrupt`); профит и стоп обрывают шок после
//      1 с (`interruptAfter`); «вход» (`cutsAllButReactions`) обрывает всё, кроме реакций; обычные обрывают только
//      спокойные клипы, отыгравшие `minPlayedSec` (0,6 с).
//   4. Не вышло оборвать → слот ожидания (`pendingSec`: срочное 15 с, обычное 8 с; срочное вытесняет обычное); не дождалось —
//      отбрасывается.
//   5. Заряд следующего за `preArmSec` до конца (решение принимается заранее — `next`), склейка за `cutBeforeEndSec`.
//   6. Длительное `bored` → доля клипов скуки (`mix`: шанс, позже — поздний шанс, иначе — другое состояние).
//   7. Редкие состояния из `from` с шансом после промежутка (`rare`).
//   8. «Смотрит в камеру» (клип из `cameraClips`) не чаще раза в `cameraGapSec`, кроме `cameraExempt`.
//   9. Перерыв: раз в ~`everyMin` минут (× 1 ± `jitter`) на `durationSec`: `out` → цикл `loop` → `back`, а было за перерыв
//      крупное событие (`surprise`) — `backSurprised`; только из `onlyWhen`, при открытом рынке, не во время реакции.
//  10. Громкость клипов — выравнивание при загрузке (слой: `gainDb` файла × `volume`).
//  11. Стоящие клипы — растушёвка сверху и снизу (`featherByState` слоя).

import type { SceneCharacterPlayerSettings } from '../../../kit/plugin/contract';

export type Clip = { index: number; duration: number; camera: boolean };
/** Реакция от правила `once`: состояние (ключ поля), срочность (по настройке `urgent`), длительность действия. */
export type Reaction = { state: string; urgent: boolean; sec?: number };

export type Playing = { state: string; index: number; startedAt: number; duration: number; reaction: boolean; until: number | null };

export type AwayState = { phase: 'out' | 'loop' | 'back'; from: number; surprised: boolean };

export type PlayerState = {
	current: Playing | null;
	/** Следующий клип основания, решённый заранее (правило 5). */
	next: { state: string; index: number } | null;
	/** Слот ожидания. */
	pending: (Reaction & { at: number }) | null;
	/** Когда игрался каждый клип состояния (по индексу) — «давно не игравшая» половина. */
	played: Record<string, number[]>;
	lastClip: Record<string, number>;
	cameraAt: number;
	/** Когда последний редкий клип из состояния `from` (правило 7). */
	rareAt: Record<string, number>;
	/** Перерыв: фаза, с какого такта, было ли крупное событие. */
	away: AwayState | null;
	nextAwayAt: number;
	/** Базовое состояние (разрешённое по цепочке) и с какого такта — поздняя скука (правило 6). */
	baseState: string | null;
	baseSince: number;
	/** Нужно показать первый клип новой базы (после допустимого обрыва или конца текущего); дальше действует `mix`. */
	baseEntry: boolean;
	/** Сколько случайных чисел взято — зерно слоя + номер решения. */
	decisions: number;
};

export type PlayerInput = {
	/** Клипы по состояниям (ключам полей карточки): длительность, «смотрит в камеру»; пустого поля нет. */
	clips: Record<string, Clip[]>;
	/** Базовое состояние: правило `while` (через сцены) или `base` слоя. */
	base: string;
	/** Новые реакции с прошлого шага (в порядке прихода). */
	reactions: readonly Reaction[];
	/** За перерыв было событие «удивлённого возвращения». */
	surprise: boolean;
	marketOpen: boolean;
	settings: SceneCharacterPlayerSettings;
};

export type PlayerOut = { state: PlayerState; play: { state: string; index: number } | null; base: string | null; away: boolean };

const EPS = 1e-9;

/** Состояние с клипами по цепочке `fallback`; последнее звено — базовое; и у базового пусто — `null`. */
export function resolveState(state: string, clips: Record<string, Clip[]>, s: SceneCharacterPlayerSettings, base: string): string | null {
	let at = state;
	for (let hop = 0; hop < 32; hop++) {
		if (clips[at]?.some((c) => c.duration > 0)) return at;
		const next = s.fallback[at];
		if (!next || next === at) break;
		at = next;
	}
	return clips[base]?.some((c) => c.duration > 0) ? base : null;
}

/** Назрело ли к такту `t` решение поверх цикла базового состояния: редкий клип (промежуток вышел) или перерыв. */
function decisionDue(st: PlayerState, cur: Playing, s: SceneCharacterPlayerSettings, t: number): boolean {
	const rare = s.rare.find((r) => r.from === cur.state);
	const rareDue = !!rare && t - (st.rareAt[rare.from] ?? -Infinity) >= rare.gapSec - EPS;
	return rareDue || t + s.cutBeforeEndSec >= st.nextAwayAt - EPS;
}

/**
 * Можно ли реакцией `r` оборвать текущий клип (правило 3). Обычная реакция обрывает только спокойный клип (`calm`),
 * отыгравший `minPlayedSec` (ревизия 2026-12-23: прежде — любой не-реакционный, и редкий, и напряжённый); прочие — ждут
 * в слоте. Срочные и «вход» — как раньше.
 */
export function canInterrupt(cur: Playing, r: Reaction, t: number, s: SceneCharacterPlayerSettings): boolean {
	const age = t - cur.startedAt;
	if (!cur.reaction) return r.urgent || s.cutsAllButReactions.includes(r.state) || (s.calm.includes(cur.state) && age >= s.minPlayedSec - EPS);
	if (r.state === cur.state && s.noSelfInterrupt.includes(cur.state)) return false;
	if (r.urgent) {
		const after = s.interruptAfter[r.state];
		return !after || !after.states.includes(cur.state) || age >= after.sec - EPS;
	}
	return false;
}

/** Выбрать клип состояния `state` (правила 1, 8); клипов нет — `null`. `prev` — прошлый клип состояния (не повторять). */
export function pickClip(state: string, clips: Clip[], prev: number | null, st: PlayerState, t: number, s: SceneCharacterPlayerSettings, rand: () => number): Clip | null {
	let candidates = clips.filter((c) => c.duration > 0 && !(clips.length > 1 && c.index === prev));
	const exempt = s.cameraExempt.includes(state);
	if (!exempt && candidates.some((c) => !c.camera) && t - st.cameraAt < s.cameraGapSec - EPS) candidates = candidates.filter((c) => !c.camera);
	if (!candidates.length) return null;
	if (s.pick === 'freshHalf' && candidates.length > 1) {
		// Половина, что дольше не играла: по времени последнего показа (никогда — самое старое).
		const played = st.played[state] ?? [];
		const sorted = [...candidates].sort((a, b) => (played[a.index] ?? -1) - (played[b.index] ?? -1) || a.index - b.index);
		candidates = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
	}
	return candidates[Math.min(candidates.length - 1, Math.floor(rand() * candidates.length))];
}

export const initialState = (t: number, s: SceneCharacterPlayerSettings, base: string | null): PlayerState => ({
	current: null,
	next: null,
	pending: null,
	played: {},
	lastClip: {},
	cameraAt: -Infinity,
	// Редкие клипы — не раньше промежутка от старта (правило 7).
	rareAt: Object.fromEntries(s.rare.map((r) => [r.from, t])),
	away: null,
	nextAwayAt: t + s.away.everyMin * 60,
	baseState: base,
	baseSince: t,
	baseEntry: false,
	decisions: 0,
});

/**
 * Один шаг плеера на такте `t`. `rand(n)` — случайное число решения № `n` (сцена: генератор с зерном «слой + номер
 * решения»), одно и то же зерно — тот же ряд клипов. Возвращает новое состояние (вход не меняется), какой клип начать
 * сейчас (`play`), разрешённое базовое состояние и идёт ли перерыв.
 */
export function stepPlayer(prev: PlayerState | null, input: PlayerInput, t: number, rand: (decision: number) => number): PlayerOut {
	const s = input.settings;
	const { clips } = input;
	const baseResolved = resolveState(input.base, clips, s, input.base);
	let st: PlayerState = prev
		? { ...prev, played: { ...prev.played }, lastClip: { ...prev.lastClip }, rareAt: { ...prev.rareAt } }
		: initialState(t, s, baseResolved);
	let draws = 0;
	const draw = () => rand(st.decisions + draws++);
	let play: { state: string; index: number } | null = null;
	const start = (state: string, index: number, reaction: boolean, sec?: number): boolean => {
		const c = clips[state]?.[index];
		if (!c) return false;
		st.current = { state, index, startedAt: t, duration: c.duration, reaction, until: typeof sec === 'number' && Number.isFinite(sec) && sec > 0 ? t + sec : null };
		(st.played[state] ??= [])[index] = t;
		st.lastClip[state] = index;
		if (c.camera) st.cameraAt = t;
		st.next = null;
		play = { state, index };
		return true;
	};
	/** Начать клип состояния (с выбором); пустое поле — запасная цепочка. */
	const startState = (state: string, reaction: boolean, sec?: number): boolean => {
		const at = resolveState(state, clips, s, input.base);
		if (at === null) return false;
		const clip = pickClip(at, clips[at], st.lastClip[at] ?? null, st, t, s, draw);
		return clip ? start(at, clip.index, reaction, sec) : false;
	};
	// Базовое состояние сменилось (правило `while` / `base` слоя): новую базу нужно показать хотя бы одним клипом.
	// Уже играющий клип этой базы продолжается; реакция доигрывает. Заряженный клип прошлой базы отменяется.
	const baseChanged = prev !== null && baseResolved !== prev.baseState;
	if (baseChanged) {
		st.baseState = baseResolved;
		st.baseSince = t;
		st.baseEntry = baseResolved !== null && (!st.current || st.current.reaction || st.current.state !== baseResolved);
		if (st.next && st.next.state !== baseResolved) st.next = null;
	}
	// За перерыв было крупное событие — возвращается «удивлённым».
	if (st.away && input.surprise) st.away = { ...st.away, surprised: true };
	// Текущий клип: кончился (реакция — и по `sec`); склейка с заряженным — за `cutBeforeEndSec` до конца.
	if (st.current) {
		const cur = st.current;
		const over = t >= cur.startedAt + cur.duration - EPS || (cur.until !== null && t >= cur.until - EPS);
		if (over) st.current = null;
		else if (!cur.reaction && st.next && !st.pending && !st.baseEntry && t >= cur.startedAt + cur.duration - s.cutBeforeEndSec - EPS && !decisionDue(st, cur, s, t)) start(st.next.state, st.next.index, false);
	}
	// Как обычную реакцию (Д8, правило 3), новую базу включаем поверх спокойного клипа только после `minPlayedSec`;
	// раньше — в его конце. Неспокойный клип и реакцию смена базы не обрывает.
	if (baseChanged && st.baseEntry && st.current && !st.current.reaction && !st.away && s.calm.includes(st.current.state) && t - st.current.startedAt >= s.minPlayedSec - EPS) st.current = null;
	// Новые реакции: сразу, если можно оборвать, иначе — в слот ожидания. Перерыв — реакций нет (персонажа нет на месте).
	for (const r of input.reactions) {
		if (st.away) continue;
		const reaction: Reaction = { state: r.state, urgent: s.urgent.includes(r.state), sec: r.sec };
		if (!st.current || canInterrupt(st.current, reaction, t, s)) {
			if (startState(r.state, true, r.sec)) st.pending = null;
			continue;
		}
		if (st.pending && st.pending.urgent && !reaction.urgent) continue;
		st.pending = { ...reaction, at: t };
	}
	// Слот ожидания: освободилось — играть, пока не истекло (правило 4).
	if (!st.current && st.pending) {
		const p = st.pending;
		st.pending = null;
		if (t - p.at < (p.urgent ? s.pendingSec.urgent : s.pendingSec.normal) - EPS) startState(p.state, true, p.sec);
	}
	// Нечего играть: перерыв (правило 9) или обычная жизнь (правила 6, 7).
	if (!st.current) {
		if (st.away) {
			const a = st.away;
			if (a.phase === 'out') st.away = { ...a, phase: 'loop' };
			else if (a.phase === 'loop' && t - a.from >= s.away.durationSec - EPS) st.away = { ...a, phase: 'back' };
			else if (a.phase === 'back') st.away = null;
			const awayNow = st.away;
			const phase = awayNow?.phase;
			if (phase && !startState(phase === 'loop' ? s.away.loop : phase === 'out' ? s.away.out : awayNow.surprised ? s.away.backSurprised : s.away.back, false)) st.away = null;
		}
		if (!st.current && !st.away) {
			let state = baseResolved;
			if (state !== null) {
				// Первый клип новой базы обязателен: иначе `mix` мог сразу вернуть прежнее состояние и визуально
				// перезапустить его клип. Со следующих клипов снова действуют скука, редкие и перерыв.
				if (!st.baseEntry) {
					const mix = s.mix[state];
					if (mix) state = draw() < (t - st.baseSince >= mix.lateSec - EPS ? mix.lateChance : mix.chance) ? state : mix.otherwise;
					const rare = s.rare.find((r) => r.from === state);
					if (rare && t - (st.rareAt[rare.from] ?? -Infinity) >= rare.gapSec - EPS && draw() < rare.chance) {
						st.rareAt[rare.from] = t;
						startState(rare.state, false);
					}
					// Перерыв: из `onlyWhen`, при открытом рынке, не во время реакции (здесь её и нет).
					if (!st.current && t >= st.nextAwayAt - EPS && s.away.onlyWhen.includes(state) && input.marketOpen) {
						st.away = { phase: 'out', from: t, surprised: false };
						st.nextAwayAt = t + s.away.everyMin * 60 * (1 + s.away.jitter * (2 * draw() - 1));
						startState(s.away.out, false);
					}
				}
				if (!st.current && !st.away && startState(state, false)) st.baseEntry = false;
			}
		}
	}
	// Заряд следующего (правило 5): спокойный клип, до конца `preArmSec` — решение заранее.
	// Заряд решает только выбор клипа того же состояния; решения «что играть дальше» (скука, редкие, перерыв) — в конце
	// клипа, как обычно (тогда без заряда — со сменой файла в момент решения).
	// Заряд — циклу клипов базового состояния (состояние со «смешением» — без заряда: решение в конце клипа). Если к концу
	// клипа назрело другое решение (редкий клип, перерыв), заряженный клип не режет — клип кончается сам, решение внизу.
	const cur0 = st.current;
	const planned = !!cur0 && !cur0.reaction && cur0.state === baseResolved && !st.away && !st.baseEntry && !st.next && cur0.duration > s.preArmSec && t >= cur0.startedAt + cur0.duration - s.preArmSec - EPS && !s.mix[cur0.state];
	if (cur0 && planned) {
		const clip = pickClip(cur0.state, clips[cur0.state], st.lastClip[cur0.state] ?? null, st, t, s, draw);
		if (clip) st.next = { state: cur0.state, index: clip.index };
	}
	st.decisions += draws;
	return { state: st, play, base: baseResolved, away: st.away !== null };
}
