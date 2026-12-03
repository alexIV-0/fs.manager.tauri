// promptUpdater 0.2 — поведение 0.1: существующий файл подставляется содержимым,
// остальное — строкой; несколько значений одного входа соединяются переводом строки.
// Отличия: вход promptPath и поле promptFile разведены (у 0.1 — одно свойство);
// ctx.output для .txt и однострочный статус; имена входов приходят в inputs/params.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { isAbsolutePath, joinPath } from '../../kit/utils/filePath';

const STATIC = new Set(['promptPath', 'promptFile', 'targetPath', 'saveAsText', 'addLink']);

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toStringValue(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'boolean') return value ? 'true' : 'false';
	if (Array.isArray(value)) return value.map(toStringValue).join(', ');
	return String(value);
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const { fs, sendToMW } = ctx.machine;
	let text = '';
	const importedPrompt = inputs.promptPath ?? [];
	if (importedPrompt.length > 0) {
		const src = importedPrompt[0];
		text = (await fs.existsFile(src)) ? await fs.read(src) : src;
	} else {
		const rawPath = typeof params.promptFile === 'string' ? params.promptFile : '';
		if (rawPath) {
			const resolvedPath = isAbsolutePath(rawPath) ? rawPath : joinPath(String(ctx.description.projectPathGD ?? ''), rawPath);
			if (await fs.existsFile(resolvedPath)) text = await fs.read(resolvedPath);
		}
	}

	const labels = [...new Set([...Object.keys(params), ...Object.keys(inputs)].filter((key) => !STATIC.has(key)))];
	let modifiedText = text;
	for (const label of labels) {
		const importedValues = inputs[label] ?? [];
		let strValue: string;
		if (importedValues.length > 0) {
			const parts: string[] = [];
			for (const value of importedValues) {
				if (await fs.existsFile(value)) parts.push(await fs.read(value));
				else parts.push(toStringValue(value));
			}
			strValue = parts.join('\n');
		} else {
			strValue = toStringValue(params[label]);
		}
		modifiedText = modifiedText.replace(new RegExp(`\\[${escapeRegExp(label)}\\]`, 'g'), strValue);
	}

	ctx.progress(typeof ctx.description.curItem === 'string' ? ctx.description.curItem : '');
	if (params.saveAsText === true) {
		const from = typeof ctx.description.pathForDelete === 'string' ? ctx.description.pathForDelete : '';
		const fileTo = await ctx.output({ ext: '.txt', from });
		await ctx.files.writeText(fileTo, modifiedText);
		sendToMW('log', { level: 'info', text: `Saved to: ${fileTo}` });
		return { result: [fileTo] };
	}
	sendToMW('log', { level: 'info', text: `Result:\n${modifiedText}` });
	return { result: [modifiedText] };
});
