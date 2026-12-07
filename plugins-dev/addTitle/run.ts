// addTitle 0.2 — перенос исполнения 0.1 без смены ASS, шрифтов или аргументов ffmpeg.
// Сборка 0.1 остаётся для старых графов и scripts/plugin-cases/addTitle.mjs.
//
// Совместимость:
//   - titleSettings — объект окна вместо JSON-строки; декларативный {} и пустая строка 0.1
//     получают прежнюю ошибку «настройки не заданы», битый JSON — прежнюю ошибку разбора;
//   - входы и порядок обработки списка прежние: первый подходящий .srt/.vtt/.json, затем
//     каждый inputFile; чтение, detect/parse, adapt, buildPhrases/buildAssFile и все ошибки
//     выполняет общий kit/media/titleAss;
//   - проектный fonts.ensure, fonts.dir/projectDir, resolveAssFontName и createMeasurer
//     сохранены без тихой подмены шрифта; hwCaps берутся из ctx.machine;
//   - путь результата даёт ctx.output с прежним запасным именем «$clearName ($random(3))»;
//     нейтральные сегменты legacyOutputParts сохраняют и прежние /abs, ./, ../ и их связь;
//     ASS живёт в ctx.tmp и удаляется в finally при успехе и ошибке ffmpeg;
//   - status/log и метаданные ffmpeg отправляются прежними host-вызовами через ctx.machine,
//     поэтому сохраняются тексты 0.1, поворот в журнале, duration и nodeId;
//   - временную папку шага создаёт и после исполнения убирает хозяин v2; папку результата
//     создаёт ctx.output (в 0.1 отдельный fs.mkdir стоял перед ffmpeg).
//
// Окно использует те же kit/media/titleAss и buildTitleAssFilter, что этот run:
// локальные TitleEdit-панели/canvas, проектные/системные FontFace, пресеты, temp ASS
// и previewQueue. Подробности переноса — в window.tsx и useTitleAssPreview.ts.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { basename, dirname, extname } from '../../kit/utils/path';
import {
	adaptSettingsToVideo,
	buildAssFile,
	buildPhrases,
	createMeasurer,
	detectFormat,
	parseSubtitles,
	resolveAssFontName,
} from '../../kit/media/titleAss';
import { buildGraph, titleOutputExtension } from './graph';
import { readTitleSettings } from './settings';

function isTitleFile(filePath: string): boolean {
	return ['.srt', '.vtt', '.json'].includes(extname(filePath).toLowerCase());
}

/**
 * createPathForFileByPattern 0.1 ВСЕГДА ставит перед targetPath связь либо WORK_FOLDER.
 * Общий ctx.output вместо этого особо разбирает первый/последний absolute и ./ ../.
 * Не разбирая маски и не зная связь, возвращаем ему прежнюю схему двумя нейтральными
 * сегментами: '.' отключает special-case первого, '_/..' — последнего. После раскрытия
 * масок path.normalize оба сегмента исчезают, остаётся точный путь 0.1, включая сочетание
 * абсолютной части со связью. Пустой targetPath не меняется и получает обычный fallback.
 */
function legacyOutputParts(value: unknown): string[] {
	const parts = Array.isArray(value)
		? value.filter((v): v is string => typeof v === 'string' && v !== '')
		: typeof value === 'string' && value
			? [value]
			: [];
	if (parts.length === 0) return [];
	const compatible = ['.', ...parts];
	compatible[compatible.length - 1] = `_/../${compatible[compatible.length - 1]}`;
	return compatible;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, fonts } = ctx.machine;
	const finalFile: string[] = [];
	params.targetPath = legacyOutputParts(params.targetPath);

	// Пустой возврат здесь не используем: все прежние отказы остаются ошибкой ноды.
	const titleSettings = readTitleSettings(params.titleSettings);
	if (!titleSettings) {
		throw new Error('[addTitle] Настройки титров не заданы — нечего накладывать.');
	}

	const titleFiles = (inputs.inputTitle ?? []).filter(isTitleFile);
	if (titleFiles.length === 0) {
		throw new Error('[addTitle] На вход не пришёл файл субтитров (.srt/.vtt/.json).');
	}

	const titleFilePath = titleFiles[0];
	const titleContent = await ctx.files.readText(titleFilePath);
	const format = detectFormat(titleContent);
	const cues = parseSubtitles(titleContent, format);
	const hasWords = format === 'jsonfull';

	if (cues.length === 0) {
		throw new Error(`[addTitle] Из ${basename(titleFilePath)} (формат «${format}») не разобралось ни одной реплики.`);
	}

	ctx.machine.sendToMW('log', {
		text: `[addTitle] Parsed ${cues.length} segments (${format}) from ${basename(titleFilePath)}`,
	});

	for (const fileFrom of inputs.inputFile ?? []) {
		ctx.machine.sendToMW('statusbar', { text: `${ctx.description.infoText}: [add title]\n${basename(fileFrom)}` });

		let videoInfo;
		try {
			// Нужен полный VideoFileInfo: MediaInfo договора не хранит потоковые стороны и поворот,
			// которые 0.1 пишет в журнал. Сам getInfo и его ошибка остаются прежними.
			videoInfo = await ctx.machine.ffmpeg.getInfo(fileFrom);
		} catch (e) {
			throw new Error(`[addTitle] Не читаются параметры видео ${basename(fileFrom)}: ${e}`);
		}

		const realWidth = videoInfo.displayWidth || videoInfo.width;
		const realHeight = videoInfo.displayHeight || videoInfo.height;
		if (!realWidth || !realHeight) {
			throw new Error(`[addTitle] У ${basename(fileFrom)} не определились стороны кадра — накладывать титры не на что.`);
		}

		const { format, source, scaled: adapted } = adaptSettingsToVideo(titleSettings, realWidth, realHeight);

		ctx.machine.sendToMW('log', {
			text:
				`[addTitle] Кадр ${realWidth}×${realHeight}` +
				(videoInfo.rotation ? ` (поток ${videoInfo.width}×${videoInfo.height}, поворот ${videoInfo.rotation}°)` : '') +
				` → формат «${format}» ${source.videoWidth}×${source.videoHeight}, кегль ${source.text.size} → ${adapted.text.size}`,
		});

		const projectPath: string = ctx.description.projectPathGD ?? '';
		const fontResult = await fonts.ensure(adapted.text.font, projectPath);
		if (!fontResult) {
			const dir = await fonts.dir().catch(() => '');
			throw new Error(
				`[addTitle] Шрифт «${adapted.text.font}» не найден ни в проекте` +
					(projectPath ? ` (${fonts.projectDir(projectPath)})` : '') +
					`, ни на этой машине, и не скачался с Google Fonts (там только свободные шрифты). ` +
					`Откройте настройки титров и выберите шрифт заново — он положится в проект сам; ` +
					`либо положите файл в папку${dir ? ` ${dir}` : ' шрифтов приложения'} (Настройки → Пути → Шрифты).`,
			);
		}
		ctx.machine.sendToMW('log', {
			text: `[addTitle] Шрифт «${adapted.text.font}» ← ${fontResult.path}`,
		});

		let fontName = fontResult.name;
		const { info, error } = await resolveAssFontName(fontResult.path, fontResult.name, fs.toFetchUrl);
		if (info) {
			fontName = info.name;
			ctx.machine.sendToMW('log', {
				text:
					`[addTitle] Font "${fontResult.name}" → Fontname "${info.name}"` +
					` (family: "${info.family ?? '?'}", face: "${info.subfamily ?? '?'}"` +
					`, matched by ${info.viaFace ? 'face' : 'family'})`,
			});
		} else {
			throw new Error(
				`[addTitle] Не читаются имена шрифта из ${fontResult.path} (${error}) — ` +
					`libass подставил бы чужой шрифт. Замените файл шрифта «${fontResult.name}».`,
			);
		}
		const fontsDir = dirname(fontResult.path);

		const measurer = await createMeasurer(
			fontResult?.path ?? null,
			fontName,
			adapted.text.size,
			adapted.text.bold,
			adapted.text.italic,
			fs.toFetchUrl,
		);
		ctx.machine.sendToMW('log', {
			text: `[addTitle] Измерение${measurer.exact ? '' : ' ПРИБЛИЗИТЕЛЬНОЕ'}: ${measurer.note}`,
		});

		const maxWidthPx = adapted.videoWidth * (adapted.text.wrapWidth / 100);
		const phrases = buildPhrases(cues, maxWidthPx, adapted.text.maxLines, hasWords, measurer.width);

		ctx.machine.sendToMW('log', {
			text: `[addTitle] Built ${phrases.length} display phrases from ${cues.length} segments`,
		});

		if (phrases.length === 0) {
			throw new Error(`[addTitle] Из ${cues.length} реплик не собралось ни одной фразы для показа — проверьте Wrap Width / Max Lines.`);
		}

		const widest = phrases.reduce((acc, p) => p.lines.reduce((a, l) => Math.max(a, measurer.width(l)), acc), 0);
		if (widest > adapted.videoWidth) {
			ctx.machine.sendToMW('log', {
				level: 'warn',
				text: `[addTitle] Самая длинная строка ${Math.round(widest)}px шире кадра (${adapted.videoWidth}px) — проверьте Wrap Width / Size`,
			});
		}

		const assContent = buildAssFile(phrases, adapted, fontName, measurer);
		const assFile = ctx.tmp.file(`addTitle_${Date.now()}.ass`);
		await ctx.files.writeText(assFile, assContent);

		const styleLine = assContent.split('\n').find((l) => l.startsWith('Style:'));
		if (styleLine) ctx.machine.sendToMW('log', { text: `[addTitle] ${styleLine}` });

		ctx.machine.sendToMW('log', {
			text: `[addTitle] ASS written: ${assFile} (font: "${fontName}"${fontsDir ? `, fontsdir: ${fontsDir}` : ''})`,
		});

		// ctx.output создаёт папку, поэтому зовём его на месте fs.mkdir 0.1 — после ASS,
		// а не до probe/шрифтов: на этих ошибках файловая система остаётся нетронутой.
		const fileTo = await ctx.output({ ext: titleOutputExtension(titleSettings, fileFrom), from: fileFrom });

		try {
			await ctx.machine.ffmpeg.run({
				text: `${ctx.description.infoText}: [add title] ${basename(fileFrom)} → ${basename(fileTo)}`,
				duration: videoInfo.durationInSeconds || 10,
				nodeId: ctx.machine.stepId,
				command: buildGraph(
					{ ...params, titleSettings: titleSettings as unknown as Record<string, unknown> },
					{ inputFile: fileFrom, outputFile: fileTo, assFile, fontsDir },
					ctx.machine.ffmpeg.caps(),
				),
			});
			finalFile.push(fileTo);
		} catch (e) {
			ctx.machine.sendToMW('log', { level: 'error', text: `[addTitle] ffmpeg не справился: ${e}` });
			throw e;
		} finally {
			await fs.remove(assFile).catch(() => {});
		}
	}

	ctx.machine.sendToMW('log', { level: 'info', text: `Result:\n${finalFile.join('\n')}` });
	return { output: finalFile };
});
