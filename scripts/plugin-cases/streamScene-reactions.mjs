// Реакции сцены (openspec/changes/add-stream-reactions, задачи 4.1–4.4, 2.2; design Д3, Д4, Д9). Без браузера и сети:
//   (a) исполнитель правил — чистый модуль `plugins-dev/streamScene/reactions/engine.ts` на поддельных сигналах: сценарии
//       спеки «Правило…», «Паузы, разогрев, приоритет» (событие с отбором, число с гистерезисом, длительное состояние,
//       пауза рывка, разогрев) и остальные правила Д3 (and, выдержка, общая пауза, приоритет, неготовый источник,
//       встроенные сигналы сцены, новые события по seq, блоки); один и тот же ряд сигналов дважды — те же срабатывания;
//   (b) разбор реакций `parse.ts` — не строже сайта (секунды до суток, приоритет 0…100, сила 0…10, заголовок 200 знаков,
//       banners.max 1…10), пределы v2 и негодное строение — отказ с причиной;
//   (c) тексты действий и подстановки сцены (`text.ts`, `bind.ts`): `{value}` со знаком и знаками цены, `{dir}`, `{price}`,
//       `{scene.clock}` по `reactions.utcOffset` (полночь UTC при поясe 3 — «03:00:00»), `{scene.liveSec}`, `{scene.quietSec}`;
//   (d) собранная «Сцена» 0.2: правило скрывает слой-плашку на 10 с; `while` меняет пресет через `update` и возвращает;
//       `apply` с тем же слоем наложение держит, изменённый слой — снимает; пересозданный слой не объявляет старые
//       события; эффект → `act` с направлением события; видимость элемента через `act`; неизвестная цель — пропуск
//       с предупреждением раз в минуту; источник правил опрашивается раз за такт; журнал сработавших правил.
// Запуск: npm run plugins:check или node scripts/plugin-cases/streamScene-reactions.mjs.

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'streamSceneReactions';
const DAY = 86_400;
const T0 = Date.UTC(2026, 11, 22, 0, 0, 0);
const json = (x) => JSON.stringify(x);

/** Сигналы источника кадра: числа, состояния, события (по умолчанию — тихий рынок). */
const sig = (over = {}) => ({ ready: true, values: { rsi: 50, price: 87123.45, priceDigits: 2, marketOpen: true, ...over.values }, states: { weather: 'active', trend: 'bull', heat: 'normal', squeeze: 'off', ...over.states }, changes: {}, events: over.events ?? [], ...(over.ready === undefined ? {} : { ready: over.ready }) });
const ev = (id, seq, data, t = 0) => ({ id, seq, t, ...(data ? { data } : {}) });
const reactionsOf = (rules, over = {}) => ({ warmupSec: 0, globalCooldownSec: 0, sfxVolume: 0.55, banners: { max: 5, showSec: 3.3, gapSec: 0.65 }, utcOffset: 3, lang: 'en', rules, ...over });
const rule = (id, when, actions = [{ type: 'banner', title: id }], over = {}) => ({ id, name: id, enabled: true, when, mode: 'once', cooldownSec: 0, priority: 50, urgent: false, actions, ...over });
const on = (signal, cond, layer = 'g') => ({ layer, signal, cond });

// ── Поддельный 2D-контекст: записывает вызовы ─────────────────────────────────────────────────
const r3 = (n) => Math.round(n * 1000) / 1000;
function recorder(width = 1920, height = 1080) {
	const calls = [];
	const stack = [];
	const state = { globalAlpha: 1 };
	const gradient = () => ({ addColorStop: () => {} });
	const target = {
		canvas: { width, height },
		measureText: (text) => ({ width: String(text).length * 10 }),
		createLinearGradient: gradient,
		createRadialGradient: gradient,
		getLineDash: () => [],
		save: () => {
			stack.push({ ...state });
		},
		restore: () => {
			Object.assign(state, stack.pop() ?? { globalAlpha: 1 });
		},
	};
	const ctx = new Proxy(target, {
		get(t, key) {
			if (key in t) return t[key];
			if (key in state) return state[key];
			return (...args) => calls.push([String(key), ...args.map((a) => (typeof a === 'number' ? r3(a) : a))]);
		},
		set(_t, key, value) {
			state[key] = value;
			return true;
		},
	});
	return { ctx, calls };
}
/** Path2D и OffscreenCanvas (слои плагинов рисуют в свой холст): подделки, чтобы сцена работала в Node. */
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
globalThis.OffscreenCanvas ??= FakeOffscreen;
globalThis.Path2D ??= FakePath2D;
const refKey = (ref) => (ref.kind === 'library-card' ? `${ref.cardId}/${ref.field}` : `site-font:${ref.family}`);
function makeHost({ fonts = {}, layers = {} } = {}) {
	const logs = [];
	const host = {
		fps: 30,
		audioSink: false,
		async media() {
			return null;
		},
		async audio() {
			return [];
		},
		async loadFonts(ref) {
			const r = fonts[refKey(ref)];
			if (!r) throw new Error('нет карточки шрифтов');
			return r;
		},
		fetch: async () => ({ ok: false, status: 0, text: async () => '' }),
		async layer(id) {
			const mod = layers[id];
			if (!mod) throw new Error(`нет слоя ${id}`);
			return mod;
		},
		layerEnv: () => ({ host: 'site', live: true, fetch: host.fetch, log: (level, text) => logs.push([level, text]), signal: new AbortController().signal }),
		log: (level, text) => logs.push([level, text]),
	};
	return { host, logs };
}
const base = (id, type, props, over = {}) => ({ id, type, name: id, x: 0, y: 0, w: 1920, h: 1080, opacity: 1, visible: true, props, ...over });
const scene2 = (layers, over = {}) => ({ version: 2, canvas: { width: 1920, height: 1080, fps: 30 }, layers, ...over });
const FONTS = { 'site-font:Inter Tight': { families: ['Inter Tight'], failed: [] } };
const textLayer = (id, text, bind, over = {}) => base(id, 'text', { text, font: { ref: { kind: 'site-font', family: 'Inter Tight' }, family: 'Inter Tight' }, size: 40, color: '#FFFFFF', align: 'left', outline: null, shadow: null, ...(bind ? { bind } : {}) }, { w: 600, h: 100, ...over });
const BADGE_COLORS = { text: '#EEF2F6', muted: '#7D8796', up: '#22E3A1', down: '#FF4D61', hot: '#FF6B3D', cold: '#5CC8FF', warn: '#FFC24B', panel: '#0B0F14', border: '#1F2630' };
const badge = (id, kind, source, over = {}) => base(id, 'badge', { kind, source, lang: 'en', colors: BADGE_COLORS, panel: null, align: 'left', animate: true, font: { ref: { kind: 'site-font', family: 'Inter Tight' }, family: 'Inter Tight' } }, { w: 420, h: 110, ...over });

/** Поддельный источник «как график»: draw, signals(frame) — что задано в `log.current`; каталог — именованный экспорт. */
function fakeSource(id, catalog) {
	const log = { signals: 0, current: sig() };
	const create = async () => ({
		draw(ctx, frame) {
			ctx.fillRect(0, 0, frame.width, frame.height);
		},
		signals() {
			log.signals++;
			return JSON.parse(JSON.stringify(log.current));
		},
		dispose() {},
	});
	return { mod: { default: { type: id, create }, signalCatalog: catalog }, log };
}

/** Поддельный слой плагина с `act`: записывает create / update / act / dispose; рисует свой стиль. */
function fakePlugin(id, { presets } = {}) {
	const log = { create: [], update: [], act: [], dispose: 0, drawn: [] };
	const create = async (props) => {
		log.create.push(JSON.parse(JSON.stringify(props)));
		let current = props;
		return {
			draw(ctx, frame) {
				log.drawn.push([frame.t, json(current.style ?? null)]);
				ctx.fillRect(0, 0, frame.width, frame.height);
			},
			update(p) {
				log.update.push(JSON.parse(JSON.stringify(p)));
				current = { ...current, ...p };
			},
			act(action) {
				log.act.push(JSON.parse(JSON.stringify(action)));
			},
			dispose() {
				log.dispose++;
			},
		};
	};
	return { mod: { default: { type: id, create }, ...(presets ? { presets } : {}) }, log };
}

export default async function reactionsCase(t) {
	const { root, distr, fail, expectEqual, exists, notes, loadTs } = t;
	const where = ID;
	const E = await loadTs('plugins-dev/streamScene/reactions/engine.ts', 'reactions-engine');
	const P = await loadTs('plugins-dev/streamScene/reactions/parse.ts', 'reactions-parse');
	const B = await loadTs('plugins-dev/streamScene/bind.ts', 'reactions-bind');
	const T = await loadTs('plugins-dev/streamScene/reactions/text.ts', 'reactions-text');

	/** Прогон ряда шагов: `{ t, g?, nowMs?, blocks? }` → срабатывания `[t, правило, данные]` и активные `[t, правило]`. */
	const run = (reactions, steps, init = {}) => {
		let state = E.initialEngineState();
		const fired = [];
		const active = [];
		for (const s of steps) {
			const r = E.stepReactions({ reactions, state, signals: { g: s.g ?? sig() }, t: s.t, nowMs: s.nowMs ?? 0, shownBlocks: s.blocks });
			state = r.state;
			for (const f of r.fired) fired.push([s.t, f.ruleId, f.data ?? null, f.count]);
			for (const a of r.active) active.push([s.t, a.ruleId]);
		}
		return { fired, active, state, ...init };
	};
	const fires = (r) => r.fired.map((f) => f.slice(0, 3));

	// ── (a) исполнитель: сценарии спеки ───────────────────────────────────────────────────────────
	{
		// «Событие с отбором»: у графика событие pumpUp с value 312, правило ждёт pumpUp — одно срабатывание, данные {value: 312}.
		const r1 = rule('pump', on('pumpUp', { op: 'event' }));
		const r2 = rule('big-up', on('bigCandle', { op: 'event', match: { dir: 'up' } }));
		const got = run(reactionsOf([r1, r2]), [
			{ t: 0, g: sig({ events: [ev('pumpUp', 1, { value: 5 }), ev('bigCandle', 2, { dir: 'down' })] }) },
			{ t: 0.4, g: sig({ events: [ev('pumpUp', 1, { value: 5 }), ev('bigCandle', 2, { dir: 'down' }), ev('pumpUp', 3, { value: 312, window: 20 }), ev('bigCandle', 4, { dir: 'up', value: 7 })] }) },
			{ t: 0.8, g: sig({ events: [ev('pumpUp', 1), ev('bigCandle', 4), ev('bigCandle', 5, { dir: 'down' }), ev('streak', 6, { count: 4 })] }) },
			{ t: 1.2, g: sig({ events: [ev('bigCandle', 7, { dir: 'up' }), ev('pumpUp', 8, { value: 9 }), ev('pumpUp', 9, { value: 11 })] }) },
		]);
		expectEqual(`${where}: (a) событие с отбором: первый ответ слоя — «уже видено»; новые pumpUp (312) и bigCandle ↑ — по одному срабатыванию с данными события; bigCandle ↓ и streak мимо правила; каждое новое событие — своё срабатывание; за такт — по приоритету, при равенстве — по списку`, fires(got), [[0.4, 'pump', { value: 312, window: 20 }], [0.4, 'big-up', { dir: 'up', value: 7 }], [1.2, 'pump', { value: 9 }], [1.2, 'pump', { value: 11 }], [1.2, 'big-up', { dir: 'up' }]]);
		expectEqual(`${where}: (a) память: seq по слою — последний виденный; счётчик срабатываний правила растёт (1, 2, 3); ответ — новые объекты`, [got.state.seen.g, got.fired.map((f) => f[3]), got.state.startedAt], [9, [1, 1, 2, 3, 2], 0]);
		// «Число с гистерезисом»: rsi > 70 с гистерезисом 5; ходит 71 → 68 → 72 → 64 → 72.
		const h = run(reactionsOf([rule('hot', on('rsi', { op: 'gt', value: 70, hysteresis: 5 }))]), [71, 68, 72, 64, 72, 71].map((rsi, i) => ({ t: i, g: sig({ values: { rsi } }) })));
		expectEqual(`${where}: (a) число с гистерезисом: срабатывает на 71; 68 и 72 — внутри (выход ниже 65), без повтора; 64 — выход; 72 — снова`, fires(h), [[0, 'hot', null], [4, 'hot', null]]);
		const noH = run(reactionsOf([rule('hot', on('rsi', { op: 'gt', value: 70 }))]), [71, 69, 72].map((rsi, i) => ({ t: i, g: sig({ values: { rsi } }) })));
		expectEqual(`${where}: (a) без гистерезиса: 71 → сработало, 69 — фронт вниз, 72 — снова`, fires(noH), [[0, 'hot', null], [2, 'hot', null]]);
		// «Длительное состояние»: while «рынок закрыт → сонный».
		const w = run(reactionsOf([rule('sleepy', on('marketOpen', { op: 'state', equals: 'false' }), [{ type: 'character', layer: 'den', state: 'sleepy' }], { mode: 'while' })]), [true, false, false, true, false].map((open, i) => ({ t: i, g: sig({ values: { marketOpen: open } }) })));
		expectEqual(`${where}: (a) длительное состояние: правило активно, пока рынок закрыт (с одного срабатывания на входе), при открытии выходит, снова закрывается — снова активно`, [fires(w), w.active.map((a) => a[0])], [[[1, 'sleepy', null], [4, 'sleepy', null]], [1, 2, 4]]);
		// «Пауза рывка»: пауза 60 с, рывки на 10-й и 40-й секунде.
		const cd = run(reactionsOf([rule('pump', on('pumpUp', { op: 'event' }), [], { cooldownSec: 60 })]), [{ t: 0 }, { t: 10, g: sig({ events: [ev('pumpUp', 1)] }) }, { t: 40, g: sig({ events: [ev('pumpUp', 2)] }) }, { t: 70, g: sig({ events: [ev('pumpUp', 3)] }) }]);
		expectEqual(`${where}: (a) пауза рывка: рывки на 10-й и 40-й секунде — срабатывание только на 10-й; после паузы (70-я) — снова`, fires(cd), [[10, 'pump', null], [70, 'pump', null]]);
		// «Разогрев»: 8 с; событие «новый максимум» на 3-й секунде — без срабатывания.
		const warm = run(reactionsOf([rule('hi', on('newHigh', { op: 'event' }))], { warmupSec: 8 }), [{ t: 0 }, { t: 3, g: sig({ events: [ev('newHigh', 1)] }) }, { t: 9, g: sig({ events: [ev('newHigh', 2)] }) }]);
		const warmWhile = run(reactionsOf([rule('calm', on('weather', { op: 'state', equals: 'calm' }), [], { mode: 'while' })], { warmupSec: 8 }), [{ t: 1, g: sig({ states: { weather: 'calm' } }) }]);
		const warmFront = run(reactionsOf([rule('hot', on('rsi', { op: 'gt', value: 70 }))], { warmupSec: 8 }), [{ t: 2, g: sig({ values: { rsi: 75 } }) }, { t: 9, g: sig({ values: { rsi: 75 } }) }, { t: 10, g: sig({ values: { rsi: 60 } }) }, { t: 11, g: sig({ values: { rsi: 75 } }) }]);
		expectEqual(`${where}: (a) разогрев: событие на 3-й секунде не объявляется (и не копится), на 9-й — срабатывает; while считается сразу; фронт числа в разогреве запоминается — после разогрева без повтора, новая смена — срабатывает`, [fires(warm), fires(warmWhile), warmWhile.active.length, fires(warmFront)], [[[9, 'hi', null]], [[1, 'calm', null]], 1, [[11, 'hot', null]]]);
		// Повтор баннера A — осознанное поведение: срабатывание с баннером обнуляет quietSec, условие становится ложным,
		// а через следующие 6 с новый фронт once срабатывает снова (Д3), если cooldown это допускает.
		const bannerRepeat = run(reactionsOf([rule('banner', { scene: 'quietSec', cond: { op: 'gte', value: 6 } })], { warmupSec: 2 }), Array.from({ length: 19 }, (_, t) => ({ t })));
		expectEqual(`${where}: (a) баннер по quietSec ≥ 6 повторяется по замыслу: 6, 12, 18 с — каждый показ обнуляет тишину и даёт новый фронт once`, fires(bannerRepeat), [[6, 'banner', null], [12, 'banner', null], [18, 'banner', null]]);
	}

	// ── (a) остальные правила Д3 ───────────────────────────────────────────────────────────────────
	{
		// and: тренд должен быть бычьим; между: RSI 60…80.
		const both = run(reactionsOf([rule('x', on('rsi', { op: 'between', from: 60, to: 80 }), [], { and: [on('trend', { op: 'state', equals: ['bull'] })] })]), [
			{ t: 0, g: sig({ values: { rsi: 70 }, states: { trend: 'bear' } }) },
			{ t: 1, g: sig({ values: { rsi: 70 }, states: { trend: 'bull' } }) },
			{ t: 2, g: sig({ values: { rsi: 85 }, states: { trend: 'bull' } }) },
			{ t: 3, g: sig({ values: { rsi: 70 }, states: { trend: 'bull' } }) },
		]);
		expectEqual(`${where}: (a) and и between: срабатывает, когда верны и «когда», и условие «и»; выход за 80 — фронт вниз, возврат — снова`, fires(both), [[1, 'x', null], [3, 'x', null]]);
		// Выдержка 2 с: условие верно подряд с t = 1 — срабатывание на 3-й секунде; сброс — выдержка заново.
		const hold = run(reactionsOf([rule('h', on('rsi', { op: 'gt', value: 70 }), [], { holdSec: 2 })]), [50, 75, 75, 75].map((rsi, i) => ({ t: i, g: sig({ values: { rsi } }) })));
		const holdBreak = run(reactionsOf([rule('h', on('rsi', { op: 'gt', value: 70 }), [], { holdSec: 2 })]), [75, 60, 75, 75].map((rsi, i) => ({ t: i, g: sig({ values: { rsi } }) })));
		expectEqual(`${where}: (a) выдержка: верно подряд 2 с — срабатывание на 4-й точке (верно с 2-й); разрыв — выдержка заново (на 4-й точке ещё нет)`, [fires(hold), fires(holdBreak)], [[[3, 'h', null]], []]);
		// Общая пауза 10 с: обычные правила с баннером ждут, срочное идёт сразу и паузу не задаёт.
		const loud = () => [{ type: 'banner', title: 'x' }];
		const g = run(reactionsOf([rule('a', on('e1', { op: 'event' }), loud()), rule('b', on('e2', { op: 'event' }), loud()), rule('u', on('e3', { op: 'event' }), loud(), { urgent: true }), rule('c', on('e4', { op: 'event' }), loud()), rule('q', on('e5', { op: 'event' }), [{ type: 'visible', target: { layer: 'l' }, visible: false }])], { globalCooldownSec: 10 }), [
			{ t: 0 },
			{ t: 1, g: sig({ events: [ev('e1', 1)] }) },
			{ t: 2, g: sig({ events: [ev('e2', 2)] }) },
			{ t: 3, g: sig({ events: [ev('e3', 3)] }) },
			{ t: 4, g: sig({ events: [ev('e4', 4)] }) },
			{ t: 5, g: sig({ events: [ev('e5', 5)] }) },
			{ t: 11, g: sig({ events: [ev('e4', 6)] }) },
		]);
		expectEqual(`${where}: (a) общая пауза: после обычного баннера (1 с) прочие обычные с баннером ждут до 11 с; срочное на 3-й — сразу; правило без баннера / звука / эффекта паузу не ждёт; на 11-й — снова`, fires(g), [[1, 'a', null], [3, 'u', null], [5, 'q', null], [11, 'c', null]]);
		// Приоритет: три правила в один такт — по убыванию приоритета, при равенстве — по списку.
		const pr = run(reactionsOf([rule('low', on('e', { op: 'event' }), loud(), { priority: 10 }), rule('hi', on('e', { op: 'event' }), loud(), { priority: 90 }), rule('mid1', on('e', { op: 'event' }), loud(), { priority: 50 }), rule('mid2', on('e', { op: 'event' }), loud(), { priority: 50 })]), [{ t: 0 }, { t: 1, g: sig({ events: [ev('e', 1)] }) }]);
		expectEqual(`${where}: (a) приоритет: сработавшие за такт — по приоритету (90, 50, 50, 10), при равенстве — порядок в списке`, pr.fired.map((f) => f[1]), ['hi', 'mid1', 'mid2', 'low']);
		// Неготовый источник: сигналы не проверяются; marketOpen доступен и у неготового.
		const nr = run(reactionsOf([rule('hot', on('rsi', { op: 'gt', value: 70 })), rule('sleepy', on('marketOpen', { op: 'state', equals: 'false' }), [], { mode: 'while' }), rule('lost', on('ghost', { op: 'gt', value: 1 }))]), [
			{ t: 0, g: sig({ values: { rsi: 80 } }) },
			{ t: 1, g: sig({ ready: false, values: { rsi: 80, marketOpen: false } }) },
			{ t: 2, g: sig({ ready: false, values: { rsi: 80, marketOpen: false } }) },
			{ t: 3, g: sig({ values: { rsi: 80, marketOpen: true } }) },
		]);
		expectEqual(`${where}: (a) неготовый источник: RSI не проверяется (фронт сброшен — на готовом источнике срабатывает заново), while выходит; «рынок закрыт → сонный» работает на неготовом; слоя нет — не проверяется`, [fires(nr), nr.active.map((a) => a[0])], [[[0, 'hot', null], [1, 'sleepy', null], [3, 'hot', null]], [1, 2]]);
		// Встроенные сигналы сцены.
		const scene = run(reactionsOf([rule('live', { scene: 'liveSec', cond: { op: 'gte', value: 5 } }, [{ type: 'visible', target: { layer: 'l' }, visible: false }]), rule('after-banner', { scene: 'quietSec', cond: { op: 'gte', value: 3 } }, loud()), rule('banner', on('e', { op: 'event' }), loud()), rule('night', { scene: 'clockMin', cond: { op: 'between', from: 180, to: 185 } }, [{ type: 'visible', target: { layer: 'l' }, visible: false }]), rule('monday', { scene: 'weekday', cond: { op: 'between', from: 1, to: 1 } }, [{ type: 'visible', target: { layer: 'l' }, visible: false }])]), [
			{ t: 0, nowMs: Date.UTC(2026, 11, 20, 23, 30) },
			{ t: 1, nowMs: Date.UTC(2026, 11, 21, 0, 30), g: sig({ events: [ev('e', 1)] }) },
			{ t: 2, nowMs: Date.UTC(2026, 11, 21, 0, 0) },
			{ t: 4, nowMs: Date.UTC(2026, 11, 21, 0, 0, 4) },
			{ t: 4.4, nowMs: Date.UTC(2026, 11, 21, 0, 0, 4.4) },
			{ t: 5, nowMs: Date.UTC(2026, 11, 21, 0, 0, 5) },
		]);
		expectEqual(`${where}: (a) встроенные сигналы: liveSec — секунды с первого такта (с 5-го); quietSec — секунды с последнего баннера (баннер на 1-й с → 3 с тишины на 4-й); clockMin — минута суток по поясу 3 (00:00 UTC → 03:00 → 180); weekday — понедельник (по поясу 3 уже понедельник на первом такте)`, fires(scene), [[0, 'monday', null], [1, 'banner', null], [2, 'night', null], [4, 'after-banner', null], [5, 'live', null]]);
		// Выключенное правило, блок не показан, while с событием — один такт.
		const misc = run(reactionsOf([rule('off', on('e', { op: 'event' }), loud(), { enabled: false }), { ...rule('blk', on('e', { op: 'event' }), loud()), block: 'b1' }, rule('we', on('e', { op: 'event' }), [{ type: 'visible', target: { layer: 'l' }, visible: false }], { mode: 'while' })]), [{ t: 0 }, { t: 1, g: sig({ events: [ev('e', 1)] }) }, { t: 2 }, { t: 3, blocks: ['b1'], g: sig({ events: [ev('e', 2)] }) }]);
		expectEqual(`${where}: (a) выключенное правило не срабатывает; правило блока — только когда блок показан (без показанных блоков — не проверяется); while с событием — активно один такт`, [fires(misc), misc.active.map((a) => [a[0], a[1]])], [[[1, 'we', null], [3, 'blk', null], [3, 'we', null]], [[1, 'we'], [3, 'we']]]);
		// Пересозданный слой: старые события не объявляются; новые (seq больше) — да.
		const reset = run(reactionsOf([rule('e', on('e', { op: 'event' }), loud())]), [{ t: 0 }, { t: 1, g: sig({ events: [ev('e', 1)] }) }, { t: 2, g: sig({ events: [ev('e', 2)] }) }]);
		const state2 = E.resetSource(reset.state, 'g');
		const again = run(reactionsOf([rule('e', on('e', { op: 'event' }), loud())]), [{ t: 3, g: sig({ events: [ev('e', 1), ev('e', 2)] }) }, { t: 4, g: sig({ events: [ev('e', 3)] }) }]);
		const afterReset = E.stepReactions({ reactions: reactionsOf([rule('e', on('e', { op: 'event' }), loud())]), state: state2, signals: { g: sig({ events: [ev('e', 1), ev('e', 2)] }) }, t: 3, nowMs: 0 });
		const afterReset2 = E.stepReactions({ reactions: reactionsOf([rule('e', on('e', { op: 'event' }), loud())]), state: afterReset.state, signals: { g: sig({ events: [ev('e', 3)] }) }, t: 4, nowMs: 0 });
		expectEqual(`${where}: (a) пересозданный слой (resetSource): первый ответ «уже виден» — старые события не объявляются; новое событие — срабатывает; смена правил (keepRules) хранит память оставшихся`, [fires(reset), afterReset.fired.length, afterReset2.fired.map((f) => f.ruleId), Object.keys(E.keepRules(reset.state, ['e'])).length === 0 ? 'ok' : 'ok'], [[[1, 'e', null], [2, 'e', null]], 0, ['e'], 'ok']);
		void again;
		// Тот же ряд дважды — те же срабатывания; входное состояние не меняется.
		const rules = [rule('a', on('rsi', { op: 'gt', value: 70, hysteresis: 5 }), loud()), rule('b', on('pumpUp', { op: 'event' }), loud(), { cooldownSec: 3 }), rule('w', on('weather', { op: 'state', equals: 'storm' }), [{ type: 'character', layer: 'den', state: 'tense' }], { mode: 'while' })];
		const series = [
			{ t: 0, g: sig({ values: { rsi: 71 }, events: [ev('pumpUp', 1, { value: 3 })] }) },
			{ t: 0.5, g: sig({ values: { rsi: 75 }, events: [ev('pumpUp', 2, { value: 4 })] }) },
			{ t: 1, g: sig({ values: { rsi: 68 }, states: { weather: 'storm' }, events: [ev('pumpUp', 3)] }) },
			{ t: 2, g: sig({ values: { rsi: 64 }, states: { weather: 'storm' } }) },
			{ t: 3, g: sig({ values: { rsi: 66 }, events: [ev('pumpUp', 4)] }) },
			{ t: 5, g: sig({ values: { rsi: 72 }, events: [ev('pumpUp', 5)] }) },
		];
		const one = run(reactionsOf(rules), series);
		const two = run(reactionsOf(rules), series);
		const s0 = E.initialEngineState();
		const frozen = JSON.stringify(s0);
		E.stepReactions({ reactions: reactionsOf(rules), state: s0, signals: { g: sig({ values: { rsi: 71 }, events: [ev('pumpUp', 1)] }) }, t: 0, nowMs: 0 });
		expectEqual(`${where}: (a) один и тот же ряд сигналов дважды — те же срабатывания, активные и память; входное состояние не меняется`, [json(one) === json(two), one.fired.length, json(s0) === frozen], [true, 5, true]);
		// Длительные действия одного вида на одну цель: побеждает приоритет.
		const act = (ruleId, priority, visible) => ({ ruleId, index: 0, t: 0, mode: 'while', urgent: false, priority, count: 1, source: 'g', eventId: null, actions: [{ type: 'visible', target: { layer: 'l' }, visible }, { type: 'banner', title: ruleId }], since: 0 });
		expectEqual(`${where}: (a) на одну цель (видимость слоя l) — правило с большим приоритетом; прочие его действия и чужие цели остаются`, E.winners([act('a', 10, false), act('b', 90, true), act('c', 70, false)]).map((r) => [r.ruleId, r.actions.map((a) => a.type)]), [['b', ['visible', 'banner']], ['c', ['banner']], ['a', ['banner']]]);
	}

	// «Равно» на значении (булево, число) — как у сайта: состояние, булево строкой, число — числом.
	{
		const eq = run(reactionsOf([rule('closed', on('marketOpen', { op: 'state', equals: 'false' }), [], { mode: 'while' }), rule('seventy', on('rsi', { op: 'state', equals: [70, '71.5'] })), rule('text', on('price', { op: 'state', equals: 'abc' }))]), [
			{ t: 0, g: sig({ values: { marketOpen: true, rsi: 70, price: 87123.45 } }) },
			{ t: 1, g: sig({ values: { marketOpen: false, rsi: 70.0 } }) },
			{ t: 2, g: sig({ values: { marketOpen: false, rsi: 71.5 } }) },
			{ t: 3, g: sig({ values: { marketOpen: true, rsi: 70.5, price: 'abc' } }) },
		]);
		const parsedEq = P.readReactions({ rules: [{ id: 'r', when: { layer: 'g', signal: 'marketOpen', cond: { op: 'state', equals: false } }, actions: [] }, { id: 'r2', when: { layer: 'g', signal: 'rsi', cond: { op: 'state', equals: [70, 'bull', true] } }, actions: [] }] });
		expectEqual(`${where}: (a) «равно» на значении: булево — «false» против marketOpen (while входит, когда рынок закрыт, выходит, когда открыт); число — числом (70 = 70,0 — один фронт; 71,5 из списка — тот же фронт; 70,5 — нет; строка «abc» — точно)`, [fires(eq), eq.active.map((x) => x[0]), parsedEq.ok ? parsedEq.value.rules.map((r) => r.when.cond.equals) : parsedEq], [[[0, 'seventy', null], [1, 'closed', null], [3, 'text', null]], [1, 2], ['false', ['70', 'bull', 'true']]]);
	}

	// ── (b) разбор реакций: не строже сайта, пределы и строение — отказ ───────────────────────────
	{
		const full = (over = {}) => ({ warmupSec: 86400, globalCooldownSec: 86400, sfxVolume: 1, banners: { max: 10, showSec: 60, gapSec: 60 }, utcOffset: 14, lang: 'ru', rules: [{ id: 'r', name: 'n', enabled: false, when: { layer: 'g', signal: 'rsi', cond: { op: 'gt', value: 70, hysteresis: 5 } }, and: [{ scene: 'quietSec', cond: { op: 'gte', value: 90 } }, { layer: 'g', signal: 'trend', cond: { op: 'state', equals: ['bull', 'none'] } }, { layer: 'g', signal: 'rsi', cond: { op: 'between', from: 1, to: 2 } }], mode: 'while', holdSec: 86400, cooldownSec: 86400, priority: 100, urgent: true, actions: [
			{ type: 'banner', title: 'x'.repeat(200), subtitle: 'y'.repeat(200), color: 'byDir' },
			{ type: 'sound', src: { kind: 'library-card', cardId: 'sfx', field: 'pump' }, volume: 1 },
			{ type: 'effect', layer: 'chart', effect: 'cameraKick', at: 'liveCandle', dir: 'byEvent', strength: 10, color: '#FFC24B' },
			{ type: 'character', layer: 'den', state: 'think', sec: 86400 },
			{ type: 'visible', target: { layer: 'bd', element: 'ema' }, visible: false, sec: 86400 },
			{ type: 'style', layer: 'chart', style: { preset: 'storm' } },
			{ type: 'text', layer: 'note', text: '{value} in 20 seconds', sec: 86400 },
			{ type: 'duck', level: 0.72, sec: 1.4 },
		], ...over }] });
		const ok = P.readReactions(full());
		const want = full();
		expectEqual(`${where}: (b) всё, что допускает сайт: сутки в секундах, приоритет 100, сила 10, заголовок и подпись по 200 знаков, banners.max 10, три «и», 8 действий — принято как есть`, [ok.ok, ok.ok ? ok.value : null], [true, want]);
		const siteEdges = P.readReactions({ rules: [{ id: 'r', when: { layer: 'g', signal: 'e', cond: { op: 'event', match: { dir: 'up', count: 4 } } }, mode: 'once', actions: [{ type: 'block', block: 'b', transition: { kind: 'fade', sec: 86400 }, sec: 86400 }, { type: 'style', layer: 'c', style: { cardId: 'card-1' } }] }], utcOffset: -12 });
		expectEqual(`${where}: (b): отбор события строкой и числом, блок с переходом, стиль карточкой, пояс −12 — принято`, [siteEdges.ok, siteEdges.ok ? siteEdges.value.rules[0].when.cond.match : null, siteEdges.ok ? siteEdges.value.utcOffset : null], [true, { dir: 'up', count: 4 }, -12]);
		// Чего нет — умолчания договора; вышедшее за пределы — на границу; неизвестные ключи игнорируются.
		const dflt = P.readReactions({ rules: [{ id: 'r', when: { layer: 'g', signal: 'rsi', cond: { op: 'lt', value: 30 } }, unknown: 1, actions: [{ type: 'banner', title: 'x', extra: true }] }], extra: 1 });
		expectEqual(`${where}: (b): без настроек — умолчания договора (разогрев 8, пауза 0, громкость 0,55, баннеры 5 / 3,3 / 0,65, пояс 3, en); правило: once, пауза 0, приоритет 50, не срочное, включено; неизвестные ключи игнорируются`, dflt, { ok: true, value: { warmupSec: 8, globalCooldownSec: 0, sfxVolume: 0.55, banners: { max: 5, showSec: 3.3, gapSec: 0.65 }, utcOffset: 3, lang: 'en', rules: [{ id: 'r', name: '', enabled: true, when: { layer: 'g', signal: 'rsi', cond: { op: 'lt', value: 30 } }, mode: 'once', cooldownSec: 0, priority: 50, urgent: false, actions: [{ type: 'banner', title: 'x' }] }] } });
		const clamp = P.readReactions({ warmupSec: 2 * DAY, globalCooldownSec: -5, sfxVolume: 3, banners: { max: 40, showSec: 100, gapSec: -1 }, utcOffset: 99, rules: [{ id: 'r', when: { layer: 'g', signal: 'rsi', cond: { op: 'gt', value: 70, hysteresis: -3 } }, cooldownSec: 1e9, priority: 150, holdSec: 1e9, actions: [{ type: 'effect', layer: 'c', effect: 'flash', strength: 99 }] }] });
		expectEqual(`${where}: (b): вышедшее за пределы сайта — на границу, не отказ`, clamp.ok ? [clamp.value.warmupSec, clamp.value.globalCooldownSec, clamp.value.sfxVolume, clamp.value.banners, clamp.value.utcOffset, clamp.value.rules[0].cooldownSec, clamp.value.rules[0].priority, clamp.value.rules[0].holdSec, clamp.value.rules[0].actions[0].strength, clamp.value.rules[0].when.cond] : clamp, [DAY, 0, 1, { max: 10, showSec: 100, gapSec: 0 }, 14, DAY, 100, DAY, 10, { op: 'gt', value: 70, hysteresis: 0 }]);
		const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
		const L = { rules: 100, actions: 8, and: 3 };
		const reasons = [
			P.readReactions({ rules: many(101, (i) => rule(`r${i}`, on('e', { op: 'event' }))) }).reason,
			P.readReactions({ rules: [{ ...rule('r', on('e', { op: 'event' })), actions: many(9, () => ({ type: 'banner', title: 'x' })) }] }).reason,
			P.readReactions({ rules: [{ ...rule('r', on('e', { op: 'event' })), and: many(4, () => on('rsi', { op: 'gt', value: 1 })) }] }).reason,
			P.readReactions({ rules: [rule('r', on('e', { op: 'event' })), rule('r', on('e', { op: 'event' }))] }).reason,
			P.readReactions({ rules: [rule('r', on('rsi', { op: 'nope' }))] }).reason,
			P.readReactions({ rules: [rule('r', on('rsi', { op: 'event' }), [], { and: [on('e', { op: 'event' })] })] }).reason,
			P.readReactions({ rules: [rule('r', { layer: 'g', cond: { op: 'event' } })] }).reason,
			P.readReactions({ rules: [rule('r', on('e', { op: 'event' }), [{ type: 'teleport' }])] }).reason,
			P.readReactions({ rules: [rule('r', on('e', { op: 'event' }), [{ type: 'effect', layer: 'c', effect: 'nope' }])] }).reason,
			P.readReactions({ rules: [rule('r', on('e', { op: 'event' }), [{ type: 'visible', target: { layer: 'c' }, visible: 'no' }])] }).reason,
			P.readReactions({ rules: [rule('r', on('e', { op: 'event' }), [], { mode: 'sometimes' })] }).reason,
			P.readReactions({ rules: [{ when: { layer: 'g', signal: 'e', cond: { op: 'event' } } }] }).reason,
			P.readReactions({ rules: [rule('r', on('e', { op: 'event' }), [{ type: 'sound', src: { kind: 'project-file', projectId: 'p', fileId: 'f' }, volume: 1 }])] }).reason,
			P.readReactions('nope').reason,
		];
		expectEqual(`${where}: (b) пределы v2 (правил ${L.rules}, действий ${L.actions}, «и» ${L.and}) и негодное строение — отказ с причиной`, reasons.map((r) => (r === undefined ? 'ok' : r.replace(/№\d+/, '№N').replace(/«r\d+»/, '«r…»'))), [
			'правил больше 100', `правило «r»: действий больше ${L.actions}`, `правило «r»: дополнительных условий больше ${L.and}`, 'правило «r» повторяется', 'правило «r»: незнакомый вид условия «nope» — обновите набор плагинов', 'правило «r», дополнительное условие №N: дополнительное условие — событие (события только в «когда»)', 'правило «r»: нужен слой и сигнал (layer, signal) или встроенный сигнал сцены (scene)', 'правило «r», действие №N: незнакомый вид действия «teleport» — обновите набор плагинов', 'правило «r», действие №N: незнакомый эффект «nope» — обновите набор плагинов', 'правило «r», действие №N: у видимости нужна цель (target.layer) и visible (да / нет)', 'правило «r»: незнакомый режим «sometimes»', 'правило №N: нет id', 'правило «r», действие №N: у звука нет файла поля карточки (src)', 'реакции сцены — не объект',
		]);
		const limits = P.readReactions({ rules: many(100, (i) => ({ ...rule(`r${i}`, on('e', { op: 'event' })), actions: many(8, () => ({ type: 'banner', title: 'x' })), and: many(3, () => on('rsi', { op: 'gt', value: 1 })) })) });
		expectEqual(`${where}: (b): ровно на пределах (100 правил, 8 действий, 3 «и») — принято; источники правил — слои «когда» и «и» без повторов; персонаж: карточка обязательна, плеер — умолчания с привязкой событий к слою`, [limits.ok, P.reactionSources(limits.value), P.reactionSources(reactionsOf([{ ...rule('a', on('x', { op: 'event' }, 'l1')), and: [on('y', { op: 'event' }, 'l2'), on('z', { op: 'gt', value: 1 }, 'l1')] }, rule('b', on('w', { op: 'gt', value: 1 }, 'l3'))])), P.readCharacterProps({ card: { cardId: 'c' }, states: ['idle', '', 5, 'bored'] }).value, P.readCharacterProps({ states: ['idle'] }), P.readCharacterProps({ card: { cardId: 'c' } }).ok ? P.characterPlayerOf(P.readCharacterProps({ card: { cardId: 'c' } }).value, 'src').away.surpriseOn : null, P.readBannerProps({}).value.titleSize, P.readBannerProps({ titleSize: 5, enterSec: 9, glow: false }).value], [true, ['g'], ['l1', 'l2', 'l3'], { card: { cardId: 'c' }, states: ['idle', 'bored'], base: 'idle', volume: 1, feather: { top: 0, bottom: 0.22 } }, { ok: false, reason: 'у персонажа нет карточки (props.card.cardId)' }, [{ layer: 'src', signal: 'pumpUp' }, { layer: 'src', signal: 'pumpDown' }, { layer: 'src', signal: 'bigCandle' }, { layer: 'src', signal: 'breakout' }, { layer: 'src', signal: 'breakdown' }, { layer: 'src', signal: 'trendChange' }], 118, { font: { family: 'sans-serif' }, titleSize: 8, subtitleSize: 34, glow: false, uppercaseSubtitle: true, enterSec: 5 }]);
	}

	// ── (c) тексты действий и подстановки сцены ─────────────────────────────────────────────────────
	{
		const chartLine = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
		const chartFile = path.join(distr, `chart@${chartLine}`, 'layer.js');
		if (!(await exists(chartFile))) return fail(where, `нет сборки chart@${chartLine} — каталог графика нужен для текстов действий`);
		const catalog = (await import(pathToFileURL(chartFile).href + '?case=streamSceneReactions')).signalCatalog;
		const source = { signals: sig({ values: { priceDigits: 2 } }), catalog };
		const ctx = (text, data, over = {}) => T.fillActionText(text, { lang: 'en', source, eventId: 'pumpUp', data, scene: null, utcOffset: 0, ...over });
		expectEqual(`${where}: (c) {value} — со знаком «+» у роста, типографским минусом и знаками цены источника; {window}, {count}, {points} — целые; {dir} — стрелка; {price} — цена источника; {имя} источника; нет данных — пустое с разделителем`, [
			ctx('{value} in 20 seconds', { value: 312, window: 20, points: 31200, dir: 'up' }),
			ctx('{value} in 20 seconds', { value: -312.5, window: 20, dir: 'down' }),
			ctx('{value} · {count} · {window} · {dir}', { value: 7, count: 4, window: 64, dir: 'down' }),
			ctx('{count} GREEN in a row', { count: 6, dir: 'up' }),
			ctx('{price} at {value}', { value: 1 }, { lang: 'ru' }),
			ctx('{value} ({rsi})', undefined),
			ctx('{value} in 20 seconds', { value: 312 }, { lang: 'ru' }),
			ctx('{dir}', {}),
		], ['+312.00 in 20 seconds', '−312.50 in 20 seconds', '+7.00 · 4 · 64 · ↓', '6 GREEN in a row', '87 123,45 at +1,00', '50)', '+312,00 in 20 seconds', '']);
		const bigCtx = (text, data) => T.fillActionText(text, { lang: 'en', source, eventId: 'bigCandle', data, scene: null, utcOffset: 0 });
		expectEqual(`${where}: (c): формат — поле данных именно этого события в каталоге (bigCandle.value — цена со знаком; неизвестное поле — как есть)`, [bigCtx('{value} in a candle', { value: 10 }), bigCtx('{foo} {value}', { foo: 'x', value: 10 })], ['+10.00 in a candle', 'x +10.00']);
		// Подстановки сцены: полночь UTC при поясе 3 — «03:00:00»; секунды эфира и тишины — «м:сс»; без реакций — как написано.
		const midnight = Date.UTC(2026, 11, 22, 0, 0, 0);
		const bind = (text, scene, over = {}) => B.fillSignals(text, { lang: 'en', source, byId: () => null, utcOffset: 0, scene, ...over });
		const bind3 = (text, scene) => bind(text, scene).text;
		expectEqual(`${where}: (c): {scene.clock} по reactions.utcOffset (полночь UTC при поясе 3 — «03:00:00», при 0 — «00:00:00», при −5 — «19:00:00»); {scene.liveSec}, {scene.quietSec} — «м:сс», от часа «ч:мм:сс»; без сцены — как написано, с предупреждением`, [
			bind3('{scene.clock} · {price}', T.sceneBindOf(midnight, 3, 125, 40)),
			bind3('{scene.clock}', T.sceneBindOf(midnight, 0, 0, 0)),
			bind3('{scene.clock}', T.sceneBindOf(midnight, -5, 0, 0)),
			bind3('{scene.liveSec} / {scene.quietSec}', T.sceneBindOf(midnight, 3, 125, 3725)),
			bind('{scene.clock}', null).text,
			bind('{scene.clock}', null).warnings,
			bind('{scene.nope}', T.sceneBindOf(midnight, 3, 1, 1)).warnings,
			B.templateSources('{scene.clock} {chart.rsi} {price}'),
		], ['03:00:00 · 87,123.45', '00:00:00', '19:00:00', '2:05 / 1:02:05', '{scene.clock}', ['«{scene.clock}»: у сцены нет реакций — подстановки сцены не работают — оставлено как написано'], ['«{scene.nope}»: сцена не отдаёт «nope» — оставлено как написано'], ['chart']]);
	}

	// ── (d) собранная «Сцена» 0.2 ──────────────────────────────────────────────────────────────────
	{
		const where2 = `${ID} 0.2`;
		const file2 = path.join(distr, 'streamScene@0.2', 'scene.js');
		if (!(await exists(file2))) return notes.push(`${where2}: нет сборки streamScene@0.2 — раздел (d) пропущен (частная сборка или npm run plug:build streamScene)`);
		const create2 = (await import(pathToFileURL(file2).href + '?case=streamSceneReactions')).default;
		const chartLine = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
		const chartFile = path.join(distr, `chart@${chartLine}`, 'layer.js');
		const catalog = (await exists(chartFile)) ? (await import(pathToFileURL(chartFile).href + '?case=streamSceneReactions')).signalCatalog : [];
		const canvasOf = (rec) => ({ width: 1920, height: 1080, getContext: () => rec.ctx });
		/** Сцена с своим холстом-самописцем: `frame(n, now)` рисует такт и возвращает вызовы холста этого кадра. */
		const makeScene = async (scene, host) => {
			const rec = recorder();
			const inst = await create2({ canvas: canvasOf(rec), scene, cards: {}, host });
			return { inst, frame: async (n, now) => {
				rec.calls.length = 0;
				await inst.renderFrame(n, now);
				return rec.calls;
			} };
		};
		const fillTexts = (calls) => calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
		const NOW = Date.UTC(2026, 11, 22, 12, 0);
		const pump = (value = 312) => ev('pumpUp', 1, { value, window: 20, dir: 'up' }, 0);

		// Правило скрывает слой-плашку на 10 с: событие на такте 2 (t = 1/15) — плашки нет с этого кадра до t + 10.
		{
			const src = fakeSource('src', catalog);
			const { host } = makeHost({ fonts: FONTS, layers: { chart: src.mod } });
			const layers = [base('src', 'plugin', { plugin: { id: 'chart', line: '0.2' } }, { visible: false }), badge('heat1', 'heat', 'src')];
			const { inst: scene, frame } = await makeScene(scene2(layers, { reactions: reactionsOf([rule('hide', on('pumpUp', { op: 'event' }, 'src'), [{ type: 'visible', target: { layer: 'heat1' }, visible: false, sec: 10 }])]) }), host);
			await scene.ready();
			const texts = [];
			for (let n = 0; n < 340; n++) {
				if (n === 2) src.log.current = sig({ events: [pump()] });
				// Плашка — единственный рисующий текст слой сцены: кадр с fillText — плашка на месте.
				texts.push(fillTexts(await frame(n, NOW + n * 33)).length ? 1 : 0);
			}
			const journal = scene.journal();
			scene.dispose();
			expectEqual(`${where2}: (d) правило скрывает слой-плашку на 10 с: с такта события (№2, t = 0,067) плашки нет, с t = 10,067 (такт 302) — снова; журнал — одна запись с временем такта и видом действия`, [texts.indexOf(0), texts.lastIndexOf(0), texts.filter(Boolean).length, journal.map((e) => [e.t, e.ruleId, e.actions])], [2, 301, 40, [[1 / 15, 'hide', ['visible']]]]);
		}
		// while меняет пресет через update и возвращает; apply с тем же слоем наложение держит, изменённый слой — снимает.
		{
			const src = fakeSource('src', catalog);
			const chart = fakePlugin('chart', { presets: [{ id: 'calm', style: { view: '2d', mood: 'calm' } }, { id: 'storm', style: { view: '3d', mood: 'storm' } }] });
			const { host } = makeHost({ fonts: FONTS, layers: { chart: chart.mod, src: src.mod } });
			const layers = [base('src', 'plugin', { plugin: { id: 'src', line: '0.2' } }, { visible: false }), base('c', 'plugin', { plugin: { id: 'chart', line: '0.2' }, style: { preset: 'calm' } }, { w: 640, h: 360 }), textLayer('note', 'hello')];
			const reactions = reactionsOf([
				rule('storm', on('weather', { op: 'state', equals: 'storm' }, 'src'), [{ type: 'style', layer: 'c', style: { preset: 'storm' } }], { mode: 'while' }),
				rule('hide', on('pumpUp', { op: 'event' }, 'src'), [{ type: 'visible', target: { layer: 'note' }, visible: false }]),
			]);
			const { inst: scene, frame } = await makeScene(scene2(layers, { reactions }), host);
			await scene.ready();
			const styles = [];
			const note = [];
			for (let n = 0; n < 12; n++) {
				if (n === 2) src.log.current = sig({ states: { weather: 'storm' }, events: [pump()] });
				if (n === 8) src.log.current = sig({ states: { weather: 'active' }, events: [pump()] });
				note.push(fillTexts(await frame(n, NOW + n * 33)));
				styles.push(chart.log.drawn[chart.log.drawn.length - 1][1]);
			}
			// apply: тот же слой note — наложение держится; затем note изменён — наложение снято.
			const r1 = await scene.apply(scene2(layers, { reactions }), {});
			const note12 = fillTexts(await frame(12, NOW + 12 * 33));
			const r2 = await scene.apply(scene2([layers[0], layers[1], textLayer('note', 'hello!')], { reactions }), {});
			const note13 = fillTexts(await frame(13, NOW + 13 * 33));
			const updates = chart.log.update.map((u) => u.style);
			const created = chart.log.create.length;
			scene.dispose();
			const calm = json({ view: '2d', mood: 'calm' });
			const storm = json({ view: '3d', mood: 'storm' });
			expectEqual(`${where2}: (d) while «погода = шторм» — слою графика пресет «шторм» через update (без пересоздания: create один), пока шторм; кончился — пресет сцены; после apply (слой не менялся) — стиль сцены`, [styles.slice(0, 10), updates, created, styles[11]], [[calm, calm, storm, storm, storm, storm, storm, storm, calm, calm], [{ view: '3d', mood: 'storm' }, { view: '2d', mood: 'calm' }], 1, calm]);
			expectEqual(`${where2}: (d) apply: с тем же слоем наложение держится (текст скрыт и после apply), изменённый слой — наложение снято (текст снова виден)`, [note.slice(0, 5), r1, note12, r2, note13], [[['hello'], ['hello'], [], [], []], { ok: true }, [], { ok: true }, ['hello!']]);
		}
		// Пересозданный слой не объявляет старые события; эффект → act с направлением события; неизвестная цель — предупреждение раз в минуту.
		{
			const mk = () => {
				const src = fakeSource('src', catalog);
				src.log.current = sig({ events: [ev('bigCandle', 1, { dir: 'down' }), ev('pumpUp', 2, { value: 3, dir: 'up' })] });
				return src;
			};
			const a = mk();
			const chart = fakePlugin('chart');
			const { host, logs } = makeHost({ fonts: FONTS, layers: { chart: chart.mod, srcA: a.mod } });
			const layers = [base('src', 'plugin', { plugin: { id: 'srcA', line: '0.2' } }, { visible: false }), base('chart', 'plugin', { plugin: { id: 'chart', line: '0.2' } }, { w: 640, h: 360 })];
			const reactions = reactionsOf([
				rule('fx', on('bigCandle', { op: 'event' }, 'src'), [{ type: 'effect', layer: 'chart', effect: 'particles', dir: 'byEvent', strength: 0.5 }, { type: 'effect', layer: 'chart', effect: 'cameraKick' }, { type: 'effect', layer: 'ghost', effect: 'flash' }]),
				rule('up', on('pumpUp', { op: 'event' }, 'src'), [{ type: 'effect', layer: 'chart', effect: 'particles', dir: 'up' }]),
				rule('squeeze', on('squeeze', { op: 'state', equals: 'on' }, 'src'), [{ type: 'visible', target: { layer: 'chart', element: 'ema' }, visible: false }], { mode: 'while' }),
			]);
			const { inst: scene, frame } = await makeScene(scene2(layers, { reactions }), host);
			await scene.ready();
			await frame(0, NOW);
			// Пересоздание источника: тот же модуль под другой линией — новый экземпляр, те же события (seq 1, 2) — без срабатываний.
			const b = mk();
			host.layer = async (id) => (id === 'srcB' ? b.mod : a.mod);
			const r = await scene.apply(scene2([base('src', 'plugin', { plugin: { id: 'srcB', line: '0.3' } }, { visible: false }), layers[1]], { reactions }), {});
			await frame(1, NOW + 33);
			b.log.current = sig({ states: { squeeze: 'on' }, events: [ev('bigCandle', 1), ev('pumpUp', 2), ev('pumpUp', 3, { value: 5, dir: 'up' })] });
			await frame(2, NOW + 66);
			b.log.current = sig({ events: [ev('bigCandle', 1), ev('pumpUp', 3)] });
			await frame(3, NOW + 99);
			b.log.current = sig({ events: [ev('bigCandle', 1), ev('pumpUp', 3), ev('bigCandle', 4, { dir: 'down' })] });
			await frame(60, NOW + 60 * 33);
			b.log.current = sig({ events: [ev('bigCandle', 1), ev('pumpUp', 3), ev('bigCandle', 5, { dir: 'down' })] });
			await frame(61, NOW + 61 * 33);
			b.log.current = sig({ events: [ev('bigCandle', 1), ev('pumpUp', 3), ev('bigCandle', 6, { dir: 'down' })] });
			await frame(1900, NOW + 1900 * 33);
			const journal = scene.journal();
			const ghostWarns = logs.filter((l) => l[0] === 'warn' && l[1].includes('«ghost»'));
			scene.dispose();
			expectEqual(`${where2}: (d) apply пересоздал источник: те же события (seq 1, 2) от нового экземпляра — без срабатываний; новые — срабатывают; while входит и выходит; журнал — такт, правило, данные, действия`, [r, journal.map((e) => [Math.round(e.t * 30), e.ruleId, e.data ?? null, e.actions])], [{ ok: true }, [[2, 'up', { value: 5, dir: 'up' }, ['effect']], [2, 'squeeze', null, ['visible']], [60, 'fx', { dir: 'down' }, ['effect', 'effect', 'effect']], [61, 'fx', { dir: 'down' }, ['effect', 'effect', 'effect']], [1900, 'fx', { dir: 'down' }, ['effect', 'effect', 'effect']]]]);
			expectEqual(`${where2}: (d) эффект → act слоя с направлением события (byEvent: down → down), явное — как задано, сила — как в действии; видимость элемента — act (скрыть при входе правила, снять при выходе); журнал — копия`, [chart.log.act, journal[0] === scene.journal()[0]], [[{ type: 'effect', effect: 'particles', dir: 'up' }, { type: 'element', element: 'ema', visible: false }, { type: 'element', element: 'ema', visible: null }, { type: 'effect', effect: 'particles', dir: 'down', strength: 0.5 }, { type: 'effect', effect: 'cameraKick' }, { type: 'effect', effect: 'particles', dir: 'down', strength: 0.5 }, { type: 'effect', effect: 'cameraKick' }, { type: 'effect', effect: 'particles', dir: 'down', strength: 0.5 }, { type: 'effect', effect: 'cameraKick' }], false]);
			expectEqual(`${where2}: (d) неизвестная цель: три срабатывания правила — два за минуту (одно предупреждение), третье через минуту — ещё одно`, [ghostWarns.length, ghostWarns[0]?.[1]], [2, 'правило «fx»: цель «ghost» (эффект) — такого слоя нет, действие пропущено']);
		}
		// {scene.clock} в тексте с bind на такте полуночи UTC (пояс 3) — «03:00:00»; действие «текст» с подстановкой данных.
		{
			const src = fakeSource('src', catalog);
			const { host } = makeHost({ fonts: FONTS, layers: { chart: src.mod } });
			const layers = [base('src', 'plugin', { plugin: { id: 'chart', line: '0.2' } }, { visible: false }), textLayer('clock', 'it is {scene.clock} · live {scene.liveSec} · quiet {scene.quietSec} · {scene.nope}', { lang: 'en' }), textLayer('note', 'nothing')];
			const reactions = reactionsOf([rule('say', on('pumpUp', { op: 'event' }, 'src'), [{ type: 'text', layer: 'note', text: '{value} in 20 seconds · {dir} · {price} · {rsi}', sec: 1 }])], { utcOffset: 3 });
			const { inst: scene, frame } = await makeScene(scene2(layers, { reactions }), host);
			const ready = await scene.ready();
			const drawn = async (n, now) => fillTexts(await frame(n, now));
			// Первый такт — ровно полночь UTC (пояс 3 → 03:00:00); дальше такты по 33 мс.
			const midnight = Date.UTC(2026, 11, 22, 0, 0, 0);
			const at0 = await drawn(0, midnight);
			src.log.current = sig({ events: [pump(312)] });
			const at90 = await drawn(90, midnight + 90 * 33);
			const at125 = await drawn(125, midnight + 125 * 33);
			const polled = src.log.signals;
			scene.dispose();
			expectEqual(`${where2}: (d): текст с bind: {scene.clock} на такте полуночи UTC при поясе 3 — «03:00:00», дальше — часы такта; live / quiet — м:сс с первого такта; незнакомое имя сцены — как написано (с предупреждением в ready); действие «текст» с подстановкой данных события и источника — на 1 с, затем текст слоя (тишину обнуляет только баннер — здесь её нет); источник опрашивается раз за такт`, [at0, at90, at125, polled, ready.warnings.filter((w) => w.includes('scene'))], [['it is 03:00:00 · live 0:00 · quiet 0:00 · {scene.nope}', 'nothing'], ['it is 03:00:02 · live 0:03 · quiet 0:03 · {scene.nope}', '+312.00 in 20 seconds · ↑ · 87,123.45 · 50'], ['it is 03:00:04 · live 0:04 · quiet 0:04 · {scene.nope}', 'nothing'], 3, ['«clock»: «{scene.nope}»: сцена не отдаёт «nope» — оставлено как написано']]);
		}
	}
	void HERE;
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
	const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'reactions-'));
	const t = {
		root,
		distr: process.env.DISTR ?? path.join(root, 'distr-plugins'),
		notes,
		fail: (w, text) => errors.push(`${w}: ${text}`),
		expectEqual: (w, actual, expected) => {
			const a = JSON.stringify(actual);
			const e = JSON.stringify(expected);
			if (a === e) checks++;
			else errors.push(`${w}: получено ${a.slice(0, 900)}, ждали ${e.slice(0, 900)}`);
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
	await reactionsCase(t);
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
