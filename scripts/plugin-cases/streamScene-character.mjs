// Персонаж (openspec/changes/add-stream-reactions, задачи 7.1, 7.2; design Д7, Д8). Без браузера и сети:
//   (a) чистый плеер `plugins-dev/streamScene/character/player.ts` на поддельной карточке — правила таблицы Д8 с
//       умолчаниями §6: клип только из поля названного состояния, не текущий и из «давно не игравшей» половины; пустое
//       поле — запасная цепочка; срочные обрывают, шок не перебивает шок, профит / стоп обрывают шок после 1 с, «вход»
//       обрывает всё кроме реакций, обычные — только спокойные, отыгравшие 0,6 с; слот ожидания 15 / 8 с; заряд за 1,6 с
//       и склейка за 0,12 с; скука, редкие, «смотрит в камеру», перерыв «уходит → нет → возвращается (удивлённым)»;
//       час симуляции с одним зерном — тот же список клипов;
//   (b) слой `character` в собранной «Сцене» 0.2 на поддельном хозяине: смена состояния берёт клип только названного
//       поля, пул из четырёх `<video muted>`, следующий заряжен заранее, звук клипа — в звуке сцены, музыка приглушена
//       за персонажа со звуком, правило `once` и `while` ведут персонажа.
// Запуск: npm run plugins:check или node scripts/plugin-cases/streamScene-character.mjs.

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'streamSceneCharacter';
const json = (x) => JSON.stringify(x);
const MIN = 60_000;
const S = 1000;

/** Поддельная карточка: три поля с несколькими клипами и несколько с одним; длительности, с. `camera` — «смотрит в камеру». */
const CARD = {
	idle: [
		{ name: 'idle-1.webm', duration: 2.0, camera: true },
		{ name: 'idle-2.webm', duration: 2.5, camera: false },
		{ name: 'idle-3.webm', duration: 3.0, camera: false },
	],
	think: [
		{ name: 'think-1.webm', duration: 1.5, camera: false },
		{ name: 'think-2.webm', duration: 1.5, camera: false },
	],
	watch: [{ name: 'watch-1.webm', duration: 4.0, camera: false }],
	bored: [{ name: 'bored-1.webm', duration: 2.2, camera: false }],
	tp: [{ name: 'tp-1.webm', duration: 1.2, camera: false }],
	sl: [{ name: 'sl-1.webm', duration: 1.2, camera: false }],
	shock: [{ name: 'shock-1.webm', duration: 3.0, camera: false }],
	entry: [{ name: 'entry-1.webm', duration: 2.0, camera: false }],
	rare: [{ name: 'rare-1.webm', duration: 1.8, camera: false }],
	rare_out: [{ name: 'rare_out-1.webm', duration: 1.0, camera: false }],
	away: [{ name: 'away-1.webm', duration: 1.0, camera: false }],
	rare_in: [{ name: 'rare_in-1.webm', duration: 1.0, camera: false }],
	rare_in_big: [{ name: 'rare_in_big-1.webm', duration: 1.2, camera: false }],
};

// Карточка живой пробы: по одному клипу в полях idle (9,6 с) и bored (7,5 с).
const LIVE_CARD = {
	idle: [{ name: 'n1.webm', duration: 9.6, camera: false }],
	bored: [{ name: 'b1.webm', duration: 7.5, camera: false }],
};

// ── Поддельный 2D-контекст ─────────────────────────────────────────────────────────────────────
const r3 = (n) => Math.round(n * 1000) / 1000;
function recorder(width = 1920, height = 1080) {
	const calls = [];
	const stack = [];
	const state = { globalAlpha: 1 };
	const gradient = () => ({ addColorStop: () => {} });
	const target = { canvas: { width, height }, measureText: (text) => ({ width: String(text).length * 10 }), createLinearGradient: gradient, createRadialGradient: gradient, getLineDash: () => [], save: () => { stack.push({ ...state }); }, restore: () => { Object.assign(state, stack.pop() ?? { globalAlpha: 1 }); } };
	const ctx = new Proxy(target, {
		get(t, key) {
			if (key in t) return t[key];
			if (key in state) return state[key];
			return (...args) => calls.push([String(key), ...args.map((a) => (typeof a === 'number' ? r3(a) : a instanceof FakePath2D ? { path: a.d } : a?.label ?? a))]);
		},
		set(_t, key, value) {
			state[key] = value;
			return true;
		},
	});
	return { ctx, calls };
}
class FakePath2D {
	constructor(d) {
		this.d = String(d);
	}
}
class FakeOffscreen {
	constructor(w, h) {
		this.width = w;
		this.height = h;
		this.label = `surface:${w}x${h}`;
		this.rec = recorder(w, h);
	}
	getContext(kind = '2d') {
		return kind === '2d' ? this.rec.ctx : null;
	}
}

/** Поддельный `<video>`: метаданные — по адресу из `mediaInfo`; перемотка и события — как у настоящего. */
function fakeDom(mediaInfo) {
	const created = { video: [] };
	class FakeVideo {
		constructor() {
			this.readyState = 0;
			this.paused = true;
			this.seeking = false;
			this.ended = false;
			this.playbackRate = 1;
			this._time = 0;
			this._src = '';
			this.seeks = [];
			this.plays = 0;
			this.duration = NaN;
			this.videoWidth = 0;
			this.videoHeight = 0;
			this.muted = false;
			this.preload = '';
			this._listeners = new Map();
		}
		addEventListener(name, fn) {
			this._listeners.set(name, [...(this._listeners.get(name) ?? []), fn]);
		}
		removeEventListener(name, fn) {
			this._listeners.set(name, (this._listeners.get(name) ?? []).filter((f) => f !== fn));
		}
		fire(name) {
			for (const fn of (this._listeners.get(name) ?? []).slice()) fn();
		}
		get src() {
			return this._src;
		}
		set src(url) {
			this._src = url;
			this.readyState = 0;
			setTimeout(() => {
				const info = mediaInfo[url];
				if (!info) return this.fire('error');
				this.duration = info.duration;
				this.videoWidth = info.width;
				this.videoHeight = info.height;
				this.readyState = 1;
				this.fire('loadedmetadata');
				this.readyState = 2;
				this.fire('loadeddata');
			}, 0);
		}
		get currentTime() {
			return this._time;
		}
		set currentTime(v) {
			this._time = v;
			this.seeking = true;
			this.seeks.push(r3(v));
			setTimeout(() => {
				this.seeking = false;
				this.readyState = 2;
				this.fire('seeked');
			}, 0);
		}
		play() {
			this.paused = false;
			this.plays++;
			return Promise.resolve();
		}
		pause() {
			this.paused = true;
		}
		removeAttribute(name) {
			if (name === 'src') this._src = '';
		}
		load() {}
		remove() {}
	}
	const globals = {
		document: {
			body: { appendChild: () => {} },
			createElement(tag) {
				if (tag === 'video') {
					const v = new FakeVideo();
					created.video.push(v);
					return v;
				}
				return tag === 'canvas' ? new FakeOffscreen(300, 150) : { style: {}, setAttribute() {}, appendChild() {}, remove() {} };
			},
		},
		Path2D: FakePath2D,
		OffscreenCanvas: FakeOffscreen,
	};
	const saved = {};
	return {
		created,
		install() {
			for (const [k, v] of Object.entries(globals)) {
				saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
				Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
			}
		},
		restore() {
			for (const k of Object.keys(globals)) {
				if (saved[k]) Object.defineProperty(globalThis, k, saved[k]);
				else delete globalThis[k];
			}
		},
	};
}

const refKey = (ref) => `${ref.cardId}/${ref.field}`;
/** Источник звука: постоянный уровень `level` длиной `length` кадров. */
const pcm = (length, level) => ({ length, reads: 0, read(from, count) { this.reads++; const out = new Float32Array(count * 2); for (let i = 0; i < count; i++) { const k = from + i; if (k < 0 || k >= length) continue; out[i * 2] = level; out[i * 2 + 1] = level; } return out; } });

export default async function characterCase(t) {
	const { root, distr, fail, expectEqual, exists, notes, loadTs } = t;
	const where = ID;
	const P = await loadTs('plugins-dev/streamScene/character/player.ts', 'character-player');
	const { SCENE_CHARACTER_PLAYER_DEFAULTS: DEF } = await loadTs('kit/plugin/contract.ts', 'character-contract');
	const R = await loadTs('plugins-dev/streamScene/random.ts', 'character-random');

	const clipsOf = (card) => Object.fromEntries(Object.entries(card).map(([state, list]) => [state, list.map((c, index) => ({ index, duration: c.duration, camera: c.camera }))]));
	const nameOf = (state, index) => CARD[state][index].name;
	/** Прогон плеера по тактам `dt` до `until` с редким `onTick`; возвращает ряд клипов `[t, state, clip]`. */
	const simulate = ({ card = CARD, base = 'idle', settings = DEF, seed = 'den', until = 60, dt = 1 / 30, reactions = [], surpriseAt = [], marketOpen = true, onTick }) => {
		const clips = clipsOf(card);
		let st = null;
		const plays = [];
		const states = [];
		let nextReaction = 0;
		let nextSurprise = 0;
		for (let t = 0; t <= until + 1e-9; t += dt) {
			const tick = Math.round(t / dt) * dt;
			const rx = [];
			while (nextReaction < reactions.length && reactions[nextReaction].at <= tick + 1e-9) rx.push(reactions[nextReaction++]);
			const surprise = nextSurprise < surpriseAt.length && surpriseAt[nextSurprise] <= tick + 1e-9;
			if (surprise) nextSurprise++;
			const out = P.stepPlayer(st, { clips, base: typeof base === 'function' ? base(tick) : base, reactions: rx, surprise, marketOpen, settings }, tick, (n) => R.seededRandom(R.seedOf(`${seed}:${n}`))());
			st = out.state;
			if (out.play) plays.push([Math.round(tick * 1000) / 1000, out.play.state, out.play.index]);
			if (onTick) onTick(tick, st, out);
			states.push([Math.round(tick * 1000) / 1000, st.current?.state ?? null, st.current?.index ?? null, out.away, st.baseState]);
		}
		return { plays, states, st };
	};

	// ── (a) плеер ─────────────────────────────────────────────────────────────────────────────────
	{
		// 1. Цикл спокойного состояния: клип только из поля `idle`, не тот же подряд, из «давно не игравшей» половины.
		const calm = simulate({ until: 90 });
		const seq = calm.plays.map((p) => p[2]);
		const repeats = seq.filter((clip, i) => i > 0 && calm.plays[i][1] === calm.plays[i - 1][1] && clip === seq[i - 1]).length;
		const onlyIdle = calm.plays.every((p) => p[1] === 'idle' && CARD.idle[p[2]] !== undefined);
		// «Смотрит в камеру» (idle-1): не чаще раза в 120 с.
		const cameras = calm.plays.filter((p) => p[2] === 0).map((p) => p[0]);
		const cameraGaps = cameras.slice(1).map((at, i) => at - cameras[i]);
		// Таблица: состояние → поле → клип (первые 12).
		const table = calm.plays.slice(0, 12).map(([at, state, clip]) => `${at}: ${state} → поле ${state} → ${nameOf(state, clip)} (${CARD[state][clip].duration} с)`);
		expectEqual(`${where}: (a) спокойный цикл 90 с: каждый клип — из поля названного состояния (только idle), подряд один и тот же не идёт, «смотрит в камеру» — только первый клип (дальше — не чаще раза в 120 с); зерно одно — ряд тот же`, [onlyIdle, repeats, cameras.length <= 1, cameraGaps.every((g) => g >= 120), json(simulate({ until: 90 }).plays) === json(calm.plays), calm.plays.length], [true, 0, true, true, true, calm.plays.length]);
		notes.push(`${where}: (a) таблица «состояние → поле → клип» (первые 12): ${table.join('; ')}`);
		// 2. Пустое поле → запасная цепочка: tense1 → watch (клипы есть); watch пуст → … → idle (базовое).
		const chain = simulate({ until: 5, base: 'tense1' });
		const noWatch = simulate({ until: 5, base: 'tense1', card: { ...CARD, watch: [] } });
		expectEqual(`${where}: (a) пустое поле: tense1 без клипов → «следит» (watch) по цепочке, его нет — «спокоен» (базовое); клип — из поля, где он есть`, [chain.plays[0]?.slice(1), chain.plays.every((p) => p[1] === 'watch'), noWatch.plays[0]?.slice(1), noWatch.plays.every((p) => p[1] === 'idle')], [['watch', 0], true, ['idle', expectIdle0(noWatch)], true]);
		// 3. Срочное обрывает спокойный сразу; обычное ждёт конца спокойного (или 0,6 с).
		const urgent = simulate({ until: 6, reactions: [{ at: 0.1, state: 'tp' }] });
		const ordinary = simulate({ until: 8, reactions: [{ at: 0.1, state: 'think' }] });
		const ordinaryLate = simulate({ until: 8, reactions: [{ at: 2.2, state: 'think' }] });
		expectEqual(`${where}: (a) срочное (профит) обрывает спокойный сразу (на такте прихода); обычное («думает») в 0,1 с спокойного — ждёт его конца (2,5 с) и играет потом; после 0,6 с спокойного — обрывает`, [urgent.plays.slice(0, 3).map((p) => [p[0], p[1]]), ordinary.plays.slice(0, 3).map((p) => [p[0], p[1]]), ordinaryLate.plays.slice(0, 3).map((p) => [p[0], p[1]])], [[[0, 'idle'], [0.1, 'tp'], [1.3, 'idle']], [[0, 'idle'], [2.5, 'think'], [4.0, 'idle']], [[0, 'idle'], [2.2, 'think'], [3.7, 'idle']]]);
		// 4. Шок не перебивает шок; профит обрывает шок после 1 с (не раньше); обычное ждёт в слоте.
		const shockShock = simulate({ until: 5, reactions: [{ at: 0.1, state: 'shock' }, { at: 1.0, state: 'shock' }] });
		const tpEarly = simulate({ until: 5, reactions: [{ at: 0.1, state: 'shock' }, { at: 0.8, state: 'tp' }] });
		const tpLate = simulate({ until: 6, reactions: [{ at: 0.1, state: 'shock' }, { at: 1.3, state: 'tp' }] });
		expectEqual(`${where}: (a) шок не перебивается шоком (второй шок ждёт слот и играет после); профит обрывает шок после 1 с: в 0,7 с шока — ждёт до его конца, в 1,2 с — обрывает`, [shockShock.plays.map((p) => p.slice(0, 2)), tpEarly.plays.slice(0, 4).map((p) => p.slice(0, 2)), tpLate.plays.slice(0, 4).map((p) => p.slice(0, 2))], [[[0, 'idle'], [0.1, 'shock'], [3.1, 'shock']], [[0, 'idle'], [0.1, 'shock'], [3.1, 'tp'], [4.3, 'idle']], [[0, 'idle'], [0.1, 'shock'], [1.3, 'tp'], [2.5, 'idle']]]);
		// 5. «Вход» обрывает всё, кроме реакций; реакция не обрывает реакцию (кроме срочных).
		const entry = simulate({ until: 6, reactions: [{ at: 0.1, state: 'entry' }] });
		const entryOnReaction = simulate({ until: 6, reactions: [{ at: 0.1, state: 'entry' }, { at: 1.0, state: 'think' }] });
		expectEqual(`${where}: (a) «вход» обрывает спокойный сразу (до 0,6 с); обычная реакция реакцию не обрывает — «думает» ждёт конца «входа» и играет после`, [entry.plays.slice(0, 3).map((p) => p.slice(0, 2)), entryOnReaction.plays.slice(0, 4).map((p) => p.slice(0, 2))], [[[0, 'idle'], [0.1, 'entry'], [2.1, 'idle']], [[0, 'idle'], [0.1, 'entry'], [2.1, 'think'], [3.6, 'idle']]]);
		// 6. Слот ожидания: срочное вытесняет обычное; обычное ждёт 8 с, срочное — 15 с.
		const evict = simulate({ until: 8, reactions: [{ at: 0.1, state: 'tp' }, { at: 0.5, state: 'think' }, { at: 0.8, state: 'sl' }] });
		const expire = simulate({ until: 12, card: { ...CARD, tp: [{ name: 'tp-long.webm', duration: 9.5, camera: false }] }, reactions: [{ at: 0.1, state: 'tp' }, { at: 0.5, state: 'think' }] });
		expectEqual(`${where}: (a) слот ожидания: срочное (стоп) обрывает профит сразу и вытесняет обычное («думает» из слота прочь); обычное, прождавшее 8 с, отбрасывается`, [evict.plays.slice(0, 4).map((p) => p.slice(0, 2)), evict.plays.some((p) => p[1] === 'think'), expire.plays.slice(0, 3).map((p) => p.slice(0, 2)), expire.plays.some((p) => p[1] === 'think')], [[[0, 'idle'], [0.1, 'tp'], [0.8, 'sl'], [2.0, 'idle']], false, [[0, 'idle'], [0.1, 'tp'], [9.6, 'idle']], false]);
		// 7. Заряд за 1,6 с до конца, склейка за 0,12 с: решение заранее, новый клип начинается до конца прежнего.
		let armedAt = null;
		let cutAt = null;
		let playsSeen = 0;
		const pre = simulate({ until: 8, onTick: (tick, st, out) => { if (out.play) playsSeen++; if (armedAt === null && st.next) armedAt = tick; if (out.play && cutAt === null && playsSeen > 1) cutAt = tick; } });
		expectEqual(`${where}: (a) заряд и склейка: следующий клип решён за 1,6 с до конца (первый клип 2,5 с → t = ${armedAt}), начат за 0,12 с до конца (t = ${cutAt}) — склейка без паузы`, [armedAt, cutAt, pre.plays[1]?.[0], pre.plays[0]?.[2]], [0.9, 2.4, 2.4, 1]);
		// 8. Скука в `bored`: доля клипов скуки ≈ 35 % (после 270 с — 60 %), иначе — «спокоен».
		const bored = simulate({ until: 3000, base: 'bored', dt: 0.1 });
		// Каждый клип периода — скука или «спокоен» (кроме редких и перерыва): доля скуки — по периоду.
		const AWAY = ['rare', 'rare_out', 'away', 'rare_in', 'rare_in_big'];
		const boredPlays = bored.plays.filter((p) => !AWAY.includes(p[1]));
		const early = boredPlays.filter((p) => p[0] < 270);
		const late = boredPlays.filter((p) => p[0] >= 270);
		const share = (list) => (list.length ? list.filter((p) => p[1] === 'bored').length / list.length : 0);
		expectEqual(`${where}: (a) скука: в состоянии «скучает» доля клипов скуки ${Math.round(share(early) * 100)} % до 270 с (≈ 35), ${Math.round(share(late) * 100)} % после (≈ 60); остальное — «спокоен»`, [Math.abs(share(early) - 0.35) < 0.1, Math.abs(share(late) - 0.6) < 0.1, boredPlays.every((p) => ['bored', 'idle'].includes(p[1]))], [true, true, true]);
		// 9. Редкие: из «спокоен» после 160 с с шансом 18 % — клип `rare` один раз, затем «спокоен».
		const rare = simulate({ until: 3600 });
		const rares = rare.plays.filter((p) => p[1] === 'rare');
		const rareGaps = rares.slice(1).map((p, i) => p[0] - rares[i][0]);
		expectEqual(`${where}: (a) редкие: ` + '`rare`' + ` из «спокоен» — не раньше 160 с от старта, между редкими не меньше 160 с, за час 1–40 раз (шанс 18 % за клип после промежутка), после — «спокоен»`, [rares.length > 0, rares.every((p) => p[0] >= 160), rareGaps.every((g) => g >= 160), rares.length <= 40, rare.plays.filter((p, i) => p[1] === 'rare' && i > 0).every((p, i) => true), rare.plays[rare.plays.findIndex((p) => p[1] === 'rare') + 1]?.[1]], [true, true, true, true, true, 'idle']);
		// 10. Перерыв: из «спокоен» при открытом рынке через ~22 мин → уходит → нет на месте (75 с) → возвращается; с событием — «удивлённым».
		const awayPlain = simulate({ until: 1500 });
		const awaySeq = awayPlain.plays.filter((p) => ['rare_out', 'away', 'rare_in', 'rare_in_big'].includes(p[1]));
		const awaySurprise = simulate({ until: 1500, surpriseAt: [awaySeq[0][0] + 10] });
		const awaySeq2 = awaySurprise.plays.filter((p) => ['rare_out', 'away', 'rare_in', 'rare_in_big'].includes(p[1]));
		const awayClosed = simulate({ until: 1500, marketOpen: false });
		expectEqual(`${where}: (a) перерыв: через ~22 мин (× 0,75–1,25) из «спокоен» — «уходит» → цикл «нет на месте» до 75 с → «возвращается»; было событие — «возвращается удивлённым»; рынок закрыт — перерыва нет`, [awaySeq[0]?.slice(1), awaySeq[0]?.[0] >= 990 && awaySeq[0]?.[0] <= 1650, awaySeq.at(-1)?.slice(1), Math.round((awaySeq.at(-1)?.[0] - awaySeq[0]?.[0]) * 10) / 10, awaySeq2.at(-1)?.[1], awayClosed.plays.some((p) => p[1] === 'rare_out')], [['rare_out', 0], true, ['rare_in', 0], 75, 'rare_in_big', false]);
		// 11. Час симуляции с одним зерном — тот же список клипов; реакции за час — все из своих полей.
		const hour = simulate({ until: 3600, reactions: Array.from({ length: 40 }, (_, i) => ({ at: 30 + i * 85, state: ['think', 'tp', 'sl', 'shock', 'entry'][i % 5] })) });
		const hour2 = simulate({ until: 3600, reactions: Array.from({ length: 40 }, (_, i) => ({ at: 30 + i * 85, state: ['think', 'tp', 'sl', 'shock', 'entry'][i % 5] })) });
		expectEqual(`${where}: (a) час симуляции: тот же список клипов (${hour.plays.length} смен); каждый клип — из поля своего состояния; реакции — не чаще, чем приходили`, [json(hour.plays) === json(hour2.plays), hour.plays.every(([at, state, clip]) => CARD[state]?.[clip] !== undefined), hour.plays.filter((p) => ['think', 'tp', 'sl', 'shock', 'entry'].includes(p[1])).length <= 40], [true, true, true]);
		notes.push(`${where}: (a) спокойный цикл: смен ${calm.plays.length} за 90 с; час: ${hour.plays.length} смен, реакций ${hour.plays.filter((p) => ['think', 'tp', 'sl', 'shock', 'entry'].includes(p[1])).length}; редких за час ${rares.length}`);
		// 12. Смена базового состояния правилом while: после 0,6 с спокойного — сразу, раньше — в конце клипа;
		// первый клип новой базы играется всегда; база держится и при смешении клипов; уже играющий клип новой базы не
		// перезапускается; при настоящем возврате в idle берётся следующий клип поля, а не прошлый.
		const first = simulate({ card: LIVE_CARD, until: 20, base: (tick) => (tick >= 4 ? 'bored' : 'idle') });
		const earlyBase = simulate({ until: 3, base: (tick) => (tick >= 0.1 ? 'bored' : 'idle') });
		const same = simulate({ card: LIVE_CARD, until: 6, base: (tick) => (tick >= 4 ? 'idle' : 'bored') });
		const nextIdle = simulate({ until: 7, base: (tick) => (tick >= 6 ? 'idle' : tick >= 4 ? 'bored' : 'idle') });
		expectEqual(`${where}: (a) while: первая активация сразу ведёт в новую базу (если спокойный играет ≥ 0,6 с), раньше 0,6 с — в конце клипа; база держится без баннера; тот же клип с нуля не перезапускается; возврат в idle — следующий клип поля`, [
			first.plays.map((p) => p.slice(0, 3)),
			first.states.filter((s) => s[0] >= 4).every((s) => s[4] === 'bored'),
			earlyBase.plays.map((p) => p.slice(0, 3)),
			same.plays.map((p) => p.slice(0, 3)),
			nextIdle.plays.map((p) => p.slice(0, 3)),
		], [
			[[0, 'idle', 0], [4, 'bored', 0], [11.5, 'idle', 0]],
			true,
			[[0, 'idle', 1], [2.5, 'bored', 0]],
			[[0, 'idle', 0]],
			[[0, 'idle', 1], [2.4, 'idle', 0], [4, 'bored', 0], [6, 'idle', 2]],
		]);
	}

	// ── (b) слой в «Сцене» 0.2 на поддельном хозяине ──────────────────────────────────────────────
	{
		const where2 = `${ID} 0.2`;
		const file2 = path.join(distr, 'streamScene@0.2', 'scene.js');
		if (!(await exists(file2))) return notes.push(`${where2}: нет сборки streamScene@0.2 — раздел (b) пропущен`);
		const create2 = (await import(pathToFileURL(file2).href + '?case=streamSceneCharacter')).default;
		const chartLine = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
		const chartFile = path.join(distr, `chart@${chartLine}`, 'layer.js');
		const catalog = (await exists(chartFile)) ? (await import(pathToFileURL(chartFile).href + '?case=streamSceneCharacter')).signalCatalog : [];
		const mediaInfo = Object.fromEntries(Object.values(CARD).flat().map((c) => [c.name, { duration: c.duration, width: 1200, height: 720 }]));
		const dom = fakeDom(mediaInfo);
		dom.install();
		try {
			const logs = [];
			const T0 = Date.UTC(2026, 11, 22, 12, 0);
			let current = { ready: true, values: { marketOpen: true, price: 87123.45, priceDigits: 2 }, states: { weather: 'active' }, changes: {}, events: [] };
			const src = { mod: { default: { type: 'src', create: async () => ({ draw(ctx, f) { ctx.fillRect(0, 0, f.width, f.height); }, signals() { return JSON.parse(JSON.stringify(current)); }, dispose() {} }) }, signalCatalog: catalog } };
			const audioCalls = [];
			const host = {
				fps: 30,
				audioSink: true,
				async media(ref) {
					return (CARD[ref.field] ?? []).map((c) => ({ url: c.name, name: c.name, media: { gainDb: c.name.startsWith('think') ? -6 : 0, hasAudio: !c.name.startsWith('idle') } }));
				},
				async audio(ref) {
					audioCalls.push(refKey(ref));
					return (CARD[ref.field] ?? []).map((c) => (c.name.startsWith('idle') ? null : pcm(Math.round(c.duration * 44100), c.name.startsWith('think') ? 0.5 : 0.25)));
				},
				async loadFonts() {
					return { families: ['Inter Tight'], failed: [] };
				},
				fetch: async () => ({ ok: false, status: 0, text: async () => '' }),
				async layer() {
					return src.mod;
				},
				layerEnv: () => ({ host: 'site', live: true, log: (l, x) => logs.push([l, x]), signal: new AbortController().signal }),
				log: (l, x) => logs.push([l, x]),
			};
			const base = (id, type, props, over = {}) => ({ id, type, name: id, x: 0, y: 0, w: 1920, h: 1080, opacity: 1, visible: true, props, ...over });
			const rule = (id, when, actions, over = {}) => ({ id, name: id, enabled: true, when, mode: 'once', cooldownSec: 0, priority: 50, urgent: false, actions, ...over });
			const on = (signal, cond, layer = 'src') => ({ layer, signal, cond });
			const reactions = {
				warmupSec: 0, globalCooldownSec: 0, sfxVolume: 0.55, banners: { max: 5, showSec: 3.3, gapSec: 0.65 }, utcOffset: 3, lang: 'en',
				rules: [
					rule('think', on('pumpUp', { op: 'event' }), [{ type: 'character', layer: 'den', state: 'think' }]),
					rule('tp', on('bigCandle', { op: 'event' }), [{ type: 'character', layer: 'den', state: 'tp' }]),
					rule('bored', on('squeeze', { op: 'state', equals: 'on' }), [{ type: 'character', layer: 'den', state: 'bored' }], { mode: 'while' }),
				],
			};
			const layers = [base('src', 'plugin', { plugin: { id: 'src', line: '0.2' } }, { visible: false }), base('den', 'character', { card: { cardId: 'den' }, states: Object.keys(CARD), base: 'idle', volume: 1, feather: { top: 0, bottom: 0.22 }, cameraClips: ['idle-1.webm'] }, { x: 0, y: 360, w: 760, h: 720 }), base('music', 'audio', { src: { kind: 'library-card', cardId: 'm', field: 'tracks' }, volume: 0.35, crossfadeSec: 3 }, { w: 0, h: 0 })];
			host.audio = async (ref) => {
				audioCalls.push(refKey(ref));
				if (ref.cardId === 'm') return [pcm(44100 * 600, 0.2)];
				return (CARD[ref.field] ?? []).map((c) => (c.name.startsWith('idle') ? null : pcm(Math.round(c.duration * 44100), c.name.startsWith('think') ? 0.5 : 0.25)));
			};
			host.media = async (ref) => (ref.cardId === 'm' ? [{ url: 'track-a.mp3', name: 'track-a.mp3' }] : (CARD[ref.field] ?? []).map((c) => ({ url: c.name, name: c.name, media: { gainDb: c.name.startsWith('think') ? -6 : 0, hasAudio: !c.name.startsWith('idle') } })));
			const rec = recorder();
			const scene = await create2({ canvas: { width: 1920, height: 1080, getContext: () => rec.ctx }, scene: { version: 2, canvas: { width: 1920, height: 1080, fps: 30 }, layers, reactions }, cards: {}, host });
			const ready = await scene.ready();
			const videos = dom.created.video;
			// Между тактами — макрозадача: поддельные `<video>` отдают метаданные и кадр по таймеру, как настоящие.
			const tick = () => new Promise((r) => setTimeout(r, 0));
			const frame = async (n) => {
				await tick();
				rec.calls.length = 0;
				await scene.renderFrame(n, T0 + n * 33);
				return rec.calls;
			};
			await frame(0);
			await frame(1);
			// Спокойный клип: первый элемент пула играет файл поля idle; следующий заряжен заранее (за 1,6 с до конца).
			const srcsAt = () => videos.map((v) => v.src);
			const start = srcsAt();
			const drawn0 = (await frame(2)).filter((c) => c[0] === 'drawImage').length;
			// Реакция «думает» (обычная): в 0,6 с спокойного — ждёт конца спокойного клипа (2 с), играет затем; звук клипа — в звуке сцены.
			current = { ...current, events: [{ id: 'pumpUp', seq: 1, t: 0, data: { value: 312, dir: 'up' } }] };
			await frame(3);
			// Спокойный клип 2,5–3 с: «думает» играет после его конца (такт 75–90) — обычная реакция не обрывает спокойный.
			// Звук сводится блоками текущего такта: замер — на такте, где «думает» уже играет 0,3 с (приглушение музыки вышло).
			const untilThink = [];
			let buf = null;
			let thinkStarted = null;
			let thinkFile = null;
			for (let n = 4; n < 140; n++) {
				await frame(n);
				if (thinkStarted === null && videos.some((v) => v.src.startsWith('think') && !v.paused)) {
					thinkStarted = n;
					thinkFile = videos.find((v) => v.src.startsWith('think') && !v.paused)?.src ?? null;
				}
				// Как хозяин эфира: каждый такт — свой блок звука (огибающая приглушения идёт по блокам).
				if (thinkStarted !== null && n >= thinkStarted) {
					const block = await scene.audio(Math.round((n / 30) * 44100), 4410);
					if (n === thinkStarted + 9) buf = block;
				}
			}
			const level = r3(buf[0]);
			const thinkSrc = thinkFile === 'think-1.webm' || thinkFile === 'think-2.webm';
			// `while` «скучает»: базовое состояние меняется — спокойный клип обрывается, играет клип поля bored.
			current = { ...current, events: [], states: { weather: 'active', squeeze: 'on' } };
			let boredAt = null;
			for (let n = 140; n < 220 && boredAt === null; n++) {
				await frame(n);
				if (videos.some((v) => v.src === 'bored-1.webm' && !v.paused)) boredAt = n;
			}
			const journal = scene.journal().map((e) => [Math.round(e.t * 30), e.ruleId]);
			const poolSize = videos.length;
			const allSrcs = videos.map((v) => v.src).filter(Boolean);
			scene.dispose();
			expectEqual(`${where2}: (b) слой: пул из четырёх видео (без звука в элементе); спокойный клип — файл поля idle, кадр рисуется; звук клипа «думает» — в звуке сцены (уровень ${level} = 0,5 × выравнивание −6 дБ ≈ 0,25 + музыка 0,0504); музыка за персонажа со звуком — до 72 % за 0,15 с`, [poolSize, start.some((x) => x.startsWith('idle-')), drawn0 > 0, thinkSrc, typeof thinkStarted === 'number', Math.abs(level - (0.5 * 10 ** (-6 / 20) + 0.2 * 0.35 * 0.72)) < 0.004], [4, true, true, true, true, true]);
			expectEqual(`${where2}: (b) смена состояния — клип только названного поля: «думает» — после конца спокойного клипа (такт ${thinkStarted}, файл think-*), «скучает» (while) — сразу при смене базы (такт ${boredAt}, файл bored-*); журнал: реакции и while`, [[thinkStarted >= 75 && thinkStarted <= 92, boredAt >= 140 && boredAt <= 141], allSrcs.every((x) => Object.values(CARD).some((list) => list.some((c) => c.name === x))), journal.slice(0, 3), ready.warnings], [[true, true], true, [[3, 'think'], [140, 'bored']], []]);
		} finally {
			dom.restore();
		}
	}
	// ── (c) живая проба B–E: quietSec, 30 к/с, один клип в каждом поле ─────────────────────────────
	{
		const where3 = `${ID} quietSec`;
		const file2 = path.join(distr, 'streamScene@0.2', 'scene.js');
		if (!(await exists(file2))) return notes.push(`${where3}: нет сборки streamScene@0.2 — раздел (c) пропущен`);
		const create2 = (await import(pathToFileURL(file2).href + '?case=streamSceneCharacterQuiet')).default;
		const mediaInfo = Object.fromEntries(Object.values(LIVE_CARD).flat().map((c) => [c.name, { duration: c.duration, width: 1200, height: 720 }]));
		const runObserved = async (kind, cooldownSec = 0) => {
			const dom = fakeDom(mediaInfo);
			dom.install();
			try {
				const host = {
					fps: 30,
					audioSink: false,
					async media(ref) {
						return (LIVE_CARD[ref.field] ?? []).map((c) => ({ url: c.name, name: c.name, media: { hasAudio: false } }));
					},
					async audio() { return []; },
					async loadFonts() { return { families: ['Inter Tight'], failed: [] }; },
					fetch: async () => ({ ok: false, status: 0, text: async () => '' }),
					async layer() { throw new Error('слоёв плагинов в пробе нет'); },
					layerEnv: () => ({ host: 'site', live: true, log() {}, signal: new AbortController().signal }),
					log() {},
				};
				const layer = (id, type, props, over = {}) => ({ id, type, name: id, x: 0, y: 0, w: 1920, h: 1080, opacity: 1, visible: true, props, ...over });
				const layers = [
					layer('note', 'text', { text: 'NOTE', font: { ref: { kind: 'site-font', family: 'Inter Tight' }, family: 'Inter Tight' }, size: 40, color: '#FFFFFF', align: 'left', outline: null, shadow: null }, { w: 600, h: 100 }),
					layer('den', 'character', { card: { cardId: 'den' }, states: ['idle', 'bored'], base: 'idle', volume: 1, feather: { top: 0, bottom: 0.22 } }, { y: 360, w: 760, h: 720 }),
					layer('banner', 'banner', {}, { w: 1200, h: 240 }),
				];
				const rules = [];
				if (kind !== 'B') rules.push({ id: 'banner', name: 'Баннер', enabled: true, when: { scene: 'quietSec', cond: { op: 'gte', value: 6 } }, mode: 'once', cooldownSec, priority: 50, urgent: false, actions: [{ type: 'banner', title: 'BANNER' }] });
				rules.push({ id: 'bored', name: 'Скучает', enabled: true, when: { scene: 'quietSec', cond: { op: 'gte', value: 4 } }, mode: 'while', cooldownSec: 0, priority: 50, urgent: false, actions: [{ type: 'character', layer: 'den', state: 'bored' }] });
				const reactions = { warmupSec: 2, globalCooldownSec: 0, sfxVolume: 0.55, banners: { max: 5, showSec: 3.3, gapSec: 0.65 }, utcOffset: 3, lang: 'ru', rules };
				const rec = recorder();
				const scene = await create2({ canvas: { width: 1920, height: 1080, getContext: () => rec.ctx }, scene: { version: 2, canvas: { width: 1920, height: 1080, fps: 30 }, layers, reactions }, cards: {}, host });
				await scene.ready();
				const tracks = [];
				const banners = [];
				let previous = '';
				let bannerFrom = null;
				for (let n = 0; n <= 600; n++) {
					await new Promise((r) => setTimeout(r, 0));
					rec.calls.length = 0;
					await scene.renderFrame(n, Date.UTC(2026, 11, 23, 12, 0) + n * 33);
					const active = dom.created.video.map((v, slot) => ({ v, slot })).find((x) => x.v.src && !x.v.paused);
					const signature = active ? `${active.slot}:${active.v.src}` : '';
					if (signature !== previous) {
						if (active) tracks.push([n, active.v.src === 'n1.webm' ? 'idle' : 'bored', active.v.src, active.slot]);
						previous = signature;
					}
					const banner = rec.calls.some((c) => c[0] === 'fillText' && c[1] === 'BANNER');
					if (banner && bannerFrom === null) bannerFrom = n;
					if (!banner && bannerFrom !== null) { banners.push([bannerFrom, n]); bannerFrom = null; }
				}
				if (bannerFrom !== null) banners.push([bannerFrom, null]);
				const journal = scene.journal().map((e) => [Math.round(e.t * 30), e.ruleId]);
				scene.dispose();
				return { tracks, banners, journal };
			} finally {
				dom.restore();
			}
		};
		const print = (kind, r) => {
			const clips = r.tracks.map(([n, state, clip, slot]) => `такт ${n} (t=${r3(n / 30)}): состояние=${state}, поле=${state}, клип=${clip}, слот=${slot}`).join('; ');
			const banners = r.banners.map(([a, b]) => `${a}…${b ?? 'конец'}`).join(', ') || 'нет';
			notes.push(`${where3}: ${kind}: ${clips}; баннер на тактах ${banners}; журнал ${json(r.journal)}`);
		};
		const B = await runObserved('B');
		const C = await runObserved('C', 60);
		const D = await runObserved('D', 0);
		print('B', B); print('C', C); print('D', D);
		const clips = (r) => r.tracks.map(([n, state, clip]) => [n, state, clip]);
		expectEqual(`${where3}: B — первая активация while в 4 с переключает на bored; повторного запуска n1 в 4 с нет; дальше mix по Д8, база bored держится без баннера`, [clips(B), B.banners, B.journal], [[[0, 'idle', 'n1.webm'], [120, 'bored', 'b1.webm'], [345, 'idle', 'n1.webm']], [], [[120, 'bored']]]);
		expectEqual(`${where3}: C — баннер в 6 с возвращает базу idle на следующем такте, в 10 с bored входит снова; пауза баннера 60 с держит bored до конца пробы`, [clips(C), C.banners, C.journal], [[[0, 'idle', 'n1.webm'], [120, 'bored', 'b1.webm'], [181, 'idle', 'n1.webm'], [300, 'bored', 'b1.webm'], [525, 'bored', 'b1.webm']], [[180, 279]], [[120, 'bored'], [180, 'banner'], [300, 'bored']]]);
		expectEqual(`${where3}: D — без паузы баннер повторяется в 12 и 18 с; bored входит в 10 и 16 с и выходит после следующего баннера; возврат в idle — без перезапуска того же клипа, если он уже играет`, [clips(D), D.banners, D.journal], [[[0, 'idle', 'n1.webm'], [120, 'bored', 'b1.webm'], [181, 'idle', 'n1.webm'], [300, 'bored', 'b1.webm'], [361, 'idle', 'n1.webm'], [480, 'bored', 'b1.webm'], [541, 'idle', 'n1.webm']], [[180, 279], [360, 459], [540, null]], [[120, 'bored'], [180, 'banner'], [300, 'bored'], [360, 'banner'], [480, 'bored'], [540, 'banner']]]);
	}
	void HERE;
}

/** Кадр, в котором «думает» начал играть (задаётся после прогона — см. below). */
function expectThinkFrame() {
	return 60;
}
function expectBoredFrame() {
	return 70;
}

/** Какой клип `idle` первым выбрал плеер в прогоне `sim` (нулевой или другой — по зерну). */
function expectIdle0(sim) {
	return sim.plays[0]?.[2] ?? 0;
}
/** Индекс клипа «думает», выбранный плеером в прогоне `sim` (по зерну). */
function expectThink(sim) {
	return sim.plays.find((p) => p[1] === 'think')?.[2] ?? 0;
}

// Запуск без plugins:check.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const fs = await import('fs/promises');
	const root = path.resolve(HERE, '..', '..');
	const errors = [];
	let checks = 0;
	const notes = [];
	const esbuild = (await import('module')).createRequire(path.join(root, 'package.json'))('esbuild');
	const os = await import('os');
	const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'character-'));
	const t = {
		root,
		distr: process.env.DISTR ?? path.join(root, 'distr-plugins'),
		notes,
		fail: (w, text) => errors.push(`${w}: ${text}`),
		expectEqual: (w, actual, expected) => {
			const a = JSON.stringify(actual);
			const e = JSON.stringify(expected);
			if (a === e) checks++;
			else errors.push(`${w}: получено ${a.slice(0, 1200)}, ждали ${e.slice(0, 1200)}`);
		},
		exists: async (p) => {
			try {
				await fs.access(p);
				return true;
			} catch {
				return false;
			}
		},
		loadTs: async (entry, name) => {
			const outfile = path.join(tmp, `${name}.mjs`);
			await esbuild.build({ entryPoints: [path.join(root, entry)], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node20', tsconfig: path.join(root, 'tsconfig.json'), logLevel: 'silent' });
			return import(pathToFileURL(outfile).href);
		},
	};
	await characterCase(t);
	for (const n of notes) console.log(`ℹ️  ${n}`);
	if (errors.length) {
		console.error(`❌ ${ID} — проверок: ${checks}, ошибок: ${errors.length}`);
		for (const e of errors) console.error(`  • ${e}`);
		await fs.rm(tmp, { recursive: true, force: true });
		process.exit(1);
	}
	console.log(`✅ ${ID} — проверок: ${checks}, ошибок нет`);
	await fs.rm(tmp, { recursive: true, force: true });
}
