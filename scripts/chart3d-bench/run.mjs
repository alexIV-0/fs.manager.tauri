#!/usr/bin/env node
// Стенд замера 3D-графика (openspec/changes/add-chart-3d, группа 1): «Den 3D» на записанных свечах
// BTCUSDT 1m в 1920×1080 — тот же код, что в «Графиках» сайта и в «Сцене» (layer.js + часть
// view3d.part.js, OffscreenCanvas WebGL2 → 2D). Меряет время кадра при трёх уровнях качества, две
// 3D-поверхности сразу и сколько контекстов WebGL выдерживает страница.
//
//   npm run plug:build chart
//   node scripts/chart3d-bench/run.mjs                 # Chrome (playwright) без окна, итог в консоль и в results/
//   node scripts/chart3d-bench/run.mjs --serve         # только сервер: открыть адрес в Safari (движок WKWebView)
//                                                      # на Mac mini — итог придёт сюда же и ляжет в results/
//   ключи: --port 8790, --line 0.2, --frames 300, --headed (Chrome с окном), --host 0.0.0.0 (открыть с другой машины)
//
// Окно эфира программы (скрытый WKWebView с тактом из Rust) — отдельный стенд `stream-proto`
// (вариант сцены `chart3d` — задача 1.2, пока не сделан).

import fs from 'fs';
import http from 'http';
import path from 'path';
import { createRequire } from 'module';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const DISTR = path.join(ROOT, 'distr-plugins');

const args = { port: 8790, line: '0.2', frames: 300, serve: false, headed: false, host: '127.0.0.1' };
for (let i = 2; i < process.argv.length; i++) {
	const k = process.argv[i];
	const next = () => process.argv[++i];
	if (k === '--port') args.port = Number(next());
	else if (k === '--line') args.line = next();
	else if (k === '--frames') args.frames = Number(next());
	else if (k === '--serve') args.serve = true;
	else if (k === '--headed') args.headed = true;
	else if (k === '--host') args.host = next();
	else throw new Error(`неизвестный ключ ${k}`);
}
const build = path.join(DISTR, `chart@${args.line}`);
if (!fs.existsSync(path.join(build, 'view3d.part.js'))) throw new Error(`нет ${build}/view3d.part.js — npm run plug:build chart`);
const resultsDir = path.join(HERE, 'results');

const TYPES = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.json': 'application/json' };
let resolveResult;
const gotResult = new Promise((r) => (resolveResult = r));
const server = http.createServer((req, res) => {
	const url = new URL(req.url ?? '/', 'http://x');
	if (req.method === 'POST' && url.pathname === '/result') {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			fs.mkdirSync(resultsDir, { recursive: true });
			const file = path.join(resultsDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
			fs.writeFileSync(file, body);
			console.log(`итог записан: ${path.relative(ROOT, file)}`);
			res.end('ok');
			resolveResult(JSON.parse(body));
		});
		return;
	}
	let file = null;
	if (url.pathname === '/' || url.pathname === '/index.html') file = path.join(HERE, 'page.html');
	else if (url.pathname === '/candles.json') file = path.join(HERE, 'candles.json');
	else if (url.pathname.startsWith('/build/')) {
		const rel = decodeURIComponent(url.pathname.slice('/build/'.length));
		const p = path.resolve(DISTR, rel);
		if (p.startsWith(DISTR + path.sep)) file = p;
	}
	if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
		res.writeHead(404);
		res.end();
		return;
	}
	res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
	fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(args.port, args.host, r));
const pageUrl = `http://${args.host === '0.0.0.0' ? 'localhost' : args.host}:${args.port}/?line=${args.line}&frames=${args.frames}&report`;
console.log(`стенд: ${pageUrl}`);

if (args.serve) {
	console.log('открыть адрес в браузере (Safari — движок окна эфира); итог придёт сюда. Ctrl+C — выход.');
	await gotResult;
	server.close();
	process.exit(0);
}

// Chrome без окна (как проверка сайта): playwright из кеша npx.
let playwright = null;
try {
	const dirs = execSync(`find ${process.env.HOME}/.npm/_npx -maxdepth 4 -name playwright -type d`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
	for (const d of dirs) {
		try {
			playwright = createRequire(path.join(d, '..', '/'))('playwright');
			break;
		} catch {
			// следующий
		}
	}
} catch {
	// нет npx-кеша
}
if (!playwright) {
	console.log('playwright не найден: откройте адрес выше в Chrome сами (или --serve).');
	await gotResult;
	server.close();
	process.exit(0);
}
const browser = await playwright.chromium.launch({ channel: 'chrome', headless: !args.headed, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log(`ошибка страницы: ${e.message}`));
await page.goto(pageUrl);
const result = await gotResult;
await page.screenshot({ path: path.join(resultsDir, 'last-frame.png') });
console.log(JSON.stringify(result, null, 1));
await browser.close();
server.close();
