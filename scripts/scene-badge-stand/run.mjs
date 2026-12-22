#!/usr/bin/env node
// Стенд плашек (openspec/changes/add-scene-widgets, задача 7.4): пример сцены v2 с живым BTCUSDT 1m две минуты
// в Chrome без окна (playwright из кеша npx), хозяин — браузерный (fetch и WebSocket браузера, сеть до Binance).
// Сверяет числа плашек с ярлыком цены графика в тех же кадрах, меряет время кадра и пишет снимки (числа) в results/.
//
//   node scripts/scene-badge-stand/run.mjs                        # 120 с, сборки из distr-plugins
//   node scripts/scene-badge-stand/run.mjs --seconds 20           # короче
//   node scripts/scene-badge-stand/run.mjs --scene-build <папка streamScene@0.2> --chart-build <папка chart@0.2>
//   ключи: --headed (Chrome с окном)
// Нужна сеть до api.binance.com и stream.binance.com; без неё кадры будут с прочерками — стенд это покажет.

import fs from 'fs';
import http from 'http';
import path from 'path';
import { createRequire } from 'module';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const DISTR = path.join(ROOT, 'distr-plugins');
const args = { seconds: 120, headed: false, sceneBuild: null, chartBuild: null, source: '' };
for (let i = 2; i < process.argv.length; i++) {
	const k = process.argv[i];
	const next = () => process.argv[++i];
	if (k === '--seconds') args.seconds = Number(next());
	else if (k === '--headed') args.headed = true;
	else if (k === '--scene-build') args.sceneBuild = path.resolve(next());
	else if (k === '--chart-build') args.chartBuild = path.resolve(next());
	else if (k === '--source') args.source = next();
	else throw new Error(`неизвестный ключ ${k}`);
}
const sceneLine = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins-dev/streamScene/plugin.json'), 'utf8')).version;
const chartLine = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins-dev/chart/plugin.json'), 'utf8')).version;
const sceneBuild = args.sceneBuild ?? path.join(DISTR, `streamScene@${sceneLine}`);
const chartBuild = args.chartBuild ?? path.join(DISTR, `chart@${chartLine}`);
for (const [label, dir, file] of [['scene', sceneBuild, 'scene.js'], ['chart', chartBuild, 'layer.js']]) if (!fs.existsSync(path.join(dir, file))) throw new Error(`нет ${path.join(dir, file)}`);
const example = path.join(ROOT, 'scripts/plugin-cases/fixtures/stream-scene-v2.example.json');
const resultsDir = path.join(HERE, 'results');

const TYPES = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.part.js': 'text/javascript' };
const server = http.createServer((req, res) => {
	const url = new URL(req.url ?? '/', 'http://x');
	const send = (file) => {
		if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
			res.writeHead(404);
			res.end();
			return;
		}
		res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
		res.end(fs.readFileSync(file));
	};
	if (url.pathname === '/') return send(path.join(HERE, 'page.html'));
	if (url.pathname === '/example.json') return send(example);
	// /b/streamScene@0.2/scene.js, /b/chart@0.2/view3d.part.js
	const m = /^\/b\/([^/]+)\/(.+)$/.exec(url.pathname);
	if (!m) return send('');
	const build = m[1] === `streamScene@${sceneLine}` ? sceneBuild : m[1] === `chart@${chartLine}` ? chartBuild : null;
	if (!build) return send('');
	return send(path.join(build, decodeURIComponent(m[2])));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let pw = null;
const dirs = execSync(`find ${process.env.HOME}/.npm/_npx -maxdepth 4 -name playwright -type d`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
for (const d of dirs) {
	try {
		pw = createRequire(path.join(d, '..', '/'))('playwright');
		if (pw?.chromium) break;
	} catch {}
	// следующий
}
if (!pw?.chromium) {
	console.error('playwright не найден в кеше npx');
	server.close();
	process.exit(2);
}
const browser = await pw.chromium.launch({ channel: 'chrome', headless: !args.headed, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log(`ошибка страницы: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') console.log(`консоль: ${m.text().slice(0, 200)}`); });
const t0 = Date.now();
await page.goto(`http://127.0.0.1:${port}/?seconds=${args.seconds}&source=${encodeURIComponent(args.source)}`);
const result = await page.evaluate(() => window.__stand);
await browser.close();
server.close();
if (result.error) {
	console.error(`стенд упал: ${result.error.slice(0, 1500)}`);
	process.exit(1);
}
fs.mkdirSync(resultsDir, { recursive: true });
const file = path.join(resultsDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(file, JSON.stringify({ ...result, frames: result.frames.filter((f) => f.n % 30 === 0) }, null, 1));
const frames = result.frames;
const withBoth = frames.filter((f) => f.badgePrice && f.tagPrice);
const equal = withBoth.filter((f) => f.badgePrice.replace(/\s/g, '') === f.tagPrice.replace(/\s/g, ''));
const ms = frames.map((f) => f.ms).sort((a, b) => a - b);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
// Расхождения: сколько, на сколько (цена), how long — самая длинная серия подряд.
const num = (t) => Number(String(t).replace(/[^\d.-]/g, ''));
const diffs = withBoth.filter((f) => f.badgePrice.replace(/\s/g, '') !== f.tagPrice.replace(/\s/g, ''));
let streak = 0;
let longest = 0;
for (const f of withBoth) {
	streak = f.badgePrice.replace(/\s/g, '') === f.tagPrice.replace(/\s/g, '') ? 0 : streak + 1;
	longest = Math.max(longest, streak);
}
const abs = diffs.map((f) => Math.abs(num(f.badgePrice) - num(f.tagPrice)));
console.log(`  расхождения: ${diffs.length} кадров (${Math.round((diffs.length / Math.max(1, withBoth.length)) * 1000) / 10} %), разница цены — медиана ${abs.length ? abs.sort((a, b) => a - b)[Math.floor(abs.length / 2)] : 0}, максимум ${abs.length ? abs.at(-1) : 0}; самая длинная серия ${longest} кадров; первые расхождения: ${diffs.slice(0, 3).map((f) => `#${f.n} ${f.badgePrice} / ${f.tagPrice}`).join('; ')}`);
const errs = frames.filter((f) => f.errors.length);
const dashes = frames.filter((f) => !f.badgePrice || f.badge.includes('—'));
console.log(`стенд плашек: ${result.seconds} с, источник плашек — ${result.source}; кадров ${frames.length} (${Math.round(frames.length / result.seconds)} /с), GPU ${result.gpu}, ready ${result.readyMs} мс, предупреждений ${result.ready.warnings.length}`);
console.log(`  кадр: среднее ${Math.round(mean(ms) * 100) / 100} мс, медиана ${ms[Math.floor(ms.length / 2)]}, 95 % ${ms[Math.floor(ms.length * 0.95)]}, максимум ${ms.at(-1)}`);
console.log(`  цена: плашка и ярлык в одном кадре — ${withBoth.length}, совпало ${equal.length}; кадров с ошибками слоёв ${errs.length}; с прочерками ${dashes.length}`);
console.log(`  последние: плашка «${frames.at(-1)?.badgePrice}», ярлык «${frames.at(-1)?.tagPrice}»; тексты плашек: ${JSON.stringify(frames.at(-1)?.badge)}`);
console.log(`  рамки (яркие пиксели %, их яркость): ${JSON.stringify(result.boxes)}`);
if (result.log.length) console.log(`  журнал (${result.logCount}): ${result.log.slice(0, 6).map((l) => `${l[0]}: ${l[1]}`).join(' | ')}`);
console.log(`итог записан: ${path.relative(ROOT, file)} (${Math.round((Date.now() - t0) / 1000)} с)`);
process.exit(withBoth.length && equal.length === withBoth.length ? 0 : 3);
