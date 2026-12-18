// chart 0.1 (openspec/changes/add-chart-plugin): плагин «График» — только слой `layer.js`.
//
// Всё без сети: ответы источников — записанные (`_chart-fixtures.json`, Мосбиржа — ручные по форме
// ISS, список CETS — живой) или поддельные серверы, которые ведут себя как API источника (страницы,
// порядок, границы).
//   4.2/4.3 разбор: свечи и инструменты каждого источника; склейка страниц без дыр и повторов
//           (пустые окна, перекрытие страниц, «новые первыми»); ошибка называет источник;
//   4.4     потолок 20 000 — до загрузки (круглосуточные) и по ходу (Мосбиржа); пауза между
//           страницами; переподключение потока с паузой;
//   5.1     normalizeStyle: недостающее — умолчанием, чужое и негодное — прочь; встроенные стили;
//   5.2     кадр на поддельный контекст для каждого вида, фона и подписи источника;
//   5.3     ролик: t = 15 из 30 — половина периода; один t дважды и кадры в обратном порядке — те же
//           вызовы;
//   5.4     живой режим на поддельном потоке: последняя свеча обновляется, новая появляется;
//           update со стилем не открывает второе соединение и не перезапрашивает историю;
//   7       доработки после проверки владельцем (2026-12-17): интервалы как у бирж; сделки двигают
//           формирующуюся свечу, kline главная (Binance — сборный поток, Bybit — publicTrade);
//           5s–30s из 1s (история и поток); плавная шкала живого графика по frame.now, ролик от
//           now не зависит; шаг цены инструмента (tick) → знаки цены и шкалы; человеческие
//           названия и шаблоны заголовка и подписи;
//   8       вторая проверка владельцем (2026-12-17): «Валюта» Мосбиржи — только курс TOD/TOM (без
//           свопов, T+2, фьючерсов и металлов), названия пар («Японская иена / рубль»).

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
	// 7: интервалы как у бирж — общий список и что каждый источник умеет на самом деле.
	expectEqual(`${where}: общие обозначения`, chart.INTERVALS, ['1s', '5s', '10s', '15s', '30s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M']);
	expectEqual(`${where}: интервалы Binance (5s–30s — из 1s)`, chart.sources.find((s) => s.id === 'binance').intervals, chart.INTERVALS);
	expectEqual(`${where}: интервалы Bybit`, chart.sources.find((s) => s.id === 'bybit').intervals, ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '1w', '1M']);
	expectEqual(`${where}: интервалы OKX`, chart.sources.find((s) => s.id === 'okx').intervals, ['1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '3d', '1w', '1M']);
	expectEqual(`${where}: MAX_BASE_CANDLES`, chart.MAX_BASE_CANDLES, 100000);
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
			// 8: живой список CETS (урезанный) + ручные: валюта не из списка и «курс» со свопом в названии.
			CETS: {
				securities: {
					columns: fx.moex.securitiesCETS.securities.columns,
					data: [
						...fx.moex.securitiesCETS.securities.data,
						['XXXRUB_TOM', 'CETS', 'XXXRUB_TOM', null, null, 'XXX/RUB_TOM - XXX/РУБ', 'A', 'XXX/RUB_TOM - XXX/RUB'],
						['ZZZRUB_TOM', 'CETS', 'ZZZRUB_TOM', 4, 0.0001, 'ZZZ_TOM - СВОП ZZZ/РУБ', 'A', null],
						['QQQRUB_TOM', 'CETS', 'QQQRUB_TOM', 4, 0.0001, 'QQQ/RUB_TOM', 'N', null],
					],
				},
			},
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
		// 7: шаг цены — из фильтра PRICE_FILTER (BTCUSDT — 2 знака, SHIBUSDT — 8).
		expectEqual(`${where}: инструменты Binance (TRADING) с шагом цены`, await chart.listInstruments('binance', 'spot', env), [
			{ symbol: 'BTCUSDT', title: 'BTC / USDT', tick: 0.01 },
			{ symbol: 'ETHBTC', title: 'ETH / BTC', tick: 0.00001 },
			{ symbol: 'SHIBUSDT', title: 'SHIB / USDT', tick: 0.00000001 },
		]);
		expectEqual(`${where}: запрос Binance — спот и TRADING`, calls.at(-1), 'https://api.binance.com/api/v3/exchangeInfo?permissions=SPOT&symbolStatus=TRADING&showPermissionSets=false');
		expectEqual(`${where}: инструменты Coinbase (online), шаг — quote_increment`, await chart.listInstruments('coinbase', 'spot', env), [
			{ symbol: 'BTC-USD', title: 'BTC / USD', tick: 0.01 },
			{ symbol: 'ETH-EUR', title: 'ETH / EUR', tick: 0.01 },
		]);
		expectEqual(`${where}: инструменты Bybit (Trading), шаг — priceFilter.tickSize`, await chart.listInstruments('bybit', 'spot', env), [
			{ symbol: 'BTCUSDT', title: 'BTC / USDT', tick: 0.1 },
			{ symbol: 'ETHUSDT', title: 'ETH / USDT', tick: 0.01 },
		]);
		expectEqual(`${where}: инструменты OKX (live), шаг — tickSz`, await chart.listInstruments('okx', 'spot', env), [
			{ symbol: 'BTC-USDT', title: 'BTC / USDT', tick: 0.1 },
			{ symbol: 'ETH-USDT', title: 'ETH / USDT', tick: 0.01 },
		]);
		expectEqual(`${where}: акции Мосбиржи (STATUS N — прочь), шаг — DECIMALS`, await chart.listInstruments('moex', 'shares', env), [
			{ symbol: 'GAZP', title: 'ГАЗПРОМ ао', tick: 0.01 },
			{ symbol: 'SBER', title: 'Сбербанк', tick: 0.01 },
		]);
		expectEqual(`${where}: индексы Мосбиржи`, await chart.listInstruments('moex', 'index', env), [
			{ symbol: 'IMOEX', title: 'Индекс МосБиржи', tick: 0.01 },
			{ symbol: 'RTSI', title: 'Индекс РТС', tick: 0.01 },
		]);
		expectEqual(`${where}: облигации и ОФЗ — два режима, без повторов`, await chart.listInstruments('moex', 'bonds', env), [
			{ symbol: 'RU000A0JX0J2', title: 'Корп. 1' },
			{ symbol: 'SU26238RMFS4', title: 'ОФЗ 26238' },
		]);
		// 7–8: коды валют CETS людям непонятны — названия пар; шаг — DECIMALS, нет — MINSTEP, нет и его — без шага.
		// Только курс TOD/TOM: свопы (JPY_TODTOM, …TOMSPT, …TOM1W, TDTM, TMSSTS), T+2 (_SPT), _TMS, _STS,
		// фьючерс (_FWD/_LTV), металлы и STATUS N — прочь; к рублю — первыми, TOM раньше TOD.
		const currency = await chart.listInstruments('moex', 'currency', env);
		expectEqual(`${where}: валюта — только курс TOD/TOM, человеческие названия`, currency, [
			{ symbol: 'USD000UTSTOM', title: 'Доллар США / рубль', tick: 0.0001 },
			{ symbol: 'USD000000TOD', title: 'Доллар США / рубль (сегодня)', tick: 0.0001 },
			{ symbol: 'EUR_RUB__TOM', title: 'Евро / рубль', tick: 0.0001 },
			{ symbol: 'KZTRUB_TOM', title: 'Казахстанский тенге / рубль', tick: 0.0001 },
			{ symbol: 'CNYRUB_TOM', title: 'Китайский юань / рубль', tick: 0.00001 },
			{ symbol: 'CNY000000TOD', title: 'Китайский юань / рубль (сегодня)', tick: 0.00001 },
			{ symbol: 'TRYRUB_TOM', title: 'Турецкая лира / рубль', tick: 0.000001 },
			{ symbol: 'UAH000000TOM', title: 'Украинская гривна / рубль (сегодня)', tick: 0.0001 },
			{ symbol: 'JPYRUB_TOM', title: 'Японская иена / рубль', tick: 0.0001 },
			{ symbol: 'JPYRUB_TOD', title: 'Японская иена / рубль (сегодня)', tick: 0.0001 },
			{ symbol: 'XXXRUB_TOM', title: 'XXX / рубль' },
			{ symbol: 'EURUSD000TOM', title: 'Евро / доллар США', tick: 0.000001 },
		]);
		expectEqual(
			`${where}: валюта — свопов нет`,
			currency.filter((x) => /TODTOM|TOMSPT|TOM\d|TDTM|TMSP|STS|_SPT|_TMS|_FWD|_LTV/.test(x.symbol) || /СВОП|SWAP/i.test(x.title)),
			[],
		);
		expectEqual(`${where}: валюта — без металлов`, currency.some((x) => /^(GLD|SLV|PLD|PLT)/.test(x.symbol)), false);
		const before = calls.length;
		expectEqual(`${where}: металлы — список без сети`, await chart.listInstruments('moex', 'metals', env), [
			{ symbol: 'GLDRUB_TOM', title: 'Золото / рубль' },
			{ symbol: 'SLVRUB_TOM', title: 'Серебро / рубль' },
			{ symbol: 'PLDRUB_TOM', title: 'Палладий / рубль' },
			{ symbol: 'PLTRUB_TOM', title: 'Платина / рубль' },
		]);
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
		expectEqual(`${where}: ролик грузит свечи сам`, [loaded.calls.length, texts(drawCalls(self, 10)).includes('Bybit · BTC / USDT · 1h')], [1, true]);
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
		expectEqual(`${where}: подпись источника по умолчанию`, t.includes('Binance · BTC / USDT · 1h'), true);
		// Последняя 1098,5 (около пяти значащих цифр), изменение от первой открытой 1000 — +9,85 %.
		expectEqual(`${where}: заголовок — название инструмента, цена и изменение`, [t.includes('BTC / USDT'), t.includes('BTCUSDT'), t.includes('1 098,5'), t.includes('+9,85 %')], [true, false, true, true]);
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
					url: 'wss://stream.binance.com:9443/stream?streams=btcusdt@kline_1h/btcusdt@aggTrade',
					subscribe: [],
					msg: (t, c) => ({ stream: 'btcusdt@kline_1h', data: { e: 'kline', E: t + 1000, s: 'BTCUSDT', k: { t, T: t + HOUR - 1, s: 'BTCUSDT', i: '1h', L: 10, o: '1000', h: String(c + 1), l: '999', c: String(c), v: '5', x: false } } }),
				},
				bybit: {
					symbol: 'BTCUSDT',
					url: 'wss://stream.bybit.com/v5/public/spot',
					subscribe: ['{"op":"subscribe","args":["kline.60.BTCUSDT","publicTrade.BTCUSDT"]}'],
					ping: [20000, '{"op":"ping"}'],
					msg: (t, c) => ({ topic: 'kline.60.BTCUSDT', type: 'snapshot', data: [{ start: t, end: t + HOUR - 1, interval: '60', open: '1000', close: String(c), high: String(c + 1), low: '999', volume: '5', turnover: '0', confirm: false }] }),
				},
				okx: {
					symbol: 'BTC-USDT',
					url: 'wss://ws.okx.com:443/ws/v5/business',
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
				expectEqual(`${where}: смена инструмента — новое соединение и история`, [first.closed, sockets.list.length, sockets.list[1].url, net.calls.length > fetched, params(net.calls.at(-1)).get('symbol')], [true, 2, 'wss://stream.binance.com:9443/stream?streams=ethusdt@kline_1h/ethusdt@aggTrade', true, 'ETHUSDT']);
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

	// ── 7. Доработки после проверки (2026-12-17) ───────────────────────────────────────────────
	const S = 1000;
	const lineOnly = { kind: 'line', showGrid: false, showVolume: false, showLastPrice: false, showPriceAxis: false, showTimeAxis: false, titlePrice: true, lang: 'ru' };
	const pick = (c) => (c ? { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: Math.round(c.v * 1e9) / 1e9 } : null);

	// 7.3 Секунды из 1s: выравнивание по кратным интервала, o/h/l/c/v, без дыр и повторов, потолок.
	{
		const start = Date.UTC(2026, 11, 3, 10, 0, 0);
		// 1500 секунд; торгов не было в каждую 17-ю секунду и 20 секунд подряд (400–419).
		const secs = market(start, 1500, S, (i) => i % 17 === 3 || (i >= 400 && i < 420));
		for (const n of [5, 10, 15, 30]) {
			const interval = `${n}s`;
			const ms = n * S;
			const from = start + 7 * S + 300;
			const to = start + 1400 * S + 500;
			const { env, calls } = makeEnv(servers.binance(secs, S));
			const progress = [];
			const got = await chart.loadCandles({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval }, from, to, env, (x) => progress.push(x));
			// Ожидание считаем сами: свеча = все 1s-свечи своего отрезка, отрезки, открытые в [from, to).
			const buckets = new Map();
			for (const c of secs) {
				const b = Math.floor(c.t / ms) * ms;
				if (b < from || b >= to) continue;
				const x = buckets.get(b);
				if (!x) buckets.set(b, { t: b, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v });
				else Object.assign(x, { h: Math.max(x.h, c.h), l: Math.min(x.l, c.l), c: c.c, v: x.v + c.v });
			}
			const want = [...buckets.values()];
			const label = `${where}: ${interval} из 1s`;
			expectEqual(`${label} — свечи = свёртка 1s`, got, want);
			expectEqual(`${label} — выровнены по ${n} с от эпохи, по возрастанию без повторов`, got.every((c, i) => c.t % ms === 0 && (i === 0 || c.t > got[i - 1].t)), true);
			expectEqual(`${label} — запросы 1s от первой целой свечи до конца последней`, [calls.every((u) => params(u).get('interval') === '1s'), +params(calls[0]).get('startTime'), +params(calls.at(-1)).get('endTime')], [true, Math.ceil(from / ms) * ms, Math.ceil(to / ms) * ms - 1]);
			expectEqual(`${label} — прогресс в итоговых свечах`, progress.at(-1) <= Math.ceil((to - from) / ms) + 1, true);
		}
		const five = await chart.loadCandles({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '5s' }, start, start + 500 * S, makeEnv(servers.binance(secs, S)).env);
		expectEqual(`${where}: 5s — отрезок без сделок пропущен, не выдуман`, [five.some((c) => c.t === start + 405 * S), five.some((c) => c.t === start + 400 * S), five.length], [false, false, 96]);
		// Потолок: итоговых свечей не больше min(20 000, 100 000 · 1 с / интервал), до загрузки.
		const capOf = async (interval, hours) => {
			const { env, calls } = makeEnv(() => json([]));
			const e = await errorOf(chart.loadCandles({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval }, start, start + hours * HOUR, env));
			return e ? [e.code, e.limit, e.count, calls.length] : ['ok', calls.length];
		};
		expectEqual(`${where}: потолок 5s`, await capOf('5s', 30), ['too-many-candles', 20000, 21600, 0]);
		expectEqual(`${where}: потолок 10s`, await capOf('10s', 30), ['too-many-candles', 10000, 10800, 0]);
		expectEqual(`${where}: потолок 15s`, await capOf('15s', 28), ['too-many-candles', 6666, 6720, 0]);
		expectEqual(`${where}: потолок 30s`, await capOf('30s', 48), ['too-many-candles', 3333, 5760, 0]);
		expectEqual(`${where}: 30s за 27 часов — можно (98 страниц 1s)`, await capOf('30s', 27), ['ok', 98]);
		expectEqual(`${where}: у Bybit секунд нет`, (await errorOf(chart.loadCandles({ source: 'bybit', group: 'spot', symbol: 'BTCUSDT', interval: '5s' }, start, start + HOUR, makeEnv(() => null).env)))?.message, 'Bybit: интервал «5s» не поддерживается');
	}

	{
		const timers = fakeTimers();
		try {
			const now = Date.now();
			const T2 = Math.floor(now / HOUR) * HOUR;
			const recent = market(T2 - 2 * HOUR, 3, HOUR);
			const inst1h = (source, symbol) => ({ source, group: 'spot', symbol, interval: '1h' });

			// 7.1 Binance: сборный поток, сделки двигают свечу, kline главная.
			{
				const sockets = fakeSockets();
				const net = makeEnv(servers.binance(recent, HOUR), { live: true, openSocket: sockets.open });
				const feed = await chart.openLiveFeed(inst1h('binance', 'BTCUSDT'), net.env);
				const ws = sockets.list[0];
				ws.onopen();
				const send = (stream, data) => ws.onmessage({ data: JSON.stringify({ stream, data }) });
				const kline = (t, [o, h, l, c, v], L, E, extra = {}) => send('btcusdt@kline_1h', { e: 'kline', E, s: 'BTCUSDT', k: { t, T: t + HOUR - 1, s: 'BTCUSDT', i: '1h', f: 1, L, o: String(o), c: String(c), h: String(h), l: String(l), v: String(v), x: false, ...extra } });
				const agg = (T, p, q, id) => send('btcusdt@aggTrade', { e: 'aggTrade', E: T + 1, s: 'BTCUSDT', a: id, p: String(p), q: String(q), f: id, l: id, T, m: false, M: true });
				const at = (t) => pick(feed.candles.find((c) => c.t === t));
				expectEqual(`${where}: Binance — сборный поток kline + aggTrade`, sockets.list[0].url, 'wss://stream.binance.com:9443/stream?streams=btcusdt@kline_1h/btcusdt@aggTrade');
				kline(T2, [1000, 1010, 990, 1005, 50], 100, T2 + 10 * MIN);
				expectEqual(`${where}: Binance — kline заменяет свечу`, at(T2), { t: T2, o: 1000, h: 1010, l: 990, c: 1005, v: 50 });
				agg(T2 + 11 * MIN, 1020, 2, 101);
				expectEqual(`${where}: сделка — закрытие, максимум, объём`, at(T2), { t: T2, o: 1000, h: 1020, l: 990, c: 1020, v: 52 });
				agg(T2 + 12 * MIN, 980, 1, 102);
				expectEqual(`${where}: сделка — минимум`, at(T2), { t: T2, o: 1000, h: 1020, l: 980, c: 980, v: 53 });
				agg(T2 + 9 * MIN, 1500, 5, 99);
				expectEqual(`${where}: сделка, которую kline уже учла (номер ≤ L), — без двойного счёта`, at(T2), { t: T2, o: 1000, h: 1020, l: 980, c: 980, v: 53 });
				// Kline опоздала: учла сделку 101, но не 102 — 102 переливается поверх неё.
				kline(T2, [1000, 1015, 985, 1001, 51], 101, T2 + 11 * MIN + 30 * S);
				expectEqual(`${where}: kline после сделок — свеча из kline плюс сделки, которых в ней нет`, at(T2), { t: T2, o: 1000, h: 1015, l: 980, c: 980, v: 52 });
				kline(T2, [1000, 1016, 975, 990, 60], 102, T2 + 12 * MIN + 30 * S);
				expectEqual(`${where}: kline со всеми сделками — ровно kline`, at(T2), { t: T2, o: 1000, h: 1016, l: 975, c: 990, v: 60 });
				// Граница: сделка не раньше конца свечи открывает новую с открытием = цена.
				agg(T2 + HOUR, 1100, 3, 200);
				expectEqual(`${where}: сделка на границе — новая свеча`, [feed.candles.length, at(T2 + HOUR)], [4, { t: T2 + HOUR, o: 1100, h: 1100, l: 1100, c: 1100, v: 3 }]);
				agg(T2 + HOUR + S, 1090, 1, 201);
				agg(T2 + HOUR - S, 2000, 9, 150);
				expectEqual(`${where}: опоздавшая сделка в закрытую свечу — пропущена`, [at(T2), at(T2 + HOUR)], [{ t: T2, o: 1000, h: 1016, l: 975, c: 990, v: 60 }, { t: T2 + HOUR, o: 1100, h: 1100, l: 1090, c: 1090, v: 4 }]);
				kline(T2, [1000, 1016, 970, 1095, 70], 199, T2 + HOUR + 10, { x: true });
				kline(T2 + HOUR, [1100, 1100, 1100, 1100, 3.5], 200, T2 + HOUR + 500);
				expectEqual(`${where}: последняя kline прошлой свечи и первая kline новой`, [at(T2), at(T2 + HOUR)], [{ t: T2, o: 1000, h: 1016, l: 970, c: 1095, v: 70 }, { t: T2 + HOUR, o: 1100, h: 1100, l: 1090, c: 1090, v: 4.5 }]);
				// Разбор: чужой символ и чужой интервал — мимо; одиночный (несборный) формат понятен.
				const before = JSON.stringify(feed.candles);
				send('ethusdt@aggTrade', { e: 'aggTrade', s: 'ETHUSDT', p: '1', q: '1', l: 300, T: T2 + HOUR + 2 * S });
				send('btcusdt@kline_1m', { e: 'kline', E: 1, s: 'BTCUSDT', k: { t: T2 + HOUR, i: '1m', L: 999, o: '1', h: '1', l: '1', c: '1', v: '1' } });
				ws.onmessage({ data: 'not json' });
				expectEqual(`${where}: Binance — чужое мимо`, JSON.stringify(feed.candles), before);
				ws.onmessage({ data: JSON.stringify({ e: 'aggTrade', s: 'BTCUSDT', p: '1111', q: '0.5', l: 202, T: T2 + HOUR + 3 * S }) });
				expectEqual(`${where}: Binance — несборное сообщение тоже понятно`, at(T2 + HOUR), { t: T2 + HOUR, o: 1100, h: 1111, l: 1090, c: 1111, v: 5 });
				feed.dispose();
			}

			// 7.1 Истории нет, свечу открыла сделка по своему выравниванию — kline источника её поправит
			// (3d у Binance сдвинуты на сутки от эпохи, у OKX — нет).
			{
				const D3 = 3 * DAY;
				const sockets = fakeSockets();
				const feed = await chart.openLiveFeed({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '3d' }, makeEnv(() => json([]), { live: true, openSocket: sockets.open }).env);
				const ws = sockets.list[0];
				ws.onopen();
				const X = now;
				const tEpoch = Math.floor(X / D3) * D3;
				const tBin = tEpoch + DAY <= X ? tEpoch + DAY : tEpoch - 2 * DAY;
				const send = (stream, data) => ws.onmessage({ data: JSON.stringify({ stream, data }) });
				send('btcusdt@aggTrade', { e: 'aggTrade', s: 'BTCUSDT', p: '100', q: '1', l: 7, T: X });
				const opened = feed.candles.map((c) => c.t);
				send('btcusdt@kline_3d', { e: 'kline', E: X - 10, s: 'BTCUSDT', k: { t: tBin, i: '3d', L: 6, o: '90', h: '95', l: '80', c: '91', v: '40' } });
				expectEqual(`${where}: свеча от сделки не на месте уступает kline, сделка — поверх`, [opened, feed.candles.map(pick)], [[tEpoch], [{ t: tBin, o: 90, h: 100, l: 80, c: 100, v: 41 }]]);
				feed.dispose();
			}

			// 7.1 Bybit: publicTrade на том же соединении; kline с `timestamp` — главная.
			{
				const sockets = fakeSockets();
				const net = makeEnv(servers.bybit(recent, HOUR), { live: true, openSocket: sockets.open });
				const feed = await chart.openLiveFeed(inst1h('bybit', 'BTCUSDT'), net.env);
				const ws = sockets.list[0];
				ws.onopen();
				expectEqual(`${where}: Bybit — подписка на kline и сделки одним сообщением`, ws.sent[0], '{"op":"subscribe","args":["kline.60.BTCUSDT","publicTrade.BTCUSDT"]}');
				const at = (t) => pick(feed.candles.find((c) => c.t === t));
				const msg = (o) => ws.onmessage({ data: JSON.stringify(o) });
				msg({ topic: 'kline.60.BTCUSDT', type: 'snapshot', ts: T2 + 5 * MIN, data: [{ start: T2, end: T2 + HOUR - 1, interval: '60', open: '1000', close: '1001', high: '1002', low: '999', volume: '10', turnover: '0', confirm: false, timestamp: T2 + 5 * MIN }] });
				const trade = (T, p, v, s = 'BTCUSDT') => ({ i: String(T), T, p: String(p), v: String(v), S: 'Buy', s, BT: false });
				msg({ topic: 'publicTrade.BTCUSDT', type: 'snapshot', ts: T2 + 6 * MIN, data: [trade(T2 + 4 * MIN, 2000, 1), trade(T2 + 6 * MIN, 1003.5, 0.25), trade(T2 + 6 * MIN + 1, 998, 0.5)] });
				expectEqual(`${where}: Bybit publicTrade — сделки после kline в свечу, до неё — мимо`, at(T2), { t: T2, o: 1000, h: 1003.5, l: 998, c: 998, v: 10.75 });
				msg({ topic: 'publicTrade.ETHUSDT', type: 'snapshot', ts: 1, data: [trade(T2 + 7 * MIN, 5, 5, 'ETHUSDT')] });
				msg({ topic: 'publicTrade.BTCUSDT', type: 'snapshot', ts: 1, data: [trade(T2 + HOUR + MIN, 1010, 2)] });
				expectEqual(`${where}: Bybit — чужая тема мимо, сделка за концом свечи — новая свеча`, [at(T2).c, at(T2 + HOUR)], [998, { t: T2 + HOUR, o: 1010, h: 1010, l: 1010, c: 1010, v: 2 }]);
				feed.dispose();
			}

			// 7.1 Coinbase — сделки ticker по-прежнему собирают свечу.
			{
				const sockets = fakeSockets();
				const feed = await chart.openLiveFeed(inst1h('coinbase', 'BTC-USD'), makeEnv(servers.coinbase(recent, HOUR), { live: true, openSocket: sockets.open }).env);
				const tick = (price, ms, size) => sockets.list[0].onmessage({ data: JSON.stringify({ type: 'ticker', product_id: 'BTC-USD', price: String(price), time: new Date(T2 + ms).toISOString(), last_size: String(size) }) });
				const v0 = feed.candles.at(-1).v;
				tick(5000, MIN, 2);
				tick(500, 2 * MIN, 1);
				tick(1001.5, 3 * MIN, 0.5);
				expectEqual(`${where}: Coinbase — сделки в свечу`, [feed.candles.at(-1).h, feed.candles.at(-1).l, feed.candles.at(-1).c, feed.candles.at(-1).v - v0], [5000, 500, 1001.5, 3.5]);
				tick(1200, HOUR, 1);
				expectEqual(`${where}: Coinbase — новая свеча на границе`, pick(feed.candles.at(-1)), { t: T2 + HOUR, o: 1200, h: 1200, l: 1200, c: 1200, v: 1 });
				feed.dispose();
			}

			// 7.3 Живые 5s у Binance: поток kline_1s + aggTrade, 1s-kline главная для своей секунды.
			{
				const B0 = Math.floor(now / (5 * S)) * (5 * S);
				const secs = market(B0 - 20 * S, 22, S);
				const sockets = fakeSockets();
				const net = makeEnv(servers.binance(secs, S), { live: true, openSocket: sockets.open });
				const feed = await chart.openLiveFeed({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '5s' }, net.env);
				const ws = sockets.list[0];
				ws.onopen();
				expectEqual(`${where}: 5s — история из 1s, поток 1s`, [params(net.calls[0]).get('interval'), ws.url], ['1s', 'wss://stream.binance.com:9443/stream?streams=btcusdt@kline_1s/btcusdt@aggTrade']);
				const hist = pick(feed.candles.find((c) => c.t === B0));
				const h0 = secs.slice(20);
				expectEqual(`${where}: 5s — история свёрнута по 5 с`, [feed.candles.map((c) => c.t - B0), hist], [[-20 * S, -15 * S, -10 * S, -5 * S, 0], { t: B0, o: h0[0].o, h: Math.max(h0[0].h, h0[1].h), l: Math.min(h0[0].l, h0[1].l), c: h0[1].c, v: h0[0].v + h0[1].v }]);
				const send = (stream, data) => ws.onmessage({ data: JSON.stringify({ stream, data }) });
				const k1 = (s, [o, h, l, c, v], L, E) => send('btcusdt@kline_1s', { e: 'kline', E, s: 'BTCUSDT', k: { t: s, T: s + 999, s: 'BTCUSDT', i: '1s', L, o: String(o), h: String(h), l: String(l), c: String(c), v: String(v), x: false } });
				const agg = (T, p, q, id) => send('btcusdt@aggTrade', { e: 'aggTrade', E: T, s: 'BTCUSDT', p: String(p), q: String(q), l: id, T });
				const at = (t) => pick(feed.candles.find((c) => c.t === t));
				k1(B0 + 2 * S, [1022, 1030, 1021, 1025, 3], 500, B0 + 2 * S + 500);
				expectEqual(`${where}: 5s — 1s-kline в свою 5-секундную`, at(B0), { t: B0, o: hist.o, h: 1030, l: hist.l, c: 1025, v: hist.v + 3 });
				agg(B0 + 2 * S + 700, 1031, 1, 501);
				agg(B0 + 2 * S + 400, 1500, 7, 499);
				expectEqual(`${where}: 5s — сделка после 1s-kline в свечу, учтённая — мимо`, at(B0), { t: B0, o: hist.o, h: 1031, l: hist.l, c: 1031, v: hist.v + 4 });
				k1(B0 + 2 * S, [1022, 1031, 1021, 1031, 4.2], 501, B0 + 3 * S);
				expectEqual(`${where}: 5s — новая 1s-kline той же секунды заменяет её вклад`, at(B0), { t: B0, o: hist.o, h: 1031, l: hist.l, c: 1031, v: hist.v + 4.2 });
				agg(B0 + 5 * S + 100, 1040, 2, 600);
				expectEqual(`${where}: 5s — сделка за концом — новая свеча, выровненная по 5 с`, at(B0 + 5 * S), { t: B0 + 5 * S, o: 1040, h: 1040, l: 1040, c: 1040, v: 2 });
				// 1s-kline последней секунды прошлой свечи приходит после первой сделки новой — в свою свечу.
				k1(B0 + 4 * S, [1031, 1033, 1019, 1032, 1.5], 599, B0 + 5 * S + 50);
				expectEqual(`${where}: 5s — запоздавшая 1s-kline — в прошлую свечу`, [at(B0), at(B0 + 5 * S)], [{ t: B0, o: hist.o, h: 1033, l: Math.min(hist.l, 1019), c: 1032, v: hist.v + 5.7 }, { t: B0 + 5 * S, o: 1040, h: 1040, l: 1040, c: 1040, v: 2 }]);
				feed.dispose();
			}

			// 7.2 Шкала живого графика: плавно по frame.now, одиночный всплеск не дёргает, сходится.
			{
				const open = async () => {
					const sockets = fakeSockets();
					const inst = await layer.create({ instrument: inst1h('binance', 'BTCUSDT'), style: lineOnly }, makeEnv(servers.binance(recent, HOUR), { live: true, openSocket: sockets.open }).env);
					const ws = sockets.list[0];
					ws.onopen();
					const spike = () => ws.onmessage({ data: JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', s: 'BTCUSDT', p: '2000', q: '1', l: 9e9, T: T2 + MIN } }) });
					return { inst, spike };
				};
				const ys = (calls) => calls.filter((c) => c[0] === 'moveTo' || c[0] === 'lineTo').map((c) => c[2]);
				const at = (inst, nowMs) => drawCalls(inst, 0, { now: nowMs });
				const N0 = 1_800_000_000_000;
				const a = await open();
				const y0 = ys(at(a.inst, N0));
				expectEqual(`${where}: живая шкала — тот же now дважды — тот же кадр`, JSON.stringify(at(a.inst, N0 + 5)) === JSON.stringify(at(a.inst, N0 + 5)), true);
				a.spike();
				const y16 = ys(at(a.inst, N0 + 21));
				const b = await open();
				b.spike();
				const ySnap = ys(at(b.inst, N0));
				const frac = (y16[0] - y0[0]) / (ySnap[0] - y0[0]);
				expectEqual(`${where}: живая шкала — всплеск в 200 раз шире окна за кадр (16 мс) сдвигает шкалу на малую долю`, [Math.abs(ySnap[0] - y0[0]) > 50, frac > 0 && frac < 0.15], [true, true]);
				// Кадр за кадром (60 в секунду): без рывков и перелёта, за 3 с — ровно окно.
				const path = [y16[0]];
				for (let i = 1; i <= 180; i++) path.push(ys(at(a.inst, N0 + 21 + i * 16))[0]);
				const steps = path.slice(1).map((y, i) => y - path[i]);
				expectEqual(`${where}: живая шкала — кадр за кадром: монотонно, шаг не больше 15 % пути, сошлась`, [steps.every((d) => d >= 0), Math.max(...steps) <= 0.15 * (ySnap[0] - y0[0]), path.at(-1)], [true, true, ySnap[0]]);
				const later = at(a.inst, N0 + 21 + 5000);
				expectEqual(`${where}: живая шкала — сходится к окну`, JSON.stringify(later), JSON.stringify(at(b.inst, N0 + 99)));
				expectEqual(`${where}: живая шкала — часы назад — шкала стоит`, JSON.stringify(at(a.inst, N0)), JSON.stringify(later));
				const c = await open();
				c.spike();
				expectEqual(`${where}: живая шкала — хозяин без часов (now 0) — сразу окно`, JSON.stringify(drawCalls(c.inst, 0)), JSON.stringify(at(b.inst, N0 + 100)));
				for (const x of [a, b, c]) x.inst.dispose();
			}
		} finally {
			timers.restore();
		}
	}

	// 7.2 Ролик от frame.now не зависит.
	{
		const inst = await layer.create({ instrument: { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, mode: 'interval', candles: week, duration: 30 }, makeEnv(() => null).env);
		expectEqual(`${where}: ролик — другой now, тот же t — тот же кадр`, JSON.stringify(drawCalls(inst, 12.5, { now: 1 })) === JSON.stringify(drawCalls(inst, 12.5, { now: 9_999_999_999_999 })), true);
	}

	// 7.4 Шаг цены инструмента → знаки цены и шкалы, как у биржи.
	{
		const env = makeEnv(() => null).env;
		const hours = (price) => Array.from({ length: 100 }, (_, i) => price(i)).map((p, i) => ({ t: F + i * HOUR, ...p }));
		const btc = hours((i) => ({ o: 87000 + i, h: 87000 + i + 1.4567, l: 87000 + i - 1, c: 87000 + i + 0.4567, v: 5 }));
		const shib = hours((i) => ({ o: (1234 + i) * 1e-8, h: (1236 + i) * 1e-8, l: (1233 + i) * 1e-8, c: (1235 + i) * 1e-8, v: 1e9 }));
		const view = { mode: 'interval', duration: 30, style: { showVolume: false } };
		const draw = async (instrument, candles, style = {}) => texts(drawCalls(await layer.create({ ...view, instrument, candles, style: { ...view.style, ...style } }, env), 30));
		const axis = (t, re) => t.filter((x) => /^[\d ,]+$/.test(x)).every((x) => re.test(x));
		const BTC = { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' };
		const withTick = await draw({ ...BTC, tick: 0.01 }, btc);
		expectEqual(`${where}: BTCUSDT с шагом 0,01 — цена и шкала с 2 знаками`, [withTick.includes('87 099,46'), axis(withTick, /^\d[\d ]*,\d{2}$/)], [true, true]);
		const noTick = await draw(BTC, btc);
		expectEqual(`${where}: без шага — как раньше (около пяти значащих цифр)`, [noTick.includes('87 099'), noTick.includes('87 099,46')], [true, false]);
		const fixed = await draw({ ...BTC, tick: 0.01 }, btc, { priceDecimals: '3' });
		expectEqual(`${where}: знаки, заданные в стиле, сильнее шага`, fixed.includes('87 099,457'), true);
		const shibTicked = await draw({ source: 'binance', group: 'spot', symbol: 'SHIBUSDT', interval: '1h', tick: 0.00000001 }, shib);
		expectEqual(`${where}: SHIBUSDT с шагом 0,00000001 — 8 знаков`, [shibTicked.includes('0,00001334'), axis(shibTicked, /^0,\d{8}$/)], [true, true]);
		const shibAuto = await draw({ source: 'binance', group: 'spot', symbol: 'SHIBUSDT', interval: '1h' }, shib, { priceDecimals: 'auto' });
		expectEqual(`${where}: SHIBUSDT без шага — шкала не из одних нулей`, shibAuto.filter((x) => /^[\d ,]+$/.test(x) && x !== '0').length > 2, true);
		// Шаг 1 (целые) — деление 2,5 дало бы лишний знак: берётся 5.
		const whole = hours((i) => ({ o: 100 + i * 0.1, h: 101 + i * 0.1, l: 99 + i * 0.1, c: 100.5 + i * 0.1, v: 1 }));
		const ints = await draw({ ...BTC, tick: 1 }, whole);
		expectEqual(`${where}: шаг 1 — деления целые`, axis(ints, /^\d[\d ]*$/), true);
		// Название и шаг не перезагружают данные.
		const net = makeEnv(servers.bybit(week));
		const self = await layer.create({ instrument: { source: 'bybit', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, mode: 'interval', from: F, to: F + 100 * HOUR, duration: 10 }, net.env);
		await self.update({ instrument: { source: 'bybit', group: 'spot', symbol: 'BTCUSDT', interval: '1h', title: 'Bitcoin', tick: 0.1 } });
		expectEqual(`${where}: название и шаг — без перезагрузки свечей`, [net.calls.length, texts(drawCalls(self, 10)).includes('Bitcoin'), texts(drawCalls(self, 10)).includes('1 098,5')], [1, true, true]);
	}

	// 7.5 Тексты: названия людям, шаблоны заголовка и подписи.
	{
		const env = makeEnv(() => null).env;
		const view = { mode: 'interval', candles: week, duration: 30 };
		// Без осей и плашки: в кадре только заголовок (название, цена, изменение) и подпись.
		const bare = { showPriceAxis: false, showTimeAxis: false, showLastPrice: false };
		const shown = async (instrument, style = {}) => texts(drawCalls(await layer.create({ ...view, instrument, style: { ...bare, ...style } }, env), 30));
		const BTC = { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' };
		const caption = (t) => t.find((x) => x.includes('·')) ?? null;
		expectEqual(`${where}: без названия от хозяина — пара из кода (Binance)`, [(await shown(BTC))[0], caption(await shown(BTC))], ['BTC / USDT', 'Binance · BTC / USDT · 1h']);
		expectEqual(`${where}: без названия — Coinbase и OKX`, [(await shown({ ...BTC, source: 'coinbase', symbol: 'BTC-USD' }))[0], (await shown({ ...BTC, source: 'okx', symbol: 'ETH-USDT' }))[0]], ['BTC / USD', 'ETH / USDT']);
		expectEqual(`${where}: название от хозяина — вместо кода`, caption(await shown({ ...BTC, title: 'Bitcoin / TetherUS' })), 'Binance · Bitcoin / TetherUS · 1h');
		const usd = { source: 'moex', group: 'currency', symbol: 'USD000UTSTOM', interval: '1h' };
		expectEqual(`${where}: Мосбиржа — свои названия валют без сети`, [(await shown(usd))[0], caption(await shown(usd))], ['Доллар США / рубль', 'Мосбиржа · Доллар США / рубль · 1h · задержка 15 мин']);
		expectEqual(`${where}: по-английски — источник, название и задержка`, caption(await shown(usd, { lang: 'en' })), 'Moscow Exchange · US dollar / ruble · 1h · delayed 15 min');
		expectEqual(`${where}: Мосбиржа без названия и не из списка — код`, (await shown({ ...usd, group: 'shares', symbol: 'SBER' }))[0], 'SBER');
		expectEqual(`${where}: металлы — свои названия`, (await shown({ ...usd, group: 'metals', symbol: 'GLDRUB_TOM' }))[0], 'Золото / рубль');
		// 8: без сети — пара из SECID, в том числе старого вида; своп — не пара, остаётся кодом.
		const moexName = async (symbol, lang = 'ru') => (await shown({ ...usd, symbol }, lang === 'en' ? { lang: 'en' } : {}))[0];
		expectEqual(
			`${where}: Мосбиржа — названия пар из SECID`,
			[await moexName('JPYRUB_TOM'), await moexName('CNY000000TOD'), await moexName('EUR_RUB__TOM'), await moexName('EURUSD000TOD'), await moexName('USD000000TOD', 'en'), await moexName('JPYRUBTODTOM'), await moexName('USD_TODTOM')],
			['Японская иена / рубль', 'Китайский юань / рубль (сегодня)', 'Евро / рубль', 'Евро / доллар США (сегодня)', 'US dollar / ruble (today)', 'JPYRUBTODTOM', 'USD_TODTOM'],
		);
		const cap = async (captionText, instrument = BTC) => shown(instrument, { captionText, showTitle: false });
		expectEqual(`${where}: шаблон — свой текст`, await cap('Данные: {source}, {symbol}'), ['Данные: Binance, BTCUSDT']);
		expectEqual(`${where}: шаблон — пустая переменная уходит с разделителем (в начале)`, await cap('{delay} · {name} | {interval}'), ['BTC / USDT | 1h']);
		expectEqual(`${where}: шаблон — пустая переменная в середине`, await cap('{source} · {delay} · {interval}'), ['Binance · 1h']);
		expectEqual(`${where}: шаблон — с задержкой у Мосбиржи`, await cap('{source} · {delay} · {interval}', usd), ['Мосбиржа · задержка 15 мин · 1h']);
		expectEqual(`${where}: шаблон — чужое {слово} остаётся текстом`, await cap('{foo} {source}'), ['{foo} Binance']);
		expectEqual(`${where}: шаблон — только пустые переменные — подписи нет`, await cap('{delay}'), []);
		expectEqual(`${where}: шаблон — пустой текст — как по умолчанию`, await cap(''), ['Binance · BTC / USDT · 1h']);
		expectEqual(`${where}: подпись скрыта`, (await shown(BTC, { showSource: false })).some((x) => x.includes('Binance')), false);
		expectEqual(`${where}: заголовок — свой текст с переменными`, (await shown(BTC, { titleText: '{name} ({symbol})' }))[0], 'BTC / USDT (BTCUSDT)');
		expectEqual(`${where}: заголовок — просто текст`, (await shown(BTC, { titleText: 'Биткоин' }))[0], 'Биткоин');
		expectEqual(`${where}: заголовок скрыт`, (await shown(BTC, { showTitle: false })).includes('BTC / USDT'), false);
		expectEqual(`${where}: стиль — подпись источника по умолчанию`, chart.defaultStyle.captionText, '{source} · {name} · {interval} · {delay}');
	}
}
