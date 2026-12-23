// Проба линий индикаторов в 3D в настоящем браузере (openspec/changes/add-chart-3d, 6.2): помощник случая
// `world3d.mjs`, не случай. «Den 3D» на поддельных свечах рендерится в Chrome без окна (WebGL2, настоящая GPU),
// страница читает пиксели числами — никаких картинок:
//   fill   — альфа заливки полосы (красная, 60 %) по столбцам кадра от дальнего конца к ближнему: без тумана
//            (`off`) и с туманом «Растворять» 9–25 (`fade`) — на прозрачном фоне, без пола и свечения;
//   far    — дальняя зона (дальше 8-й свечи окна, глубина больше «Туман до»): кадр с линиями против того же кадра
//            без линий — сколько пикселей отличаются: туман «Растворять» растворяет линии вместе со свечами;
//   repeat — кадр с линиями дважды: одни ли пиксели;
//   cost   — вызовы, треугольники и время мира: с линиями и без.
// playwright — из кеша npx (как `_world3d-probe.mjs`); нет его или Chrome — { skipped }.

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const W = 1920;
const H = 1080;

export const LINES_PAGE = `<!doctype html><meta charset="utf-8"><title>lines3d probe</title>
<script type="module">
// Сборка грузится внутри пробы: window.__probe объявляется сразу, хозяин ждёт обещание.
let chart, den;
const MIN = 60000, T0 = Date.UTC(2026, 11, 20), T = 20, W = ${W}, H = ${H};
// 400 минутных свечей: случайное блуждание с зерном; каждые 60 свечей — своё волнение и дрейф, чтобы полоса
// сжималась и раскрывалась.
let seed = 20261222;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const candles = [];
let price = 1.07, vol = 0.0004, drift = 0;
for (let i = 0; i < 400; i++) {
	if (i % 60 === 0) { vol = 0.00012 + rnd() * 0.0009; drift = (rnd() - 0.5) * 0.0005; }
	const o = price;
	let h = o, l = o;
	for (let k = 0; k < 12; k++) { price += (gauss() * vol) / Math.sqrt(12) + drift / 12; h = Math.max(h, price); l = Math.min(l, price); }
	candles.push({ t: T0 + i * MIN, o, c: price, h: h + 0.00002, l: l - 0.00002, v: 10 + Math.floor(rnd() * 50) });
}
const instrument = { source: 'binance', group: 'spot', symbol: 'EURUSDT', interval: '1m', title: 'EUR / USDT', tick: 0.00001 };
const out = { log: [], error: null };
const env = { host: 'site', live: false, signal: new AbortController().signal, log: (l, t) => out.log.push(l + ': ' + t), fetch: async () => ({ ok: false, status: 0, text: async () => '' }), loadPart: (part) => import('/b/after/chart@0.2/' + part + '.part.js') };
/** Свечи окна (от дальнего конца), между которыми меряется альфа заливки: семь столбцов от дальней части полосы к ближней. */
const FILL_COLS = [21, 27, 33, 39, 45, 51, 57];
const draw = async (style) => {
	const c = document.createElement('canvas');
	c.width = W; c.height = H;
	const ctx = c.getContext('2d');
	const inst = await chart.default.create({ instrument, mode: 'interval', candles, from: candles[0].t, to: candles[candles.length - 1].t + MIN, duration: 30, style, measure: true }, env);
	const times = [];
	for (let i = 0; i < 4; i++) {
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, W, H);
		const t0 = performance.now();
		inst.draw(ctx, { t: T, now: 0, width: W, height: H, pixelRatio: 1 });
		times.push(performance.now() - t0);
	}
	const data = ctx.getImageData(0, 0, W, H).data;
	// Границы дальней зоны по экрану: 5-я свеча окна (глубина ≈ 27 — за «Туман до» с запасом) и 8-я (≈ 26, у самого края).
	const at = (k) => inst.project3d('chart', [(k - 63) * 0.42, 2, 0])?.x ?? 0;
	const x5 = at(5);
	const x8 = at(8);
	// Столбцы замера альфы заливки — между свечами (там полоса видна целиком), от дальнего конца полосы к ближнему:
	// полоса считается с 20-го значения окна, поэтому первая пара — 21-я и 22-я свечи. Координаты — по проекции
	// свечей кадра, а не фиксированные пиксели: с 2026-12-23 график стоит правее (шкала вплотную к цене).
	const xs = FILL_COLS.map((k) => Math.round((at(k) + at(k + 1)) / 2));
	const stats = inst.stats3d();
	const ids = inst.elements().map((e) => e.id);
	inst.dispose();
	return { data, stats, ids, x5, x8, xs, times };
};
window.__probe = (async () => {
	try {
		chart = await import('/b/after/chart@0.2/layer.js');
		den = chart.presets.find((p) => p.id === 'den3d').style;
		const base = { ...den, titleShowChange: false };
		const w = base.world;
		// Заливка в чистом виде: прозрачный фон, без пола и свечения; туман выключен и «Растворять» пресета (9–25).
		// Свечи — нитевидные, без сетки и линии цены: в столбце замера остаются только заливка и кромки полосы. С обычными
		// тел (края тела — вертикальная линия одной альфы на всю высоту свечи) самое частое значение столбца бывало краем
		// свечи, а не заливкой.
		const rawStyle = (fogOn) => ({ ...base, emaShow: false, bbColor: '#FF0000', bbFillOpacity: 60, world: { ...w, objects: w.objects.map((o) => (o.type === 'chart' ? { ...o, props: { ...o.props, width: 0.01, wick: 0.01, gridLines: false, priceLine: false } } : o)), floor: { ...w.floor, visible: false }, fog: { ...w.fog, visible: fogOn }, post: { ...w.post, bloom: { ...w.post.bloom, enabled: false } }, environment: { ...w.environment, background: { kind: 'transparent', colors: ['#000000', '#000000'] } } } });
		// Альфа заливки по столбцам (от дальнего конца к ближнему): самое частое значение среди пикселей полосы (альфа 1…250)
		// в столбце — ровно внутренность заливки. Медиана и максимум не годятся: в столбец попадают кромки (альфа 115),
		// сглаженные края и свечи с прозрачными краями — на дальнем конце, где полоса узкая, они перевешивали (83 / 75).
		const alphaCols = (data, xs) => xs.map((x) => {
			const counts = new Map();
			for (let y = 200; y < 950; y += 2) {
				const a = data[(y * W + x) * 4 + 3];
				if (a > 0 && a < 250) counts.set(a, (counts.get(a) ?? 0) + 1);
			}
			let best = null;
			let bestN = 0;
			for (const [a, n] of [...counts].sort((p, r) => p[0] - r[0])) if (n >= bestN) { best = a; bestN = n; }
			return best;
		});
		// Туман камеру не двигает: столбцы одни у обоих кадров.
		const plainDraw = await draw(rawStyle(false));
		out.fill = { off: alphaCols(plainDraw.data, plainDraw.xs), fade: alphaCols((await draw(rawStyle(true))).data, plainDraw.xs), cols: plainDraw.xs };
		// Дальняя зона с туманом «Растворять»: кадр пресета с линиями и тот же без линий.
		const withLines = await draw(base);
		const noLines = await draw({ ...base, emaShow: false, bbShow: false });
		let farDiff = 0, farMax = 0, edgeDiff = 0, edgeMax = 0, nearDiff = 0;
		const farPixels = [];
		for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
			const o = (y * W + x) * 4;
			const d = Math.max(Math.abs(withLines.data[o] - noLines.data[o]), Math.abs(withLines.data[o + 1] - noLines.data[o + 1]), Math.abs(withLines.data[o + 2] - noLines.data[o + 2]), Math.abs(withLines.data[o + 3] - noLines.data[o + 3]));
			if (!d) continue;
			if (x < withLines.x5) {
				farDiff++;
				if (d > farMax) farMax = d;
				// Первые отличия — где и какие (для разбора): x, y, цвет с линиями и без.
				if (farPixels.length < 5) farPixels.push([x, y, [...withLines.data.slice(o, o + 4)], [...noLines.data.slice(o, o + 4)]]);
			} else if (x < withLines.x8) { edgeDiff++; if (d > edgeMax) edgeMax = d; }
			else nearDiff++;
		}
		out.far = { x5: withLines.x5, pixels: Math.round(withLines.x5) * H, diff: farDiff, max: farMax, x8: withLines.x8, edgeDiff, edgeMax, nearDiff, farPixels };
		out.ids = withLines.ids;
		const again = await draw(base);
		let same = true;
		for (let i = 0; i < again.data.length; i++) if (again.data[i] !== withLines.data[i]) { same = false; break; }
		out.repeat = same;
		out.cost = { lines: withLines.stats, plain: noLines.stats };
	} catch (e) {
		out.error = String(e?.stack ?? e);
	}
	return out;
})();
</script>`;

async function findPlaywright(home) {
	const base = path.join(home, '.npm', '_npx');
	if (!(await fs.stat(base).catch(() => null))?.isDirectory()) return null;
	for (const dir of await fs.readdir(base)) {
		const pkg = path.join(base, dir, 'node_modules', 'playwright', 'package.json');
		if (!(await fs.stat(pkg).catch(() => null))?.isFile()) continue;
		try {
			const mod = createRequire(pkg)(path.dirname(pkg));
			if (mod.chromium) return mod;
		} catch {
			// эта копия не грузится — следующая
		}
	}
	return null;
}

/** Проба линий: `builds.after` — папка сборки chart (копируется во временную папку проверки). */
export async function runLinesProbe({ tmp, builds, home = process.env.HOME }) {
	const work = path.join(tmp, 'world3d-lines-probe');
	await fs.rm(work, { recursive: true, force: true });
	await fs.mkdir(path.join(work, 'b'), { recursive: true });
	await fs.cp(builds.after, path.join(work, 'b', 'after', 'chart@0.2'), { recursive: true });
	await fs.writeFile(path.join(work, 'index.html'), LINES_PAGE);
	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', 'http://x');
		const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
		const file = path.resolve(work, rel);
		if (!file.startsWith(work + path.sep) || !(await fs.stat(file).catch(() => null))?.isFile()) {
			res.writeHead(404);
			res.end();
			return;
		}
		res.writeHead(200, { 'Content-Type': rel.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript', 'Cache-Control': 'no-store' });
		fs.readFile(file).then((body) => res.end(body));
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	const port = server.address().port;
	try {
		const playwright = await findPlaywright(home);
		if (!playwright) return { skipped: 'playwright не найден в кеше npx' };
		const browser = await playwright.chromium.launch({ channel: 'chrome', headless: true });
		try {
			const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
			page.on('pageerror', (e) => console.log(`ошибка страницы: ${e.message}`));
			await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
			const result = await page.evaluate(() => window.__probe);
			return result ?? { error: 'страница не дала результата (см. ошибку страницы)' };
		} finally {
			await browser.close();
		}
	} finally {
		server.close();
	}
}
