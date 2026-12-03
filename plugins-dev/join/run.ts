// join 0.2 — исполнение (формат v2). Склейка видео или звука друг за другом, с переходом или без.
// Перед склейкой сверяет параметры файлов (кодек, fps, time_base, размер, поворот, звук, цвет) и
// приводит несовместимые к эталону — самой большой группе одинаковых файлов. Совместимые
// склеиваются копированием (concat demuxer), с переходом — через filter_complex (xfade/acrossfade).
//
// Нода только машинная: совместимость решают полные сведения `ffmpeg.getInfo` программы
// (`ctx.machine`) — в MediaInfo договора нет time_base, частот кадров потока, звука, цвета, поворота.
//
// Аргументы ffmpeg и выходы — как у линии 0.1 (сверяет scripts/plugin-cases/join.mjs).
// Отличия от 0.1:
//   - Путь результата строит хозяин (`ctx.output`, запасное имя `$clearName (join $random(3))`, как
//     у 0.1; расширение — первого файла). Пустое «Куда сохранить», маски с именем и путь со связи —
//     тот же путь. Иначе — когда первая часть пути абсолютная (`Custom Folder...`,
//     `$projectPathGD/…`) или от папки проекта (`./`, `../`): 0.1 приклеивал её к рабочей папке
//     (`/work/…/$findTime` + `/abs/dir` → `/work/…/abs/dir…`), 0.2 кладёт файл по этому пути;
//     последняя часть-папка получает запасное имя. Правила — `outputPath` в
//     src/PluginAPI/machineContext.ts.
//   - Временные файлы (приведённые к эталону копии и список для concat) — во временной папке шага
//     `ctx.tmp` (её убирает хозяин после шага), а не рядом с результатом с удалением по одному.
//     Имена: `<имя>_conv_<n><расш>` (n — место в склейке) и `_concat_list.txt` вместо случайных.
//     Значит, копии под эталон занимают место на диске временной папки системы, а не на диске
//     результата.
//   - Строка статуса — `<infoText>: [join] …` одной строкой (у 0.1 — `[join VA] …`, с переводом
//     строки перед именем файла).
//   - ffmpeg на машине идёт через `ctx.ffmpeg.run` без длительности и подписи: процентов в строке
//     статуса во время прогона нет (у 0.1 были — `text`/`duration` у `ffmpeg.run` программы).
//   - Длительность со связи строкой (`00:00:10`) — секунды (хозяин разбирает таймкод); 0.1 делал
//     `Number(...)` и получал NaN — склейка шла без длительности.

import type node from './node';
import { defineRun, type MachineContext } from '../../kit/plugin/define';
import { baseName, extName, fileKindByExt } from '../../kit/utils/fileName';

/** Полные сведения о файле от программы (`ffmpeg.getInfo`, тип `VideoFileInfo`). */
type FileInfo = Awaited<ReturnType<MachineContext['machine']['ffmpeg']['getInfo']>>;

/** Число из значения поля; не число — `fallback`. */
const num = (value: unknown, fallback: number): number => {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
	return Number.isFinite(n) ? n : fallback;
};

/** Поворот к 0/90/180/270: -90 и 270 — один и тот же разворот. */
function normRotation(r: number | undefined): number {
	return ((Math.round(Number(r) || 0) % 360) + 360) % 360;
}

// ── Нужна ли конвертация под эталон ──────────────────────────────────────────

function needsConversion(file: FileInfo, reference: FileInfo): boolean {
	const differsBy = (a: number, b: number, epsilon = 0.01) => Math.abs(a - b) > epsilon;
	let needsConv = false;

	needsConv ||= file.codec_name !== reference.codec_name;
	needsConv ||= differsBy(file.fps, reference.fps, 0.01);
	needsConv ||= file.avg_frame_rate !== reference.avg_frame_rate;
	needsConv ||= file.r_frame_rate !== reference.r_frame_rate;
	needsConv ||= file.time_base !== reference.time_base;
	needsConv ||= file.pix_fmt !== reference.pix_fmt;
	needsConv ||= file.hasAudio !== reference.hasAudio;

	if (file.hasAudio && reference.hasAudio) {
		needsConv ||= file.audioCodec !== reference.audioCodec;
		needsConv ||= file.audioSampleRate !== reference.audioSampleRate;
		needsConv ||= file.audioChannels !== reference.audioChannels;
		needsConv ||= file.audioChannelLayout !== reference.audioChannelLayout;
	}

	needsConv ||= file.width !== reference.width;
	needsConv ||= file.height !== reference.height;
	// Поворот — часть совместимости: склейка копированием берёт матрицу поворота
	// ПЕРВОГО файла на весь ролик, и клип с другим поворотом ляжет на бок.
	needsConv ||= file.hasVideo && normRotation(file.rotation) !== normRotation(reference.rotation);
	needsConv ||= file.sar !== reference.sar;
	needsConv ||= file.color_range !== reference.color_range;
	needsConv ||= file.color_space !== reference.color_space;
	needsConv ||= file.color_primaries !== reference.color_primaries;
	needsConv ||= file.color_transfer !== reference.color_transfer;

	return needsConv;
}

// ── Эталонный файл (самая большая группа одинаковых параметров) ──────────────

function findReferenceFile(allFileInfo: FileInfo[]): FileInfo {
	const key = (info: FileInfo) =>
		`${info.codec_name}_${info.pix_fmt}_${info.avg_frame_rate}_${info.r_frame_rate}_` +
		`${info.time_base}_${info.width}_${info.height}_${normRotation(info.rotation)}_` +
		`${info.hasAudio ? `${info.audioCodec}_${info.audioSampleRate}_${info.audioChannels}` : 'noaudio'}`;

	const groups: Record<string, FileInfo[]> = {};
	for (const info of allFileInfo) {
		const k = key(info);
		if (!groups[k]) groups[k] = [];
		groups[k].push(info);
	}

	let reference = allFileInfo[0];
	let maxGroupSize = 0;
	for (const g of Object.values(groups)) {
		if (g.length > maxGroupSize) {
			maxGroupSize = g.length;
			reference = g[0];
		}
	}

	// Если 2 файла и группы равны — берём более длинный (короткий пойдёт на конвертацию).
	if (allFileInfo.length === 2 && maxGroupSize === 1) {
		reference = allFileInfo[0].durationInSeconds >= allFileInfo[1].durationInSeconds ? allFileInfo[0] : allFileInfo[1];
	}

	return reference;
}

// ── Цель приведения при смешанных ориентациях ────────────────────────────────

/**
 * Эталон, под который приводим файлы.
 *
 * Один поворот у всех видео (например, всё с одного телефона) — эталон как есть: склейка
 * копированием перенесёт общую матрицу поворота. Повороты смешаны — копированием их не
 * склеить: `concat -c copy` берёт матрицу ПЕРВОГО файла на весь ролик, и часть клипов ляжет на
 * бок. Тогда поворот впекаем в кадр: цель — развёрнутые стороны эталона и поворот 0, а эталон с
 * поворотом сам уходит в конвертацию.
 */
function joinTarget(reference: FileInfo, all: FileInfo[]): FileInfo {
	const rotations = new Set(all.filter((i) => i.hasVideo).map((i) => normRotation(i.rotation)));
	if (rotations.size <= 1) return reference;
	return {
		...reference,
		rotation: 0,
		width: reference.displayWidth || reference.width,
		height: reference.displayHeight || reference.height,
	};
}

// ── Конвертация одного файла под эталон ──────────────────────────────────────

/** Аргументы ffmpeg: файл → копия под эталон `tmpFile`. */
function conversionArgs(curFile: string, curInfo: FileInfo, reference: FileInfo, tmpFile: string): string[] {
	const vfFilters: string[] = [];
	vfFilters.push(`fps=${reference.fps}`);
	vfFilters.push(`settb=1/${reference.fps}`);
	vfFilters.push(`setpts=N/(${reference.fps}*TB)`);

	// Ориентация совпадает с эталоном → сравниваем стороны ПОТОКА и не даём ffmpeg разворачивать
	// кадр (-noautorotate): пиксели остаются как в файле, матрица поворота переносится в результат,
	// склейка копированием проходит. Не совпадает (смесь ориентаций, цель приведена к повороту 0) →
	// ffmpeg впекает поворот в кадр, и сравниваем уже развёрнутые стороны.
	const keepOrientation = normRotation(curInfo.rotation) === normRotation(reference.rotation);
	const curW = keepOrientation ? curInfo.width : curInfo.displayWidth || curInfo.width;
	const curH = keepOrientation ? curInfo.height : curInfo.displayHeight || curInfo.height;
	if (curW !== reference.width || curH !== reference.height) {
		// pad обязателен: `decrease` вписывает кадр МЕНЬШЕ эталона, а склейка копированием с
		// другим размером кадра ломает воспроизведение.
		vfFilters.push(`scale=${reference.width}:${reference.height}:force_original_aspect_ratio=decrease:force_divisible_by=2`);
		vfFilters.push(`pad=${reference.width}:${reference.height}:(ow-iw)/2:(oh-ih)/2`);
	}
	if (reference.sar) vfFilters.push(`setsar=${reference.sar}`);

	const command: string[] = [
		'-y',
		...(keepOrientation ? ['-noautorotate'] : []),
		'-i',
		curFile,
		'-c:v',
		String(reference.codec_name),
		'-pix_fmt',
		String(reference.pix_fmt),
		'-vf',
		vfFilters.join(','),
	];

	if (reference.color_primaries) command.push('-color_primaries', reference.color_primaries);
	if (reference.color_transfer) command.push('-color_trc', reference.color_transfer);
	if (reference.color_space) command.push('-colorspace', reference.color_space);

	if (reference.time_base) {
		const den = reference.time_base.split('/')[1];
		if (den) command.push('-video_track_timescale', den);
	}

	if (reference.hasAudio) {
		command.push('-c:a', reference.audioCodec || 'aac');
		if (reference.audioCodec === 'aac') {
			command.push('-b:a', reference.audioBitrate ? String(reference.audioBitrate) : '128k');
		}
		if (reference.audioChannels) command.push('-ac', String(reference.audioChannels));
		if (reference.audioSampleRate) command.push('-ar', String(reference.audioSampleRate));
	} else {
		command.push('-an');
	}

	if (extName(curFile).toLowerCase() === '.mp4') {
		command.push('-movflags', '+faststart');
	}
	command.push(tmpFile);
	return command;
}

// ── Склейка с переходом через filter_complex ─────────────────────────────────

function fadeArgs(processedFiles: string[], fileInfos: FileInfo[], fadeDuration: number, finalF: string, outputDuration: number, reference: FileInfo): string[] {
	const hasVideo = reference.hasVideo;
	const hasAudio = reference.hasAudio;
	const n = processedFiles.length;

	const inputs = processedFiles.flatMap((fp) => ['-i', fp]);
	const filters: string[] = [];

	if (hasVideo && n > 1) {
		let prevLabel = '[0:v]';
		let xfadeOffset = 0;
		for (let i = 0; i < n - 1; i++) {
			xfadeOffset += fileInfos[i].durationInSeconds - fadeDuration;
			const outLabel = `[vout${i}]`;
			filters.push(`${prevLabel}[${i + 1}:v]xfade=transition=fade:duration=${fadeDuration}:offset=${xfadeOffset.toFixed(3)}${outLabel}`);
			prevLabel = outLabel;
		}
	}

	if (hasAudio && n > 1) {
		let prevLabel = '[0:a]';
		for (let i = 0; i < n - 1; i++) {
			const outLabel = `[aout${i}]`;
			filters.push(`${prevLabel}[${i + 1}:a]acrossfade=d=${fadeDuration}:o=1${outLabel}`);
			prevLabel = outLabel;
		}
	}

	const command: string[] = ['-y', ...inputs];
	if (filters.length > 0) command.push('-filter_complex', filters.join(';'));

	if (hasVideo) command.push('-map', n > 1 ? `[vout${n - 2}]` : '[0:v]');
	if (hasAudio) command.push('-map', n > 1 ? `[aout${n - 2}]` : '[0:a]');

	if (hasVideo) {
		command.push('-c:v', reference.codec_name);
		if (reference.pix_fmt) command.push('-pix_fmt', reference.pix_fmt);
		if (reference.fps) command.push('-r', String(reference.fps));
	}
	if (hasAudio) {
		command.push('-c:a', reference.audioCodec || 'aac');
		if (reference.audioChannels) command.push('-ac', String(reference.audioChannels));
		if (reference.audioSampleRate) command.push('-ar', String(reference.audioSampleRate));
	}

	if (outputDuration > 0) command.push('-t', outputDuration.toFixed(3));
	if (extName(finalF).toLowerCase() === '.mp4') command.push('-movflags', '+faststart');
	command.push(finalF);
	return command;
}

// ── Исполнение ───────────────────────────────────────────────────────────────

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	// 1. Входы — только существующие видео и звук.
	const inputFiles: string[] = [];
	for (const curItem of inputs.inputFile ?? []) {
		if ((await ctx.files.kind(curItem)) !== 'file') continue;
		const itemType = fileKindByExt(curItem, ctx.fileKinds);
		if (itemType !== 'video' && itemType !== 'audio') continue;
		inputFiles.push(curItem);
	}
	if (inputFiles.length === 0) return { joined: [] };

	const targetDuration = num(params.finalTimecode, 0);
	const fadeDuration = Math.max(0, num(params.autoFade, 0));
	const joinType = params.joinType === 'Random' ? 'Random' : 'Sequentially';

	ctx.progress('collecting info...');

	// 2. Один файл без длительности — склеивать нечего, результат — он сам.
	if (inputFiles.length === 1 && targetDuration <= 0) return { joined: [inputFiles[0]] };

	// 3. Полные сведения обо всех файлах.
	const allFileInfo: FileInfo[] = [];
	const fileInfoMap = new Map<string, FileInfo>();
	for (const file of inputFiles) {
		ctx.signal.throwIfAborted();
		ctx.progress(`analyze ${baseName(file)}`);
		const info = await ctx.machine.ffmpeg.getInfo(file);
		allFileInfo.push(info);
		fileInfoMap.set(file, info);
	}

	// 4. Эталон.
	const reference = joinTarget(findReferenceFile(allFileInfo), allFileInfo);

	// 5. Порядок файлов.
	let orderedFiles = [...inputFiles];
	if (joinType === 'Random') orderedFiles = [...orderedFiles].sort(() => Math.random() - 0.5);

	// 6. Список для склейки: с длительностью — по кругу, пока не наберётся.
	let filesForJoin: string[] = [];
	if (targetDuration > 0) {
		let accumulated = 0;
		let cycleIdx = 0;
		while (accumulated < targetDuration) {
			const curFile = orderedFiles[cycleIdx % orderedFiles.length];
			filesForJoin.push(curFile);
			const dur = fileInfoMap.get(curFile)!.durationInSeconds;
			const overlap = filesForJoin.length > 1 ? fadeDuration : 0;
			accumulated += dur - overlap;
			cycleIdx++;
			if (cycleIdx > 10000) break;
		}
	} else {
		filesForJoin = [...orderedFiles];
	}

	// 7. Путь результата — от первого файла, с его расширением; папку создаёт хозяин.
	const finalF = await ctx.output({ ext: extName(inputFiles[0]), from: inputFiles[0], suffix: 'join' });

	// 8. Какие файлы требуют конвертации.
	const filesForJoinInfo = filesForJoin.map((f) => fileInfoMap.get(f)!);
	const needConvertFlags = filesForJoinInfo.map((info) => needsConversion(info, reference));
	const anyNeedsConversion = needConvertFlags.some(Boolean);

	// 9. Конвертация под эталон — во временную папку шага.
	const processedFiles: string[] = [];
	for (let i = 0; i < filesForJoin.length; i++) {
		ctx.signal.throwIfAborted();
		const curFile = filesForJoin[i];
		ctx.progress(`${i + 1}/${filesForJoin.length} ${baseName(curFile)}`);

		if (anyNeedsConversion && needConvertFlags[i]) {
			const ext = extName(curFile);
			const tmpFile = ctx.tmp.file(`${baseName(curFile, ext)}_conv_${i + 1}${ext}`);
			await ctx.ffmpeg.run(conversionArgs(curFile, filesForJoinInfo[i], reference, tmpFile), {
				durationSec: filesForJoinInfo[i].durationInSeconds || 100,
				text: `convert ${i + 1}/${filesForJoin.length} ${baseName(curFile)}`,
			});
			processedFiles.push(tmpFile);
		} else {
			processedFiles.push(curFile);
		}
	}

	const outputDuration = targetDuration > 0 ? targetDuration : 0;
	// Длительность для процентов в строке статуса — как у 0.1 (запасное 100 с).
	const rawDuration = filesForJoinInfo.reduce((acc, info) => acc + info.durationInSeconds, 0);
	const fadedDuration = rawDuration - Math.max(0, filesForJoin.length - 1) * fadeDuration;

	ctx.progress(`concat → ${baseName(finalF)}`);

	// 10. Склейка.
	if (fadeDuration > 0 && processedFiles.length > 1) {
		await ctx.ffmpeg.run(fadeArgs(processedFiles, filesForJoinInfo, fadeDuration, finalF, outputDuration, reference), {
			durationSec: fadedDuration || 100,
			text: `concat+fade → ${baseName(finalF)}`,
		});
	} else {
		// Простая склейка через concat demuxer: список файлов — во временной папке шага.
		const listFile = ctx.tmp.file('_concat_list.txt');
		await ctx.files.writeText(listFile, processedFiles.map((fp) => `file '${fp.replace(/'/g, "'\\''")}'`).join('\n'));
		const concatArgs = ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c:v', 'copy', '-c:a', 'copy'];
		if (outputDuration > 0) concatArgs.push('-t', outputDuration.toFixed(3));
		concatArgs.push(finalF);
		await ctx.ffmpeg.run(concatArgs, { durationSec: rawDuration || 100, text: `concat → ${baseName(finalF)}` });
	}

	ctx.log('info', `Result:\n${finalF}`);
	return { joined: [finalF] };
});
