// AIcomfyUI_v2 0.3 — описание ноды v2 с учёткой services:comfyui.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'ComfyUI v2', en: 'ComfyUI v2' },
	description: { ru: 'ComfyUI с адресом и ключом из выбранной учётки сейфа.', en: 'ComfyUI using the selected vault account address and key.' },
	colorType: 'ai',
	inputs: [],
	outputs: [{ id: 'result', type: 'video', label: { ru: 'Результат', en: 'Result' }, typeFrom: 'addPatch' }],
	fields: [
		{
			id: 'account', kind: 'select', optionsFrom: 'services:comfyui',
			label: { ru: 'Учётка', en: 'Account' },
			hint: { ru: 'Учётка задаёт адрес установки и необязательный ключ. В проект сохраняется только метка.', en: 'The account supplies the installation URL and optional key; only its label is saved.' },
			default: '',
		},
		{
			id: 'jsonPath', kind: 'path', pick: 'file',
			label: { ru: 'Workflow JSON', en: 'Workflow JSON' }, default: '',
		},
		{
			id: 'targetPath', kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' }, default: [], input: true,
		},
	],
	customInputs: [{
		id: 'addPatch', label: { ru: 'Заменяемые значения', en: 'Patch Values' },
		hint: { ru: 'Путь node.inputs.field:тип и значение со связи.', en: 'A node.inputs.field:type path and its linked value.' },
		kinds: ['jsonPath'], sourceField: 'jsonPath', defaultType: 'video',
	}],
});

export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.2') return params;
	const { account, jsonPath, targetPath, addPatch, ...rest } = params;
	return {
		...rest,
		account: typeof account === 'string' ? account : '',
		jsonPath: typeof jsonPath === 'string' ? jsonPath : '',
		targetPath: Array.isArray(targetPath) ? targetPath.filter((v): v is string => typeof v === 'string') : typeof targetPath === 'string' && targetPath ? [targetPath] : [],
		addPatch: Array.isArray(addPatch) && addPatch.some((v) => typeof v === 'string' && v)
			? addPatch.filter((v): v is string => typeof v === 'string' && v !== '')
			: typeof addPatch === 'string' && addPatch ? [addPatch] : ['video'],
	};
}
