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
