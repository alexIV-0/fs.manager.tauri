// Линии индикаторов графика и данные слоя signals(frame) + signalCatalog
// (openspec/changes/add-scene-widgets задачи 3.1–3.5, 5.1–5.2; add-chart-3d 6.1). Без браузера и сети:
// ответы Binance — поддельные, холст записывает вызовы.
//   (a) чистые модули market/ против «наивных» расчётов, написанных здесь же и не зависящих от модуля
//       (EMA, SMA, RSI и ATR по Уайлдеру, полосы Боллинджера, числа кадра, состояния с гистерезисом);
//   (b) стиль: группа «Индикаторы», умолчания, поля линий — при включённых линиях в обоих видах (в 3D — с 6.2),
//       «Полоса в 3D» — только в объёмном виде; встроенный «Den 3D» — линии включены, как у образца;
//   (c) нарисованная линия и данные кадра — одни числа: последняя точка быстрой и медленной линии и кромок
//       полосы (через шкалу цен кадра) равны signals(frame).values того же кадра; элементы bollinger и ema;
//   (d) детерминизм: два прогона и кадры в обратном порядке (t = 12, 3, 12) — те же данные и вызовы холста;
//   (e) живой режим: поддельная лента сделок — цена и тик в данных кадра, «нет обновлений» через 31 с;
//   (f) без данных: ролик без свечей, живой режим до истории и с отказом источника — пустые значения без падения;
//   (g) разгон ролика: 120 свечей до from — RSI и тренд на первом кадре не null; отказ разгона — кадр рисуется;
//   (h) каталог: каждое id значений и состояний кадра есть в signalCatalog, подписи ru и en непустые.
// Запуск: npm run plugins:check или node scripts/plugin-cases/chart-market.mjs.

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'chartMarket';
const MIN = 60_000;
const S = 1_000;
/** Начало периода: 20 дек 2026, 00:00 UTC. */
const F = Date.UTC(2026, 11, 20);
const DURATION = 120;
const FRAME = { width: 1920, height: 1080, pixelRatio: 1 };
const BTC = { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1m', title: 'BTC / USDT', tick: 0.01 };
const CLOSE = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

/** Детерминированный «шум» 0…1 по индексу (одни свечи в периоде и в разгоне — по индексу, не по списку). */
const noise = (i, salt) => {
	const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
	return x - Math.floor(x);
};
/** Свеча с номером i от начала периода (i < 0 — разгон). */
function candleAt(i) {
	const o = 100_000 + Math.sin(i / 7) * 300 + i * 2;
	const c = o + (noise(i, 1) - 0.48) * 40;
	const h = Math.max(o, c) + noise(i, 2) * 15;
	const l = Math.min(o, c) - noise(i, 3) * 15;
	return { t: F + i * MIN, o, c, h, l, v: 10 + Math.round(noise(i, 4) * 90) };
}
const candles = (from, to) => {
	const out = [];
	for (let i = from; i < to; i++) out.push(candleAt(i));
	return out;
};
const PERIOD = candles(0, 120);

/**
 * Ответ Binance: минутные свечи по startTime / endTime (период, разгон — свечи с i < 0, история живого режима —
 * у «сейчас»), тикер 24 ч. `warmStatus` — ответ на разгон (свечи до начала периода).
 */
function binance({ warmStatus = 200, ticker = { openPrice: '100000.00000000', closeTime: F } } = {}) {
	const kline = (c) => [c.t, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), c.t + MIN - 1];
	return (url) => {
		const u = new URL(url);
		const q = u.searchParams;
		if (u.pathname.endsWith('/ticker/24hr')) return ticker ? { status: 200, body: ticker } : { status: 404, body: { msg: 'no ticker' } };
		if (!u.pathname.endsWith('/klines')) return { status: 404, body: { msg: 'нет такого адреса в подделке' } };
		const end = Number(q.get('endTime') ?? Date.now());
		const start = Number(q.get('startTime') ?? end - 400 * MIN);
		const first = Math.ceil((start - F) / MIN);
		// Биржа не отдаёт свечу будущего: последняя — текущая (формирующаяся) минута.
		const last = Math.min(Math.floor((end - 1 - F) / MIN), Math.floor((Date.now() - F) / MIN));
		if (last < 0) return warmStatus === 200 ? { status: 200, body: candles(first, last + 1).map(kline) } : { status: warmStatus, body: { msg: 'история недоступна' } };
		return { status: 200, body: candles(first, last + 1).map(kline) };
	};
}

function makeEnv(route, over = {}) {
	const calls = [];
	const logs = [];
	const env = {
		host: 'site',
		live: false,
		async fetch(url) {
			calls.push(url);
			const res = route(url);
			return { ok: res.status >= 200 && res.status < 300, status: res.status, text: async () => JSON.stringify(res.body) };
		},
		log: (level, text) => logs.push([level, text]),
		signal: new AbortController().signal,
		...over,
	};
	return { env, calls, logs };
}
/** Поддельный WebSocket хозяина. */
function fakeSockets() {
	const list = [];
	const open = (url) => {
		const ws = { url, closed: false, onopen: null, onmessage: null, onclose: null, onerror: null, send() {}, close() { this.closed = true; } };
		list.push(ws);
		return ws;
	};
	return { list, open };
}
/** Дать фоновым запросам завершиться. */
const settle = async () => {
	for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const logText = (logs) => (logs.length ? logs.map((l) => `${l[0]}: ${l[1]}`).join(' | ') : 'пусто');
/** Дать фоновым данным слоя (изменение за 24 ч) прийти: кадр t, пока значения 24 ч нет (не дольше 100 тактов). */
const settled = async (inst, t) => {
	for (let i = 0; i < 100; i++) {
		await settle();
		if (inst.signals?.({ t, now: 0, ...FRAME }).values.change24 !== null) return;
	}
};

// ── Поддельный холст: записывает вызовы и присваивания ─────────────────────────────────────────
const r3 = (n) => Math.round(n * 1000) / 1000;
function recorder() {
	const calls = [];
	const state = {};
	const target = {
		canvas: { width: FRAME.width, height: FRAME.height },
		letterSpacing: '0px',
		measureText: (text) => ({ width: String(text).length * 7 }),
		createLinearGradient: () => ({ addColorStop() {} }),
		createRadialGradient: () => ({ addColorStop() {} }),
		getLineDash: () => [],
		getTransform: () => null,
	};
	const ctx = new Proxy(target, {
		get(t, key) {
			if (key in t) return t[key];
			if (key in state) return state[key];
			return (...args) => {
				calls.push([String(key), ...args.map((a) => (typeof a === 'number' ? r3(a) : a))]);
			};
		},
		set(_t, key, value) {
			state[key] = value;
			calls.push(['=' + String(key), value]);
			return true;
		},
	});
	return { ctx, calls };
}

/** Обводки кадра: путь от beginPath до stroke — цвет, толщина, точки; заливки пропускаются. */
function strokes(calls) {
	const out = [];
	let cur = null;
	let color = '';
	let width = 0;
	for (const c of calls) {
		if (c[0] === '=strokeStyle') color = c[1];
		else if (c[0] === '=lineWidth') width = c[1];
		else if (c[0] === 'beginPath') cur = { color, width, points: [] };
		else if ((c[0] === 'moveTo' || c[0] === 'lineTo') && cur) cur.points.push([c[1], c[2]]);
		else if (c[0] === 'fill' || c[0] === 'clip') cur = null;
		else if (c[0] === 'stroke') {
			if (cur) out.push(cur);
			cur = null;
		}
	}
	return out;
}
/** Подписи цен справа от графика (шкала: textAlign left, textBaseline middle): [значение, y, текст]. */
function priceTicks(calls) {
	const out = [];
	let align = '';
	let base = '';
	for (const c of calls) {
		if (c[0] === '=textAlign') align = c[1];
		else if (c[0] === '=textBaseline') base = c[1];
		else if (c[0] === 'fillText' && align === 'left' && base === 'middle' && c[2] > FRAME.width * 0.6) {
			// Число в языке кадра: «99 600,00» (ru) или «99,600.00» (en) — пробелы-разряды прочь, запятая — десятичная.
			const text = String(c[1]).replace(/[\s\u00A0\u202F\u2009]/g, '');
			const v = Number(text.includes(',') && !text.includes('.') ? text.replace(',', '.') : text);
			if (Number.isFinite(v)) out.push({ v, y: c[3], text: c[1] });
		}
	}
	return out;
}
/** Шкала цен кадра по двум крайним подписям: y = k · цена + b (линейна по цене). */
function scaleOf(ticks) {
	const a = ticks[0];
	const b = ticks[ticks.length - 1];
	if (!a || !b || a.v === b.v) return null;
	const k = (b.y - a.y) / (b.v - a.v);
	return { k, y: (v) => a.y + k * (v - a.v), text: [a.text, b.text] };
}

// ── «Наивные» расчёты (не зависят от модуля) ────────────────────────────────────────────────────
function naiveEma(values, n) {
	const out = [];
	for (let i = 0; i < values.length; i++) out.push(i ? (values[i] * 2) / (n + 1) + (out[i - 1] * (n - 1)) / (n + 1) : values[i]);
	return out;
}
function naiveRsi(values, n) {
	const out = [];
	let gain = 0;
	let loss = 0;
	for (let i = 0; i < values.length; i++) {
		if (!i) {
			out.push(null);
			continue;
		}
		const d = values[i] - values[i - 1];
		const up = Math.max(d, 0);
		const dn = Math.max(-d, 0);
		if (i <= n) {
			gain += up / n;
			loss += dn / n;
		} else {
			gain = (gain * (n - 1) + up) / n;
			loss = (loss * (n - 1) + dn) / n;
		}
		out.push(i >= n ? (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)) : null);
	}
	return out;
}
function naiveAtr(list, n) {
	const out = [];
	let atr = null;
	let sum = 0;
	for (let i = 0; i < list.length; i++) {
		const c = list[i];
		const tr = i ? Math.max(c.h - c.l, Math.abs(c.h - list[i - 1].c), Math.abs(c.l - list[i - 1].c)) : 0;
		if (i >= 1 && i <= n) sum += tr;
		if (i === n) atr = sum / n;
		else if (i > n) atr = (atr * (n - 1) + tr) / n;
		out.push(i >= n ? atr : null);
	}
	return out;
}
function naiveBoll(values, n, mult) {
	const out = [];
	for (let i = 0; i < values.length; i++) {
		if (i < n - 1) {
			out.push(null);
			continue;
		}
		const win = values.slice(i - n + 1, i + 1);
		const m = win.reduce((a, b) => a + b, 0) / n;
		const sd = Math.sqrt(win.reduce((a, b) => a + (b - m) * (b - m), 0) / n);
		out.push({ middle: m, upper: m + mult * sd, lower: m - mult * sd });
	}
	return out;
}
const maxGap = (got, want) => Math.max(...got.map((g, i) => (g === null || g === undefined ? (want[i] === null || want[i] === undefined ? 0 : Infinity) : Math.abs(g - want[i]))));

export default async function chartMarketCase(t) {
	const { root, distr, fail, expectEqual, exists, notes, loadTs } = t;
	const where = ID;
	const json = (x) => JSON.stringify(x);

	const line = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
	const file = path.join(distr, `chart@${line}`, 'layer.js');
	if (!(await exists(file))) return fail(where, `нет сборки chart@${line} — npm run plug:build chart`);
	const chart = await import(pathToFileURL(file).href + '?case=chartMarket');
	const layer = chart.default;
	const I = await loadTs('plugins-dev/chart/market/indicators.ts', 'chart-market-indicators');
	const M = await loadTs('plugins-dev/chart/market/market.ts', 'chart-market-market');
	const ST = await loadTs('plugins-dev/chart/market/states.ts', 'chart-market-states');
	const SG = await loadTs('plugins-dev/chart/signals.ts', 'chart-market-signals');

	const values = PERIOD.map((c) => c.c);

	// ── (a) чистые модули против наивных расчётов ────────────────────────────────────────────────
	for (const n of [9, 21]) expectEqual(`${where}: (a) EMA ${n} — рекуррентность образца (затравка — первое значение), 120 значений, до 1e-9`, maxGap(I.ema(values, n), naiveEma(values, n)) <= 1e-9, true);
	{
		const e = I.ema(values, 9);
		expectEqual(`${where}: (a) шаг EMA от прежней точки равен ряду`, e.every((v, i) => CLOSE(v, I.emaStep(i ? e[i - 1] : undefined, values[i], 9))), true);
	}
	{
		const sma = I.sma(values, 20);
		expectEqual(`${where}: (a) SMA 20 — null, пока меньше 20 значений; дальше — среднее окна`, [sma.slice(0, 19).every((v) => v === null), sma[19] !== null && CLOSE(sma[19], values.slice(0, 20).reduce((a, b) => a + b, 0) / 20), CLOSE(sma[60], values.slice(41, 61).reduce((a, b) => a + b, 0) / 20)], [true, true, true]);
	}
	{
		const got = I.rsiSeries(values, 14).map((p) => p.value);
		expectEqual(`${where}: (a) RSI 14 по Уайлдеру — null до 15-го значения, дальше — как наивный (до 1e-9); только рост — 100`, [got.slice(0, 14).every((v) => v === null), got[14] !== null, maxGap(got, naiveRsi(values, 14)) <= 1e-9, I.rsiSeries([1, 2, 3, 4], 3).map((p) => p.value), I.rsiOf(0, 0), I.rsiOf(0, 1)], [true, true, true, [null, null, null, 100], 100, 0]);
	}
	{
		const got = I.atrSeries(PERIOD, 14).map((p) => p.value);
		expectEqual(`${where}: (a) ATR 14 по Уайлдеру — null до 15-й свечи, дальше — как наивный (до 1e-9)`, [got.slice(0, 14).every((v) => v === null), got[14] !== null, maxGap(got, naiveAtr(PERIOD, 14)) <= 1e-9], [true, true, true]);
	}
	{
		const got = I.bollingerSeries(values, 20, 2);
		const want = naiveBoll(values, 20, 2);
		// σ — через суммы квадратов: на ценах ~100 000 разница с двухпроходной дисперсией — до 1e-9 от середины.
		const diffs = got.map((g, i) => (want[i] === null ? (g.upper === null ? 0 : Infinity) : Math.max(Math.abs(g.upper - want[i].upper), Math.abs(g.middle - want[i].middle), Math.abs(g.lower - want[i].lower)) / want[i].middle));
		expectEqual(`${where}: (a) полосы Боллинджера 20 / 2σ — σ совокупности; null до 20-го значения (до 1e-9 от середины)`, [got.slice(0, 19).every((p) => p.upper === null), Math.max(...diffs) <= 1e-9, CLOSE(I.bandwidth(got[100]), (got[100].upper - got[100].lower) / got[100].middle) && I.bandwidth(got[0]) === null, CLOSE(I.percentB(got[100], got[100].lower), 0) && CLOSE(I.percentB(got[100], got[100].upper), 1)], [true, true, true, true]);
	}
	{
		const p = { emaFastPeriod: 9, emaSlowPeriod: 21, bbPeriod: 20, bbMultiplier: 2, rsiPeriod: 14, atrPeriod: 14, weatherWindow: 60, squeezeWindow: 60, squeezeMin: 30 };
		const series = M.indicatorSeries(PERIOD, p);
		const at = 100;
		const price = series.closes[at - 1] + 7;
		const liveC = { h: series.closes[at - 1] + 9, l: series.closes[at - 1] - 2 };
		const n = M.marketNumbers(series, { at, price, live: liveC, window: 64 }, p);
		const band = naiveBoll([...values.slice(at - 19, at), price], 20, 2)[19];
		const atrNaive = naiveAtr(PERIOD, 14)[at - 1];
		const trLive = Math.max(liveC.h - liveC.l, Math.abs(liveC.h - series.closes[at - 1]), Math.abs(liveC.l - series.closes[at - 1]));
		expectEqual(`${where}: (a) числа кадра — EMA, полоса, RSI и ATR с текущей ценой; тренд — только по закрытым; окна 8 и 63`, [CLOSE(n.fast, I.emaStep(series.fast[at - 1], price, 9)), CLOSE(n.slow, I.emaStep(series.slow[at - 1], price, 21)), CLOSE(n.band.upper, band.upper, band.middle * 1e-9) && CLOSE(n.band.lower, band.lower, band.middle * 1e-9) && CLOSE(n.band.middle, band.middle, band.middle * 1e-9), n.trendFast === series.fast[at - 1] && n.trendSlow === series.slow[at - 1], CLOSE(n.rsi, I.rsiStep(series.rsi[at - 1], series.closes[at - 1], price, at, 14)), CLOSE(n.atr, (atrNaive * 13 + trLive) / 14), n.swingHigh === Math.max(...PERIOD.slice(at - 8, at).map((c) => c.h)), n.windowLow === Math.min(...PERIOD.slice(at - 63, at).map((c) => c.l)), CLOSE(n.weatherRatio, atrNaive / (PERIOD.slice(at - 60, at).reduce((a, c) => a + c.h - c.l, 0) / 60))], [true, true, true, true, true, true, true, true, true]);
		const early = (k) => M.marketNumbers(series, { at: k, price: 100_000, live: null, window: 64 }, p).rsi;
		expectEqual(`${where}: (a) RSI кадра — null, пока закрытых меньше периода (14 закрытых + цена = 15 значений)`, [early(13), early(14) !== null, M.marketNumbers(series, { at: 0, price: null, live: null, window: 64 }, p).fast, M.marketNumbers(series, { at: 0, price: null, live: null, window: 64 }, p).band.upper], [null, true, null, null]);
		// Состояния с гистерезисом (design Д4): RSI 71 → 67 → 64 — hot, hot, normal; «погода» 1,5 → 1,3 → 1,2 — storm, storm, active.
		const th = { heat: { hotEnter: 70, hotExit: 65, coldEnter: 30, coldExit: 35 }, weather: { calmEnter: 0.7, calmExit: 0.8, stormEnter: 1.45, stormExit: 1.25 }, squeeze: { enter: 55, exit: 80, min: 30 } };
		const h1 = ST.heatState('normal', 71, th.heat);
		const h2 = ST.heatState(h1, 67, th.heat);
		const h3 = ST.heatState(h2, 64, th.heat);
		expectEqual(`${where}: (a) накал: RSI 71 → hot, 67 → hot (выход ниже 65), 64 → normal; перепроданность 30 / 35`, [h1, h2, h3, ST.heatState('normal', 29, th.heat), ST.heatState('cold', 36, th.heat), ST.heatState('normal', null, th.heat)], ['hot', 'hot', 'normal', 'cold', 'normal', 'normal']);
		const w1 = ST.weatherState('active', 1.5, th.weather);
		const w2 = ST.weatherState(w1, 1.3, th.weather);
		const w3 = ST.weatherState(w2, 1.2, th.weather);
		expectEqual(`${where}: (a) «погода»: 1,5 → storm, 1,3 → storm (выход ниже 1,25), 1,2 → active; 0,65 → calm, 0,82 → active`, [w1, w2, w3, ST.weatherState('active', 0.65, th.weather), ST.weatherState('calm', 0.82, th.weather)], ['storm', 'storm', 'active', 'calm', 'active']);
		expectEqual(`${where}: (a) сжатие — 55 % / 80 %, меньше 31 значения — off; тренд — быстрая выше медленной: bull`, [ST.squeezeState('off', 0.5, 60, th.squeeze), ST.squeezeState('on', 0.7, 60, th.squeeze), ST.squeezeState('on', 0.9, 60, th.squeeze), ST.squeezeState('off', 0.5, 30, th.squeeze), ST.trendState(101, 100), ST.trendState(101, 101), ST.trendState(null, 1)], ['on', 'on', 'off', 'off', 'bull', 'none', 'none']);
		const s1 = M.stepStates({ ...n, rsi: 71 }, th, null, 10);
		const s2 = M.stepStates({ ...n, rsi: 67 }, th, s1.hysteresis, 10.4);
		const s3 = M.stepStates({ ...n, rsi: 64 }, th, s2.hysteresis, 10.8);
		expectEqual(`${where}: (a) шаг свёртки — та же цепочка, смена состояния — в changes с временем точки`, [s1.hysteresis.heat, s2.hysteresis.heat, s3.hysteresis.heat, s1.changes, s3.changes], ['hot', 'hot', 'normal', {}, { heat: { at: 10.8, from: 'hot' } }]);
	}
	{
		const none = SG.noSignals('loading');
		expectEqual(`${where}: (a) «нет данных» — только marketOpen, поток loading, не готово, без изменений и событий`, [none.ready, json(none.values), json(none.states), json(none.changes), json(none.events)], [false, json({ marketOpen: true }), json({ feed: 'loading' }), '{}', '[]']);
	}

	// ── (b) стиль: группа, умолчания, пресеты ────────────────────────────────────────────────────
	const fields = chart.styleFields;
	const groups = chart.styleGroups;
	const group = groups.find((g) => g.id === 'indicators');
	const vis = (f, v, depth = 0) => !f.showIf || depth > 16 || holds(f.showIf, v, f, depth);
	const holds = (c, v, self, depth) => {
		if ('any' in c) return c.any.some((x) => holds(x, v, self, depth));
		if ('all' in c) return c.all.every((x) => holds(x, v, self, depth));
		if ('not' in c) return !holds(c.not, v, self, depth);
		const val = v[c.param] ?? '';
		const parent = fields.find((f) => f.id === c.param);
		const pv = parent && parent !== self ? vis(parent, v, depth + 1) : true;
		return 'notIn' in c ? !pv || !c.notIn.includes(val) : pv && c.in.includes(val);
	};
	const shownIn = (v) => (group?.fields ?? []).filter((id) => vis(fields.find((f) => f.id === id), v));
	const base = chart.defaultStyle;
	const viewAt = groups.map((g) => g.id).indexOf('view');
	expectEqual(`${where}: (b) группа «Индикаторы» — сразу после «Вида», названия ru / en`, [groups.map((g) => g.id).indexOf('indicators'), json(group?.title), group?.fields.slice(0, 2)], [viewAt + 1, json({ ru: 'Индикаторы', en: 'Indicators' }), ['emaShow', 'emaFastPeriod']]);
	expectEqual(`${where}: (b) умолчания — линии выключены, периоды и цвета образца, пороги сигналов — как у Den`, [base.emaShow, base.bbShow, base.emaFastPeriod, base.emaSlowPeriod, base.emaFastColor, base.emaSlowColor, base.emaWidth, base.bbPeriod, base.bbMultiplier, base.bbColor, base.bbFillOpacity, base.bbWidth, base.signalDefaults, base.rsiPeriod, base.minCandles, base.evalMs], [false, false, 9, 21, '#FFC24B', '#7C8CFF', 1.5, 20, 2, '#5CC8FF', 7, 1, true, 14, 25, 400]);
	expectEqual(`${where}: (b) стиль без группы — умолчания; повторная нормализация ничего не меняет`, [chart.normalizeStyle({ kind: 'candles' }).emaShow, chart.normalizeStyle({ kind: 'candles' }).bbPeriod, chart.normalizeStyle({ emaShow: true, emaFastPeriod: 12 }).emaFastPeriod, json(chart.normalizeStyle(chart.normalizeStyle({ bbShow: true, bbColor: '#123456' }))) === json(chart.normalizeStyle({ bbShow: true, bbColor: '#123456' })), chart.normalizeStyle({ bbShow: true, bbColor: '#123456' }).bbColor], [false, 20, 12, true, '#123456']);
	{
		const den = chart.presets.find((p) => p.id === 'den3d');
		expectEqual(`${where}: (b) «Den 3D» — линии включены, как у образца; остальные встроенные — выключены`, [den?.style.emaShow, den?.style.bbShow, den?.style.emaFastPeriod, den?.style.bbPeriod, chart.presets.filter((p) => p.id !== 'den3d').every((p) => !p.style.emaShow && !p.style.bbShow)], [true, true, 9, 20, true]);
	}
	{
		const flat = { ...base, view: '2d', emaShow: true, bbShow: true };
		const lineFields = ['emaFastPeriod', 'emaSlowPeriod', 'emaFastColor', 'emaSlowColor', 'emaWidth', 'bbPeriod', 'bbMultiplier', 'bbColor', 'bbFillOpacity', 'bbWidth'];
		expectEqual(`${where}: (b) поля линий — при включённых линиях, в плоском виде и в 3D (6.2); выключенная линия — без полей; пороги сигналов — видны в обоих видах`, [shownIn(flat).filter((id) => lineFields.includes(id)), shownIn({ ...flat, emaShow: false, bbShow: false }).filter((id) => lineFields.includes(id)), shownIn({ ...flat, view: '3d' }).filter((id) => [...lineFields, 'bbPlace3d'].includes(id)), shownIn({ ...flat, emaShow: true, bbShow: false }).filter((id) => lineFields.includes(id)), shownIn({ ...flat, view: '3d', signalDefaults: false }).includes('rsiPeriod'), shownIn({ ...flat, signalDefaults: true }).includes('rsiPeriod'), shownIn({ ...flat, signalDefaults: false }).length - shownIn(flat).length], [lineFields, [], [...lineFields, 'bbPlace3d'], ['emaFastPeriod', 'emaSlowPeriod', 'emaFastColor', 'emaSlowColor', 'emaWidth'], true, false, shownIn({ ...flat, signalDefaults: false }).length - shownIn(flat).length]);
		// «Полоса в 3D» (занавес / на полу): только в объёмном виде и при включённой полосе.
		expectEqual(`${where}: (b) «Полоса в 3D» — только в объёмном виде и при включённой полосе`, [shownIn({ ...flat, view: '3d' }).includes('bbPlace3d'), shownIn(flat).includes('bbPlace3d'), shownIn({ ...flat, view: '3d', bbShow: false }).includes('bbPlace3d'), base.bbPlace3d, chart.normalizeStyle({ bbPlace3d: 'nope' }).bbPlace3d, chart.normalizeStyle({ bbPlace3d: 'floor' }).bbPlace3d], [true, false, false, 'curtain', 'curtain', 'floor']);
	}

	// ── (c) нарисованная линия = данные кадра; (d) детерминизм ────────────────────────────────────
	const style = chart.normalizeStyle({ ...base, emaShow: true, bbShow: true, titleShowChange: false, titleShowPrice: false });
	const props = (over = {}) => ({ instrument: BTC, mode: 'interval', from: F, to: F + 120 * MIN, duration: DURATION, candles: PERIOD, style, ...over });
	const frameAt = (t, now = 0) => ({ t, now, ...FRAME });
	const drawRec = (inst, frame) => {
		const r = recorder();
		inst.draw(r.ctx, frame);
		return r.calls;
	};
	{
		const net = makeEnv(binance());
		const a = await layer.create(props(), net.env);
		await settle();
		await settled(a, 100);
		const calls = drawRec(a, frameAt(100));
		const sig = a.signals?.(frameAt(100));
		const scale = scaleOf(priceTicks(calls));
		const lines = strokes(calls);
		const fast = lines.filter((s) => s.color === style.emaFastColor).at(-1);
		const slow = lines.filter((s) => s.color === style.emaSlowColor).at(-1);
		const lastX = fast?.points.at(-1)?.[0];
		// Кромки полосы — один путь: верхняя кромка вперёд, нижняя вперёд; на последнем слоте — две точки.
		const edges = lines.filter((s) => s.color !== style.emaFastColor && s.color !== style.emaSlowColor && s.points.length === 2 * fast.points.length).at(-1);
		const edgeYs = edges.points.filter((p) => p[0] === lastX).map((p) => p[1]);
		const ids = a.elements?.().map((e) => e.id) ?? [];
		expectEqual(`${where}: (c) шкала цен кадра — подписи ${scale?.text?.join(' / ')}; последняя точка быстрой и медленной линии — values.emaFast / emaSlow (до 0,02 px)`, [priceTicks(calls).length >= 2, !!scale, !!fast && !!slow && fast.points.length >= 20 && fast.points.length === slow.points.length, CLOSE(scale.y(sig.values.emaFast), fast.points.at(-1)[1], 0.02), CLOSE(scale.y(sig.values.emaSlow), slow.points.at(-1)[1], 0.02)], [true, true, true, true, true]);
		expectEqual(`${where}: (c) кромки полосы на последней точке — values.bbUpper / bbLower (до 0,02 px)`, [!!edges, edgeYs.length === 2, CLOSE(scale.y(sig.values.bbUpper), Math.min(...edgeYs), 0.02), CLOSE(scale.y(sig.values.bbLower), Math.max(...edgeYs), 0.02)], [true, true, true, true]);
		const els = a.elements();
		const first = (id) => ids.indexOf(id);
		const last = (id) => ids.lastIndexOf(id);
		// Линии — тонкими зонами по отрезкам выше графика и шкал, ниже заголовка (щелчок по линии открывает «Индикаторы»).
		expectEqual(`${where}: (c) элементы кадра — background, chart, затем отрезки bollinger и ema, затем заголовок`, [ids[0], first('chart'), first('bollinger') > first('chart') && last('bollinger') < first('ema'), last('ema') < first('title'), ids.filter((id) => id === 'bollinger').length > 20, ids.filter((id) => id === 'ema').length > 20], ['background', 1, true, true, true, true]);
		// Хозяин берёт верхний подходящий (последний): точка на последней точке быстрой линии — `ema`; сетка точек по
		// графику — в основном график или объём (четыре линии с зоной 8 пт накрывают заметно меньше четверти); зоны — внутри рамки.
		const at = (x, y) => els.filter((e) => x >= e.x && y >= e.y && x <= e.x + e.w && y <= e.y + e.h).at(-1)?.id ?? null;
		const chartEl = els.find((e) => e.id === 'chart');
		let notLine = 0;
		let total = 0;
		for (let fy = 0.05; fy < 1; fy += 0.1) {
			for (let fx = 0.05; fx < 1; fx += 0.1) {
				total++;
				if (!['bollinger', 'ema'].includes(at(chartEl.x + chartEl.w * fx, chartEl.y + chartEl.h * fy))) notLine++;
			}
		}
		const lineEls = els.filter((e) => e.id === 'bollinger' || e.id === 'ema');
		expectEqual(`${where}: (c) щелчок по линии находит линию, а не график; вдали от линий — график`, [at(lastX, fast.points.at(-1)[1]), notLine >= total * 0.75, `${notLine}/${total}`, lineEls.every((r) => r.w > 0 && r.h > 0 && r.x >= chartEl.x - 0.001 && r.y >= chartEl.y - 0.001 && r.x + r.w <= chartEl.x + chartEl.w + 0.001 && r.y + r.h <= chartEl.y + chartEl.h + 0.001)], ['ema', true, `${notLine}/${total}`, true]);
		// Время кадра (design Д7): ролик — отсчёт до закрытия живой свечи как функция t: t = 12,5 с — 13-я свеча на половине.
		{
			const v = a.signals?.(frameAt(12.5)).values;
			expectEqual(`${where}: (c) ролик: открытие живой свечи, время данных и отсчёт — функция t`, [v?.candleOpenTime, v?.time, v?.countdown, v?.intervalMs, a.signals?.(frameAt(12.5)).values.countdown], [F + 12 * MIN, F + 12 * MIN + 30 * S, 30, MIN, 30]);
		}
		// Линии выключены — элементов и обводок нет.
		const off = await layer.create(props({ style: chart.normalizeStyle({ ...base, titleShowChange: false, titleShowPrice: false }) }), makeEnv(binance()).env);
		await settle();
		const offCalls = drawRec(off, frameAt(100));
		expectEqual(`${where}: (c) линии выключены — элементов bollinger / ema и обводок нет`, [off.elements?.().some((e) => e.id === 'ema' || e.id === 'bollinger'), strokes(offCalls).some((s) => s.color === style.emaFastColor || s.color === style.emaSlowColor), off.elements?.().map((e) => e.id).slice(0, 2)], [false, false, ['background', 'chart']]);
		off.dispose?.();
		// (d) тот же кадр дважды, другой прогон и обратный порядок кадров — те же данные и те же вызовы.
		const b = await layer.create(props(), makeEnv(binance()).env);
		await settled(b, 12);
		const snap = (inst, tt) => json({ calls: drawRec(inst, frameAt(tt)), sig: inst.signals?.(frameAt(tt)) });
		const runA = [12, 3, 12].map((tt) => snap(a, tt));
		const runB = [3, 12, 12].map((tt) => snap(b, tt));
		expectEqual(`${where}: (d) тот же кадр дважды, другой прогон и обратный порядок (t = 12, 3, 12) — данные слоя и вызовы холста те же`, [runA[0] === runA[2], runA[0] === runB[1], runA[1] === runB[0], runB[1] === runB[2]], [true, true, true, true]);
		const fresh = await layer.create(props(), makeEnv(binance()).env);
		await settled(fresh, 100);
		const direct = fresh.signals?.(frameAt(100));
		expectEqual(`${where}: (d) слой, которого не рисовали, — те же данные кадра; поток live, готово`, [json(direct) === json(sig), direct?.states.feed, direct?.ready, typeof direct?.values.rsi, direct?.values.feed ?? null], [true, 'live', true, 'number', null]);
		fresh.dispose?.();
		a.dispose?.();
		b.dispose?.();
	}
	{
		// (g) разгон: 120 свечей до from — на первом кадре RSI и тренд не null; отказ разгона — кадр рисуется, значений нет.
		const net = makeEnv(binance());
		const inst = await layer.create(props(), net.env);
		await settle();
		const s0 = inst.signals?.(frameAt(0.5));
		await settle();
		const klineCalls = () => net.calls.filter((u) => u.includes('/klines') && new URL(u).searchParams.get('interval') === '1m');
		inst.dispose?.();
		const failNet = makeEnv(binance({ warmStatus: 500 }));
		const broke = await layer.create(props(), failNet.env);
		await settle();
		let threw = false;
		let brokeCalls = 0;
		try {
			brokeCalls = drawRec(broke, frameAt(12)).length;
		} catch {
			threw = true;
		}
		const sb = broke.signals?.(frameAt(12));
		broke.dispose?.();
		expectEqual(`${where}: (g) разгон ролика (${klineCalls().length} запрос свечей до периода) — на первом кадре RSI, ATR и тренд не null`, [s0?.values.rsi !== null, s0?.values.atr !== null, ['bull', 'bear'].includes(s0?.states.trend), s0?.ready, s0?.values.emaFast !== null, klineCalls().length], [true, true, true, true, true, 1]);
		expectEqual(`${where}: (g) отказ разгона — кадр рисуется (${brokeCalls} вызовов), RSI null до 15-й закрытой, причина в журнале`, [threw, brokeCalls > 10, sb?.values.rsi, sb?.ready, failNet.logs.some((l) => l[0] === 'warn' && l[1].includes('разгона индикаторов не загрузились')), logText(failNet.logs).slice(0, 160)], [false, true, null, false, true, 'warn: График: свечи разгона индикаторов не загрузились — индикаторы с начала периода (Binance: сбой на стороне источника (500) — история недоступна)']);
	}
	{
		// (f) без данных: ролик без свечей; живой режим до истории; источник отказал.
		const empty = await layer.create(props({ candles: [], from: F, to: F + MIN }), makeEnv(binance()).env);
		let threw = false;
		let se = null;
		try {
			drawRec(empty, frameAt(3));
			se = empty.signals?.(frameAt(3));
		} catch {
			threw = true;
		}
		empty.dispose?.();
		const sockets = fakeSockets();
		const errNet = makeEnv(() => ({ status: 500, body: { msg: 'отказ' } }), { live: true, openSocket: sockets.open });
		const errored = await layer.create({ instrument: BTC, mode: 'live', style }, errNet.env);
		const ser = errored.signals?.(frameAt(1, F + 59 * MIN + 30 * S));
		errored.dispose?.();
		expectEqual(`${where}: (f) ролик без свечей — кадр рисуется, рынок «закрыт» (свечи в момент t нет), числа пусты`, [threw, se?.ready, se?.states.feed, se?.values.marketOpen, [se?.values.price, se?.values.rsi, se?.values.emaFast, se?.values.priceDigits], Object.keys(se?.values ?? {}).length], [false, false, 'closed', false, [null, null, null, null], 32]);
		expectEqual(`${where}: (f) источник отказал — поток error, только marketOpen, слой не падает`, [json(ser?.values), json(ser?.states), ser?.ready], [json({ marketOpen: true }), json({ feed: 'error' }), false]);
	}

	// ── (e) живой режим: поддельная лента сделок ──────────────────────────────────────────────────
	{
		const sockets = fakeSockets();
		const route = binance();
		const plain = makeEnv(route);
		let hold = false;
		const released = [];
		const net = makeEnv(route, {
			live: true,
			openSocket: sockets.open,
			fetch: (url) => {
				if (!hold) return plain.env.fetch(url);
				// История нового инструмента «идёт»: ответ придёт после освобождения.
				return new Promise((resolve) => released.push(() => resolve({ ok: false, status: 500, text: async () => '{"msg":"отказ"}' })));
			},
		});
		const live = await layer.create({ instrument: BTC, mode: 'live', style }, net.env);
		await settle();
		const ws = sockets.list[0];
		ws.onopen?.();
		const now = Date.now();
		const liveFrame = (ms) => frameAt(1, now + ms);
		const s0 = live.signals?.(liveFrame(0));
		const p0 = s0?.values.price;
		const trade = (ms, p, id) => ws.onmessage({ data: JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', E: now + ms, s: 'BTCUSDT', a: id, p: String(p), q: '1', f: id, l: id, T: now + ms, m: false, M: true } }) });
		trade(1_000, p0 + 12, 1);
		const up = live.signals?.(liveFrame(1_050));
		trade(2_000, p0 + 4, 2);
		const down = live.signals?.(liveFrame(2_050));
		const same = live.signals?.(liveFrame(2_400));
		// 31 с без сделок — «нет обновлений»; значения — последние известные.
		const stale = live.signals?.(liveFrame(34_000));
		trade(35_000, p0 + 5, 3);
		// Часы ленты — настоящие: после сделки кадр с «сейчас» — поток снова live.
		const back = live.signals?.(frameAt(1, Date.now()));
		expectEqual(`${where}: (e) живой режим: до сделок — цена закрытия живой свечи, тика нет; сделка выше — цена и тик вверх; ниже — вниз`, [s0?.states.feed, s0?.states.tick ?? null, s0?.values.price !== null, up?.values.price, up?.states.tick, down?.values.price, down?.states.tick, same?.states.tick, typeof up?.values.emaFast, typeof up?.values.rsi, up?.ready], ['live', null, true, p0 + 12, 'up', p0 + 4, 'down', 'down', 'number', 'number', true]);
		// Часы источника — по времени сделки (медиана): время данных = время сделки, отсчёт — до конца её минуты.
		{
			const tradeAt = now + 1_000;
			const minuteEnd = (Math.floor(tradeAt / MIN) + 1) * MIN;
			expectEqual(`${where}: (e) время данных — по часам источника (сделка), отсчёт — до конца минуты`, [up?.values.time, up?.values.countdown, Math.abs(up?.values.countdown - (minuteEnd - tradeAt) / S) <= 0.001, typeof up?.values.candleOpenTime], [tradeAt, (minuteEnd - tradeAt) / S, true, 'number']);
		}
		expectEqual(`${where}: (e) 31 с без сделок — поток stale, значения последние; сделка вернулась — live`, [stale?.states.feed, stale?.values.price, back?.states.feed, back?.values.price], ['stale', p0 + 4, 'live', p0 + 5]);
		// Смена инструмента: пока история не пришла — поток loading, значений нет (без падения).
		hold = true;
		const switching = live.update({ instrument: { ...BTC, symbol: 'ETHUSDT' } });
		await settle();
		const loading = live.signals?.(liveFrame(40_000));
		hold = false;
		for (const r of released.splice(0)) r();
		await settle();
		await switching.catch(() => {});
		live.dispose?.();
		expectEqual(`${where}: (e) новый инструмент, история ещё идёт — поток loading, только marketOpen`, [json(loading?.values), json(loading?.states), loading?.ready], [json({ marketOpen: true }), json({ feed: 'loading' }), false]);
	}

	// ── (i) `changes` тренда, тика и RSI — с временем точки (этап 6, design Д6); цепочка до плашки «Сцены» ──────
	{
		// 120 свечей за 40 с: три свечи в секунду, 30-я закрывается ровно на t = 10 с (точка сетки 0,4 с). До неё
		// закрытия падают (EMA 9 ниже EMA 21 — bear), 30-е закрытие — скачок: тренд переворачивается на bear → bull.
		const D = 40;
		const flipCandles = [];
		for (let i = 0; i < 120; i++) {
			const c = i < 29 ? 120 - i * 1.5 : 158 + (i - 29) * 0.3;
			const o = i ? flipCandles[i - 1].c : c;
			flipCandles.push({ t: F + i * MIN, o, c, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, v: 10 });
		}
		// Наивная EMA по закрытиям: значение после k-го закрытия.
		const closeEma = (n) => {
			const out = [];
			for (let i = 0; i < 120; i++) out.push(i ? flipCandles[i].c * (2 / (n + 1)) + out[i - 1] * (1 - 2 / (n + 1)) : flipCandles[i].c);
			return out;
		};
		const e9 = closeEma(9);
		const e21 = closeEma(21);
		const naiveTrend = e9.map((v, k) => (k < 20 ? 'none' : v > e21[k] ? 'bull' : 'bear'));
		const naiveFlips = naiveTrend.map((x, k) => (k && x !== naiveTrend[k - 1] ? [k + 1, naiveTrend[k - 1], x] : null)).filter(Boolean);
		// Наивный расчёт: тренд появляется на 21-м закрытии (none → bear) и переворачивается на 30-м (bear → bull), без возврата.
		expectEqual(`${where}: (i) ряд: по наивным EMA 9 / 21 тренд «none → bear» на 21-м закрытии и «bear → bull» на 30-м, дальше без смен`, naiveFlips, [[21, 'none', 'bear'], [30, 'bear', 'bull']]);
		const net = makeEnv(binance({ warmStatus: 500 }));
		const inst = await layer.create({ instrument: BTC, mode: 'interval', from: F, to: F + 120 * MIN, duration: D, candles: flipCandles, style }, net.env);
		await settle();
		const sig = (t) => inst.signals?.(frameAt(t));
		const snap = (t) => JSON.stringify({ trend: sig(t).states.trend, ct: sig(t).changes.trend, rsi: sig(t).changes.rsi, tick: sig(t).changes.tick });
		const run1 = new Map([7.0, 7.2, 9.99, 10, 10.35, 10.8, 11.6, 30].map((t) => [t, snap(t)]));
		// Тренд: до t = 10 — bear (запись только о появлении тренда), с t = 10 — bull и одна запись {at: 10, from: bear} на всехlater t.
		const b = sig(9.99);
		const a = sig(10);
		expectEqual(`${where}: (i) тренд: t = 9,99 — bear (последняя запись — о появлении тренда на точке сетки); t = 10 — bull, changes.trend = {at: 10, from: bear}; та же запись на 10,35 / 10,8 / 30 (один раз, без повторов)`, [b.states.trend, b.changes.trend, a.states.trend, a.changes.trend, sig(10.35).changes.trend, sig(10.8).changes.trend, sig(30).changes.trend, sig(30).states.trend], ['bear', { at: 7.2, from: 'none' }, 'bull', { at: 10, from: 'bear' }, { at: 10, from: 'bear' }, { at: 10, from: 'bear' }, { at: 10, from: 'bear' }, 'bull']);
		// Время точки: t = 9,99 (сетка до 9,6) ещё без переворота; t = 10,0 включает точку 10,0.
		expectEqual(`${where}: (i) время точки: запись появляется ровно с t = 10,0 (сетка 0,4 с), не раньше`, [sig(9.999).changes.trend, sig(10).changes.trend?.at, sig(10).values.trend], [{ at: 7.2, from: 'none' }, 10, undefined]);
		// RSI и тик — с временем точки сетки; `from` — прежнее значение (RSI числом строкой, тик — направление на прошлой точке).
		const r = sig(10.8);
		// Тик: последняя смена — на точке сетки, `from` — направление на точке раньше, после неё — другое; держится без повторов.
		const tk = sig(30).changes.tick;
		expectEqual(`${where}: (i) RSI: changes.rsi на последней точке сетки (10,8), from — RSI прежней точки (10,4); тик: смена — на точке сетки, from — направление прежней точки, после неё — другое, та же запись на t = 30`, [r.changes.rsi?.at, Math.abs(Number(r.changes.rsi?.from) - sig(10.4).values.rsi) < 1e-9, Math.abs(Math.round((tk?.at ?? 0) / 0.4) * 0.4 - (tk?.at ?? 1)) < 1e-9, sig(tk ? tk.at - 0.4 : 0).states.tick, sig(tk ? tk.at : 0).states.tick, tk, sig(11.6).changes.tick], [10.8, true, true, tk?.from ?? null, tk?.from === 'up' ? 'down' : 'up', tk, sig(11.6).changes.tick]);
		// Повторы и обратный порядок: те же данные в тех же t (память свёртки вперед, кадр раньше — с нуля).
		const run2 = new Map([30, 10.8, 7.2, 9.99, 10, 10.35, 11.6, 7.0, 10].map((t) => [t, snap(t)]));
		expectEqual(`${where}: (i) тот же кадр дважды и в обратном порядке — записи и состояния те же`, [...run1].map(([t, v]) => run2.get(t) === v), [...run1].map(() => true));
		// Живой режим: тик — каждой сделкой с временем кадра (не по сетке); RSI и тренд — по сетке `now`.
		const sockets = fakeSockets();
		const liveNet = makeEnv(binance(), { live: true, openSocket: sockets.open });
		const live = await layer.create({ instrument: BTC, mode: 'live', style }, liveNet.env);
		await settle();
		const ws = sockets.list[0];
		ws.onopen?.();
		const t0 = 5_000;
		const lf = (dt, nowDt) => frameAt(t0 + dt, LIVE_NOW + nowDt);
		const LIVE_NOW = Date.now();
		live.signals?.(lf(0, 0));
		const p0 = live.signals?.(lf(0.01, 10)).values.price;
		ws.onmessage({ data: JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', E: LIVE_NOW + 20, s: 'BTCUSDT', a: 1, p: String(p0 + 12), q: '1', f: 1, l: 1, T: LIVE_NOW + 20, m: false, M: true } }) });
		live.signals?.(lf(0.5, 500));
		ws.onmessage({ data: JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', E: LIVE_NOW + 1_020, s: 'BTCUSDT', a: 2, p: String(p0 + 4), q: '1', f: 2, l: 2, T: LIVE_NOW + 1_020, m: false, M: true } }) });
		const down = live.signals?.(lf(1.02, 1_020));
		const downLater = live.signals?.(lf(1.3, 1_300));
		ws.onmessage({ data: JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', E: LIVE_NOW + 1_400, s: 'BTCUSDT', a: 3, p: String(p0 + 30), q: '1', f: 3, l: 3, T: LIVE_NOW + 1_400, m: false, M: true } }) });
		const upAgain = live.signals?.(lf(1.4, 1_400));
		live.dispose?.();
		expectEqual(`${where}: (i) живой режим — тик меняется каждой сделкой: changes.tick = {at: <t кадра сделки>, from: up}, держится до следующей смены (кадр +0,28 с, новой оценки по now не было); RSI — по сетке now (at = t кадра оценки)`, [down.states.tick, down.changes.tick, downLater.changes.tick, upAgain.states.tick, upAgain.changes.tick, down.changes.rsi?.at], ['down', { at: 5001.02, from: 'up' }, { at: 5001.02, from: 'up' }, 'up', { at: 5001.4, from: 'down' }, 5001.02]);
		// Цепочка до настоящей плашки «Сцены» 0.2: тренд перевернулся на t = 10 → кадр +0,35 с — перекрёстно по 0,5, +0,8 с — только бык.
		const sceneFile = path.join(distr, 'streamScene@0.2', 'scene.js');
		if (!(await exists(sceneFile))) notes.push(`${where}: (i) нет сборки streamScene@0.2 — цепочка до плашки не сверена`);
		else {
			const S2 = await import(pathToFileURL(sceneFile).href + '?case=chartMarket');
			class FakePath2D {
				constructor(d) {
					this.d = String(d);
				}
			}
			const savedPath = Object.getOwnPropertyDescriptor(globalThis, 'Path2D');
			Object.defineProperty(globalThis, 'Path2D', { value: FakePath2D, configurable: true, writable: true });
			const frameOf = (t) => {
				const calls = [];
				const state = { globalAlpha: 1 };
				const stack = [];
				const gradient = () => ({ addColorStop() {} });
				const target = { canvas: { width: 1920, height: 1080 }, measureText: (text) => ({ width: String(text).length * 10 }), createLinearGradient: gradient, createRadialGradient: gradient, getLineDash: () => [], save: () => { calls.push(['save']); stack.push({ ...state }); }, restore: () => { calls.push(['restore']); Object.assign(state, stack.pop() ?? { globalAlpha: 1 }); } };
				const ctx = new Proxy(target, { get(t, key) { if (key in t) return t[key]; if (key in state) return state[key]; return (...args) => calls.push([String(key), ...args]); }, set(_t, key, value) { state[key] = value; calls.push(['=' + String(key), value]); return true; } });
				const signals = sig(t);
				const size = S2.badgeKindOf('trend').size;
				S2.drawBadge(ctx, { props: { kind: 'trend', source: 'chart', lang: 'en', labels: {}, family: 'sans-serif', ref: null, numberFamily: 'monospace', numberRef: null, colors: S2.BADGE_COLORS_DEFAULT, panel: null, align: 'left', animate: true, utcOffset: 0 }, box: { x: 0, y: 0, w: size.w, h: size.h }, signals, bind: { lang: 'en', source: { signals, catalog: chart.signalCatalog }, byId: () => null, utcOffset: 0 }, t, now: 0 });
				const alphaAt = (word) => { let a = 1; for (const c of calls) { if (c[0] === '=globalAlpha') a = c[1]; else if (c[0] === 'fillText' && c[1] === word) return Math.round(a * 1000) / 1000; } return null; };
				return { bear: alphaAt('BEARS IN CONTROL'), bull: alphaAt('BULLS IN CONTROL'), change: signals.changes.trend };
			};
			try {
				const at10 = frameOf(10);
				const plus35 = frameOf(10.35);
				const plus80 = frameOf(10.8);
				expectEqual(`${where}: (i) цепочка: настоящий график → changes.trend {at: 10, from: bear} → настоящая плашка «Сцены»: t = 10 медведь, +0,35 с — оба по 0,5, +0,8 с — только бык`, [at10.change, at10.bear, at10.bull, plus35.bear, plus35.bull, plus80.bear, plus80.bull], [{ at: 10, from: 'bear' }, 1, null, 0.5, 0.5, null, 1]);
			} finally {
				if (savedPath) Object.defineProperty(globalThis, 'Path2D', savedPath);
				else delete globalThis.Path2D;
			}
		}
		inst.dispose?.();
	}

	// ── (j) события графика (add-stream-reactions 3.1, design Д1; правила §4 образца) ──────────────────
	{
		const EV = await loadTs('plugins-dev/chart/market/events.ts', 'chart-market-events');
		const P = EV.EVENT_DEFAULTS;
		const mk = (i, o, c) => ({ t: F + i * MIN, o, c, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, v: 1 });
		// Ряд: 25 малых свечей, крупная (тело 10 при среднем 0,5), серия из шести ростом.
		const candlesJ = [];
		for (let i = 0; i < 25; i++) candlesJ.push(mk(i, 100 + i * 0.1, 100 + i * 0.1 + (i % 2 ? -0.5 : 0.5)));
		candlesJ.push(mk(25, 105, 115));
		for (let i = 26; i <= 31; i++) candlesJ.push(mk(i, 100 + i * 0.1, 101.5 + i * 0.1));
		const baseF = { candles: candlesJ, point: 0.01, atr: null, band: { upper: null, lower: null }, priceAgo: null, historySec: 0, window: 64, intervalMs: MIN, trend: 'none', heat: 'normal', weather: 'active', squeeze: 'off' };
		// (j1) чистый шаг: закрытия — по одному на свечу; крупная свеча — один раз с движением и пунктами; серия — на 4-й и 6-й;
		// первая готовая точка — без событий; seq растёт; тот же ряд точек второй раз — те же события.
		const runJ = () => {
			let memo = null;
			const out = [];
			for (let at = 1; at <= 31; at++) {
				const r = EV.stepEvents({ ...baseF, at, price: candlesJ[at].c }, P, memo, at);
				memo = r.memo;
				out.push(...r.events);
			}
			return out;
		};
		const first = EV.stepEvents({ ...baseF, at: 25, price: 105 }, P, null, 0);
		const ev1 = runJ();
		const ev1b = runJ();
		const seqs = ev1.map((e) => e.seq);
		expectEqual(`${where}: (j1) первая точка без памяти — память без событий; дальше закрытия — по одному на свечу (время события — точка сетки, data.time — открытие закрывшейся); крупная свеча — один раз (dir, value = 10, points = 1000) на закрытии 25-й; живая цена 25-й выше максимума окна — новый максимум в точке 25; серия — на 4-й и 6-й ростом (25-я — тоже рост); seq растёт подряд; тот же ряд точек второй раз — те же события`, [
			first.events,
			ev1.filter((e) => e.id === 'candleClose').length,
			ev1.filter((e) => e.id === 'candleClose').every((e) => e.data.time === candlesJ[e.t - 1].t && e.data.dir === (candlesJ[e.t - 1].c >= candlesJ[e.t - 1].o ? 'up' : 'down')),
			ev1.filter((e) => e.id === 'bigCandle'),
			ev1.filter((e) => e.id === 'newHigh'),
			ev1.filter((e) => e.id === 'streak').map((e) => [e.seq, e.t, e.data.count, e.data.dir]),
			seqs.every((q, i) => i === 0 || q === seqs[i - 1] + 1),
			json(ev1) === json(ev1b),
		], [[], 30, true, [{ id: 'bigCandle', seq: 27, t: 26, data: { dir: 'up', value: 10, points: 1000 } }], [{ id: 'newHigh', seq: 25, t: 25, data: { window: 64 } }], [[30, 28, 4, 'up'], [33, 30, 6, 'up']], true, true]);
		// (j2) состояния и фронты: смена тренда, накала, погоды, сжатия — по одному событию на смену; рывок — по фронту с порогом
		// max(0,9 × ATR, 1,5 пункта) и историей ≥ 15 с; максимум / минимум — по фронту относительно последних N − 1 закрытых; тоннель.
		let m = first.memo;
		const step = (over, t) => {
			const r = EV.stepEvents({ ...baseF, at: 31, price: 105, ...over }, P, m, t);
			m = r.memo;
			return r.events.map((e) => `${e.id} ${json(e.data)}`);
		};
		const states = [step({ trend: 'bull' }, 100), step({ trend: 'bull' }, 101), step({ trend: 'none' }, 102), step({ heat: 'hot' }, 103), step({ heat: 'normal' }, 104), step({ weather: 'storm' }, 105), step({ weather: 'active' }, 106), step({ squeeze: 'on' }, 107), step({ squeeze: 'off' }, 108)];
		const pump = [];
		const pumpAt = (t, price, ago, hist, atr = 0.1) => pump.push(...step({ price, priceAgo: ago, historySec: hist, atr }, t));
		pumpAt(200, 100.3, 100, 14);
		pumpAt(201, 100.3, 100, 15);
		pumpAt(202, 100.3, 100, 16);
		pumpAt(203, 99, 100, 17);
		pumpAt(204, 100.3, 100, 18);
		pumpAt(205, 100, 100, 19);
		pumpAt(206, 100.089, 100, 20);
		pumpAt(207, 100.09, 100, 21);
		const pumpResult = [...pump];
		const winHi = Math.max(...candlesJ.slice(0, 31).map((c) => c.h));
		const winLo = Math.min(...candlesJ.slice(0, 31).map((c) => c.l));
		// Полоса (130 / 90) шире окна (окно ≈ 98,5…116): максимум и минимум — внутри полосы; 131 и 89 — за её краями.
		const band = { upper: 130, lower: 90 };
		const edges = [step({ price: 100, band }, 300), step({ price: winHi + 1, band }, 301), step({ price: winHi + 2, band }, 302), step({ price: winLo - 1, band }, 303), step({ price: winHi + 1, band }, 304), step({ price: 131, band }, 305), step({ price: 105, band }, 306), step({ price: 131, band }, 307), step({ price: 89, band }, 308)];
		expectEqual(`${where}: (j2) состояния: по одному событию на смену (тренд — только на быков/медведей; накал — heatOn / heatOff с состоянием; погода — с прежним; сжатие — on / off), без смены — без события`, states, [
			['trendChange {"dir":"up"}'], [], [], ['heatOn {"state":"hot"}'], ['heatOff {"state":"hot"}'], ['weatherChange {"state":"storm","from":"active"}'], ['weatherChange {"state":"active","from":"storm"}'], ['squeezeOn undefined'], ['squeezeOff undefined'],
		]);
		expectEqual(`${where}: (j2) рывок: истории меньше 15 с — нет; с 15 с — pumpUp один раз (value = +0,3, window 20, points 30); движение держится — без повтора; вниз за порог — pumpDown; после затишья вверх — снова pumpUp; порог max(0,9 × ATR, 1,5 пункта) — движение 0,089 при ATR 0,1 не считается, 0,09 — считается`, pumpResult, [
			'pumpUp {"value":0.3,"window":20,"points":30}',
			'pumpDown {"value":-1,"window":20,"points":100}',
			'pumpUp {"value":0.3,"window":20,"points":30}',
			'pumpUp {"value":0.09,"window":20,"points":9}',
		]);
		expectEqual(`${where}: (j2) новый максимум / минимум — по фронту (первая точка и держание — не событие), выход из тоннеля — по фронту вверх и вниз`, edges, [[], ['newHigh {"window":64}'], [], ['newLow {"window":64}'], ['newHigh {"window":64}'], ['breakout undefined'], [], ['newHigh {"window":64}', 'breakout undefined'], ['newLow {"window":64}', 'breakdown undefined']]);
		expectEqual(`${where}: (j2) пункта нет — условия «≥ m пунктов» не действуют: крупная свеча только по среднему телу, рывок только по ATR; кольцо — до 32 последних`, [
			EV.stepEvents({ ...baseF, at: 26, price: 115, point: null }, P, EV.stepEvents({ ...baseF, at: 25, price: 105, point: null }, P, null, 0).memo, 26).events.filter((e) => e.id === 'bigCandle'),
			EV.stepEvents({ ...baseF, at: 26, price: 115, point: null, bigCandleMinPoints: 1e9 }, P, EV.stepEvents({ ...baseF, at: 25, price: 105, point: null }, P, null, 0).memo, 26).events.filter((e) => e.id === 'bigCandle'),
			EV.pushEvents(Array.from({ length: 32 }, (_, i) => ({ id: 'x', seq: i + 1, t: i })), [{ id: 'y', seq: 33, t: 32 }]).map((e) => e.seq).slice(0, 3),
		], [[{ id: 'bigCandle', seq: 2, t: 26, data: { dir: 'up', value: 10 } }], [{ id: 'bigCandle', seq: 2, t: 26, data: { dir: 'up', value: 10 } }], [2, 3, 4]]);
		// (j3) слой, ролик: 100 свечей за 100 с (свеча в секунду), крупная свеча — 40-я, серия шести ростом — 70…75; события слоя —
		// на сетке 0,4 с: закрытие — на первой точке сетки после закрытия свечи; до готовности (25 закрытых) событий нет;
		// события смены состояний — в тех же точках, что `changes` плашек; тот же t дважды и вразнобой — те же события; слой
		// без draw — те же события; кольцо — 32 последних.
		const clip = [];
		for (let i = 0; i < 100; i++) {
			if (i === 40) clip.push({ t: F + i * MIN, o: 100, c: 110, h: 111, l: 99.5, v: 5 });
			else if (i >= 70 && i <= 75) clip.push({ t: F + i * MIN, o: 100 + (i - 70) * 0.2, c: 100.8 + (i - 70) * 0.2, h: 101.5 + (i - 70) * 0.2, l: 99.5, v: 2 });
			else clip.push({ t: F + i * MIN, o: 100, c: 100 + (i % 2 ? -0.3 : 0.3), h: 100.6, l: 99.4, v: 1 });
		}
		const styleJ = chart.normalizeStyle({ ...base, titleShowChange: false, titleShowPrice: false });
		const propsJ = () => ({ instrument: BTC, mode: 'interval', from: F, to: F + 100 * MIN, duration: 100, candles: clip, style: styleJ });
		const netJ = makeEnv(binance());
		const shown = await layer.create(propsJ(), netJ.env);
		const hidden = await layer.create(propsJ(), netJ.env);
		await settle();
		const eventsOf = (inst, t) => inst.signals?.(frameAt(t)).events.map((e) => `${e.id}#${e.seq}@${r3(e.t)}${e.data ? ':' + Object.entries(e.data).filter(([k]) => k !== 'time').map(([k, v]) => `${k}=${typeof v === 'number' ? r3(v) : v}`).join(',') : ''}`);
		const idsOf = (inst, t) => inst.signals?.(frameAt(t)).events.map((e) => e.id);
		const gridT = (closeT) => r3(Math.ceil(closeT / 0.4 - 1e-9) * 0.4);
		// До готовности (25 закрытых) событий нет; первое событие — закрытие 26-й на t = 26.
		const e24 = eventsOf(shown, 24.9);
		const e25 = eventsOf(shown, 25.2);
		const at40 = eventsOf(shown, 40);
		const closes40 = at40.filter((x) => x.startsWith('candleClose'));
		// (тренд на этом ряду мигает каждую свечу — номера закрытий идут через событие тренда, потому сравниваются без номеров)
		const wantCloses = Array.from({ length: 15 }, (_, k) => `candleClose@${gridT(26 + k)}:dir=${(26 + k) % 2 ? 'up' : 'down'}`);
		const noSeq = (list) => list.map((x) => x.replace(/#\d+/, ''));
		const at42 = eventsOf(shown, 42);
		const sig42 = shown.signals?.(frameAt(42));
		const at77 = eventsOf(shown, 77);
		const at = [30, 41.2, 41.6, 70, 74.2, 76.2, 99.9, 100];
		const run = (inst) => at.map((t) => eventsOf(inst, t));
		const forward = run(shown);
		const reverse = run(shown).slice().reverse();
		const noDraw = run(hidden);
		shown.draw(recorder().ctx, frameAt(50));
		const drawn = run(shown);
		const copied = (inst, t) => {
			const a = inst.signals?.(frameAt(t));
			a.events[0].seq = -1;
			a.events[0].data && (a.events[0].data.dir = 'x');
			return eventsOf(inst, t)[0];
		};
		// События смены состояний — в тех же точках сетки, что записи `changes` (тренд, накал, «погода», сжатие).
		const kindOf = { trend: ['trendChange'], heat: ['heatOn', 'heatOff'], weather: ['weatherChange'], squeeze: ['squeezeOn', 'squeezeOff'] };
		const samePoint = (sig, list) => ['trend', 'heat', 'weather', 'squeeze'].every((id) => sig.changes[id] === undefined || list.some((x) => kindOf[id].some((k) => x.startsWith(`${k}#`)) && Number(x.split('@')[1].split(':')[0]) === r3(sig.changes[id].at)));
		const kindsOf = (x) => x.split('#')[0];
		expectEqual(`${where}: (j3) ролик: до готовности событий нет, с 26-й свечи — закрытия по одному на свечу на первой точке сетки после закрытия (на t = 40 — ${closes40.length}); на t = 42 — рывок, максимум и выход из тоннеля в точке 40,4 (цена пути превысила окно), перегрев на 40,8, закрытие 40-й, крупная свеча (value = 10, points = 1000) и события состояний — в тех же точках, что changes; серия — на 4-й (t = 74) и 6-й (t = 76)`, [
			e24,
			e25,
			closes40.length,
			json(noSeq(closes40)) === json(wantCloses),
			at42.filter((x) => /^(pumpUp|newHigh|breakout|heatOn|bigCandle)/.test(x)),
			samePoint(sig42, at42),
			at77.filter((x) => x.startsWith('streak')),
			forward[7].length,
			new Set(forward[7].map((x) => Number(x.split('#')[1].split('@')[0]))).size,
			json([forward[7].map((x) => Number(x.split('@')[1].split(':')[0])).every((t, i, l) => i === 0 || t >= l[i - 1]), forward[7][0].split('@')[1].split(':')[0], forward[7][31].split('@')[1].split(':')[0]]),
		], [
			[],
			[],
			15,
			true,
			['pumpUp#26@40.4:value=2.16,window=20,points=216', 'newHigh#27@40.4:window=80', 'breakout#28@40.4', 'heatOn#29@40.8:state=hot', 'bigCandle#31@41.2:dir=up,value=10,points=1000'],
			true,
			['streak#78@74:dir=up,count=4', 'streak#85@76:dir=up,count=6'],
			32,
			32,
			json([true, '75.6', '99.2']),
		]);
		expectEqual(`${where}: (j3) тот же t дважды, вразнобой и после draw — те же события; слой без draw — те же события; ответ — копия (правка события не меняет следующих ответов); события только на сетке 0,4 с`, [
			json(forward) === json(run(shown)),
			json(forward) === json(reverse.slice().reverse()),
			json(forward) === json(drawn),
			json(forward) === json(noDraw),
			copied(shown, 100) === forward[7][0],
			copied(hidden, 100) === forward[7][0],
			forward.flat().every((x) => Math.abs(Number(x.split('@')[1].split(':')[0]) * 2.5 % 1) < 1e-6),
			[...new Set(idsOf(shown, 100).map(kindsOf))].sort(),
		], [true, true, true, true, true, true, true, ['breakout', 'candleClose', 'pumpDown', 'pumpUp', 'streak', 'trendChange']]);
		notes.push(`${where}: (j3) события на t = 42: ${at42.join(' ')}; на t = 77 серия: ${at77.filter((x) => x.startsWith('streak')).join(' ')}`);
		shown.dispose?.();
		hidden.dispose?.();
		// (j4) живой режим: записанная лента сделок Binance — цена +0,1 % за 16 с при ATR ≈ 30 $ (порог 27 $): истории меньше 15 с —
		// рывка нет; с 16-й секунды — pumpUp один раз с движением за 20 с; дальше движение держится — без повтора.
		{
			const sockets = fakeSockets();
			const liveNet = makeEnv(binance(), { live: true, openSocket: sockets.open });
			const live = await layer.create({ instrument: BTC, mode: 'live', style: styleJ }, liveNet.env);
			await settle();
			const ws = sockets.list[0];
			ws.onopen?.();
			const now = Date.now();
			const frame = (ms) => frameAt(1, now + ms);
			const s0 = live.signals?.(frame(0));
			const p0 = s0?.values.price;
			const trade = (ms, p, id) => ws.onmessage({ data: JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', E: now + ms, s: 'BTCUSDT', a: id, p: String(p), q: '1', f: id, l: id, T: now + ms, m: false, M: true } }) });
			// Сделка раз в 500 мс, каждая +0,003125 %: за 16 с цена +0,1 % (100 $).
			let id = 1;
			const feed = (ms) => trade(ms, p0 * (1 + (ms / 500) * 0.00003125), id++);
			const seen = [];
			for (let ms = 500; ms <= 20_000; ms += 500) {
				feed(ms);
				const sig = live.signals?.(frame(ms));
				for (const e of sig.events) if (e.id.startsWith('pump') && !seen.some((x) => x.seq === e.seq)) seen.push({ ...e, atMs: ms });
			}
			const atr = s0?.values.atr;
			live.dispose?.();
			expectEqual(`${where}: (j4) живой режим: рывок вверх — один раз, на 15-й секунде (история цен достигла 15 с), движение за 20 с ≈ +100 $ (ATR ${r3(atr)}, порог 0,9 × ATR); без повторов, пока движение держится`, [seen.length, seen[0]?.atMs, seen[0]?.id, typeof seen[0]?.data.value === 'number' && Math.abs(seen[0].data.value - 100) < 3, seen[0]?.data.window, seen[0]?.data.points === Math.round(seen[0]?.data.value / 0.01), typeof seen[0]?.seq === 'number' && seen[0].seq >= 1, seen[0]?.t], [1, 15_000, 'pumpUp', true, 20, true, true, 1]);
		}
		// (j5) каталог: события — записи вида event с подписями ru / en и полями данных.
		const cat = Object.fromEntries(chart.signalCatalog.map((d) => [d.id, d]));
		const EVENT_IDS = ['candleClose', 'bigCandle', 'streak', 'trendChange', 'pumpUp', 'pumpDown', 'newHigh', 'newLow', 'breakout', 'breakdown', 'squeezeOn', 'squeezeOff', 'heatOn', 'heatOff', 'weatherChange'];
		expectEqual(`${where}: (j5) каталог: 15 событий вида event, заголовки ru / en непустые, поля данных — id, подписи ru / en и формат; pumpUp — value и window, heatOn — state, bigCandle — dir / value / points`, [
			chart.signalCatalog.filter((d) => d.kind === 'event').map((d) => d.id),
			EVENT_IDS.every((id) => cat[id].title.ru.trim() && cat[id].title.en.trim()),
			chart.signalCatalog.filter((d) => d.kind === 'event').flatMap((d) => d.data ?? []).every((f) => f.id && f.title.ru.trim() && f.title.en.trim()),
			cat.pumpUp.data.map((f) => [f.id, f.format ?? null]),
			cat.heatOn.data.map((f) => [f.id, f.format ?? null]),
			cat.bigCandle.data.map((f) => [f.id, f.format ?? null]),
			(await loadTs('plugins-dev/chart/catalog.ts', 'chart-market-catalog')).SIGNAL_EVENT_IDS,
			EVENT_IDS.every((id) => cat[id].kind === 'event'),
		], [EVENT_IDS, true, true, [['value', 'signedPrice'], ['points', 'integer'], ['window', 'integer']], [['state', 'text']], [['dir', 'text'], ['value', 'signedPrice'], ['points', 'integer']], EVENT_IDS, true]);
	}
	// ── (h) каталог ───────────────────────────────────────────────────────────────────────────────
	{
		const ids = chart.signalCatalog.map((d) => d.id);
		const dup = (list) => list.filter((id, i) => list.indexOf(id) !== i);
		expectEqual(`${where}: (h) каталог — id уникальны, заголовок ru и en у каждого, у состояний — подписи всех значений (по два и больше); события — с 3.1 (j5)`, [dup(ids), chart.signalCatalog.every((d) => typeof d.title?.ru === 'string' && d.title.ru.trim().length > 0 && typeof d.title?.en === 'string' && d.title.en.trim().length > 0), chart.signalCatalog.filter((d) => d.kind === 'state').every((d) => (d.states?.length ?? 0) >= 2 && d.states.every((s) => s.title.ru.trim() && s.title.en.trim())), chart.signalCatalog.some((d) => d.kind === 'event'), dup(chart.signalCatalog.flatMap((d) => (d.states ?? []).map((s) => d.id + '.' + s.id)))], [[], true, true, true, []]);
		expectEqual(`${where}: (h) формат у числовых значений; единица у отсчёта`, [chart.signalCatalog.find((d) => d.id === 'price')?.format, chart.signalCatalog.find((d) => d.id === 'change24pct')?.format, chart.signalCatalog.find((d) => d.id === 'countdown')?.format, json(chart.signalCatalog.find((d) => d.id === 'countdown')?.unit), chart.signalCatalog.find((d) => d.id === 'trend')?.states?.map((s) => s.id), chart.signalCatalog.filter((d) => d.kind === 'value' && !d.format).map((d) => d.id)], ['price', 'signedPercent', 'duration', json({ ru: 'с', en: 's' }), ['bull', 'bear', 'none'], []]);
		// Каждый id значений и состояний кадров — из каталога; обратное не требуется (часть значений появляется только в живом режиме или с 24 ч).
		const known = Object.fromEntries(chart.signalCatalog.map((d) => [d.id, d]));
		{
			const net = makeEnv(binance());
			const inst = await layer.create(props(), net.env);
			await settle();
			inst.draw(recorder().ctx, frameAt(40));
			const liveSockets = fakeSockets();
			const liveInst = await layer.create({ instrument: BTC, mode: 'live', style }, makeEnv(binance(), { live: true, openSocket: liveSockets.open }).env);
			await settle();
			const frames = [inst.signals?.(frameAt(40)), inst.signals?.(frameAt(3)), liveInst.signals?.(frameAt(1, Date.now()))];
			liveInst.dispose?.();
			inst.dispose?.();
			const unknown = frames.map((f) => SG.unknownSignalIds(f));
			const stateIdsKnown = frames.map((f) => Object.entries(f.states).every(([id, v]) => (known[id]?.states ?? []).some((s) => s.id === v)));
			expectEqual(`${where}: (h) каждый id значений и состояний кадров (ролик, начало ролика, живой) есть в каталоге; значения состояний — из подписей каталога`, [unknown, stateIdsKnown], [[[], [], []], [true, true, true]]);
			notes.push(`${where}: (h) значений в кадрах: ${frames.map((f) => Object.keys(f.values).length).join(' / ')} из ${chart.signalCatalog.filter((d) => d.kind === 'value').length} в каталоге; состояний: ${frames.map((f) => Object.keys(f.states).join('+')).join(' / ')};${frames[2] ? ` живой кадр: цена ${frames[2].values.price}, RSI ${frames[2].values.rsi}, ATR ${frames[2].values.atr}, %B ${frames[2].values.bbPercentB}, «погода» ${frames[2].states.weather}, тренд ${frames[2].states.trend}` : ''}`);
		}
	}
	void HERE;
	void ST;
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
	const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'chart-market-'));
	const t = {
		root,
		distr: path.join(root, 'distr-plugins'),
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
	await chartMarketCase(t);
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
