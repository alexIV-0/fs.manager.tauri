// Анализ прогона прототипа эфира (openspec/changes/add-stream-runner, задачи 1.3–1.5).
//
// Вход — папка прогона: `proto.flv` (запись локального приёмника), `stats.jsonl` и
// `summary.json` программы, `samples.jsonl` скрипта (CPU, память, трафик). Выход —
// `results.json` и `results.md` с проверкой критериев «идём / не идём» (tasks 1.5).
//
// Рассинхрон меряется по самой записи: щелчок звука против белой вспышки кадра.
// - общий: щелчок в ЛЕВОМ канале раз в 10 с потока, в тот же такт — белый весь кадр
//   (видно в углу `probeGlobal`, куда больше ничего не попадает);
// - видеослоя: щелчок дорожки ролика в ПРАВОМ канале и белый кадр самого ролика (видно
//   только в `probeVideo`, середине видеослоя).
// Раскладка — копия `LAYOUT` из `src/STREAM_WIN/protoScene.ts`: правка там = правка здесь.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export const LAYOUT = {
	probeGlobal: { x: 1700, y: 20, w: 200, h: 100 },
	probeVideo: { x: 440, y: 290, w: 200, h: 200 },
};
export const FLASH_EVERY_SEC = 10;
const RATE = 44100;
/** Порог щелчка: 0,4 полной шкалы. Тон 0,1 + гул 0,05 его не достают, щелчок 0,8 — да. */
const CLICK_LEVEL = 0.4 * 32768;
/** Средняя яркость (Y, 0–255) пятна, начиная с которой кадр считается вспышкой. */
const FLASH_Y = 180;
/** Угол без общей вспышки темнее этого. */
const DARK_Y = 120;

/** Критерии «идём» по macOS (tasks 1.5). */
export const CRITERIA = {
	lostTicksPct: 0.5,
	maxPauseSec: 1,
	minSpeed: 0.98,
	maxSyncMs: 100,
	maxCpuPct: 150,
	maxTransportPct: 5,
	maxMemGrowthMb: 200,
	trafficTolerance: 0.15,
};

// ───────────────────────────── процессы ─────────────────────────────

/** Запуск с построчным разбором stdout (`onLine`) или сырыми кусками (`onData`). */
export function run(cmd, args, { onLine, onData, quiet = false } = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		let stderr = '';
		child.stderr.on('data', (d) => {
			stderr += d;
			if (stderr.length > 20000) stderr = stderr.slice(-10000);
		});
		if (onLine) {
			const rl = readline.createInterface({ input: child.stdout });
			rl.on('line', onLine);
		} else if (onData) {
			child.stdout.on('data', onData);
		} else {
			child.stdout.resume();
		}
		child.on('error', reject);
		child.on('close', (code) => {
			if (code !== 0 && !quiet) {
				reject(new Error(`${path.basename(cmd)} ${args.slice(0, 6).join(' ')}… — код ${code}: ${stderr.trim().slice(-800)}`));
			} else resolve({ code, stderr });
		});
	});
}

// ───────────────────────────── запись ─────────────────────────────

export async function probeStreams(ffprobe, file) {
	let json = '';
	await run(ffprobe, [
		'-v', 'error',
		'-show_entries', 'stream=index,codec_type,codec_name,profile,width,height,r_frame_rate,avg_frame_rate,sample_rate,channels,bit_rate:format=duration,size,bit_rate',
		'-of', 'json', file,
	], { onData: (d) => (json += d) });
	return JSON.parse(json);
}

function parseCompact(line) {
	const o = {};
	for (const part of line.split('|')) {
		const i = part.indexOf('=');
		if (i > 0) o[part.slice(0, i)] = part.slice(i + 1);
	}
	return o;
}

/** Пакеты потока: паузы (дыры в метках), опорные кадры, битрейт по минутам. */
export async function streamPackets(ffprobe, file, selector, fps) {
	const res = { count: 0, keys: 0, bytes: 0, firstPts: null, lastPts: null, maxGapSec: 0, gapsOver1s: [], keyIntervals: [], perMinuteKbps: [], missingFrames: 0 };
	let prev = null;
	let lastKey = null;
	const minuteBytes = [];
	await run(ffprobe, ['-v', 'error', '-select_streams', selector, '-show_entries', 'packet=pts_time,size,flags', '-of', 'compact=p=0', file], {
		onLine: (line) => {
			const p = parseCompact(line);
			const t = Number(p.pts_time);
			if (!Number.isFinite(t)) return;
			const size = Number(p.size) || 0;
			res.count++;
			res.bytes += size;
			if (res.firstPts === null) res.firstPts = t;
			res.lastPts = t;
			const m = Math.floor(t / 60);
			minuteBytes[m] = (minuteBytes[m] || 0) + size;
			if (prev !== null) {
				const gap = t - prev;
				if (gap > res.maxGapSec) res.maxGapSec = gap;
				if (gap > 1) res.gapsOver1s.push({ at: prev, gapSec: Number(gap.toFixed(3)) });
				if (fps && gap > 1.5 / fps) res.missingFrames += Math.round(gap * fps) - 1;
			}
			prev = t;
			if ((p.flags || '').startsWith('K')) {
				res.keys++;
				if (lastKey !== null) res.keyIntervals.push(t - lastKey);
				lastKey = t;
			}
		},
	});
	res.perMinuteKbps = minuteBytes.map((b) => Math.round(((b || 0) * 8) / 60 / 1000));
	const ki = res.keyIntervals;
	res.keyIntervalMaxSec = ki.length ? Number(Math.max(...ki).toFixed(3)) : null;
	res.keyIntervalAvgSec = ki.length ? Number((ki.reduce((a, b) => a + b, 0) / ki.length).toFixed(3)) : null;
	delete res.keyIntervals;
	res.durationSec = res.firstPts === null ? 0 : Number((res.lastPts - res.firstPts).toFixed(3));
	if (res.gapsOver1s.length > 50) res.gapsOver1s = res.gapsOver1s.slice(0, 50);
	return res;
}

/** Начала щелчков по каналам, секунды от нуля потока. */
export async function audioClicks(ffmpeg, file) {
	const clicks = { left: [], right: [] };
	let idx = 0; // номер сэмпла (стерео-пары)
	let rest = Buffer.alloc(0);
	const lastOnset = [-RATE, -RATE];
	const minGap = RATE / 2;
	await run(ffmpeg, ['-v', 'error', '-i', file, '-vn', '-af', 'aresample=async=1:first_pts=0', '-f', 's16le', '-ac', '2', '-ar', String(RATE), '-'], {
		onData: (chunk) => {
			const buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
			const frames = Math.floor(buf.length / 4);
			for (let i = 0; i < frames; i++) {
				const l = buf.readInt16LE(i * 4);
				const r = buf.readInt16LE(i * 4 + 2);
				const s = idx + i;
				if ((l > CLICK_LEVEL || l < -CLICK_LEVEL) && s - lastOnset[0] > minGap) {
					clicks.left.push(s / RATE);
					lastOnset[0] = s;
				}
				if ((r > CLICK_LEVEL || r < -CLICK_LEVEL) && s - lastOnset[1] > minGap) {
					clicks.right.push(s / RATE);
					lastOnset[1] = s;
				}
			}
			idx += frames;
			rest = buf.subarray(frames * 4);
		},
	});
	clicks.samples = idx;
	return clicks;
}

function parseMetadataFile(file) {
	const frames = [];
	let cur = null;
	for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
		if (line.startsWith('frame:')) {
			const m = /pts_time:([-\d.]+)/.exec(line);
			cur = { t: m ? Number(m[1]) : NaN, y: NaN };
			frames.push(cur);
		} else if (cur && line.startsWith('lavfi.signalstats.YAVG=')) {
			cur.y = Number(line.split('=')[1]);
		}
	}
	return frames;
}

/** Вспышки: общая (светлеет угол) и видеослоя (светлеет середина ролика, угол тёмный). */
export async function videoFlashes(ffmpeg, file, { hwaccel = process.platform === 'darwin' } = {}) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-proto-'));
	const g = path.join(tmp, 'g.txt');
	const v = path.join(tmp, 'v.txt');
	const crop = (r) => `crop=${r.w}:${r.h}:${r.x}:${r.y}`;
	const graph =
		`[0:v]split=2[a][b];` +
		`[a]${crop(LAYOUT.probeGlobal)},signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG:file=${g}[ao];` +
		`[b]${crop(LAYOUT.probeVideo)},signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG:file=${v}[bo]`;
	const argsFor = (hw) => [
		'-v', 'error',
		...(hw ? ['-hwaccel', 'videotoolbox'] : []),
		'-i', file, '-an', '-filter_complex', graph,
		'-map', '[ao]', '-f', 'null', '-', '-map', '[bo]', '-f', 'null', '-',
	];
	try {
		try {
			await run(ffmpeg, argsFor(hwaccel));
		} catch (e) {
			if (!hwaccel) throw e;
			await run(ffmpeg, argsFor(false));
		}
		const gf = parseMetadataFile(g);
		const vf = parseMetadataFile(v);
		const global = [];
		const video = [];
		let prevG = false;
		let prevV = false;
		for (let i = 0; i < Math.min(gf.length, vf.length); i++) {
			const isG = gf[i].y > FLASH_Y;
			const isV = !isG && gf[i].y < DARK_Y && vf[i].y > FLASH_Y;
			if (isG && !prevG) global.push(gf[i].t);
			if (isV && !prevV) video.push(vf[i].t);
			prevG = isG;
			prevV = isV;
		}
		const ys = gf.map((f) => f.y).filter(Number.isFinite);
		return { frames: gf.length, global, video, cornerYMedian: ys.length ? ys.sort((a, b) => a - b)[Math.floor(ys.length / 2)] : null };
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
}

/** Пары «вспышка ↔ ближайший щелчок» (не дальше `maxSec`); смещение = щелчок − вспышка, мс. */
export function pairOffsets(flashes, clicks, maxSec = 1) {
	const pairs = [];
	const used = new Set();
	let unmatched = 0;
	for (const f of flashes) {
		let best = -1;
		let bestD = Infinity;
		for (let i = 0; i < clicks.length; i++) {
			const d = Math.abs(clicks[i] - f);
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		}
		if (best >= 0 && bestD <= maxSec && !used.has(best)) {
			used.add(best);
			pairs.push({ flashSec: Number(f.toFixed(3)), offsetMs: Math.round((clicks[best] - f) * 1000) });
		} else unmatched++;
	}
	return { pairs, unmatchedFlashes: unmatched, unmatchedClicks: clicks.length - used.size };
}

function avg(xs) {
	return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function summarizeOffsets(p) {
	const xs = p.pairs.map((x) => x.offsetMs);
	if (!xs.length) return { pairs: 0, unmatchedFlashes: p.unmatchedFlashes, unmatchedClicks: p.unmatchedClicks };
	const first = avg(xs.slice(0, 5));
	const last = avg(xs.slice(-5));
	return {
		pairs: xs.length,
		firstMs: Math.round(first),
		lastMs: Math.round(last),
		driftMs: Math.round(last - first),
		minMs: Math.min(...xs),
		maxMs: Math.max(...xs),
		meanMs: Math.round(avg(xs)),
		maxAbsMs: Math.max(...xs.map(Math.abs)),
		unmatchedFlashes: p.unmatchedFlashes,
		unmatchedClicks: p.unmatchedClicks,
		series: p.pairs,
	};
}

/** Анализ одной записи: потоки, пакеты, рассинхрон. */
export async function analyzeRecording(file, { ffmpeg, ffprobe, fps = 30, hwaccel } = {}) {
	const streams = await probeStreams(ffprobe, file);
	const video = await streamPackets(ffprobe, file, 'v:0', fps);
	const audio = await streamPackets(ffprobe, file, 'a:0', 0);
	const clicks = await audioClicks(ffmpeg, file);
	const flashes = await videoFlashes(ffmpeg, file, { hwaccel });
	return {
		streams,
		video,
		audio: { count: audio.count, maxGapSec: Number(audio.maxGapSec.toFixed(3)), gapsOver1s: audio.gapsOver1s },
		clicks: { left: clicks.left.length, right: clicks.right.length },
		flashes: { global: flashes.global.length, video: flashes.video.length, frames: flashes.frames, cornerYMedian: flashes.cornerYMedian },
		syncGlobal: summarizeOffsets(pairOffsets(flashes.global, clicks.left)),
		syncVideo: summarizeOffsets(pairOffsets(flashes.video, clicks.right)),
	};
}

// ───────────────────────────── счётчики программы и замеры ─────────────────────────────

function readJsonl(file) {
	if (!fs.existsSync(file)) return [];
	return fs
		.readFileSync(file, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((l) => {
			try {
				return JSON.parse(l);
			} catch {
				return null;
			}
		})
		.filter(Boolean);
}

function readJson(file) {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
}

/** Счётчики программы по `stats.jsonl` и `summary.json`. */
export function analyzeProgram(dir) {
	const stats = readJsonl(path.join(dir, 'stats.jsonl'));
	const summary = readJson(path.join(dir, 'summary.json'));
	const last = summary ?? stats.at(-1) ?? null;
	if (!last) return null;
	const t = last.ticks ?? {};
	const due = (t.fired ?? 0) + (t.lateSkipped ?? 0);
	const lost = (t.lost ?? 0) + (t.lateSkipped ?? 0);
	const live = stats.filter((s) => s.phase === 'live' && s.liveSec != null);
	// speed ffmpeg — накопительное (out_time / время с запуска ffmpeg); мгновенное — по
	// приросту out_time за 10 с.
	const reported = live.filter((s) => s.liveSec > 10 && s.ffmpeg?.speed != null).map((s) => s.ffmpeg.speed);
	const reported60 = live.filter((s) => s.liveSec > 60 && s.ffmpeg?.speed != null).map((s) => s.ffmpeg.speed);
	const windowSpeeds = [];
	for (let i = 10; i < live.length; i++) {
		const a = live[i - 10];
		const b = live[i];
		const dt = b.liveSec - a.liveSec;
		const dOut = (b.ffmpeg?.outTimeSec ?? 0) - (a.ffmpeg?.outTimeSec ?? 0);
		if (a.liveSec > 10 && dt > 5) windowSpeeds.push(dOut / dt);
	}
	const liveSec = last.liveSec ?? live.at(-1)?.liveSec ?? 0;
	const p = last.push ?? {};
	const transportMs = (p.jsSerMs ?? 0) + (p.rustDecodeMs ?? 0);
	const w = last.window ?? {};
	const vpk = last.video?.packets ?? 0;
	return {
		liveSec,
		stopReason: summary?.stopReason ?? null,
		error: summary?.error ?? null,
		ticks: { due, sent: t.sent ?? 0, lost, lostGate: t.lost ?? 0, lateSkipped: t.lateSkipped ?? 0, stale: t.stale ?? 0, maxLateMs: t.maxLateMs ?? null },
		lostPct: due ? Number(((lost / due) * 100).toFixed(3)) : null,
		speed: {
			reportedMinAfter10s: reported.length ? Math.min(...reported) : null,
			reportedMinAfter60s: reported60.length ? Math.min(...reported60) : null,
			last: live.at(-1)?.ffmpeg?.speed ?? null,
			window10sMin: windowSpeeds.length ? Number(Math.min(...windowSpeeds).toFixed(3)) : null,
		},
		writer: last.writer ?? null,
		transport: {
			callsPerSec: liveSec ? Number(((p.calls ?? 0) / liveSec).toFixed(1)) : null,
			b64MBPerSec: liveSec ? Number(((p.b64Bytes ?? 0) / liveSec / 1e6).toFixed(3)) : null,
			jsSerMsPerSec: liveSec ? Number(((p.jsSerMs ?? 0) / liveSec).toFixed(2)) : null,
			rustDecodeMsPerSec: liveSec ? Number(((p.rustDecodeMs ?? 0) / liveSec).toFixed(2)) : null,
			corePct: liveSec ? Number(((transportMs / liveSec / 1000) * 100).toFixed(2)) : null,
			invokeMsAvg: p.calls ? Number(((p.jsInvokeMs ?? 0) / p.calls).toFixed(2)) : null,
		},
		window: {
			encMsAvg: vpk ? Number(((w.encMsTotal ?? 0) / vpk).toFixed(2)) : null,
			encMsMax: w.encMsMax ?? null,
			renderMsAvg: vpk ? Number(((w.renderMsTotal ?? 0) / vpk).toFixed(2)) : null,
			renderMsMax: w.renderMsMax ?? null,
			videoDriftMaxMs: w.videoDriftMaxMs ?? null,
			videoSeeks: w.videoSeeks ?? null,
			videoStalls: w.videoStalls ?? null,
		},
		audio: last.audio ?? null,
		ffmpegExit: summary?.ffmpegExit ?? null,
		phases: phaseBreakdown(stats, readJsonl(path.join(dir, 'samples.jsonl'))),
	};
}

/** Потери и паузы по фазам длинного прогона (фаза — из `samples.jsonl` скрипта). */
function phaseBreakdown(stats, samples) {
	const marks = [];
	for (const s of samples) {
		if (s.phase && (!marks.length || marks.at(-1).phase !== s.phase)) marks.push({ phase: s.phase, liveSec: s.liveSec ?? null });
	}
	if (marks.length < 2) return null;
	const live = stats.filter((s) => s.liveSec != null);
	const at = (sec) => live.find((s) => s.liveSec >= sec) ?? live.at(-1);
	return marks.map((m, i) => {
		const from = at(m.liveSec ?? 0);
		const to = i + 1 < marks.length ? at(marks[i + 1].liveSec ?? Infinity) : live.at(-1);
		const d = (k) => (to?.ticks?.[k] ?? 0) - (from?.ticks?.[k] ?? 0);
		const due = d('fired') + d('lateSkipped');
		const lost = d('lost') + d('lateSkipped');
		return {
			phase: m.phase,
			fromSec: Math.round(from?.liveSec ?? 0),
			toSec: Math.round(to?.liveSec ?? 0),
			lost,
			lostPct: due ? Number(((lost / due) * 100).toFixed(3)) : null,
			writerGapsOver1s: (to?.writer?.gapsOver1s ?? 0) - (from?.writer?.gapsOver1s ?? 0),
		};
	});
}

/** CPU, память, трафик по `samples.jsonl` (снимает скрипт замера). */
export function analyzeSamples(dir) {
	const samples = readJsonl(path.join(dir, 'samples.jsonl')).filter((s) => s.liveSec != null && s.liveSec > 30);
	if (!samples.length) return null;
	const totals = samples.map((s) => s.cpu?.path).filter((x) => x != null);
	const n = samples.length;
	const q = Math.max(1, Math.floor(n / 4));
	const cpuFirst = avg(samples.slice(0, q).map((s) => s.cpu?.path ?? 0));
	const cpuLast = avg(samples.slice(-q).map((s) => s.cpu?.path ?? 0));
	const per = (k) => Number((avg(samples.map((s) => s.cpu?.[k] ?? 0)) ?? 0).toFixed(1));
	// Память: первые и последние 5 минут (после 30 с разгона), сумма RSS пути кадра.
	const span = 300;
	const t0 = samples[0].liveSec;
	const tN = samples.at(-1).liveSec;
	const memAt = (from, to) => avg(samples.filter((s) => s.liveSec >= from && s.liveSec <= to).map((s) => s.rssMb?.path ?? 0));
	const memFirst = memAt(t0, t0 + span);
	const memLast = memAt(tN - span, tN);
	const flv = samples.filter((s) => s.flvBytes != null);
	let flvKbps = null;
	if (flv.length > 2) {
		const a = flv[0];
		const b = flv.at(-1);
		flvKbps = Math.round(((b.flvBytes - a.flvBytes) * 8) / (b.liveSec - a.liveSec) / 1000);
	}
	const net = samples.filter((s) => s.netOutBytes != null);
	let netKbps = null;
	if (net.length > 2) {
		// nettop считает байты живых сокетов: после закрытия соединения счётчик пропадает,
		// поэтому конец — замер с наибольшим значением, а не последний.
		const a = net[0];
		const b = net.reduce((m, s) => (s.netOutBytes > m.netOutBytes ? s : m), a);
		netKbps = Math.round(((b.netOutBytes - a.netOutBytes) * 8) / (b.liveSec - a.liveSec) / 1000);
	}
	return {
		samples: n,
		cpu: {
			pathAvg: Number((avg(totals) ?? 0).toFixed(1)),
			pathMax: Number(Math.max(...totals).toFixed(1)),
			firstQuarterAvg: Number(cpuFirst.toFixed(1)),
			lastQuarterAvg: Number(cpuLast.toFixed(1)),
			appAvg: per('app'),
			webContentAvg: per('webContent'),
			ffmpegAvg: per('ffmpeg'),
			receiverAvg: per('receiver'),
		},
		memory: {
			pathFirstMb: memFirst == null ? null : Math.round(memFirst),
			pathLastMb: memLast == null ? null : Math.round(memLast),
			growthMb: memFirst == null || memLast == null ? null : Math.round(memLast - memFirst),
			byProcessLastMb: samples.at(-1).rssMb ?? null,
		},
		traffic: { receiverFileKbps: flvKbps, nettopOutKbps: netKbps },
	};
}

// ───────────────────────────── итог ─────────────────────────────

function check(ok, value, limit) {
	return { ok: ok === null ? null : Boolean(ok), value, limit };
}

export function verdict({ program, samples, recording, kbps, audioKbps = 128, plan }) {
	const c = {};
	c.lostTicks = check(program?.lostPct == null ? null : program.lostPct <= CRITERIA.lostTicksPct, `${program?.lostPct ?? '—'} %`, `≤ ${CRITERIA.lostTicksPct} %`);
	const fileGap = recording?.video?.maxGapSec ?? null;
	const writerGaps = program?.writer?.gapsOver1s ?? null;
	c.pauses = check(
		fileGap == null ? null : fileGap <= CRITERIA.maxPauseSec && (writerGaps ?? 0) === 0,
		`наибольшая дыра в записи ${fileGap ?? '—'} с, пауз записи в ffmpeg > 1 с: ${writerGaps ?? '—'}`,
		`нет пауз дольше ${CRITERIA.maxPauseSec} с`,
	);
	const sp = program?.speed?.window10sMin ?? null;
	c.speed = check(
		sp == null ? null : sp >= CRITERIA.minSpeed,
		`мгновенная (10 с) мин. ${sp ?? '—'}; накопительная ffmpeg мин. после 10 с ${program?.speed?.reportedMinAfter10s ?? '—'}, после 60 с ${program?.speed?.reportedMinAfter60s ?? '—'}`,
		`≥ ${CRITERIA.minSpeed} после первых 10 с`,
	);
	const sg = recording?.syncGlobal;
	const sv = recording?.syncVideo;
	const endAbs = (s) => (s && s.pairs ? Math.abs(s.lastMs) : null);
	c.syncGlobal = check(endAbs(sg) == null ? null : endAbs(sg) <= CRITERIA.maxSyncMs, sg?.pairs ? `в конце ${sg.lastMs} мс (начало ${sg.firstMs}, размах ${sg.minMs}…${sg.maxMs}, пар ${sg.pairs})` : 'пар нет', `≤ ${CRITERIA.maxSyncMs} мс`);
	c.syncVideo = check(endAbs(sv) == null ? null : endAbs(sv) <= CRITERIA.maxSyncMs, sv?.pairs ? `в конце ${sv.lastMs} мс (начало ${sv.firstMs}, размах ${sv.minMs}…${sv.maxMs}, пар ${sv.pairs})` : 'пар нет', `≤ ${CRITERIA.maxSyncMs} мс`);
	const cpu = samples?.cpu;
	const growing = cpu ? cpu.lastQuarterAvg > cpu.firstQuarterAvg * 1.15 + 5 : null;
	c.cpu = check(cpu ? cpu.pathAvg <= CRITERIA.maxCpuPct && !growing : null, cpu ? `в среднем ${cpu.pathAvg} % (программа ${cpu.appAvg} + WebContent ${cpu.webContentAvg} + ffmpeg ${cpu.ffmpegAvg}); первая четверть ${cpu.firstQuarterAvg}, последняя ${cpu.lastQuarterAvg}` : 'нет замеров', `≤ ${CRITERIA.maxCpuPct} % и не растёт`);
	const tr = program?.transport?.corePct ?? null;
	c.transport = check(tr == null ? null : tr <= CRITERIA.maxTransportPct, `${tr ?? '—'} % ядра (base64 в окне + разбор в Rust); вызов туда-обратно в среднем ${program?.transport?.invokeMsAvg ?? '—'} мс`, `≤ ${CRITERIA.maxTransportPct} % ядра`);
	const mem = samples?.memory?.growthMb ?? null;
	c.memory = check(mem == null ? null : mem <= CRITERIA.maxMemGrowthMb, `${mem ?? '—'} МБ (${samples?.memory?.pathFirstMb ?? '—'} → ${samples?.memory?.pathLastMb ?? '—'})`, `≤ ${CRITERIA.maxMemGrowthMb} МБ за 2 ч`);
	const expected = kbps + audioKbps;
	const got = samples?.traffic?.nettopOutKbps ?? samples?.traffic?.receiverFileKbps ?? null;
	c.traffic = check(got == null ? null : Math.abs(got / expected - 1) <= CRITERIA.trafficTolerance, `${got ?? '—'} кбит/с (nettop ${samples?.traffic?.nettopOutKbps ?? '—'}, файл приёмника ${samples?.traffic?.receiverFileKbps ?? '—'})`, `${expected} ± ${CRITERIA.trafficTolerance * 100} %`);
	const survived = program ? program.stopReason === 'время вышло' && !program.error : null;
	c.survived = check(survived, program ? `${program.stopReason ?? '—'}${program.error ? ` / ${program.error}` : ''}` : '—', plan === 'long' ? 'дошёл до конца через все состояния окна и экрана' : 'дошёл до конца');
	const values = Object.values(c).map((x) => x.ok);
	const go = values.every((x) => x === true) ? 'идём' : values.some((x) => x === false) ? 'не идём' : 'не хватает данных';
	return { criteria: c, decision: go };
}

const LABELS = {
	lostTicks: 'Потерянные такты',
	pauses: 'Паузы потока',
	speed: 'speed ffmpeg',
	syncGlobal: 'Рассинхрон общего тона',
	syncVideo: 'Рассинхрон звука видеослоя',
	cpu: 'CPU пути кадра',
	transport: 'Транспорт пакетов (т1)',
	memory: 'Рост памяти',
	traffic: 'Исходящий трафик',
	survived: 'Эфир дожил до конца',
};

export function renderMarkdown(res) {
	const mark = (ok) => (ok === true ? 'да' : ok === false ? '**НЕТ**' : '—');
	const lines = [];
	lines.push(`# Прогон прототипа эфира — ${res.runName}`);
	lines.push('');
	lines.push(`Решение по критериям tasks 1.5: **${res.verdict.decision}** (окончательное решение — владелец).`);
	lines.push('');
	lines.push(`План: ${res.plan ?? '—'}, минут: ${res.minutes ?? '—'}, битрейт ${res.kbps} кбит/с, запрет App Nap: ${res.activity === false ? 'нет' : 'да'}.`);
	lines.push('');
	lines.push('| критерий | значение | порог | выполнен |');
	lines.push('|---|---|---|---|');
	for (const [k, v] of Object.entries(res.verdict.criteria)) lines.push(`| ${LABELS[k] ?? k} | ${v.value} | ${v.limit} | ${mark(v.ok)} |`);
	lines.push('');
	const st = res.recording?.streams?.streams ?? [];
	if (st.length) {
		lines.push('## Запись (`proto.flv`)');
		lines.push('');
		for (const s of st) {
			lines.push(
				s.codec_type === 'video'
					? `- видео: ${s.codec_name} ${s.profile ?? ''} ${s.width}×${s.height}, ${s.r_frame_rate} к/с`
					: `- звук: ${s.codec_name} ${s.sample_rate} Гц, каналов ${s.channels}`,
			);
		}
		const v = res.recording.video;
		lines.push(`- длительность ${v.durationSec} с, кадров ${v.count}, недостающих кадров (дыры в метках) ${v.missingFrames}, опорный кадр в среднем раз в ${v.keyIntervalAvgSec} с (макс. ${v.keyIntervalMaxSec})`);
		lines.push(`- вспышек: общих ${res.recording.flashes.global}, видеослоя ${res.recording.flashes.video}; щелчков: левых ${res.recording.clicks.left}, правых ${res.recording.clicks.right}`);
		lines.push('');
	}
	if (res.program) {
		const p = res.program;
		lines.push('## Счётчики программы');
		lines.push('');
		lines.push(`- в эфире ${Math.round(p.liveSec)} с; конец: ${p.stopReason ?? '—'}${p.error ? `; ошибка: ${p.error}` : ''}`);
		lines.push(`- такты: положено ${p.ticks.due}, отправлено ${p.ticks.sent}, потеряно ${p.ticks.lost} (ворота ${p.ticks.lostGate}, проспано потоком ${p.ticks.lateSkipped}, пакет пропал ${p.ticks.stale}), наибольшее опоздание такта ${p.ticks.maxLateMs} мс`);
		lines.push(`- окно: отрисовка в среднем ${p.window.renderMsAvg} мс (макс. ${p.window.renderMsMax}), кодирование ${p.window.encMsAvg} мс (макс. ${p.window.encMsMax}); \`<video>\`: макс. расхождение ${p.window.videoDriftMaxMs} мс, перемоток ${p.window.videoSeeks}, остановок кадра ${p.window.videoStalls}`);
		lines.push(`- транспорт: ${p.transport.callsPerSec} вызовов/с, ${p.transport.b64MBPerSec} МБ/с base64, base64 в окне ${p.transport.jsSerMsPerSec} мс/с, разбор в Rust ${p.transport.rustDecodeMsPerSec} мс/с`);
		if (p.phases) {
			lines.push('');
			lines.push('| фаза | с … по (с эфира) | потеряно тактов | % | паузы записи > 1 с |');
			lines.push('|---|---|---|---|---|');
			for (const ph of p.phases) lines.push(`| ${ph.phase} | ${ph.fromSec} … ${ph.toSec} | ${ph.lost} | ${ph.lostPct ?? '—'} | ${ph.writerGapsOver1s} |`);
		}
		lines.push('');
	}
	if (res.samples) {
		const s = res.samples;
		lines.push('## Процессы');
		lines.push('');
		lines.push(`- CPU, % одного ядра, в среднем: программа ${s.cpu.appAvg}, WebContent окна эфира ${s.cpu.webContentAvg}, ffmpeg эфира ${s.cpu.ffmpegAvg} (приёмник ${s.cpu.receiverAvg} — не в счёт)`);
		lines.push(`- память пути кадра (RSS): ${s.memory.pathFirstMb} → ${s.memory.pathLastMb} МБ`);
		lines.push('');
	}
	lines.push('Подробности — `results.json`; сырые замеры — `samples.jsonl`, `stats.jsonl`, `events.log`.');
	return lines.join('\n') + '\n';
}

/** Полный анализ папки прогона → `results.json` + `results.md`. */
export async function analyzeRun(dir, { ffmpeg, ffprobe, hwaccel, log = console.log } = {}) {
	const session = readJson(path.join(dir, 'session.json'));
	const meta = readJson(path.join(dir, 'run.json')) ?? {};
	const flv = path.join(dir, 'proto.flv');
	let recording = null;
	if (fs.existsSync(flv)) {
		log('анализ записи: потоки, пакеты, щелчки, вспышки (декодирование всего файла — для 2 ч это минуты)…');
		recording = await analyzeRecording(flv, { ffmpeg, ffprobe, fps: session?.fps ?? 30, hwaccel });
	} else {
		log('proto.flv нет — анализ только по счётчикам');
	}
	const program = analyzeProgram(dir);
	const samples = analyzeSamples(dir);
	const kbps = session?.videoKbps ?? meta.kbps ?? 6000;
	const res = {
		runName: path.basename(dir),
		plan: meta.plan ?? null,
		minutes: session?.minutes ?? meta.minutes ?? null,
		kbps,
		activity: session?.activity,
		session,
		program,
		samples,
		recording,
	};
	res.verdict = verdict({ program, samples, recording, kbps, plan: meta.plan });
	fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(res, null, 2));
	fs.writeFileSync(path.join(dir, 'results.md'), renderMarkdown(res));
	return res;
}
