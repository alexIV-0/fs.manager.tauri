// Витрина и прогон на истории (openspec/changes/add-stream-reactions, задачи 10.1, 10.2; design Д13). Без браузера и сети:
//   (a) витрина — `trigger(ruleId, data?)` собранной «Сцены» 0.2: правило срабатывает без условий, пауз (своей и общей) и
//       разогрева — `act` слою сразу, баннер срочный (вперёд, обрывает обычный; срочный — не обрывает, ждёт за ним), звук с
//       начала такта, наложение видимости — тем же кадром; данные — переданные или подставные (value 123, count 4,
//       window 64, dir up); правило `while` — одним показом (наложение держится, пока его не снимут); выключенное правило —
//       показывается; журнал — запись со временем последнего такта; правила нет — предупреждение (одно на id), ничего не
//       срабатывает;
//   (b) прогон на истории — `init.replay` собранной «Сцены» 0.2 с настоящим графиком 0.2 на записанных в случае свечах
//       (детерминированный ряд, поддельный Binance): слою — `mode: 'interval', from, to, duration` поверх его свойств; свечи
//       периода, разгон индикаторов и часовые для 24 ч — до первого кадра (`ready()`), за кадрами сети нет; часы такта —
//       внутри периода (правило с часами срабатывает на своём такте); шесть часов при ×30 — журнал; тот же период дважды —
//       тот же журнал; свечи хозяина в `candles` — без сети вовсе; негодный период — предупреждение, слои в своём режиме;
//       без прогона — свойства как есть.
// Запуск: npm run plugins:check или node scripts/plugin-cases/streamScene-replay.mjs.

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'streamSceneReplay';
const RATE = 44100;
const MIN = 60_000;
const HOUR = 60 * MIN;
const json = (x) => JSON.stringify(x);
const r3 = (n) => Math.round(n * 1000) / 1000;

// ── Поддельный 2D-контекст: записывает вызовы ─────────────────────────────────────────────────
function recorder(width = 1920, height = 1080) {
	const calls = [];
	const state = {};
	const target = {
		canvas: { width, height },
		letterSpacing: '0px',
		measureText: (text) => ({ width: String(text).length * 10 }),
		createLinearGradient: () => ({ addColorStop() {} }),
		createRadialGradient: () => ({ addColorStop() {} }),
		getLineDash: () => [],
		getTransform: () => null,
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
		this.rec = recorder(w, h);
	}
	getContext(kind = '2d') {
		return kind === '2d' ? this.rec.ctx : null;
	}
}
globalThis.OffscreenCanvas ??= FakeOffscreen;
globalThis.Path2D ??= FakePath2D;

const refKey = (ref) => (ref.kind === 'site-font' ? `site-font:${ref.family}` : `${ref.cardId}/${ref.field}`);
/** Источник звука: постоянный уровень длиной `length` кадров. */
function pcm(length, level) {
	return {
		length,
		read(from, count) {
			const out = new Float32Array(count * 2);
			for (let i = 0; i < count; i++) {
				const k = from + i;
				if (k >= 0 && k < length) {
					out[i * 2] = level;
					out[i * 2 + 1] = level;
				}
			}
			return out;
		},
	};
}
function makeHost({ live = true, fonts = {}, layers = {}, media = {}, audio = {}, fetch } = {}) {
	const logs = [];
	const host = {
		fps: 30,
		audioSink: true,
		async media(ref) {
			return media[refKey(ref)] ?? null;
		},
		async audio(ref) {
			return audio[refKey(ref)] ?? [];
		},
		async loadFonts(ref) {
			const r = fonts[refKey(ref)];
			if (!r) throw new Error('нет карточки шрифтов');
			return r;
		},
		fetch: fetch ?? (async () => ({ ok: false, status: 0, text: async () => '' })),
		async layer(id) {
			const mod = layers[id];
			if (!mod) throw new Error(`нет слоя ${id}`);
			return mod;
		},
		layerEnv: () => ({ host: 'site', live, fetch: host.fetch, log: (level, text) => logs.push([level, text]), signal: new AbortController().signal }),
		log: (level, text) => logs.push([level, text]),
	};
	return { host, logs };
}
const base = (id, type, props, over = {}) => ({ id, type, name: id, x: 0, y: 0, w: 1920, h: 1080, opacity: 1, visible: true, props, ...over });
const scene2 = (layers, over = {}) => ({ version: 2, canvas: { width: 1920, height: 1080, fps: 30 }, layers, ...over });
const FONTS = { 'site-font:Anton': { families: ['Anton'], failed: [] }, 'site-font:Inter Tight': { families: ['Inter Tight'], failed: [] } };
const banner = (over = {}) => base('banner', 'banner', { font: { ref: { kind: 'site-font', family: 'Anton' }, family: 'Anton' }, titleSize: 118, subtitleSize: 34, glow: true, uppercaseSubtitle: true, enterSec: 0.35 }, { x: 360, y: 60, w: 1200, h: 260, ...over });
const textLayer = (id, text) => base(id, 'text', { text, font: { ref: { kind: 'site-font', family: 'Inter Tight' }, family: 'Inter Tight' }, size: 40, color: '#FFFFFF', align: 'left', outline: null, shadow: null }, { w: 600, h: 100 });
const reactionsOf = (rules, over = {}) => ({ warmupSec: 0, globalCooldownSec: 0, sfxVolume: 0.55, banners: { max: 5, showSec: 3.3, gapSec: 0.65 }, utcOffset: 3, lang: 'en', rules, ...over });
const rule = (id, when, actions = [], over = {}) => ({ id, name: id, enabled: true, when, mode: 'once', cooldownSec: 0, priority: 50, urgent: false, actions, ...over });
const on = (signal, cond, layer = 'src') => ({ layer, signal, cond });
const sig = (events = []) => ({ ready: true, values: { price: 87123.45, priceDigits: 2, marketOpen: true }, states: { trend: 'bull' }, changes: {}, events });
const ev = (id, seq, data, t = 0) => ({ id, seq, t, ...(data ? { data } : {}) });
/** Источник-плагин с управляемыми событиями: `set(id, data)` — новое событие (seq растёт). */
function fakeSource(catalog) {
	const log = { current: sig(), seq: 0 };
	const set = (id, data) => {
		log.current = { ...log.current, events: [...log.current.events, ev(id, ++log.seq, data, 0)] };
	};
	const mod = { default: { type: 'src', create: async () => ({ draw(ctx, f) { ctx.fillRect(0, 0, f.width, f.height); }, signals() { return JSON.parse(JSON.stringify(log.current)); }, dispose() {} }) }, signalCatalog: catalog };
	return { mod, log, set };
}
/** Поддельный слой плагина с `act`: записывает create / update / act; рисует свой стиль. */
function fakePlugin(id, { presets } = {}) {
	const log = { create: [], update: [], act: [], drawn: [] };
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
			dispose() {},
		};
	};
	return { mod: { default: { type: id, create }, ...(presets ? { presets } : {}) }, log };
}

// ── Записанные свечи и поддельный Binance для прогона ──────────────────────────────────────────
/** Начало периода: 22 дек 2026, 00:00 UTC (по поясу 3 — 03:00). */
const F = Date.UTC(2026, 11, 22);
const HOURS = 6;
const SPEED = 30;
const FPS = 30;
const FROM = F;
const TO = F + HOURS * HOUR;
const DURATION = (HOURS * 3600) / SPEED;
const TICKS = Math.round(DURATION * FPS);
const BTC = { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1m', title: 'BTC / USDT', tick: 0.01 };
/** Детерминированный «шум» 0…1 по индексу. */
const noise = (i, salt) => {
	const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
	return x - Math.floor(x);
};
/** Свеча с номером i от начала периода (i < 0 — до периода): тихий ход, каждая 41-я — вверх на 95, каждая 53-я — вниз на 85. */
function candleAt(i) {
	const o = 100_000 + 300 * Math.sin(i / 23) + i * 1.5;
	let c = o + (noise(i, 1) - 0.5) * 30;
	if (i > 0 && i % 41 === 0) c = o + 95;
	if (i > 0 && i % 53 === 0) c = o - 85;
	const h = Math.max(o, c) + noise(i, 2) * 12;
	const l = Math.min(o, c) - noise(i, 3) * 12;
	return { t: F + i * MIN, o, c, h, l, v: 10 + Math.round(noise(i, 4) * 90) };
}
const candles = (from, to) => {
	const out = [];
	for (let i = from; i < to; i++) out.push(candleAt(i));
	return out;
};
/** Ответ Binance: минутные свечи периода и разгона, часовые — для строки изменения за 24 ч; считает запросы. */
function binance() {
	const calls = [];
	const kline = (c, step) => [c.t, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), c.t + step - 1];
	const hourAt = (j) => {
		const list = candles(j * 60, j * 60 + 60);
		return { t: F + j * HOUR, o: list[0].o, h: Math.max(...list.map((c) => c.h)), l: Math.min(...list.map((c) => c.l)), c: list[59].c, v: list.reduce((s, c) => s + c.v, 0) };
	};
	const fetch = async (url) => {
		calls.push(String(url));
		const u = new URL(url);
		const q = u.searchParams;
		if (!u.pathname.endsWith('/klines')) return { ok: false, status: 404, text: async () => JSON.stringify({ msg: 'нет такого адреса в подделке' }) };
		const hourly = q.get('interval') === '1h';
		const step = hourly ? HOUR : MIN;
		const start = Number(q.get('startTime') ?? 0);
		const end = Number(q.get('endTime') ?? start);
		const first = Math.ceil((start - F) / step);
		const last = Math.floor((end - F) / step);
		const list = last < first ? [] : hourly ? Array.from({ length: last - first + 1 }, (_, k) => hourAt(first + k)) : candles(first, last + 1);
		return { ok: true, status: 200, text: async () => JSON.stringify(list.map((c) => kline(c, step))) };
	};
	return { fetch, calls };
}

export default async function replayCase(t) {
	const { root, distr, expectEqual, exists, notes } = t;
	const file2 = path.join(distr, 'streamScene@0.2', 'scene.js');
	if (!(await exists(file2))) return notes.push(`${ID}: нет сборки streamScene@0.2 — случай пропущен (частная сборка или npm run plug:build streamScene)`);
	const create2 = (await import(pathToFileURL(file2).href + '?case=streamSceneReplay')).default;
	const chartLine = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
	const chartFile = path.join(distr, `chart@${chartLine}`, 'layer.js');
	const catalog = (await exists(chartFile)) ? (await import(pathToFileURL(chartFile).href + '?case=streamSceneReplay')).signalCatalog : [{ id: 'pumpUp', kind: 'event', title: { ru: 'Рывок вверх', en: 'Pump up' }, data: [{ id: 'value', title: { ru: 'Рывок', en: 'Move' }, format: 'signedPrice' }, { id: 'window', title: { ru: 'Окно, секунд', en: 'Window, seconds' }, format: 'integer' }] }, { id: 'price', kind: 'value', title: { ru: 'Цена', en: 'Price' }, format: 'price' }];
	const NOW = Date.UTC(2026, 11, 22, 12, 0);
	/** Сцена с холстом-самописцем: `frame(n)` рисует такт; `extra` — прочее `SceneInit` (`replay`). */
	const makeScene = async (scene, host, extra = {}) => {
		const rec = recorder();
		const inst = await create2({ canvas: { width: 1920, height: 1080, getContext: () => rec.ctx }, scene, cards: {}, host, ...extra });
		return { inst, frame: async (n, now = NOW + n * 33) => {
			rec.calls.length = 0;
			await inst.renderFrame(n, now);
			return rec.calls;
		} };
	};
	const texts = (calls) => calls.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
	/** Макрозадача: звук события ждёт файлы поля у хозяина. */
	const tick = () => new Promise((r) => setTimeout(r, 0));
	const SAMPLE = { value: 123, count: 4, window: 64, dir: 'up' };
	const SFX = { media: { 'sfx/pump': [{ url: 'p1.wav', name: 'p1.wav', media: { gainDb: 0 } }, { url: 'p2.wav', name: 'p2.wav', media: { gainDb: 0 } }, { url: 'p3.wav', name: 'p3.wav', media: { gainDb: 0 } }] }, audio: { 'sfx/pump': [pcm(RATE, 0.5), pcm(RATE, 0.5), pcm(RATE, 0.5)] } };

	// ── (a) витрина ─────────────────────────────────────────────────────────────────────────────────
	const whereA = `${ID}: (a) витрина`;
	{
		const src = fakeSource(catalog);
		const chart = fakePlugin('chart', { presets: [{ id: 'calm', style: { view: '2d', mood: 'calm' } }, { id: 'storm', style: { view: '3d', mood: 'storm' } }] });
		const { host, logs } = makeHost({ fonts: FONTS, layers: { chart: chart.mod, src: src.mod }, ...SFX });
		const layers = [base('src', 'plugin', { plugin: { id: 'src', line: '0.2' } }, { visible: false }), base('chart', 'plugin', { plugin: { id: 'chart', line: '0.2' }, style: { preset: 'calm' } }, { w: 640, h: 360 }), banner(), textLayer('note', 'hello')];
		// Общая пауза 60 с и пауза boom 600 с: витрина их не ждёт (обычный баннер calm поставил общую паузу на такте 3).
		const reactions = reactionsOf(
			[
				rule('calm', on('bigCandle', { op: 'event' }), [{ type: 'banner', title: 'Big {dir}' }]),
				rule(
					'boom',
					on('pumpUp', { op: 'event' }),
					[
						{ type: 'banner', title: 'Pump {value} · {dir}', subtitle: '{window} s', color: 'byDir' },
						{ type: 'sound', src: { kind: 'library-card', cardId: 'sfx', field: 'pump' }, volume: 1 },
						{ type: 'effect', layer: 'chart', effect: 'particles', dir: 'byEvent', strength: 0.5 },
						{ type: 'visible', target: { layer: 'note' }, visible: false, sec: 5 },
					],
					{ cooldownSec: 600 },
				),
				rule('storm', on('weather', { op: 'state', equals: 'storm' }), [{ type: 'style', layer: 'chart', style: { preset: 'storm' } }], { mode: 'while' }),
				rule('off', on('breakout', { op: 'event' }), [{ type: 'banner', title: 'Off rule' }], { enabled: false }),
			],
			{ globalCooldownSec: 60 },
		);
		const { inst: scene, frame } = await makeScene(scene2(layers, { reactions }), host);
		await scene.ready();
		await frame(0);
		await frame(1);
		const note0 = texts(await frame(2));
		// Обычный баннер — событием на такте 3 (3,3 с показа); затем витрина правила boom между тактами 4 и 5. Заголовок
		// баннера рисуется дважды (свечение + чёткий), подпись — заглавными; текстовый слой note — над баннером.
		src.set('bigCandle', { dir: 'down' });
		await frame(3);
		const ordinary = texts(await frame(4));
		const actBefore = chart.log.act.length;
		scene.trigger('boom');
		// Сразу после вызова, до всякого кадра: act ушёл слою с направлением подставных данных, в журнале — запись.
		const actNow = chart.log.act.slice(actBefore);
		const journalNow = scene.journal().map((e) => [Math.round(e.t * 30), e.ruleId, e.data ?? null, e.actions]);
		await tick();
		const block = await scene.audio(Math.round((4 / 30) * RATE), 2205);
		const after = texts(await frame(5));
		const afterLate = texts(await frame(12));
		// Наложение видимости — 5 с от такта вызова (4/30 + 5 = 5,133 с): на такте 153 ещё скрыт, на 155 — снова виден.
		const noteHidden = texts(await frame(153));
		const noteBack = texts(await frame(155));
		// Данные события — переданные: минус, цвет падения, act вниз; в журнале — копия переданных (пауза boom 600 с не мешает).
		scene.trigger('boom', { value: -321, dir: 'down', window: 20 });
		await frame(156);
		const custom = texts(await frame(157));
		const actCustom = chart.log.act.at(-1);
		// Правило `while` в витрине — одним показом: наложение пресета держится и на следующих тактах.
		const stylesBefore = chart.log.drawn.at(-1)[1];
		scene.trigger('storm');
		const styles = [];
		for (let n = 158; n < 170; n++) {
			await frame(n);
			styles.push(chart.log.drawn.at(-1)[1]);
		}
		// Выключенное правило — показывается; срочный баннер витрины не обрывает срочный (прошлый показ boom с 155/30 по
		// 8,467 с): встаёт первым в очередь и выходит после паузы 0,65 с — на такте 274 (9,117 с), не на 273.
		scene.trigger('off');
		const offNow = texts(await frame(170));
		const offBefore = texts(await frame(273));
		const off = texts(await frame(274));
		// Правила нет: предупреждение (одно на id), ничего не срабатывает.
		const journal1 = scene.journal().length;
		const act1 = chart.log.act.length;
		scene.trigger('nope');
		scene.trigger('nope');
		const nothing = texts(await frame(275));
		const journal = scene.journal().map((e) => [Math.round(e.t * 30), e.ruleId, e.data ?? null, e.actions]);
		const warns = logs.filter((l) => l[0] === 'warn' && l[1].includes('витрина'));
		scene.dispose();
		const calm = json({ view: '2d', mood: 'calm' });
		const storm = json({ view: '3d', mood: 'storm' });
		const pump = 'Pump +123.00 · ↑';
		expectEqual(
			`${whereA}: trigger — act слою сразу после вызова (эффект с направлением подставных данных), баннер срочный рисуется ближайшим кадром и обрывает обычный (тот уходит за 0,2 с: на такте 5 ещё виден, на 12 — нет, а не через 3,3 с), звук — с начала такта вызова (0,5 × 1 × 0,55), наложение видимости — тем же кадром и снимается через 5 с`,
			[note0, ordinary, actNow, after, afterLate, r3(block[0]), noteHidden, noteBack],
			[['hello'], ['Big ↓', 'Big ↓', 'hello'], [{ type: 'effect', effect: 'particles', dir: 'up', strength: 0.5 }], ['Big ↓', 'Big ↓', pump, pump, '64 S'], [pump, pump, '64 S'], r3(0.5 * 0.55), [], ['hello']],
		);
		expectEqual(
			`${whereA}: журнал: обычное срабатывание calm (такт 3) и показы boom — время последнего такта до вызова (4, 155), подставные данные (value 123, count 4, window 64, dir up) или копия переданных, перечень действий; storm — 157, off — 169`,
			[journalNow, actCustom, journal.slice(2)],
			[
				[
					[3, 'calm', { dir: 'down' }, ['banner']],
					[4, 'boom', SAMPLE, ['banner', 'sound', 'effect', 'visible']],
				],
				{ type: 'effect', effect: 'particles', dir: 'down', strength: 0.5 },
				[
					[155, 'boom', { value: -321, dir: 'down', window: 20 }, ['banner', 'sound', 'effect', 'visible']],
					[157, 'storm', SAMPLE, ['style']],
					[169, 'off', SAMPLE, ['banner']],
				],
			],
		);
		expectEqual(`${whereA}: данные события в тексте баннера — переданные (минус, окно), act — их направлением; note снова скрыт новым показом`, [custom, actCustom.dir], [['Pump −321.00 · ↓', 'Pump −321.00 · ↓', '20 S'], 'down']);
		expectEqual(`${whereA}: правило while в витрине — одним показом: пресет наложен и держится все следующие такты (пока его не снимут)`, [stylesBefore, styles.every((s) => s === storm), styles.length], [calm, true, 12]);
		expectEqual(
			`${whereA}: выключенное правило показывается — срочным в очередь за текущим срочным (такт 170 — ещё boom, 273 — пауза, 274 — off); правила нет — одно предупреждение на id, журнал и act без изменений, баннера нет`,
			[offNow.includes('Off rule'), offNow.includes('Pump −321.00 · ↓'), offBefore.some((s) => s.includes('Off')), off.includes('Off rule'), warns.map((w) => w[1]), scene.journal().length - journal1, chart.log.act.length - act1, nothing.some((s) => s.includes('nope'))],
			[false, true, false, true, ['витрина: правила «nope» в сцене нет — ничего не выполнено'], 0, 0, false],
		);
	}
	// Разогрев: витрина в первые warmupSec (8 с) — срабатывает; правило по условию в это время — нет.
	{
		const src = fakeSource(catalog);
		const { host } = makeHost({ fonts: FONTS, layers: { src: src.mod } });
		const reactions = reactionsOf([rule('w', on('pumpUp', { op: 'event' }), [{ type: 'banner', title: 'Warm {count}' }])], { warmupSec: 8 });
		const { inst: scene, frame } = await makeScene(scene2([base('src', 'plugin', { plugin: { id: 'src', line: '0.2' } }, { visible: false }), banner()], { reactions }), host);
		await scene.ready();
		await frame(0);
		src.set('pumpUp', { value: 50 });
		const quiet = texts(await frame(1));
		scene.trigger('w');
		const shown = texts(await frame(2));
		const journal = scene.journal().map((e) => [Math.round(e.t * 30), e.ruleId, e.data ?? null]);
		scene.dispose();
		expectEqual(`${whereA}: разогрев 8 с — событие на такте 1 не срабатывает, витрина на нём же — срабатывает (баннер на такте 2, в журнале одна запись)`, [quiet, shown, journal], [[], ['Warm 4', 'Warm 4'], [[1, 'w', SAMPLE]]]);
	}

	// ── (b) прогон на истории ──────────────────────────────────────────────────────────────────────
	const whereB = `${ID}: (b) прогон на истории`;
	{
		const chartMod = await import(pathToFileURL(chartFile).href + '?case=streamSceneReplay');
		/** Настоящий график 0.2 с записью свойств `create`. */
		const wrapChart = () => {
			const log = { create: [] };
			const mod = { ...chartMod, default: { type: chartMod.default.type, create: async (props, env) => {
				log.create.push(json(props));
				return chartMod.default.create(props, env);
			} } };
			return { mod, log };
		};
		const chartLayer = (over = {}) => base('chart', 'plugin', { plugin: { id: 'chart', line: chartLine }, instrument: BTC, style: { kind: 'candles' }, ...over }, { x: 0, y: 260, w: 1920, h: 820 });
		const rules = () => [
			rule('up', on('pumpUp', { op: 'event' }, 'chart'), [{ type: 'banner', title: 'Pump {value} in {window} s', color: 'byDir' }]),
			rule('down', on('pumpDown', { op: 'event' }, 'chart'), [{ type: 'banner', title: 'Dump {value}', color: 'byDir' }]),
			rule('big', on('bigCandle', { op: 'event' }, 'chart'), [{ type: 'banner', title: 'Big candle {dir}', color: 'byDir' }]),
			rule('morning', { scene: 'clockMin', cond: { op: 'between', from: 480, to: 1439 } }, [{ type: 'banner', title: 'Morning' }]),
		];
		const firingList = (journal) => journal.map((e) => [Math.round(e.t * 30), e.ruleId]);
		/** Прогон шести часов при ×30 целиком (такты без ожидания), офлайн-хозяин: журнал, запросы сети до и за кадрами. */
		const runReplay = async (layerProps, extra) => {
			const net = binance();
			const chart = wrapChart();
			const { host, logs } = makeHost({ live: false, fonts: FONTS, layers: { chart: chart.mod }, fetch: net.fetch });
			const { inst } = await makeScene(scene2([chartLayer(layerProps), banner()], { reactions: reactionsOf(rules()) }), host, extra);
			const ready = await inst.ready();
			const before = net.calls.length;
			const t0 = Date.now();
			for (let n = 0; n < TICKS; n++) await inst.renderFrame(n, 0);
			const ms = Date.now() - t0;
			const journal = inst.journal();
			inst.dispose();
			return { journal, list: firingList(journal), net, chart, ready, logs, before, during: net.calls.length - before, ms };
		};
		const REPLAY = { from: FROM, to: TO, speed: SPEED };
		const a = await runReplay({}, { replay: REPLAY });
		const b = await runReplay({}, { replay: REPLAY });
		const host = await runReplay({ instrument: undefined, candles: candles(0, HOURS * 60) }, { replay: REPLAY });
		const props = a.chart.log.create.length ? JSON.parse(a.chart.log.create[0]) : null;
		const count = (r, id) => r.list.filter((x) => x[1] === id).length;
		/** Запросы klines до первого кадра: интервал и [начало, конец] в минутах от начала периода (конец — до минуты). */
		const asked = a.net.calls.slice(0, a.before).map((u) => {
			const q = new URL(u).searchParams;
			return [q.get('interval'), Math.round((Number(q.get('startTime')) - F) / MIN), Math.round((Number(q.get('endTime')) - F) / MIN)];
		}).sort((x, y) => x[1] - y[1] || String(x[0]).localeCompare(String(y[0])));
		notes.push(`${ID}: прогон 6 ч при ×30 — ${TICKS} тактов за ${a.ms} мс / ${b.ms} мс, журнал ${a.journal.length} записей (рывок вверх ${count(a, 'up')}, вниз ${count(a, 'down')}, крупная свеча ${count(a, 'big')}, часы ${count(a, 'morning')}; свечи хозяина — ${host.journal.length}), повтор — ${json(a.journal) === json(b.journal) ? 'тот же журнал' : 'ДРУГОЙ журнал'}`);
		expectEqual(`${whereB}: слою графика — mode interval, from, to, duration = 6 ч / 30 = 720 с поверх его свойств (инструмент и стиль на месте); до первого кадра — свечи периода, разгон индикаторов (120 минутных до from) и часовые для 24 ч (${a.before} запросов klines), за ${TICKS} кадрами сети нет; без предупреждений`, [props && { mode: props.mode, from: props.from, to: props.to, duration: props.duration, instrument: props.instrument, kind: props.style?.kind }, asked, a.net.calls.every((u) => u.includes('/klines')), a.during, a.ready.warnings], [{ mode: 'interval', from: FROM, to: TO, duration: 720, instrument: BTC, kind: 'candles' }, [['1h', -1500, 360], ['1m', -120, 0], ['1m', 0, 360]], true, 0, []]);
		expectEqual(`${whereB}: журнал шести часов при ×30 — ${a.journal.length} записей (рывок вверх ${count(a, 'up')}, вниз ${count(a, 'down')}, крупная свеча ${count(a, 'big')}, часы ${count(a, 'morning')}); правило с часами (08:00 по поясу 3) — на такте 18000 (t = 600 с); тот же период дважды — тот же журнал; записи — по времени такта`, [a.journal.length > 0, count(a, 'up') > 0, count(a, 'down') > 0, count(a, 'big') > 0, a.list.filter((x) => x[1] === 'morning'), json(a.journal) === json(b.journal), a.list.every((x, i) => i === 0 || x[0] >= a.list[i - 1][0])], [true, true, true, true, [[18000, 'morning']], true, true]);
		// Свечи хозяина без инструмента: разгона и базы 24 ч взять не у кого (их не спросить) — журнал свой, но есть и без сети.
		expectEqual(`${whereB}: свечи хозяина в candles (без инструмента) — ни одного запроса ни до кадров, ни за ними; журнал есть (${host.journal.length} записей), правило с часами — на том же такте`, [host.before, host.during, host.journal.length > 0, host.list.filter((x) => x[1] === 'morning'), host.ready.warnings], [0, 0, true, [[18000, 'morning']], []]);
		// Негодный период — предупреждение, слои в своём режиме; без прогона — свойства как есть.
		const mk = (extra, props2) => {
			const plugin = fakePlugin('p');
			const h = makeHost({ layers: { p: plugin.mod } });
			return { plugin, h, scene: (async () => {
				const s = await makeScene(scene2([base('p', 'plugin', { plugin: { id: 'p', line: '0.1' }, ...props2 })]), h.host, extra);
				await s.inst.ready();
				await s.frame(0);
				s.inst.dispose();
				return plugin.log.create[0];
			})() };
		};
		const bad = mk({ replay: { from: TO, to: FROM, speed: 1 } }, { mode: 'interval', from: 1, to: 2, duration: 30 });
		const badProps = await bad.scene;
		const none = mk({}, { mode: 'interval', from: 1, to: 2, duration: 30 });
		const noneProps = await none.scene;
		expectEqual(`${whereB}: негодный период (to ≤ from) — предупреждение, свойства слоя как были; без прогона — свойства как есть`, [bad.h.logs.filter((l) => l[0] === 'warn').map((l) => l[1]), badProps, noneProps], [['прогон на истории: нужны from < to и speed > 0 — слои остаются в их режиме'], { mode: 'interval', from: 1, to: 2, duration: 30 }, { mode: 'interval', from: 1, to: 2, duration: 30 }]);
		// Прогон — всегда офлайн (хозяин дал `live: true`): скрытый источник правил готовится до `ready()` (`signals` такта 0
		// с часами начала периода, затем `prepare`), кадр ждёт `prepare` видимых; источник нового правила после `apply` — до
		// ответа `apply`, уже подготовленный — второй раз нет. Живой хозяин без прогона — ничего этого нет (как было).
		const primeRun = async (extra) => {
			const calls = [];
			const mkSrc = (id) => ({
				default: {
					type: id,
					create: async () => ({
						draw() {},
						signals(f) {
							calls.push(['signals', id, f.t, f.now]);
							return sig();
						},
						async prepare(f) {
							calls.push(['prepare', id, f.t]);
						},
					}),
				},
			});
			const h = makeHost({ live: true, layers: { s1: mkSrc('s1'), s2: mkSrc('s2') } });
			const layersP = [base('s1', 'plugin', { plugin: { id: 's1', line: '0.1' } }, { visible: false }), base('s2', 'plugin', { plugin: { id: 's2', line: '0.1' } })];
			const r1 = reactionsOf([rule('a', on('pumpUp', { op: 'event' }, 's1'), [])]);
			const s = await makeScene(scene2(layersP, { reactions: r1 }), h.host, extra);
			await s.inst.ready();
			const atReady = calls.splice(0);
			await s.frame(0, NOW);
			const atFrame = calls.splice(0);
			const applied = await s.inst.apply(scene2(layersP, { reactions: reactionsOf([...r1.rules, rule('b', on('pumpUp', { op: 'event' }, 's2'), [])]) }), {});
			const atApply = calls.splice(0);
			s.inst.dispose();
			return { atReady, atFrame, applied, atApply };
		};
		const primed = await primeRun({ replay: { from: FROM, to: TO, speed: SPEED } });
		const livePrime = await primeRun({});
		expectEqual(
			`${whereB}: прогон при live: true — офлайн: скрытый источник s1 до ready() (signals 0 с часами from, prepare), кадр 0 — prepare видимого s2 и опрос s1; apply с правилом по s2 — s2 готовится до ответа, s1 второй раз нет; без прогона — ни подготовки, ни prepare`,
			[primed.atReady, primed.atFrame, primed.applied, primed.atApply, livePrime.atReady, livePrime.atFrame, livePrime.atApply],
			[
				[['signals', 's1', 0, FROM], ['prepare', 's1', 0]],
				[['prepare', 's2', 0], ['signals', 's1', 0, FROM]],
				{ ok: true },
				[['signals', 's2', 0, FROM], ['prepare', 's2', 0]],
				[],
				[['signals', 's1', 0, NOW]],
				[],
			],
		);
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
	const t = {
		root,
		distr: process.env.DISTR ?? path.join(root, 'distr-plugins'),
		notes,
		fail: (w, text) => errors.push(`${w}: ${text}`),
		expectEqual: (w, actual, expected) => {
			const a = JSON.stringify(actual);
			const e = JSON.stringify(expected);
			if (a === e) checks++;
			else errors.push(`${w}: получено ${a.slice(0, 1500)}, ждали ${e.slice(0, 1500)}`);
		},
		exists: async (p) => {
			try {
				await fs.access(p);
				return true;
			} catch {
				return false;
			}
		},
	};
	await replayCase(t);
	for (const n of notes) console.log(`ℹ️  ${n}`);
	if (errors.length) {
		console.error(`❌ ${ID} — проверок: ${checks}, ошибок: ${errors.length}`);
		for (const e of errors) console.error(`  • ${e}`);
		process.exit(1);
	}
	console.log(`✅ ${ID} — проверок: ${checks}, ошибок нет`);
}
