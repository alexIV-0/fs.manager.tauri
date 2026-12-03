// mohoProject 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 5).
// Прошлая линия — v1 0.1. Сборщик выполняет этот файл при сборке и пишет node.json;
// upgrade уходит в node.js. id входа — как у 0.1: по нему идут связи графа.
// Полей у ноды нет (у 0.1 их тоже не было): результат лежит рядом с исходным проектом,
// поэтому «Куда сохранить» здесь нет и не будет.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Запускает Moho через exec программы, работает с папкой проекта — только машина.
	hosts: ['machine'],
	title: { ru: 'Moho Project', en: 'Moho Project' },
	description: {
		ru:
			'Обновляет проект Moho Lua-скриптом (поиск аудио рядом с проектом, gd_auto_animation_general). ' +
			'Новые файлы проектов создаются в той же папке, что исходник, — перенести нельзя: потеряются связи с материалами.',
		en: 'Updates a Moho project in place; new project files appear next to the source.',
	},
	colorType: 'moho',
	inputs: [
		{
			id: 'inputFile',
			// Отдельного типа «moho» у портов v2 нет: `file` включает moho из словаря видов.
			type: 'file',
			label: { ru: 'Файл проекта', en: 'Input File' },
			required: true,
		},
	],
	outputs: [{ id: 'project', type: 'file', label: { ru: 'Новые проекты', en: 'New Projects' } }],
	fields: [],
});

/** Полей нет — настройки прошлой линии пустые; на всякий случай проходим как есть. */
export function upgrade(params: RunParams, _fromLine: string): RunParams {
	return params;
}
