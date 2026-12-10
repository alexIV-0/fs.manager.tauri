// selectFile 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 3).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json.
//
// Выбор пути — ОДНА строка ноды `pathNavigator`, как у 0.1: и выбор файла/папки, и вход, куда
// приходит путь от предыдущей ноды (файл, папка `folders`, путь). Поле объявлено `input` +
// `linkList`: пути со связью идут списком в `inputs.pathNavigator`, выбор — в `params.pathNavigator`;
// связь приоритетнее выбора (run.ts), как у 0.1. Прежний id сохранён — связь старого графа на месте.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Путь на машине и облачное зеркало — только машина.
	hosts: ['machine'],
	title: { ru: 'Выбрать файл', en: 'Select File' },
	description: {
		ru: 'Формирует полный путь к указанному файлу или папке и синхронизирует их локально.\nПуть можно указать в самой ноде либо подать на вход (например с getFileFromFolder) — вход приоритетнее.\n\nЕсли указана папка, рекурсивно скачивается всё её содержимое. Это не копирование: файлы остаются на своих местах, просто появляются локально.\n\nДля необлачных проектов синхронизация — пустая операция, путь просто передаётся дальше.\n\nТип берётся из расширения, для папки — folders',
		en: 'Generates the full path to the specified file or folder and synchronizes it locally.\nThe path can be specified within the node itself or provided as input (for example, via `getFileFromFolder`)—input takes precedence.\n\nIf a folder is specified, all of its contents are downloaded recursively. This is not a copy: the files remain in their original locations; they simply become available locally.\n\nFor non-cloud projects, synchronization is a no-op; the path is simply passed on.\n\nThe type is determined by the file extension; for folders, it is `folders`.',
	},
	colorType: 'helpers',
	inputs: [],
	outputs: [{ id: 'files', type: 'file', label: { ru: 'Путь', en: 'Path' }, typeFrom: { field: 'pathNavigator', by: 'extension' } }],
	fields: [
		{
			id: 'pathNavigator',
			kind: 'path',
			// Связь — списком, отдельно от собственного значения; вход принимает и папки (`folders`).
			input: true,
			linkList: true,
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
 * Перевод настроек с линии 0.1: выбранный путь лежит в `pathNavigator` — тот же id остался
 * и у поля 0.2. В промежуточной сборке 0.2 выбор был в `filePath` — переносим и его.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { pathNavigator, filePath, ...rest } = params;
	const own = typeof filePath === 'string' && filePath !== '' ? filePath : Array.isArray(pathNavigator) ? pathNavigator[0] : pathNavigator;
	return { ...rest, pathNavigator: typeof own === 'string' ? own : '' };
}
