// aeProcess 0.2 — запуск JSX в After Effects, поведение 0.1.
// Отличия: путь результата строит ctx.output (у абсолютной/относительной первой части —
// общие правила v2); статус — одной строкой с префиксом [aeProcess]; добавленные свойства
// приходят отдельно в inputs/params и собираются обратно в inObj.aeInput по именам.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { dirName, extName } from '../../kit/utils/fileName';
import { isAbsolutePath, joinPath } from '../../kit/utils/filePath';

const STATIC = new Set(['aeScript', 'targetPath', 'operation', 'maxWaitTime', 'killPreviousAE']);
const ALLOW = ['clearName', 'curItem', 'findTime', 'localFolder', 'mainFolderName', 'mainFolderPath', 'mainWorkFolder', 'pathForDelete', 'projectPathGD', 'typeOfFile', 'year'];

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, ae, sendToMW } = ctx.machine;
	const description = ctx.description;
	const fileForName = typeof description.pathForDelete === 'string' ? description.pathForDelete : '';
	const fileTo = await ctx.output({ ext: extName(fileForName), from: fileForName });

	ctx.progress(typeof description.curItem === 'string' ? description.curItem : '');

	const importedScript = inputs.aeScript?.[0];
	const pickedScript = typeof params.aeScript === 'string' ? params.aeScript : '';
	const rawScript = (importedScript || pickedScript || '').trim();
	if (!rawScript) throw new Error('[aeProcess] AE-скрипт не задан — выбери файл в ноде или подай его на вход «AE script»');
	const scriptRef = isAbsolutePath(rawScript) ? rawScript : joinPath(String(description.projectPathGD ?? ''), rawScript);
	if (!(await fs.existsFile(scriptRef))) throw new Error(`[aeProcess] AE-скрипт не найден: "${scriptRef}"`);
	const aeScript = await fs.local(scriptRef);

	const aePath: string | undefined = (description.programmPath as any)?.afterEffect?.[0];
	if (!aePath) throw new Error('[aeProcess] description.programmPath.afterEffect не указан — пропиши путь до After Effects в настройках');

	const aeInput: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(params)) if (!STATIC.has(key)) aeInput[key] = value;
	for (const [key, values] of Object.entries(inputs)) {
		if (!STATIC.has(key)) aeInput[key] = await fs.localAll(values.map(String));
	}

	const source: Record<string, any> = { ...description, ...params };
	const inObj: Record<string, any> = {};
	for (const key of ALLOW) if (key in source) inObj[key] = source[key];
	inObj.aeInput = aeInput;
	inObj.targetPath = fileTo;

	sendToMW('log', { level: 'info', text: `[aeProcess] inObj → ${aeScript}\n${JSON.stringify(inObj, null, 2)}` });
	const maxWaitSec = typeof params.maxWaitTime === 'number' && Number.isFinite(params.maxWaitTime) && params.maxWaitTime > 0 ? params.maxWaitTime : 600;
	const tempScriptDir = dirName(fileTo);
	sendToMW('log', {
		level: 'info',
		text: `[aeProcess] запуск AE\n  скрипт: ${aeScript}\n  temp/output dir: ${tempScriptDir}\n  таймаут: ${Math.round(maxWaitSec / 60)} мин (${Math.round(maxWaitSec)} c)`,
	});

	const result = await ae.runScript({
		aePath,
		scriptPath: aeScript,
		inObj,
		tempDir: tempScriptDir,
		keepTempFiles: true,
		timeoutSec: Math.round(maxWaitSec),
		killPreviousInstance: params.killPreviousAE !== false,
	});

	let finalFile: string[] = [];
	if (result.success) {
		finalFile = Array.isArray(result.data) ? result.data : [result.data];
		if (result.temp_script_path) sendToMW('log', { level: 'info', text: `[aeProcess] временный скрипт сохранён: ${result.temp_script_path}` });
	} else {
		console.error('Ошибка AE:', result.error);
		sendToMW('log', { level: 'error', text: `[aeProcess] AE error: ${result.error}` });
	}
	sendToMW('log', { level: 'info', text: `Result:\n${finalFile.join('\n')}` });
	return { result: finalFile };
});
