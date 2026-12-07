// cutSegment 0.1 — описание ноды (формат v2, openspec/changes/add-cut-segment-plugin).
// Сборщик выполняет этот файл при сборке и пишет node.json. id и линия — из plugin.json.

import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// По умолчанию режет копированием (без перекодирования) — годится и сайту. «Точно» и «Продлить»
	// перекодируют: run.ts пускает их только на машине (ctx.host).
	hosts: ['machine', 'site'],
	title: { ru: 'Вырезать сегмент', en: 'Cut Segment' },
	description: {
		ru: 'Вырезает из видео или звука один сегмент заданной длины: по длительности другого файла или таймкоду, со случайного, заданного или конечного начала.',
		en: 'Cuts one segment of the given length from a video or audio file: length from another file or a timecode, random, set or end start.',
	},
	colorType: 'ffmpeg',
	inputs: [{ id: 'source', type: ['video', 'audio'], label: { ru: 'Исходник', en: 'Source' }, required: true }],
	// Программа ведёт один выход — первый; начало там видно в журнале шага.
	outputs: [
		{ id: 'segment', type: ['video', 'audio'], label: { ru: 'Сегмент', en: 'Segment' } },
		{ id: 'segmentStart', type: 'timecode', label: { ru: 'Начало сегмента', en: 'Segment Start' } },
	],
	fields: [
		{
			// Связь — таймкод или файл: за видео и звук хозяин подставляет их длительность
			// (договор, timecode-field-from-media) — run всегда получает секунды.
			id: 'segmentLength',
			kind: 'timecode',
			label: { ru: 'Длина', en: 'Length' },
			hint: {
				ru: 'Длина сегмента. Можно подключить таймкод или файл — тогда берётся длительность файла (например, аудио для липсинга).',
			},
			default: 0,
			min: 0,
			input: true,
		},
		{
			id: 'startMode',
			kind: 'select',
			label: { ru: 'Начало', en: 'Start' },
			hint: {
				ru: 'Случайное — каждый новый запуск ноды берёт другой кусок; готовый результат ноды при этом запоминается, пока его не сбросить. С конца — последние секунды файла.',
			},
			default: 'random',
			options: [
				{ value: 'random', label: { ru: 'Случайное', en: 'Random' } },
				{ value: 'value', label: { ru: 'Задано', en: 'Set' } },
				{ value: 'end', label: { ru: 'С конца', en: 'From End' } },
			],
		},
		{
			id: 'startAt',
			kind: 'timecode',
			label: { ru: 'Начало с', en: 'Start At' },
			hint: { ru: 'С какого момента резать. Сегмент не помещается до конца файла — начало сдвигается назад. Можно связью.' },
			default: 0,
			min: 0,
			input: true,
			showIf: { param: 'startMode', in: ['value'] },
		},
		{
			id: 'skipHead',
			kind: 'timecode',
			label: { ru: 'Не брать в начале', en: 'Skip Head' },
			hint: { ru: 'Случайное начало не раньше этого момента: заставка, вступление.' },
			default: 0,
			min: 0,
			showIf: { param: 'startMode', in: ['random'] },
		},
		{
			id: 'skipTail',
			kind: 'timecode',
			label: { ru: 'Не брать в конце', en: 'Skip Tail' },
			hint: { ru: 'Сегмент кончается не позже чем за столько до конца файла: титры.' },
			default: 0,
			min: 0,
			showIf: { param: 'startMode', in: ['random'] },
		},
		{
			id: 'accuracy',
			kind: 'select',
			label: { ru: 'Точность', en: 'Accuracy' },
			hint: {
				ru: 'По ключевому кадру — без перекодирования, за секунды и без потерь; начало видео сдвигается к ближайшему ключевому кадру. Точно — начало до кадра, сегмент перекодируется; только в программе.',
			},
			default: 'keyframe',
			options: [
				{ value: 'keyframe', label: { ru: 'По ключевому кадру', en: 'Keyframe' } },
				{ value: 'exact', label: { ru: 'Точно (программа)', en: 'Exact' } },
			],
		},
		{
			id: 'ifShort',
			kind: 'select',
			label: { ru: 'Если исходник короче', en: 'If Source Is Shorter' },
			hint: { ru: 'Весь файл — отдать исходник целиком. Продлить — последним кадром и тишиной до нужной длины; только в программе.' },
			default: 'whole',
			options: [
				{ value: 'whole', label: { ru: 'Весь файл', en: 'Whole File' } },
				{ value: 'error', label: { ru: 'Ошибка', en: 'Error' } },
				{ value: 'pad', label: { ru: 'Продлить (программа)', en: 'Pad' } },
			],
		},
		{
			id: 'keepAudio',
			kind: 'checkbox',
			label: { ru: 'Оставить звук', en: 'Keep Audio' },
			hint: { ru: 'Звук видео в сегменте. У звукового исходника не действует.' },
			default: true,
		},
		{
			// «Куда сохранить»: маску разбирает хозяин в ctx.output. На сайте поле не показывается.
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Папка и имя результата. Пусто — в рабочую папку, имя «<имя> (segment XXX)» с расширением исходника.' },
			default: [],
			input: true,
		},
	],
});
