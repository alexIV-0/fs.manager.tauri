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
//           свопов, T+2, фьючерсов и металлов), названия пар («Японская иена / рубль»);
//   9       переделка по эскизу владельца (2026-12-18): договор (LayerElement, elements, prepare —
//           зеркало в contract.ts); elements() — прямоугольники внутри кадра, скрытые не отдаются;
//           «Старт с» (props.lead) — 0/0.5/1, обрезка разгона, детерминизм, leadInStart; поля стиля по
//           разделам и перевод старых стилей (utcOffset, bgImage, старые имена, доли и точки);
//           пояс props.utcOffset; фон и передний план — непрозрачность и наложение на записывающем
//           холсте; видео: prepare перематывает к t mod длительность до draw, живой режим — play;
//   9.7     активность инструментов: разбор общих ответов пяти источников (записаны вживую), кеш
//           5 минут (один запрос на группу, одновременные — один), отказ, непонятный ответ и долгий
//           ответ — список без активности; trades 0 ≠ «не известно».
//   9.8     «Фонды и паи» Мосбиржи: из TQBR по типу бумаги (SECTYPE 9/A/B/J/E), без них — «Акции»;
//           TQTF — запасной (торгуется — в список, не ответил — без него); свечи фондов без режима;
//   9.9     восковые свечи (kind `wax`): тело, пламя по верхней тени, потёки по нижней; детерминизм по
//           t и по frame.now; дрожание меняется со временем; поля только для вида; градиенты на кадр;
//   9.10    сообщение вместо графика — от высоты кадра, по центру, в несколько строк; `roundTheClock` у
//           источников; `estimate: true` у оценочного оборота (Coinbase), у остальных его нет;
//   9.11    способы показа объёма (auto, bars, area, bubbles, heat, stalagmites) — в полосе объёма,
//           цветами свечей; auto по виду графика; детерминизм; старые стили без поля — столбики;
//   9.12    восковые сталагмиты вместо лужиц (puddles → stalagmites в старых стилях);
//   9.13–14 виды «Горы» и «Комета»: кадр на записывающем холсте, детерминизм по t и по frame.now,
//           поля только для вида, встроенные стили, elements() те же;
//   9.15    «Неон» убран (старый стиль → «Линия» цвета неона); горы — линия гребня поверх заливки,
//           заливка растворяется (последний цвет градиента прозрачен), линия земли, снег и «макс» только
//           на высшей вершине, дальние хребты по умолчанию выключены и без обводки; тепловая полоса —
//           на всю полосу своей высоты (`heatHeight`).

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
		createRadialGradient: (...a) => (calls.push(['createRadialGradient', ...a.map(r3)]), gradient()),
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
			// Ответ без блока marketdata (активность — в разделе 9.7): список строится и без неё.
			const m = /^https:\/\/iss\.moex\.com\/iss\/engines\/[a-z]+\/markets\/[a-z]+\/boards\/([A-Z]+)\/securities\.json\?iss\.meta=off&iss\.only=securities,marketdata&/.exec(url);
			if (m && moexBoards[m[1]]) return json(moexBoards[m[1]]);
			return null;
		});
		// 7: шаг цены — из фильтра PRICE_FILTER (BTCUSDT — 2 знака, SHIBUSDT — 8).
		expectEqual(`${where}: инструменты Binance (TRADING) с шагом цены`, await chart.listInstruments('binance', 'spot', env), [
			{ symbol: 'BTCUSDT', title: 'BTC / USDT', tick: 0.01 },
			{ symbol: 'ETHBTC', title: 'ETH / BTC', tick: 0.00001 },
			{ symbol: 'SHIBUSDT', title: 'SHIB / USDT', tick: 0.00000001 },
		]);
		expectEqual(`${where}: запрос Binance — спот и TRADING`, calls.filter((u) => u.includes('/exchangeInfo')).at(-1), 'https://api.binance.com/api/v3/exchangeInfo?permissions=SPOT&symbolStatus=TRADING&showPermissionSets=false');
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
		expectEqual(`${where}: металлы — список без сети (активность не пришла — без неё)`, await chart.listInstruments('moex', 'metals', env), [
			{ symbol: 'GLDRUB_TOM', title: 'Золото / рубль' },
			{ symbol: 'SLVRUB_TOM', title: 'Серебро / рубль' },
			{ symbol: 'PLDRUB_TOM', title: 'Палладий / рубль' },
			{ symbol: 'PLTRUB_TOM', title: 'Платина / рубль' },
		]);
		expectEqual(`${where}: металлы — в сеть только за активностью, одним запросом`, calls.slice(before).map((u) => u.replace(/\?.*/, '')), ['https://iss.moex.com/iss/engines/currency/markets/selt/boards/CETS/securities.json']);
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
		// «Индикаторы» (add-scene-widgets 3.3, add-chart-3d 6.1) — сразу после «Вида».
		expectEqual(`${where}: стиль — группы (разделы владельца)`, styleGroups.map((g) => g.id), ['background', 'scales', 'title', 'caption', 'view', 'indicators']);
		const kinds = ['color', 'font', 'slider', 'select', 'segmented', 'checkbox', 'number', 'text'];
		expectEqual(`${where}: стиль — только виды полей нод`, styleFields.filter((f) => !kinds.includes(f.kind)).map((f) => f.id), []);
		expectEqual(`${where}: стиль — у каждого поля умолчание`, styleFields.filter((f) => !('default' in f)).map((f) => f.id), []);
		expectEqual(`${where}: стиль — поля файлов`, styleFileFields, ['bgMedia', 'fgMedia']);
		expectEqual(`${where}: умолчания = normalizeStyle({})`, normalizeStyle({}), defaultStyle);
		expectEqual(`${where}: не объект — умолчания`, [normalizeStyle(null), normalizeStyle('x'), normalizeStyle([1])].every((s) => JSON.stringify(s) === JSON.stringify(defaultStyle)), true);
		expectEqual(`${where}: подпись включена по умолчанию`, defaultStyle.showCaption, true);
		expectEqual(`${where}: часового пояса в стиле нет (он в props.utcOffset)`, ['utcOffset' in defaultStyle, ids.includes('utcOffset')], [false, false]);
		// Стиль без нового поля и с чужими ключами.
		const old = { ...defaultStyle, upColor: '#123456', kind: 'line', foreign: 1, __proto__x: 'y' };
		delete old.volumeIntensity;
		const n = normalizeStyle(old);
		expectEqual(`${where}: недостающее — умолчанием`, n.volumeIntensity, defaultStyle.volumeIntensity);
		expectEqual(`${where}: своё сохранено`, [n.upColor, n.kind], ['#123456', 'line']);
		expectEqual(`${where}: чужие ключи отброшены`, Object.keys(n), Object.keys(defaultStyle));
		const bad = normalizeStyle({ kind: 'pie', windowSize: 5000, scaleSize: '14', upColor: 'url(x)', showGrid: 'yes', titleFont: 'Inter"; color: red', padTop: 90, bgMedia: { kind: 'library-card', cardId: 'c1', field: 'bg' } });
		expectEqual(`${where}: негодное — умолчанием, числа — в границы`, [bad.kind, bad.windowSize, bad.scaleSize, bad.upColor, bad.showGrid, bad.titleFont, bad.padTop], ['candles', 300, 14, defaultStyle.upColor, true, 'Inter color: red', 40]);
		expectEqual(`${where}: ссылка на файл фона`, bad.bgMedia, { kind: 'library-card', cardId: 'c1', field: 'bg' });
		expectEqual(`${where}: кривая ссылка — null`, [normalizeStyle({ bgMedia: { kind: 'url', url: 'http://x' } }).bgMedia, normalizeStyle({ fgMedia: 'http://x' }).fgMedia], [null, null]);
		// 4–6 по задаче 5.1, «Восковые свечи» (9.9), «Горы», «Неон», «Комета» (9.13–9.14).
		expectEqual(`${where}: встроенных стилей 4–10`, presets.length >= 4 && presets.length <= 10, true);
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
		const noCaption = drawCalls(await layer.create({ ...base, style: { showCaption: false } }, env), 30);
		expectEqual(`${where}: подпись выключается`, texts(noCaption).some((x) => x.includes('·')), false);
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
			const inst = await layer.create({ ...base, style: { bgMedia: ref, bgMediaFit: 'cover', bgMediaOpacity: 50 } }, imgEnv);
			const calls = drawCalls(inst, 30);
			const img = calls.find((c) => c[0] === 'drawImage');
			expectEqual(`${where}: фон-картинка`, [asked, img?.[1]?.url, img?.slice(2)], [[ref], 'blob:bg', [0, 0, 1280, 720]]);
			expectEqual(`${where}: фон-картинка — поверх основного фона, с непрозрачностью`, [calls.findIndex((c) => c[0] === 'fillRect') < calls.indexOf(img), calls.some((c) => c[0] === '=globalAlpha' && c[1] === 0.5)], [true, true]);
			await inst.update({ style: { bgMedia: ref, kind: 'line' } });
			expectEqual(`${where}: та же картинка не грузится заново`, asked.length, 1);
			const noFiles = await layer.create({ ...base, style: { bgMedia: ref } }, makeEnv(() => null).env);
			expectEqual(`${where}: хозяин без файлов — фон без картинки`, drawCalls(noFiles, 30).some((c) => c[0] === 'drawImage'), false);
		} finally {
			globalThis.Image = SavedImage;
		}
	}

	// ── 5.4 Живой режим и 4.4 переподключение ──────────────────────────────────────────────────
	{
		const timers = fakeTimers();
		try {
			const lineOnly = { kind: 'line', showGrid: false, showVolume: false, showLastPrice: false, showPriceScale: false, showTimeScale: false, titleShowPrice: true, lang: 'ru' };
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
				const style = { ...lineOnly, kind: 'candles', showVolume: true, titleShowPrice: true };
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
	const lineOnly = { kind: 'line', showGrid: false, showVolume: false, showLastPrice: false, showPriceScale: false, showTimeScale: false, titleShowPrice: true, lang: 'ru' };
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
		const bare = { showPriceScale: false, showTimeScale: false, showLastPrice: false };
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
		expectEqual(`${where}: подпись скрыта`, (await shown(BTC, { showCaption: false })).some((x) => x.includes('Binance')), false);
		expectEqual(`${where}: заголовок — свой текст с переменными`, (await shown(BTC, { titleText: '{name} ({symbol})' }))[0], 'BTC / USDT (BTCUSDT)');
		expectEqual(`${where}: заголовок — просто текст`, (await shown(BTC, { titleText: 'Биткоин' }))[0], 'Биткоин');
		expectEqual(`${where}: заголовок скрыт`, (await shown(BTC, { showTitle: false })).includes('BTC / USDT'), false);
		expectEqual(`${where}: стиль — подпись источника по умолчанию`, chart.defaultStyle.captionText, '{source} · {name} · {interval} · {delay}');
	}

	// ── 9. Переделка по эскизу владельца (2026-12-18) ─────────────────────────────────────────
	const base9 = { instrument: { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, mode: 'interval', candles: week, duration: 30 };
	const env9 = makeEnv(() => null).env;
	const ids = (els) => els.map((e) => e.id);
	const inside = (els, w = 1280, h = 720) => els.every((e) => e.w > 0 && e.h > 0 && e.x >= -1e-6 && e.y >= -1e-6 && e.x + e.w <= w + 1e-6 && e.y + e.h <= h + 1e-6);
	const byId = (els) => Object.fromEntries(els.map((e) => [e.id, e]));

	// 9.1 Договор: LayerElement, elements, prepare — в contract.ts (сайт копирует его как есть).
	{
		const src = await fs.readFile(path.join(root, 'kit/plugin/contract.ts'), 'utf8');
		const lines = [
			'export type LayerElement = { id: string; x: number; y: number; w: number; h: number };',
			'\telements?: () => LayerElement[];',
			'\tprepare?: (frame: LayerFrame) => Promise<void>;',
		];
		expectEqual(`${where}: договор — LayerElement, elements, prepare`, lines.filter((l) => !src.includes(l)), []);
		const inst = await layer.create(base9, env9);
		expectEqual(`${where}: экземпляр — elements и prepare`, [typeof inst.elements, typeof inst.prepare], ['function', 'function']);
	}

	// 9.2 elements(): прямоугольники последнего кадра в координатах кадра.
	{
		const inst = await layer.create(base9, env9);
		expectEqual(`${where}: элементы — до первого кадра пусто`, inst.elements(), []);
		drawCalls(inst, 30);
		const els = inst.elements();
		expectEqual(`${where}: элементы — все, снизу вверх`, ids(els), ['background', 'chart', 'volume', 'priceScale', 'timeScale', 'title', 'caption']);
		expectEqual(`${where}: элементы — внутри кадра`, inside(els), true);
		const e = byId(els);
		expectEqual(`${where}: элементы — фон во весь кадр`, e.background, { id: 'background', x: 0, y: 0, w: 1280, h: 720 });
		// Отступы по умолчанию — 2 % кадра: 25,6 слева, 14,4 сверху и снизу.
		expectEqual(`${where}: элементы — заголовок сверху слева, подпись снизу`, [r3(e.title.x), r3(e.title.y), r3(e.caption.y + e.caption.h)], [25.6, 14.4, 705.6]);
		expectEqual(
			`${where}: элементы — график, объём, шкалы на своих местах`,
			[e.volume.y >= e.chart.y + e.chart.h, r3(e.chart.x + e.chart.w) <= r3(e.priceScale.x), r3(e.timeScale.y) >= r3(e.volume.y + e.volume.h), r3(e.title.y + e.title.h) <= r3(e.chart.y), r3(e.caption.y) >= r3(e.timeScale.y + e.timeScale.h)],
			[true, true, true, true, true],
		);
		els[0].x = 999;
		expectEqual(`${where}: элементы — копия, не внутренности слоя`, inst.elements()[0].x, 0);
		const hidden = await layer.create({ ...base9, style: { showVolume: false, showPriceScale: false, showTimeScale: false, showTitle: false, showCaption: false } }, env9);
		drawCalls(hidden, 30);
		expectEqual(`${where}: элементы — скрытые не отдаются`, ids(hidden.elements()), ['background', 'chart']);
		const moved = await layer.create({ ...base9, style: { titleSide: 'bottom', titleAlign: 'right', captionSide: 'top', captionAlign: 'center', priceScaleSide: 'left' } }, env9);
		drawCalls(moved, 30);
		const m = byId(moved.elements());
		expectEqual(
			`${where}: элементы — заголовок снизу справа, подпись сверху по центру, шкала цены слева`,
			[m.title.y > m.timeScale.y, r3(m.title.x + m.title.w), r3(m.caption.y + m.caption.h) <= r3(m.chart.y), r3(m.caption.x + m.caption.w / 2), m.priceScale.x < m.chart.x],
			[true, 1254.4, true, 640, true],
		);
		const hiDpi = await layer.create(base9, env9);
		drawCalls(hiDpi, 30, { pixelRatio: 2 });
		const h = byId(hiDpi.elements());
		expectEqual(`${where}: элементы — координаты кадра и при pixelRatio 2`, [h.background, inside(hiDpi.elements()), r3(h.title.h)], [{ id: 'background', x: 0, y: 0, w: 1280, h: 720 }, true, 66]);
		const padded = await layer.create({ ...base9, style: { padLeft: 10, padTop: 40, padBottom: 40 } }, env9);
		drawCalls(padded, 30);
		expectEqual(`${where}: отступы — % кадра (10 % слева = 128), предел 40 %`, [r3(byId(padded.elements()).title.x), inside(padded.elements())], [128, true]);
		const empty = await layer.create({}, env9);
		drawCalls(empty, 0);
		expectEqual(`${where}: элементы — без данных тоже есть (фон и график)`, ids(empty.elements()).slice(0, 2), ['background', 'chart']);
	}

	// 9.3 «Старт с» (props.lead): разгон до from, обрезка, детерминизм.
	{
		const pre = market(F - 200 * HOUR, 200, HOUR);
		const lineStyle = { kind: 'line', showGrid: false, showVolume: false, showLastPrice: false, showPriceScale: false, showTimeScale: false, showAxisLines: false };
		const make = (lead, candles = [...pre, ...week], extra = {}) => layer.create({ ...base9, candles, from: F, to: F + 100 * HOUR, lead, style: lineStyle, ...extra }, env9);
		const lineTos = (inst, t) => drawCalls(inst, t).filter((c) => c[0] === 'lineTo').length;
		const plain = await layer.create({ ...base9, style: lineStyle }, env9);
		const lead0 = await make(0);
		const ts = [0, 0.5, 7.5, 15, 29.9, 30];
		expectEqual(`${where}: lead 0 — как раньше (свечи до from отрезаны)`, ts.every((x) => JSON.stringify(drawCalls(lead0, x)) === JSON.stringify(drawCalls(plain, x))), true);
		// Пустой левый край: одна точка — линия к себе (1 lineTo); половина окна 80 — 40 свечей разгона + первая свеча периода.
		const half = await make(0.5);
		const full = await make(1);
		expectEqual(`${where}: lead 0 / 0.5 / 1 — точек линии в первом кадре`, [lineTos(lead0, 0), lineTos(half, 0), lineTos(full, 0)], [1, 40, 79]);
		const v = chart.timelineAt([...pre.slice(-40), ...week], 30, 0, 80, 40);
		expectEqual(`${where}: lead 0.5 — окно кончается первой свечой периода (только открылась)`, [v.visible.length, v.visible[0].t, v.visible.at(-1).t, v.visible.at(-1).c, v.complete], [41, F - 40 * HOUR, F, week[0].o, 40]);
		expectEqual(`${where}: lead — конец ролика тот же, что без разгона`, [JSON.stringify(drawCalls(half, 30)) === JSON.stringify(drawCalls(lead0, 30)), JSON.stringify(drawCalls(full, 30)) === JSON.stringify(drawCalls(lead0, 30))], [true, true]);
		expectEqual(`${where}: lead 0.5 — середина ролика — середина периода`, chart.timelineAt([...pre.slice(-40), ...week], 30, 15, 80, 40).visible.at(-1).t, F + 50 * HOUR);
		const few = await make(1, [...pre.slice(-10), ...week]);
		expectEqual(`${where}: lead 1, разгона меньше окна — сколько есть`, lineTos(few, 0), 10);
		const fwd = ts.map((x) => JSON.stringify(drawCalls(half, x)));
		const back = [...ts].reverse().map((x) => JSON.stringify(drawCalls(half, x))).reverse();
		expectEqual(`${where}: lead — один t дважды и обратный порядок — те же кадры`, [JSON.stringify(drawCalls(half, 3.3)) === JSON.stringify(drawCalls(half, 3.3)), fwd.every((x, i) => x === back[i])], [true, true]);
		await half.update({ lead: 1 });
		expectEqual(`${where}: lead — update без перезагрузки, окно пересчитано`, lineTos(half, 0), 79);
		await half.update({ style: { ...lineStyle, windowSize: 20 } });
		expectEqual(`${where}: lead 1 при окне 20 — 20 свечей разгона`, lineTos(half, 0), 19);
		// Изменение в заголовке — от открытия периода, не разгона.
		const titled = await layer.create({ ...base9, candles: [...pre, ...week], from: F, lead: 1, style: { ...lineStyle, showCaption: false } }, env9);
		const plainTitled = await layer.create({ ...base9, style: { ...lineStyle, showCaption: false } }, env9);
		expectEqual(`${where}: lead — изменение от открытия периода`, texts(drawCalls(titled, 30)).at(-1), texts(drawCalls(plainTitled, 30)).at(-1));
		// leadInStart: круглосуточные — ровно и одна про запас; Мосбиржа — вдвое и выходные.
		const W60 = { windowSize: 60 };
		expectEqual(
			`${where}: leadInStart`,
			[
				chart.leadInStart({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, F, 0.5, {}),
				chart.leadInStart({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, F, 1, W60),
				chart.leadInStart({ source: 'moex', group: 'shares', symbol: 'SBER', interval: '1h' }, F, 1, W60),
				chart.leadInStart({ source: 'moex', group: 'shares', symbol: 'SBER', interval: '1d' }, F, 0.5, W60),
				chart.leadInStart({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1M' }, F, 0.1, {}),
				chart.leadInStart({ source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, F, 0, {}),
			],
			[F - 41 * HOUR, F - 61 * HOUR, F - 120 * HOUR - 4 * DAY, F - 60 * DAY, F - 9 * 31 * DAY, F],
		);
		// Слой грузит ролик сам: период и разгон — отдельными запросами.
		const net = makeEnv(servers.bybit([...pre, ...week]));
		const self = await layer.create({ instrument: { source: 'bybit', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, mode: 'interval', from: F, to: F + 100 * HOUR, duration: 30, lead: 0.5, style: lineStyle }, net.env);
		expectEqual(`${where}: lead — слой сам догружает разгон`, [net.calls.length, lineTos(self, 0), +params(net.calls[1]).get('start') <= F - 40 * HOUR], [2, 40, true]);
		const calls = net.calls.length;
		await self.update({ style: { ...lineStyle, upColor: '#00ff00' } });
		expectEqual(`${where}: lead — стиль без перезагрузки`, net.calls.length, calls);
	}

	// 9.4 Поля по разделам; перевод старого стиля; пояс — props.utcOffset.
	{
		const { normalizeStyle, defaultStyle, styleGroups, styleFields } = chart;
		const group = (id) => styleGroups.find((g) => g.id === id).fields;
		expectEqual(
			`${where}: разделы — ключевые поля`,
			[
				['bgKind', 'bgColor', 'bgColor2', 'bgAngle', 'bgMedia', 'bgMediaOpacity', 'showGrid', 'gridColor', 'gridOpacity', 'gridStyle', 'fgMedia', 'fgBlend', 'fgOpacity', 'padTop', 'padBottom', 'padLeft', 'padRight'].every((f) => group('background').includes(f)),
				['scaleFont', 'scaleSize', 'scaleColor', 'priceDecimals', 'showPriceScale', 'showTimeScale', 'showAxisLines', 'axisColor', 'showLastPrice', 'lastPriceLine', 'lastPriceColor'].every((f) => group('scales').includes(f)),
				['showTitle', 'titleText', 'titleShowPrice', 'titleShowChange', 'titleFont', 'titleSize', 'titleColor', 'titleSide', 'titleAlign'].every((f) => group('title').includes(f)),
				['showCaption', 'captionText', 'captionFont', 'captionSize', 'captionColor', 'captionSide', 'captionAlign'].every((f) => group('caption').includes(f)),
				['kind', 'upColor', 'downColor', 'candleWidth', 'windowSize', 'showVolume', 'volumeKind', 'volumeIntensity', 'volumeHeight'].every((f) => group('view').includes(f)),
			],
			[true, true, true, true, true],
		);
		const field = (id) => styleFields.find((f) => f.id === id);
		expectEqual(`${where}: виды графика и наложения`, [field('kind').options.map((o) => o.value), field('fgBlend').options.map((o) => o.value), field('volumeKind').options.map((o) => o.value)], [['candles', 'hollow', 'wax', 'ohlc', 'line', 'area', 'mountains', 'comet'], ['normal', 'screen', 'multiply', 'add'], ['auto', 'bars', 'area', 'bubbles', 'heat', 'stalagmites']]);
		expectEqual(`${where}: умолчания текстов`, [defaultStyle.titleText, defaultStyle.captionText], ['{name}', '{source} · {name} · {interval} · {delay}']);
		expectEqual(`${where}: проценты 0–100, отступы 0–40`, ['bgMediaOpacity', 'fgOpacity', 'volumeIntensity', 'gridOpacity'].map((id) => [field(id).min, field(id).max]).concat([[field('padTop').min, field('padTop').max]]), [[0, 100], [0, 100], [0, 100], [0, 100], [0, 40]]);

		// Старый стиль — как его сохраняла прошлая сборка (все поля).
		const ref = { kind: 'library-card', cardId: 'c1', field: 'bg' };
		const legacy = {
			kind: 'ohlc', windowSize: 120, candleWidth: 0.5, lineWidth: 2, upColor: '#00ff00', downColor: '#ff0000', lineColor: '#2962ff', areaOpacity: 0.3,
			bgKind: 'image', bgColor: '#000000', bgColor2: '#1e222d', bgAngle: 180, bgImage: ref, bgImageFit: 'contain', bgDim: 0.25,
			showGrid: true, gridColor: '#2a2e39', gridOpacity: 0.5, showPriceAxis: false, priceAxisSide: 'left', showTimeAxis: true, axisColor: '#363a45',
			labelColor: '#aaaaaa', lang: 'en', utcOffset: 5, priceDecimals: '2', showLastPrice: true, lastPriceLine: false, lastPriceTextColor: '#ffffff',
			showVolume: true, volumeHeight: 0.3, volumeOpacity: 0.8, fontFamily: 'Roboto', fontSize: 14, padTop: 54, padRight: 96, padBottom: 27, padLeft: 0,
			showTitle: true, titleText: '', titleSize: 30, titleColor: '#ffffff', titlePrice: false, showSource: false, captionText: '{name}', sourceSize: 16, sourceColor: '#888888',
		};
		const n = normalizeStyle(legacy);
		const pick = (keys) => Object.fromEntries(keys.map((k) => [k, n[k]]));
		expectEqual(
			`${where}: старый стиль — переведён`,
			pick(['kind', 'windowSize', 'candleWidth', 'areaOpacity', 'bgKind', 'bgColor', 'bgMedia', 'bgMediaFit', 'bgMediaOpacity', 'gridOpacity', 'showPriceScale', 'priceScaleSide', 'showTimeScale', 'scaleColor', 'lang', 'priceDecimals', 'lastPriceLine', 'volumeHeight', 'volumeIntensity', 'scaleFont', 'titleFont', 'captionFont', 'scaleSize', 'padTop', 'padRight', 'padBottom', 'padLeft', 'titleText', 'titleSize', 'titleShowPrice', 'titleShowChange', 'showCaption', 'captionText', 'captionSize', 'captionColor', 'utcOffset']),
			{
				kind: 'ohlc', windowSize: 120, candleWidth: 50, areaOpacity: 30, bgKind: 'color', bgColor: '#000000', bgMedia: ref, bgMediaFit: 'contain', bgMediaOpacity: 75, gridOpacity: 50,
				showPriceScale: false, priceScaleSide: 'left', showTimeScale: true, scaleColor: '#aaaaaa', lang: 'en', priceDecimals: '2', lastPriceLine: false, volumeHeight: 30, volumeIntensity: 80,
				scaleFont: 'Roboto', titleFont: 'Roboto', captionFont: 'Roboto', scaleSize: 14, padTop: 5, padRight: 5, padBottom: 2.5, padLeft: 0, titleText: '{name}', titleSize: 30,
				titleShowPrice: false, titleShowChange: false, showCaption: false, captionText: '{name}', captionSize: 16, captionColor: '#888888', utcOffset: 5,
			},
		);
		expectEqual(`${where}: старый стиль — только новые ключи и пояс`, Object.keys(n), [...Object.keys(defaultStyle), 'utcOffset']);
		expectEqual(`${where}: старый стиль — повторная нормализация ничего не меняет`, normalizeStyle(n), n);
		expectEqual(`${where}: старый стиль — картинка без вида «картинка» не рисовалась — прочь`, normalizeStyle({ ...legacy, bgKind: 'gradient' }).bgMedia, null);
		expectEqual(`${where}: старый стиль по умолчанию — затемнение 0,4 → 60 %`, normalizeStyle({ bgKind: 'image', bgImage: ref, showSource: true }).bgMediaOpacity, 60);
		// Пояс: props.utcOffset сильнее, иначе — пояс старого стиля, иначе UTC+3.
		const { utcOffset: _, ...migrated } = n;
		const old = drawCalls(await layer.create({ ...base9, style: legacy }, env9), 30);
		const viaProp = drawCalls(await layer.create({ ...base9, style: migrated, utcOffset: 5 }, env9), 30);
		const utc = drawCalls(await layer.create({ ...base9, style: legacy, utcOffset: 0 }, env9), 30);
		expectEqual(`${where}: старый стиль рисуется как новый с props.utcOffset = 5`, JSON.stringify(old) === JSON.stringify(viaProp), true);
		expectEqual(`${where}: props.utcOffset сильнее пояса стиля`, JSON.stringify(utc) === JSON.stringify(old), false);
		// Окно 10 часовых свечей — подпись у каждой; последние 10 — с 18:00 до 03:00 UTC (4–5 дек).
		const hours = async (props, style = {}) => texts(drawCalls(await layer.create({ ...base9, ...props, style: { windowSize: 10, ...style } }, env9), 30)).filter((x) => /^\d\d:\d\d$/.test(x));
		const h0 = await hours({ utcOffset: 0 });
		const h3 = await hours({});
		const h5 = await hours({}, { ...legacy, windowSize: 10 });
		expectEqual(
			`${where}: пояс — props.utcOffset 0 — UTC, без него — UTC+3, старый стиль — его пояс (UTC+5)`,
			[h0.includes('18:00'), h0.includes('06:00'), h3.includes('06:00'), h3.includes('18:00'), h5.includes('08:00'), h5.includes('06:00')],
			[true, false, true, false, true, true],
		);

		// Новые виды отрисовки на записывающем холсте.
		const draw9 = async (style, t = 30) => drawCalls(await layer.create({ ...base9, style }, env9), t);
		const dashed = await draw9({ gridStyle: 'dashed' });
		expectEqual(`${where}: сетка штрихом`, dashed.some((c) => c[0] === 'setLineDash' && JSON.stringify(c[1]) === '[6,4]'), true);
		const noLines = await draw9({ showAxisLines: false, showGrid: false, showLastPrice: false, kind: 'candles' });
		expectEqual(`${where}: без линий осей — ни одной линии`, noLines.some((c) => c[0] === 'stroke'), false);
		const hollow = await draw9({ kind: 'hollow' });
		const ups = week.slice(20).filter((c) => c.c >= c.o).length;
		expectEqual(`${where}: полые свечи — контур у растущих`, hollow.filter((c) => c[0] === 'strokeRect').length, ups);
		const custom = await draw9({ lastPriceColorBy: 'custom', lastPriceColor: '#123456' });
		expectEqual(`${where}: свой цвет последней цены`, custom.some((c) => c[0] === '=fillStyle' && c[1] === '#123456'), true);
		const noChange = texts(await draw9({ titleShowChange: false }));
		const noPrice = texts(await draw9({ titleShowPrice: false }));
		expectEqual(`${where}: заголовок — цена и изменение галочками`, [noChange.some((x) => x.endsWith('%')), noChange.includes('1 098,5'), noPrice.some((x) => x.endsWith('%')), noPrice.filter((x) => x === '1 098,5').length], [false, true, true, 1]);
		const vol = await draw9({ volumeIntensity: 30 });
		expectEqual(`${where}: насыщенность объёма — прозрачность`, vol.some((c) => c[0] === '=globalAlpha' && c[1] === 0.3), true);
		const grad = await draw9({ bgKind: 'gradient', bgAngle: 0 });
		expectEqual(`${where}: градиент — угол 0° — снизу вверх`, grad.find((c) => c[0] === 'createLinearGradient'), ['createLinearGradient', 640, 720, 640, 0]);
	}

	// 9.5 Картинка и видео фона и переднего плана: непрозрачность, наложение, prepare.
	{
		const SavedImage = globalThis.Image;
		const savedDocument = globalThis.document;
		globalThis.Image = class {
			naturalWidth = 640;
			naturalHeight = 360;
			set src(url) {
				this.url = url;
				if (/fail/.test(url)) Promise.resolve().then(() => this.onerror?.());
				else Promise.resolve().then(() => this.onload?.());
			}
		};
		class FakeVideo {
			listeners = {};
			attrs = {};
			readyState = 0;
			videoWidth = 0;
			videoHeight = 0;
			duration = NaN;
			paused = true;
			seeking = false;
			seeks = [];
			plays = 0;
			at = 0;
			addEventListener(e, fn) {
				(this.listeners[e] ??= new Set()).add(fn);
			}
			removeEventListener(e, fn) {
				this.listeners[e]?.delete(fn);
			}
			emit(e) {
				for (const fn of [...(this.listeners[e] ?? [])]) fn();
			}
			setAttribute(k, v) {
				this.attrs[k] = v;
			}
			removeAttribute(k) {
				delete this.attrs[k];
			}
			load() {}
			set src(url) {
				this.attrs.src = url;
				Promise.resolve().then(() => {
					Object.assign(this, { readyState: 4, videoWidth: 1920, videoHeight: 1080, duration: 4 });
					this.emit('loadeddata');
				});
			}
			get currentTime() {
				return this.at;
			}
			set currentTime(v) {
				this.seeks.push(v);
				this.seeking = true;
				this.readyState = 1;
				Promise.resolve().then(() => {
					Object.assign(this, { at: v, seeking: false, readyState: 4 });
					this.emit('seeked');
				});
			}
			play() {
				this.paused = false;
				this.plays++;
				return Promise.resolve();
			}
			pause() {
				this.paused = true;
			}
		}
		const videos = [];
		globalThis.document = { createElement: (tag) => (tag === 'video' ? (videos.push(new FakeVideo()), videos.at(-1)) : null) };
		// drawImage: картинка — по адресу, видео — по времени кадра (снимок сразу после draw).
		const snap = (calls) => calls.map((c) => (c[0] === 'drawImage' ? [c[0], c[1] instanceof FakeVideo ? `video@${c[1].currentTime}` : `image:${c[1].url}`, ...c.slice(2)] : c));
		const files = { bg: { kind: 'library-card', cardId: 'c1', field: 'bg' }, fg: { kind: 'library-card', cardId: 'c2', field: 'fg' } };
		const urls = { c1: 'blob:bg', c2: 'https://site.test/files/snow.webm' };
		const fileEnv = (over = {}) => makeEnv(() => null, { fileUrl: async (r) => urls[r.cardId], ...over });
		try {
			// Картинки: фон с непрозрачностью, передний план с наложением — поверх всего.
			urls.c2 = 'blob:fg.png';
			for (const [blend, op] of [['normal', 'source-over'], ['screen', 'screen'], ['multiply', 'multiply'], ['add', 'lighter']]) {
				const inst = await layer.create({ ...base9, style: { bgMedia: files.bg, bgMediaOpacity: 40, fgMedia: files.fg, fgBlend: blend, fgOpacity: 60 } }, fileEnv().env);
				const calls = snap(drawCalls(inst, 30));
				const bgAt = calls.findIndex((c) => c[0] === 'drawImage' && c[1] === 'image:blob:bg');
				const fgAt = calls.findIndex((c) => c[0] === 'drawImage' && c[1] === 'image:blob:fg.png');
				const lastText = calls.map((c) => c[0]).lastIndexOf('fillText');
				expectEqual(
					`${where}: передний план «${blend}» — ${op}, 60 %, поверх всего; фон — 40 %`,
					[calls.slice(bgAt - 2, bgAt), calls.slice(fgAt - 2, fgAt), calls.slice(fgAt + 1, fgAt + 3), fgAt > lastText, calls.findIndex((c) => c[0] === 'fillRect') < bgAt && bgAt < calls.findIndex((c) => c[0] === 'fillText')],
					[[['=globalAlpha', 0.4], ['=globalCompositeOperation', 'source-over']], [['=globalAlpha', 0.6], ['=globalCompositeOperation', op]], [['=globalCompositeOperation', 'source-over'], ['=globalAlpha', 1]], true, true],
				);
			}
			const zero = await layer.create({ ...base9, style: { fgMedia: files.fg, fgOpacity: 0 } }, fileEnv().env);
			expectEqual(`${where}: передний план 0 % — не рисуется`, drawCalls(zero, 30).some((c) => c[0] === 'drawImage'), false);

			// Видео переднего плана в ролике: на паузе; prepare — к t mod длительность до draw.
			urls.c2 = 'https://site.test/files/snow.webm';
			const net = fileEnv();
			const inst = await layer.create({ ...base9, style: { fgMedia: files.fg, fgBlend: 'screen' } }, net.env);
			const video = videos.at(-1);
			expectEqual(`${where}: видео — без звука, по кругу, на паузе, CORS`, [videos.length, video.muted, video.loop, video.playsInline, video.paused, video.crossOrigin], [1, true, true, true, true, 'anonymous']);
			const render = async (t) => {
				await inst.prepare(frameAt(t));
				return JSON.stringify(snap(drawCalls(inst, t)));
			};
			const order = [0, 1.5, 4, 6.25, 9, 13.5];
			const forward = [];
			for (const t of order) forward.push(await render(t));
			expectEqual(`${where}: prepare — перемотка к t mod 4 (на месте — без перемотки)`, video.seeks, [1.5, 0, 2.25, 1, 1.5]);
			expectEqual(`${where}: draw — кадр видео того же t`, [forward[3].includes('"video@2.25"'), forward[5].includes('"video@1.5"')], [true, true]);
			const backward = [];
			for (const t of [...order].reverse()) backward.push(await render(t));
			backward.reverse();
			expectEqual(`${where}: видео — обратный порядок кадров — те же кадры`, forward.every((x, i) => x === backward[i]), true);
			await render(13.5);
			const seeks = video.seeks.length;
			expectEqual(`${where}: видео — тот же t дважды — тот же кадр, без лишней перемотки`, [(await render(13.5)) === forward[5], video.seeks.length], [true, seeks]);
			expectEqual(`${where}: видео в ролике не играет`, [video.plays, video.paused], [0, true]);
			// Предпросмотр без prepare: draw не ждёт, видео догоняет t само.
			drawCalls(inst, 20.5);
			expectEqual(`${where}: draw без prepare — перемотка запущена, без ожидания`, [video.seeks.at(-1), video.seeking], [0.5, true]);
			await settle();
			// Живой режим: видео играет, prepare ничего не ждёт.
			await inst.update({ mode: 'live', instrument: undefined });
			expectEqual(`${where}: живой режим — видео играет по кругу`, [video.paused, video.plays], [false, 1]);
			const before = video.seeks.length;
			await inst.prepare(frameAt(3));
			expectEqual(`${where}: живой режим — prepare без перемотки`, video.seeks.length, before);
			inst.dispose();
			expectEqual(`${where}: dispose — видео остановлено и отпущено`, [video.paused, 'src' in video.attrs], [true, false]);

			// Адрес без расширения: картинкой не открылся — видео.
			urls.c2 = 'blob:fail';
			const sniff = await layer.create({ ...base9, style: { bgMedia: files.fg } }, fileEnv().env);
			expectEqual(`${where}: без расширения — картинка не открылась, открыто видео`, [videos.length, snap(drawCalls(sniff, 0)).some((c) => c[0] === 'drawImage' && String(c[1]).startsWith('video@'))], [2, true]);
			sniff.dispose();
			// Хозяин без document (внеэкранный холст) — видео пропускается с предупреждением.
			delete globalThis.document;
			urls.c2 = 'https://site.test/files/rain.mp4';
			const noDoc = fileEnv();
			const bare = await layer.create({ ...base9, style: { fgMedia: files.fg } }, noDoc.env);
			expectEqual(`${where}: без document — без видео, график рисуется`, [drawCalls(bare, 30).some((c) => c[0] === 'drawImage'), noDoc.logs.some(([lv, x]) => lv === 'warn' && x.includes('переднего плана'))], [false, true]);
		} finally {
			globalThis.Image = SavedImage;
			if (savedDocument === undefined) delete globalThis.document;
			else globalThis.document = savedDocument;
		}
	}

	// ── 9.7 Активность инструментов: один общий запрос на группу, кеш 5 минут ───────────────────
	{
		const realNow = Date.now;
		let clock = Date.UTC(2026, 11, 18, 9, 0);
		Date.now = () => clock;
		// Кеш живёт в модуле: каждый случай начинает после его срока.
		const fresh = () => (clock += 6 * MIN);
		const timers = fakeTimers();
		try {
			const md = (name) => fx.moex[name].marketdata;
			const TQCB_MD = { columns: ['SECID', 'NUMTRADES', 'VALTODAY', 'VALTODAY_RUR', 'SYSTIME'], data: [['SU26238RMFS4', 1, 1000, 1000, '2026-12-18 12:00:00'], ['RU000A0JX0J2', 0, 0, 0, '2026-12-18 12:00:00']] };
			const boards = {
				TQBR: { securities: fx.moex.securitiesTQBR.securities, marketdata: md('marketdataTQBR') },
				SNDX: { securities: fx.moex.securitiesSNDX.securities, marketdata: md('marketdataSNDX') },
				TQOB: { securities: { columns: ['SECID', 'SHORTNAME', 'STATUS'], data: [['SU26238RMFS4', 'ОФЗ 26238', 'A']] }, marketdata: md('marketdataTQOB') },
				TQCB: { securities: { columns: ['SECID', 'SHORTNAME', 'STATUS'], data: [['RU000A0JX0J2', 'Корп. 1', 'A'], ['SU26238RMFS4', 'ОФЗ 26238', 'A']] }, marketdata: TQCB_MD },
				CETS: { securities: fx.moex.securitiesCETS.securities, marketdata: md('marketdataCETS') },
			};
			const over = {};
			const route = (url) => {
				const tickers = {
					'https://api.binance.com/api/v3/ticker/24hr?type=MINI': ['binance', fx.binance.ticker24hMini],
					'https://api.bybit.com/v5/market/tickers?category=spot': ['bybit', fx.bybit.tickers],
					'https://www.okx.com/api/v5/market/tickers?instType=SPOT': ['okx', fx.okx.tickers],
					'https://api.exchange.coinbase.com/products/stats': ['coinbase', fx.coinbase.stats],
				};
				if (tickers[url]) {
					const [id, body] = tickers[url];
					return id in over ? over[id] : json(body);
				}
				if (url.startsWith('https://api.binance.com/api/v3/exchangeInfo?')) return 'binanceList' in over ? over.binanceList : json(fx.binance.exchangeInfo);
				if (url === 'https://api.exchange.coinbase.com/products') return json(fx.coinbase.products);
				if (url.startsWith('https://api.bybit.com/v5/market/instruments-info?category=spot')) return json(fx.bybit.instruments);
				if (url === 'https://www.okx.com/api/v5/public/instruments?instType=SPOT') return json(fx.okx.instruments);
				const metals = /^https:\/\/iss\.moex\.com\/iss\/engines\/currency\/markets\/selt\/boards\/CETS\/securities\.json\?iss\.meta=off&iss\.only=marketdata&securities=([A-Z_,]+)&/.exec(url);
				if (metals) return 'metals' in over ? over.metals : json({ marketdata: { ...md('marketdataCETS'), data: md('marketdataCETS').data.filter((r) => metals[1].split(',').includes(r[0])) } });
				const m = /\/boards\/([A-Z]+)\/securities\.json\?iss\.meta=off&iss\.only=securities,marketdata&/.exec(url);
				if (m && boards[m[1]]) return 'moexList' in over ? over.moexList(boards[m[1]]) : json(boards[m[1]]);
				return null;
			};
			const net = makeEnv(route);
			const { env, calls, logs } = net;
			const list = (source, group = 'spot') => chart.listInstruments(source, group, env);
			const acts = (items) => Object.fromEntries(items.map((x) => [x.symbol, x.activity ?? null]));
			const ask = (re) => calls.filter((u) => re.test(u)).length;

			// Binance: count — сделки, quoteVolume — оборот в валюте котировки, closeTime — когда; чужие пары — прочь.
			fresh();
			const bt = Object.fromEntries(fx.binance.ticker24hMini.map((r) => [r.symbol, r]));
			const quoteOf = Object.fromEntries(fx.binance.exchangeInfo.symbols.map((s) => [s.symbol, s.quoteAsset]));
			const binance = await list('binance');
			expectEqual(
				`${where}: активность Binance — из ticker/24hr (MINI)`,
				acts(binance),
				Object.fromEntries(['BTCUSDT', 'ETHBTC', 'SHIBUSDT'].map((s) => [s, { trades: bt[s].count, turnover: Number(bt[s].quoteVolume), currency: quoteOf[s], at: bt[s].closeTime }])),
			);
			expectEqual(`${where}: активность Binance — запрос один, вес 80 (MINI)`, ask(/ticker\/24hr/), 1);
			expectEqual(`${where}: активность — остальное у инструмента как было`, binance.map(({ activity, ...rest }) => rest), [
				{ symbol: 'BTCUSDT', title: 'BTC / USDT', tick: 0.01 },
				{ symbol: 'ETHBTC', title: 'ETH / BTC', tick: 0.00001 },
				{ symbol: 'SHIBUSDT', title: 'SHIB / USDT', tick: 0.00000001 },
			]);

			// Bybit: turnover24h (котировка), без сделок, time ответа.
			fresh();
			const by = fx.bybit.tickers;
			const byRow = (s) => by.result.list.find((r) => r.symbol === s);
			expectEqual(
				`${where}: активность Bybit — turnover24h, без числа сделок`,
				acts(await list('bybit')),
				Object.fromEntries(['BTCUSDT', 'ETHUSDT'].map((s) => [s, { turnover: Number(byRow(s).turnover24h), currency: 'USDT', at: by.time }])),
			);
			// OKX: volCcy24h (котировка), ts.
			fresh();
			const okRow = (s) => fx.okx.tickers.data.find((r) => r.instId === s);
			expectEqual(
				`${where}: активность OKX — volCcy24h, без числа сделок`,
				acts(await list('okx')),
				Object.fromEntries(['BTC-USDT', 'ETH-USDT'].map((s) => [s, { turnover: Number(okRow(s).volCcy24h), currency: 'USDT', at: Number(okRow(s).ts) }])),
			);
			// Coinbase: /products/stats — объём в базовой валюте × типичная цена (оценка), время — ответа.
			fresh();
			const cbTurnover = (s) => {
				const d = fx.coinbase.stats[s].stats_24hour;
				return Number(d.volume) * ((Number(d.high) + Number(d.low) + Number(d.last)) / 3);
			};
			expectEqual(
				`${where}: активность Coinbase — оценка оборота из /products/stats`,
				acts(await list('coinbase')),
				{ 'BTC-USD': { turnover: cbTurnover('BTC-USD'), currency: 'USD', estimate: true, at: clock }, 'ETH-EUR': { turnover: cbTurnover('ETH-EUR'), currency: 'EUR', estimate: true, at: clock } },
			);

			// Мосбиржа: marketdata в том же запросе, что и список; NUMTRADES 0 ≠ «не известно».
			const mskAt = (text) => Date.parse(text.replace(' ', 'T') + '+03:00');
			const mxRow = (name, secid) => {
				const b = md(name);
				const r = b.data.find((x) => x[0] === secid);
				return r ? Object.fromEntries(b.columns.map((c, i) => [c, r[i]])) : null;
			};
			const before = calls.length;
			const shares = await list('moex', 'shares');
			const gazp = mxRow('marketdataTQBR', 'GAZP');
			const sber = mxRow('marketdataTQBR', 'SBER');
			expectEqual(`${where}: активность Мосбиржи — акции: сделки и оборот сегодня в рублях`, acts(shares), {
				GAZP: { trades: gazp.NUMTRADES, turnover: gazp.VALTODAY_RUR, currency: 'RUB', at: mskAt(gazp.SYSTIME) },
				SBER: { trades: sber.NUMTRADES, turnover: sber.VALTODAY_RUR, currency: 'RUB', at: mskAt(sber.SYSTIME) },
			});
			expectEqual(`${where}: активность Мосбиржи — тот же запрос, что список, с нужными колонками`, calls.slice(before), [
				'https://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities.json?iss.meta=off&iss.only=securities,marketdata&securities.columns=SECID,SHORTNAME,SECNAME,NAME,LATNAME,STATUS,DECIMALS,MINSTEP,SECTYPE&marketdata.columns=SECID,NUMTRADES,VALTODAY,VALTODAY_RUR,SYSTIME',
			]);
			const imoex = mxRow('marketdataSNDX', 'IMOEX');
			expectEqual(`${where}: индексы — оборот без числа сделок; без marketdata — без активности`, acts(await list('moex', 'index')), { IMOEX: { turnover: imoex.VALTODAY, currency: 'RUB', at: mskAt(imoex.SYSTIME) }, RTSI: null });
			const ofz = mxRow('marketdataTQOB', 'SU26238RMFS4');
			expectEqual(`${where}: облигации — два режима, бумага двух режимов — первый (TQOB)`, acts(await list('moex', 'bonds')), {
				'RU000A0JX0J2': { trades: 0, turnover: 0, currency: 'RUB', at: mskAt('2026-12-18 12:00:00') },
				'SU26238RMFS4': { trades: ofz.NUMTRADES, turnover: ofz.VALTODAY_RUR, currency: 'RUB', at: mskAt(ofz.SYSTIME) },
			});
			const currency = acts(await list('moex', 'currency'));
			const cny = mxRow('marketdataCETS', 'CNYRUB_TOM');
			expectEqual(
				`${where}: валюта — только сделки (оборота ISS не даёт); 0 сделок ≠ «не известно»`,
				[currency.CNYRUB_TOM, currency.JPYRUB_TOM, 'trades' in currency.JPYRUB_TOM, currency.EUR_RUB__TOM, currency.XXXRUB_TOM],
				[{ trades: cny.NUMTRADES, at: mskAt(cny.SYSTIME) }, { trades: 0, at: mskAt(mxRow('marketdataCETS', 'JPYRUB_TOM').SYSTIME) }, true, null, null],
			);
			fresh();
			const metalCalls = calls.length;
			const metals = acts(await list('moex', 'metals'));
			expectEqual(
				`${where}: металлы — одним запросом marketdata по четырём кодам`,
				[Object.keys(metals), metals.GLDRUB_TOM.trades, metals.PLTRUB_TOM.trades, calls.slice(metalCalls).length, /securities=GLDRUB_TOM,SLVRUB_TOM,PLDRUB_TOM,PLTRUB_TOM&/.test(calls.at(-1))],
				[['GLDRUB_TOM', 'SLVRUB_TOM', 'PLDRUB_TOM', 'PLTRUB_TOM'], mxRow('marketdataCETS', 'GLDRUB_TOM').NUMTRADES, mxRow('marketdataCETS', 'PLTRUB_TOM').NUMTRADES, 1, true],
			);
			await list('moex', 'metals');
			expectEqual(`${where}: металлы — повторно из кеша`, calls.length, metalCalls + 1);

			// Кеш: повтор в пределах 5 минут — без нового общего запроса; одновременные — один запрос; после — снова.
			fresh();
			const t0 = ask(/ticker\/24hr/);
			await list('binance');
			clock += 4 * MIN;
			const again = await list('binance');
			expectEqual(`${where}: кеш — через 4 минуты тот же ответ без запроса`, [ask(/ticker\/24hr/) - t0, ask(/exchangeInfo/) > 0, acts(again).BTCUSDT.trades], [1, true, bt.BTCUSDT.count]);
			clock += 2 * MIN;
			await list('binance');
			expectEqual(`${where}: кеш — через 6 минут — новый запрос`, ask(/ticker\/24hr/) - t0, 2);
			fresh();
			await Promise.all([list('binance'), list('binance'), list('binance')]);
			expectEqual(`${where}: кеш — три раскрытия сразу — один запрос`, ask(/ticker\/24hr/) - t0, 3);
			expectEqual(`${where}: кеш — у групп разных источников свой`, [ask(/market\/tickers\?category=spot/), ask(/market\/tickers\?instType=SPOT/), ask(/products\/stats/)], [1, 1, 1]);

			// Неудача активности — список без неё, с предупреждением; неудача не кешируется.
			const failCases = [
				['ответ 500', json({ msg: 'boom' }, 500)],
				['нет связи', new Error('offline')],
				['непонятный ответ', json({ nope: true })],
			];
			for (const [label, answer] of failCases) {
				fresh();
				over.binance = answer;
				const logged = logs.length;
				const items = await list('binance');
				expectEqual(`${where}: активность — ${label}: список тот же, без активности`, [items.map((x) => x.symbol), items.some((x) => 'activity' in x)], [['BTCUSDT', 'ETHBTC', 'SHIBUSDT'], false]);
				expectEqual(`${where}: активность — ${label}: предупреждение`, logs.slice(logged).map(([lv, x]) => [lv, x.startsWith('График: активность торгов не загрузилась — список без неё (Binance')]), [['warn', true]]);
				delete over.binance;
				const t = ask(/ticker\/24hr/);
				expectEqual(`${where}: активность — ${label}: не в кеше, следующее раскрытие спрашивает снова`, [acts(await list('binance')).BTCUSDT?.trades, ask(/ticker\/24hr/) - t], [bt.BTCUSDT.count, 1]);
			}
			for (const [source, label] of [['bybit', 'Bybit'], ['okx', 'OKX'], ['coinbase', 'Coinbase']]) {
				fresh();
				over[source] = json({ message: 'boom' }, 503);
				expectEqual(`${where}: активность ${label} не пришла — список без неё`, (await list(source)).some((x) => 'activity' in x), false);
				delete over[source];
			}
			fresh();
			over.metals = json('', 0);
			expectEqual(`${where}: металлы — без связи — список без активности`, (await list('moex', 'metals')).map((x) => [x.symbol, 'activity' in x]), [['GLDRUB_TOM', false], ['SLVRUB_TOM', false], ['PLDRUB_TOM', false], ['PLTRUB_TOM', false]]);
			delete over.metals;
			over.moexList = (b) => json({ securities: b.securities, marketdata: { columns: 'кривой' } });
			const logged = logs.length;
			const noMd = await list('moex', 'shares');
			expectEqual(`${where}: Мосбиржа — marketdata не разобрать — список без активности`, [noMd.map((x) => x.symbol), noMd.some((x) => 'activity' in x), logs.length - logged], [['GAZP', 'SBER'], false, 1]);
			delete over.moexList;
			// Ошибка самого списка — по-прежнему ошибка; активность её не прячет.
			fresh();
			over.binanceList = json({ msg: 'down' }, 500);
			expectEqual(`${where}: ошибка списка — ошибка, как раньше`, (await errorOf(list('binance')))?.message, 'Binance: сбой на стороне источника (500) — down');
			delete over.binanceList;

			// Активность дольше 3 с после списка — список без неё; ответ потом ляжет в кеш.
			fresh();
			let release;
			over.binance = new Promise((r) => (release = r));
			const logged2 = logs.length;
			const slow = list('binance');
			await settle();
			expectEqual(`${where}: долгая активность — ждём 3 с после списка`, timers.pending().map((x) => x.ms), [3000]);
			await timers.fire(3000);
			const slowItems = await slow;
			expectEqual(`${where}: долгая активность — список без неё`, [slowItems.length, slowItems.some((x) => 'activity' in x), logs.slice(logged2).map((x) => x[1])], [3, false, ['График: активность торгов (Binance) не пришла за 3 с — список без неё']]);
			release(json(fx.binance.ticker24hMini));
			await settle();
			const t1 = ask(/ticker\/24hr/);
			expectEqual(`${where}: долгая активность — дошла и в кеше`, [acts(await list('binance')).BTCUSDT?.trades, ask(/ticker\/24hr/) - t1, timers.pending().length], [bt.BTCUSDT.count, 0, 0]);
			delete over.binance;
		} finally {
			timers.restore();
			Date.now = realNow;
		}
	}


	// ── 9.8 «Фонды и паи» Мосбиржи: TQBR по типу бумаги, TQTF про запас ─────────────────────────
	{
		const tqbr = fx.moex.securitiesTQBRTypes;
		const md = (secid) => {
			const b = tqbr.marketdata;
			const r = b.data.find((x) => x[0] === secid);
			return Object.fromEntries(b.columns.map((c, i) => [c, r[i]]));
		};
		let tqtf = () => json(fx.moex.securitiesTQTF);
		const net = makeEnv((url) => {
			const m = /\/engines\/stock\/markets\/shares\/boards\/(TQBR|TQTF)\/securities\.json\?iss\.meta=off&iss\.only=securities,marketdata&securities\.columns=[A-Z_,]*SECTYPE[A-Z_,]*&/.exec(url);
			if (m?.[1] === 'TQBR') return json(tqbr);
			if (m?.[1] === 'TQTF') return tqtf();
			if (/\/candles\.json\?/.test(url)) return json({ candles: { columns: ['open', 'close', 'high', 'low', 'value', 'volume', 'begin', 'end'], data: [] } });
			return null;
		});
		const { env, calls, logs } = net;
		const symbols = (list) => list.map((x) => x.symbol);
		const shares = await chart.listInstruments('moex', 'shares', env);
		expectEqual(`${where}: «Акции» — акции, привилегированные и ГДР, без фондов`, symbols(shares), ['OKEY', 'SBER', 'SBERP']);
		const before = calls.length;
		const funds = await chart.listInstruments('moex', 'etf', env);
		expectEqual(`${where}: «Фонды и паи» — из TQBR по типу: БПИФ (J), ОПИФ (9), ЗПИФ (B), ИПИФ (A)`, symbols(funds), ['LQDT', 'RU000A0HGNG6', 'RU000A0JRHC0', 'RU000A0ZZCD8', 'TMOS']);
		expectEqual(`${where}: «Фонды и паи» — запросы: TQBR и запасной TQTF (пуст вживую)`, calls.slice(before).map((u) => /boards\/([A-Z]+)\//.exec(u)?.[1]), ['TQBR', 'TQTF']);
		const tmos = funds.find((x) => x.symbol === 'TMOS');
		const mskAt = (text) => Date.parse(text.replace(' ', 'T') + '+03:00');
		expectEqual(`${where}: фонд — название, шаг и активность как у акций`, tmos, { symbol: 'TMOS', title: 'TMOS ETF', tick: 0.01, activity: { trades: md('TMOS').NUMTRADES, turnover: md('TMOS').VALTODAY_RUR, currency: 'RUB', at: mskAt(md('TMOS').SYSTIME) } });
		expectEqual(`${where}: фонд без сделок сегодня — trades 0`, funds.find((x) => x.symbol === 'RU000A0ZZCD8').activity.trades, 0);
		// TQTF снова торгует — его бумаги в списке, повтор из TQBR — один раз.
		tqtf = () => json({ securities: { columns: ['SECID', 'SHORTNAME', 'STATUS', 'DECIMALS', 'SECTYPE'], data: [['TQTF1', 'Фонд TQTF', 'A', 2, 'J'], ['TMOS', 'TMOS ETF (TQTF)', 'A', 2, 'J'], ['OLD1', 'Старый', 'N', 2, 'J']] }, marketdata: { columns: ['SECID', 'NUMTRADES'], data: [['TQTF1', 5], ['TMOS', 1]] } });
		const both = await chart.listInstruments('moex', 'etf', env);
		expectEqual(`${where}: TQTF торгует — его фонды в списке, повтор — из TQBR`, [symbols(both), both.find((x) => x.symbol === 'TMOS').title, both.find((x) => x.symbol === 'TMOS').activity.trades, both.find((x) => x.symbol === 'TQTF1').activity], [['LQDT', 'RU000A0HGNG6', 'RU000A0JRHC0', 'RU000A0ZZCD8', 'TMOS', 'TQTF1'], 'TMOS ETF', md('TMOS').NUMTRADES, { trades: 5, at: both.find((x) => x.symbol === 'TQTF1').activity.at }]);
		// TQTF не ответил — фонды из TQBR, предупреждение; TQBR не ответил — ошибка, как раньше.
		tqtf = () => json('', 0);
		const logged = logs.length;
		const onlyTqbr = await chart.listInstruments('moex', 'etf', env);
		expectEqual(`${where}: TQTF не ответил — фонды из TQBR, с предупреждением`, [symbols(onlyTqbr).length, onlyTqbr.every((x) => x.activity), logs.slice(logged).map(([lv, x]) => [lv, x.startsWith('График: Мосбиржа, режим TQTF не ответил — «Фонды и паи» без него')])], [5, true, [['warn', true]]]);
		tqtf = () => json({ securities: { columns: ['SECID', 'SHORTNAME', 'STATUS', 'SECTYPE'], data: [] }, marketdata: { columns: 'кривой' } });
		expectEqual(`${where}: у TQTF кривая marketdata — активность TQBR остаётся`, (await chart.listInstruments('moex', 'etf', env)).every((x) => x.activity), true);
		const offline = makeEnv(() => json('', 0)).env;
		expectEqual(`${where}: TQBR не ответил — ошибка, как раньше`, (await errorOf(chart.listInstruments('moex', 'etf', offline)))?.message, 'Мосбиржа: нет связи');
		// Свечи фонда — без режима (основной режим бумаги); акции — с TQBR, как раньше.
		const H = { group: 'etf', symbol: 'TMOS', interval: '1h', source: 'moex' };
		await chart.loadCandles(H, F, F + HOUR, env);
		await chart.loadCandles({ ...H, group: 'shares', symbol: 'SBER' }, F, F + HOUR, env);
		const candleUrls = calls.filter((u) => u.includes('/candles.json?')).map((u) => u.replace(/\?.*/, ''));
		expectEqual(`${where}: свечи фонда — без режима, акции — с TQBR`, candleUrls.slice(-2), ['https://iss.moex.com/iss/engines/stock/markets/shares/securities/TMOS/candles.json', 'https://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities/SBER/candles.json']);
	}


	// ── 9.9 Восковые свечи ────────────────────────────────────────────────────────────────────
	{
		const env = makeEnv(() => null).env;
		const W = { kind: 'wax', showVolume: false, showGrid: false, showLastPrice: false, showPriceScale: false, showTimeScale: false, showTitle: false, showCaption: false, showAxisLines: false };
		const T0 = Date.UTC(2026, 11, 1);
		// Растущая: верхняя тень 5, нижняя 5; падающая: верхняя 3, нижняя 8; без теней: h = c, l = o.
		const up = { t: T0, o: 100, h: 110, l: 95, c: 105, v: 1 };
		const down = { t: T0 + HOUR, o: 105, h: 108, l: 90, c: 98, v: 1 };
		const bare = { t: T0 + 2 * HOUR, o: 98, h: 101, l: 98, c: 101, v: 1 };
		const make = (candles, style = {}) => layer.create({ mode: 'interval', candles, duration: 30, style: { ...W, ...style } }, env);
		const count = (calls, name) => calls.filter((c) => c[0] === name).length;
		const at = async (candles, style, t = 31) => drawCalls(await make(candles, style), t);

		const three = await at([up, down, bare]);
		expectEqual(
			`${where}: воск — тела (дно, край, лунка), два пламени (капля — 4 кривые), уголёк без верхней тени`,
			[count(three, 'ellipse'), count(three, 'bezierCurveTo'), three.filter((c) => c[0] === '=globalCompositeOperation' && c[1] === 'lighter').length],
			[9, 8, 2],
		);
		// Цвет тела — цвет свечи, смешанный с воском раз на кадр: доля воска 0 — сам цвет, 100 — почти крем.
		const fills = (calls) => calls.filter((c) => c[0] === '=fillStyle').map((c) => c[1]);
		const pure = fills(await at([up, down], { waxTone: 0 }));
		expectEqual(`${where}: воск 0 — тела цвета роста и падения, пламя своего цвета`, ['rgba(38, 166, 154, 1)', 'rgba(239, 83, 80, 1)', '#ffb547'].map((col) => pure.includes(col)), [true, true, true]);
		expectEqual(`${where}: воск 100 — тело к кремовому (85 %)`, fills(await at([up], { waxTone: 100 })).includes('rgba(212, 220, 193, 1)'), true);
		// Именованный цвет не смешать — воск и тень кладутся поверх отдельными заливками.
		const named = await at([up], { upColor: 'olive', waxTone: 50 });
		const ni = named.findIndex((c) => c[0] === '=fillStyle' && c[1] === 'olive');
		expectEqual(`${where}: именованный цвет — воск поверх с долей`, named.slice(ni, ni + 4), [['=fillStyle', 'olive'], ['fill'], ['=globalAlpha', 0.425], ['=fillStyle', '#f3e6c8']]);
		const bareOn = await at([bare]);
		const bareOff = await at([bare], { drips: false });
		expectEqual(`${where}: воск без теней — ни пламени, ни ореола, ни потёков; только уголёк`, [count(bareOn, 'bezierCurveTo'), count(bareOn, 'arc'), bareOn.some((c) => c[1] === 'lighter'), JSON.stringify(bareOn) === JSON.stringify(bareOff)], [0, 1, false, true]);
		const upOn = await at([up]);
		const upOff = await at([up], { drips: false });
		expectEqual(`${where}: потёки — по нижней тени, выключаются`, [count(upOff, 'arc'), count(upOn, 'arc') >= 3, count(upOn, 'arc') % 2], [1, true, 1]);
		// Высота пламени — верхняя тень в пикселях шкалы: 5 к 3 (без дрожания).
		const still = await at([up, down], { flicker: 0, flameGlow: 0 });
		const flames = still.filter((c) => c[0] === 'scale').map((c) => c[2]);
		expectEqual(`${where}: пламя — высота по верхней тени (5 : 3)`, [flames.length, Math.abs(flames[0] / flames[1] - 5 / 3) < 0.01], [2, true]);
		const byCandle = await at([up, down], { flameColorBy: 'candle', flameColor: '#123456' });
		expectEqual(`${where}: пламя цвета свечи`, [byCandle.some((c) => c[1] === '#123456'), ['#26a69a', '#ef5350'].map((col) => fills(byCandle).includes(col))], [false, [true, true]]);
		const noGlow = await at([up, down], { flameGlow: 0 });
		expectEqual(`${where}: ореол 0 — без наложения lighter`, noGlow.some((c) => c[1] === 'lighter'), false);

		// Детерминизм ролика и дрожание по t.
		const inst = await make(week);
		const ts = [0, 3.3, 7.5, 15, 22.4, 30, 31, 32];
		const fwd = ts.map((x) => JSON.stringify(drawCalls(inst, x)));
		const back = [...ts].reverse().map((x) => JSON.stringify(drawCalls(inst, x))).reverse();
		expectEqual(`${where}: воск — тот же t дважды и обратный порядок — те же кадры`, [JSON.stringify(drawCalls(inst, 12.5)) === JSON.stringify(drawCalls(inst, 12.5)), fwd.every((x, i) => x === back[i])], [true, true]);
		const calm = await make(week, { flicker: 0 });
		expectEqual(`${where}: дрожание — после конца периода кадр меняется только пламенем`, [fwd[6] !== fwd[7], JSON.stringify(drawCalls(calm, 31)) === JSON.stringify(drawCalls(calm, 32))], [true, true]);
		// Градиенты — на кадр, не на свечу: 80 свечей — одна светотень, ядро и ореол.
		const frame80 = drawCalls(inst, 30);
		expectEqual(`${where}: воск — градиентов на кадр, а не на свечу`, [count(frame80, 'bezierCurveTo') >= 4 * 70, count(frame80, 'createLinearGradient'), count(frame80, 'createRadialGradient')], [true, 1, 2]);
		const twoColors = drawCalls(await make(week, { flameColorBy: 'candle' }), 30);
		expectEqual(`${where}: ореол цвета свечи — по градиенту на цвет`, count(twoColors, 'createRadialGradient'), 3);

		// Живой режим: пламя по frame.now; тот же now — тот же кадр.
		const timers = fakeTimers();
		try {
			const T2 = Math.floor(Date.now() / HOUR) * HOUR;
			const recent = market(T2 - 2 * HOUR, 3, HOUR);
			const open = async (style) => {
				const sockets = fakeSockets();
				return layer.create({ instrument: { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, style: { ...W, ...style } }, makeEnv(servers.binance(recent, HOUR), { live: true, openSocket: sockets.open }).env);
			};
			const N = 1_800_000_000_000;
			const live = await open({});
			const frameAtNow = (i, now) => JSON.stringify(drawCalls(i, 0, { now }));
			frameAtNow(live, N);
			const a = frameAtNow(live, N + 5000);
			expectEqual(`${where}: воск вживую — тот же now — тот же кадр, другой — пламя другое`, [a === frameAtNow(live, N + 5000), a !== frameAtNow(live, N + 5300)], [true, true]);
			const calmLive = await open({ flicker: 0 });
			frameAtNow(calmLive, N);
			expectEqual(`${where}: воск вживую без дрожания — кадр от now не зависит`, frameAtNow(calmLive, N + 5000) === frameAtNow(calmLive, N + 5300), true);
			live.dispose();
			calmLive.dispose();
		} finally {
			timers.restore();
		}

		// Поля — только для вида «Восковые свечи», в разделе «Вид»; встроенный стиль.
		const ids = ['waxTone', 'flameColorBy', 'flameColor', 'flameGlow', 'flicker', 'drips'];
		const fields = chart.styleFields.filter((f) => ids.includes(f.id));
		expectEqual(
			`${where}: поля воска — в «Виде», только при kind = wax`,
			[fields.map((f) => f.id), ids.every((id) => chart.styleGroups.find((g) => g.id === 'view').fields.includes(id)), fields.every((f) => JSON.stringify(f.showIf).includes('{"param":"kind","in":["wax"]}')), chart.styleFields.find((f) => f.id === 'kind').options.some((o) => o.value === 'wax')],
			[ids, true, true, true],
		);
		const wax = chart.presets.find((p) => p.id === 'wax');
		expectEqual(`${where}: встроенный стиль «Восковые свечи»`, [wax?.title.ru, wax?.style.kind, wax?.style.bgKind], ['Восковые свечи', 'wax', 'gradient']);
	}


	// ── 9.10 Сообщение вместо графика, окно активности, оценка оборота ─────────────────────────
	{
		const env = makeEnv(() => null).env;
		const fontPx = (calls, text) => {
			const i = calls.findIndex((c) => c[0] === 'fillText' && c[1] === text);
			const font = calls.slice(0, i).filter((c) => c[0] === '=font').at(-1)?.[1] ?? '';
			return Number(/([\d.]+)px/.exec(font)?.[1]);
		};
		const empty = await layer.create({}, env);
		const small = drawCalls(empty, 0);
		// Область графика целиком — цена и объём.
		const priceEl = empty.elements().find((e) => e.id === 'chart');
		const volEl = empty.elements().find((e) => e.id === 'volume');
		const plot = { x: priceEl.x, y: priceEl.y, w: priceEl.w, h: volEl.y + volEl.h - priceEl.y };
		const big = drawCalls(empty, 0, { width: 1920, height: 1080 });
		expectEqual(`${where}: сообщение — 3,5 % высоты кадра (720 → 25,2; 1080 → 37,8)`, [fontPx(small, 'нет данных'), fontPx(big, 'нет данных')], [25.2, 37.8]);
		const tiny = drawCalls(empty, 0, { width: 320, height: 180 });
		expectEqual(`${where}: сообщение — не меньше подписей шкал ×1,4`, fontPx(tiny, 'нет данных'), 16.8);
		const msg = small.find((c) => c[0] === 'fillText' && c[1] === 'нет данных');
		expectEqual(`${where}: сообщение — по центру области графика (цена и объём)`, [msg[2], msg[3]], [r3(plot.x + plot.w / 2), r3(plot.y + plot.h / 2)]);
		// Длинное — по словам в несколько строк (не шире 80 % области), строки по центру; больше 4 — «…».
		const long = 'Мосбиржа: нет связи (ответ не пришёл за 30 секунд, проверьте сеть и попробуйте ещё раз позже, когда биржа снова начнёт отвечать на запросы)';
		const errEnv = makeEnv(() => json('', 0), { live: true }).env;
		const timers = fakeTimers();
		try {
			const dark = await layer.create({ instrument: { source: 'moex', group: 'shares', symbol: 'SBER', interval: '1h' }, mode: 'live' }, errEnv);
			const errLines = texts(drawCalls(dark, 0));
			expectEqual(`${where}: ошибка источника — крупно, одной строкой, если влезает`, [errLines.includes('Мосбиржа: нет связи'), fontPx(drawCalls(dark, 0), 'Мосбиржа: нет связи')], [true, 25.2]);
			dark.dispose();
		} finally {
			timers.restore();
		}
		const narrow = drawCalls(empty, 0, { width: 400, height: 720 });
		expectEqual(`${where}: короткое сообщение в узком кадре — не дробится`, texts(narrow), ['нет данных']);
		// Перенос: тот же кадр с длинным текстом ошибки (ролик без связи отказывает в create — берём живой слой).
		const errNet = makeEnv(() => json({ message: long }, 500), { live: true });
		const timers2 = fakeTimers();
		try {
			const inst = await layer.create({ instrument: { source: 'okx', group: 'spot', symbol: 'BTC-USDT', interval: '1h' }, mode: 'live' }, errNet.env);
			const calls = drawCalls(inst, 0, { width: 800, height: 720 });
			const lines = calls.filter((c) => c[0] === 'fillText' && c[1] !== 'нет данных' && !/^\d/.test(c[1]) && c[1] !== 'BTC / USDT' && !c[1].includes('·'));
			const widthOk = lines.every((c) => c[1].length * 7 <= 0.8 * 800 || !c[1].includes(' '));
			const xs = new Set(lines.map((c) => c[2]));
			const ys = lines.map((c) => c[3]);
			expectEqual(
				`${where}: длинная ошибка — несколько строк, по центру, ровный шаг, не больше 4, конец — «…»`,
				[lines.length > 1 && lines.length <= 4, widthOk, xs.size, ys.every((y, i) => i === 0 || r3(y - ys[i - 1]) === r3(ys[1] - ys[0])), lines.map((c) => c[1]).join(' ').startsWith('OKX: сбой на стороне источника (500)'), lines.at(-1)[1].endsWith('…') || lines.map((c) => c[1]).join(' ').endsWith('запросы)')],
				[true, true, 1, true, true, true],
			);
			inst.dispose();
		} finally {
			timers2.restore();
		}

		// Окно активности — по `roundTheClock` источника.
		expectEqual(`${where}: источники — roundTheClock (крипта — да, Мосбиржа — нет)`, Object.fromEntries(chart.sources.map((x) => [x.id, x.roundTheClock])), { binance: true, coinbase: true, bybit: true, okx: true, moex: false });
	}


	// ── 9.11 Способы показа объёма ──────────────────────────────────────────────────────────────
	{
		const env = makeEnv(() => null).env;
		const { normalizeStyle, defaultStyle, presets } = chart;
		// Без шкал, подписей, сетки и последней цены — в кадре фон, ряд и объём.
		const quiet = { showGrid: false, showLastPrice: false, showPriceScale: false, showTimeScale: false, showTitle: false, showCaption: false, showAxisLines: false, showVolume: true, volumeIntensity: 60 };
		const make = (style) => layer.create({ mode: 'interval', candles: week, duration: 30, style: { ...quiet, ...style } }, env);
		const count = (calls, name) => calls.filter((c) => c[0] === name).length;
		// Вызовы объёма — между clip полосы объёма и её restore.
		const volumeCalls = (calls, band) => {
			const i = calls.findIndex((c, k) => c[0] === 'rect' && r3(c[1]) === r3(band.x) && r3(c[2]) === r3(band.y) && calls[k + 1]?.[0] === 'clip');
			if (i < 0) return null;
			let depth = 0;
			for (let k = i - 2; k < calls.length; k++) {
				if (calls[k][0] === 'save') depth++;
				if (calls[k][0] === 'restore' && --depth === 0) return calls.slice(i + 2, k);
			}
			return null;
		};
		const frameOf = async (style, t = 30) => {
			const inst = await make(style);
			const calls = drawCalls(inst, t);
			const band = inst.elements().find((e) => e.id === 'volume');
			return { inst, calls, band, vol: volumeCalls(calls, band) };
		};
		const n = 80;
		const ups = week.slice(20).filter((c) => c.c >= c.o).length;

		const bars = await frameOf({ kind: 'candles', volumeKind: 'bars' });
		expectEqual(`${where}: объём «столбики» — столбик на свечу, в полосе`, [count(bars.vol, 'fillRect'), bars.vol.filter((c) => c[0] === 'fillRect').every((c) => c[2] >= r3(bars.band.y) - 0.001 && r3(c[2] + c[4]) <= r3(bars.band.y + bars.band.h) + 0.001)], [n, true]);
		const area = await frameOf({ kind: 'candles', volumeKind: 'area' });
		expectEqual(
			`${where}: объём «волна» — гладкая кривая (заливка и линия), градиент цветов свечей на кадр`,
			[count(area.vol, 'bezierCurveTo'), count(area.vol, 'createLinearGradient'), count(area.vol, 'addColorStop'), area.vol.filter((c) => c[0] === 'addColorStop' && c[2] === '#26a69a').length, count(area.vol, 'fill'), count(area.vol, 'stroke')],
			[2 * (n - 1), 1, n, ups, 1, 1],
		);
		const yMax = r3(area.band.y + area.band.h);
		expectEqual(`${where}: волна не уходит ниже дна полосы`, area.vol.filter((c) => c[0] === 'bezierCurveTo').every((c) => c[2] <= yMax + 0.001 && c[4] <= yMax + 0.001 && c[6] <= yMax + 0.001), true);
		const bubbles = await frameOf({ kind: 'candles', volumeKind: 'bubbles' });
		const radii = bubbles.vol.filter((c) => c[0] === 'arc').map((c) => c[3]);
		expectEqual(
			`${where}: объём «пузыри» — круг на свечу, площадь ∝ объёму, по цвету — заливка и край`,
			[radii.length, count(bubbles.vol, 'fill'), count(bubbles.vol, 'stroke'), r3(Math.max(...radii)) <= r3(bubbles.band.h / 2)],
			[n, 2, 2, true],
		);
		// Объёмы week — 10…16: площадь круга ∝ объёму → (r / rMax)² = v / vMax.
		const vis = week.slice(20);
		const vMax = Math.max(...vis.map((c) => c.v));
		const rMax = Math.max(...radii);
		const order = [...vis.filter((c) => c.c >= c.o), ...vis.filter((c) => c.c < c.o)];
		expectEqual(`${where}: пузыри — радиус ∝ √объёма`, order.every((c, k) => Math.abs((radii[k] / rMax) ** 2 - c.v / vMax) < 0.01), true);
		const heat = await frameOf({ kind: 'candles', volumeKind: 'heat' });
		const cells = heat.vol.filter((c) => c[0] === 'fillRect');
		const alphas = heat.vol.filter((c) => c[0] === '=globalAlpha' && c[1] !== 1).map((c) => c[1]);
		expectEqual(
			`${where}: объём «тепловая полоса» — клетка на свечу на всю полосу, яркость ∝ объёму`,
			[cells.length, cells.every((c) => r3(c[2]) === r3(heat.band.y) && r3(c[4]) === r3(heat.band.h)), Math.max(...alphas), alphas.every((a) => a > 0 && a <= 0.6)],
			[n, true, 0.6, true],
		);
		// 9.12: восковые сталагмиты — колонна на свечу (вершина — эллипс, бусина — круг), светотень одним градиентом.
		const stal = await frameOf({ kind: 'candles', volumeKind: 'stalagmites' });
		const tops = stal.vol.filter((c) => c[0] === 'arc').map((c) => c[2]);
		const heights = vis.map((c) => (c.v / vMax) * stal.band.h);
		expectEqual(
			`${where}: объём «сталагмиты» — колонна на свечу, вершина и бусина, кольца, градиент на кадр`,
			[count(stal.vol, 'ellipse'), tops.length, count(stal.vol, 'createLinearGradient'), count(stal.vol, 'fillRect') >= n && count(stal.vol, 'fillRect') <= 2 * n, stal.vol.some((c) => c[0] === '=fillStyle' && /^rgba\(/.test(c[1]))],
			[n, n, 1, true, true],
		);
		// Высота ∝ объёму: бусина стоит у вершины — чем больше объём, тем выше (меньше y).
		const bottomY = stal.band.y + stal.band.h;
		expectEqual(`${where}: сталагмиты — высота ∝ объёму`, tops.every((y, k) => Math.abs(bottomY - y - heights[k]) < heights[k] * 0.2 + 2), true);
		const s2 = await frameOf({ kind: 'candles', volumeKind: 'stalagmites', waxTone: 0 });
		expectEqual(`${where}: сталагмиты — цвет тела восковой свечи (воск 0 — цвета свечей)`, ['rgba(38, 166, 154, 1)', 'rgba(239, 83, 80, 1)'].map((col) => s2.vol.some((c) => c[0] === '=fillStyle' && c[1] === col)), [true, true]);

		// auto: по виду графика.
		const same = (a, b) => JSON.stringify(a.vol) === JSON.stringify(b.vol);
		const autoWax = await frameOf({ kind: 'wax', volumeKind: 'auto' });
		const autoLine = await frameOf({ kind: 'line', volumeKind: 'auto' });
		const autoArea = await frameOf({ kind: 'area', volumeKind: 'auto' });
		const autoBars = await frameOf({ kind: 'ohlc', volumeKind: 'auto' });
		const wantWax = await frameOf({ kind: 'wax', volumeKind: 'stalagmites' });
		const wantLine = await frameOf({ kind: 'line', volumeKind: 'area' });
		const wantArea = await frameOf({ kind: 'area', volumeKind: 'area' });
		const wantBars = await frameOf({ kind: 'ohlc', volumeKind: 'bars' });
		expectEqual(`${where}: объём «сами» — воск → сталагмиты, линия и область → волна, остальное → столбики`, [same(autoWax, wantWax), same(autoLine, wantLine), same(autoArea, wantArea), same(autoBars, wantBars)], [true, true, true, true]);

		// Полоса объёма — та же при любом способе; кадр повторяется.
		const kinds = ['bars', 'area', 'bubbles', 'heat', 'stalagmites'];
		const frames = [];
		for (const volumeKind of kinds) frames.push(await frameOf({ kind: 'candles', volumeKind }));
		// Полоса объёма одна и та же у всех способов, кроме тепловой: у неё своя высота (9.15, `heatHeight`).
		expectEqual(`${where}: объём — элемент «volume» один и тот же у всех способов, кроме тепловой полосы`, frames.filter((_, k) => kinds[k] !== 'heat').every((f) => JSON.stringify(f.band) === JSON.stringify(frames[0].band)), true);
		const ts = [0, 7.5, 15, 22.4, 30];
		const repeatable = [];
		for (const f of frames) {
			const fwd = ts.map((x) => JSON.stringify(drawCalls(f.inst, x)));
			const back = [...ts].reverse().map((x) => JSON.stringify(drawCalls(f.inst, x))).reverse();
			repeatable.push(fwd.every((x, i) => x === back[i]) && JSON.stringify(drawCalls(f.inst, 12.5)) === JSON.stringify(drawCalls(f.inst, 12.5)));
		}
		expectEqual(`${where}: объём — один t дважды и обратный порядок — те же кадры (все способы)`, repeatable, kinds.map(() => true));
		const zero = await frameOf({ kind: 'candles', volumeKind: 'bubbles', volumeIntensity: 0 });
		expectEqual(`${where}: насыщенность 0 — объём не рисуется`, zero.vol, null);

		// Перевод: умолчание — «сами»; сохранённый стиль без поля — столбики; встроенные — «сами».
		expectEqual(
			`${where}: volumeKind — новый «сами», старый без поля — столбики, заданный — как есть`,
			[defaultStyle.volumeKind, normalizeStyle({}).volumeKind, normalizeStyle({ kind: 'line', upColor: '#00ff00' }).volumeKind, normalizeStyle({ showPriceAxis: true, bgImage: null }).volumeKind, normalizeStyle({ volumeKind: 'heat' }).volumeKind, normalizeStyle({ volumeKind: 'pie' }).volumeKind],
			['auto', 'auto', 'bars', 'bars', 'heat', 'auto'],
		);
		expectEqual(`${where}: встроенные стили — объём «сами» (воск → сталагмиты)`, presets.map((p) => p.style.volumeKind), presets.map(() => 'auto'));
		expectEqual(`${where}: старый стиль с «лужицами» — сталагмиты`, [normalizeStyle({ volumeKind: 'puddles' }).volumeKind, normalizeStyle({ showPriceAxis: true, volumeKind: 'puddles' }).volumeKind], ['stalagmites', 'stalagmites']);
		const oldFrame = drawCalls(await layer.create({ mode: 'interval', candles: week, duration: 30, style: { kind: 'line', showVolume: true } }, env), 30);
		const barsFrame = drawCalls(await layer.create({ mode: 'interval', candles: week, duration: 30, style: { kind: 'line', showVolume: true, volumeKind: 'bars' } }, env), 30);
		expectEqual(`${where}: старый стиль линии без поля — столбики, как раньше`, JSON.stringify(oldFrame) === JSON.stringify(barsFrame), true);
	}


	// ── 9.13–9.15 Горы и комета; «Неон» убран ───────────────────────────────────────────────────
	{
		const env = makeEnv(() => null).env;
		const bare = { showGrid: false, showLastPrice: false, showPriceScale: false, showTimeScale: false, showTitle: false, showCaption: false, showAxisLines: false, showVolume: false };
		const make = (style, extra = {}) => layer.create({ mode: 'interval', candles: week, duration: 30, ...extra, style: { ...bare, ...style } }, env);
		const count = (calls, name) => calls.filter((c) => c[0] === name).length;
		const n = 80;
		const repeatable = (inst) => {
			const ts = [0, 7.5, 15, 22.4, 29.9, 30];
			const fwd = ts.map((x) => JSON.stringify(drawCalls(inst, x)));
			const back = [...ts].reverse().map((x) => JSON.stringify(drawCalls(inst, x))).reverse();
			return fwd.every((x, i) => x === back[i]) && JSON.stringify(drawCalls(inst, 12.5)) === JSON.stringify(drawCalls(inst, 12.5));
		};

		// «Горы» по умолчанию: главный хребет (заливка растворяется), туман, снег на высшей вершине, линия
		// гребня, линия земли, подпись «макс», альпинист; дальних хребтов нет.
		const mountains = await make({ kind: 'mountains' });
		const m = drawCalls(mountains, 30);
		const fills = m.filter((c) => c[0] === '=fillStyle').map((c) => c[1]);
		expectEqual(
			`${where}: горы — хребет и туман (2 градиента), снег, альпинист, дальних хребтов по умолчанию нет`,
			[count(m, 'createLinearGradient'), fills.includes('#f4f7fb'), count(m, 'rotate'), fills.includes('#151821'), chart.defaultStyle.ridges, m.filter((c) => c[0] === 'fill').length],
			[2, true, 1, true, '0', 4],
		);
		// Заливка растворяется: камень → тень полупрозрачно у самой низкой точки → прозрачно у низа.
		const g0 = m.findIndex((c) => c[0] === 'createLinearGradient');
		const stops = m.slice(g0 + 1, g0 + 4).map((c) => c[2]);
		expectEqual(`${where}: горы — под самой низкой точкой ничего непрозрачного (последний цвет — прозрачный)`, [stops[0], stops[1], stops[2]], ['#5b6478', 'rgba(28, 32, 48, 0.55)', 'rgba(28, 32, 48, 0)']);
		// Линия гребня — цена: светлая, 2,5 точки, поверх заливки; точка на свечу.
		const ridgeAt = m.findIndex((c, k) => c[0] === 'stroke' && m.slice(0, k).filter((x) => x[0] === '=lineWidth').at(-1)?.[1] === 2.5);
		const crest = m.slice(0, ridgeAt).map((c, k) => [c, k]).filter(([c]) => c[0] === 'beginPath').at(-1)[1];
		const fillAt = m.findIndex((c) => c[0] === 'fill');
		// Гребень идёт вверх там, где закрытие растёт, и вниз — где падает (y холста растёт вниз).
		const crestYs = [m[crest + 1][2], ...m.slice(crest, ridgeAt).filter((c) => c[0] === 'lineTo').map((c) => c[2])];
		const closes = week.slice(20).map((c) => c.c);
		const crestFollowsCloses = crestYs.length === closes.length && closes.slice(1).every((c, i) => Math.sign(crestYs[i + 1] - crestYs[i]) === -Math.sign(c - closes[i]));
		expectEqual(
			`${where}: горы — линия гребня поверх заливки, светлая, 2,5 точки, по закрытиям`,
			[ridgeAt > fillAt, m.slice(0, ridgeAt).filter((c) => c[0] === '=strokeStyle').at(-1)?.[1], m.slice(crest, ridgeAt).filter((c) => c[0] === 'lineTo').length, crestFollowsCloses],
			[true, '#f4f6fb', n - 1, true],
		);
		// Линия земли — низ области цены, тонкая.
		const price = mountains.elements().find((e) => e.id === 'chart');
		const ground = m.filter((c, k) => c[0] === 'moveTo' && r3(c[1]) === r3(price.x) && Math.abs(c[2] - (price.y + price.h)) < 1.5 && m[k + 1][0] === 'lineTo' && r3(m[k + 1][1]) === r3(price.x + price.w) && m[k + 1][2] === c[2]);
		expectEqual(`${where}: горы — тонкая линия земли внизу области`, ground.length, 1);
		// Снег и «макс» — только на самой высокой вершине (максимум закрытий окна).
		const vis = week.slice(20);
		const maxClose = Math.max(...vis.map((c) => c.c));
		const label = texts(m).filter((x) => x.startsWith('макс '));
		expectEqual(`${where}: горы — подпись «макс» с ценой вершины (знаки шкал)`, [label.length, label[0]?.replace(/\s/g, ' '), m.some((c) => c[0] === 'strokeText' && c[1] === label[0])], [1, `макс ${maxClose.toFixed(1).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`, true]);
		const en = texts(drawCalls(await make({ kind: 'mountains', lang: 'en' }), 30)).filter((x) => x.startsWith('high '));
		expectEqual(`${where}: горы — по-английски «high»`, en.length, 1);
		const noSnow = drawCalls(await make({ kind: 'mountains', snow: false }), 30);
		expectEqual(`${where}: горы без снега — ни шапки, ни подписи`, [noSnow.some((c) => c[0] === '=fillStyle' && c[1] === '#f4f7fb'), texts(noSnow).some((x) => x.startsWith('макс'))], [false, false]);
		const flat = drawCalls(await make({ kind: 'mountains', ridges: '0', snow: false, fog: 0, climber: false }), 30);
		expectEqual(`${where}: горы без снега, тумана и альпиниста — одна заливка, гребень и земля`, [count(flat, 'createLinearGradient'), count(flat, 'clip'), count(flat, 'rotate'), count(flat, 'fill'), count(flat, 'stroke')], [1, 2, 0, 1, 2]);
		// Контур заливки: левый край, точка на свечу, правый край и низ; гребень — точка на свечу; земля — одна.
		expectEqual(`${where}: горы — заливка и гребень по закрытиям`, count(flat, 'lineTo'), n + 3 + (n - 1) + 1);
		// Дальние хребты — только заливки (две на хребет: мягкий край), без обводки; всегда ниже гребня.
		const far = drawCalls(await make({ kind: 'mountains', ridges: '2', snow: false, fog: 0, climber: false }), 30);
		expectEqual(`${where}: горы — дальние хребты: заливки без обводки`, [count(far, 'fill'), count(far, 'stroke')], [5, 2]);
		const farFill = far.findIndex((c) => c[0] === 'fill');
		const farTops = far.slice(0, farFill).filter((c) => c[0] === 'lineTo').slice(1, 1 + n).map((c) => c[2]);
		const mainTops = flat.filter((c) => c[0] === 'lineTo').slice(1, 1 + n).map((c) => c[2]);
		expectEqual(`${where}: горы — дальний хребет везде ниже гребня`, farTops.every((y, i) => y >= mainTops[i] - 3.001), true);
		// Размер альпиниста: от ног (точка опоры не двигается), голова и флажок — пропорционально; у правого
		// края крупный сдвигается влево по гребню и не заходит на шкалу цены.
		const climberOf = async (size, extra = {}, t = 30) => {
			const inst = await make({ kind: 'mountains', snow: false, climberSize: size, ...extra });
			const calls = drawCalls(inst, t);
			const rot = calls.findIndex((c) => c[0] === 'rotate');
			const at = calls.slice(0, rot).filter((c) => c[0] === 'translate').at(-1);
			const head = calls.slice(rot).find((c) => c[0] === 'arc');
			const flagTip = calls.slice(rot).filter((c) => c[0] === 'lineTo').at(-2);
			const restoreBefore = calls.slice(0, rot).map((c) => c[0]).lastIndexOf('restore') > calls.slice(0, rot).map((c) => c[0]).lastIndexOf('clip');
			return { at: [at[1], at[2]], r: head[3], flagX: flagTip[1], price: inst.elements().find((e) => e.id === 'chart'), restoreBefore };
		};
		// t = 5: окно ещё не заполнено — последняя точка посреди области, далеко от края.
		const c100 = await climberOf(100, {}, 5);
		const c200 = await climberOf(200, {}, 5);
		const edge100 = await climberOf(100, { padRight: 0, showPriceScale: true });
		const c400 = await climberOf(400, { padRight: 0, showPriceScale: true });
		expectEqual(
			`${where}: альпинист 200 % — вдвое крупнее, ноги на той же точке; рисуется вне обрезки области цены`,
			[r3(c200.r / c100.r), JSON.stringify(c200.at) === JSON.stringify(c100.at), c100.restoreBefore],
			[2, true, true],
		);
		const c400price = c400.price;
		expectEqual(
			`${where}: альпинист 400 % у правого края — сдвинут влево, флажок не заходит на шкалу цены`,
			[c400.at[0] < edge100.at[0], c400.at[0] + c400.flagX <= c400price.x + c400price.w + 0.001],
			[true, true],
		);
		const sizeField = chart.styleFields.find((f) => f.id === 'climberSize');
		// С add-chart-3d 4а.3 «Вид графика» виден и в 3D, поэтому поля видов без объёмной версии (горы — до 4а.4) — только плоский вид (`kindFlat`).
		expectEqual(`${where}: поле «Размер альпиниста» — 50–400 %, 100 по умолчанию, только в плоском виде у гор с альпинистом`, [sizeField.min, sizeField.max, sizeField.default, JSON.stringify(sizeField.showIf)], [50, 400, 100, JSON.stringify({ all: [{ all: [{ param: 'view', in: ['2d'] }, { param: 'kind', in: ['mountains'] }] }, { param: 'climber', in: [true] }] })]);
		const walk = (t) => drawCalls(mountains, t).filter((c) => c[0] === 'lineTo').slice(-8);
		expectEqual(`${where}: альпинист шагает — ноги в разных кадрах разные, кадр повторяется`, [JSON.stringify(walk(31)) !== JSON.stringify(walk(31.1)), repeatable(mountains)], [true, true]);

		// «Комета»: хвост кусками (градиент на кадр), искры за головой, голова — радиальный градиент.
		const comet = await make({ kind: 'comet' });
		const cc = drawCalls(comet, 30);
		expectEqual(
			`${where}: комета — хвост 4 куска × 2 слоя, голова, 12 искр (50 %)`,
			[count(cc, 'stroke'), count(cc, 'createLinearGradient'), count(cc, 'createRadialGradient'), count(cc, 'arc')],
			[8, 1, 1, 13],
		);
		const short = drawCalls(await make({ kind: 'comet', tailLength: 10, particles: 0 }), 30);
		expectEqual(`${where}: комета — короткий хвост (10 % окна), без искр`, [count(short, 'lineTo') < 12, count(short, 'arc')], [true, 1]);
		const head = (t) => JSON.stringify(drawCalls(comet, t).filter((c) => c[0] === 'arc'));
		expectEqual(`${where}: комета — искры летят со временем, кадр повторяется`, [head(31) !== head(31.2), repeatable(comet)], [true, true]);

		// Живой режим: тот же now — тот же кадр; другой — другой.
		const timers = fakeTimers();
		try {
			const T2 = Math.floor(Date.now() / HOUR) * HOUR;
			const recent = market(T2 - 2 * HOUR, 3, HOUR);
			const open = async (style) => {
				const sockets = fakeSockets();
				const inst = await layer.create({ instrument: { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1h' }, style: { ...bare, ...style } }, makeEnv(servers.binance(recent, HOUR), { live: true, openSocket: sockets.open }).env);
				sockets.list[0].onopen();
				return { inst, ws: sockets.list[0] };
			};
			const N = 1_800_000_000_000;
			const live = async (kind) => {
				const { inst } = await open({ kind });
				const f = (now) => JSON.stringify(drawCalls(inst, 0, { now }));
				f(N);
				const same = f(N + 5000) === f(N + 5000);
				const moves = f(N + 5000) !== f(N + 5300);
				inst.dispose();
				return [same, moves];
			};
			expectEqual(`${where}: вживую — горы и комета: тот же now — тот же кадр, другой — движение`, [await live('mountains'), await live('comet')], [[true, true], [true, true]]);
		} finally {
			timers.restore();
		}

		// Поля — только для своего вида, в «Виде»; встроенные стили; элементы кадра — те же.
		const own = {
			mountains: ['mountainColor', 'mountainShade', 'ridgeLineColorBy', 'ridgeLineColor', 'ridgeLineWidth', 'ridges', 'snow', 'snowColor', 'fog', 'fogColor', 'climber', 'climberColor', 'climberSize'],
			comet: ['cometColorBy', 'cometColor', 'tailLength', 'particles'],
		};
		const view = chart.styleGroups.find((g) => g.id === 'view').fields;
		const fieldOk = Object.entries(own).map(([kind, ids]) => ids.every((id) => view.includes(id) && JSON.stringify(chart.styleFields.find((f) => f.id === id).showIf).includes(`{"param":"kind","in":["${kind}"]}`)));
		expectEqual(`${where}: поля гор и кометы — в «Виде», только для своего вида`, fieldOk, [true, true]);
		const byId = Object.fromEntries(chart.presets.map((p) => [p.id, p]));
		expectEqual(
			`${where}: встроенные «Горы» (без дальних хребтов, линия гребня), «Комета»; «Неона» нет; прежний «neon» — «Синтвейв» со свечами`,
			[byId.mountains?.style.kind, byId.mountains?.title.ru, byId.mountains?.style.ridges, byId.mountains?.style.ridgeLineWidth, 'neonTube' in byId, byId.comet?.style.kind, byId.neon?.title.ru, byId.neon?.style.kind],
			['mountains', 'Горы', '0', 2.5, false, 'comet', 'Синтвейв', 'candles'],
		);
		// Старый стиль с видом «Неон» — «Линия» цвета неона; чужие поля неона отброшены.
		const fromNeon = chart.normalizeStyle({ kind: 'neon', neonColor: '#00e5ff', glow: 70, sparks: true, reflection: true, lineWidth: 3 });
		expectEqual(
			`${where}: «Неон» → «Линия» цвета неона; без цвета — линия по умолчанию; вида «neon» в списке нет`,
			[fromNeon.kind, fromNeon.lineColor, fromNeon.lineWidth, ['glow', 'sparks', 'reflection', 'neonColor'].some((k) => k in fromNeon), chart.normalizeStyle({ kind: 'neon' }).lineColor, chart.styleFields.find((f) => f.id === 'kind').options.some((o) => o.value === 'neon')],
			['line', '#00e5ff', 3, false, chart.defaultStyle.lineColor, false],
		);
		// Тепловая полоса — своя высота: «Высота объёма» её не меняет, «Высота полосы» — меняет.
		const band = async (style) => {
			const inst = await layer.create({ mode: 'interval', candles: week, duration: 30, style: { showVolume: true, volumeKind: 'heat', ...style } }, env);
			drawCalls(inst, 30);
			const els = inst.elements();
			const chartEl = els.find((e) => e.id === 'chart');
			const vol = els.find((e) => e.id === 'volume');
			return { h: vol.h, plot: vol.y + vol.h - chartEl.y };
		};
		const b7 = await band({});
		const b7tall = await band({ volumeHeight: 45 });
		const b20 = await band({ heatHeight: 20 });
		expectEqual(
			`${where}: тепловая полоса — высота «Высота полосы» (7 % по умолчанию), «Высота объёма» не влияет`,
			[chart.defaultStyle.heatHeight, Math.abs(b7.h / b7.plot - 0.07) < 0.001, b7tall.h === b7.h, Math.abs(b20.h / b20.plot - 0.2) < 0.001],
			[7, true, true, true],
		);
		const hf = Object.fromEntries(chart.styleFields.map((f) => [f.id, f]));
		expectEqual(`${where}: «Высота объёма» скрыта у тепловой полосы, «Высота полосы» — только у неё`, [JSON.stringify(hf.volumeHeight.showIf).includes('"notIn":["heat"]'), JSON.stringify(hf.heatHeight.showIf).includes('{"param":"volumeKind","in":["heat"]}')], [true, true]);
		const elementsOf = async (kind) => {
			const inst = await layer.create({ mode: 'interval', candles: week, duration: 30, style: { kind } }, env);
			drawCalls(inst, 30);
			return JSON.stringify(inst.elements());
		};
		const base = await elementsOf('candles');
		expectEqual(`${where}: elements() — те же у гор и кометы`, [await elementsOf('mountains'), await elementsOf('comet')].every((x) => x === base), true);
	}
}
