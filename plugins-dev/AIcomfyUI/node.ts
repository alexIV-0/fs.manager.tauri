// AIcomfyUI 0.3 — описание ноды v2.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'ComfyUI', en: 'ComfyUI' },
	description: { ru: 'Отправляет workflow на сервер ComfyUI с подменой значений и файлов.', en: 'Runs a ComfyUI workflow with patched values and files.' },
	colorType: 'ai',
	inputs: [],
	outputs: [{ id: 'result', type: 'video', label: { ru: 'Результат', en: 'Result' }, typeFrom: 'addPatch' }],
	fields: [
		{
			id: 'jsonPath', kind: 'path', pick: 'file',
			label: { ru: 'Workflow JSON', en: 'Workflow JSON' },
			hint: { ru: 'Путь до workflow.json.', en: 'Path to workflow.json.' },
			default: '',
		},
		{
			id: 'targetPath', kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Маска имён результатов сервера.', en: 'Name mask for server outputs.' },
			default: [], input: true,
		},
	],
	customInputs: [{
		id: 'addPatch', label: { ru: 'Заменяемые значения', en: 'Patch Values' },
		hint: { ru: 'Добавьте путь node.inputs.field:тип и подайте значение на вход. Файл будет загружен, остальное подставлено в JSON.', en: 'Add node.inputs.field:type paths and link values; files are uploaded, other values patched.' },
		kinds: ['jsonPath'], sourceField: 'jsonPath', defaultType: 'video',
	}],
});

export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.2') return params;
	const { jsonPath, targetPath, addPatch, ...rest } = params;
	return {
		...rest,
		jsonPath: typeof jsonPath === 'string' ? jsonPath : '',
		targetPath: Array.isArray(targetPath) ? targetPath.filter((v): v is string => typeof v === 'string') : typeof targetPath === 'string' && targetPath ? [targetPath] : [],
		addPatch: Array.isArray(addPatch) && addPatch.some((v) => typeof v === 'string' && v)
			? addPatch.filter((v): v is string => typeof v === 'string' && v !== '')
			: typeof addPatch === 'string' && addPatch ? [addPatch] : ['video'],
	};
}
