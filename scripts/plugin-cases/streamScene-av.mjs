// Баннеры, звуки событий, приглушение и музыка (openspec/changes/add-stream-reactions, задачи 5.1, 6.1, 6.2, 8.1;
// design Д5, Д6, Д11). Без браузера и сети: чистые модули и собранная «Сцена» 0.2 на поддельном хозяине.
//   (a) очередь баннеров (`banner/queue.ts`): до 5, по 3,3 с, пауза 0,65 с; срочный встаёт вперёд и обрывает обычный
//       (тот уходит за 0,2 с); переполнение — 8 обычных за секунду, остаются 5; кадр на поддельном холсте в 0,1 / 1 /
//       3,3 / 3,6 с показа (сдвиг и масштаб, свечение цветом события, подпись заглавными, подстановки);
//       без слоя «Баннер» — предупреждение в ready();
//   (b) звуки (`reactions/sfx.ts`): случайный файл поля, не тот же подряд (зерно — правило + номер), громкость =
//       действие × общая × выравнивание; 9-й звук не начинается; блоки, нарезанные как угодно, — тот же звук, что один
//       длинный блок; звук событий в `audio()` сцены;
//   (c) приглушение (`audio.ts`): вниз за 0,15 с, назад за 0,5 с, без скачка больше шага, глубочайшее из нескольких;
//       за персонажа со звуком — до 72 %;
//   (d) музыка v2 (`MusicSchedule`): следующий трек вступает за `crossfadeSec` до начала тихого хвоста, сведение равной
//       мощности (сумма квадратов ≈ 1), громкость двух треков с разным `gainDb` одинакова; v1 (без сведения) — тот же
//       звук, что линия 0.1, байт в байт.
// Запуск: npm run plugins:check или node scripts/plugin-cases/streamScene-av.mjs.

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'streamSceneAv';
const RATE = 44100;
const json = (x) => JSON.stringify(x);

const r3 = (n) => Math.round(n * 1000) / 1000;
/** Самописец холста: вызовы, трансформация (translate / scale) и состояние (alpha, shadowBlur, font). */
function recorder(width = 1920, height = 1080) {
	const calls = [];
	const states = [];
	const stack = [];
	const state = { globalAlpha: 1, shadowBlur: 0, shadowColor: '', font: '', fillStyle: '' };
	const ops = [];
	const gradient = (calls2) => ({ addColorStop: (at, color) => calls2.push(['colorStop', r3(at), color]) });
	const target = {
		canvas: { width, height },
		measureText: (text) => ({ width: String(text).length * 10 }),
		createLinearGradient: () => gradient(ops),
		createRadialGradient: () => gradient(ops),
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
			return (...args) => {
				calls.push([String(key), ...args.map((a) => (typeof a === 'number' ? r3(a) : a))]);
				states.push({ ...state });
			};
		},
		set(_t, key, value) {
			state[key] = value;
			return true;
		},
	});
	return { ctx, calls, ops, states };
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
globalThis.OffscreenCanvas ??= FakeOffscreen;
globalThis.Path2D ??= FakePath2D;

const refKey = (ref) => (ref.kind === 'site-font' ? `site-font:${ref.family}` : `${ref.cardId}/${ref.field}`);
/** Источник звука: постоянный уровень (или функция кадра) длиной `length` кадров; считает чтения. */
function pcm(length, level) {
	return {
		length,
		reads: 0,
		read(from, count) {
			this.reads++;
			const out = new Float32Array(count * 2);
			for (let i = 0; i < count; i++) {
				const k = from + i;
				if (k < 0 || k >= length) continue;
				const v = typeof level === 'function' ? level(k) : level;
				out[i * 2] = v;
				out[i * 2 + 1] = v;
			}
			return out;
		},
	};
}
function makeHost({ fonts = {}, layers = {}, media = {}, audio = {}, audioSink = true } = {}) {
	const logs = [];
	const calls = { media: [], audio: [] };
	const host = {
		fps: 30,
		audioSink,
		async media(ref) {
			calls.media.push(refKey(ref));
			return media[refKey(ref)] ?? null;
		},
		async audio(ref) {
			calls.audio.push(refKey(ref));
			return audio[refKey(ref)] ?? [];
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
	return { host, logs, calls };
}
const base = (id, type, props, over = {}) => ({ id, type, name: id, x: 0, y: 0, w: 1920, h: 1080, opacity: 1, visible: true, props, ...over });
const scene2 = (layers, over = {}) => ({ version: 2, canvas: { width: 1920, height: 1080, fps: 30 }, layers, ...over });
const FONTS = { 'site-font:Anton': { families: ['Anton'], failed: [] }, 'site-font:Inter Tight': { families: ['Inter Tight'], failed: [] } };
const banner = (over = {}) => base('banner', 'banner', { font: { ref: { kind: 'site-font', family: 'Anton' }, family: 'Anton' }, titleSize: 118, subtitleSize: 34, glow: true, uppercaseSubtitle: true, enterSec: 0.35 }, { x: 360, y: 60, w: 1200, h: 260, ...over });
const reactionsOf = (rules, over = {}) => ({ warmupSec: 0, globalCooldownSec: 0, sfxVolume: 0.55, banners: { max: 5, showSec: 3.3, gapSec: 0.65 }, utcOffset: 3, lang: 'en', rules, ...over });
const rule = (id, when, actions = [], over = {}) => ({ id, name: id, enabled: true, when, mode: 'once', cooldownSec: 0, priority: 50, urgent: false, actions, ...over });
const on = (signal, cond, layer = 'src') => ({ layer, signal, cond });
const sig = (events = []) => ({ ready: true, values: { price: 87123.45, priceDigits: 2, marketOpen: true }, states: { trend: 'bull' }, changes: {}, events });
const ev = (id, seq, data, t = 0) => ({ id, seq, t, ...(data ? { data } : {}) });
/** Источник-плагин с управляемыми событиями: `set(seq, id, data)` — новое событие (seq растёт). */
function fakeSource(catalog) {
	const log = { signals: 0, current: sig(), seq: 0 };
	const set = (id, data) => {
		log.current = { ...log.current, events: [...log.current.events, ev(id, ++log.seq, data, 0)] };
	};
	const mod = { default: { type: 'src', create: async () => ({ draw(ctx, f) { ctx.fillRect(0, 0, f.width, f.height); }, signals() { log.signals++; return JSON.parse(JSON.stringify(log.current)); }, dispose() {} }) }, signalCatalog: catalog };
	return { mod, log, set };
}

export default async function avCase(t) {
	const { root, distr, fail, expectEqual, exists, notes, loadTs } = t;
	const where = ID;
	const Q = await loadTs('plugins-dev/streamScene/banner/queue.ts', 'av-queue');
	const X = await loadTs('plugins-dev/streamScene/reactions/sfx.ts', 'av-sfx');
	const A = await loadTs('plugins-dev/streamScene/audio.ts', 'av-audio');
	const CFG = { max: 5, showSec: 3.3, gapSec: 0.65 };
	const item = (title, urgent = false) => ({ title, subtitle: 'in 20 seconds', color: urgent ? '#FFC24B' : '#FFFFFF', urgent, ruleId: title });

	// ── (a) очередь баннеров ────────────────────────────────────────────────────────────────────────
	{
		// Обычный: сразу на экран, 3,3 с, пауза 0,65 с, следующий.
		let q = Q.emptyQueue();
		q = Q.pushBanner(q, item('A'), 0, CFG).state;
		q = Q.pushBanner(q, item('B'), 0.5, CFG).state;
		const a0 = Q.bannerView(Q.stepQueue(q, 0, CFG), 0, 0.35);
		const aEnd = Q.stepQueue(q, 3.3, CFG);
		const gap = Q.stepQueue(q, 3.5, CFG);
		const bStart = Q.stepQueue(q, 3.95, CFG);
		expectEqual(`${where}: (a) очередь: первый баннер — сразу (появление с 0), висит до 3,3 с (в 3,3 — уже кончился), пауза 0,65 с, второй — с 3,95 с`, [a0.current?.item.title, a0.current?.enter, aEnd.current?.title ?? null, gap.current?.title ?? null, r3(gap.nextAt), bStart.current?.title, bStart.current?.shownFrom], ['A', 0, null, null, 3.95, 'B', 3.95]);
		// Срочный посреди обычного: NEW HIGH уходит (0,2 с), срочный сразу, обычные из очереди — после него.
		q = Q.emptyQueue();
		q = Q.pushBanner(q, item('NEW HIGH'), 0, CFG).state;
		q = Q.pushBanner(q, item('B'), 0.2, CFG).state;
		q = Q.pushBanner(q, item('C'), 0.3, CFG).state;
		q = Q.pushBanner(q, item('TAKE PROFIT', true), 1.0, CFG).state;
		const v1 = Q.bannerView(q, 1.0, 0.35);
		const v12 = Q.bannerView(Q.stepQueue(q, 1.2, CFG), 1.2, 0.35);
		const after = Q.stepQueue(q, 4.3, CFG);
		const next = Q.stepQueue(q, 4.95, CFG);
		expectEqual(`${where}: (a) срочный посреди обычного: NEW HIGH уходит (виден уходящим в 1,0 и 1,2 с, с 1,2 — только срочный), TAKE PROFIT сразу, обычные из очереди — после него`, [v1.current?.item.title, v1.leaving?.item.title, v12.current?.item.title, v12.leaving?.item.title ?? null, q.queue.map((b) => b.title), after.current?.title ?? null, next.current?.title], ['TAKE PROFIT', 'NEW HIGH', 'TAKE PROFIT', null, ['B', 'C'], null, 'B']);
		// Срочные — вперёд ordinary: в очереди срочные раньше обычных.
		// Текущий — срочный (обычный оно обрезало бы): новые срочные встают перед обычными в очереди.
		q = Q.emptyQueue();
		q = Q.pushBanner(q, item('U1', true), 0, CFG).state;
		for (const title of ['B', 'C']) q = Q.pushBanner(q, item(title), 0.1, CFG).state;
		q = Q.pushBanner(q, item('U2', true), 0.2, CFG).state;
		q = Q.pushBanner(q, item('D'), 0.3, CFG).state;
		expectEqual(`${where}: (a) срочный в очереди встаёт перед обычными (текущий — срочный)`, [q.current?.title, q.queue.map((b) => b.title)], ['U1', ['U2', 'B', 'C', 'D']]);
		// Переполнение: 8 обычных за секунду — остаются 5 (старейшие не показанные отброшены).
		q = Q.emptyQueue();
		const dropped = [];
		for (let i = 0; i < 8; i++) {
			const r = Q.pushBanner(q, item(`B${i}`), i / 10, CFG);
			if (r.dropped) dropped.push(r.dropped.title);
			q = r.state;
		}
		expectEqual(`${where}: (a) переполнение: 8 обычных за секунду — текущий и 5 в очереди, лишние отброшены`, [q.current?.title, q.queue.map((b) => b.title), dropped], ['B0', ['B3', 'B4', 'B5', 'B6', 'B7'], ['B1', 'B2']]);
		// Тот же ряд поступлений — та же очередь.
		const again = (() => {
			let z = Q.emptyQueue();
			for (let i = 0; i < 8; i++) z = Q.pushBanner(z, item(`B${i}`), i / 10, CFG).state;
			return z;
		})();
		expectEqual(`${where}: (a) очередь — функция поступлений: тот же ряд дважды — та же очередь`, json(again) === json(q), true);
	}

	// ── собранная «Сцена» 0.2 ──────────────────────────────────────────────────────────────────────
	{
		const where2 = `${ID} 0.2`;
		const file2 = path.join(distr, 'streamScene@0.2', 'scene.js');
		const file1 = path.join(distr, 'streamScene@0.1', 'scene.js');
		if (!(await exists(file2))) return notes.push(`${where2}: нет сборки streamScene@0.2 — раздел сцены пропущен`);
		const create2 = (await import(pathToFileURL(file2).href + '?case=streamSceneAv')).default;
		const chartLine = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
		const chartFile = path.join(distr, `chart@${chartLine}`, 'layer.js');
		const catalog = (await exists(chartFile)) ? (await import(pathToFileURL(chartFile).href + '?case=streamSceneAv')).signalCatalog : [{ id: 'pumpUp', kind: 'event', title: { ru: 'Рывок вверх', en: 'Pump up' }, data: [{ id: 'value', title: { ru: 'Рывок', en: 'Move' }, format: 'signedPrice' }, { id: 'window', title: { ru: 'Окно, секунд', en: 'Window, seconds' }, format: 'integer' }] }, { id: 'price', kind: 'value', title: { ru: 'Цена', en: 'Price' }, format: 'price' }];
		const T0 = Date.UTC(2026, 11, 22, 12, 0);
		const makeScene = async (scene, host) => {
			const rec = recorder();
			const inst = await create2({ canvas: { width: 1920, height: 1080, getContext: () => rec.ctx }, scene, cards: {}, host });
			let lastStates = [];
			return { inst, rec, frame: async (n, now = T0 + n * 33) => {
				rec.calls.length = 0;
				rec.states.length = 0;
				await inst.renderFrame(n, now);
				lastStates = rec.states.slice();
				return rec.calls;
			}, statesOf: () => lastStates };
		};
		const texts = (calls) => calls.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));

		// Кадры баннера в 0,1 / 1 / 3,3 / 3,6 с показа: появление (альфа и масштаб растут, сдвиг вверх), полный, уход (альфа падает).
		{
			const src = fakeSource(catalog);
			const { host } = makeHost({ fonts: FONTS, layers: { chart: src.mod } });
			const layers = [base('src', 'plugin', { plugin: { id: 'chart', line: '0.2' } }, { visible: false }), banner()];
			const reactions = reactionsOf([rule('pump', on('pumpUp', { op: 'event' }), [{ type: 'banner', title: 'BULL RUN!', subtitle: '{value} in 20 seconds', color: 'byDir' }])]);
			const { inst: scene, frame, statesOf } = await makeScene(scene2(layers, { reactions }), host);
			const ready = await scene.ready();
			await frame(0);
			await frame(1);
			src.set('pumpUp', { value: 312, window: 20, dir: 'up' });
			await frame(2);
			// t показа = такт − 2: 0,1 с → такт 5; 1 с → 32; 3,3 с → 101 (кончился); 3,6 с → 110.
			/** Кадр показа: состояние холста в момент первой подписи (альфа, свечение) и геометрия (масштаб, сдвиг). */
			const shot = async (n) => {
				const calls = await frame(n);
				const states = statesOf(n);
				const t = (n - 2) / 30;
				const fills = texts(calls);
				const firstText = calls.findIndex((c) => c[0] === 'fillText');
				const st = firstText >= 0 ? states[firstText] : null;
				const scales = calls.filter((c) => c[0] === 'scale').map((c) => c.slice(1).map(r3));
				const translates = calls.filter((c) => c[0] === 'translate').map((c) => c.slice(1).map(r3));
				return { t: r3(t), fills, alpha: st ? r3(st.globalAlpha) : null, scale: scales[0] ?? null, translate: translates[0] ?? null, blur: st ? r3(st.shadowBlur) : null, color: st ? st.shadowColor : null, font: st ? st.font : null };
			};
			// Появление за 0,35 с: e(t) = 1 − (1 − t/0,35)³; альфа = e, масштаб 0,86 + 0,14·e, сдвиг (1 − e)·0,12·260 вниз.
			const ease = (sec) => 1 - (1 - Math.min(1, sec / 0.35)) ** 3;
			const s01 = await shot(5);
			const s1 = await shot(32);
			const s33 = await shot(101);
			const s36 = await shot(110);
			const e01 = ease(0.1);
			// Без слоя «Баннер»: правило с баннером — предупреждение в ready().
			const { host: host2 } = makeHost({ fonts: FONTS, layers: { chart: src.mod } });
			const noLayer = await create2({ canvas: { width: 1920, height: 1080, getContext: () => recorder().ctx }, scene: scene2([layers[0]], { reactions }), cards: {}, host: host2 });
			const warnNoLayer = (await noLayer.ready()).warnings;
			noLayer.dispose();
			scene.dispose();
			expectEqual(`${where2}: (a) кадр баннера: в 0,1 с — въезжает (альфа ${s01.alpha} < 1, масштаб ${s01.scale} < 1, сдвиг вниз), свечение цветом события (#22E3A1 по dir up), заголовок крупным кеглем, подпись заглавными с подстановкой; в 1 с — полный (альфа 1, масштаб 1, сдвиг 0); в 3,3 с — кончился (пусто); в 3,6 с — пусто`, [s01, s1, s33.fills, s36.fills], [
				{ t: 0.1, fills: ['BULL RUN!', 'BULL RUN!', '+312.00 IN 20 SECONDS'], alpha: r3(e01), scale: [r3(0.86 + 0.14 * e01), r3(0.86 + 0.14 * e01)], translate: [960, r3(190 + (1 - e01) * 0.12 * 260)], blur: r3(118 * 0.45), color: '#22E3A1', font: '118px "Anton", sans-serif' },
				{ t: 1, fills: ['BULL RUN!', 'BULL RUN!', '+312.00 IN 20 SECONDS'], alpha: 1, scale: [1, 1], translate: [960, 190], blur: r3(118 * 0.45), color: '#22E3A1', font: '118px "Anton", sans-serif' },
				[],
				[],
			]);
			expectEqual(`${where2}: (a) без слоя «Баннер» — предупреждение в ready(); с ним — предупреждений нет`, [ready.warnings, warnNoLayer], [[], ['в сцене нет слоя «Баннер» — баннеры правил не показываются']]);
		}
		// (b) звуки: файл поля без повтора подряд, 9-й не начинается, склейка блоков = один длинный блок; громкость с выравниванием.
		{
			const field = { ref: { kind: 'library-card', cardId: 'sfx', field: 'pump' }, sources: [pcm(4410, 0.5), pcm(4410, 0.25), pcm(4410, 0.125)], gainDb: [0, 0, 0] };
			const picks = [];
			let st = X.initialSfx();
			for (let count = 1; count <= 12; count++) {
				const r = X.pushSfx(st, field, 'rule-a', count, 0, 1, 1);
				st = r.state;
				picks.push(r.file);
			}
			const repeats = picks.filter((f, i) => i > 0 && f !== null && f === picks[i - 1]).length;
			const same = (() => {
				let z = X.initialSfx();
				const out = [];
				for (let count = 1; count <= 12; count++) {
					const r = X.pushSfx(z, field, 'rule-a', count, 0, 1, 1);
					z = r.state;
					out.push(r.file);
				}
				return json(out) === json(picks);
			})();
			// 9 звуков: 8 играют, 9-й не начинается.
			let s8 = X.initialSfx();
			const started = [];
			for (let i = 0; i < 9; i++) {
				const r = X.pushSfx(s8, field, `r${i}`, 1, i * 441, 1, 1);
				s8 = r.state;
				started.push(r.file);
			}
			const mixed8 = await X.mixSfx(s8, 0, 4410);
			const active8 = s8.active.length;
			// Склейка: блоки 1000 + 2410 против одного 3410.
			let one = X.initialSfx();
			one = X.pushSfx(one, field, 'glue', 1, 0, 1, 1).state;
			const long = (await X.mixSfx(one, 0, 3410)).out;
			const part1 = (await X.mixSfx(one, 0, 1000)).out;
			one = (await X.mixSfx(one, 0, 1000)).state;
			const part2 = (await X.mixSfx(one, 1000, 2410)).out;
			let equal = true;
			for (let i = 0; i < long.length; i++) if (Math.abs(long[i] - (i < part1.length ? part1[i] : part2[i - part1.length])) > 1e-9) equal = false;
			// Громкость: действие 0,8 × общая 0,55 × выравнивание +6 дБ.
			const g = X.gainOfDb(6);
			const withGain = X.pushSfx(X.initialSfx(), { ...field, gainDb: [6, 6, 6] }, 'g', 1, 0, 0.8, 0.55).state.active[0].gain;
			expectEqual(`${where}: (b) файл поля без повтора подряд (первые 8: ${picks.slice(0, 8).join('')}), то же зерно — тот же ряд; 9 звуков — начинают 8 (дальше null), играют 8; блоки 1000 + 2410 = один 3410; громкость 0,8 × 0,55 × +6 дБ = ${r3(withGain)}`, [picks.slice(0, 8).every((f) => f !== null), picks.slice(8).every((f) => f === null), repeats, same, started.filter((f) => f !== null).length, active8, mixed8.out !== null && mixed8.out[0] > 0, equal, r3(withGain)], [true, true, 0, true, 8, 8, true, true, r3(0.8 * 0.55 * g)]);
			// Звук в `audio()` сцены: событие на такте 2 — звук с начала такта срабатывания, с громкостью действия.
			{
				const src = fakeSource(catalog);
				const { host, calls } = makeHost({ fonts: FONTS, layers: { chart: src.mod }, media: { 'sfx/pump': [{ url: 'p1.wav', name: 'p1.wav', media: { gainDb: 0 } }, { url: 'p2.wav', name: 'p2.wav', media: { gainDb: 0 } }, { url: 'p3.wav', name: 'p3.wav', media: { gainDb: 0 } }] }, audio: { 'sfx/pump': [pcm(2205, 0.5), pcm(2205, 0.5), pcm(2205, 0.5)] } });
				const layers = [base('src', 'plugin', { plugin: { id: 'chart', line: '0.2' } }, { visible: false }), banner()];
				const reactions = reactionsOf([rule('pump', on('pumpUp', { op: 'event' }), [{ type: 'sound', src: { kind: 'library-card', cardId: 'sfx', field: 'pump' }, volume: 1 }])]);
				const { inst: scene, frame } = await makeScene(scene2(layers, { reactions }), host);
				await scene.ready();
				await frame(0);
				await frame(1);
				src.set('pumpUp', { value: 312 });
				await frame(2);
				await new Promise((r) => setTimeout(r, 0));
				const block = await scene.audio(Math.round((2 / 30) * RATE), 2205);
				const level = r3(block[0]);
				const late = await scene.audio(Math.round((2 / 30) * RATE) + 2205, 4410);
				scene.dispose();
				expectEqual(`${where2}: (b) звук события в звуке сцены: с начала такта срабатывания, уровень = 0,5 × действие 1 × общая 0,55 (${level}); после конца файла — тишина; поле запрошено у хозяина один раз`, [level, late[0], calls.audio.filter((k) => k === 'sfx/pump').length], [r3(0.5 * 0.55), 0, 1]);
			}
		}
		// (c) приглушение: вниз за 0,15 с, назад за 0,5 с, глубочайшее из нескольких; за персонажа со звуком.
		{
			const ducks = [{ level: 0.3, from: 1.0, until: 2.0 }, { level: 0.6, from: 1.2, until: 2.5 }];
			const gains = new Float32Array(3 * RATE);
			let st = null;
			for (let from = 0; from < gains.length; from += 4410) {
				const r = A.duckBlock(st, (t) => A.duckTarget(ducks, t, null), from, 4410, RATE);
				st = r.state;
				gains.set(r.gains, from);
			}
			const at = (sec) => r3(gains[Math.round(sec * RATE)]);
			let maxStep = 0;
			for (let i = 1; i < gains.length; i++) maxStep = Math.max(maxStep, Math.abs(gains[i] - gains[i - 1]));
			// Вниз — от 1 до уровня за 0,15 с (шаг (1 − уровень)/0,15 с); вверх — от достигнутой глубины до 1 за 0,5 с.
			const charGains = A.duckBlock(null, (t) => A.duckTarget([], t, 0.72), 0, Math.round(0.3 * RATE), RATE).gains;
			let maxDown = 0;
			for (let i = 1; i < gains.length; i++) if (gains[i - 1] > gains[i]) maxDown = Math.max(maxDown, gains[i - 1] - gains[i]);
			expectEqual(`${where}: (c) приглушение: до 1,0 с — 1; к 1,15 с — 0,3; с 1,2 с — глубочайшее 0,3 (не 0,6); с 2,0 с — вверх к 0,6 тем же темпом (в 2,1 и 2,35 — между 0,3 и 0,6); после 2,5 с — назад к 1 от достигнутой глубины за 0,5 с (в 2,74 — между, к 3,0 — 1); шаг вниз не больше (1 − 0,3)/0,15 с; за персонажа со звуком — к 0,72 за 0,15 с (в 0,14 — выше 0,72, в 0,16 — 0,72)`, [at(0.99), at(1.15), at(1.3), at(2.1) > 0.3 && at(2.1) < 0.6, at(2.35) > 0.3 && at(2.35) < 0.6, at(2.74) > 0.6 && at(2.74) < 1, at(2.99), maxDown <= ((1 - 0.3) / (A.DUCK_DOWN_SEC * RATE)) * 1.001, r3(charGains[Math.round(0.14 * RATE)]) > 0.72, r3(charGains[Math.round(0.16 * RATE)])], [1, 0.3, 0.3, true, true, true, 1, true, true, 0.72]);
			// В сцене: действие «приглушить» 0,5 на 1 с — музыка на 0,5 за 0,15 с и обратно за 0,5 с; звук события не приглушается.
			{
				const src = fakeSource(catalog);
				const { host } = makeHost({ fonts: FONTS, layers: { chart: src.mod }, media: { 'm/tracks': [{ url: 'a.mp3', name: 'a.mp3' }] }, audio: { 'm/tracks': [pcm(RATE * 600, 0.2)], 'sfx/pump': [pcm(4410, 0.5)] } });
				const layers = [base('src', 'plugin', { plugin: { id: 'chart', line: '0.2' } }, { visible: false }), banner(), base('music', 'audio', { src: { kind: 'library-card', cardId: 'm', field: 'tracks' }, volume: 0.5, onlyWhenNoVideoAudio: false }, { w: 0, h: 0 })];
				const reactions = reactionsOf([
					rule('duck', on('pumpUp', { op: 'event' }), [{ type: 'duck', level: 0.5, sec: 1 }, { type: 'sound', src: { kind: 'library-card', cardId: 'sfx', field: 'pump' }, volume: 0.4 }]),
				]);
				const { inst: scene, frame } = await makeScene(scene2(layers, { reactions }), host);
				await scene.ready();
				const levels = [];
				for (let n = 0; n <= 75; n++) {
					if (n === 20) src.set('pumpUp', { value: 1 });
					await frame(n);
					await new Promise((r) => setTimeout(r, 0));
					const block = await scene.audio(Math.round((n / 30) * RATE), 1470);
					levels.push(r3(block[0]));
				}
				scene.dispose();
				// Музыка 0,2 × 0,5 = 0,1; звук 0,5 × 0,4 × 0,55 = 0,11 (0,1 с — такты 20–22, не приглушается); приглушение 0,5 с такта 20
				// (0,667 с) на 1 с (до такта 50): музыка к 0,05 за 0,15 с (такт 25); после — назад к 0,1 за 0,5 с (такт 65).
				const l = (n) => levels[n];
				expectEqual(`${where2}: (c) в сцене: музыка 0,1; с такта срабатывания — звук события 0,11 сверху (0,21), музыка идёт вниз (0,199, 0,188); звук кончился (такт 23 — музыка одна, ещё идёт вниз); к такту 25 — 0,05; держится до такта 50; назад к 0,1 к такту 65`, [r3(l(19)), r3(l(20)), Math.abs(l(21) - 0.199) < 0.002, Math.abs(l(22) - 0.188) < 0.002, r3(l(23)) < 0.078 && r3(l(23)) > 0.06, r3(l(25)), r3(l(49)), r3(l(55)) > 0.05 && r3(l(55)) < 0.1, r3(l(65)), r3(l(75))], [0.1, 0.21, true, true, true, 0.05, 0.05, true, 0.1, 0.1]);
			}
		}
		// (d) музыка v2: тихий хвост, равная мощность, громкость по разбору; v1 — как линия 0.1.
		{
			// Два трека по 30 с, у обоих тихий хвост 6 с (порядок — по зерну: первый может быть любым): первый звучит до 24 с,
			// второй вступает за 3 с до тишины — с 21 с, сведение — [21, 24) с.
			const lengths = [30 * RATE, 30 * RATE];
			const tails = [6 * RATE, 6 * RATE];
			const sch = new A.MusicSchedule(lengths, tails, 3 * RATE, [1, 1], 'music');
			sch.order(3);
			const [A_, B_] = sch.tracks;
			const at05 = sch.pieces(Math.round(0.5 * RATE), 4410).map((p) => [p.file, p.fade]);
			const at225 = sch.pieces(Math.round(22.5 * RATE), 4410).map((p) => [p.file, p.fade, r3(p.from / RATE)]);
			const at25 = sch.pieces(Math.round(25 * RATE), 4410).map((p) => [p.file, p.fade, r3(p.from / RATE)]);
			const starts = [r3(sch.starts[0] / RATE), r3(sch.starts[1] / RATE)];
			// Равная мощность: сумма квадратов коэффициентов по кадрам сведения = 1; тишина A (4–10 с) не играет.
			let worst = 0;
			let silentA = 0;
			for (let pos = RATE; pos < 30 * RATE; pos += 441) {
				const ps = sch.pieces(pos, 1);
				let sum = 0;
				for (const p of ps) {
					sum += A.pieceGain(p, 0) ** 2;
					if (p.file === A_ && p.from >= 24 * RATE) silentA++;
				}
				worst = Math.max(worst, Math.abs(sum - 1));
			}
			// Громкость по разбору (спека: трек A +6 дБ, трек B −4 дБ, громкость слоя 0,35): источник A тише в 10^(6/20),
			// B громче в 10^(4/20) — после выравнивания оба на 0,35.
			const g = new A.MusicSchedule([RATE, RATE], [0, 0], 0, [A.gainOfDb(6), A.gainOfDb(-4)], 'g');
			const gPieces = [...g.pieces(0, 10), ...g.pieces(RATE, 10)].map((p) => r3(0.35 * (p.file === 0 ? 0.5 : 0.5 * 10 ** (10 / 20)) * A.pieceGain(p, 0)));
			// v1: без сведения и хвостов — TrackSchedule и MusicSchedule дают одинаковые куски; звук v1-сцены — как линия 0.1.
			const ts = new A.TrackSchedule([3000, 2000, 2500], 'music');
			const ms = new A.MusicSchedule([3000, 2000, 2500], [0, 0, 0], 0, [1, 1, 1], 'music');
			const samePieces = json(ts.segments(0, 8000)) === json(ms.pieces(0, 8000).map((p) => ({ file: p.file, from: p.from, outFrom: p.outFrom, count: p.count })));
			let v1 = null;
			if (await exists(file1)) {
				const create1 = (await import(pathToFileURL(file1).href + '?case=streamSceneAv')).default;
				const media = { 'm/tracks': [{ url: 'a.mp3', name: 'a.mp3' }, { url: 'b.mp3', name: 'b.mp3' }, { url: 'c.mp3', name: 'c.mp3' }] };
				const audio = { 'm/tracks': [pcm(3000, 0.1), pcm(2000, 0.2), pcm(2500, 0.3)] };
				const v1Layers = [base('music', 'audio', { src: { kind: 'library-card', cardId: 'm', field: 'tracks' }, volume: 1, onlyWhenNoVideoAudio: false }, { w: 0, h: 0 })];
				const v1Scene = { version: 1, canvas: { width: 1920, height: 1080, fps: 30 }, layers: v1Layers };
				const run = async (create) => {
					const { host } = makeHost({ media, audio });
					const s = await create({ canvas: { width: 1920, height: 1080, getContext: () => recorder().ctx }, scene: v1Scene, cards: {}, host });
					await s.ready();
					for (let n = 0; n < 10; n++) await s.renderFrame(n, T0 + n * 33);
					const a = Buffer.from((await s.audio(0, 8000)).buffer).toString('base64');
					const b = Buffer.from((await s.audio(8000, 8000)).buffer).toString('base64');
					s.dispose();
					return a + '|' + b;
				};
				const one = await run(create1);
				v1 = [one === (await run(create2)), one.length];
			}
			notes.push(`${where}: (d) сведение: порядок первых ${json(sch.tracks)}, начала ${json(starts)} с; на 0,5 с — ${json(at05)}; на 22,5 с — ${json(at225)}; на 25 с — ${json(at25)}; равная мощность — худшее отклонение суммы квадратов от 1: ${r3(worst)}; кусков тишины первого: ${silentA}; громкость по разбору: ${json(gPieces)}; v1-звук линия 0.1 = линия 0.2: ${json(v1)}`);
			expectEqual(`${where}: (d) тихий хвост 6 с, сведение 3 с: на 0,5 с — один первый трек; второй вступает за 3 с до начала тишины (с 21 с; на 22,5 с — первый выходит, второй входит); на 25 с — только второй; тишина первого не играет; сведение равной мощности (сумма квадратов = 1 на всех 30 с); громкость по разбору: +6 дБ и −4 дБ при 0,35 — одинаковы; без сведения и хвостов — те же куски, что v1-расписание; v1-звук линии 0.2 байт в байт как 0.1`, [starts, at05, at225, at25, silentA, r3(worst) < 1e-3, gPieces[0] === gPieces[1], samePieces, v1], [[0, 21], [[A_, null]], [[A_, 'out', 22.5], [B_, 'in', 1.5]], [[B_, null, 4]], 0, true, true, true, [true, v1[1]]]);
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
	const notesOut = [];
	const esbuild = (await import('module')).createRequire(path.join(root, 'package.json'))('esbuild');
	const os = await import('os');
	const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'av-'));
	const t = {
		root,
		distr: process.env.DISTR ?? path.join(root, 'distr-plugins'),
		notes: notesOut,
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
	await avCase(t);
	for (const n of notesOut) console.log(`ℹ️  ${n}`);
	if (errors.length) {
		console.error(`❌ ${ID} — проверок: ${checks}, ошибок: ${errors.length}`);
		for (const e of errors) console.error(`  • ${e}`);
		await fs.rm(tmp, { recursive: true, force: true });
		process.exit(1);
	}
	console.log(`✅ ${ID} — проверок: ${checks}, ошибок нет`);
	await fs.rm(tmp, { recursive: true, force: true });
}
