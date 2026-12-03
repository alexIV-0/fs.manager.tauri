// saveFileOnGD 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 5).
// Прошлая линия — v1 0.1. id — как у 0.1: по ним идут связи графа.
//
// Свойство «path» у 0.1 было и маской пути (значение-список), и входом папки. В v2 это два
// места (как txt2string 0.2): вход «path» — тот же id, связи на месте; части маски — поле
// «pathParts» (переводит upgrade). Разделение обязательно: связь у 0.1 ЗАМЕЩАЛА префикс
// «$mainFolderPath/$projectName/OUT», и run должен видеть, есть ли связь, — поле saveTo со
// связью этого не даёт (связь уходит хозяину, а префикс хозяина — рабочая папка, не OUT).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Копирование через fs программы (облачное зеркало, GD-папки) — только машина.
	hosts: ['machine'],
	title: { ru: 'Save File On GD', en: 'Save File On GD' },
	description: {
		ru:
			'Копируем файл в папку OUT на Google Drive. У финальной ноды видео копируется ffmpeg-ом с метаданными обработки ' +
			'(department, project, contact). Путь может подниматься через ../ в соседний проект — не выше главной папки.',
		en: 'Saves the result to the project OUT folder on Google Drive; terminal nodes stamp video metadata.',
	},
	colorType: 'main',
	// У новой ноды, как у 0.1: по умолчанию штампует метаданные поставки.
	// У существующего графа upgrade сохраняет его собственный флаг.
	isFinal: true,
	inputs: [
		{
			id: 'inputFile',
			// Типа «папка» у портов v2 нет: только файлы (0.1 принимал и folders).
			type: 'file',
			label: { ru: 'Файл', en: 'Input File' },
			required: true,
			list: true,
		},
		{
			id: 'path',
			type: 'path',
			label: { ru: 'Папка со связи', en: 'Path' },
		},
	],
	outputs: [{ id: 'saved', type: 'file', label: { ru: 'Сохранённый файл', en: 'Saved File' } }],
	fields: [
		{
			id: 'pathParts',
			kind: 'saveTo',
			label: { ru: 'Путь (маски)', en: 'Path (masks)' },
			hint: {
				ru:
					'Папка сохранения относительно OUT проекта на GD (без связи). Пусто — «[$id]_$findTime-$clearName ($random(3))». ' +
					'Через ../ можно подняться в соседний проект (../../srtEdit/IN); предел — главная папка. Связь во вход «Path» замещает префикс OUT.',
				en: 'Save path under the project OUT folder; a linked folder replaces the OUT prefix.',
			},
			// Умолчание 0.1 (префикс $mainFolderPath/$projectName/OUT добавляет run — как 0.1).
			default: ['$MM $curMonthStr', '$findTime_$clearName'],
		},
	],
});

/** Части пути: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/** Перевод настроек с 0.1: части маски лежали в свойстве «path» (оно же вход) — теперь «pathParts». */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { path, ...rest } = params;
	return { ...rest, pathParts: Array.isArray(rest.pathParts) ? rest.pathParts : parts(path) };
}
