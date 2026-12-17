// chart 0.1 (openspec/changes/add-chart-plugin): плагин «График» — только слой `layer.js`.
//
// Всё без сети: ответы источников — записанные (`_chart-fixtures.json`, Мосбиржа — ручные по форме
// ISS) или поддельные серверы, которые ведут себя как API источника (страницы, порядок, границы).
//   4.2/4.3 разбор: свечи и инструменты каждого источника; склейка страниц без дыр и повторов
//           (пустые окна, перекрытие страниц, «новые первыми»); ошибка называет источник;
//   4.4     потолок 20 000 — до загрузки (круглосуточные) и по ходу (Мосбиржа); пауза между
//           страницами; переподключение потока с паузой;
//   5.1     normalizeStyle: недостающее — умолчанием, чужое и негодное — прочь; встроенные стили;
//   5.2     кадр на поддельный контекст для каждого вида, фона и подписи источника;
//   5.3     ролик: t = 15 из 30 — половина периода; один t дважды и кадры в обратном порядке — те же
//           вызовы;
//   5.4     живой режим на поддельном потоке: последняя свеча обновляется, новая появляется;
//           update со стилем не открывает второе соединение и не перезапрашивает историю.

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ID = path.basename(fileURLToPath(import.meta.url), '.mjs');
const HERE = path.dirname(fileURLToPath(import.meta.url));

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const MSK = 3 * HOUR;

// ── Поддельный холст: записывает вызовы и присваивания (как в plugins-check.mjs) ────────────
function recorder() {
	const calls = [];
	const state = {};
	const gradient = () => ({ addColorStop: (...a) => calls.push(['addColorStop', ...a]) });
	const target = {
		canvas: { width: 1280, height: 720 },
		measureText: (text) => ({ width: String(text).length * 7 }),
		createLinearGradient: (...a) => (calls.push(['createLinearGradient', ...a.map(r3)]), gradient()),
		getLineDash: () => [],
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
const r3 = (n) => Math.round(n * 1000) / 1000;
const frameAt = (t, over = {}) => ({ t, now: 0, width: 1280, height: 720, pixelRatio: 1, ...over });
const drawCalls = (inst, t, over) => {
	const r = recorder();
	inst.draw(r.ctx, frameAt(t, over));
	return r.calls;
};
const texts = (calls) => calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);

// ── Поддельная сеть ──────────────────────────────────────────────────────────────────────────
const json = (body, status = 200) => ({ status, body });
function makeEnv(route, over = {}) {
	const calls = [];
	const logs = [];
	const env = {
		host: 'site',
		live: false,
		async fetch(url) {
			calls.push(url);
			const r = await route(url);
			if (r instanceof Error) throw r;
			const res = r ?? json({ message: 'нет такого адреса в подделке' }, 404);
			return { ok: res.status >= 200 && res.status < 300, status: res.status, text: async () => (typeof res.body === 'string' ? res.body : JSON.stringify(res.body)) };
		},
		log: (level, text) => logs.push([level, text]),
		signal: new AbortController().signal,
		...over,
	};
	return { env, calls, logs };
}
const params = (url) => new URL(url).searchParams;

/** Рынок: свечи с шагом `step`; `skip(i)` — торгов не было. */
function market(start, count, step, skip = () => false) {
	const out = [];
	for (let i = 0; i < count; i++) {
		if (skip(i)) continue;
		const o = 1000 + i;
		const c = o + (i % 3 === 0 ? -0.5 : 0.75);
		out.push({ t: start + i * step, o, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, c, v: 10 + (i % 7) });
	}
	return out;
}
const inRange = (list, from, to) => list.filter((c) => c.t >= from && c.t < to);

function mskParts(t) {
	const d = new Date(t + MSK);
	const p = (n) => String(n).padStart(2, '0');
	return { date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`, time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}` };
}
const mskString = (t) => `${mskParts(t).date} ${mskParts(t).time}`;

/** Серверы, которые ведут себя как API источника (страницы, порядок, границы окна). */
const servers = {
	binance: (list, step, { overlap = false } = {}) => (url) => {
		if (!url.startsWith('https://api.binance.com/api/v3/klines?')) return null;
		const p = params(url);
		const s = +p.get('startTime');
		const e = +p.get('endTime');
		let rows = list.filter((c) => c.t >= s && c.t <= e);
		// Неаккуратный сервер: в начало страницы — свеча прошлой страницы.
		if (overlap) {
			const prev = list.filter((c) => c.t < s).pop();
			if (prev) rows = [prev, ...rows];
		}
		rows = rows.slice(0, +p.get('limit'));
		return json(rows.map((c) => [c.t, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), c.t + step - 1, '0', 1, '0', '0', '0']));
	},
	coinbase: (list) => (url) => {
		const m = /^https:\/\/api\.exchange\.coinbase\.com\/products\/([^/]+)\/candles\?/.exec(url);
		if (!m) return null;
		const p = params(url);
		const g = +p.get('granularity') * 1000;
		const s = Date.parse(p.get('start'));
		const e = Date.parse(p.get('end'));
		if (Math.floor((e - s) / g) + 1 > 300) return json({ message: 'granularity too small for the requested time range. Count of aggregations requested exceeds 300' }, 400);
		const rows = list.filter((c) => c.t >= s && c.t <= e).reverse();
		return json(rows.map((c) => [c.t / 1000, c.l, c.h, c.o, c.c, c.v]));
	},
	bybit: (list) => (url) => {
		if (!url.startsWith('https://api.bybit.com/v5/market/kline?')) return null;
		const p = params(url);
		const s = +p.get('start');
		const e = +p.get('end');
		const rows = list.filter((c) => c.t >= s && c.t <= e).slice(-+p.get('limit')).reverse();
		return json({ retCode: 0, retMsg: 'OK', result: { category: 'spot', symbol: p.get('symbol'), list: rows.map((c) => [String(c.t), String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), '0']) } });
	},
	okx: (list) => (url) => {
		if (!url.startsWith('https://www.okx.com/api/v5/market/history-candles?')) return null;
		const p = params(url);
		const before = +p.get('before');
		const after = +p.get('after');
		const rows = list.filter((c) => c.t > before && c.t < after).slice(-+p.get('limit')).reverse();
		return json({ code: '0', msg: '', data: rows.map((c) => [String(c.t), String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), '0', '0', '1']) });
	},
	moex: (list, step) => (url) => {
		if (!/^https:\/\/iss\.moex\.com\/iss\/engines\/.+\/candles\.json\?/.test(url)) return null;
		const p = params(url);
		const start = +p.get('start');
		const rows = list.filter((c) => mskParts(c.t).date >= p.get('from') && mskParts(c.t).date <= p.get('till')).slice(start, start + 500);
		return json({
			candles: {
				columns: ['open', 'close', 'high', 'low', 'value', 'volume', 'begin', 'end'],
				data: rows.map((c) => [c.o, c.c, c.h, c.l, c.v * c.c, c.v, mskString(c.t), mskString(c.t + step - 1000)]),
			},
		});
	},
};

// ── Подменённые таймеры: короткие паузы (страницы) идут сразу, длинные (опрос, переподключение,
// пинг) — вручную. Все паузы записываются. ───────────────────────────────────────────────────
function fakeTimers() {
	const saved = { setTimeout, clearTimeout, setInterval, clearInterval };
	const pending = new Map();
	const delays = [];
	let seq = 0;
	globalThis.setTimeout = (fn, ms = 0) => {
		const id = ++seq;
		delays.push(ms);
		if (ms <= 200) Promise.resolve().then(() => fn());
		else pending.set(id, { fn, ms, repeat: false });
		return id;
	};
	globalThis.clearTimeout = (id) => pending.delete(id);
	globalThis.setInterval = (fn, ms) => {
		const id = ++seq;
		pending.set(id, { fn, ms, repeat: true });
		return id;
	};
	globalThis.clearInterval = (id) => pending.delete(id);
	return {
		delays,
		pending: () => [...pending.values()].map((x) => ({ ms: x.ms, repeat: x.repeat })),
		/** Сработать таймерам с этой паузой (повторяющиеся остаются). */
		async fire(ms) {
			for (const [id, x] of [...pending]) {
				if (x.ms !== ms) continue;
				if (!x.repeat) pending.delete(id);
				x.fn();
			}
			await settle();
		},
		restore() {
			Object.assign(globalThis, saved);
		},
	};
}
const settle = async () => {
	for (let i = 0; i < 20; i++) await new Promise((r) => saved.setImmediate(r));
};
const saved = { setImmediate };

/** Поддельный WebSocket хозяина. */
function fakeSockets() {
	const list = [];
	const open = (url) => {
		const s = {
			url,
			sent: [],
			closed: false,
			onopen: null,
			onmessage: null,
			onclose: null,
			onerror: null,
			send(m) {
				this.sent.push(m);
			},
			close() {
				this.closed = true;
			},
		};
		list.push(s);
		return s;
	};
	return { list, open };
}

async function errorOf(promise) {
	try {
		await promise;
		return null;
	} catch (e) {
		return e;
	}
}

export default async function chartCase(t) {
	const { root, distr, fail, expectEqual, exists } = t;
	const { version: LINE } = JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', ID, 'plugin.json'), 'utf8'));
	const where = `${ID} ${LINE}`;
	const file = path.join(distr, `${ID}@${LINE}`, 'layer.js');
	if (!(await exists(file))) return fail(where, `нет сборки ${ID}@${LINE} — npm run plug:build ${ID}`);
	const fx = JSON.parse(await fs.readFile(path.join(HERE, '_chart-fixtures.json'), 'utf8'));
	const chart = await import(pathToFileURL(file).href + '?case=chart');
	const layer = chart.default;

	// ── Справочник ────────────────────────────────────────────────────────────────────────────
	expectEqual(`${where}: тип слоя`, layer.type, 'chart');
	expectEqual(`${where}: источники`, chart.sources.map((s) => s.id), ['binance', 'coinbase', 'bybit', 'okx', 'moex']);
	expectEqual(`${where}: задержка Мосбиржи`, chart.sources.find((s) => s.id === 'moex').delayMinutes, 15);
	expectEqual(`${where}: у бирж задержки нет`, chart.sources.filter((s) => s.delayMinutes).map((s) => s.id), ['moex']);
	expectEqual(`${where}: интервалы — общие обозначения`, chart.sources.every((s) => s.intervals.length && s.intervals.every((i) => chart.INTERVALS.includes(i))), true);
	expectEqual(`${where}: интервалы Coinbase`, chart.sources.find((s) => s.id === 'coinbase').intervals, ['1m', '5m', '15m', '1h', '6h', '1d']);
	expectEqual(`${where}: интервалы Мосбиржи`, chart.sources.find((s) => s.id === 'moex').intervals, ['1m', '1h', '1d', '1w', '1M']);
	expectEqual(`${where}: MAX_CANDLES`, chart.MAX_CANDLES, 20000);
	{
		const { env, calls } = makeEnv(() => null);
		expectEqual(`${where}: группы Binance`, await chart.listGroups('binance', env), [{ id: 'spot', title: { ru: 'Крипта, спот', en: 'Crypto, spot' } }]);
		expectEqual(`${where}: группы Мосбиржи`, (await chart.listGroups('moex', env)).map((g) => g.id), ['shares', 'bonds', 'currency', 'metals', 'etf', 'index']);
		expectEqual(`${where}: группы — без сети`, calls.length, 0);
		expectEqual(`${where}: нет источника`, (await errorOf(chart.listGroups('nope', env)))?.message, 'График: нет источника «nope»');
	}

	// ── 4.2/4.3 Инструменты ────────────────────────────────────────────────────────────────────
	{
		const moexBoards = {
			TQBR: fx.moex.securitiesTQBR,
			SNDX: fx.moex.securitiesSNDX,
			TQOB: { securities: { columns: ['SECID', 'BOARDID', 'SHORTNAME', 'STATUS'], data: [['SU26238RMFS4', 'TQOB', 'ОФЗ 26238', 'A']] } },
			TQCB: { securities: { columns: ['SECID', 'BOARDID', 'SHORTNAME', 'STATUS'], data: [['RU000A0JX0J2', 'TQCB', 'Корп. 1', 'A'], ['SU26238RMFS4', 'TQCB', 'ОФЗ 26238', 'A']] } },
			CETS: { securities: { columns: ['SECID', 'BOARDID', 'SHORTNAME'], data: [['USD000UTSTOM', 'CETS', 'USDRUB_TOM'], ['GLDRUB_TOM', 'CETS', 'GLDRUB_TOM'], ['CNYRUB_TOM', 'CETS', 'CNYRUB_TOM']] } },
		};
		const { env, calls } = makeEnv((url) => {
			if (url.startsWith('https://api.binance.com/api/v3/exchangeInfo?')) return json(fx.binance.exchangeInfo);
			if (url === 'https://api.exchange.coinbase.com/products') return json(fx.coinbase.products);
			if (url.startsWith('https://api.bybit.com/v5/market/instruments-info?category=spot')) return json(fx.bybit.instruments);
			if (url === 'https://www.okx.com/api/v5/public/instruments?instType=SPOT') return json(fx.okx.instruments);
			const m = /^https:\/\/iss\.moex\.com\/iss\/engines\/[a-z]+\/markets\/[a-z]+\/boards\/([A-Z]+)\/securities\.json\?iss\.meta=off&iss\.only=securities$/.exec(url);
			if (m && moexBoards[m[1]]) return json(moexBoards[m[1]]);
			return null;
		});
		expectEqual(`${where}: инструменты Binance (TRADING)`, await chart.listInstruments('binance', 'spot', env), [
			{ symbol: 'BTCUSDT', title: 'BTC / USDT' },
			{ symbol: 'ETHBTC', title: 'ETH / BTC' },
		]);
		expectEqual(`${where}: запрос Binance — спот и TRADING`, calls.at(-1), 'https://api.binance.com/api/v3/exchangeInfo?permissions=SPOT&symbolStatus=TRADING&showPermissionSets=false');
		expectEqual(`${where}: инструменты Coinbase (online)`, await chart.listInstruments('coinbase', 'spot', env), [
			{ symbol: 'BTC-USD', title: 'BTC / USD' },
			{ symbol: 'ETH-EUR', title: 'ETH / EUR' },
		]);
		expectEqual(`${where}: инструменты Bybit (Trading)`, await chart.listInstruments('bybit', 'spot', env), [
			{ symbol: 'BTCUSDT', title: 'BTC / USDT' },
			{ symbol: 'ETHUSDT', title: 'ETH / USDT' },
		]);
		expectEqual(`${where}: инструменты OKX (live)`, await chart.listInstruments('okx', 'spot', env), [
			{ symbol: 'BTC-USDT', title: 'BTC / USDT' },
			{ symbol: 'ETH-USDT', title: 'ETH / USDT' },
		]);
		expectEqual(`${where}: акции Мосбиржи (STATUS N — прочь)`, await chart.listInstruments('moex', 'shares', env), [
			{ symbol: 'GAZP', title: 'ГАЗПРОМ ао' },
			{ symbol: 'SBER', title: 'Сбербанк' },
		]);
		expectEqual(`${where}: индексы Мосбиржи`, await chart.listInstruments('moex', 'index', env), [
			{ symbol: 'IMOEX', title: 'Индекс МосБиржи' },
			{ symbol: 'RTSI', title: 'Индекс РТС' },
		]);
		expectEqual(`${where}: облигации и ОФЗ — два режима, без повторов`, await chart.listInstruments('moex', 'bonds', env), [
			{ symbol: 'RU000A0JX0J2', title: 'Корп. 1' },
			{ symbol: 'SU26238RMFS4', title: 'ОФЗ 26238' },
		]);
		expectEqual(`${where}: валюта без металлов`, (await chart.listInstruments('moex', 'currency', env)).map((x) => x.symbol), ['CNYRUB_TOM', 'USD000UTSTOM']);
		const before = calls.length;
		expectEqual(`${where}: металлы — список без сети`, (await chart.listInstruments('moex', 'metals', env)).map((x) => x.symbol), ['GLDRUB_TOM', 'SLVRUB_TOM']);
		expectEqual(`${where}: металлы не ходят в сеть`, calls.length, before);
		expectEqual(`${where}: чужая группа`, (await errorOf(chart.listInstruments('okx', 'futures', env)))?.message, 'OKX: нет группы «futures»');
	}

	// ── 4.2 Свечи из записанных ответов ────────────────────────────────────────────────────────
	{
		const from = Date.UTC(2026, 11, 1, 0);
		const to = Date.UTC(2026, 11, 1, 3);
		const rows = {
			binance: fx.binance.klines.map((r) => [r[0], r[1], r[2], r[3], r[4], r[5]]),
			coinbase: [...fx.coinbase.candles].reverse().map((r) => [r[0] * 1000, r[3], r[2], r[1], r[4], r[5]]),
			bybit: [...fx.bybit.kline.result.list].reverse().map((r) => r.slice(0, 6)),
			okx: [...fx.okx.candles.data].reverse().map((r) => r.slice(0, 6)),
		};
		const recorded = {
			binance: { symbol: 'BTCUSDT', body: fx.binance.klines, url: `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1h&startTime=${from}&endTime=${to - 1}&limit=1000` },
			coinbase: { symbol: 'BTC-USD', body: fx.coinbase.candles, url: 'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600&start=2026-12-01T00:00:00.000Z&end=2026-12-01T02:59:59.000Z' },
			bybit: { symbol: 'BTCUSDT', body: fx.bybit.kline, url: `https://api.bybit.com/v5/market/kline?category=spot&symbol=BTCUSDT&interval=60&start=${from}&end=${to - 1}&limit=1000` },
			okx: { symbol: 'BTC-USDT', body: fx.okx.candles, url: `https://www.okx.com/api/v5/market/history-candles?instId=BTC-USDT&bar=1H&before=${from - 1}&after=${to}&limit=100` },
		};
		for (const [source, r] of Object.entries(recorded)) {
			const { env, calls } = makeEnv(() => json(r.body));
			const got = await chart.loadCandles({ source, group: 'spot', symbol: r.symbol, interval: '1h' }, from, to, env);
			const want = rows[source].map((x) => ({ t: Number(x[0]), o: Number(x[1]), h: Number(x[2]), l: Number(x[3]), c: Number(x[4]), v: Number(x[5]) }));
			expectEqual(`${where}: свечи ${source} из записанного ответа`, got, want);
			expectEqual(`${where}: запрос ${source}`, calls, [r.url]);
		}
		// Мосбиржа: время в ответе — московское.
		const { env, calls } = makeEnv((url) => (params(url).get('start') === '0' ? json(fx.moex.candles) : json({ candles: { columns: fx.moex.candles.candles.columns, data: [] } })));
		const got = await chart.loadCandles({ source: 'moex', group: 'shares', symbol: 'SBER', interval: '1h' }, Date.UTC(2026, 11, 1, 7), Date.UTC(2026, 11, 1, 9), env);
		expectEqual(`${where}: свечи Мосбиржи (MSK → UTC)`, got, [
			{ t: Date.UTC(2026, 11, 1, 7), o: 300.1, h: 302, l: 299.8, c: 301.5, v: 410000 },
			{ t: Date.UTC(2026, 11, 1, 8), o: 301.5, h: 301.9, l: 300.2, c: 300.9, v: 328000 },
		]);
		expectEqual(`${where}: запросы Мосбиржи — по смещению до пустой страницы`, calls, [
			'https://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities/SBER/candles.json?interval=60&from=2026-12-01&till=2026-12-01&start=0&iss.meta=off',
			'https://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities/SBER/candles.json?interval=60&from=2026-12-01&till=2026-12-01&start=2&iss.meta=off',
		]);
		const bonds = makeEnv(() => json({ candles: { columns: ['open', 'close', 'high', 'low', 'value', 'volume', 'begin', 'end'], data: [] } }));
		await chart.loadCandles({ source: 'moex', group: 'bonds', symbol: 'SU26238RMFS4', interval: '1d' }, Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1), bonds.env);
		expectEqual(`${where}: свечи облигаций — без режима торгов`, bonds.calls, [
			'https://iss.moex.com/iss/engines/stock/markets/bonds/securities/SU26238RMFS4/candles.json?interval=24&from=2026-11-01&till=2026-12-01&start=0&iss.meta=off',
		]);
	}

	// ── 4.2/4.3 Склейка страниц: без дыр и повторов ─────────────────────────────────────────────
	{
		const timers = fakeTimers();
		try {
			const start = Date.UTC(2026, 10, 2, 0);
			const cases = [
				// Binance: 2500 минут, окно 1000; второе окно целиком без торгов, страницы перекрываются.
				{ source: 'binance', symbol: 'BTCUSDT', interval: '1m', step: MIN, count: 2500, skip: (i) => i >= 1000 && i < 2050, overlap: true, pause: 0 },
				{ source: 'coinbase', symbol: 'BTC-USD', interval: '1m', step: MIN, count: 650, skip: (i) => i % 97 === 5, pause: 120 },
				{ source: 'bybit', symbol: 'BTCUSDT', interval: '1m', step: MIN, count: 2500, skip: (i) => i % 13 === 0, pause: 0 },
				{ source: 'okx', symbol: 'BTC-USDT', interval: '1m', step: MIN, count: 250, skip: () => false, pause: 110 },
				{ source: 'okx', symbol: 'BTC-USDT', interval: '1d', step: DAY, count: 120, skip: () => false, pause: 110 },
			];
			for (const c of cases) {
				const all = market(start, c.count, c.step, c.skip);
				const from = start + 7 * c.step + 1;
				const to = start + (c.count - 3) * c.step;
				const { env, calls } = makeEnv(servers[c.source](all, c.step, { overlap: c.overlap }));
				const progress = [];
				const before = timers.delays.length;
				const got = await chart.loadCandles({ source: c.source, group: 'spot', symbol: c.symbol, interval: c.interval }, from, to, env, (n) => progress.push(n));
				const label = `${where}: склейка ${c.source} ${c.interval}`;
				expectEqual(`${label} — ровно свечи периода`, got, inRange(all, from, to));
				expectEqual(`${label} — по возрастанию без повторов`, got.every((x, i) => i === 0 || x.t > got[i - 1].t), true);
				expectEqual(`${label} — прогресс по страницам`, [progress.length, progress.at(-1), progress.every((n, i) => i === 0 || n >= progress[i - 1])], [calls.length, got.length, true]);
				expectEqual(`${label} — пауза между страницами`, timers.delays.slice(before), c.pause ? Array(calls.length - 1).fill(c.pause) : []);
			}
			// Мосбиржа: торги 10:00–19:59 по Москве, период с середины дня; страницы по 500 до пустой.
			const day = Date.UTC(2026, 11, 7);
			const all = market(day, 4 * 1440, MIN, (i) => {
				const h = new Date(day + i * MIN + MSK).getUTCHours();
				return h < 10 || h >= 20;
			});
			const from = day + 8 * HOUR + 30 * MIN;
			const to = day + 3 * DAY + 12 * HOUR;
			const { env, calls } = makeEnv(servers.moex(all, MIN));
			const got = await chart.loadCandles({ source: 'moex', group: 'shares', symbol: 'SBER', interval: '1m' }, from, to, env);
			expectEqual(`${where}: склейка Мосбиржи — ровно свечи периода`, got, inRange(all, from, to));
			expectEqual(`${where}: склейка Мосбиржи — страницы`, calls.map((u) => params(u).get('start')), ['0', '500', '1000', '1500', '2000', '2400']);
		} finally {
			timers.restore();
		}
	}

	// ── 4.2 Ошибка называет источник; остальные работают ──────────────────────────────────────
	{
		const inst = (source, symbol = 'X') => ({ source, group: source === 'moex' ? 'shares' : 'spot', symbol, interval: '1h' });
		const span = [Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 1, 5)];
		const msg = async (source, route, symbol) => {
			const { env } = makeEnv(route);
			const e = await errorOf(chart.loadCandles(inst(source, symbol), ...span, env));
			return e ? [e.name, e.source, e.message] : null;
		};
		expectEqual(`${where}: ошибка Binance 400`, await msg('binance', () => json(fx.binance.error400, 400)), ['ChartSourceError', 'binance', 'Binance: ответ 400 — Invalid symbol.']);
		expectEqual(`${where}: ошибка Binance 451`, await msg('binance', () => json('', 451)), ['ChartSourceError', 'binance', 'Binance: недоступен из этой страны или сети (451)']);
		expectEqual(`${where}: ошибка Coinbase 404`, await msg('coinbase', () => json(fx.coinbase.error404, 404)), ['ChartSourceError', 'coinbase', 'Coinbase: не найдено (404) — NotFound']);
		expectEqual(`${where}: ошибка Bybit retCode`, await msg('bybit', () => json(fx.bybit.error)), ['ChartSourceError', 'bybit', 'Bybit: Not supported symbols']);
		expectEqual(`${where}: ошибка OKX code`, await msg('okx', () => json(fx.okx.error)), ['ChartSourceError', 'okx', "OKX: Instrument ID, Instrument ID code, or Spread ID doesn't exist."]);
		expectEqual(`${where}: Мосбиржа без связи`, await msg('moex', () => json('', 0)), ['ChartSourceError', 'moex', 'Мосбиржа: нет связи']);
		expectEqual(`${where}: сеть хозяина упала`, await msg('okx', () => new Error('Failed to fetch')), ['ChartSourceError', 'okx', 'OKX: нет связи (Failed to fetch)']);
		expectEqual(`${where}: не JSON`, await msg('bybit', () => json('<html>')), ['ChartSourceError', 'bybit', 'Bybit: непонятный ответ (не JSON)']);
		const unsupported = makeEnv(() => null);
		const wrongInterval = await errorOf(chart.loadCandles({ ...inst('coinbase'), interval: '3m' }, ...span, unsupported.env));
		expectEqual(`${where}: чужой интервал — без запроса`, [wrongInterval?.message, unsupported.calls.length], ['Coinbase: интервал «3m» не поддерживается', 0]);
		// Один источник упал — другой в том же окружении работает.
		const { env } = makeEnv((url) => (url.includes('binance') ? json('', 503) : json(fx.bybit.kline)));
		const failed = await errorOf(chart.loadCandles(inst('binance'), ...span, env));
		const fine = await chart.loadCandles(inst('bybit', 'BTCUSDT'), Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 1, 3), env);
		expectEqual(`${where}: Binance упал, Bybit работает`, [failed?.message, fine.length], ['Binance: сбой на стороне источника (503)', 3]);
		// Отмена хозяином.
		const ac = new AbortController();
		ac.abort();
		const aborted = await errorOf(chart.loadCandles(inst('binance'), ...span, makeEnv(() => json([]), { signal: ac.signal }).env));
		expectEqual(`${where}: отмена`, aborted?.name, 'AbortError');
	}

	// ── 4.4 Потолок 20 000 ─────────────────────────────────────────────────────────────────────
	{
		const { env, calls } = makeEnv(() => json([]));
		const from = Date.UTC(2026, 10, 1);
		const e = await errorOf(chart.loadCandles({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1m' }, from, from + 15 * DAY, env));
		expectEqual(`${where}: потолок до загрузки`, [e?.name, e?.code, e?.source, e?.limit, e?.count, calls.length], ['ChartCapError', 'too-many-candles', 'binance', 20000, 21600, 0]);
		expectEqual(`${where}: потолок — совет`, e?.message, 'Binance: в периоде около 21 600 свечей, а можно не больше 20 000. Возьмите интервал крупнее или период короче.');
		const okCount = await errorOf(chart.loadCandles({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, from, from + 15 * DAY, makeEnv(() => json([])).env));
		expectEqual(`${where}: тот же период часами — без ошибки`, okCount, null);

		// Мосбиржа (не круглосуточно): заранее не оценить — потолок по ходу загрузки.
		const timers = fakeTimers();
		try {
			const endless = makeEnv((url) => {
				const s = +params(url).get('start');
				const rows = Array.from({ length: 500 }, (_, i) => {
					const t = from + (s + i) * MIN;
					return [100, 101, 102, 99, 1000, 10, mskString(t), mskString(t + 59_000)];
				});
				return json({ candles: { columns: ['open', 'close', 'high', 'low', 'value', 'volume', 'begin', 'end'], data: rows } });
			});
			const cap = await errorOf(chart.loadCandles({ source: 'moex', group: 'shares', symbol: 'SBER', interval: '1m' }, from, from + 100 * DAY, endless.env));
			expectEqual(`${where}: потолок по ходу (Мосбиржа)`, [cap?.name, cap?.count, endless.calls.length], ['ChartCapError', 20500, 41]);
			expectEqual(`${where}: потолок по ходу — текст`, cap?.message, 'Мосбиржа: в периоде больше 20 500 свечей, а можно не больше 20 000. Возьмите интервал крупнее или период короче.');
		} finally {
			timers.restore();
		}
	}

	// ── 5.1 Стиль ──────────────────────────────────────────────────────────────────────────────
	{
		const { styleFields, styleGroups, styleFileFields, defaultStyle, normalizeStyle, presets } = chart;
		const ids = styleFields.map((f) => f.id);
		expectEqual(`${where}: стиль — id без повторов`, new Set(ids).size, ids.length);
		expectEqual(`${where}: стиль — группы покрывают все поля по разу`, styleGroups.flatMap((g) => g.fields), ids);
		expectEqual(`${where}: стиль — группы`, styleGroups.map((g) => g.id), ['view', 'colors', 'background', 'grid', 'axes', 'labels', 'lastPrice', 'volume', 'font', 'padding', 'title', 'source']);
		const kinds = ['color', 'font', 'slider', 'select', 'segmented', 'checkbox', 'number', 'text'];
		expectEqual(`${where}: стиль — только виды полей нод`, styleFields.filter((f) => !kinds.includes(f.kind)).map((f) => f.id), []);
		expectEqual(`${where}: стиль — у каждого поля умолчание`, styleFields.filter((f) => !('default' in f)).map((f) => f.id), []);
		expectEqual(`${where}: стиль — поле файла`, styleFileFields, ['bgImage']);
		expectEqual(`${where}: умолчания = normalizeStyle({})`, normalizeStyle({}), defaultStyle);
		expectEqual(`${where}: не объект — умолчания`, [normalizeStyle(null), normalizeStyle('x'), normalizeStyle([1])].every((s) => JSON.stringify(s) === JSON.stringify(defaultStyle)), true);
		expectEqual(`${where}: подпись источника включена по умолчанию`, defaultStyle.showSource, true);
		// Старый стиль без нового поля и с чужими ключами.
		const old = { ...defaultStyle, upColor: '#123456', kind: 'line', foreign: 1, __proto__x: 'y' };
		delete old.volumeOpacity;
		const n = normalizeStyle(old);
		expectEqual(`${where}: недостающее — умолчанием`, n.volumeOpacity, defaultStyle.volumeOpacity);
		expectEqual(`${where}: своё сохранено`, [n.upColor, n.kind], ['#123456', 'line']);
		expectEqual(`${where}: чужие ключи отброшены`, Object.keys(n), Object.keys(defaultStyle));
		const bad = normalizeStyle({ kind: 'pie', windowSize: 5000, fontSize: '14', upColor: 'url(x)', showGrid: 'yes', fontFamily: 'Inter"; color: red', bgImage: { kind: 'library-card', cardId: 'c1', field: 'bg' } });
		expectEqual(`${where}: негодное — умолчанием, числа — в границы`, [bad.kind, bad.windowSize, bad.fontSize, bad.upColor, bad.showGrid, bad.fontFamily], ['candles', 300, 14, defaultStyle.upColor, true, 'Inter color: red']);
		expectEqual(`${where}: ссылка на файл фона`, bad.bgImage, { kind: 'library-card', cardId: 'c1', field: 'bg' });
		expectEqual(`${where}: кривая ссылка — null`, normalizeStyle({ bgImage: { kind: 'url', url: 'http://x' } }).bgImage, null);
		expectEqual(`${where}: встроенных стилей 4–6`, presets.length >= 4 && presets.length <= 6, true);
		expectEqual(`${where}: встроенные — с названием и полным стилем`, presets.every((p) => p.id && p.title?.ru && JSON.stringify(normalizeStyle(p.style)) === JSON.stringify(p.style)), true);
		expectEqual(`${where}: встроенные — разные`, new Set(presets.map((p) => JSON.stringify(p.style))).size, presets.length);
	}

	// ── 5.3 Ролик ──────────────────────────────────────────────────────────────────────────────
	const F = Date.UTC(2026, 11, 1);
	const week = market(F, 100, HOUR);
	{
		const at15 = chart.timelineAt(week, 30, 15, 300);
		expectEqual(`${where}: t = 15 из 30 — закрыта половина свечей`, [at15.complete, at15.progress, at15.visible.length], [50, 0.5, 51]);
		expectEqual(`${where}: t = 15 из 30 — последняя видимая открывается посередине периода`, at15.visible.at(-1).t, F + 50 * HOUR);
		expectEqual(`${where}: t = 15 из 30 — она только открылась`, at15.visible.at(-1), { t: week[50].t, o: week[50].o, h: week[50].o, l: week[50].o, c: week[50].o, v: 0 });
		const at30 = chart.timelineAt(week, 30, 30, 300);
		expectEqual(`${where}: t = 30 — весь период`, [at30.complete, at30.visible.length, at30.visible.at(-1)], [100, 100, week[99]]);
		const win = chart.timelineAt(week, 30, 15, 20);
		expectEqual(`${where}: окно 20 едет за последней`, [win.first, win.visible.length, win.visible[0].t], [31, 20, week[31].t]);
		// Растущая свеча на половине формирования: прошла минимум, идёт к максимуму.
		const up = chart.timelineAt([{ t: 0, o: 10, h: 16, l: 7, c: 14, v: 30 }], 1, 0.5, 10).visible[0];
		expectEqual(`${where}: формирование свечи`, up, { t: 0, o: 10, h: 11.5, l: 7, c: 11.5, v: 15 });

		const inst = await layer.create({ instrument: { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, mode: 'interval', candles: week, duration: 30 }, makeEnv(() => null).env);
		expectEqual(`${where}: длительность ролика`, inst.duration, 30);
		expectEqual(`${where}: один t дважды — те же вызовы`, JSON.stringify(drawCalls(inst, 12.5)) === JSON.stringify(drawCalls(inst, 12.5)), true);
		const ts = [0, 1.25, 7.5, 12.5, 15, 22.4, 29.9, 30];
		const forward = ts.map((x) => JSON.stringify(drawCalls(inst, x)));
		const backward = [...ts].reverse().map((x) => JSON.stringify(drawCalls(inst, x))).reverse();
		expectEqual(`${where}: кадры в обратном порядке — те же вызовы`, forward.every((x, i) => x === backward[i]), true);
		expectEqual(`${where}: разные t — разные кадры`, new Set(forward).size, ts.length);
		const noDuration = await layer.create({ mode: 'interval', candles: week }, makeEnv(() => null).env);
		expectEqual(`${where}: длительность по умолчанию`, noDuration.duration, 30);
		// Ролик без свечей хозяина — свечи грузит сам слой; ошибка источника — отказ create.
		const loaded = makeEnv(servers.bybit(week));
		const self = await layer.create({ instrument: { source: 'bybit', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, mode: 'interval', from: F, to: F + 100 * HOUR, duration: 10 }, loaded.env);
		expectEqual(`${where}: ролик грузит свечи сам`, [loaded.calls.length, texts(drawCalls(self, 10)).includes('Bybit · BTCUSDT · 1h')], [1, true]);
		const refused = await errorOf(layer.create({ instrument: { source: 'okx', group: 'spot', symbol: 'BTC-USDT', interval: '1h' }, mode: 'interval', from: F, to: F + HOUR }, makeEnv(() => json('', 0)).env));
		expectEqual(`${where}: ролик без связи — отказ с названием источника`, refused?.message, 'OKX: нет связи');
	}

	// ── 5.2 Кадр каждого вида и фона ───────────────────────────────────────────────────────────
	{
		const base = { instrument: { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, mode: 'interval', candles: week, duration: 30 };
		const env = makeEnv(() => null).env;
		const empty = await layer.create({}, env);
		const emptyCalls = drawCalls(empty, 1.5);
		expectEqual(`${where}: пустые настройки — фон и «нет данных»`, [emptyCalls.some((c) => c[0] === 'fillRect'), texts(emptyCalls)], [true, ['нет данных']]);
		const en = await layer.create({ style: { lang: 'en' } }, env);
		expectEqual(`${where}: пустые настройки по-английски`, texts(drawCalls(en, 0)), ['no data']);
		const names = (calls) => new Set(calls.map((c) => c[0]));
		const kinds = {
			candles: (c) => c.filter((x) => x[0] === 'fillRect').length >= 2 * 80,
			ohlc: (c) => names(c).has('stroke') && c.filter((x) => x[0] === 'moveTo').length >= 3 * 80,
			line: (c) => c.filter((x) => x[0] === 'lineTo').length >= 79,
			area: (c) => names(c).has('fill') && c.filter((x) => x[0] === 'createLinearGradient').length >= 1,
		};
		for (const [kind, check] of Object.entries(kinds)) {
			const inst = await layer.create({ ...base, style: { kind } }, env);
			const calls = drawCalls(inst, 30);
			expectEqual(`${where}: кадр «${kind}»`, check(calls), true);
			expectEqual(`${where}: кадр «${kind}» — состояние холста возвращено`, [calls[0][0], calls.at(-1)[0]], ['save', 'restore']);
		}
		const defaults = drawCalls(await layer.create(base, env), 30);
		const t = texts(defaults);
		expectEqual(`${where}: подпись источника по умолчанию`, t.includes('Binance · BTCUSDT · 1h'), true);
		// Последняя 1098,5 (около пяти значащих цифр), изменение от первой открытой 1000 — +9,85 %.
		expectEqual(`${where}: заголовок — инструмент, цена и изменение`, [t.includes('BTCUSDT'), t.includes('1 098,5'), t.includes('+9,85 %')], [true, true, true]);
		expectEqual(`${where}: подписи времени по поясу стиля (UTC+3)`, t.includes('04:00') || t.includes('05:00') || t.includes('06:00'), true);
		const moex = drawCalls(await layer.create({ ...base, instrument: { source: 'moex', group: 'shares', symbol: 'SBER', interval: '1h' } }, env), 30);
		expectEqual(`${where}: подпись Мосбиржи с задержкой`, texts(moex).includes('Мосбиржа · SBER · 1h · задержка 15 мин'), true);
		const noCaption = drawCalls(await layer.create({ ...base, style: { showSource: false } }, env), 30);
		expectEqual(`${where}: подпись источника выключается`, texts(noCaption).some((x) => x.includes('·')), false);
		const gradient = drawCalls(await layer.create({ ...base, style: { bgKind: 'gradient', bgAngle: 90 } }, env), 30);
		expectEqual(`${where}: фон-градиент`, gradient.find((c) => c[0] === 'createLinearGradient'), ['createLinearGradient', 0, 360, 1280, 360]);

		// Картинка фона: ссылка → env.fileUrl → Image хозяина, загружена до draw.
		const SavedImage = globalThis.Image;
		const asked = [];
		globalThis.Image = class {
			naturalWidth = 640;
			naturalHeight = 360;
			set src(url) {
				this.url = url;
				Promise.resolve().then(() => this.onload?.());
			}
		};
		try {
			const ref = { kind: 'library-card', cardId: 'card-1', field: 'background' };
			const imgEnv = makeEnv(() => null, { fileUrl: async (r) => (asked.push(r), 'blob:bg') }).env;
			const inst = await layer.create({ ...base, style: { bgKind: 'image', bgImage: ref, bgImageFit: 'cover', bgDim: 0.5 } }, imgEnv);
			const calls = drawCalls(inst, 30);
			const img = calls.find((c) => c[0] === 'drawImage');
			expectEqual(`${where}: фон-картинка`, [asked, img?.[1]?.url, img?.slice(2)], [[ref], 'blob:bg', [0, 0, 1280, 720]]);
			expectEqual(`${where}: фон-картинка с затемнением`, calls.some((c) => c[0] === '=globalAlpha' && c[1] === 0.5), true);
			await inst.update({ style: { bgKind: 'image', bgImage: ref, kind: 'line' } });
			expectEqual(`${where}: та же картинка не грузится заново`, asked.length, 1);
			const noFiles = await layer.create({ ...base, style: { bgKind: 'image', bgImage: ref } }, makeEnv(() => null).env);
			expectEqual(`${where}: хозяин без файлов — фон без картинки`, drawCalls(noFiles, 30).some((c) => c[0] === 'drawImage'), false);
		} finally {
			globalThis.Image = SavedImage;
		}
	}

	// ── 5.4 Живой режим и 4.4 переподключение ──────────────────────────────────────────────────
	{
		const timers = fakeTimers();
		try {
			const lineOnly = { kind: 'line', showGrid: false, showVolume: false, showLastPrice: false, showPriceAxis: false, showTimeAxis: false, titlePrice: true, lang: 'ru' };
			const lineTos = (inst) => drawCalls(inst, 0).filter((c) => c[0] === 'lineTo').length;
			const now = Date.now();
			const T2 = Math.floor(now / HOUR) * HOUR;
			const recent = market(T2 - 2 * HOUR, 3, HOUR);
			const streams = {
				binance: {
					symbol: 'BTCUSDT',
					url: 'wss://stream.binance.com:9443/ws/btcusdt@kline_1h',
					subscribe: [],
					msg: (t, c) => ({ e: 'kline', s: 'BTCUSDT', k: { t, o: '1000', h: String(c + 1), l: '999', c: String(c), v: '5', x: false } }),
				},
				bybit: {
					symbol: 'BTCUSDT',
					url: 'wss://stream.bybit.com/v5/public/spot',
					subscribe: ['{"op":"subscribe","args":["kline.60.BTCUSDT"]}'],
					ping: [20000, '{"op":"ping"}'],
					msg: (t, c) => ({ topic: 'kline.60.BTCUSDT', type: 'snapshot', data: [{ start: t, end: t + HOUR - 1, interval: '60', open: '1000', close: String(c), high: String(c + 1), low: '999', volume: '5', turnover: '0', confirm: false }] }),
				},
				okx: {
					symbol: 'BTC-USDT',
					url: 'wss://ws.okx.com:8443/ws/v5/business',
					subscribe: ['{"op":"subscribe","args":[{"channel":"candle1H","instId":"BTC-USDT"}]}'],
					ping: [25000, 'ping'],
					msg: (t, c) => ({ arg: { channel: 'candle1H', instId: 'BTC-USDT' }, data: [[String(t), '1000', String(c + 1), '999', String(c), '5', '0', '0', '0']] }),
				},
				coinbase: {
					symbol: 'BTC-USD',
					url: 'wss://ws-feed.exchange.coinbase.com',
					subscribe: ['{"type":"subscribe","product_ids":["BTC-USD"],"channels":["ticker"]}'],
					msg: (t, c) => ({ type: 'ticker', product_id: 'BTC-USD', price: String(c), time: new Date(t + 5 * MIN).toISOString(), last_size: '0.5' }),
				},
			};
			for (const [source, s] of Object.entries(streams)) {
				const label = `${where}: живой ${source}`;
				const sockets = fakeSockets();
				const net = makeEnv(servers[source](recent, HOUR), { live: true, openSocket: sockets.open });
				const inst = await layer.create({ instrument: { source, group: 'spot', symbol: s.symbol, interval: '1h' }, style: lineOnly }, net.env);
				expectEqual(`${label} — режим по env.live, без длительности`, inst.duration, undefined);
				expectEqual(`${label} — история и одно соединение`, [net.calls.length > 0, sockets.list.length, sockets.list[0]?.url], [true, 1, s.url]);
				expectEqual(`${label} — история нарисована`, lineTos(inst), 2);
				const ws = sockets.list[0];
				ws.onopen?.();
				expectEqual(`${label} — подписка`, ws.sent, s.subscribe);
				if (s.ping) {
					expectEqual(`${label} — пинг`, timers.pending().filter((x) => x.repeat).map((x) => x.ms), [s.ping[0]]);
					await timers.fire(s.ping[0]);
					expectEqual(`${label} — пинг уходит`, ws.sent.at(-1), s.ping[1]);
				}
				ws.onmessage?.({ data: 'pong' });
				// Цена — около пяти значащих цифр: 12 345,67 → «12 346».
				ws.onmessage?.({ data: JSON.stringify(s.msg(T2, 12345.67)) });
				expectEqual(`${label} — последняя свеча обновилась`, [lineTos(inst), texts(drawCalls(inst, 0)).includes('12 346')], [2, true]);
				ws.onmessage?.({ data: JSON.stringify(s.msg(T2 + HOUR, 23456.78)) });
				expectEqual(`${label} — новая свеча появилась`, [lineTos(inst), texts(drawCalls(inst, 0)).includes('23 457')], [3, true]);
				const fetched = net.calls.length;
				await inst.update({ style: { ...lineOnly, kind: 'area', upColor: '#00ff00' } });
				expectEqual(`${label} — стиль без второго соединения и без истории`, [sockets.list.length, net.calls.length, ws.closed], [1, fetched, false]);
				inst.dispose();
				expectEqual(`${label} — dispose закрывает поток и таймеры`, [ws.closed, timers.pending().length], [true, 0]);
			}

			// Сделки Coinbase вливаются в свечу: максимум, минимум, закрытие, объём.
			{
				const sockets = fakeSockets();
				const net = makeEnv(servers.coinbase(recent, HOUR), { live: true, openSocket: sockets.open });
				const style = { ...lineOnly, kind: 'candles', showVolume: true, titlePrice: true };
				const inst = await layer.create({ instrument: { source: 'coinbase', group: 'spot', symbol: 'BTC-USD', interval: '1h' }, style }, net.env);
				const ws = sockets.list[0];
				const tick = (price, minute) => ws.onmessage({ data: JSON.stringify({ type: 'ticker', product_id: 'BTC-USD', price: String(price), time: new Date(T2 + minute * MIN).toISOString(), last_size: '2' }) });
				tick(5000, 1);
				tick(500, 2);
				tick(1001.5, 3);
				const shown = texts(drawCalls(inst, 0));
				expectEqual(`${where}: Coinbase — сделки в свечу`, shown.includes('1 001,5'), true);
				inst.dispose();
			}

			// Смена инструмента — новое соединение и история; обрыв — пауза и переподключение.
			{
				const sockets = fakeSockets();
				const net = makeEnv(servers.binance(recent, HOUR), { live: true, openSocket: sockets.open });
				const inst = await layer.create({ instrument: { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, mode: 'live', style: lineOnly }, net.env);
				const first = sockets.list[0];
				first.onopen();
				const fetched = net.calls.length;
				await inst.update({ instrument: { source: 'binance', group: 'spot', symbol: 'ETHUSDT', interval: '1h' } });
				expectEqual(`${where}: смена инструмента — новое соединение и история`, [first.closed, sockets.list.length, sockets.list[1].url, net.calls.length > fetched, params(net.calls.at(-1)).get('symbol')], [true, 2, 'wss://stream.binance.com:9443/ws/ethusdt@kline_1h', true, 'ETHUSDT']);
				const ws = sockets.list[1];
				ws.onopen();
				ws.onclose();
				expectEqual(`${where}: обрыв — пауза 1 с, без нового соединения сразу`, [timers.pending().map((x) => x.ms), sockets.list.length], [[1000], 2]);
				expectEqual(`${where}: обрыв — без ошибки на кадре`, [lineTos(inst), texts(drawCalls(inst, 0)).some((x) => /нет связи|загрузка/.test(x))], [2, false]);
				expectEqual(`${where}: обрыв — в журнал`, net.logs.at(-1), ['warn', 'Binance: поток прервался, переподключение через 1 с']);
				await timers.fire(1000);
				expectEqual(`${where}: переподключение`, sockets.list.length, 3);
				sockets.list[2].onclose();
				expectEqual(`${where}: повторный обрыв — пауза дольше`, timers.pending().map((x) => x.ms), [2000]);
				await timers.fire(2000);
				const before = net.calls.length;
				sockets.list[3].onopen();
				await settle();
				expectEqual(`${where}: после переподключения — догрузка пропущенного`, net.calls.length, before + 1);
				inst.dispose();
			}

			// Без WebSocket у хозяина — опрос; без связи — сообщение на кадре, пока данных нет.
			{
				const net = makeEnv(servers.okx(recent, HOUR), { live: true });
				const inst = await layer.create({ instrument: { source: 'okx', group: 'spot', symbol: 'BTC-USDT', interval: '1h' }, style: lineOnly }, net.env);
				expectEqual(`${where}: без потока — опрос раз в 5 с`, timers.pending().map((x) => x.ms), [5000]);
				const before = net.calls.length;
				await timers.fire(5000);
				expectEqual(`${where}: опрос ходит в историю`, [net.calls.length > before, timers.pending().map((x) => x.ms)], [true, [5000]]);
				inst.dispose();
				const offline = makeEnv(() => json('', 0), { live: true });
				const dark = await layer.create({ instrument: { source: 'moex', group: 'shares', symbol: 'SBER', interval: '1h' }, style: lineOnly }, offline.env);
				expectEqual(`${where}: живой без связи — ошибка источника на кадре, опрос Мосбиржи раз в 30 с`, [texts(drawCalls(dark, 0)).includes('Мосбиржа: нет связи'), timers.pending().map((x) => x.ms)], [true, [30000]]);
				dark.dispose();
			}
		} finally {
			timers.restore();
		}
	}
}
