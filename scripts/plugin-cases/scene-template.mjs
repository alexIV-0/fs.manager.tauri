// Подстановки данных источника (openspec/changes/add-scene-widgets, задачи 2.1, 2.2; design Д12): общий `kit/text/`
// (числа без Intl и шаблон «пустая переменная уходит с разделителем» — из плагина «График») и грамматика сцены
// (`plugins-dev/streamScene/bind.ts`). Без браузера и сети: источник — поддельные данные и настоящий каталог
// графика из сборки (`signalCatalog`).
//   2.1  `kit/text/format.ts` и `kit/text/template.ts` — те же числа и тексты, что у графика (сверка с исходниками
//        графика на таблице входов; импорты графика не переключены — ждёт add-chart-3d 6.2);
//   2.2  `{имя}`, `{слой.имя}` (id с `~`), `{имя:N}`, `{имя:raw}`, `{{` / `}}`; форматы каталога: `price` (знаков
//        `priceDigits`), `signedPrice`, `percent`, `signedPercent`, `integer`, `number`, `duration`, `time`, `text`,
//        `boolean`, состояние — подписью каталога; EN / RU; `null` — «—»; пустой текст уходит с разделителем;
//        незнакомое имя — как написано, с предупреждением; источники шаблона (`templateSources`) — для опроса.
// Запуск: `npm run plugins:check` или `node scripts/plugin-cases/scene-template.mjs`.

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'sceneTemplate';
const HOUR = 3_600_000;
const MIN = 60_000;
const S = 1_000;
const T0 = Date.UTC(2026, 11, 22, 9, 30, 45);

/** Поддельный источник: числа и состояния — как отдаёт график (`signals(frame)`), каталог — настоящий. */
function fakeSource(catalog, over = {}) {
	const values = {
		price: 87123.45,
		priceDigits: 2,
		tick: 'up',
		change24: 450.12,
		change24pct: 0.52,
		emaFast: 87100.5,
		emaSlow: 87050.25,
		rsi: 62.34,
		atr: 85.4,
		weatherRatio: 1.23,
		bbUpper: 87300.125,
		bbBandwidth: 4.5,
		bbPercentB: 0.987,
		swingHigh: 87500,
		swingLow: 86800,
		liveHigh: 87150,
		liveLow: 87090,
		atWindowHigh: false,
		atWindowLow: false,
		marketOpen: true,
		candleOpenTime: T0 - 45 * S,
		time: T0,
		countdown: 42,
		intervalMs: 60_000,
		point: 0.01,
		quoteAsset: 'USDT',
		symbol: 'BTCUSDT',
		name: 'BTC / USDT',
		source: 'Binance',
		interval: '1m',
		delay: '',
		...over,
	};
	const states = { tick: 'up', changeBasis: '24h', trend: 'bull', heat: 'hot', weather: 'storm', squeeze: 'off', feed: 'live' };
	return { signals: { ready: true, values, states, changes: {}, events: [] }, catalog };
}

export default async function sceneTemplateCase(t) {
	const { root, distr, fail, expectEqual, exists, notes, loadTs } = t;
	const where = ID;
	const F = await loadTs('kit/text/format.ts', 'scene-template-format');
	const T = await loadTs('kit/text/template.ts', 'scene-template-template');
	const B = await loadTs('plugins-dev/streamScene/bind.ts', 'scene-template-bind');
	// Исходники графика — только для сверки (читаются, не меняются).
	const CF = await loadTs('plugins-dev/chart/render/format.ts', 'scene-template-chart-format');
	const CT = await loadTs('plugins-dev/chart/texts.ts', 'scene-template-chart-texts');

	// ── 2.1 kit/text = числа и шаблоны графика ────────────────────────────────────────────────────
	{
		let gaps = 0;
		const samples = [];
		for (const v of [0, 1, -1, 1234.5, 45480.5, 1e-8, 87123.45, -9876543.21, 12, 1e6]) for (const d of [0, 1, 2, 5, 8]) for (const lang of ['ru', 'en']) if (F.formatNumber(v, d, lang) !== CF.formatNumber(v, d, lang)) gaps++;
		for (const r of [0, 0.0052, -0.0031, 1, -1]) for (const lang of ['ru', 'en']) if (F.formatChange(r, lang) !== CF.formatChange(r, lang)) gaps++;
		for (const s of [0.01, 1e-8, 1, 0.5, 123]) if (F.decimalsOf(s) !== CF.decimalsOf(s) || F.significantDecimals(s) !== CF.significantDecimals(s)) gaps++;
		for (const off of [0, 3, -5, 5.5]) {
			if (JSON.stringify(F.partsOf(T0, off)) !== JSON.stringify(CF.partsOf(T0, off))) gaps++;
			for (const sec of [true, false]) if (F.timeText(T0, off, sec) !== CF.timeText(T0, off, sec)) gaps++;
			for (const lang of ['ru', 'en']) if (F.dateText(T0, off, lang) !== CF.dateText(T0, off, lang) || F.monthText(T0, off, lang) !== CF.monthText(T0, off, lang)) gaps++;
			if (F.yearText(T0, off) !== CF.yearText(T0, off)) gaps++;
		}
		const vars = { source: 'Binance', name: 'Биткоин', symbol: 'BTCUSDT', interval: '1m', delay: '', fullname: 'Биткоин · Тезер' };
		const templates = ['{name}', '{fullname} · {interval}', '{source} · {interval}', '{delay} · {interval}', '{source}, {delay} и {interval}', '{symbol} {delay}', '{unknown} {name}', 'нет переменных', '', '{name}{delay}', 'a{delay}b{name}c{delay}d', '{name}{name}', '{delay}{delay}', 'x {source} | {interval} y', '{ delay }', '{name', '{source}{name}'];
		for (const tpl of templates) for (const d of ['', 'задержка 15 мин']) if (T.fillTemplate(tpl, { ...vars, delay: d }) !== CT.fillTemplate(tpl, { ...vars, delay: d })) gaps++;
		for (const tpl of templates) if (T.fillTemplate(tpl, { source: '', name: '', symbol: '', interval: '', delay: '', fullname: '' }) !== CT.fillTemplate(tpl, { source: '', name: '', symbol: '', interval: '', delay: '', fullname: '' })) gaps++;
		expectEqual(`${where}: 2.1 kit/text — числа, даты и шаблон совпадают с исходниками графика на таблице входов (расхождений 0)`, gaps, 0);
		samples.push(F.formatNumber(87123.45, 2, 'ru'), F.formatNumber(87123.45, 2, 'en'), F.formatChange(0.0052, 'en'), F.formatChange(0.0052, 'ru'), T.fillTemplate('{fullname} · {interval}', vars));
		notes.push(`${where}: 2.1 числа графика: ${samples.slice(0, 4).join(' | ')}; шаблон: ${samples[4]}; RU-разряды — обычный пробел U+0020, как у графика`);
	}

	// ── 2.2 подстановки сцены ─────────────────────────────────────────────────────────────────────
	const line = JSON.parse(await (await import('fs/promises')).readFile(path.join(root, 'plugins-dev', 'chart', 'plugin.json'), 'utf8')).version;
	const chartFile = path.join(distr, `chart@${line}`, 'layer.js');
	if (!(await exists(chartFile))) return fail(where, `нет сборки chart@${line} — каталог графика нужен для сверки`);
	const catalog = (await import(pathToFileURL(chartFile).href + '?case=sceneTemplate')).signalCatalog;
	const src = fakeSource(catalog);
	const ctx = (over = {}) => ({ lang: 'en', source: src, byId: () => null, utcOffset: 0, ...over });
	const fill = (tpl, over, source = src) => B.fillSignals(tpl, ctx({ source, ...over }));
	// Форматы по каталогу: id → формат.
	const fmt = Object.fromEntries(catalog.map((d) => [d.id, d.format ?? d.kind]));
	expectEqual(`${where}: каталог графика — форматы, на которые опираются подстановки`, [fmt.price, fmt.change24, fmt.change24pct, fmt.rsi, fmt.weatherRatio, fmt.bbBandwidth, fmt.countdown, fmt.time, fmt.marketOpen, fmt.trend, fmt.delay], ['price', 'signedPrice', 'signedPercent', 'integer', 'number', 'percent', 'duration', 'time', 'boolean', 'state', 'text']);

	expectEqual(`${where}: 2.2 цена — знаков priceDigits источника, разряды EN / RU`, [fill('{price}').text, fill('{price}', { lang: 'ru' }).text, fill('{price}', { source: fakeSource(catalog, { priceDigits: 4 }) }).text], ['87,123.45', '87 123,45', '87,123.4500']);
	expectEqual(`${where}: 2.2 проценты — «+0.52%» / «+0,52 %», без знака — «4.50%», изменение ценой — со знаком и типографским минусом`, [fill('{change24pct}').text, fill('{change24pct}', { lang: 'ru' }).text, fill('{bbBandwidth}').text, fill('{bbBandwidth}', { lang: 'ru' }).text, fill('{change24}').text, fill('{change24}', { source: fakeSource(catalog, { change24: -450.5 }) }).text, fill('{change24pct}', { source: fakeSource(catalog, { change24pct: -0.5 }) }).text], ['+0.52%', '+0,52 %', '4.50%', '4,50 %', '+450.12', '−450.50', '−0.50%']);
	expectEqual(`${where}: 2.2 целое, число каталога, «{имя:N}», raw`, [fill('{rsi}').text, fill('{weatherRatio}').text, fill('{bbPercentB}').text, fill('{rsi:1}').text, fill('{rsi:1}', { lang: 'ru' }).text, fill('{price:raw}').text, fill('{price:0}').text, fill('{emaFast}').text], ['62', '1.23', '0.99', '62.3', '62,3', '87123.45', '87,123', '87,100.50']);
	expectEqual(`${where}: 2.2 длительность — «м:сс», от часа «ч:мм:сс»; время — ЧЧ:ММ:СС по поясу`, [fill('{countdown}').text, fill('{countdown}', { source: fakeSource(catalog, { countdown: 3725 }) }).text, fill('{countdown}', { source: fakeSource(catalog, { countdown: 65 }) }).text, fill('{candleOpenTime}').text, fill('{candleOpenTime}', { utcOffset: 3 }).text, fill('{time}', { utcOffset: -5 }).text], ['0:42', '1:02:05', '1:05', '09:30:00', '12:30:00', '04:30:45']);
	expectEqual(`${where}: 2.2 состояние — подпись каталога на языке слоя; состояния нет — подпись none; текст и булево`, [fill('{trend}').text, fill('{trend}', { lang: 'ru' }).text, fill('{weather}', { lang: 'ru' }).text, fill('{heat}').text, fill('{trend}', { source: fakeSource(catalog) }).text, fill('{trend}', { source: { signals: { ready: true, values: {}, states: {}, changes: {}, events: [] }, catalog } }).text, fill('{trend}', { source: { signals: { ready: true, values: {}, states: {}, changes: {}, events: [] }, catalog }, lang: 'ru' }).text, fill('{marketOpen}').text, fill('{marketOpen}', { lang: 'ru' }).text, fill('{atWindowHigh}', { lang: 'ru' }).text, fill('{symbol} {interval}').text], ['bull', 'быки', 'шторм', 'hot', 'bull', 'none', 'тренда нет', 'yes', 'да', 'нет', 'BTCUSDT 1m']);
	expectEqual(`${where}: 2.2 скобки: ` + '`{{x}}`' + ` → ` + '`{x}`' + `, одна скобка и незакрытая — как написаны`, [fill('{{x}}').text, fill('{{ {price} }}').text, fill('a { b').text, fill('a } b').text, fill('{price').text], ['{x}', '{ 87,123.45 }', 'a { b', 'a } b', '{price']);
	expectEqual(`${where}: 2.2 «{слой.имя}» — значение другого слоя по id (id с ~); слоя нет — как написано, с предупреждением; слой есть, данных ещё нет — прочерк`, [
		fill('{chart2.price}', { byId: (id) => (id === 'chart2' ? fakeSource(catalog, { price: 99.5 }) : null) }).text,
		fill('{nest~chart.rsi}', { byId: (id) => (id === 'nest~chart' ? fakeSource(catalog, { rsi: 71.2 }) : null) }).text,
		fill('{chart2.price}').text,
		fill('{chart2.price}').warnings,
		fill('{late.price}', { byId: (id) => (id === 'late' ? { signals: null, catalog } : null) }).text,
	], ['99.50', '71', '{chart2.price}', ['«{chart2.price}»: нет слоя-источника «chart2» — оставлено как написано'], '—']);
	expectEqual(`${where}: 2.2 без источника, незнакомое имя и негодный формат — как написано, с предупреждением`, [
		fill('{price} {foo} {price:x}', { source: null }).text,
		fill('{price} {foo} {price:x}', { source: null }).warnings,
		fill('{foo} {price}').text,
		fill('{foo}').warnings,
		fill('{price:x}').text,
		fill('{price:x}').warnings,
		fill('{rsi:1:2}').text,
	], ['{price} {foo} {price:x}', ['«{price}»: у слоя не задан источник — оставлено как написано', '«{foo}»: у слоя не задан источник — оставлено как написано', '«{price:x}»: незнакомый формат «:x» — оставлено как написано'], '{foo} 87,123.45', ['«{foo}»: источник не отдаёт «foo» — оставлено как написано'], '{price:x}', ['«{price:x}»: незнакомый формат «:x» — оставлено как написано'], '{rsi:1:2}']);
	expectEqual(`${where}: 2.2 пусто: число null — «—»; пустой текст уходит вместе с разделителем (правило заголовка графика); текст с буквами остаётся`, [
		fill('{price}', { source: fakeSource(catalog, { price: null }) }).text,
		fill('{price} · {rsi}', { source: fakeSource(catalog, { price: null }) }).text,
		fill('{source} · {delay} · {interval}').text,
		fill('{delay}, {interval}').text,
		fill('{source} {delay} ({interval})').text,
		fill('{delay}{delay}').text,
	], ['—', '— · 62', 'Binance · 1m', '1m', 'Binance (1m)', '']);
	{
		const partial = { signals: { ready: false, values: {}, states: {}, changes: {}, events: [] }, catalog };
		const r = fill('{price} {rsi}', { source: partial });
		expectEqual(`${where}: 2.2 имя есть в каталоге, данных ещё нет — прочерк без предупреждения`, [r.text, r.warnings], ['— —', []]);
	}
	// Свои значения слоя (у плашки live — clock, zone) важнее источника.
	expectEqual(`${where}: 2.2 значения самого слоя (у плашки live — clock, zone) важнее источника`, B.fillSignals('{price} {zone}', ctx(), { zone: 'UTC', price: 1 }).text, '1 UTC');
	expectEqual(`${where}: 2.2 источники шаблона — id слоёв из «{слой.имя}» (с ~), без повторов; имена без слоя`, [B.templateSources('{price} {chart2.price} {a~b.rsi} {chart2.rsi:1} {price}'), B.templateSources('{price} {delay}')], [['chart2', 'a~b'], []]);
	notes.push(`${where}: 2.2 примеры: «${fill('BTC {price} · RSI {rsi}').text}», «${fill('BTC {price} · RSI {rsi}', { lang: 'ru' }).text}», «${fill('{name} {change24pct} · свеча закроется через {countdown}', { lang: 'ru' }).text}»`);

	// Собранная «Сцена» 0.2 отдаёт те же функции (именованные экспорты scene.js).
	const sceneFile = path.join(distr, 'streamScene@0.2', 'scene.js');
	if (!(await exists(sceneFile))) notes.push(`${where}: сборка streamScene@0.2 отсутствует — именованные экспорты scene.js не сверены (частная сборка или npm run plug:build streamScene)`);
	else {
		const S2 = await import(pathToFileURL(sceneFile).href + '?case=sceneTemplate');
		expectEqual(`${where}: scene.js 0.2 экспортирует подстановки (fillSignals, formatSignal, durationText, templateSources) и читает каталог`, [typeof S2.fillSignals, typeof S2.formatSignal, typeof S2.durationText, typeof S2.templateSources, S2.fillSignals('{price}', ctx({ source: { signals: src.signals, catalog: S2.readCatalog(catalog) } })).text], ['function', 'function', 'function', 'function', '87,123.45']);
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
	const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'scene-template-'));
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
	await sceneTemplateCase(t);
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
