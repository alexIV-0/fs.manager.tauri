#!/usr/bin/env node
// Замер прототипа эфира (openspec/changes/add-stream-runner, задачи 1.3–1.4; как запускать —
// design, «Итоги прототипа»).
//
//   node scripts/stream-proto/run.mjs                 # 1.3: 10 минут на локальный приёмник
//   node scripts/stream-proto/run.mjs --minutes 120   # 1.4: 2 часа, с подсказками по фазам окна и экрана
//   node scripts/stream-proto/run.mjs --analyze <папка прогона>   # только анализ готового прогона
//   node scripts/stream-proto/run.mjs --self-test     # проверка самого скрипта без программы (~1 мин)
//
// Нужно: открытая dev-сборка программы (`npm run tauri:dev`) — скрипт запускает прототип
// через её папку-«почтовый ящик» `<app_data>/stream-proto/inbox/` (только debug). Кнопка в
// главном окне не нужна.
//
// Что делает: поднимает приёмник `ffmpeg -listen 1 -i rtmp://127.0.0.1:1935/live/test -c copy
// proto.flv`, держит машину бодрой (`caffeinate -i`), запускает прототип, раз в 5 с снимает
// CPU и память программы, WebContent окна эфира и ffmpeg (`ps`), исходящий трафик ffmpeg
// (`nettop`), размер записи; в конце — `ffprobe` и анализ рассинхрона по `proto.flv` и итог
// по критериям tasks 1.5 в `results.md` / `results.json` папки прогона.
//
// Ключи: --minutes N, --kbps N (1500–9000), --url rtmp://… (не локальный — без приёмника и
// анализа записи), --no-activity (без запрета App Nap), --sample-sec N, --say (подсказки
// голосом), --auto-display (гасить экран самому в фазе «экран погашен»), --out <папка>,
// --app-data <папка>, --ffmpeg <путь>, --no-hwaccel (анализ без videotoolbox).

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeRecording, analyzeRun, run } from './analyze.mjs';

// ───────────────────────────── аргументы ─────────────────────────────

function parseArgs(argv) {
	const a = { minutes: 10, kbps: 6000, url: '', sampleSec: 5 };
	for (let i = 0; i < argv.length; i++) {
		const k = argv[i];
		const next = () => argv[++i];
		switch (k) {
			case '--minutes': a.minutes = Number(next()); break;
			case '--kbps': a.kbps = Number(next()); break;
			case '--url': a.url = next(); break;
			case '--out': a.out = next(); break;
			case '--sample-sec': a.sampleSec = Number(next()); break;
			case '--app-data': a.appData = next(); break;
			case '--ffmpeg': a.ffmpeg = next(); break;
			case '--analyze': a.analyze = next(); break;
			case '--self-test': a.selfTest = true; break;
			case '--no-activity': a.noActivity = true; break;
			case '--say': a.say = true; break;
			case '--auto-display': a.autoDisplay = true; break;
			case '--no-hwaccel': a.noHwaccel = true; break;
			case '-h': case '--help': a.help = true; break;
			default: throw new Error(`неизвестный ключ ${k} (--help — список)`);
		}
	}
	return a;
}

let args;
try {
	args = parseArgs(process.argv.slice(2));
} catch (e) {
	console.error(`Ошибка: ${e.message}`);
	process.exit(1);
}
const IS_MAC = process.platform === 'darwin';
const IDENT = 'com.fsmanager.tauri.alexiv';
const APP_DATA =
	args.appData ??
	(IS_MAC
		? path.join(os.homedir(), 'Library', 'Application Support', IDENT)
		: path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), IDENT));
const EXE = process.platform === 'win32' ? '.exe' : '';
const FFMPEG = args.ffmpeg ?? path.join(APP_DATA, 'bin', `ffmpeg${EXE}`);
const FFPROBE = path.join(path.dirname(FFMPEG), `ffprobe${EXE}`);
const INBOX = path.join(APP_DATA, 'stream-proto', 'inbox');
const LOCAL_URL = 'rtmp://127.0.0.1:1935/live/test';
const AUDIO_KBPS = 128;

// Фазы 1.4 (по 10 минут — перекрытое окно, погашенный и заблокированный экран; остальное —
// главное окно свёрнуто). Короткий прогон — одна фаза.
const LONG_PLAN = [
	{ atMin: 0, phase: 'свёрнуто', tell: 'Сверните главное окно программы. Окно эфира скрыто само.' },
	{ atMin: 10, phase: 'перекрыто', tell: 'Разверните главное окно программы и закройте его другим окном во весь экран.' },
	{ atMin: 20, phase: 'экран погашен', tell: 'Погасите экран, не блокируя: Control Shift Eject или горячий угол.', display: true },
	{ atMin: 30, phase: 'экран заблокирован', tell: 'Разбудите экран и заблокируйте его: Control Command Q.' },
	{ atMin: 40, phase: 'свёрнуто', tell: 'Разблокируйте экран и сверните главное окно программы. Дальше до конца ничего не трогать.' },
];
const SHORT_PLAN = [{ atMin: 0, phase: 'свёрнуто', tell: 'Сверните главное окно программы. Окно эфира скрыто само.' }];

// ───────────────────────────── мелочи ─────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toTimeString().slice(0, 8);
const log = (s) => console.log(`[${stamp()}] ${s}`);
const mmss = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function readJson(file) {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
}

function lastJsonLine(file) {
	try {
		const fd = fs.openSync(file, 'r');
		const size = fs.fstatSync(fd).size;
		const len = Math.min(size, 8192);
		const buf = Buffer.alloc(len);
		fs.readSync(fd, buf, 0, len, size - len);
		fs.closeSync(fd);
		const lines = buf.toString('utf8').split('\n').filter(Boolean);
		return lines.length ? JSON.parse(lines.at(-1)) : null;
	} catch {
		return null;
	}
}

function writeAtomic(file, text) {
	const tmp = `${file}.tmp-${process.pid}`;
	fs.writeFileSync(tmp, text);
	fs.renameSync(tmp, file);
}

function announce(text) {
	console.log(`\n==================== ${text}\n`);
	if (args.say && IS_MAC) spawn('say', ['-v', 'Milena', text], { stdio: 'ignore' }).on('error', () => {});
	if (IS_MAC) {
		const esc = text.replace(/["\\]/g, ' ');
		spawn('osascript', ['-e', `display notification "${esc}" with title "Прототип эфира"`], { stdio: 'ignore' }).on('error', () => {});
	}
}

function redact(url) {
	const m = /^([a-z]+:\/\/[^/]+\/[^/?#]+)\/[^?#]+/i.exec(url);
	return m ? `${m[1]}/…` : url;
}

function portListening(port) {
	if (!IS_MAC && process.platform !== 'linux') return false;
	try {
		return execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().length > 0;
	} catch {
		return false;
	}
}

function freeBytes(dir) {
	try {
		const out = execFileSync('df', ['-k', dir], { encoding: 'utf8' }).trim().split('\n').at(-1).split(/\s+/);
		return Number(out[3]) * 1024;
	} catch {
		return null;
	}
}

// ───────────────────────────── замер процессов (macOS) ─────────────────────────────

/** `ps` time «[[д-]ч:]м:сс.сс» → секунды. */
function cpuSeconds(s) {
	let days = 0;
	if (s.includes('-')) {
		const [d, r] = s.split('-');
		days = Number(d);
		s = r;
	}
	const parts = s.split(':').map(Number);
	let sec = 0;
	for (const p of parts) sec = sec * 60 + p;
	return days * 86400 + sec;
}

function psSample(pids) {
	const list = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))];
	const out = new Map();
	if (!list.length) return out;
	try {
		const text = execFileSync('ps', ['-o', 'pid=,time=,rss=', '-p', list.join(',')], { encoding: 'utf8' });
		for (const line of text.trim().split('\n')) {
			const [pid, time, rss] = line.trim().split(/\s+/);
			out.set(Number(pid), { cpuSec: cpuSeconds(time), rssMb: Number(rss) / 1024 });
		}
	} catch {
		/* процесс вышел — пустой ответ */
	}
	return out;
}

/** Исходящие байты процесса (накопительно) — `nettop`, вместе с петлёй 127.0.0.1. */
function nettopBytesOut(pid) {
	if (!IS_MAC || !pid) return null;
	try {
		const text = execFileSync('nettop', ['-P', '-L', '1', '-J', 'bytes_in,bytes_out', '-x', '-n', '-p', String(pid)], {
			encoding: 'utf8',
			timeout: 5000,
		});
		for (const line of text.split('\n')) {
			const cells = line.split(',');
			if (cells[0]?.endsWith(`.${pid}`)) return Number(cells[2]);
		}
	} catch {
		/* нет nettop или процесса */
	}
	return null;
}

class Sampler {
	constructor(file) {
		this.file = file;
		this.prev = new Map();
		this.prevT = null;
	}
	/** roles: { app, webContent, ffmpeg, receiver } → строка samples.jsonl. */
	sample(roles, extra) {
		const now = Date.now();
		const ps = psSample(Object.values(roles));
		const cpu = {};
		const rssMb = {};
		for (const [role, pid] of Object.entries(roles)) {
			const cur = ps.get(pid);
			if (!cur) continue;
			rssMb[role] = Math.round(cur.rssMb);
			const prev = this.prev.get(pid);
			if (prev && this.prevT) cpu[role] = Number((((cur.cpuSec - prev.cpuSec) / ((now - this.prevT) / 1000)) * 100).toFixed(1));
			this.prev.set(pid, cur);
		}
		this.prevT = now;
		// Путь кадра = программа + WebContent окна эфира + ffmpeg эфира (приёмник — не наш).
		const sum = (o) => ['app', 'webContent', 'ffmpeg'].reduce((s, k) => s + (o[k] ?? 0), 0);
		if (Object.keys(cpu).length) cpu.path = Number(sum(cpu).toFixed(1));
		rssMb.path = sum(rssMb);
		const row = { at: new Date(now).toISOString(), cpu, rssMb, pids: roles, ...extra };
		fs.appendFileSync(this.file, JSON.stringify(row) + '\n');
		return row;
	}
}

// ───────────────────────────── приёмник ─────────────────────────────

function startReceiver(url, outFile, logFile) {
	const logStream = fs.createWriteStream(logFile, { flags: 'a' });
	const child = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'warning', '-listen', '1', '-i', url, '-c', 'copy', '-f', 'flv', outFile], {
		stdio: ['pipe', 'ignore', 'pipe'],
	});
	child.stderr.pipe(logStream);
	return child;
}

async function waitListening(port, child, ms) {
	const until = Date.now() + ms;
	while (Date.now() < until) {
		if (child.exitCode !== null) throw new Error(`приёмник вышел с кодом ${child.exitCode} — порт ${port} занят?`);
		if (portListening(port)) return;
		await sleep(200);
	}
	if (!IS_MAC) return; // без lsof проверить нечем
	throw new Error(`приёмник не слушает порт ${port}`);
}

async function stopChild(child, graceMs) {
	if (!child || child.exitCode !== null) return;
	const done = new Promise((r) => child.once('close', r));
	const timer = sleep(graceMs).then(() => 'timeout');
	if ((await Promise.race([done, timer])) !== 'timeout') return;
	try {
		child.stdin?.write('q');
	} catch {
		/* уже закрыт */
	}
	if ((await Promise.race([done, sleep(5000).then(() => 'timeout')])) !== 'timeout') return;
	child.kill('SIGKILL');
	await done;
}

// ───────────────────────────── прогон ─────────────────────────────

async function mainRun() {
	if (!(args.minutes > 0 && args.minutes <= 1440)) throw new Error('--minutes: от 0 до 1440');
	if (!fs.existsSync(FFMPEG) || !fs.existsSync(FFPROBE)) throw new Error(`нет ffmpeg/ffprobe программы рядом с ${FFMPEG} (--ffmpeg <путь>)`);
	const url = args.url || LOCAL_URL;
	const local = /^rtmps?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url);
	const plan = args.minutes >= 60 ? 'long' : 'short';
	const phases = (plan === 'long' ? LONG_PLAN : SHORT_PLAN).filter((p) => p.atMin < args.minutes);

	const d = new Date();
	const p2 = (n) => String(n).padStart(2, '0');
	const runName = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}-${args.minutes}m`;
	const out = path.resolve(args.out ?? path.join(APP_DATA, 'stream-proto', 'runs', runName));
	fs.mkdirSync(out, { recursive: true });
	if (fs.existsSync(path.join(out, 'proto.flv'))) throw new Error(`в ${out} уже есть proto.flv — возьмите новую папку`);
	const needBytes = ((args.kbps + AUDIO_KBPS) * 1000 * args.minutes * 60) / 8;
	const free = freeBytes(out);
	if (local && free !== null && free < needBytes * 1.3) {
		throw new Error(`для записи нужно ~${(needBytes / 1e9).toFixed(1)} ГБ, свободно ${(free / 1e9).toFixed(1)} ГБ`);
	}
	if (local && portListening(1935)) throw new Error('порт 1935 уже кем-то слушается — закройте старый приёмник');

	writeAtomic(path.join(out, 'run.json'), JSON.stringify({ plan, minutes: args.minutes, kbps: args.kbps, url: redact(url), startedAt: new Date().toISOString(), phases }, null, 2));
	log(`папка прогона: ${out}`);
	log(`план: ${plan === 'long' ? '1.4 — длинный, с фазами окна и экрана' : '1.3 — короткий'}, ${args.minutes} мин, ${args.kbps} кбит/с, адрес ${redact(url)}`);

	let receiver = null;
	if (local) {
		receiver = startReceiver(url, path.join(out, 'proto.flv'), path.join(out, 'receiver.log'));
		await waitListening(1935, receiver, 10_000);
		log(`приёмник слушает (pid ${receiver.pid})`);
	} else {
		log('адрес не локальный — без приёмника; анализ записи невозможен, только счётчики');
	}
	const caffeinate = IS_MAC ? spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }) : null;
	caffeinate?.on('error', () => {});

	let stopRequested = false;
	let interrupts = 0;
	const requestStop = () => {
		if (stopRequested) return;
		stopRequested = true;
		try {
			fs.mkdirSync(INBOX, { recursive: true });
			writeAtomic(path.join(INBOX, 'stop.json'), JSON.stringify({ requestId: `stop-${Date.now()}` }));
		} catch {
			/* нечего делать */
		}
	};
	process.on('SIGINT', () => {
		interrupts++;
		if (interrupts === 1) {
			log('Ctrl+C: останавливаю эфир и делаю анализ (ещё раз Ctrl+C — выйти сразу)');
			requestStop();
		} else {
			receiver?.kill('SIGKILL');
			process.exit(130);
		}
	});

	// Запуск прототипа через «почтовый ящик» dev-сборки.
	fs.mkdirSync(INBOX, { recursive: true });
	const requestId = `run-${Date.now()}`;
	const startFile = path.join(INBOX, 'start.json');
	writeAtomic(startFile, JSON.stringify({ requestId, args: { url: args.url || '', minutes: args.minutes, scene: 'proto', outDir: out, kbps: args.kbps, noActivity: Boolean(args.noActivity) } }));
	const resultFile = path.join(INBOX, `${requestId}.result.json`);
	const startedWait = Date.now();
	let result = null;
	while (!result) {
		await sleep(500);
		result = readJson(resultFile);
		if (!result && fs.existsSync(startFile) && Date.now() - startedWait > 5000) {
			fs.rmSync(startFile, { force: true });
			await stopChild(receiver, 0);
			throw new Error('программа не забрала запрос за 5 с — запущена ли dev-сборка (`npm run tauri:dev`) с этим кодом?');
		}
		if (!result && Date.now() - startedWait > 300_000) throw new Error('нет ответа программы за 5 минут');
	}
	fs.rmSync(resultFile, { force: true });
	if (!result.ok) {
		await stopChild(receiver, 0);
		throw new Error(`программа отказала: ${result.error}`);
	}
	log(`прототип запущен (сессия ${result.sessionId}); жду готовности окна эфира…`);

	// Ждём «готово» окна: в session.json появляется блок window.
	const sessionFile = path.join(out, 'session.json');
	const summaryFile = path.join(out, 'summary.json');
	let session = null;
	while (true) {
		await sleep(500);
		session = readJson(sessionFile);
		if (session?.window) break;
		if (fs.existsSync(summaryFile)) break;
		if (Date.now() - startedWait > 400_000) throw new Error('окно эфира не стало готово');
	}
	if (session?.window) {
		log(`окно готово: кодировщик ${JSON.stringify(session.window.encoder ?? {})}`);
		log(`pid: программа ${session.pids.app}, WebContent ${session.pids.webContent ?? '?'}, ffmpeg ${session.pids.ffmpeg}`);
	}

	const sampler = new Sampler(path.join(out, 'samples.jsonl'));
	const t0 = Date.now();
	let phaseIdx = -1;
	let lastPrint = 0;
	let assertionsSaved = false;
	while (!fs.existsSync(summaryFile)) {
		const elapsedMin = (Date.now() - t0) / 60000;
		while (phaseIdx + 1 < phases.length && phases[phaseIdx + 1].atMin <= elapsedMin) {
			phaseIdx++;
			const ph = phases[phaseIdx];
			announce(`${mmss(ph.atMin * 60)} — фаза «${ph.phase}». ${ph.tell}`);
			fs.appendFileSync(path.join(out, 'phases.log'), `${new Date().toISOString()} ${ph.phase}\n`);
			if (ph.display && args.autoDisplay && IS_MAC) spawn('pmset', ['displaysleepnow'], { stdio: 'ignore' });
		}
		session = readJson(sessionFile) ?? session;
		const stats = lastJsonLine(path.join(out, 'stats.jsonl'));
		let flvBytes = null;
		try {
			flvBytes = fs.statSync(path.join(out, 'proto.flv')).size;
		} catch {
			/* ещё нет */
		}
		const roles = {
			app: session?.pids?.app,
			webContent: session?.pids?.webContent ?? undefined,
			ffmpeg: session?.pids?.ffmpeg,
			receiver: receiver?.pid,
		};
		const row = sampler.sample(roles, {
			liveSec: stats?.liveSec ?? null,
			phase: phases[Math.max(phaseIdx, 0)]?.phase ?? null,
			flvBytes,
			netOutBytes: nettopBytesOut(session?.pids?.ffmpeg),
			ticks: stats?.ticks ?? null,
			speed: stats?.ffmpeg?.speed ?? null,
		});
		if (!assertionsSaved && IS_MAC && (stats?.liveSec ?? 0) > 15) {
			assertionsSaved = true;
			try {
				fs.writeFileSync(path.join(out, 'assertions.txt'), execFileSync('pmset', ['-g', 'assertions'], { encoding: 'utf8' }));
			} catch {
				/* не критично */
			}
		}
		if (Date.now() - lastPrint >= 30_000) {
			lastPrint = Date.now();
			const t = stats?.ticks ?? {};
			log(
				`эфир ${mmss(stats?.liveSec ?? 0)} · такты ${t.sent ?? 0} отправлено, потеряно ${(t.lost ?? 0) + (t.lateSkipped ?? 0)} · speed ${stats?.ffmpeg?.speed ?? '—'} · ` +
					`CPU прогр ${row.cpu.app ?? '—'} % WC ${row.cpu.webContent ?? '—'} % ffmpeg ${row.cpu.ffmpeg ?? '—'} % · RSS пути ${row.rssMb.path} МБ · запись ${flvBytes ? (flvBytes / 1e6).toFixed(0) : 0} МБ`,
			);
		}
		// После Ctrl+C цикл идёт дальше, пока программа не допишет summary.json.
		await sleep(args.sampleSec * 1000);
	}
	const summary = readJson(summaryFile);
	log(`эфир закончен: ${summary?.stopReason ?? '?'}${summary?.error ? ` — ${summary.error}` : ''}`);
	if (receiver) {
		log('жду, пока приёмник допишет proto.flv…');
		await stopChild(receiver, 30_000);
	}
	caffeinate?.kill();

	log('анализ…');
	const res = await analyzeRun(out, { ffmpeg: FFMPEG, ffprobe: FFPROBE, hwaccel: !args.noHwaccel && IS_MAC, log });
	printVerdict(res, out);
}

function printVerdict(res, out) {
	console.log('');
	for (const [k, v] of Object.entries(res.verdict.criteria)) {
		console.log(`  ${v.ok === true ? 'ok ' : v.ok === false ? 'НЕТ' : ' — '}  ${k}: ${v.value} (порог ${v.limit})`);
	}
	console.log(`\nРешение по критериям: ${res.verdict.decision}`);
	console.log(`Итог: ${path.join(out, 'results.md')}`);
}

// ───────────────────────────── самопроверка ─────────────────────────────

/**
 * Без программы: синтетическая запись с известным рассинхроном (общий щелчок ровно на
 * вспышке, щелчок видеослоя на 40 мс позже его вспышки) проходит тот же путь — FLV с PCM →
 * ffmpeg с аргументами эфира → RTMP → приёмник → анализ. Проверяет приёмник, nettop, `ps`
 * и сам анализ; печатает базовое смещение AAC (оно есть и у настоящего эфира).
 */
async function selfTest() {
	if (!fs.existsSync(FFMPEG)) throw new Error(`нет ffmpeg: ${FFMPEG}`);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-proto-selftest-'));
	const port = 19350;
	const url = `rtmp://127.0.0.1:${port}/live/selftest`;
	if (portListening(port)) throw new Error(`порт ${port} занят`);
	const SEC = 40;
	const synth = path.join(dir, 'synth.flv');
	log(`самопроверка в ${dir}`);
	const video =
		`color=c=0x101418:s=1920x1080:r=30:d=${SEC},` +
		`drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='eq(mod(n,300),0)',` +
		`drawbox=x=60:y=120:w=960:h=540:color=white:t=fill:enable='eq(mod(n+150,300),0)*gte(n,150)'`;
	const audio =
		`aevalsrc=exprs='0.1*sin(2*PI*1000*t)+0.8*sin(2*PI*3000*t)*between(mod(t,10),0,0.01)` +
		`|0.1*sin(2*PI*1000*t)+0.8*sin(2*PI*3000*t)*between(mod(t-0.04,10),5,5.01)':s=44100:d=${SEC}`;
	await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', audio, '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '0', '-g', '60', '-pix_fmt', 'yuv420p', '-b:v', '6M', '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', '-f', 'flv', synth]);
	log('синтетическая запись готова; гоню её в реальном времени через RTMP-петлю…');
	const rec = path.join(dir, 'proto.flv');
	const receiver = startReceiver(url, rec, path.join(dir, 'receiver.log'));
	await waitListening(port, receiver, 10_000);
	// Те же аргументы, что у ffmpeg эфира (stream/ffmpeg.rs, sender_args), плюс -re.
	const sender = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'warning', '-nostats', '-re', '-f', 'flv', '-i', synth, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-f', 'flv', '-flvflags', 'no_duration_filesize', url], { stdio: ['ignore', 'ignore', 'pipe'] });
	let senderErr = '';
	sender.stderr.on('data', (d) => (senderErr += d));
	const sampler = new Sampler(path.join(dir, 'samples.jsonl'));
	const started = Date.now();
	let net = null;
	while (sender.exitCode === null) {
		await sleep(5000);
		const liveSec = (Date.now() - started) / 1000;
		const n = nettopBytesOut(sender.pid);
		if (n !== null) net = n;
		const flvBytes = fs.existsSync(rec) ? fs.statSync(rec).size : null;
		sampler.sample({ ffmpeg: sender.pid, receiver: receiver.pid }, { liveSec, netOutBytes: n, flvBytes });
	}
	if (sender.exitCode !== 0) throw new Error(`отправитель: код ${sender.exitCode}: ${senderErr.slice(-500)}`);
	await stopChild(receiver, 20_000);
	const r = await analyzeRecording(rec, { ffmpeg: FFMPEG, ffprobe: FFPROBE, fps: 30, hwaccel: IS_MAC && !args.noHwaccel });
	const g = r.syncGlobal;
	const v = r.syncVideo;
	console.log(JSON.stringify({ streams: r.streams.streams, video: { count: r.video.count, maxGapSec: r.video.maxGapSec, keyAvg: r.video.keyIntervalAvgSec }, flashes: r.flashes, clicks: r.clicks, global: { pairs: g.pairs, mean: g.meanMs, min: g.minMs, max: g.maxMs }, videoLayer: { pairs: v.pairs, mean: v.meanMs, min: v.minMs, max: v.maxMs }, nettopBytesOut: net }, null, 2));
	const problems = [];
	if (g.pairs < 3) problems.push(`общих пар ${g.pairs}, ждали 4`);
	if (v.pairs < 3) problems.push(`пар видеослоя ${v.pairs}, ждали 4`);
	if (g.pairs && Math.abs(g.meanMs) > 60) problems.push(`базовое смещение ${g.meanMs} мс — подозрительно большое`);
	if (g.pairs && v.pairs && Math.abs(v.meanMs - g.meanMs - 40) > 5) problems.push(`видеослой − общий = ${v.meanMs - g.meanMs} мс, ждали 40 ± 5`);
	const st = r.streams.streams;
	if (!st.some((s) => s.codec_name === 'h264' && s.width === 1920 && s.height === 1080)) problems.push('в записи нет H.264 1920×1080');
	if (!st.some((s) => s.codec_name === 'aac' && s.sample_rate === '44100')) problems.push('в записи нет AAC 44,1 кГц');
	if (net === null) console.log('nettop: байты процесса не прочитались — трафик в прогоне посчитается по росту файла приёмника');
	if (problems.length) throw new Error(`самопроверка: ${problems.join('; ')} (папка ${dir})`);
	log(`самопроверка пройдена: базовое смещение звука (AAC) ${g.meanMs} мс, разность видеослоя ${v.meanMs - g.meanMs} мс (заложено 40)`);
	fs.rmSync(dir, { recursive: true, force: true });
}

// ───────────────────────────── вход ─────────────────────────────

async function main() {
	if (args.help) {
		const head = fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3));
		console.log(head.join('\n'));
		return;
	}
	if (args.analyze) {
		const dir = path.resolve(args.analyze);
		const res = await analyzeRun(dir, { ffmpeg: FFMPEG, ffprobe: FFPROBE, hwaccel: !args.noHwaccel && IS_MAC, log });
		printVerdict(res, dir);
		return;
	}
	if (args.selfTest) return selfTest();
	if (!IS_MAC) log('не macOS: CPU, память и трафик не снимаются (ps/nettop) — только счётчики программы и запись');
	return mainRun();
}

main().then(
	() => process.exit(0),
	(e) => {
		console.error(`\nОшибка: ${e.message}`);
		process.exit(1);
	},
);
