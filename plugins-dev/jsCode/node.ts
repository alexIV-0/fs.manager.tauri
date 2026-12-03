// jsCode 0.2 — описание ноды v2. Движок кода — kit/utils/runUserCode, общий с ▶ Run.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const DEFAULT_CODE = `// Входы добавляй кнопкой «+» (текстовое поле, слайдер или коннектор Link).
// Каждый вход доступен по имени, которое ты ему дал.
// Верни результат ноды через return. console.log(...) печатает в панель ниже.
//
// Пример: поле tags = "a, b, c, d, e", слайдер count = 3
//   const arr = helpers.splitList(tags);
//   return helpers.sample(arr, count);

return "Hello from JS node";`;

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'JS-код', en: 'JS Code' },
	description: { ru: 'Выполняет JavaScript один раз за вызов. Добавленные входы доступны по имени и в объекте inputs.', en: 'Runs JavaScript once per call with named inputs and the inputs object.' },
	colorType: 'helpers',
	inputs: [],
	outputs: [{ id: 'result', type: 'text', label: { ru: 'Результат', en: 'Result' }, typeFrom: 'inputs' }],
	fields: [{
		id: 'code', kind: 'textarea', language: 'javascript', runnable: true,
		label: { ru: 'Код', en: 'Code' },
		hint: {
			ru: 'Доступны стандартный JS, именованные входы, inputs и helpers. console.log идёт в журнал. Справка — GUIDE.md плагина.',
			en: 'Standard JS, named inputs, inputs and helpers are available; console.log goes to the journal.',
		},
		default: DEFAULT_CODE,
	}],
	customInputs: [{
		id: 'inputs', label: { ru: 'Входы / тип выхода', en: 'Inputs / Output type' },
		hint: {
			ru: 'Имя свойства — имя переменной в коде. Link даёт массив, TextEdit строку, Slider число, NumberRange/TimeRange пару. Выпадашка задаёт тип результата.',
			en: 'The property name is the variable name. Link gives an array; the dropdown selects the result kind.',
		},
		kinds: ['link', 'text', 'number', 'range', 'checkbox', 'timeRange'],
		defaultType: 'text',
	}],
});

export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { code, inputs, ...rest } = params;
	return {
		...rest,
		code: typeof code === 'string' ? code : DEFAULT_CODE,
		inputs: Array.isArray(inputs) && inputs.some((v) => typeof v === 'string' && v) ? inputs.filter((v): v is string => typeof v === 'string' && v !== '') : ['text'],
	};
}
