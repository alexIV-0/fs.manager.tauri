// promptUpdater 0.2 — описание ноды v2. Имя добавленного Link — место [имя] в промпте.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Обновить промпт', en: 'Prompt Updater' },
	description: { ru: 'Заменяет [имя] в тексте значениями одноимённых входов; может вернуть строку или текстовый файл.', en: 'Replaces [name] tokens from named inputs and returns text or a text file.' },
	colorType: 'helpers',
	inputs: [{ id: 'promptPath', type: ['file', 'text'], label: { ru: 'Промпт со связи', en: 'Prompt Input' } }],
	outputs: [{
		id: 'result',
		type: 'text',
		label: { ru: 'Обновлённый промпт', en: 'Updated prompt' },
		typeFrom: { field: 'saveAsText', map: { true: 'text', false: 'string' } },
	}],
	fields: [
		{
			id: 'promptFile', kind: 'path', pick: 'file',
			label: { ru: 'Файл промпта', en: 'Prompt File' },
			hint: { ru: 'Файл промпта; связь promptPath приоритетнее.', en: 'Prompt file; the promptPath link wins.' },
			default: '',
		},
		{
			id: 'targetPath', kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Используется при сохранении текстовым файлом.', en: 'Used when saving as a text file.' },
			default: [], input: true,
		},
		{
			id: 'saveAsText', kind: 'checkbox',
			label: { ru: 'Сохранить как текст', en: 'Save As Text' },
			hint: { ru: 'Включено — путь к .txt; выключено — сама строка.', en: 'On: a .txt path; off: the text itself.' },
			default: false,
		},
	],
	customInputs: [{
		id: 'addLink', label: { ru: 'Добавить вход', en: 'Add Link' },
		hint: { ru: 'Имя входа соответствует месту [имя] в тексте. Существующий текстовый файл подставляется содержимым.', en: 'The input name matches [name]; an existing text file contributes its contents.' },
		kinds: ['link'],
	}],
});

export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { promptPath, targetPath, saveAsText, addLink, ...rest } = params;
	return {
		...rest,
		promptFile: typeof promptPath === 'string' ? promptPath : '',
		targetPath: Array.isArray(targetPath) ? targetPath.filter((v): v is string => typeof v === 'string') : typeof targetPath === 'string' && targetPath ? [targetPath] : [],
		saveAsText: saveAsText === true,
		addLink: Array.isArray(addLink) ? addLink.filter((v): v is string => typeof v === 'string') : [],
	};
}
