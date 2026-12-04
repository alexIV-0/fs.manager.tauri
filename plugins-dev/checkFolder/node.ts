// checkFolder 0.2 — описание ноды и перевод настроек с 0.1.
// id входа и полей сохранены; requirements остаётся деревом в одном объекте.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { defaultRequirements, normalizeRequirements } from './settings';

const asObject = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;
const DEFAULT_FOLDER_NAME = '$MM.$DD-$HH.$mm';

export default defineNode({
	// Рекурсивный состав произвольной папки читается через fs программы.
	hosts: ['machine'],
	title: { ru: 'Проверка папки', en: 'Check Folder' },
	description: {
		ru: 'Проверяет, что в папке лежит всё нужное (типы и количество файлов, включая вложенные папки), и передаёт её дальше без изменений.',
		en: 'Checks required files and nested folders, then passes the folder through unchanged.',
	},
	colorType: 'helpers',
	isFinal: false,
	inputs: [
		{
			id: 'inputFolder',
			// Прежний all: проверка сама отклоняет непапку с понятной ошибкой, а связи не снимаются.
			type: 'all',
			label: { ru: 'Папка', en: 'Input Folder' },
			required: true,
			list: true,
		},
	],
	outputs: [{ id: 'output', type: 'all', label: { ru: 'Проверенная папка', en: 'Checked Folder' }, list: true }],
	fields: [
		{
			id: 'folderNameTemplate',
			kind: 'text',
			label: { ru: 'Шаблон имени папки', en: 'Folder Name Template' },
			hint: {
				ru: 'Имя папки, которую сайт создаёт под новый элемент: временные маски и $random(N). Пусто — имя ноды.',
				en: 'Name for a site-created folder: time masks and $random(N). Empty uses the node name.',
			},
			default: DEFAULT_FOLDER_NAME,
			language: 'plaintext',
		},
		{
			id: 'requirements',
			kind: 'window',
			required: true,
			label: { ru: 'Что должно быть в папке', en: 'Folder Requirements' },
			hint: {
				ru: 'Все строки обязательны. «Папка» раскрывает требования к её содержимому; галочка строки «на сайте» добавляет её в форму сбора.',
				en: 'All rows must pass. Folder rows contain nested requirements; a row’s site toggle adds it to the collection form.',
			},
			default: asObject(defaultRequirements()),
		},
	],
});

/** requirements 0.1 уже был объектом; строка JSON тоже принимается, незнакомое → пустой список. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	return {
		...params,
		folderNameTemplate: typeof params.folderNameTemplate === 'string' ? params.folderNameTemplate : DEFAULT_FOLDER_NAME,
		requirements: asObject(normalizeRequirements(params.requirements)),
	};
}
