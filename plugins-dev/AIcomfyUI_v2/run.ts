// AIcomfyUI_v2 0.3 — поведение 0.2: учётка читается первой, адрес и необязательный
// секрет — из vault; HTTP/fs/выходы общие с AIcomfyUI через kit/utils/comfy.
// Отличия: статус через ctx.progress, ctx.output для каждого результата, ctx.signal.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { collectComfyInputs, runComfyWorkflow } from '../../kit/utils/comfy';
import { isAbsolutePath, joinPath } from '../../kit/utils/filePath';

const SERVICE_SLUG = 'comfyui';
const DEFAULT_BASE_URL = 'https://x.kraslance.ru';

function authHeaderValue(secret: string): string {
	const value = secret.trim();
	return /^(Bearer|Basic|Token)\s/i.test(value) ? value : `Bearer ${value}`;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const accountLabel = typeof params.account === 'string' ? params.account.trim() : '';
	if (!accountLabel) throw new Error('Не выбрана учётка ComfyUI — заполни поле Account в ноде');
	let serverToken = '';
	let accountBaseUrl = '';
	try {
		const account = await ctx.machine.vault.account(SERVICE_SLUG, accountLabel);
		accountBaseUrl = account.baseUrl;
		if (account.hasSecret) serverToken = authHeaderValue(await ctx.machine.vault.getSecretValue(SERVICE_SLUG, accountLabel));
	} catch (error) {
		throw new Error(`Учётка «${accountLabel}» (${SERVICE_SLUG}) недоступна: ${String(error)}`);
	}

	const jsonPath = typeof params.jsonPath === 'string' ? params.jsonPath.trim() : '';
	if (!jsonPath) throw new Error('jsonPath is empty — укажи путь до workflow.json');
	const workflowFilePath = isAbsolutePath(jsonPath) ? jsonPath : joinPath(String(ctx.description.projectPathGD ?? ''), ...jsonPath.split(/[\\/]/).filter(Boolean));
	if (!(await ctx.machine.fs.existsFile(workflowFilePath))) throw new Error(`Workflow JSON не найден: ${workflowFilePath}`);
	const workflowJson = JSON.parse(await ctx.machine.fs.read(workflowFilePath));

	ctx.progress(typeof ctx.description.curItem === 'string' ? ctx.description.curItem : '');
	const { inputFiles, overrides } = await collectComfyInputs({ inputs, params }, ctx);
	let baseUrl: string;
	try {
		baseUrl = new URL(accountBaseUrl || DEFAULT_BASE_URL).origin;
	} catch {
		throw new Error(`Учётка «${accountLabel}»: неверный адрес установки «${accountBaseUrl}»`);
	}
	const result = await runComfyWorkflow({ baseUrl, serverToken, workflowJson, inputFiles, overrides }, ctx);
	ctx.machine.sendToMW('log', { level: 'info', text: `Result:\n${result.join('\n')}` });
	return { result };
});
