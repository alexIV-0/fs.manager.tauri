// addTitle — добавляет субтитры (SRT/VTT/JSON) в видео через ffmpeg ass-фильтр.
// Tauri-port: spawn/fs/os через @plugin-api/tauri helper, поиск шрифтов
// через fontsGetList (Rust обходит системные папки сам).

import path from 'path';
import type { PluginContext } from '../../src/PluginAPI/host';
import { createPathForFileByPattern } from '../../src/Utils/createPathForFileByPattern';
import { buildEncodeArgs, encodeExt, encodeProfile } from '../../src/Utils/ffmpegCaps';
// Сборка ASS живёт в ядре (`src/Utils/titleAss`) — тот же код строит превью в
// панели настроек, поэтому превью и результат не могут разойтись.
import {
	TitleSettings,
	parseSubtitles,
	detectFormat,
	adaptSettingsToVideo,
	buildPhrases,
	buildAssFile,
	createMeasurer,
	resolveAssFontName,
	escapeFilterPath,
	normalizeTitleSettings,
} from '../../src/Utils/titleAss';


function isTitleFile(filePath: string): boolean {
	return ['.srt', '.vtt', '.json'].includes(path.extname(filePath).toLowerCase());
}

export async function addTitle(_item: any, _description: any, ctx: PluginContext): Promise<string[]> {
	const { fs, ffmpeg, fonts, paths, sendToMW } = ctx;
	const finalFile: string[] = [];

	let curPath: string[] = _item.targetPath?.length > 0 ? [..._item.targetPath] : ['$clearName ($random(3))'];
	if (_item.import.targetPath?.length > 0) {
		curPath.unshift(..._item.import.targetPath);
	} else {
		curPath.unshift('$localFolder', '$mainFolderName', '$projectName', '$findTime');
	}

	// Все выходы ниже — ОШИБКА УЗЛА, а не тихий `return`. Пустой возврат выглядел
	// для раннера успехом: чек зелёный, файла нет, а падала следующая нода, которая
	// не нашла результат предыдущей — искать причину приходилось не там, где она.
	let titleSettings: TitleSettings | null = null;
	const raw = _item.titleSettings;
	if (raw) {
		try {
			titleSettings = normalizeTitleSettings(typeof raw === 'string' ? JSON.parse(raw) : raw);
		} catch (e) {
			throw new Error(`[addTitle] Настройки титров не разбираются: ${e}`);
		}
	}
	if (!titleSettings) {
		throw new Error('[addTitle] Настройки титров не заданы — нечего накладывать.');
	}

	const titleFiles: string[] = (_item.import.inputTitle ?? []).filter(isTitleFile);
	if (titleFiles.length === 0) {
		throw new Error('[addTitle] На вход не пришёл файл субтитров (.srt/.vtt/.json).');
	}

	const titleFilePath = titleFiles[0];
	const titleContent = await fs.read(titleFilePath);
	const format = detectFormat(titleContent);
	const cues = parseSubtitles(titleContent, format);
	const hasWords = format === 'jsonfull';

	if (cues.length === 0) {
		throw new Error(`[addTitle] Из ${path.basename(titleFilePath)} (формат «${format}») не разобралось ни одной реплики.`);
	}

	sendToMW('log', {
		text: `[addTitle] Parsed ${cues.length} segments (${format}) from ${path.basename(titleFilePath)}`,
	});

	const tmpDir = await paths.tmpdir();

	// Дефолт (`quality`) — тот же libx264 -preset fast -crf 18, что был зашит в команду:
	// у титров текст первым сыпется на артефактах, поэтому crf ниже, чем у остальных нод.
	const enc = titleSettings.encode ?? encodeProfile('quality');

	for (const fileFrom of (_item.import.inputFile ?? []) as string[]) {
		const patternPath = createPathForFileByPattern(curPath, _description, fileFrom);
		// Расширение диктует выбранный контейнер: имя из паттерна оставляем, хвост меняем.
		const fileTo = path.join(
			path.dirname(patternPath),
			`${path.basename(patternPath, path.extname(patternPath))}.${encodeExt(enc, fileFrom)}`,
		);

		sendToMW('statusbar', { text: `${_description.infoText}: [add title]\n${path.basename(fileFrom)}` });

		let videoInfo;
		try {
			videoInfo = await ffmpeg.getInfo(fileFrom);
		} catch (e) {
			throw new Error(`[addTitle] Не читаются параметры видео ${path.basename(fileFrom)}: ${e}`);
		}

		// Стороны КАДРА, а не потока: ffmpeg разворачивает видео сам, до `-vf`, и
		// фильтр `ass` получает уже повёрнутый кадр. По width/height потока
		// вертикальный ролик выглядел горизонтальным — выбирался не тот формат
		// титров, а PlayRes расходился с кадром, и libass растягивал ВЕСЬ скрипт
		// неравномерно: текст раздувался, а плашка под ним сжималась.
		const realWidth = videoInfo.displayWidth || videoInfo.width;
		const realHeight = videoInfo.displayHeight || videoInfo.height;
		if (!realWidth || !realHeight) {
			throw new Error(`[addTitle] У ${path.basename(fileFrom)} не определились стороны кадра — накладывать титры не на что.`);
		}

		const { format, source, scaled: adapted } = adaptSettingsToVideo(titleSettings, realWidth, realHeight);

		sendToMW('log', {
			text:
				`[addTitle] Кадр ${realWidth}×${realHeight}` +
				(videoInfo.rotation ? ` (поток ${videoInfo.width}×${videoInfo.height}, поворот ${videoInfo.rotation}°)` : '') +
				` → формат «${format}» ${source.videoWidth}×${source.videoHeight}, кегль ${source.text.size} → ${adapted.text.size}`,
		});

		// Шрифт берём ИЗ ПРОЕКТА: модалка титров кладёт выбранный файл в
		// `<project>/options/fonts`, а проект ездит между машинами целиком — значит
		// на воркере и у коллеги шрифт тот же самый, без установки в систему.
		// Не нашли там — машинная папка и система, и только потом Google Fonts
		// (этим закрыты старые флоу, сохранённые до появления папки).
		//
		// Не нашли вообще нигде — ОСТАНАВЛИВАЕМСЯ. Раньше здесь была тихая подмена
		// на Arial/Helvetica, и на машине без нужного шрифта прогон доезжал до конца
		// с чужими титрами: единственным следом была строка в логе.
		const projectPath: string = _description.projectPathGD ?? '';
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
		// Откуда именно взялся файл — видно только отсюда, а от этого зависит
		// картинка: системный тёзка может оказаться другим файлом.
		sendToMW('log', {
			text: `[addTitle] Шрифт «${adapted.text.font}» ← ${fontResult.path}`,
		});
		// В панели шрифт выбирают ФАЙЛОМ, а libass ищет его по ИМЕНИ из таблицы `name`
		// самого файла — stem («ArialHB», «Georgia Bold») с этими именами обычно не
		// совпадает, и тогда шрифт молча подменяется. Имя добываем сами, см. fontFamily.ts.
		let fontName = fontResult.name;
		const { info, error } = await resolveAssFontName(fontResult.path, fontResult.name, fs.toFetchUrl);
		if (info) {
			fontName = info.name;
			sendToMW('log', {
				text:
					`[addTitle] Font "${fontResult.name}" → Fontname "${info.name}"` +
					` (family: "${info.family ?? '?'}", face: "${info.subfamily ?? '?'}"` +
					`, matched by ${info.viaFace ? 'face' : 'family'})`,
			});
		} else {
			// Имя из таблицы `name` не прочиталось — значит libass будет искать по stem
			// файла и с большой вероятностью подставит чужой шрифт. Это ровно та тихая
			// подмена, от которой мы уходим, поэтому останавливаемся, а не «как-нибудь».
			throw new Error(
				`[addTitle] Не читаются имена шрифта из ${fontResult.path} (${error}) — ` +
					`libass подставил бы чужой шрифт. Замените файл шрифта «${fontResult.name}».`,
			);
		}
		// fontsdir гарантирует, что libass подхватит файл даже если он не в системном кэше.
		const fontsDir = path.dirname(fontResult.path);

		// Переносы строк и геометрию блока считаем ИЗМЕРЕННЫМ текстом — тем же
		// шрифтом и тем же движком, что и превью в панели. Иначе рендер ломает
		// строки не там, где панель, и настройки «не совпадают» ещё до ASS.
		const measurer = await createMeasurer(
			fontResult?.path ?? null,
			fontName,
			adapted.text.size,
			adapted.text.bold,
			adapted.text.italic,
			fs.toFetchUrl,
		);
		// Логируем ВСЕГДА: переносы и ширина плашки считаются этим измерением, и
		// если оно съехало, картинка ломается молча — по логу видно, чем мерили.
		sendToMW('log', {
			text: `[addTitle] Измерение${measurer.exact ? '' : ' ПРИБЛИЗИТЕЛЬНОЕ'}: ${measurer.note}`,
		});

		const maxWidthPx = adapted.videoWidth * (adapted.text.wrapWidth / 100);
		const phrases = buildPhrases(cues, maxWidthPx, adapted.text.maxLines, hasWords, measurer.width);

		sendToMW('log', {
			text: `[addTitle] Built ${phrases.length} display phrases from ${cues.length} segments`,
		});

		if (phrases.length === 0) {
			throw new Error(`[addTitle] Из ${cues.length} реплик не собралось ни одной фразы для показа — проверьте Wrap Width / Max Lines.`);
		}

		// Страховка от расхождения измерителя с libass: строка шире кадра — это
		// всегда видно на картинке, но по логу иначе не отличить от «так настроено».
		const widest = phrases.reduce((acc, p) => p.lines.reduce((a, l) => Math.max(a, measurer.width(l)), acc), 0);
		if (widest > adapted.videoWidth) {
			sendToMW('log', {
				level: 'warn',
				text: `[addTitle] Самая длинная строка ${Math.round(widest)}px шире кадра (${adapted.videoWidth}px) — проверьте Wrap Width / Size`,
			});
		}

		const assContent = buildAssFile(phrases, adapted, fontName, measurer);
		const assFile = path.join(tmpDir, `addTitle_${Date.now()}.ass`);
		await fs.write(assFile, assContent);

		// Строка стиля целиком: в ней все цвета, кегль, начертание и обводка —
		// единственный способ проверить «цвет не тот» фактом, а не на глаз по кадру.
		// Файл после прогона удаляется, посмотреть его потом уже негде.
		const styleLine = assContent.split('\n').find((l) => l.startsWith('Style:'));
		if (styleLine) sendToMW('log', { text: `[addTitle] ${styleLine}` });

		sendToMW('log', {
			text: `[addTitle] ASS written: ${assFile} (font: "${fontName}"${fontsDir ? `, fontsdir: ${fontsDir}` : ''})`,
		});

		await fs.mkdir(path.dirname(fileTo));

		const assFilter = fontsDir
			? `ass=${escapeFilterPath(assFile)}:fontsdir=${escapeFilterPath(fontsDir)}`
			: `ass=${escapeFilterPath(assFile)}`;

		try {
			await ffmpeg.run({
				text: `${_description.infoText}: [add title] ${path.basename(fileFrom)} → ${path.basename(fileTo)}`,
				duration: videoInfo.durationInSeconds || 10,
				nodeId: _item.id,
				command: ['-y', '-i', fileFrom, '-vf', assFilter, '-c:a', 'copy', ...buildEncodeArgs(enc, ctx.hwCaps), fileTo],
			});
			finalFile.push(fileTo);
		} catch (e) {
			// Пробрасываем: и настоящий сбой ffmpeg, и остановку полосы (HostAbortError).
			// Раньше здесь была только запись в лог — узел заканчивался «успехом» с
			// пустым результатом. Хвост stderr уже внутри ошибки хоста.
			sendToMW('log', { level: 'error', text: `[addTitle] ffmpeg не справился: ${e}` });
			throw e;
		} finally {
			await fs.remove(assFile).catch(() => {});
		}
	}

	sendToMW('log', { level: 'info', text: `Result:\n${finalFile.join('\n')}` });
	return finalFile;
}
