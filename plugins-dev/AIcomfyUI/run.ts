// AIcomfyUI 0.3 — поведение 0.2: адрес и тестовый токен прежние.
// Отличия: статус одной строкой через ctx.progress; ctx.output раскрывает маску для
// каждого серверного файла (включая $index/fromList); отмена — через ctx.signal.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { collectComfyInputs, runComfyWorkflow } from '../../kit/utils/comfy';
import { isAbsolutePath, joinPath } from '../../kit/utils/filePath';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const jsonPath = typeof params.jsonPath === 'string' ? params.jsonPath.trim() : '';
	if (!jsonPath) throw new Error('jsonPath is empty — укажи путь до workflow.json');
	const workflowFilePath = isAbsolutePath(jsonPath) ? jsonPath : joinPath(String(ctx.description.projectPathGD ?? ''), ...jsonPath.split(/[\\/]/).filter(Boolean));
	if (!(await ctx.machine.fs.existsFile(workflowFilePath))) throw new Error(`Workflow JSON не найден: ${workflowFilePath}`);
	const workflowJson = JSON.parse(await ctx.machine.fs.read(workflowFilePath));

	ctx.progress(typeof ctx.description.curItem === 'string' ? ctx.description.curItem : '');
	const { inputFiles, overrides } = await collectComfyInputs({ inputs, params }, ctx);
	const result = await runComfyWorkflow({
		baseUrl: 'https://x.kraslance.ru',
		serverToken: 'Bearer test-token',
		workflowJson,
		inputFiles,
		overrides,
	}, ctx);
	ctx.machine.sendToMW('log', { level: 'info', text: `Result:\n${result.join('\n')}` });
	return { result };
});
