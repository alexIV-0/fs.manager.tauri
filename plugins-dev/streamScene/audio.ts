// Чистые части звука сцены (design Д5): плейлист видео и расписание фоновой музыки в сэмплах,
// выбор следующего трека, огибающая `onlyWhenNoVideoAudio`, сведение и мягкий ограничитель.
//
// Всё считается от номера сэмпла (кадра стерео) 44,1 кГц, целыми: блоки, нарезанные как угодно,
// склеиваются в тот же звук, что один длинный блок.

import { STREAM_SCENE_LIMITS_V1 } from '../../kit/plugin/contract';
import { seedOf, seededRandom } from './random';

/** Частота звука сцены — та же, что у эфира: стерео 44,1 кГц. */
export const RATE: number = STREAM_SCENE_LIMITS_V1.audio.sampleRate;
/** Затухание и возврат фоновой музыки под звук видео, с. */
export const FADE_SEC = 0.5;
/** Выше этого уровня сумма источников мягко поджимается, чтобы не выйти за 1,0. */
export const LIMIT_KNEE = 0.9;

/** Кусок блока: кадры `[from, from + count)` файла (трека) `file` ложатся в блок с кадра `outFrom`. */
export type Segment = { file: number; from: number; outFrom: number; count: number };

/** Начала файлов в сэмплах по их длительностям в секундах: `[0, s1, s1 + s2, …, всего]`. */
export function sampleStarts(durationsSec: readonly number[], rate = RATE): number[] {
	const out = [0];
	let sum = 0;
	for (const d of durationsSec) {
		sum += d > 0 && Number.isFinite(d) ? d : 0;
		out.push(Math.round(sum * rate));
	}
	return out;
}

/** Индекс `k`, для которого `starts[k] ≤ pos < starts[k + 1]` (двоичный поиск; `starts` не убывает). */
function findStart(starts: readonly number[], pos: number): number {
	let lo = 0;
	let hi = starts.length - 2;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (starts[mid] <= pos) lo = mid;
		else hi = mid - 1;
	}
	// Файлы нулевой длины пропускаются: ищем первый с непустым отрезком.
	while (lo < starts.length - 2 && starts[lo + 1] <= pos) lo++;
	return lo;
}

/**
 * Где в плейлисте лежат кадры блока `[localFrom, localFrom + count)` (время слоя в сэмплах):
 * по кругу при `loop`, без него — до конца плейлиста (дальше тишина). Отрицательное время — слой
 * ещё не начался (тишина).
 */
export function playlistSegments(starts: readonly number[], loop: boolean, localFrom: number, count: number): Segment[] {
	const total = starts[starts.length - 1] ?? 0;
	const out: Segment[] = [];
	if (!(total > 0) || count <= 0) return out;
	let done = 0;
	let pos = localFrom;
	if (pos < 0) {
		const skip = Math.min(count, -pos);
		done += skip;
		pos += skip;
	}
	while (done < count) {
		let w: number;
		if (loop) w = ((pos % total) + total) % total;
		else if (pos >= total) break;
		else w = pos;
		const k = findStart(starts, w);
		const len = Math.min(count - done, starts[k + 1] - w);
		out.push({ file: k, from: w - starts[k], outFrom: done, count: len });
		done += len;
		pos += len;
	}
	return out;
}

/** Что показывать в момент `localSec` плейлиста: файл, время в нём; `ended` — плейлист без круга кончился. */
export function playlistAt(durationsSec: readonly number[], loop: boolean, localSec: number): { file: number; offset: number; ended: boolean } | null {
	const total = durationsSec.reduce((s, d) => s + (d > 0 && Number.isFinite(d) ? d : 0), 0);
	if (!(total > 0)) return null;
	let t = Math.max(0, localSec);
	let ended = false;
	if (loop) t = t % total;
	else if (t >= total) {
		ended = true;
		t = total;
	}
	let start = 0;
	let last = -1;
	for (let k = 0; k < durationsSec.length; k++) {
		const d = durationsSec[k] > 0 && Number.isFinite(durationsSec[k]) ? durationsSec[k] : 0;
		if (d <= 0) continue;
		last = k;
		if (t < start + d) return { file: k, offset: t - start, ended };
		start += d;
	}
	// Конец плейлиста без круга: последний кадр последнего файла.
	return { file: last, offset: durationsSec[last], ended: true };
}

/** Следующий трек: случайный, не тот же подряд, если треков больше одного. `prev = null` — первый. */
export function nextTrack(prev: number | null, count: number, rand: () => number): number {
	if (count <= 1) return 0;
	if (prev === null) return Math.min(count - 1, Math.floor(rand() * count));
	const r = Math.min(count - 2, Math.floor(rand() * (count - 1)));
	return r >= prev ? r + 1 : r;
}

/**
 * Расписание фоновой музыки: треки (по длинам в сэмплах) подряд без пауз, порядок — `nextTrack` с
 * зерном от `id` слоя. Строится лениво по мере того, как время уходит вперёд; одно зерно и те же
 * длины — тот же порядок. Треки нулевой длины не играют.
 */
export class TrackSchedule {
	private readonly playable: number[];
	private readonly rand: () => number;
	/** Трек (индекс в исходном списке) и начало каждого отрезка расписания. */
	readonly tracks: number[] = [];
	readonly starts: number[] = [0];

	constructor(readonly lengths: readonly number[], seed: string) {
		this.playable = lengths.map((len, i) => (len > 0 ? i : -1)).filter((i) => i >= 0);
		this.rand = seededRandom(seedOf(seed));
	}

	get empty(): boolean {
		return this.playable.length === 0;
	}

	/** Достроить расписание до сэмпла `until` (не включая). */
	private extend(until: number): void {
		while (!this.empty && this.starts[this.starts.length - 1] <= until) {
			const prevPos = this.tracks.length ? this.playable.indexOf(this.tracks[this.tracks.length - 1]) : null;
			const track = this.playable[nextTrack(prevPos, this.playable.length, this.rand)];
			this.tracks.push(track);
			this.starts.push(this.starts[this.starts.length - 1] + this.lengths[track]);
		}
	}

	/** Первые `n` треков расписания (для проверки порядка). */
	order(n: number): number[] {
		while (!this.empty && this.tracks.length < n) this.extend(this.starts[this.starts.length - 1]);
		return this.tracks.slice(0, n);
	}

	/** Куски блока `[localFrom, localFrom + count)`; `file` — индекс трека в исходном списке. */
	segments(localFrom: number, count: number): Segment[] {
		if (this.empty || count <= 0) return [];
		this.extend(localFrom + count);
		return playlistSegments(this.starts, false, localFrom, count).map((s) => ({ ...s, file: this.tracks[s.file] }));
	}
}

/** Состояние огибающей музыки: коэффициент после последнего выданного сэмпла и номер следующего сэмпла. */
export type EnvelopeState = { gain: number; end: number };

/** Шаг огибающей на сэмпл: от 1 до 0 за `fadeSec`. */
export function envelopeStep(fadeSec = FADE_SEC, rate = RATE): number {
	return 1 / (fadeSec * rate);
}

const approach = (g: number, target: number, by: number) => (g < target ? Math.min(target, g + by) : Math.max(target, g - by));

/**
 * Коэффициенты музыки на блок `[from, from + count)`: к `target` (0 — глушит звук видео, 1 — нет) не
 * быстрее `step` на сэмпл. Пропуск между блоками огибающая проходит так, как прошла бы. Первый блок
 * начинается сразу с `target` — эфир не начинается с затухания.
 */
export function envelopeBlock(state: EnvelopeState | null, target: number, from: number, count: number, step: number): { gains: Float32Array; state: EnvelopeState } {
	let g = state ? state.gain : target;
	if (state && from > state.end) g = approach(g, target, (from - state.end) * step);
	const gains = new Float32Array(Math.max(0, count));
	for (let i = 0; i < gains.length; i++) {
		g = approach(g, target, step);
		gains[i] = g;
	}
	return { gains, state: { gain: g, end: from + count } };
}

/**
 * Прибавить к `dst` (стерео перемежённый) кадры `src` с кадра `dstFrame`, умножив на `gain` — число
 * или коэффициент на каждый кадр блока `dst` (`gain[dstFrame + i]`).
 */
export function mixInto(dst: Float32Array, src: Float32Array, gain: number | Float32Array, dstFrame = 0): void {
	const frames = Math.min(src.length >> 1, (dst.length >> 1) - dstFrame);
	for (let i = 0; i < frames; i++) {
		const g = typeof gain === 'number' ? gain : gain[dstFrame + i];
		if (g === 0) continue;
		const o = (dstFrame + i) * 2;
		dst[o] += src[i * 2] * g;
		dst[o + 1] += src[i * 2 + 1] * g;
	}
}

/** Мягкий ограничитель: до `LIMIT_KNEE` — как есть, выше — плавно к 1,0 и не дальше. */
export function softLimit(x: number): number {
	const a = Math.abs(x);
	if (a <= LIMIT_KNEE) return x;
	const room = 1 - LIMIT_KNEE;
	return Math.sign(x) * (LIMIT_KNEE + room * Math.tanh((a - LIMIT_KNEE) / room));
}

/** Сводка: сумма источников со своими громкостями, затем мягкий ограничитель. `count` — кадров стерео. */
export function mixSources(sources: readonly { data: Float32Array; gain: number | Float32Array; at?: number }[], count: number): Float32Array {
	const out = new Float32Array(count * 2);
	for (const s of sources) mixInto(out, s.data, s.gain, s.at ?? 0);
	for (let i = 0; i < out.length; i++) out[i] = softLimit(out[i]);
	return out;
}

// ── Реакции (add-stream-reactions Д6, Д11) ─────────────────────────────────────────────────────────────────

/** Приглушение музыки: вниз за столько секунд, назад — за столько (образец: ~0,15 с / ~0,5 с). */
export const DUCK_DOWN_SEC = 0.15;
export const DUCK_UP_SEC = 0.5;

export type Duck = { level: number; from: number; until: number };
export type DuckState = { gain: number; end: number; base: number };

/** Цель приглушения в момент `t` (с): самая глубокая из действующих приглушений и приглушение за персонажа; нет — 1. */
export function duckTarget(ducks: readonly Duck[], t: number, characterLevel: number | null): number {
	let target = 1;
	for (const d of ducks) if (t >= d.from - 1e-9 && t < d.until) target = Math.min(target, Math.min(1, Math.max(0, d.level)));
	if (characterLevel !== null) target = Math.min(target, Math.min(1, Math.max(0, characterLevel)));
	return target;
}

/**
 * Коэффициенты приглушения на блок `[from, from + count)` (сэмплы): к цели — за `DUCK_DOWN_SEC` (вниз) и назад от
 * достигнутой глубины — за `DUCK_UP_SEC` (вверх), шаг пропорционален расстоянию; пропущенные между блоками сэмплы
 * огибающая проходит так, как прошла бы. Первый блок — с 1. Блоки, нарезанные как угодно, склеиваются в ту же кривую.
 */
export function duckBlock(state: DuckState | null, targetAt: (t: number) => number, from: number, count: number, rate = RATE): { gains: Float32Array; state: DuckState } {
	const at = (sample: number) => targetAt(sample / rate);
	let g = state ? state.gain : 1;
	let base = state ? state.base : 1;
	const stepTo = (goal: number, sec: number) => Math.max(1e-6, 1 - (goal < 1 ? goal : base)) / (sec * rate);
	if (state && from > state.end) {
		// Пропуск: идём по той же кривой по одному сэмплу (пропуски короткие — такта).
		for (let s = state.end; s < from; s++) {
			const goal = at(s);
			if (goal < g) {
				g = Math.max(goal, g - stepTo(goal, DUCK_DOWN_SEC));
				base = Math.min(base, goal);
			} else if (goal > g) g = Math.min(goal, g + stepTo(goal, DUCK_UP_SEC));
		}
	}
	const gains = new Float32Array(Math.max(0, count));
	for (let i = 0; i < gains.length; i++) {
		const goal = at(from + i);
		if (goal < g) {
			g = Math.max(goal, g - stepTo(goal, DUCK_DOWN_SEC));
			base = Math.min(base, goal);
		} else if (goal > g) g = Math.min(goal, g + stepTo(goal, DUCK_UP_SEC));
		gains[i] = g;
	}
	return { gains, state: { gain: g, end: from + count, base } };
}

/** Множитель громкости по децибелам разбора (`media.gainDb`); нет — 1. */
export const gainOfDb = (db: number | null | undefined): number => (typeof db === 'number' && Number.isFinite(db) ? 10 ** (db / 20) : 1);

/** Кусок музыки: кадры файла `file` с `from`, в блок с `outFrom`; `fade` — сведение равной мощности на отрезке. */
export type MusicPiece = { file: number; from: number; outFrom: number; count: number; fade: 'none' | 'out' | 'in' | null; theta0: number; dTheta: number; gain: number };

/**
 * Расписание фоновой музыки v2 (Д11): треки подряд (порядок — `nextTrack` с зерном от id слоя, как в v1), со сведением
 * `crossfade` (сэмплы): следующий начинается за `crossfade` до конца предыдущего — или до начала его тихого хвоста
 * (`tails`, сэмплы, когда `useTails`), сведение равной мощности (cos / sin). Без сведения (`crossfade` = 0) — как v1:
 * трек целиком, стык без паузы. `gains` — множители треков (разбор `gainDb`). Строится лениво по мере времени.
 *
 * Сведение не длиннее, чем позволяют треки (ревизия 2026-12-23): на стыке — не больше половины звучащей части каждого
 * из двух треков, так что вход и выход трека не накладываются, а следующий трек всегда начинается позже предыдущего
 * (иначе трек короче сведения давал начала 0, −2, −4… и расписание не кончалось). Треки не короче двух сведений —
 * как раньше. Окно сведения смешивается один раз: до него — трек как есть (или вход), в нём — только выход.
 */
export class MusicSchedule {
	private readonly playable: number[];
	private readonly rand: () => number;
	readonly tracks: number[] = [];
	readonly starts: number[] = [0];
	/** Конец звучания трека k (следующий начинается за сведение до него, если сведение есть). */
	readonly ends: number[] = [];
	/** Сведение трека k со следующим, сэмплы: окно `[starts[k + 1], starts[k + 1] + fades[k])` — k выходит, k + 1 входит. */
	readonly fades: number[] = [];
	/** Следующий трек не начинается раньше этого сэмпла (перенастройка на лету: уже звучавшее не переигрывается). */
	private notBefore = 0;

	constructor(
		readonly lengths: readonly number[],
		readonly tails: readonly number[],
		readonly crossfade: number,
		readonly gains: readonly number[],
		seed: string,
	) {
		this.playable = lengths.map((len, i) => (len > 0 ? i : -1)).filter((i) => i >= 0);
		this.rand = seededRandom(seedOf(seed));
	}

	get empty(): boolean {
		return this.playable.length === 0;
	}

	/** Звучащая часть трека, сэмплы: без тихого хвоста при сведении (хвост не длиннее «длина − сведение»). */
	private audible(track: number): number {
		const length = this.lengths[track];
		const tail = this.crossfade > 0 ? Math.max(0, Math.min(this.tails[track] ?? 0, length - this.crossfade)) : 0;
		return length - tail;
	}

	/** Следующий трек по зерну (тот же ряд случайных чисел, что у v1-расписания). */
	private draw(): number {
		const k = this.tracks.length;
		const prevPos = k ? this.playable.indexOf(this.tracks[k - 1]) : null;
		return this.playable[nextTrack(prevPos, this.playable.length, this.rand)];
	}

	private extend(until: number): void {
		while (!this.empty && this.starts[this.starts.length - 1] <= until) {
			const k = this.tracks.length;
			const track = this.draw();
			const audible = this.audible(track);
			let start = 0;
			if (k) {
				// Сведение на стыке — не длиннее половины звучащей части обоих треков: следующий начинается позже предыдущего.
				const fade = Math.max(0, Math.min(this.crossfade, Math.floor((this.ends[k - 1] - this.starts[k - 1]) / 2), Math.floor(audible / 2)));
				start = Math.max(this.ends[k - 1] - fade, this.notBefore);
				this.fades.push(fade);
				// `starts[0]` уже стоит (начало первого трека — 0): дальше — по одному на новый трек.
				this.starts.push(start);
			}
			this.tracks.push(track);
			this.ends.push(start + audible);
		}
	}

	/**
	 * Перенастройка на лету (`apply` сменил `crossfadeSec` или `useTails`, ревизия 2026-12-23): треки прежнего расписания
	 * `prev`, начавшиеся до сэмпла `at`, остаются как звучали (тот же порядок — то же зерно; текущий трек не
	 * перезапускается), конец последнего из них — по новым правилам, дальше — новое сведение; следующий трек не начинается
	 * раньше `at`. `prev` без концов и сведений — v1-расписание (`TrackSchedule`: стык без сведения). Только у нового
	 * расписания (до первого куска).
	 */
	continueFrom(prev: { readonly tracks: readonly number[]; readonly starts: readonly number[]; readonly ends?: readonly number[]; readonly fades?: readonly number[] }, at: number): void {
		if (this.empty || this.tracks.length || !(at > 0)) return;
		let keep = 0;
		while (keep < prev.tracks.length && prev.starts[keep] < at) keep++;
		for (let k = 0; k < keep; k++) {
			const track = this.draw();
			// Другой ряд треков (не тот же список файлов) — прежнего порядка не продолжить: расписание с нуля.
			if (track !== prev.tracks[k]) throw new Error('расписание музыки: другой порядок треков');
			if (k) {
				this.fades.push(prev.fades ? prev.fades[k - 1] : 0);
				this.starts.push(prev.starts[k]);
			}
			this.tracks.push(track);
			this.ends.push(prev.ends ? prev.ends[k] : prev.starts[k + 1]);
		}
		if (keep) this.ends[keep - 1] = this.starts[keep - 1] + this.audible(this.tracks[keep - 1]);
		this.notBefore = at;
	}

	/** Первые `n` треков расписания (для проверки порядка). */
	order(n: number): number[] {
		while (!this.empty && this.tracks.length < n) this.extend(this.starts[this.starts.length - 1]);
		return this.tracks.slice(0, n);
	}

	/** Куски блока `[localFrom, localFrom + count)` (время слоя в сэмплах); отрицательное время — тишина. */
	pieces(localFrom: number, count: number): MusicPiece[] {
		if (this.empty || count <= 0) return [];
		this.extend(localFrom + count + this.crossfade);
		const out: MusicPiece[] = [];
		for (let k = 0; k < this.tracks.length; k++) {
			const start = this.starts[k];
			const track = this.tracks[k];
			const gain = this.gains[track] ?? 1;
			const hasNext = k + 1 < this.tracks.length;
			// Сведение: окно [nextStart, nextStart + outLen) — трек k выходит (cos), k + 1 входит (sin) — `fades[k]`.
			const inLen = k > 0 ? this.fades[k - 1] : 0;
			const outLen = hasNext ? this.fades[k] : 0;
			const nextStart = hasNext ? this.starts[k + 1] : Infinity;
			const end = hasNext ? nextStart + outLen : start + this.lengths[track];
			if (end <= localFrom || start >= localFrom + count) continue;
			const from = Math.max(start, localFrom);
			const to = Math.min(end, localFrom + count);
			const piece = (f: number, t: number, fade: MusicPiece['fade']): MusicPiece => {
				const len = fade === 'out' ? outLen : fade === 'in' ? inLen : 0;
				return { file: track, from: f - start, outFrom: f - localFrom, count: t - f, fade, theta0: len ? (f - (fade === 'out' ? nextStart : start)) / len : 0, dTheta: len ? 1 / len : 0, gain };
			};
			// До окна выхода — трек как есть (первые `inLen` сэмплов — вход); окно выхода — только выход: перекрытие
			// смешивается один раз.
			const outAt = outLen > 0 ? nextStart : Infinity;
			const before = Math.min(to, outAt);
			if (from < before) out.push(piece(from, before, inLen > 0 && from < start + inLen ? 'in' : null));
			if (to > outAt) out.push(piece(Math.max(from, outAt), to, 'out'));
		}
		return out;
	}
}

/** Коэффициент куска на кадр `i` куска: сведение равной мощности — cos (выход) / sin (вход) от угла θ·π/2. */
export function pieceGain(piece: MusicPiece, i: number): number {
	const theta = Math.min(1, Math.max(0, piece.theta0 + i * piece.dTheta));
	const k = piece.fade === 'out' ? Math.cos(theta * Math.PI / 2) : piece.fade === 'in' ? Math.sin(theta * Math.PI / 2) : 1;
	return k * piece.gain;
}
