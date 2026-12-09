// fileInfo 0.2 — описание ноды (формат v2, openspec/changes/add-portable-plugins).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

/**
 * Что можно извлечь — те же варианты, что у линии 0.1. Значения сохранены как были:
 * по ним работает run.ts и их уже хранят графы. Подпись en совпадает со значением (так
 * NODE_WIN показывает список, как у 0.1), ru — для сайта. Пункт-разделитель
 * «--- file name» был только у 0.1: вариантом он не был.
 */
const EXTRACT: readonly (readonly [string, string])[] = [
	['frameFormat', 'Формат кадра: горизонтальный, вертикальный, квадрат'],
	['duration In Seconds', 'Длительность в секундах'],
	['duration in Timecode', 'Длительность таймкодом'],
	['frame Rate', 'Частота кадров'],
	['width', 'Ширина кадра'],
	['height', 'Высота кадра'],
	['text in []', 'Имя файла: текст в [ ]'],
	['text in ()', 'Имя файла: текст в ( )'],
	['text without []', 'Имя файла без [ ]'],
	['text without ()', 'Имя файла без ( )'],
	['text without ()[]', 'Имя файла без ( ) и [ ]'],
];

const DEFAULT_EXTRACT = 'frameFormat';

export default defineNode({
	hosts: ['machine', 'site'],
	title: { ru: 'Сведения о файле', en: 'File Info' },
	description: {
		ru: 'Сведения из файла — формат и размер кадра, длительность, частота кадров — или текст из имени файла.',
		en: 'Frame format and size, duration, frame rate, or text from the file name.',
	},
	colorType: 'helpers',
	inputs: [
		{
			id: 'inputFile',
			// Файл любого вида — и просто текст: с текстом работают только варианты про имя.
			type: ['file', 'text'],
			label: { ru: 'Файл', en: 'Input File' },
			required: true,
		},
	],
	outputs: [{ id: 'text', type: 'text', label: { ru: 'Сведения', en: 'Info' } }],
	fields: [
		{
			id: 'extract',
			kind: 'select',
			label: { ru: 'Что извлечь', en: 'Get Info' },
			hint: {
				ru:
					'Формат и размер кадра — у видео и картинки; длительность и частота кадров — у видео. ' +
					'Варианты с именем файла работают с любым входом, в том числе с текстом. Эмодзи из имени убираются.',
				en: 'Frame format and size need a video or an image; duration and frame rate need a video. Name options work with any input.',
			},
			default: DEFAULT_EXTRACT,
			options: EXTRACT.map(([value, ru]) => ({ value, label: { ru, en: value } })),
		},
	],
});

const VALUES = new Set(EXTRACT.map(([value]) => value));

/**
 * Перевод настроек с линии 0.1: поле «getInfo» стало «extract». Значения те же;
 * разделитель и незнакомое — умолчание. Вход «inputFile» не переименовывался, связи
 * графа остаются как есть.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1' && !('getInfo' in params)) return params;
	const { getInfo, ...rest } = params;
	const prev = rest.extract ?? getInfo;
	return { ...rest, extract: typeof prev === 'string' && VALUES.has(prev) ? prev : DEFAULT_EXTRACT };
}
