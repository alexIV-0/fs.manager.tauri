// getPicFromFileByTime 0.2 — исполнение (формат v2). Кадры видео картинками: по пришедшим
// таймкодам, через равные отрезки или в начале сцен. Логика выбора моментов — та же, что
// у 0.1 (перенесена как есть); сверка с бандлом 0.1 — scripts/plugin-cases/getPicFromFileByTime.mjs.
//
// Где выполняется — только машина (`hosts: ['machine']`). Режим по умолчанию (длительность 0)
// и галочка «сцены» берут стыки из `ctx.machine.ffmpeg.detectScenes`. Переносимо его сделать
// можно (ffmpeg `metadata=print:file=<tmp>` + разбор), но разбор стыков —
// `parseSceneTimestamps` — живёт в src/PluginAPI/host.ts: без переноса его в kit/ (с
// переэкспортом в host.ts) у плагина была бы своя копия, которая разойдётся с программой.
// Перенесут — ноде можно дать `site`.
//
// Отличия от 0.1:
//   - Связь поля «Duration» (`splitBy`) стала входом «Таймкоды» с тем же id: связи графа
//     остаются (вход принимает таймкод, строку и файлы), а значение поля переехало в `duration`
//     (upgrade). Вход «Таймкоды» в ноде — отдельной строкой над полем «Duration».
//   - Путь: `ctx.output({ suffix: 'pics' })` вместо своей сборки маски. Пустое «Куда сохранить»,
//     маски имени и путь со связи — как у 0.1; абсолютный путь в «Куда сохранить» 0.1 ставил
//     внутрь рабочей папки, хозяин v2 берёт его как есть (решение 2 design).
//   - Строка статуса: `<infoText>: [getPicFromFileByTime] <файл>`, у ffmpeg — `… <файл> (N/M)` с той же
//     длительностью отрезка для процентов (у 0.1 — `[get pic from video]` и перенос строки).
//   - Отрицательная «Duration» у 0.1 зацикливала нарезку; у 0.2 она — 0 (кадры по сценам).

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName } from '../../kit/utils/fileName';

/** Форматы, которые ffmpeg пишет картинкой; другое — jpeg (как у 0.1). */
const ALLOWED = ['jpeg', 'jpg', 'png', 'webp', 'bmp', 'tiff'];

type Span = { stTime: number; sceneDuration: number };

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** Таймкод строкой → секунды: `ЧЧ:ММ:СС[.мс]`, `ММ:СС[.мс]`, `ЧЧ.ММ.СС`, число. Иначе `null`. */
function parseTimecodeToSeconds(raw: string): number | null {
	const tc = raw.trim();
	if (!tc) return null;

	let match = tc.match(/^(\d+):(\d{2}):(\d{2})(?:[.,](\d+))?$/);
	if (match) {
		const ms = match[4] ? parseInt(match[4]) / Math.pow(10, match[4].length) : 0;
		return parseInt(match[1]) * 3600 + parseInt(match[2]) * 60 + parseInt(match[3]) + ms;
	}
	match = tc.match(/^(\d+):(\d{2})(?:[.,](\d+))?$/);
	if (match) {
		const ms = match[3] ? parseInt(match[3]) / Math.pow(10, match[3].length) : 0;
		return parseInt(match[1]) * 60 + parseInt(match[2]) + ms;
	}
	match = tc.match(/^(\d+)\.(\d{2})\.(\d{2})$/);
	if (match) {
		return parseInt(match[1]) * 3600 + parseInt(match[2]) * 60 + parseInt(match[3]);
	}
	const n = parseFloat(tc);
	if (!isNaN(n)) return n;
	return null;
}

/** Секунды → `ЧЧ.ММ.СС` для имени файла. */
function formatTimecodeForFilename(timecode: number): string {
	const total = Math.floor(timecode);
	const pad = (n: number) => n.toString().padStart(2, '0');
	return `${pad(Math.floor(total / 3600))}.${pad(Math.floor((total % 3600) / 60))}.${pad(total % 60)}`;
}

/** Отрезки по стыкам сцен: каждый — не длиннее `splitBy` (0 — сцена целиком). Как у 0.1. */
function spansByScenes(timeStamp: number[], splitBy: number): Span[] {
	const spans: Span[] = [];
	let i = 0;
	let startSceneTime = timeStamp[i];
	let accumulatedDuration = 0;

	while (i < timeStamp.length - 1) {
		const nextTime = timeStamp[i + 1];
		let curStTimeScene = timeStamp[i];
		if (timeStamp[i] < startSceneTime) curStTimeScene = startSceneTime;
		const curSceneLength = Math.round((nextTime - curStTimeScene) * 1000) / 1000;

		if (curSceneLength >= splitBy && splitBy > 0) {
			if (accumulatedDuration > 0) {
				spans.push({ stTime: startSceneTime, sceneDuration: accumulatedDuration });
				accumulatedDuration = 0;
			}
			spans.push({ stTime: curStTimeScene, sceneDuration: splitBy });
			startSceneTime = curStTimeScene + splitBy;
		} else if (accumulatedDuration === 0) {
			if (timeStamp[i] > startSceneTime) startSceneTime = timeStamp[i];
			accumulatedDuration = curSceneLength;
			i++;
		} else if (accumulatedDuration + curSceneLength <= splitBy) {
			accumulatedDuration += curSceneLength;
			i++;
		} else {
			spans.push({ stTime: startSceneTime, sceneDuration: accumulatedDuration });
			accumulatedDuration = 0;
		}
	}
	if (accumulatedDuration > 0) spans.push({ stTime: startSceneTime, sceneDuration: accumulatedDuration });
	return spans;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const sceneDetect = params.sceneDetection === true;
	// Отрицательный шаг у 0.1 зацикливал нарезку; здесь он — 0 (по сценам).
	const splitBy = Math.max(0, num(params.duration, 0));
	const rawFormat = typeof params.outputFormat === 'string' && params.outputFormat !== '' ? params.outputFormat.toLowerCase() : 'jpeg';
	const outputFormat = ALLOWED.includes(rawFormat) ? rawFormat : 'jpeg';
	// Как у 0.1: 0 — тоже «не задано», значит 2.
	const qualityPic = num(params.qualityPic, 0) || 2;
	const ext = `.${outputFormat}`;

	// Пришедшие таймкоды: значение — таймкод, иначе путь текстового файла с таймкодами.
	let importedTimestamps: number[] | null = null;
	const splitByImport = inputs.splitBy ?? [];
	if (splitByImport.length > 0) {
		const list: number[] = [];
		const add = (t: number) => {
			if (!list.includes(t)) list.push(t);
		};
		for (const val of splitByImport) {
			const parsed = parseTimecodeToSeconds(val);
			if (parsed !== null) {
				add(parsed);
				continue;
			}
			let content = '';
			try {
				content = await ctx.files.readText(val);
			} catch {
				continue;
			}
			for (const line of content.split(/[\r\n,;]+/).map((l) => l.trim()).filter(Boolean)) {
				const t = parseTimecodeToSeconds(line);
				if (t !== null) add(t);
			}
		}
		importedTimestamps = list.sort((a, b) => a - b);
	}

	const frames: string[] = [];
	for (const input of inputs.inputFile ?? []) {
		ctx.signal.throwIfAborted();
		// Путь от хозяина: папка — его, имя кадров — `N [ЧЧ.ММ.СС] <имя>` рядом (как у 0.1).
		const base = await ctx.output({ ext, from: input, suffix: 'pics' });
		const dir = base.slice(0, base.length - baseName(base).length);
		const fileName = baseName(base, ext);

		const info = await ctx.ffmpeg.probe(input);
		const name = baseName(input);
		ctx.progress(name);

		let spans: Span[];
		if (importedTimestamps !== null) {
			spans = importedTimestamps.filter((t) => t < info.durationSec).map((t) => ({ stTime: t, sceneDuration: 0 }));
		} else if (sceneDetect || splitBy === 0) {
			const timeStamp = await ctx.machine.ffmpeg.detectScenes(input);
			timeStamp.push(info.durationSec);
			spans = spansByScenes(timeStamp, splitBy);
		} else {
			spans = [];
			for (let stTime = 0; stTime < info.durationSec; stTime += splitBy) {
				spans.push({ stTime, sceneDuration: Math.min(info.durationSec - stTime, splitBy) });
			}
		}

		for (const [n, { stTime, sceneDuration }] of spans.entries()) {
			ctx.signal.throwIfAborted();
			const out = `${dir}${n + 1} [${formatTimecodeForFilename(stTime)}] ${fileName}${ext}`;
			await ctx.ffmpeg.run(['-y', '-ss', String(stTime), '-i', input, '-vframes', '1', '-q:v', String(qualityPic), out], {
				durationSec: sceneDuration,
				text: `${name} (${n + 1}/${spans.length})`,
			});
			frames.push(out);
		}
	}

	ctx.log('info', `Result:\n${frames.join('\n')}`);
	return { frames };
});
