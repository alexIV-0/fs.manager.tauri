// selectFile 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 3).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json.
//
// Свойство `pathNavigator` у 0.1 было сразу и связью, и выбором пути: со связи приходили
// ВСЕ пути и шли вместо выбранного. В v2 поле со связью (`input`) берёт со связи одно
// значение, поэтому связь и выбор разведены: вход `pathNavigator` (тот же id — связи графа
// остаются) и поле `filePath` вида `path` (выбор пути на машине; относительный путь хозяин
// разворачивает от папки проекта, как 0.1).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Путь на машине и облачное зеркало — только машина.
	hosts: ['machine'],
	title: { ru: 'Выбрать файл', en: 'Select File' },
	description: {
		ru:
			'Полный путь к указанному файлу или папке; синхронизирует их локально. Путь можно указать в ноде или подать на вход — вход приоритетнее. ' +
			'Папка скачивается рекурсивно целиком. Это не копирование: файлы остаются на своих местах, просто появляются локально.',
		en: 'Full path to the chosen file or folder, synced locally. A linked path wins over the chosen one.',
	},
	colorType: 'helpers',
	inputs: [{ id: 'pathNavigator', type: ['file', 'path', 'text'], label: { ru: 'Путь со связи', en: 'Input Path' } }],
	outputs: [{ id: 'files', type: 'file', label: { ru: 'Путь', en: 'Path' }, typeFrom: { field: 'filePath', by: 'extension' } }],
	fields: [
		{
			id: 'filePath',
			kind: 'path',
			label: { ru: 'Файл или папка', en: 'Select File' },
			hint: {
				ru: 'Указываем на конкретный файл или папку — в папке с проектом или вне её.<br>Всё указанное будет скачано из облака до запуска следующей ноды.',
				en: 'A file or folder, inside the project or anywhere on disk. It is synced before the next node runs.',
			},
			default: '',
		},
	],
});

/**
 * Перевод настроек с линии 0.1: выбранный путь (свойство `pathNavigator`) → поле `filePath`.
 * `pathNavigator` теперь вход — связь остаётся по тому же id.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { pathNavigator, ...rest } = params;
	const prev = rest.filePath ?? (Array.isArray(pathNavigator) ? pathNavigator[0] : pathNavigator);
	return { ...rest, filePath: typeof prev === 'string' ? prev : '' };
}
