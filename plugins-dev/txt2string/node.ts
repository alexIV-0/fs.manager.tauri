// txt2string 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 1).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json.
//
// У 0.1 одно свойство «textedit» было и полем текста, и входом. В v2 это два места:
//   вход  «textedit» — тот же id, поэтому связи старых графов остаются на месте. Вход, а не
//         поле со связью: поле со связью берёт одно значение и принимает только строку, а 0.1
//         читал все пришедшие файлы и принимал любой тип (текстовый файл — главный случай);
//   поле  «text»     — свой текст в ноде (значение «textedit» 0.1 переводит upgrade).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['machine', 'site'],
	title: { ru: 'Текст в строку', en: 'txt 2 string' },
	description: {
		ru: 'Текстовый файл — строкой, или свой текст из ноды. Пришедшая строка проходит как есть.',
		en: 'A text file as a string, or your own text from the node.',
	},
	colorType: 'helpers',
	inputs: [
		{
			id: 'textedit',
			// Текстовый файл или строка; файл другого вида тоже прочитается как текст (как у 0.1).
			type: ['text', 'file'],
			label: { ru: 'Текст или файл', en: 'Text' },
		},
	],
	outputs: [{ id: 'text', type: 'text', label: { ru: 'Текст', en: 'Text' } }],
	fields: [
		{
			id: 'text',
			kind: 'textarea',
			label: { ru: 'Свой текст', en: 'Static Text' },
			hint: {
				ru: 'Работает, когда на вход ничего не пришло. Пришёл файл — на выход идёт его текст, пришла строка — она как есть.',
				en: 'Used when nothing comes to the input.',
			},
			default: '',
		},
	],
});

/**
 * Перевод настроек с линии 0.1: свой текст лежал в свойстве «textedit» (оно же вход) —
 * теперь в поле «text». Вход «textedit» остался с тем же id, связи на месте.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1' && !('textedit' in params)) return params;
	const { textedit, ...rest } = params;
	const prev = rest.text ?? textedit;
	return { ...rest, text: typeof prev === 'string' ? prev : '' };
}
