// AIparser 0.3 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 5).
// Прошлая линия — v1 0.2. Сборщик выполняет этот файл при сборке и пишет node.json;
// upgrade уходит в node.js. id входа и полей — как у 0.2: по ним идут связи графа.
//
// У 0.2 свойство «inputPrompt» (textedit) было и полем промпта, и входом. В v2 это два
// места (как txt2string 0.2): вход «inputPrompt» — тот же id, связи на месте; свой текст —
// поле «inputPromptText» (переводит upgrade). Полем со связью не стало: 0.2 по связи
// принимал и путь к текстовому файлу с промптом (читал его), а поле со связью — только строку.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const MODELS = ['gemini-flash', 'gemini-pro-25', 'gemini-pro', 'qwen', 'qwen3'];

export default defineNode({
	// Внешний сервис через http/fs программы — только машина.
	hosts: ['machine'],
	title: { ru: 'AI parser Vid', en: 'AI parser Vid' },
	description: {
		ru: 'Отправляем видео для распознавания в parser. На выходе получаем текст в виде файла или строки — по галочке.',
		en: 'Sends a video to the parsing service; the result is a text file or a string.',
	},
	colorType: 'ai',
	inputs: [
		{ id: 'inputFile', type: ['video', 'audio', 'image', 'text'], label: { ru: 'Файл', en: 'Input File' }, required: true, list: true },
		{
			id: 'inputPrompt',
			// Строка промпта или текстовый файл с ним (0.2 читал пришедший файл).
			type: ['text', 'file'],
			label: { ru: 'Промпт со связи', en: 'Prompt' },
		},
	],
	outputs: [
		{
			id: 'result',
			type: 'text',
			label: { ru: 'Результат', en: 'Result' },
			// Тип выхода — по галочке «Save result as File»: текстовый файл или строка,
			// как outputTypeMap у 0.2.
			typeFrom: { field: 'textOrString', map: { true: 'text', false: 'string' } },
		},
	],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Папка для сохранения файла с результатом (режим «Save result as File»). Пусто — рабочая папка, имя «$clearName ($random(3))».',
				en: 'Where to save the result file.',
			},
			default: [],
			input: true,
		},
		{
			id: 'modelName',
			kind: 'select',
			label: { ru: 'Модель для парсинга', en: 'Model for Parsing' },
			hint: { ru: 'Нужно выбрать одну из моделей для парсинга.', en: 'Parsing model.' },
			default: 'gemini-pro',
			options: MODELS.map((value) => ({ value })),
		},
		{
			id: 'inputPromptText',
			kind: 'textarea',
			label: { ru: 'Промпт', en: 'Prompt (text)' },
			hint: {
				ru: 'Пропишите промпт в это поле или подайте файл/строку на вход «Prompt» — связь важнее.',
				en: 'Prompt text; a linked prompt wins.',
			},
			default: '',
		},
		{
			id: 'textOrString',
			kind: 'checkbox',
			label: { ru: 'Сохранить результат файлом', en: 'Save result as File' },
			hint: {
				ru: 'Вкл: результат — txt-файл. Выкл: результат уходит дальше простой строкой.',
				en: 'On — txt file, off — plain string.',
			},
			default: true,
		},
	],
});

/** Части пути: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/**
 * Перевод настроек с линии 0.2 (v1): свой промпт лежал в свойстве «inputPrompt» (оно же
 * вход) — теперь в поле «inputPromptText». Модель — один из вариантов (незнакомая —
 * «gemini-pro», как в ui 0.2), «Куда сохранить» — список строк.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.2') return params;
	const { inputPrompt, ...rest } = params;
	const model = Array.isArray(params.modelName) ? params.modelName[0] : params.modelName;
	return {
		...rest,
		targetPath: parts(params.targetPath),
		modelName: typeof model === 'string' && MODELS.includes(model) ? model : 'gemini-pro',
		inputPromptText:
			typeof rest.inputPromptText === 'string' ? rest.inputPromptText : typeof inputPrompt === 'string' ? inputPrompt : '',
		textOrString: !(params.textOrString === false || (params.textOrString as unknown) === 'false'),
	};
}
