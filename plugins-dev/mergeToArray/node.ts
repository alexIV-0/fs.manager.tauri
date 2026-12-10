// mergeToArray 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 1).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json.
//
// У 0.1 входы были только копиями «+» («New Link 1», «New Link 2» — `dynLink_…`), а «+»
// («addLink») хранил и вид файлов для фильтра. В v2:
//   вход  «inputFile» с `repeat` — в программе вход и под ним «+» («inputFile__add»); копии
//         0.1 кнопка «Обновить» переносит перед новым «+» вместе со связями (`upgradeNode.ts`);
//   поле  «fileTypes» — виды файлов фильтра (значение «addLink» 0.1 переводит upgrade).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['machine', 'site'],
	title: { ru: 'Объединить в список', en: 'Merge 2 Array' },
	description: {
		ru: 'Склеивает несколько входов в один список по порядку и оставляет файлы выбранных видов.',
		en: 'Joins several inputs into one list in order and keeps files of the chosen kinds.',
	},
	colorType: 'helpers',
	inputs: [
		{
			id: 'inputFile',
			// Файлы любого вида и строки — как копии «+» у 0.1 (там они принимали всё).
			type: ['file', 'text'],
			label: { ru: 'Вход', en: 'Input' },
			list: true,
			// Ещё входы — кнопкой «+»; порядок склейки — порядок входов сверху вниз.
			repeat: true,
		},
	],
	outputs: [
		{
			id: 'files',
			type: 'file',
			label: { ru: 'Общий список', en: 'Merged' },
			list: true,
			// Тип выхода в программе — выбранные виды: только video — выход video; video + audio —
			// выход несёт оба (цвет по первому), связь примет вход, который берёт каждый из них.
			// Ничего не выбрано — объявленный «любой файл» (files). На сайте — всегда объявленный.
			typeFrom: 'fileTypes',
		},
	],
	fields: [
		{
			id: 'fileTypes',
			kind: 'tags',
			label: { ru: 'Виды файлов', en: 'File types' },
			hint: {
				ru: 'В общий список попадают только файлы этих видов (по расширению). Пусто — всё, что пришло, без фильтра.',
				en: 'Only files of these kinds get into the list. Empty — everything, no filter.',
			},
			default: ['video'],
			optionsFrom: 'fileKinds',
		},
	],
});

/** Значение «+» 0.1: список видов (одна строка — список из неё). */
function kinds(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Перевод настроек с линии 0.1: вид файлов лежал в значении «+» («addLink») — теперь в поле
 * «fileTypes». Пусто — без фильтра, как у 0.1. Копии входа — не настройки: их и связи на них
 * переносит кнопка «Обновить».
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1' && !('addLink' in params)) return params;
	const { addLink, ...rest } = params;
	return { ...rest, fileTypes: kinds(rest.fileTypes ?? addLink) };
}
