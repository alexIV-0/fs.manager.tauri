// Плашки — чистая часть (openspec/changes/add-scene-widgets, задачи 7.1–7.3; design Д10, Д11): каталог видов,
// рисование на поддельный контекст и смены. Без браузера и сети: источник — поддельные данные, каталог — настоящий
// (из сборки графика), `Path2D` — подделка, хранящая путь.
//   7.1  `badgeKinds`: 8 видов по порядку, у каждого — подписи ru и en (вид и все ключи), расчётный размер, список
//        цветов из ключей договора, читаемые данные; ключи подписей уникальны; экспорт `scene.js` тот же;
//   7.2  кадр на поддельный контекст для каждого вида в каждом состоянии, на обоих языках, без источника и с
//        `stale` / `closed`: читаемые строки, цвета по состоянию, прочерки, прозрачность 0,6, вписывание в рамку и
//        `align`, ужатие длинного текста, подложка, иконки кодом — в записи вызовов нет символов эмодзи;
//   7.3  смена тренда на t = 10: кадр t = 10,35 промежуточный (оба вида по 0,5), t = 10,8 конечный; кадр t = 10,35
//        дважды и вразнобой с другими — одинаков; цвет цены 0,3 с, бегунок 0,3 с, пульс и мигание LIVE, `animate: false`
//        — сразу и без пульса.
// Запуск: `npm run plugins:check` или `node scripts/plugin-cases/scene-badge.mjs`.

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'sceneBadge';
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 22, 9, 30, 45);

// ── Подделки: Path2D с путём и 2D-контекст, записывающий вызовы ─────────────────────────────────────
class FakePath2D {
	constructor(d) {
		this.d = String(d);
	}
}
const EMOJI = /\p{Extended_Pictographic}/u;
function recorder() {
	const calls = [];
	const state = { globalAlpha: 1 };
	// save / restore — как у настоящего холста: состояние (альфа, цвет, шрифт) возвращается.
	const stack = [];
	const gradient = () => ({ addColorStop() {} });
	const target = {
		canvas: { width: 1920, height: 1080 },
		measureText: (text) => ({ width: String(text).length * 10 }),
		createLinearGradient: gradient,
		createRadialGradient: gradient,
		getLineDash: () => [],
		save: () => {
			calls.push(['save']);
			stack.push({ ...state });
		},
		restore: () => {
			calls.push(['restore']);
			Object.assign(state, stack.pop() ?? { globalAlpha: 1 });
		},
	};
	const ctx = new Proxy(target, {
		get(t, key) {
			if (key in t) return t[key];
			if (key in state) return state[key];
			return (...args) => calls.push([String(key), ...args.map((a) => (a instanceof FakePath2D ? { path: a.d } : a))]);
		},
		set(_t, key, value) {
			state[key] = value;
			calls.push(['=' + String(key), value]);
			return true;
		},
	});
	return {
		ctx,
		calls,
		/** Зафиксировать состояние перед рисованием (`save` настоящим стеком). */
		push: () => stack.push({ ...state }),
	};
}
const fillTexts = (calls) => calls.filter((c) => c[0] === 'fillText').map((c) => c.slice(1));
const sets = (calls, key) => calls.filter((c) => c[0] === '=' + key).map((c) => c[1]);
const fills = (calls) => calls.filter((c) => c[0] === 'fill').length;
const paths = (calls, name) => calls.filter((c) => (c[0] === 'fill' || c[0] === 'stroke') && c[1] && typeof c[1] === 'object' && 'path' in c[1]).map((c) => c[1].path);

/** Данные источника: значения и состояния графика на такт. */
function data(over = {}) {
	const values = { price: 87123.45, priceDigits: 2, tick: 'up', change24: 450.12, change24pct: 0.52, rsi: 62, countdown: 42, time: T0, marketOpen: true, symbol: 'BTCUSDT', name: 'BTC / USDT', source: 'Binance', interval: '1m', ...over.values };
	const states = { tick: 'up', changeBasis: '24h', trend: 'bull', heat: 'normal', weather: 'active', feed: 'live', ...over.states };
	return { ready: true, values, states, changes: over.changes ?? {}, events: [] };
}

export default async function sceneBadgeCase(t) {
	const { root, distr, fail, expectEqual, exists, notes, loadTs } = t;
	const where = ID;
	const K = await loadTs('plugins-dev/streamScene/badge/kinds.ts', 'scene-badge-kinds');
	const A = await loadTs('plugins-dev/streamScene/badge/anim.ts', 'scene-badge-anim');
	const I = await loadTs('plugins-dev/streamScene/badge/icons.ts', 'scene-badge-icons');
	const D = await loadTs('plugins-dev/streamScene/badge/draw.ts', 'scene-badge-draw');
	const P = await loadTs('plugins-dev/streamScene/props.ts', 'scene-badge-props');
	const C = await loadTs('kit/plugin/contract.ts', 'scene-badge-contract');
	const saved = Object.getOwnPropertyDescriptor(globalThis, 'Path2D');
	Object.defineProperty(globalThis, 'Path2D', { value: FakePath2D, configurable: true, writable: true });
	try {
		const line = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
		const chartFile = path.join(distr, `chart@${line}`, 'layer.js');
		if (!(await exists(chartFile))) return fail(where, `нет сборки chart@${line} — каталог графика нужен для подстановок`);
		const catalog = (await import(pathToFileURL(chartFile).href + '?case=sceneBadge')).signalCatalog;

		// ── 7.1 каталог видов ───────────────────────────────────────────────────────────────────────
		const colorKeys = Object.keys(K.BADGE_COLORS_DEFAULT);
		expectEqual(`${where}: 7.1 восемь видов по порядку договора`, K.badgeKinds.map((k) => k.kind), [...C.SCENE_BADGE_KINDS]);
		const lang = (x, l) => (typeof x === 'string' ? x : x?.[l] ?? '');
		expectEqual(
			`${where}: 7.1 у каждого вида — название, размер, выравнивание, цвета (ключи договора), читаемые данные; ключи подписей уникальны, подписи ru и en непустые`,
			K.badgeKinds.map((k) => [
				!!lang(k.title, 'ru') && !!lang(k.title, 'en'),
				k.size.w > 0 && k.size.h > 0,
				['left', 'center', 'right'].includes(k.align),
				k.colors.length > 0 && k.colors.every((c) => colorKeys.includes(c)),
				k.uses.length > 0 && k.uses.every((u) => catalog.some((d) => d.id === u) || ['clock', 'zone'].includes(u)),
				new Set(k.labels.map((l) => l.key)).size === k.labels.length,
				k.labels.every((l) => !!lang(l.title, 'ru') && !!lang(l.title, 'en') && l.en.length > 0 && l.ru.length > 0),
			]),
			K.badgeKinds.map(() => [true, true, true, true, true, true, true]),
		);
		expectEqual(`${where}: 7.1 подписи по умолчанию — образец (EN) и русский словарь (Д10)`, Object.fromEntries(K.badgeKinds.map((k) => [k.kind, k.labels.map((l) => `${l.key}=${l.en} | ${l.ru}`)])), {
			pair: ['title={name} | {name}', 'subtitle={source} · {interval} | {source} · {interval}'],
			price: ['value={price} | {price}'],
			change: ['label=24h | 24 ч', 'labelDay=1D | за день', 'value={change24} ({change24pct}) | {change24} ({change24pct})'],
			trend: ['bull=BULLS IN CONTROL | БЫКИ У РУЛЯ', 'bear=BEARS IN CONTROL | МЕДВЕДИ У РУЛЯ', 'none=NO CLEAR TREND | ТРЕНДА НЕТ'],
			heat: ['title=MARKET HEAT | НАКАЛ РЫНКА', 'hot=OVERHEATED | ПЕРЕГРЕВ', 'cold=OVERSOLD | ПЕРЕПРОДАННОСТЬ', 'normal=RSI {rsi} | RSI {rsi}'],
			weather: ['calm=CALM | ШТИЛЬ', 'active=ACTIVE | АКТИВНО', 'storm=STORM WARNING | ШТОРМОВОЕ ПРЕДУПРЕЖДЕНИЕ'],
			live: ['live=LIVE | В ЭФИРЕ', 'closed=CLOSED | ЗАКРЫТО', 'wait=CONNECTING | ПОДКЛЮЧЕНИЕ', 'clock={clock} {zone} | {clock} {zone}'],
			countdown: ['value=candle closes in {countdown} | свеча закроется через {countdown}'],
		});
		expectEqual(`${where}: 7.1 свойства с умолчаниями: цвет по ключу, цифровой шрифт — монопространственный (нет — шрифт подписей), подложки нет, качание и анимация включены, пояс 0`, [P.readBadge({ kind: 'price' }), P.readBadge({ kind: 'price', font: { family: 'Inter Tight' }, numberFont: undefined, panel: { radius: 4, padding: 6, borderWidth: 2 }, align: 'right', animate: false, utcOffset: 3, lang: 'ru' })], [
			{ kind: 'price', source: null, lang: 'en', labels: {}, family: 'sans-serif', ref: null, numberFamily: 'monospace', numberRef: null, colors: K.BADGE_COLORS_DEFAULT, panel: null, align: 'left', animate: true, utcOffset: 0 },
			{ kind: 'price', source: null, lang: 'ru', labels: {}, family: 'Inter Tight', ref: null, numberFamily: 'Inter Tight', numberRef: null, colors: K.BADGE_COLORS_DEFAULT, panel: { radius: 4, padding: 6, borderWidth: 2 }, align: 'right', animate: false, utcOffset: 3 },
		]);
		expectEqual(`${where}: 7.1 иконки кодом — восемь, контуры непустые и без эмодзи`, [I.ICON_NAMES, I.ICON_NAMES.map((n) => I.iconShape(n).path.length > 40), I.ICON_NAMES.some((n) => EMOJI.test(I.iconShape(n).path))], [['bull', 'bear', 'flame', 'snowflake', 'sun', 'sunCloud', 'storm', 'dot'], I.ICON_NAMES.map(() => true), false]);

		// ── 7.2 рисование: каждый вид × состояние × язык, с источником и без ────────────────────────
		const draw = (kind, over = {}, opts = {}) => {
			const rec = recorder();
			const props = P.readBadge({ kind, lang: opts.lang ?? 'en', align: opts.align ?? K.badgeKindOf(kind).align, animate: opts.animate ?? true, utcOffset: opts.utcOffset ?? 0, panel: opts.panel, labels: opts.labels, ...opts.props });
			D.drawBadge(rec.ctx, { props, box: opts.box ?? { x: 0, y: 0, w: props ? K.badgeKindOf(kind).size.w : 0, h: K.badgeKindOf(kind).size.h }, signals: opts.noSource ? null : data(over), bind: { lang: props.lang, source: { signals: data(over), catalog }, byId: () => null, utcOffset: props.utcOffset }, t: opts.t ?? 0, now: opts.now ?? T0 });
			return rec.calls;
		};
		const up = K.BADGE_COLORS_DEFAULT.up;
		const down = K.BADGE_COLORS_DEFAULT.down;
		const muted = K.BADGE_COLORS_DEFAULT.muted;
		const textColor = K.BADGE_COLORS_DEFAULT.text;
		const warn = K.BADGE_COLORS_DEFAULT.warn;
		const hot = K.BADGE_COLORS_DEFAULT.hot;
		const cold = K.BADGE_COLORS_DEFAULT.cold;
		const lastStyle = (calls, text) => {
			let style = '';
			for (const c of calls) {
				if (c[0] === '=fillStyle') style = c[1];
				else if (c[0] === 'fillText' && c[1] === text) return style;
			}
			return null;
		};
		// Все виды × состояния × языки × (с источником, без источника, stale, closed): не бросает, без эмодзи.
		const statesOf = { pair: [{}], price: [{}, { values: { tick: 'down' } }, { values: { price: null } }], change: [{}, { values: { change24: -450.5 } }, { states: { changeBasis: 'day' } }], trend: [{}, { states: { trend: 'bear' } }, { states: { trend: 'none' } }], heat: [{}, { states: { heat: 'hot' }, values: { rsi: 78 } }, { states: { heat: 'cold' }, values: { rsi: 24 } }], weather: [{ states: { weather: 'calm' } }, {}, { states: { weather: 'storm' } }], live: [{}, { states: { feed: 'stale' } }, { states: { feed: 'closed' } }, { states: { feed: 'loading' } }, { values: { marketOpen: false } }], countdown: [{}, { states: { feed: 'stale' } }] };
		const runs = [];
		for (const kind of C.SCENE_BADGE_KINDS) for (const st of statesOf[kind]) for (const lang2 of ['en', 'ru']) for (const mode of ['source', 'none', 'stale', 'closed']) {
			let calls = null;
			try {
				calls = mode === 'none' ? draw(kind, st, { lang: lang2, noSource: true, t: 3 }) : draw(kind, { ...st, states: { ...st.states, ...(mode === 'stale' ? { feed: 'stale' } : mode === 'closed' ? { feed: 'closed' } : {}) } }, { lang: lang2, t: 3 });
			} catch (e) {
				runs.push(`${kind}/${JSON.stringify(st)}/${lang2}/${mode}: ${String(e?.message ?? e)}`);
			}
			if (calls && EMOJI.test(JSON.stringify(calls))) runs.push(`${kind}: эмодзи в записи вызовов`);
		}
		expectEqual(`${where}: 7.2 каждый вид × состояние × язык × (с источником, без, stale, closed) — не бросает, в записи вызовов нет эмодзи (${C.SCENE_BADGE_KINDS.length} видов, ${Object.values(statesOf).reduce((a, b) => a + b.length, 0)} состояний)`, runs, []);

		expectEqual(`${where}: 7.2 пара — название крупно, подпись прописными приглушённо; RU то же`, [fillTexts(draw('pair')), lastStyle(draw('pair'), 'BTC / USDT'), lastStyle(draw('pair'), 'BINANCE · 1M'), fillTexts(draw('pair', {}, { lang: 'ru' }))], [[['BTC / USDT', 0, 0, 360], ['BINANCE · 1M', 0, 54, 360]], textColor, muted, [['BTC / USDT', 0, 0, 360], ['BINANCE · 1M', 0, 54, 360]]]);
		expectEqual(`${where}: 7.2 цена — цифры цифровым шрифтом, цвет по тику (вверх/вниз), тика нет — цвет текста, цены нет — прочерк`, [fillTexts(draw('price'))[0].slice(0, 3), lastStyle(draw('price'), '87,123.45'), lastStyle(draw('price', { states: { tick: 'down' } }), '87,123.45'), lastStyle(draw('price', { states: { tick: null } }), '87,123.45'), fillTexts(draw('price', { values: { price: null } }))[0][0], lastStyle(draw('price', { values: { price: null } }), '—'), fillTexts(draw('price', {}, { noSource: true }))[0][0], fillTexts(draw('price', {}, { lang: 'ru' }))[0][0], sets(draw('price'), 'font')[0]], [['87,123.45', 0, 23], up, down, textColor, '—', muted, '—', '87 123,45', '700 64px monospace']);
		expectEqual(`${where}: 7.2 изменение — «24h» приглушённо и числа цветом знака; «за день» по changeBasis; RU «24 ч +450,12 (+0,52 %)»; без источника — прочерк`, [fillTexts(draw('change')).map((c) => c.slice(0, 2)), lastStyle(draw('change'), '+450.12 (+0.52%)'), lastStyle(draw('change', { values: { change24: -450.5, change24pct: -0.52 } }), '−450.50 (−0.52%)'), fillTexts(draw('change', { states: { changeBasis: 'day' } })).map((c) => c[0]), fillTexts(draw('change', {}, { lang: 'ru' })).map((c) => c[0]), fillTexts(draw('change', {}, { noSource: true })).map((c) => c[0])], [[['24h', 0], ['+450.12 (+0.52%)', 36]], up, down, ['1D', '+450.12 (+0.52%)'], ['24 ч', '+450,12 (+0,52 %)'], ['24h', '—']]);
		{
			const bull = draw('trend');
			const bear = draw('trend', { states: { trend: 'bear' } });
			const none = draw('trend', { states: { trend: 'none' } });
			expectEqual(`${where}: 7.2 тренд — бык или медведь иконкой кодом со свечением 10 px цветом тренда, пилюля с рамкой и «BULLS / BEARS IN CONTROL»; тренда нет — «NO CLEAR TREND» приглушённо, без зверя; RU «БЫКИ У РУЛЯ»`, [
				fillTexts(bull).map((c) => c[0]),
				lastStyle(bull, 'BULLS IN CONTROL'),
				paths(bull).filter((p) => p.startsWith('M23.456')).length,
				sets(bull, 'shadowBlur'),
				lastStyle(bear, 'BEARS IN CONTROL'),
				paths(bear).some((p) => p.startsWith('M100.654')),
				[fillTexts(none).map((c) => c[0]), paths(none).some((p) => p.startsWith('M23.456') || p.startsWith('M100.654')), lastStyle(none, 'NO CLEAR TREND'), fillTexts(none)[0][1]],
				fillTexts(draw('trend', {}, { lang: 'ru' })).map((c) => c[0]),
			], [['BULLS IN CONTROL'], up, 1, [10], down, true, [['NO CLEAR TREND'], false, muted, 16], ['БЫКИ У РУЛЯ']]);
		}
		{
			const normal = draw('heat');
			const hotC = draw('heat', { states: { heat: 'hot' }, values: { rsi: 78 } }, { t: 0.3 });
			const coldC = draw('heat', { states: { heat: 'cold' }, values: { rsi: 24 } });
			const markX = (calls) => calls.filter((c) => c[0] === 'arc').map((c) => Math.round(c[1] * 100) / 100).at(-1);
			expectEqual(`${where}: 7.2 накал — заголовок, «RSI 62» (или OVERHEATED / OVERSOLD с иконкой пламени / снежинки), полоса с бегунком на 62 / 78 / 24 %, у краёв пульс`, [fillTexts(normal).map((c) => c[0]), fillTexts(hotC).map((c) => c[0]), fillTexts(coldC).map((c) => c[0]), [markX(normal), markX(hotC), markX(coldC)], [paths(hotC).some((p) => p.startsWith('M50 5 C54 20')), paths(coldC).some((p) => p.startsWith('M50 50 L50 4'))], [Math.max(...sets(normal, 'shadowBlur')), Math.max(...sets(hotC, 'shadowBlur')), Math.max(...sets(coldC, 'shadowBlur'))]], [['MARKET HEAT', 'RSI 62', 'OVERSOLD', 'OVERHEATED'], ['MARKET HEAT', 'OVERHEATED', 'OVERSOLD', 'OVERHEATED'], ['MARKET HEAT', 'OVERSOLD', 'OVERSOLD', 'OVERHEATED'], [210.8, 265.2, 81.6], [true, true], [7, 19, 13]]);
		}
		{
			const calm = draw('weather', { states: { weather: 'calm' } });
			const storm = draw('weather', { states: { weather: 'storm' } }, { t: 0.3 });
			const active = draw('weather');
			expectEqual(`${where}: 7.2 погода — солнце / солнце за облаком / грозовая туча кодом, «CALM / ACTIVE / STORM WARNING»; шторм янтарным с пульсом`, [fillTexts(calm)[0][0], paths(calm).some((p) => p.includes('a21 21 0 1 0')), fillTexts(active)[0][0], paths(active).some((p) => p.includes('M24 82 C10 82')), fillTexts(storm)[0][0], [paths(storm).some((p) => p.includes('M24 70 C10 70')), paths(storm).some((p) => p.includes('L44 98'))], lastStyle(storm, 'STORM WARNING'), Math.max(...sets(storm, 'shadowBlur')), sets(active, 'shadowBlur').every((v) => v === 0)], ['CALM', true, 'ACTIVE', true, 'STORM WARNING', [true, true], warn, 13, true]);
		}
		{
			const live = draw('live', {}, { utcOffset: 0 });
			const plus3 = draw('live', {}, { utcOffset: 3 });
			const stale = draw('live', { states: { feed: 'stale' } });
			const closed = draw('live', { states: { feed: 'closed' } });
			const loading = draw('live', { states: { feed: 'loading' } });
			const shut = draw('live', { values: { marketOpen: false } });
			expectEqual(`${where}: 7.2 LIVE — точка (мигает) + слово + часы «ЧЧ:ММ:СС UTC» (пояс UTC+3); stale → CONNECTING и прозрачность 0,6; закрыт рынок или поток closed → CLOSED; загрузка → CONNECTING; RU «В ЭФИРЕ»`, [fillTexts(live).map((c) => c[0]), fillTexts(plus3).map((c) => c[0]), [fillTexts(stale)[0][0], sets(stale, 'globalAlpha')], [fillTexts(closed)[0][0], lastStyle(closed, 'CLOSED')], fillTexts(loading)[0][0], fillTexts(shut)[0][0], [lastStyle(live, 'LIVE'), sets(live, 'shadowColor').find((v) => v !== 'rgba(0,0,0,0)')], fillTexts(draw('live', {}, { lang: 'ru' })).map((c) => c[0])], [['LIVE', '09:30:45 UTC'], ['LIVE', '12:30:45 UTC+3'], ['CONNECTING', [0.6]], ['CLOSED', muted], 'CONNECTING', 'CLOSED', [down, 'rgba(255,77,97,0.6)'], ['В ЭФИРЕ', '09:30:45 UTC']]);
		}
		{
			const cd = draw('countdown');
			expectEqual(`${where}: 7.2 отсчёт — «candle closes in 0:42» (число цветом текста, полужирно), справа; stale — прочерк; RU «свеча закроется через 0:42»`, [fillTexts(cd).map((c) => c[0]), [lastStyle(cd, 'candle closes in '), lastStyle(cd, '0:42')], fillTexts(draw('countdown', { states: { feed: 'stale' } })).map((c) => c[0]), fillTexts(draw('countdown', {}, { lang: 'ru' })).map((c) => c[0])], [['candle closes in ', '0:42'], [muted, textColor], ['candle closes in ', '—'], ['свеча закроется через ', '0:42']]);
		}
		{
			// Вписывание в рамку без искажения и align; ужатие длинного текста; подложка.
			const size = K.badgeKindOf('price').size;
			const big = draw('price', {}, { box: { x: 100, y: 50, w: size.w * 2, h: size.h * 2 } });
			const right = draw('price', {}, { box: { x: 100, y: 50, w: size.w * 3, h: size.h }, align: 'right' });
			const center = draw('price', {}, { box: { x: 0, y: 0, w: size.w * 3, h: size.h * 2 }, align: 'center' });
			const tall = draw('price', {}, { box: { x: 0, y: 0, w: size.w, h: size.h * 4 } });
			const panel = draw('price', {}, { panel: { radius: 8, padding: 12, borderWidth: 2 } });
			const first = (calls, name) => calls.find((c) => c[0] === name)?.slice(1);
			expectEqual(`${where}: 7.2 вписывание в рамку без искажения: масштаб min(w/W, h/H), по центру по высоте, align left / center / right; ужатие — fillText с maxWidth; подложка — скруглённый прямоугольник цветом panel с рамкой border`, [
				first(big, 'translate'),
				first(big, 'scale'),
				first(right, 'translate'),
				first(center, 'translate'),
				[first(tall, 'scale'), first(tall, 'translate')],
				fillTexts(big)[0][3],
				[sets(panel, 'fillStyle')[0], sets(panel, 'lineWidth')[0], sets(panel, 'strokeStyle')[0], panel.some((c) => c[0] === 'arcTo')],
			], [[100, 50], [2, 2], [100 + size.w * 2, 50], [size.w / 2, 0], [[1, 1], [0, (size.h * 4 - size.h) / 2]], size.w, [K.BADGE_COLORS_DEFAULT.panel, 2, K.BADGE_COLORS_DEFAULT.border, true]]);
		}
		{
			// Свои подписи поверх языка: шаблон с подстановками.
			const custom = draw('price', {}, { labels: { value: 'BTC {price}' }, lang: 'ru' });
			expectEqual(`${where}: 7.2 свои подписи (props.labels) — шаблон с подстановками поверх языка`, fillTexts(custom).map((c) => c[0]), ['BTC 87 123,45']);
		}

		// ── 7.3 смены и пульс ──────────────────────────────────────────────────────────────────────
		{
			const change = { trend: { at: 10, from: 'bear' } };
			const frame = (t, over = {}, opts = {}) => draw('trend', { changes: change, ...over }, { t, ...opts });
			const alphaAt = (calls, word) => {
				let a = 1;
				for (const c of calls) {
					if (c[0] === '=globalAlpha') a = c[1];
					else if (c[0] === 'fillText' && c[1] === word) return Math.round(a * 1000) / 1000;
				}
				return null;
			};
			const f0 = frame(10);
			const f35 = frame(10.35);
			const f8 = frame(10.8);
			const fLate = frame(12);
			expectEqual(`${where}: 7.3 смена тренда на t = 10 (был медведь): t = 10 — медведь, t = 10,35 — оба по 0,5, t = 10,8 — только бык; дальше тот же`, [
				[alphaAt(f0, 'BEARS IN CONTROL'), alphaAt(f0, 'BULLS IN CONTROL')],
				[alphaAt(f35, 'BEARS IN CONTROL'), alphaAt(f35, 'BULLS IN CONTROL')],
				[alphaAt(f8, 'BEARS IN CONTROL'), alphaAt(f8, 'BULLS IN CONTROL')],
				[JSON.stringify(frame(12)) === JSON.stringify(f8), JSON.stringify(frame(20)) === JSON.stringify(f8)],
			], [[1, null], [0.5, 0.5], [null, 1], [true, true]]);
			// Тот же кадр дважды и вразнобой с другими — одинаков.
			const shuffle = [frame(10.8), frame(9), frame(10.35), frame(10), frame(11), frame(10.35)];
			expectEqual(`${where}: 7.3 кадр t = 10,35 дважды и вразнобой с другими — та же запись вызовов; animate: false — сразу бык, без промежуточного`, [JSON.stringify(shuffle[2]) === JSON.stringify(shuffle[5]), JSON.stringify(shuffle[2]) === JSON.stringify(f35), [alphaAt(frame(10.35, {}, { animate: false }), 'BEARS IN CONTROL'), alphaAt(frame(10.35, {}, { animate: false }), 'BULLS IN CONTROL')], [alphaAt(frame(10.01), 'BULLS IN CONTROL') < 0.001, alphaAt(frame(10.7), 'BEARS IN CONTROL') < 0.001]], [true, true, [null, 1], [true, true]]);
			// Цвет цены 0,3 с от смены тика.
			const tick = { tick: { at: 10, from: 'down' } };
			const colorAt = (t, animate = true) => lastStyle(draw('price', { changes: tick }, { t, animate }), '87,123.45');
			const near = (a, b) => a === b || (!!A.parseColor(a) && !!A.parseColor(b) && A.parseColor(a).every((v, i) => Math.abs(v - A.parseColor(b)[i]) <= 1));
			expectEqual(`${where}: 7.3 цвет цены — 0,3 с от смены тика: t = 10 вниз, 10,15 — смесь, 10,3 — вверх; без анимации сразу`, [colorAt(10), near(colorAt(10.15), A.mixColor(down, up, A.ease(0.5))), colorAt(10.3), colorAt(10.35, false)], [down, true, up, up]);
			// Бегунок 0,3 с от смены точки (когда источник даёт changes.rsi).
			const heat = (t, animate = true) => draw('heat', { values: { rsi: 60 }, changes: { rsi: { at: 10, from: '40' } } }, { t, animate });
			const mx = (calls) => Math.round(calls.filter((c) => c[0] === 'arc').at(-1)[1] * 100) / 100;
			expectEqual(`${where}: 7.3 бегунок RSI — к значению за 0,3 с от смены точки: 40 % → 60 %`, [mx(heat(10)), mx(heat(10.15)), mx(heat(10.3)), mx(heat(10.15, false)), A.sliderValue(60, { ...data(), changes: {} }, 10, true)], [136, 170, 204, 204, 60]);
			// Пульс и мигание: animate false — без пульса и мигания.
			const liveAt = (t, animate = true) => lastStyle(draw('live', {}, { t, animate }), 'LIVE') ?? sets(draw('live', {}, { t, animate }), 'globalAlpha').at(-1);
			const wordAlpha = (t, animate = true) => {
				let a = 1;
				for (const c of draw('live', {}, { t, animate })) {
					if (c[0] === '=globalAlpha') a = c[1];
					else if (c[0] === 'fillText' && c[1] === 'LIVE') return Math.round(a * 1000) / 1000;
				}
				return null;
			};
			expectEqual(`${where}: 7.3 точка LIVE мигает раз в 1,2 с (слово 1 → 0,7 → 1); без анимации — ровно 1; шторм пульсирует свечением, без анимации — нет`, [wordAlpha(0.9), wordAlpha(0.3), wordAlpha(0.3, false), [Math.max(...sets(draw('weather', { states: { weather: 'storm' } }, { t: 0.3 }), 'shadowBlur')) > 0, sets(draw('weather', { states: { weather: 'storm' } }, { t: 0.3, animate: false }), 'shadowBlur').every((v) => v === 0)]], [1, 0.7, 1, [true, true]]);
			expectEqual(`${where}: 7.3 числа смен: константы и функции времени`, [A.CHANGE_SEC, A.PRICE_SEC, A.SLIDER_SEC, A.PULSE_SEC, A.BLINK_MIN, [A.pulse(0, true), A.pulse(0.3, true), A.pulse(0.9, true)], A.zoneText(0), A.zoneText(3), A.zoneText(-5), A.zoneText(5.5), A.mixColor('#000000', '#FFFFFF', 0.5), A.withAlpha ? A.withAlpha('#FF0000', 0.5) : I.withAlpha('#FF0000', 0.5)], [0.7, 0.3, 0.3, 1.2, 0.25, [0.5, 1, 0], 'UTC', 'UTC+3', 'UTC-5', 'UTC+5:30', '#808080', 'rgba(255,0,0,0.5)']);
		}

		// Собранная «Сцена» 0.2 отдаёт каталог и рисование (именованные экспорты scene.js).
		const sceneFile = path.join(distr, 'streamScene@0.2', 'scene.js');
		if (!(await exists(sceneFile))) notes.push(`${where}: сборка streamScene@0.2 отсутствует — именованные экспорты scene.js не сверены (частная сборка или npm run plug:build streamScene)`);
		else {
			const S2 = await import(pathToFileURL(sceneFile).href + '?case=sceneBadge');
			expectEqual(`${where}: scene.js 0.2 экспортирует каталог видов, рисование иконки и смены; каталог тот же, что в исходнике`, [typeof S2.drawBadge, typeof S2.drawIcon, typeof S2.badgeKinds, JSON.stringify(S2.badgeKinds) === JSON.stringify(K.badgeKinds), S2.badgeKinds.length, S2.BADGE_COLORS_DEFAULT.up], ['function', 'function', 'object', true, 8, '#22E3A1']);
		}
		notes.push(`${where}: размеры видов (px): ${K.badgeKinds.map((k) => `${k.kind} ${k.size.w}×${k.size.h}`).join(', ')}; записей в кадре цены: ${draw('price').length} вызовов`);
	} finally {
		if (saved) Object.defineProperty(globalThis, 'Path2D', saved);
		else delete globalThis.Path2D;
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
	const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'scene-badge-'));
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
	await sceneBadgeCase(t);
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
