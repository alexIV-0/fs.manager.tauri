// cutSegment 0.1 — исполнение (формат v2). Один сегмент заданной длины из каждого файла входа.
//
// По ключевому кадру (умолчание, машина и сайт) — без перекодирования:
//   1. ключевые кадры видео — `-c copy -f framecrc` в файл ctx.tmp (stdout плагину недоступен);
//   2. начало K — ключевой кадр (случайный из диапазона / последний не позже заданного);
//   3. `-ss K+0.001 -i src -t длина -c copy -avoid_negative_ts make_zero`.
//      +0.001 — поиск идёт к ключевому кадру не позже точки: ровно K при округлении вниз уводит на
//      предыдущий. make_zero держит звук синхронным с видео (замер: 0 мс; у `auto` — 39 мс).
// «Точно» и «Если короче: продлить» перекодируют — только на машине (решение add-cut-segment-plugin).
// Проверка — scripts/plugin-cases/cutSegment.mjs; замеры — openspec/changes/add-cut-segment-plugin/design.md.

import type node from './node';
import type { MediaInfo } from '../../kit/plugin/contract';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName, fileKindByExt } from '../../kit/utils/fileName';
import { convertSecondsToTimecode, convertTimecodeToSeconds } from '../../kit/utils/timecode';

/** Секунды из значения поля: число, таймкод строкой или список из одного значения; не задано — 0. */
function secondsOf(value: unknown): number {
	const raw = Array.isArray(value) ? value[0] : value;
	const n = typeof raw === 'number' ? raw : convertTimecodeToSeconds(raw);
	return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Значение выбора из списка; незнакомое — умолчание. */
function choice<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
	return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Секунды для аргумента ffmpeg и выхода: миллисекунды, без хвостовых нулей. */
const sec = (n: number): string => String(Math.round(n * 1000) / 1000);
/** Секунды для людей: журнал и ошибки. */
const human = (n: number): string => convertSecondsToTimecode(Math.max(0, n));

/** Допуск сравнения длительностей: probe округляет до миллисекунд. */
const EPS = 0.001;

/**
 * Ключевые кадры из вывода `framecrc`: `#tb 0: n/d`, строки пакетов `0, dts, pts, duration, size, crc[, F=0x..]`.
 * Ключевой пакет — без `F=` или с битом 1 во флагах. Секунды от начала файла, по возрастанию, без повторов.
 */
function parseKeyframes(text: string): number[] {
	let tb = 0;
	const out = new Set<number>();
	for (const line of text.split(/\r?\n/)) {
		const header = /^#tb 0:\s*(\d+)\/(\d+)/.exec(line);
		if (header) {
			tb = Number(header[1]) / Number(header[2]);
			continue;
		}
		if (!line || line.startsWith('#') || !tb) continue;
		const fields = line.split(',').map((f) => f.trim());
		if (fields[0] !== '0' || fields.length < 6) continue;
		const pts = Number(fields[2]);
		// Нет pts — AV_NOPTS_VALUE (-2^63).
		if (!Number.isFinite(pts) || pts < -1e15) continue;
		const flags = fields.slice(6).find((f) => f.startsWith('F='));
		if (flags && (parseInt(flags.slice(2), 16) & 1) !== 1) continue;
		out.add(Math.max(0, Math.round(pts * tb * 1e6) / 1e6));
	}
	return [...out].sort((a, b) => a - b);
}

/** Последний ключевой кадр не позже `at`; раньше всех — первый. */
function keyframeAtOrBefore(keyframes: number[], at: number): number {
	let found = keyframes[0];
	for (const k of keyframes) {
		if (k <= at + 1e-6) found = k;
		else break;
	}
	return found;
}

const FASTSTART = new Set(['.mp4', '.mov', '.m4v', '.m4a']);

/** Кодек звука при перекодировании — по контейнеру результата. */
function audioEncoder(ext: string): string {
	switch (ext.toLowerCase()) {
		case '.wav':
			return 'pcm_s16le';
		case '.mp3':
			return 'libmp3lame';
		case '.flac':
			return 'flac';
		case '.webm':
		case '.ogg':
		case '.opus':
			return 'libopus';
		default:
			return 'aac';
	}
}

/**
 * Кодек видео при перекодировании — как у исходника (ffmpeg по имени кодека берёт его кодировщик, как в
 * retimeVA), pix_fmt исходника. Кодек не узнали — по контейнеру.
 */
function videoEncoder(info: MediaInfo, ext: string): string[] {
	if (info.codec) {
		const hap = info.codec === 'hap';
		const alpha = /^(yuva|rgba|argb|bgra|abgr|gbrap|ya)/.test(info.pixFmt ?? '');
		return [
			'-c:v',
			...(hap ? ['hap', '-format', alpha ? 'hap_alpha' : 'hap'] : [info.codec]),
			...(info.pixFmt && !hap ? ['-pix_fmt', info.pixFmt] : []),
		];
	}
	const e = ext.toLowerCase();
	if (e === '.mov') return ['-c:v', 'prores_ks'];
	if (e === '.webm') return ['-c:v', 'libvpx-vp9'];
	return ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'];
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const segments: string[] = [];
	const starts: string[] = [];
	const files = inputs.source ?? [];
	if (files.length === 0) {
		ctx.log('warn', 'нет исходника — пропуск');
		return { segment: segments, segmentStart: starts };
	}

	const startMode = choice(params.startMode, ['random', 'value', 'end'] as const, 'random');
	const accuracy = choice(params.accuracy, ['keyframe', 'exact'] as const, 'keyframe');
	const ifShort = choice(params.ifShort, ['whole', 'error', 'pad'] as const, 'whole');
	const keepAudio = params.keepAudio !== false;

	/** Перекодирование — только машина: сайт режет копированием (нагрузка на сервер). */
	const needMachine = (what: string) => {
		if (ctx.host !== 'machine') {
			throw new Error(`«${what}» перекодирует файл и доступно только в программе. На сайте выберите «Точность: По ключевому кадру» и «Если исходник короче: Весь файл» или «Ошибка».`);
		}
	};
	if (accuracy === 'exact') needMachine('Точно');

	// Длина — секунды: число поля или связь (таймкод; файл — его длительность, подставляет хозяин).
	const length = secondsOf(params.segmentLength);
	if (!(length > 0)) throw new Error('Задайте «Длину» или подключите к ней таймкод или файл (например, аудио).');

	for (const [i, src] of files.entries()) {
		ctx.signal.throwIfAborted();
		const name = baseName(src);
		ctx.progress(`${i + 1}/${files.length} ${name}`);

		const info = await ctx.ffmpeg.probe(src);
		// Обложка mp3 — тоже видеопоток; звуковое расширение решает.
		const isVideo = info.hasVideo && fileKindByExt(src, ctx.fileKinds) !== 'audio';
		if (!isVideo && !info.hasAudio) {
			ctx.log('warn', `${name}: нет ни видео, ни звука — пропуск`);
			continue;
		}
		const duration = info.durationSec;
		if (!(duration > 0)) {
			ctx.log('warn', `${name}: не удалось узнать длительность — пропуск`);
			continue;
		}

		const ext = extName(src);
		const withAudio = isVideo ? keepAudio && info.hasAudio : true;
		const maps = isVideo ? ['-map', '0:v:0', ...(withAudio ? ['-map', '0:a:0'] : [])] : ['-map', '0:a:0'];
		const faststart = FASTSTART.has(ext.toLowerCase()) ? ['-movflags', '+faststart'] : [];
		const encode = [...(isVideo ? videoEncoder(info, ext) : []), ...(withAudio ? ['-c:a', audioEncoder(ext)] : [])];
		/** Запуск ffmpeg в файл результата (аргументы — без выхода). */
		const cut = async (args: string[], segLength: number) => {
			const out = await ctx.output({ ext, from: src, suffix: 'segment' });
			await ctx.ffmpeg.run(['-y', ...args, ...faststart, out], { durationSec: segLength, text: name });
			return out;
		};

		// ── Исходник короче нужной длины ──────────────────────────────────
		let out: string;
		let start = 0;
		if (duration < length - EPS) {
			if (ifShort === 'error') throw new Error(`${name}: исходник ${human(duration)} короче нужной длины ${human(length)}.`);
			if (ifShort === 'pad') {
				needMachine('Продлить');
				const pad = [
					...(isVideo ? ['-vf', `tpad=stop_mode=clone:stop_duration=${sec(length - duration)}`] : []),
					...(withAudio ? ['-af', `apad=whole_dur=${sec(length)}`] : []),
				];
				out = await cut(['-i', src, ...maps, ...pad, ...encode, '-t', sec(length)], length);
				ctx.log('info', `${name}: исходник ${human(duration)} продлён до ${human(length)}`);
			} else {
				out = await cut(['-i', src, ...maps, '-c', 'copy', '-avoid_negative_ts', 'make_zero'], duration);
				ctx.log('warn', `${name}: исходник ${human(duration)} короче нужной длины ${human(length)} — взят весь файл`);
			}
		} else {
			// ── Желаемое начало ──────────────────────────────────────────────
			let lo = 0;
			let hi = duration - length;
			let want: number;
			if (startMode === 'random') {
				const head = secondsOf(params.skipHead);
				const tail = secondsOf(params.skipTail);
				if (duration - tail - length >= head) {
					lo = head;
					hi = duration - tail - length;
				} else if (head || tail) {
					ctx.log('warn', `${name}: с отступами ${human(head)} / ${human(tail)} сегмент ${human(length)} не помещается — отступы не учтены`);
				}
				want = lo + Math.random() * Math.max(0, hi - lo);
			} else if (startMode === 'value') {
				const asked = secondsOf(params.startAt);
				want = Math.min(asked, hi);
				if (want < asked - EPS) ctx.log('info', `${name}: начало сдвинуто с ${human(asked)} до ${human(want)} — после него файла не хватает на ${human(length)}`);
			} else {
				want = hi;
			}
			want = Math.max(0, want);

			start = want;
			if (accuracy === 'exact') {
				out = await cut(['-ss', sec(start), '-i', src, '-t', sec(length), ...maps, ...encode], length);
			} else {
				if (isVideo) {
					const list = ctx.tmp.file(`keyframes-${i + 1}.txt`);
					await ctx.ffmpeg.run(['-y', '-v', 'error', '-i', src, '-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', list], { text: `${name}: ключевые кадры` });
					const keyframes = parseKeyframes(await ctx.files.readText(list));
					if (keyframes.length === 0) {
						ctx.log('warn', `${name}: ключевые кадры не найдены — начало по ближайшей точке поиска ffmpeg`);
					} else if (startMode === 'random') {
						// Равновероятно из ключевых кадров диапазона; в диапазоне ни одного (редкие ключевые
						// кадры) — последний не позже случайной точки.
						const inRange = keyframes.filter((k) => k >= lo - 1e-6 && k <= hi + 1e-6);
						start = inRange.length ? inRange[Math.floor(Math.random() * inRange.length)] : keyframeAtOrBefore(keyframes, want);
					} else {
						start = keyframeAtOrBefore(keyframes, want);
					}
				}
				const seek = start > 0 ? ['-ss', (start + 0.001).toFixed(4)] : [];
				out = await cut([...seek, '-i', src, '-t', sec(length), ...maps, '-c', 'copy', '-avoid_negative_ts', 'make_zero'], length);
			}
			ctx.log('info', `${name}: начало ${human(start)}, длина ${human(length)} (${accuracy === 'exact' ? 'точно' : 'по ключевому кадру'})`);
		}

		if ((await ctx.files.kind(out)) !== 'file') {
			ctx.log('warn', `${name}: ffmpeg не создал файл`);
			continue;
		}
		segments.push(out);
		starts.push(sec(start));
	}

	return { segment: segments, segmentStart: starts };
});
