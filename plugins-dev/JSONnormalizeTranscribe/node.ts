// JSONnormalizeTranscribe 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2,
// волна 5). Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. id входа и полей — как у линии 0.1: по ним идут связи графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Чистая обработка текста, но машина: читает/пишет через файловую систему программы
	// (облачное зеркало), пул ресурсов — прежний `local`.
	hosts: ['machine'],
	title: { ru: 'JSON normalize (Transcribe)', en: 'JSON normalize (Transcribe)' },
	description: {
		ru:
			'Превращает «жирный» пословный JSON whisper (--output-json-full) в лёгкий сигнальный файл { lang, dur, words?, sentences }. ' +
			'words — пословные тайминги (для снапа границ реза); sentences — предложения (или титр-блоки с переносами строк под After Effects).',
		en: 'Normalizes word-level whisper JSON into a light signal file: words + sentences.',
	},
	colorType: 'helpers',
	inputs: [
		{
			id: 'inputFile',
			// Текстовый файл (json). Отдельного типа «текстовый файл» у портов нет, а `text` —
			// строка: берём `file` (любой файл), не-json run пропускает, как 0.1. Тогда выход
			// может брать тип входа (accepted), как у 0.1.
			type: 'file',
			label: { ru: 'JSON whisper (full)', en: 'Input JSON (whisper full)' },
			required: true,
			list: true,
		},
	],
	outputs: [{ id: 'normalized', type: 'file', label: { ru: 'Сигнальный JSON', en: 'Normalized JSON' } }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Путь до финального файла. Если пустой — «$clearName (normalized $random(3))» в рабочей папке (у 0.1 — без случайной части).',
				en: 'Where to save the result.',
			},
			default: [],
			input: true,
		},
		{
			id: 'words',
			kind: 'checkbox',
			label: { ru: 'Пословный слой (words)', en: 'Word layer (words)' },
			hint: {
				ru: 'Вкл (по умолчанию): в файле есть words, а предложения несут указатель w:[i,j) на свои слова. Выкл: только sentences — файл легче, указателей w нет.',
				en: 'Include word-level timings.',
			},
			default: true,
		},
		{
			id: 'maxLineLength',
			kind: 'slider',
			label: { ru: 'Символов в строке (перенос)', en: 'Max line length' },
			hint: {
				ru: '0 — без переносов: чистые предложения по пунктуации. >0 — упаковка текста в строки ≤N символов с переносом \\r (титр-блоки под After Effects).',
				en: '0 — plain sentences; >0 — wrapped title blocks.',
			},
			default: 0,
			min: 0,
			max: 60,
			step: 1,
		},
		{
			id: 'maxLine',
			kind: 'slider',
			label: { ru: 'Строк в блоке', en: 'Lines per block' },
			hint: {
				ru: 'Максимум строк в одном титр-блоке (работает при «Символов в строке» > 0). Когда блок заполнен — начинается новый.',
				en: 'Max lines per title block.',
			},
			default: 2,
			min: 1,
			max: 5,
			step: 1,
		},
	],
});

/** Части пути: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/** Перевод настроек с 0.1: имена те же; значения — к виду полей (галочка, числа ползунков). */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const maxLineLength = Math.max(0, Number(params.maxLineLength) || 0);
	const maxLineRaw = Number(params.maxLine);
	return {
		...params,
		targetPath: parts(params.targetPath),
		words: !(params.words === false || (params.words as unknown) === 'false'),
		maxLineLength,
		maxLine: Number.isFinite(maxLineRaw) && maxLineRaw >= 1 ? Math.floor(maxLineRaw) : 2,
	};
}
