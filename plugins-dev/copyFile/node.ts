// copyFile 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 3).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входа и полей — как у 0.1: по ним идут связи графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Копирует через файловую систему программы (облачное зеркало, папки проекта) — только машина.
	hosts: ['machine'],
	title: { ru: 'Копировать файл', en: 'Copy File' },
	description: {
		ru: 'Копирует файл или папку в выбранное место и отдаёт путь копии.',
		en: 'Copies a file or folder to the chosen place and outputs the copy path.',
	},
	colorType: 'helpers',
	inputs: [{ id: 'inputFile', type: 'file', label: { ru: 'Файл', en: 'Input File' }, required: true }],
	outputs: [{ id: 'copied', type: 'file', label: { ru: 'Копия', en: 'Copied File' } }],
	fields: [
		{
			// «Куда сохранить»: части пути разбирает хозяин (ctx.output), как делал copyFile 0.1 сам.
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru:
					'Указывается папка для сохранения финального файла. Если не указан - Будет сохранен текущую локальную папку для обработки. ' +
					'имя будет стандартное ("$clearName ($random(3))"), если не указано. Можно указать абсолютный путь (Custom Folder...) ' +
					'или относительный от папки проекта: ../ — на уровень выше, ../../ — на два и т.д.',
				en: 'Folder and name of the copy. Empty — the local work folder, name "$clearName ($random(3))".',
			},
			default: [],
			input: true,
		},
		{
			id: 'overwriteOldest',
			kind: 'checkbox',
			label: { ru: 'Перезаписать, если новее', en: 'Overwrite Oldest File' },
			hint: { ru: 'Если true - перезаписываем файл, только если текущий новее предыдущего', en: 'Overwrite only when the source is newer.' },
			default: false,
		},
		{
			id: 'deleteAfter',
			kind: 'checkbox',
			label: { ru: 'Удалить исходник после копирования', en: 'Delete after copy' },
			hint: { ru: 'Удалить оригинальный файл после копирования?', en: 'Delete the source after copying.' },
			default: false,
		},
	],
});

/** Части пути: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Перевод настроек с линии 0.1. Имена те же; значения — к виду полей: «Куда сохранить» —
 * список строк, галочки — true/false (у 0.1 — `Boolean(…)`). Вход `inputFile` и связь в
 * `targetPath` не переименовывались — связи графа остаются как есть.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { targetPath, overwriteOldest, deleteAfter, ...rest } = params;
	return {
		...rest,
		targetPath: parts(targetPath),
		overwriteOldest: Boolean(overwriteOldest),
		deleteAfter: Boolean(deleteAfter),
	};
}
