// copyFile 0.2 — исполнение (формат v2, только машина).
//
// Копирует каждый вход в путь из «Куда сохранить». Путь собирает хозяин (`ctx.output` —
// это и есть логика copyFile 0.1: абсолютная папка как есть, `./` `../` от папки проекта,
// иначе связь или рабочая папка; пусто — `$clearName ($random(3))`, расширение — от входа).
// Само копирование, проверка и удаление исходника — файловая система программы
// (`ctx.machine.fs`), как у 0.1: облачный исходник докачивается только если устарел.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/copyFile.mjs):
//   - строка статуса — `<infoText>: [copyFile] a → b` (у 0.1 — `[copy file]`);
//   - папку результата создаёт хозяин (`ctx.output`) до копирования — у 0.1 её создавало само
//     копирование; плюс временная папка шага (создаётся и убирается хозяином);
//   - нет входа — пустой выход (у 0.1 — падение на `undefined`);
//   - вход не принимает тип `folders` (папку): у портов v2 такого типа нет.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs } = ctx.machine;
	const overwriteOldest = params.overwriteOldest === true;
	const deleteAfter = params.deleteAfter === true;
	const copied: string[] = [];

	for (const fileFrom of inputs.inputFile ?? []) {
		ctx.signal.throwIfAborted();
		// Расширение — как у входа (у папки его нет): ctx.output снимает то, что дописал движок, и ставит это же.
		const fileTo = await ctx.output({ ext: extName(fileFrom), from: fileFrom });
		ctx.progress(`${baseName(fileFrom)} → ${baseName(fileTo)}`);

		// Одна команда вместо цепочки «проверить → скачать → скопировать»: сначала актуальность
		// по индексу (ноль байт), качает — только если устарело. Локальный исходник — по mtime.
		const res = await fs.copyFromCloud(fileFrom, fileTo, overwriteOldest);
		if (res.action === 'skippedExists' || res.action === 'skippedUpToDate') {
			if (res.action === 'skippedExists') console.log('Destination exists and overwrite=false:', fileTo);
			else console.log('Destination is up to date — skip:', baseName(fileTo));
			copied.push(fileTo);
			continue;
		}

		// Результат действительно появился (защита от тихого отказа); exists — вход бывает папкой.
		if (!(await fs.exists(fileTo))) {
			throw new Error(`[copyFile] Copy failed: ${baseName(fileFrom)} → ${baseName(fileTo)}`);
		}

		if (deleteAfter) {
			// Исходник из зеркала `remove` убирает и с диска, и из каталога облака. Отказ — в журнал,
			// не молча: «галочка стоит, а файл на месте» выглядит как поломка ноды.
			await fs.remove(fileFrom).catch((e: unknown) => {
				ctx.log('warn', `[copyFile] Не удалось удалить исходник ${baseName(fileFrom)}: ${String(e)}`);
			});
		}

		copied.push(fileTo);
	}

	ctx.log('info', `Result:\n${copied.join('\n')}`);
	return { copied };
});
