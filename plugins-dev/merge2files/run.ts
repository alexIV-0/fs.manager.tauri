// merge2files 0.2 — исполнение (формат v2). Каждый файл входа «Видео, звук или картинка»
// с каждым звуком: замена или смешивание дорожки, два звука — смешивание, картинка —
// стоп-кадр на длину звука. Команды ffmpeg — как у 0.1 (сверка с бандлом 0.1 —
// scripts/plugin-cases/merge2files.mjs).
//
// Где выполняется — машина и сайт. Основной режим (видео + звук) видео не перекодирует:
// `-c:v copy`, перекодируется только звук. Видео кодируется в двух режимах: картинка →
// стоп-кадр (`libx264 -tune stillimage`) и «Подогнать скорость видео» (`setpts` + `libx264`).
// Кодировщик программный, без аппаратных и без ctx.machine; на сайте долгий перекод упрётся
// в предел времени запуска плагина. Не нужен перекод видео на сайте — `hosts: ['machine']`.
//
// Отличия от 0.1:
//   - «Duration Mode» работает: 0.1 читал `_item.dyrationMode` (опечатка) и всегда считал
//     длительность «по видео». upgrade ставит обновлённой ноде `video` — результат тот же.
//   - Путь — `ctx.output` (запасное имя то же: `$clearName ($random(3))`); абсолютный путь в
//     «Куда сохранить» 0.1 ставил внутрь рабочей папки, хозяин v2 берёт его как есть.
//   - Вид входа (видео, звук, картинка) — по `ctx.fileKinds` (на машине — тот же словарь
//     настроек, что `_description.typeOfFile` у 0.1).
//   - Строка статуса и подпись ffmpeg: `<infoText>: [merge2files] <видео> + <звук>` (у 0.1 —
//     `[merge 2 files]` и перенос строки); длительность для процентов — та же, что у 0.1.
//   - Тип выхода в программе — по входу «Видео, звук или картинка» (`accepted`, выход двух типов),
//     у 0.1 — по расширению «Формата». Совпадает для видео → mp4 и звука → mp3/wav; картинка → mp4
//     даёт тип image, видео → mp3 — video. Тип выхода от поля у v2 не зависит.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, fileKindByExt } from '../../kit/utils/fileName';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const finalFile: string[] = [];

	const inputVA = inputs.inputVA ?? [];
	const inputA = inputs.inputA ?? [];
	if (inputVA.length === 0 || inputA.length === 0) {
		ctx.log('warn', `[merge2files] One of the inputs is empty, skipping`);
		return { file: finalFile };
	}

	const durationMode = typeof params.durationMode === 'string' ? params.durationMode.toLowerCase().trim() : 'video';
	const changeSpeed = params.changeVideoSpeed === true;
	const mixAudio = params.mixAudio === true;
	const outputFormat = typeof params.outputFormat === 'string' && params.outputFormat !== '' ? params.outputFormat : 'mp4';

	for (const fileVA of inputVA) {
		const typeVA = fileKindByExt(fileVA, ctx.fileKinds);
		const infoVA = await ctx.ffmpeg.probe(fileVA);

		for (const fileA of inputA) {
			ctx.signal.throwIfAborted();
			const infoA = await ctx.ffmpeg.probe(fileA);
			const pair = `${baseName(fileVA)} + ${baseName(fileA)}`;
			ctx.progress(pair);

			let duration: number;
			switch (durationMode) {
				case 'video':
					duration = typeVA === 'video' ? infoVA.durationSec : infoA.durationSec;
					break;
				case 'audio':
					duration = typeVA === 'audio' ? infoVA.durationSec : infoA.durationSec;
					break;
				case 'min':
					duration = Math.min(infoVA.durationSec, infoA.durationSec);
					break;
				default:
					duration = Math.max(infoVA.durationSec, infoA.durationSec);
			}
			// Картинка своей длительности не имеет — стоп-кадр тянется на всю длину звука.
			if (typeVA === 'image') duration = infoA.durationSec;

			const fileTo = await ctx.output({ ext: `.${outputFormat}`, from: fileVA });
			ctx.log('info', `outputFile:\n${fileTo}`);

			let speedFilter = '';
			if (changeSpeed && typeVA === 'video' && infoVA.durationSec > 0 && duration > 0) {
				const ratio = infoVA.durationSec / duration;
				speedFilter = `[0:v]setpts=${(1 / ratio).toFixed(4)}*PTS[v]`;
			}

			// Картинка — зацикленный видеовход, чтобы стоп-кадр держался всю длину звука.
			const inputVAArgs = typeVA === 'image' ? ['-loop', '1'] : [];
			const t = String(duration);
			let ffmpegArgs: string[];
			if (typeVA === 'image') {
				// Стоп-кадр + звук → видео. Чётные стороны и yuv420p — для совместимости проигрывателей.
				ffmpegArgs = [
					'-filter_complex',
					'[0:v]scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v]',
					'-map',
					'[v]',
					'-map',
					'1:a',
					'-c:v',
					'libx264',
					'-tune',
					'stillimage',
					'-c:a',
					'aac',
					'-t',
					t,
				];
			} else if (typeVA === 'video') {
				if (mixAudio && infoVA.hasAudio) {
					ffmpegArgs = speedFilter
						? ['-filter_complex', `${speedFilter};[0:a][1:a]amix=inputs=2[a]`, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-c:a', 'aac', '-t', t]
						: ['-filter_complex', '[0:a][1:a]amix=inputs=2[a]', '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-t', t];
				} else {
					ffmpegArgs = speedFilter
						? ['-filter_complex', speedFilter, '-map', '[v]', '-map', '1:a', '-c:v', 'libx264', '-c:a', 'aac', '-t', t]
						: ['-c:v', 'copy', '-c:a', 'aac', '-map', '0:v', '-map', '1:a', '-t', t];
				}
			} else {
				// Оба — звук: смешивание.
				ffmpegArgs = ['-filter_complex', '[0:a][1:a]amix=inputs=2[a]', '-map', '[a]', '-t', t];
			}

			await ctx.ffmpeg.run(['-y', ...inputVAArgs, '-i', fileVA, '-i', fileA, ...ffmpegArgs, fileTo], { durationSec: duration, text: pair });
			finalFile.push(fileTo);
		}
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { file: finalFile };
});
