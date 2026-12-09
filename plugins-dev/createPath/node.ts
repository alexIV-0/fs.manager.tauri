// createPath 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 3).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json.
//
// Свойство `path` у 0.1 было сразу и связью, и маской пути: путь со связи вставал ПЕРЕД
// частями маски. В v2 у поля со связью (`input`) связь значение заменяет, поэтому связь и
// маска разведены: вход `path` (тот же id — связи графа остаются) и поле `pathMask`.
//
// Маска здесь — не путь файла-результата, а сам результат ноды, поэтому не `saveTo` (его
// разбирает хозяин в `ctx.output`, дописывает имя файла и создаёт папку, а связь в него до
// `run` не доходит). Ближайший вид договора — метки (`tags`) со своим вводом; варианты —
// служебные слова автокомплита NODE_WIN, как у 0.1 (маски путей, папки проекта, своя папка,
// история). Нода только машинная, сайт её не показывает.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const DEFAULT_MASK = ['$localFolder', '$mainFolderName', '$projectName', '$findTime'];

export default defineNode({
	// Маски путей и папки проекта — машина.
	hosts: ['machine'],
	title: { ru: 'Путь по маске', en: 'Create Path' },
	description: {
		ru: 'Собирает путь по маскам. На диске ничего не создаёт: папка появится там, куда следующая нода запишет файл.',
		en: 'Builds a path from masks. Nothing is created on disk.',
	},
	colorType: 'helpers',
	inputs: [
		{ id: 'path', type: 'path', label: { ru: 'Папка перед маской', en: 'Path' } },
		{ id: 'dinamicPath', type: ['text', 'path', 'timecode'], label: { ru: 'Дописать в конец', en: 'Dinamic Path Append' } },
	],
	outputs: [{ id: 'folder', type: 'path', label: { ru: 'Путь', en: 'Path' } }],
	fields: [
		{
			id: 'pathMask',
			kind: 'tags',
			label: { ru: 'Маска пути', en: 'Path Mask' },
			hint: {
				ru:
					'Части пути: маски ($localFolder, $projectName…), папки проекта, своя папка (Custom Folder...). ' +
					'Пришёл путь на вход «Path» — он встаёт перед маской. Папка без маски в начале — от папки проекта. ' +
					'Вход «Dinamic Path Append» дописывается в конец: например, формат кадра из другой ноды.',
				en: 'Path parts: masks, project folders, a custom folder. A linked Path goes before them.',
			},
			default: DEFAULT_MASK,
			// Служебные слова автокомплита NODE_WIN (как у 0.1); история — общая с «Куда сохранить».
			options: [{ value: '#pathPattern' }, { value: '#folders' }, { value: 'Custom Folder...' }, { value: '#historyValue(targetPath)' }],
			free: true,
		},
	],
});

/** Список строк; одна строка — одна часть. */
function parts(value: unknown): string[] | undefined {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	if (typeof value === 'string') return value === '' ? [] : [value];
	return undefined;
}

/**
 * Перевод настроек с линии 0.1: значение свойства `path` (части маски) → поле `pathMask`.
 * `path` и `dinamicPath` теперь входы — их связи остаются по тем же id. Нет значения —
 * маска по умолчанию.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { path, ...rest } = params;
	const mask = parts(rest.pathMask ?? path);
	return { ...rest, pathMask: mask ?? DEFAULT_MASK };
}
