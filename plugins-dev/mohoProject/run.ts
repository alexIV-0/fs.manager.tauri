// mohoProject 0.2 — исполнение (формат v2, только машина, mac/win).
// Пишет script.lua рядом с исходным проектом и гоняет Moho (`exec` программы), пока в папке
// есть аудиофайлы: Moho сам открывает проект, переносит звук в used/ и сохраняет новый проект.
// На выход — новые .moho (все, кроме исходного имени), как у 0.1.
//
// Путь к Moho — `ctx.description.programmPath.moho` (строка или массив из настроек, как
// читал 0.1). Расширения аудио/moho — `ctx.fileKinds` (тот же description.typeOfFile).
// fs.local перед записью пути в lua: Moho открывает файл сам, облачный путь гидратируем.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/mohoProject.mjs):
//   - строка статуса — `<infoText>: [mohoProject] Processing (N audio files)` (тег — id
//     плагина; у 0.1 — `[Moho Project]`);
//   - `platforms: mac/win` в манифесте (Moho есть только там; у 0.1 поля не было);
//   - вход принимает любой файл (тип file включает moho), у 0.1 — только moho;
//   - временная папка шага создаётся хозяином (не используется, убирается им же).

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';

/** Тот же путь с другим именем файла (делитель сохраняется). */
function withName(p: string, name: string): string {
	return p.slice(0, p.length - baseName(p).length) + name;
}

export default defineRun<typeof node>(async ({ inputs }, ctx) => {
	const { fs, exec } = ctx.machine;
	const finalFile: string[] = [];

	const inputFiles = inputs.inputFile ?? [];
	if (inputFiles.length === 0) throw new Error('inputFile is empty');

	// Путь уходит в lua-скрипт, который Moho исполнит сам: файл обязан лежать на
	// диске ДО запуска. Вне зеркала `fs.local` ничего не делает.
	const inputFilePath = await fs.local(inputFiles[0]);
	const projectFolder = withName(inputFilePath, '');
	const originalMohoProject = baseName(inputFilePath, extName(inputFilePath));

	const mohoRaw = ctx.description.programmPath?.moho;
	const mohoPath = (Array.isArray(mohoRaw) ? String(mohoRaw[0]) : String(mohoRaw)).trim();
	if (!mohoPath) throw new Error('[mohoProject] description.programmPath.moho не указан');

	const scriptPath = `${projectFolder}script.lua`;
	const luaScript =
		`taperedCogs = false
function MohoScript(moho)
	local file_path = "${inputFilePath.replace(/\\/g, '\\\\')}"
	moho:FileOpen(file_path)
	gd_auto_animation_general:Run(moho)
end
`;

	try {
		await fs.write(scriptPath, luaScript);

		const audioExts: string[] = ctx.fileKinds['audio'] ?? [];
		const mohoExts: string[] = ctx.fileKinds['moho'] ?? [];

		let audioFiles = await fs.filesByExt(projectFolder, audioExts);
		while (audioFiles.length > 0) {
			ctx.signal.throwIfAborted();
			ctx.progress(`Processing (${audioFiles.length} audio files)`);

			const result = await exec(mohoPath, [scriptPath]);
			if (result.exit_code !== 0) {
				throw new Error(`Moho exited with code ${result.exit_code}: ${result.stderr.slice(-400)}`);
			}

			audioFiles = await fs.filesByExt(projectFolder, audioExts);
		}

		const mohoProjects = await fs.filesByExt(projectFolder, mohoExts);
		for (const mohoProj of mohoProjects) {
			const projName = baseName(mohoProj, extName(mohoProj));
			if (projName !== originalMohoProject) {
				finalFile.push(`${projectFolder}${mohoProj}`);
			}
		}

		await fs.remove(scriptPath).catch(() => {});
	} catch (error) {
		ctx.log('info', `❌ Error in Moho plugin: ${error}`);
		throw error;
	}

	return { project: finalFile };
});
