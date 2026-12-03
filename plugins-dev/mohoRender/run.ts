// mohoRender 0.2 — исполнение (формат v2, только машина, mac/win).
// Рендерит каждый Moho-проект через CLI: `-render <проект> -output <путь> -format …
// -options <строка формата> -multithread yes -verbose`, как у 0.1. Кадровые форматы
// (jpeg/png/tga/bmp) рендерятся в `<имя>_%04d.<ext>`; на выход — все кадры по маске имени.
//
// Путь к Moho — `ctx.description.programmPath.moho`: как у 0.1, берётся только МАССИВ
// настроек (первый элемент); иначе — запасной 'C:\Program Files\Moho 14\Moho.exe'.
// Путь результата — хозяин (`ctx.output`, расширение из формата): пустое «Куда сохранить» —
// «$clearName ($random(3))» в рабочей папке, связь — папка перед частями. Папку создаёт он.
// Тип выхода — typeFrom по расширению «otputFormat» (typeByExtension у 0.1).
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/mohoRender.mjs):
//   - строка статуса — `<infoText>: [mohoRender] <имя>` (тег — id плагина; у 0.1 —
//     `[Moho Render]`); статус ошибки `[ERROR] Render failed: …` — без изменений;
//   - `platforms: mac/win` в манифесте (у 0.1 поля не было);
//   - вход принимает любой файл (тип file включает moho), у 0.1 — только moho;
//   - абсолютная/относительная (`./`, `../`) первая часть «Куда сохранить» — как есть
//     (у 0.1 уезжала внутрь рабочей папки — общая ошибка v1, см. join 0.2);
//   - временная папка шага создаётся и убирается хозяином.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';
import { joinPath } from '../../kit/utils/filePath';

/** Папка пути без завершающего делителя (как path.dirname у 0.1). */
function dirOf(p: string): string {
	return p.slice(0, p.length - baseName(p).length).replace(/[\\/]+$/, '');
}

/** Путь без расширения (папка + имя). */
function stemOf(p: string): string {
	const ext = extName(p);
	return ext ? p.slice(0, p.length - ext.length) : p;
}

function extractExtension(format: string): string {
	const match = format.match(/^([A-Za-z0-9]+)/);
	return match ? match[1].toLowerCase() : format.toLowerCase();
}

function getMohoFormat(ext: string): string {
	const map: Record<string, string> = {
		mov: 'QT',
		mp4: 'MP4',
		m4v: 'MP4',
		avi: 'AVI',
		jpeg: 'JPEG',
		jpg: 'JPEG',
		png: 'PNG',
		tga: 'TGA',
		bmp: 'BMP',
	};
	return map[ext.toLowerCase()] || ext.toUpperCase();
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, exec, sendToMW } = ctx.machine;
	const finalFile: string[] = [];

	const format = typeof params.otputFormat === 'string' && params.otputFormat ? params.otputFormat : 'MP4 (MPEG4-AAC)';
	const ext = extractExtension(format);
	const isImageFormat = ['jpeg', 'png', 'tga', 'bmp'].includes(ext);

	// Как у 0.1: только массив настроек; строка/отсутствие — запасной путь Moho 14.
	const programmPath = ctx.description.programmPath?.moho;
	const mohoExe = (Array.isArray(programmPath) ? programmPath[0] : null) || 'C:\\Program Files\\Moho 14\\Moho.exe';

	for (const mohoProjRaw of inputs.inputFile ?? []) {
		ctx.signal.throwIfAborted();
		// Moho откроет проект САМ — наш код этого открытия не увидит. Путь может
		// указывать в облачную папку, где файла на диске ещё нет. Вне зеркала no-op.
		const mohoProj = await fs.local(mohoProjRaw);
		// Путь с расширением формата; папку создаёт хозяин.
		const out = await ctx.output({ ext: `.${ext}`, from: mohoProj });
		const fileToBase = stemOf(out);

		const outputPath = isImageFormat ? `${fileToBase}_%04d.${ext}` : `${fileToBase}.${ext}`;
		ctx.progress(baseName(mohoProj));

		try {
			const args = [
				'-render',
				mohoProj,
				'-output',
				outputPath,
				'-format',
				getMohoFormat(ext),
				'-options',
				format,
				'-multithread',
				'yes',
				'-verbose',
			];

			ctx.log('info', `🎬 Starting Moho render: ${format}\n[cmd]: ${mohoExe} ${args.join(' ')}`);

			const result = await exec(mohoExe, args);
			if (result.exit_code !== 0) {
				throw new Error(`Moho exited with code ${result.exit_code}: ${result.stderr.slice(-400)}`);
			}

			// Парсим stdout для прогресс-лога (не для UI, а для history)
			const frameLines = result.stdout
				.split('\n')
				.map((l) => l.trim())
				.filter((l) => /Frame\s+\d+\s+\(\d+\/\d+\)/.test(l));
			if (frameLines.length > 0) {
				ctx.log('info', `[Moho] ${frameLines[frameLines.length - 1]}`);
			}

			if (isImageFormat) {
				const dir = dirOf(outputPath);
				const searchPattern = baseName(outputPath).replace('%04d', '');
				const allFiles = await fs.filesByExt(dir, [ext]);
				const matched = allFiles.filter((f) => f.includes(searchPattern));
				finalFile.push(...matched.map((f) => joinPath(dir, f)));
				ctx.log('info', `✅ Rendered ${matched.length} images`);
			} else {
				if (!(await fs.existsFile(outputPath))) {
					throw new Error(`Output file not found: ${outputPath}`);
				}
				finalFile.push(outputPath);
				ctx.log('info', `✅ Rendered video: ${baseName(outputPath)}`);
			}
		} catch (error: any) {
			// Как у 0.1: статус ошибки без приставки infoText.
			sendToMW('statusbar', { text: `[ERROR] Render failed: ${error.message}` });
			ctx.log('error', `❌ Error: ${error.message}`);
			throw error;
		}
	}

	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { rendered: finalFile };
});
