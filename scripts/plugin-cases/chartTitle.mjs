// Заголовок графика «в строку» и «столбиком» (openspec/changes/add-chart-title-layout, задачи 2.4, 2.7).
// Без браузера и сети: ответы Binance — поддельные, холст записывает вызовы. Для фиксированного входа
// (BTC/USDT, 1m, 20 дек 2026, кадр 1920×1080) печатает каждую нарисованную строку заголовка по порядку —
// текст, шрифт, цвет и место:
//   (a) «В строку» — те же вызовы холста, что до изменения: эталон снят со сборки 305dee0 (чарт 0.1, до
//       раскладки) тем же входом и записан ниже (`ROW_BASELINE`);
//   (b) «Столбиком», живой режим: тик вверх и тик вниз — цвет цены следует за тиком;
//   (c) «Столбиком», ролик: два кадра, изменение за 24 ч — из часовой истории; два прогона (второй — кадры в
//       обратном порядке) дают ту же таблицу — часов в ролике нет;
//   (d) без данных 24 ч — строка изменения скрыта, причина в журнале: источник не отдал часовые свечи;
//       истории меньше суток (инструмент торгуется недавно);
//   (e) 3D-вид (встроенный «Den 3D») — заголовок тот же, что в плоском виде с тем же стилем;
//   (f) другие источники, живой режим: тикер 24 ч Bybit, OKX и Coinbase (ответы записаны 2026-12-22) даёт то же
//       число; Мосбиржа — без тикера: ролик, база «за день» от закрытия прошлого торгового дня, заглавные
//       по-русски.
// Запуск: `npm run plugins:check` (сверки, краткая сводка в заметках) или `node scripts/plugin-cases/chartTitle.mjs`
// (печать таблиц (a)–(e); код выхода 1 — расхождение).

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'chartTitle';
const HOUR = 3_600_000;
const MIN = 60_000;
const S = 1_000;
/** Начало периода: 20 дек 2026, 00:00 UTC. */
const F = Date.UTC(2026, 11, 20);
const DURATION = 30;
const FRAME = { width: 1920, height: 1080, pixelRatio: 1 };
const BTC = { source: 'binance', group: 'spot', symbol: 'BTCUSDT', interval: '1m', title: 'BTC / USDT', tick: 0.01 };

/** Минутные свечи периода: 60 штук, рост на 5 за свечу от 100 050 (каждая — растущая). */
const minutes = () =>
	Array.from({ length: 60 }, (_, i) => {
		const o = 100_050 + i * 5;
		const c = o + 5;
		return { t: F + i * MIN, o, c, h: c + 2, l: o - 2, v: 10 + i };
	});
/**
 * Часовая история: от `hoursBefore` часов до периода до часа после. Открытие свечи на F − 24 ч — 100 000:
 * от неё считается изменение за 24 ч. `hourly(3)` — истории только три часа (молодой рынок): свечи «сутки назад» нет.
 */
const hourly = (hoursBefore = 26) => {
	const out = [];
	for (let h = -hoursBefore; h <= 1; h++) {
		const o = h === -24 ? 100_000 : 100_000 + (h + 24) * 30;
		out.push({ t: F + h * HOUR, o, c: o + 10, h: o + 15, l: o - 5, v: 1_000 });
	}
	return out;
};
/**
 * Те же 60 минутных свечей — у текущего часа: живой режим спрашивает историю у часов хозяина (`Date.now`), цены
 * те же, поэтому строки заголовка от времени не зависят.
 */
const liveMinutes = () => {
	const now = Math.floor(Date.now() / HOUR) * HOUR;
	return minutes().map((c, i) => ({ ...c, t: now - (59 - i) * MIN }));
};

/** Цена пути формирования свечи `i` на доле `f` (`timeline.ts`: открытие → экстремумы → закрытие, тремя отрезками). */
function pathPrice(i, f) {
	const c = minutes()[i];
	const p = c.c >= c.o ? [c.o, c.l, c.h, c.c] : [c.o, c.h, c.l, c.c];
	const pos = Math.min(1, Math.max(0, f)) * 3;
	const seg = Math.min(2, Math.floor(pos));
	return p[seg] + (p[seg + 1] - p[seg]) * (pos - seg);
}
/** Цена в кадре ролика в момент `t`. */
const priceAt = (t) => {
	const k = (t / DURATION) * 60;
	return pathPrice(Math.min(59, Math.floor(k)), k - Math.floor(k));
};
const enPrice = (p) => p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Ответ Binance: минутные свечи истории живого режима (у текущего часа), часовые — по настройке, тикер 24 ч. */
function binance({ hourlyCandles = hourly(), hourlyStatus = 200, ticker = { openPrice: '100000.00000000', closeTime: F } } = {}) {
	const kline = (c) => [c.t, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), c.t + MIN - 1];
	return (url) => {
		const u = new URL(url);
		if (u.pathname.endsWith('/ticker/24hr')) return ticker ? { status: 200, body: ticker } : { status: 404, body: { msg: 'no ticker' } };
		if (!u.pathname.endsWith('/klines')) return { status: 404, body: { msg: 'нет такого адреса в подделке' } };
		const interval = u.searchParams.get('interval');
		if (interval === '1h') return hourlyStatus === 200 ? { status: 200, body: hourlyCandles.map(kline) } : { status: hourlyStatus, body: { msg: 'история недоступна' } };
		if (interval === '1m') return { status: 200, body: liveMinutes().map(kline) };
		return { status: 404, body: { msg: `интервал ${interval} не в подделке` } };
	};
}

/** Время по Москве строкой ISS («2026-12-21 10:00:00»). */
const msk = (t) => new Date(t + 3 * HOUR).toISOString().slice(0, 19).replace('T', ' ');
/** Понедельник 21 дек 2026, 10:00 Москвы — начало периода Мосбиржи. */
const MSK_DAY = Date.UTC(2026, 11, 21, 7, 0, 0);

/**
 * Ответы Bybit, OKX, Coinbase и Мосбиржи: та же минутная история живого режима (у текущего часа), тикер 24 ч с
 * открытием 100 000 (ответы записаны 2026-12-22); Мосбирже — часовые свечи: пятница 18 дек 10:00–19:00 и
 * понедельник 10:00 (закрытие пятницы 19:00 — 80,0000 — база «за день»).
 */
function otherSource(id) {
	const list = liveMinutes();
	const inWindow = (start, end) => list.filter((c) => c.t >= start && c.t < end).reverse();
	const bybit = (c) => [c.t, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), '0'];
	const okx = (c) => [String(c.t), String(c.o), String(c.h), String(c.l), String(c.c), String(c.v), '0', '0', '0', '1'];
	const coinbase = (c) => [Math.floor(c.t / S), String(c.l), String(c.h), String(c.o), String(c.c), String(c.v)];
	const ticker = {
		bybit: { retCode: 0, retMsg: 'OK', result: { category: 'spot', list: [{ symbol: 'BTCUSDT', lastPrice: '100350', prevPrice24h: '100000', price24hPcnt: '0.0035' }] }, time: F },
		okx: { code: '0', data: [{ instType: 'SPOT', instId: 'BTC-USDT', last: '100350', open24h: '100000', ts: String(F) }], msg: '' },
		coinbase: { open: '100000', high: '100400', low: '99900', last: '100350', volume: '11505.26', volume_30day: '576869.2' },
	};
	const moexHourly = () => {
		const friday = MSK_DAY - 3 * 24 * HOUR;
		const out = [];
		for (let h = 0; h <= 9; h++) {
			const o = 79.9 + h * 0.01;
			out.push({ t: friday + h * HOUR, o, c: h === 9 ? 80 : o + 0.005, h: o + 0.012, l: o - 0.003, v: 1_000 });
		}
		out.push({ t: MSK_DAY, o: 80.05, c: 80.1, h: 80.12, l: 80.04, v: 900 });
		return out;
	};
	return (url) => {
		const u = new URL(url);
		const q = u.searchParams;
		if (id === 'bybit') {
			if (u.pathname.endsWith('/tickers')) return { status: 200, body: ticker.bybit };
			return { status: 200, body: { retCode: 0, retMsg: 'OK', result: { category: 'spot', list: inWindow(Number(q.get('start')), Number(q.get('end')) + 1).map(bybit) } } };
		}
		if (id === 'okx') {
			if (u.pathname.endsWith('/ticker')) return { status: 200, body: ticker.okx };
			return { status: 200, body: { code: '0', data: inWindow(Number(q.get('before')) + 1, Number(q.get('after'))).map(okx), msg: '' } };
		}
		if (id === 'coinbase') {
			if (u.pathname.endsWith('/stats')) return { status: 200, body: ticker.coinbase };
			return { status: 200, body: inWindow(Date.parse(q.get('start')), Date.parse(q.get('end')) + S).map(coinbase) };
		}
		// Мосбиржа: страницы по смещению `start`, конец — пустая страница.
		const rows = moexHourly().slice(Number(q.get('start') ?? 0));
		return { status: 200, body: { candles: { columns: ['open', 'close', 'high', 'low', 'value', 'volume', 'begin', 'end'], data: rows.map((c) => [String(c.o), String(c.c), String(c.h), String(c.l), '0', String(c.v), msk(c.t), msk(c.t + HOUR - S)]) } } };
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
const hourlyCalls = (calls) => calls.filter((u) => new URL(u).searchParams.get('interval') === '1h');
const windowOf = (url) => {
	const q = new URL(url).searchParams;
	return q.has('startTime') ? `${q.get('startTime')}…${q.get('endTime')}` : '';
};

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

// ── Поддельный холст: записывает вызовы и присваивания ─────────────────────────────────────────
const r3 = (n) => Math.round(n * 1000) / 1000;
function recorder() {
	const calls = [];
	const state = {};
	const target = {
		canvas: { width: FRAME.width, height: FRAME.height },
		// Холст с разрядкой (Chromium, WKWebView): подзаголовок образца — 0,04 em.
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

/**
 * Строки заголовка кадра: `fillText` внутри рамки элемента `title`, сгруппированные по базовой линии, —
 * по порядку рисования. Строка: `text` (подстроки подряд), `parts` (текст, шрифт, цвет, x каждой), `y`.
 */
function titleLines(instance, calls) {
	const box = instance.elements?.().find((e) => e.id === 'title');
	if (!box) return null;
	let font = '';
	let color = '';
	const parts = [];
	for (const c of calls) {
		if (c[0] === '=font') font = c[1];
		else if (c[0] === '=fillStyle') color = c[1];
		else if (c[0] === 'fillText') {
			const [text, x, y] = [c[1], c[2], c[3]];
			if (y >= box.y && y <= box.y + box.h && x >= box.x - 0.001 && x <= box.x + box.w + 0.001) parts.push({ text, font, color, x, y });
		}
	}
	const lines = [];
	for (const p of parts) {
		const last = lines[lines.length - 1];
		if (last && last.y === p.y) {
			last.text += p.text;
			last.parts.push(p);
		} else lines.push({ text: p.text, parts: [p], y: p.y });
	}
	return { box, lines };
}

const frameAt = (t, now = 0) => ({ t, now, ...FRAME });
/** Нарисовать кадр и вернуть строки заголовка. */
function drawTitle(instance, t, now = 0) {
	const r = recorder();
	instance.draw(r.ctx, frameAt(t, now));
	return titleLines(instance, r.calls);
}

const showLine = (l) => `«${l.text}» | ${l.parts.map((p) => `${p.text === l.text && l.parts.length === 1 ? '' : `[${p.text}] `}${p.font} ${p.color}`).join(' · ')} | x=${l.parts[0].x} y=${l.y}`;
const table = (title, frames) => [
	`── ${title}`,
	...frames.flatMap(([label, frame]) => [`   кадр ${label}: элемент title x=${frame.box.x} y=${frame.box.y} w=${frame.box.w} h=${frame.box.h}`, ...frame.lines.map((l) => `      ${showLine(l)}`)]),
];
const logText = (logs) => (logs.length ? logs.map((l) => `${l[0]}: ${l[1]}`).join(' | ') : 'пусто');

/** Дать фоновым запросам (тикер 24 ч живого режима) завершиться. */
const settle = async () => {
	for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

export default async function chartTitleCase(t) {
	const { root, distr, fail, expectEqual, exists, notes } = t;
	const where = ID;
	const out = [];

	const line = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
	const file = path.join(distr, `chart@${line}`, 'layer.js');
	if (!(await exists(file))) return fail(where, `нет сборки chart@${line} — npm run plug:build chart`);
	const chart = await import(pathToFileURL(file).href + '?case=chartTitle');
	const layer = chart.default;
	const den = chart.presets.find((p) => p.id === 'den3d');
	if (!den) return fail(where, 'нет встроенного стиля «Den 3D»');
	const json = (x) => JSON.stringify(x);
	const period = minutes();
	const props = (style, over = {}) => ({ instrument: BTC, mode: 'interval', from: F, to: F + 60 * MIN, duration: DURATION, candles: period, style, ...over });
	/** «Den 3D» без объёма: тот же стиль в плоском виде. */
	const denFlat = chart.normalizeStyle({ ...den.style, view: '2d' });

	// Стиль образца: столбиком с числами образца (`den_live.html`, строки 34–39).
	expectEqual(
		`${where}: «Den 3D» — столбиком, числа образца`,
		[den.style.titleLayout, den.style.titleSize, den.style.titleFont, den.style.titleColor, den.style.titleSubSize, den.style.titleSubColor, den.style.titleSubUpper, den.style.titlePriceFont, den.style.titlePriceSize, den.style.titlePriceColorBy, den.style.titleChangeBasis, den.style.titleChangeFont, den.style.titleChangeSize, den.style.titleChangeColor, den.style.showCaption],
		['stack', 46, 'Inter Tight', '#EEF2F6', 15, '#7D8796', true, 'JetBrains Mono', 64, 'tick', '24h', 'JetBrains Mono', 19, '#7D8796', false],
	);
	expectEqual(`${where}: остальные встроенные — в строку`, chart.presets.filter((p) => p.id !== 'den3d').map((p) => p.style.titleLayout), chart.presets.filter((p) => p.id !== 'den3d').map(() => 'row'));
	expectEqual(`${where}: умолчание — в строку; старый стиль без поля — в строку`, [chart.defaultStyle.titleLayout, chart.normalizeStyle({ kind: 'line', upColor: '#00ff00' }).titleLayout], ['row', 'row']);
	// Поля столбика — только при раскладке «столбиком»: панель «в строку» не растёт, кроме самого переключателя.
	{
		const fields = chart.styleFields;
		const group = chart.styleGroups.find((g) => g.id === 'title').fields;
		const vis = (f, values, depth = 0) => !f.showIf || depth > 16 || holds(f.showIf, values, f, depth);
		const holds = (c, values, self, depth) => {
			if ('any' in c) return c.any.some((x) => holds(x, values, self, depth));
			if ('all' in c) return c.all.every((x) => holds(x, values, self, depth));
			if ('not' in c) return !holds(c.not, values, self, depth);
			const v = values[c.param] ?? '';
			const parent = fields.find((f) => f.id === c.param);
			const pv = parent && parent !== self ? vis(parent, values, depth + 1) : true;
			return 'notIn' in c ? !pv || !c.notIn.includes(v) : pv && c.in.includes(v);
		};
		const shown = (values) => group.filter((id) => vis(fields.find((f) => f.id === id), values));
		const row = shown({ ...chart.defaultStyle });
		const stack = shown({ ...chart.defaultStyle, titleLayout: 'stack' });
		const titleRowOnly = ['showTitle', 'titleLayout', 'titleText', 'titleShowPrice', 'titleShowChange', 'titleFont', 'titleSize', 'titleColor', 'titleSide', 'titleAlign'];
		expectEqual(`${where}: «в строку» — прежние поля и переключатель раскладки`, row, titleRowOnly);
		expectEqual(`${where}: «столбиком» — прежние плюс поля строк`, stack, [...titleRowOnly, 'titleShowPair', 'titleSubShow', 'titleSubText', 'titleSubUpper', 'titleSubFont', 'titleSubSize', 'titleSubColor', 'titlePriceFont', 'titlePriceSize', 'titlePriceColorBy', 'titleChangeBasis', 'titleChangeLabel', 'titleChangeAbs', 'titleChangePct', 'titleChangeFont', 'titleChangeSize', 'titleChangeColor']);
		expectEqual(`${where}: «столбиком» — свой цвет цены только при «свой»`, shown({ ...chart.defaultStyle, titleLayout: 'stack', titlePriceColorBy: 'custom' }).includes('titlePriceColor'), true);
		expectEqual(`${where}: заголовок выключен — одно поле`, shown({ ...chart.defaultStyle, showTitle: false }), ['showTitle']);
	}

	// ── (a) «В строку»: те же вызовы, что до изменения ───────────────────────────────────────────
	// Эталон — сборка 305dee0 (чарт 0.1, `drawTitle` в labels.ts) на этом же входе, умолчания стиля.
	const ROW_BASELINE = [
		{ text: 'BTC / USDT', font: '600 22px "Arial", sans-serif', color: '#d1d4dc', x: 38.4, y: 38.1 },
		{ text: '100 200,00', font: '17.6px "Arial", sans-serif', color: '#d1d4dc', x: 121.6, y: 38.1 },
		{ text: '+0,15 %', font: '17.6px "Arial", sans-serif', color: '#26a69a', x: 202.6, y: 38.1 },
	];
	{
		const net = makeEnv(binance());
		const inst = await layer.create(props(chart.defaultStyle), net.env);
		const frame = drawTitle(inst, 15);
		const titles = inst.elements?.().filter((e) => e.id === 'title') ?? [];
		inst.dispose?.();
		const parts = frame.lines.flatMap((l) => l.parts);
		out.push(...table('(a) «В строку» — умолчания стиля', [['t = 15 с', frame]]));
		out.push(`   запросов часовой истории: ${hourlyCalls(net.calls).length} (строке изменения за 24 ч не нужно)`);
		expectEqual(`${where}: (а) «В строку» — три части заголовка одной строкой`, [frame.lines.length, frame.lines[0].text], [1, 'BTC / USDT100 200,00+0,15 %']);
		expectEqual(`${where}: (а) «В строку» — текст, шрифт, цвет и место как до изменения`, parts.map(({ text, font, color, x, y }) => ({ text, font, color, x, y })), ROW_BASELINE);
		expectEqual(`${where}: (а) «В строку» — элемент title один, рамка по ширине текста`, [titles.length, frame.box.y, frame.box.h, frame.box.x, frame.box.w], [1, 21.6, 33, 38.4, 213.2]);
		expectEqual(`${where}: (а) «В строку» — без запросов 24 ч`, hourlyCalls(net.calls).length, 0);
	}

	// ── (c) «Столбиком», ролик: изменение за 24 ч из истории; два прогона ────────────────────────
	// Кадры: 10,75 с — свеча 21 на половине формирования, растёт от минимума к максимуму (тик вверх); 20,1 с — свеча 40
	// идёт к минимуму (тик вниз).
	const times = [10.75, 20.1];
	const runInterval = async (order) => {
		const net = makeEnv(binance());
		const inst = await layer.create(props(denFlat), net.env);
		const frames = Object.fromEntries(order.map((x) => [x, drawTitle(inst, x)]));
		inst.dispose?.();
		return { frames, calls: net.calls, logs: net.logs };
	};
	const first = await runInterval(times);
	const second = await runInterval([...times].reverse());
	{
		out.push(...table('(c) «Столбиком», ролик — Den 3D (плоский вид), прогон 1', times.map((x) => [`t = ${x} с`, first.frames[x]])));
		out.push(...table('(c) «Столбиком», ролик — прогон 2 (кадры в обратном порядке)', times.map((x) => [`t = ${x} с`, second.frames[x]])));
		const same = times.every((x) => json(first.frames[x]) === json(second.frames[x]));
		out.push(`   прогоны совпадают: ${same}`);
		out.push(`   часовая история: ${hourlyCalls(first.calls).map(windowOf).join(', ') || '—'} — одна загрузка за [from − 25 ч, to]`);
		out.push(`   журнал: ${logText(first.logs)}`);
		expectEqual(`${where}: (с) два прогона — та же таблица (текст, шрифт, цвет, место каждой строки)`, same, true);
		expectEqual(`${where}: (с) одна загрузка часовой истории за [from − 25 ч, to]`, hourlyCalls(first.calls).map(windowOf), [`${F - 25 * HOUR}…${F + 60 * MIN - 1}`]);
		const expectChange = (p) => `24h +${(p - 100_000).toFixed(2)} (+${(((p - 100_000) / 100_000) * 100).toFixed(2)}%)`;
		const frames = [
			[10.75, '100,157.50', '#22E3A1'],
			[20.1, '100,248.80', '#FF4D61'],
		];
		for (const [x, price, tickColor] of frames) {
			const lines = first.frames[x].lines;
			const p = priceAt(x);
			out.push(`   кадр ${x} с: цена пути формирования ${r3(p)} → изменение за 24 ч от 100 000: ${r3(p - 100_000)}`);
			expectEqual(`${where}: (с) кадр ${x} с — четыре строки по порядку`, lines.map((l) => l.text), ['BTC / USDT', 'BITCOIN · TETHER · 1M', price, expectChange(p)]);
			// Шрифты и цвета образца; цена — цветом последнего тика, числа изменения — цветом знака.
			expectEqual(
				`${where}: (с) кадр ${x} с — шрифты и цвета образца`,
				lines.map((l) => l.parts.map((q) => [q.font, q.color])),
				[
					[['700 46px "Inter Tight", sans-serif', '#EEF2F6']],
					[['500 15px "Inter Tight", sans-serif', '#7D8796']],
					[['700 64px "JetBrains Mono", sans-serif', tickColor]],
					[
						['500 19px "JetBrains Mono", sans-serif', '#7D8796'],
						['700 19px "JetBrains Mono", sans-serif', '#22E3A1'],
					],
				],
			);
		}
		// Место образца: 56 px слева и 48 px сверху при 1080p (2,9 % · 1920 = 55,68; 4,4 % · 1080 = 47,52); высота блока —
		// 46 + (8 + 15 · 1,25) + (18 + 64) + (10 + 19 · 1,25) = 188,5.
		const box = first.frames[10.75].box;
		expectEqual(`${where}: (с) элемент title — рамка блока: место и высота образца`, [r3(box.x), r3(box.y), r3(box.h)], [r3(1920 * 0.029), r3(1080 * 0.044), r3(46 + 8 + 15 * 1.25 + 18 + 64 + 10 + 19 * 1.25)]);
		expectEqual(`${where}: (с) строки одна под другой с отступами образца (середины строк)`, first.frames[10.75].lines.map((l) => r3(l.y)), [r3(47.52 + 46 / 2), r3(47.52 + 46 + 8 + (15 * 1.25) / 2), r3(47.52 + 46 + 8 + 15 * 1.25 + 18 + 64 / 2), r3(47.52 + 46 + 8 + 15 * 1.25 + 18 + 64 + 10 + (19 * 1.25) / 2)]);
		{
			const net = makeEnv(binance());
			const inst = await layer.create(props(denFlat), net.env);
			drawTitle(inst, 5);
			// «Den 3D» в плоском виде — с линией EMA образца (add-chart-3d 6.1); полос ещё нет: на 5-й секунде меньше 20 значений.
			// Линия — зонами по отрезкам выше графика и шкалы (6.2): в порядке первый раз, заголовок — последним.
			const order = [];
			for (const id of inst.elements?.().map((e) => e.id) ?? []) if (id !== 'ema' || !order.includes(id)) order.push(id);
			expectEqual(`${where}: (с) элемент title — один на все четыре строки`, [inst.elements?.().filter((e) => e.id === 'title').length, order], [1, ['background', 'chart', 'priceScale', 'ema', 'title']]);
			inst.dispose?.();
		}
	}

	// ── (b) «Столбиком», живой режим: тик вверх и тик вниз ───────────────────────────────────────
	{
		const sockets = fakeSockets();
		const net = makeEnv(binance(), { live: true, openSocket: sockets.open });
		const inst = await layer.create({ instrument: BTC, mode: 'live', style: denFlat }, net.env);
		await settle();
		const ws = sockets.list[0];
		ws.onopen?.();
		const now = F + 59 * MIN + 30 * S;
		const f0 = drawTitle(inst, 1, now);
		const last = liveMinutes()[59];
		const trade = (sec, p, id) => ws.onmessage({ data: JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', E: last.t + sec * S, s: 'BTCUSDT', a: id, p: String(p), q: '1', f: id, l: id, T: last.t + sec * S, m: false, M: true } }) });
		trade(31, 100_360.5, 1);
		const fUp = drawTitle(inst, 2, now + S);
		trade(32, 100_341, 2);
		const fDown = drawTitle(inst, 3, now + 2 * S);
		trade(33, 100_341, 3);
		const fSame = drawTitle(inst, 4, now + 3 * S);
		inst.dispose?.();
		out.push(...table('(b) «Столбиком», живой режим — Den 3D (плоский вид)', [['до первого тика (цвет по свече)', f0], ['тик вверх: 100 360,50', fUp], ['тик вниз: 100 341,00', fDown], ['та же цена', fSame]]));
		out.push(`   база 24 ч: тикер Binance ticker/24hr (openPrice 100 000, опрос раз в 60 с) — изменение от цены кадра; журнал: ${logText(net.logs)}`);
		const priceLine = (f) => f.lines.find((l) => l.y > 150 && l.y < 200);
		expectEqual(`${where}: (b) до первого тика — цвет по свече (растущая), изменение от тикера`, [priceLine(f0)?.text, priceLine(f0)?.parts[0].color, f0.lines[3].text], ['100,350.00', '#22E3A1', '24h +350.00 (+0.35%)']);
		expectEqual(`${where}: (b) тик вверх — цвет роста, изменение от той же цены`, [priceLine(fUp)?.text, priceLine(fUp)?.parts[0].color, fUp.lines[3].text, fUp.lines[3].parts[1].color], ['100,360.50', '#22E3A1', '24h +360.50 (+0.36%)', '#22E3A1']);
		expectEqual(`${where}: (b) тик вниз — цвет падения; числа изменения — по знаку (рост)`, [priceLine(fDown)?.text, priceLine(fDown)?.parts[0].color, fDown.lines[3].text, fDown.lines[3].parts[0].color, fDown.lines[3].parts[1].color], ['100,341.00', '#FF4D61', '24h +341.00 (+0.34%)', '#7D8796', '#22E3A1']);
		expectEqual(`${where}: (b) та же цена — направление не меняется`, priceLine(fSame)?.parts[0].color, '#FF4D61');
		expectEqual(`${where}: (b) тикер спрошен, часовая история — нет`, [net.calls.filter((u) => u.includes('/ticker/24hr')).length >= 1, hourlyCalls(net.calls).length], [true, 0]);
	}

	// ── (d) без данных 24 ч: строка скрыта, причина — в журнале ─────────────────────────────────
	{
		const fail24 = makeEnv(binance({ hourlyStatus: 500 }));
		const a = await layer.create(props(denFlat), fail24.env);
		const fa = drawTitle(a, 15);
		const fa2 = drawTitle(a, 16);
		a.dispose?.();
		const young = makeEnv(binance({ hourlyCandles: hourly(3) }));
		const b = await layer.create(props(denFlat), young.env);
		const fb = drawTitle(b, 15);
		const fb2 = drawTitle(b, 16);
		b.dispose?.();
		out.push(...table('(d) без 24 ч: источник не отдал часовые свечи (ответ 500)', [['t = 15 с', fa]]));
		out.push(`   журнал: ${logText(fail24.logs)}`);
		out.push(...table('(d) без 24 ч: истории меньше суток (молодой рынок)', [['t = 15 с', fb]]));
		out.push(`   журнал: ${logText(young.logs)}`);
		const three = ['BTC / USDT', 'BITCOIN · TETHER · 1M', enPrice(priceAt(15))];
		expectEqual(`${where}: (d) часовые свечи не загрузились — три строки, без изменения`, fa.lines.map((l) => l.text), three);
		expectEqual(`${where}: (d) часовые свечи не загрузились — ролик рисуется, ошибка источника — только в журнале, один раз`, [fail24.logs.filter((l) => l[0] === 'warn' && /изменение за 24 ч недоступно — Binance: сбой на стороне источника \(500\)/.test(l[1])).length, fa.lines.length, fa2.lines.length], [1, 3, 3]);
		expectEqual(`${where}: (d) истории меньше суток — три строки`, fb.lines.map((l) => l.text), three);
		expectEqual(`${where}: (d) истории меньше суток — причина в журнале, один раз на два кадра`, young.logs.filter((l) => l[0] === 'warn' && /изменение за 24 ч недоступно — истории меньше суток/.test(l[1])).length, 1);
		// «От начала окна» — база своя, история 24 ч не нужна и не спрашивается.
		const windowBasis = makeEnv(binance({ hourlyStatus: 500 }));
		const c = await layer.create(props({ ...denFlat, titleChangeBasis: 'window' }), windowBasis.env);
		const fc = drawTitle(c, 15);
		c.dispose?.();
		out.push(...table('(d) период «От начала окна» — база от открытия периода, история 24 ч не нужна', [['t = 15 с', fc]]));
		expectEqual(`${where}: (d) «от начала окна» — изменение от открытия периода, без запросов 24 ч`, [fc.lines[3].text, hourlyCalls(windowBasis.calls).length, windowBasis.logs.length], [`+${enPrice(priceAt(15) - 100_050)} (+${((priceAt(15) - 100_050) / 100_050 * 100).toFixed(2)}%)`, 0, 0]);
		// Хозяин дал свечи без инструмента — историю спросить не у кого.
		const noInst = makeEnv(binance());
		const e = await layer.create({ mode: 'interval', from: F, to: F + 60 * MIN, duration: DURATION, candles: period, style: denFlat }, noInst.env);
		const fe = drawTitle(e, 15);
		e.dispose?.();
		out.push(...table('(d) без 24 ч: свечи без инструмента — спросить историю не у кого', [['t = 15 с', fe]]));
		out.push(`   журнал: ${logText(noInst.logs)}`);
		// Без инструмента нет ни названия, ни шага цены: рисуется одна цена.
		expectEqual(`${where}: (d) без инструмента — строка изменения скрыта, причина в журнале, без запросов`, [fe.lines.map((l) => l.text), noInst.logs.filter((l) => /у слоя нет инструмента/.test(l[1])).length, noInst.calls.length], [['100,200'], 1, 0]);
		// Своя подпись — как написана, при любом периоде.
		const ownLabel = makeEnv(binance());
		const d = await layer.create(props({ ...denFlat, titleChangeLabel: 'сутки' }), ownLabel.env);
		const fd = drawTitle(d, 15);
		d.dispose?.();
		out.push(...table('(d) своя подпись изменения — как написана', [['t = 15 с', fd]]));
		expectEqual(`${where}: (d) своя подпись — строка начинается с неё`, [fd.lines[3].text.startsWith('сутки +'), fd.lines[3].parts[0].text], [true, 'сутки ']);
	}

	// ── (e) 3D-вид: заголовок тот же ─────────────────────────────────────────────────────────────
	{
		const net = makeEnv(binance());
		const inst = await layer.create(props(den.style), net.env);
		const f = drawTitle(inst, 10.75);
		const els = inst.elements?.().map((e) => e.id) ?? [];
		inst.dispose?.();
		out.push(...table('(e) «Den 3D» — 3D-вид (без WebGL: сообщение вместо мира), заголовок', [['t = 10,75 с', f]]));
		expectEqual(`${where}: (е) 3D — заголовок как в плоском виде с тем же стилем`, json(f?.lines), json(first.frames[10.75].lines));
		expectEqual(`${where}: (е) 3D — элемент title один`, [els.filter((id) => id === 'title').length], [1]);
	}

	// ── (f) Другие источники: тикер 24 ч (Bybit, OKX, Coinbase); Мосбиржа — «за день» из истории ──────
	{
		const frames = [];
		for (const [source, symbol] of [['bybit', 'BTCUSDT'], ['okx', 'BTC-USDT'], ['coinbase', 'BTC-USD']]) {
			const net = makeEnv(otherSource(source), { live: true });
			const inst = await layer.create({ instrument: { source, group: 'spot', symbol, interval: '1m', title: 'BTC / USDT', tick: 0.01 }, mode: 'live', style: denFlat }, net.env);
			await settle();
			const frame = drawTitle(inst, 1, F + 59 * MIN + 30 * S);
			frames.push([`${source}: тикер 24 ч`, frame]);
			inst.dispose?.();
			expectEqual(`${where}: (f) ${source} — тикер 24 ч: изменение от открытия 100 000`, [frame.lines[2]?.text, frame.lines[3]?.text], ['100,350.00', '24h +350.00 (+0.35%)']);
			expectEqual(`${where}: (f) ${source} — тикер спрошен, часовая история — нет, журнал пуст`, [net.calls.some((u) => /\/tickers\?|\/ticker\?|\/stats$/.test(u)), hourlyCalls(net.calls).length, net.logs.length], [true, 0, 0]);
		}
		// Мосбиржа: торги не круглосуточные — база «за день», подпись по-русски, заглавные кириллицы.
		const rubles = Array.from({ length: 60 }, (_, i) => {
			const o = 80.1 + i * 0.005;
			const c = o + 0.005;
			return { t: MSK_DAY + i * MIN, o, c, h: c + 0.002, l: o - 0.002, v: 10 + i };
		});
		const net = makeEnv(otherSource('moex'));
		const inst = await layer.create({ instrument: { source: 'moex', group: 'currency', symbol: 'USD000UTSTOM', interval: '1m', title: 'Доллар США / рубль', tick: 0.0001 }, mode: 'interval', from: MSK_DAY, to: MSK_DAY + 60 * MIN, duration: DURATION, candles: rubles, style: { ...denFlat, lang: 'ru' } }, net.env);
		const f = drawTitle(inst, 15);
		inst.dispose?.();
		frames.push(['Мосбиржа: за день, по-русски', f]);
		out.push(...table('(f) другие источники — живой режим (тикер 24 ч) и Мосбиржа (ролик, «за день»)', frames));
		const moexCalls = net.calls.filter((u) => u.includes('/candles.json'));
		out.push(`   Мосбиржа: часовая история, страниц: ${moexCalls.length} (${new URL(moexCalls[0]).searchParams.get('from')} … ${new URL(moexCalls[0]).searchParams.get('till')} по Москве — четыре дня впридачу, выходные); журнал: ${logText(net.logs)}`);
		expectEqual(`${where}: (f) Мосбиржа — от закрытия прошлого торгового дня (пятница, 80,0000), подпись «за день» по-русски`, f.lines.map((l) => l.text), ['Доллар США / рубль', 'ДОЛЛАР США / РУБЛЬ · 1M', '80,2500', 'за день +0,2500 (+0,31%)']);
	}

	notes.push(`${where}: (a) строка = эталон 305dee0; (b) тик вверх/вниз; (c) два прогона совпали; (d) четыре запасных пути; (e) 3D = плоский; (f) тикеры Bybit/OKX/Coinbase и Мосбиржа «за день»; таблицы — node scripts/plugin-cases/${ID}.mjs`);
	t.report = out;
}

// Запуск без plugins:check — напечатать таблицы (a)–(e).
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const fs = await import('fs/promises');
	const root = path.resolve(HERE, '..', '..');
	const errors = [];
	let checks = 0;
	const notes = [];
	const t = {
		root,
		distr: path.join(root, 'distr-plugins'),
		notes,
		fail: (where, text) => errors.push(`${where}: ${text}`),
		expectEqual: (where, actual, expected) => {
			const a = JSON.stringify(actual);
			const e = JSON.stringify(expected);
			if (a === e) checks++;
			else errors.push(`${where}: получено ${a}, ждали ${e}`);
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
	await chartTitleCase(t);
	console.log(`chart@${JSON.parse(await fs.readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version} — заголовок графика. Вход: BTC/USDT 1m, период 60 минут с ${new Date(F).toISOString()}, кадр 1920×1080; ширина текста в подделке — 7 px за знак`);
	console.log((t.report ?? []).join('\n'));
	for (const n of notes) console.log(`ℹ️  ${n}`);
	if (errors.length) {
		console.error(`\n❌ ${ID} — проверок: ${checks}, ошибок: ${errors.length}`);
		for (const e of errors) console.error(`  • ${e}`);
		process.exit(1);
	}
	console.log(`✅ ${ID} — проверок: ${checks}, ошибок нет`);
}
