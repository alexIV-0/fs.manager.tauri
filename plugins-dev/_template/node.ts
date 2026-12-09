// ЗАГОТОВКА плагина v2 — описание ноды. Копируется в plugins-dev/<id>/ вместе с plugin.json и
// run.ts; случай проверки case.mjs — в scripts/plugin-cases/<id>.mjs. Правила — plugins-dev/CLAUDE.md.
//
// Пример — «Кадр из видео»: вход-видео, момент таймкодом, формат картинки, «Куда сохранить».
//
// Сборщик выполняет этот файл при сборке и пишет node.json, поэтому здесь только данные и
// чистые выражения. Экспорт — только default (описание) и upgrade. id и линию не писать:
// их ставит сборщик из plugin.json.

import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Кадр, звук, сведения о файле, текст, логика — машина и сайт.
	// Перекодирует видео, зовёт ctx.machine или есть поле `path` — только ['machine'].
	hosts: ['machine', 'site'],
	// Подписи: в программе — en (нет en — ru), подсказки hint — ru; на сайте — по языку интерфейса.
	title: { ru: 'Кадр из видео', en: 'Frame From Video' },
	description: {
		ru: 'Сохраняет один кадр видео в выбранный момент картинкой.',
		en: 'Saves one video frame at the chosen time as an image.',
	},
	// Группа ноды — цвет шапки (ffmpeg, helpers, ai…).
	colorType: 'ffmpeg',
	// Порты совместимости title/folder/all — только для точного перевода старых графов, не для новых нод.
	inputs: [{ id: 'inputFile', type: 'video', label: { ru: 'Видео', en: 'Input File' }, required: true }],
	// Программа ведёт один выход на ноду — первый.
	outputs: [{ id: 'image', type: 'image', label: { ru: 'Кадр', en: 'Frame' } }],
	fields: [
		{
			id: 'time',
			kind: 'timecode',
			label: { ru: 'Момент', en: 'Time' },
			// Видимое обязательное поле можно пометить required: true — как required у свойства v1.
			hint: { ru: 'Когда взять кадр. Момент за концом видео — последний кадр.', en: 'When to take the frame.' },
			default: 0,
			min: 0,
		},
		{
			id: 'format',
			kind: 'select',
			label: { ru: 'Формат', en: 'Format' },
			default: 'jpg',
			// value хранится в графе и приходит в run; менять его — новая линия и upgrade.
			options: [
				{ value: 'jpg', label: 'JPEG' },
				{ value: 'png', label: 'PNG' },
			],
		},
		{
			// «Куда сохранить»: маску пути разбирает хозяин в ctx.output, run это поле не читает.
			// input: true — путь может прийти связью (папка перед маской). На сайте поле не показывается.
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Папка и имя результата. Пусто — в рабочую папку, имя «<имя> (frame XXX).jpg».', en: 'Where to save the result.' },
			default: [],
			input: true,
		},
	],
});

// Со второй линии — перевод сохранённых настроек прошлой линии (уходит в node.js сборки).
// Чистая функция: старые имена → новые, незнакомое значение → умолчание, уже новые настройки — как есть.
// id входов и полей сохранять: по ним идут связи графа. Образец — plugins-dev/fileInfo/node.ts.
//
// import type { RunParams } from '../../kit/plugin/contract';
// export function upgrade(params: RunParams, fromLine: string): RunParams {
// 	if (fromLine !== '0.1') return params;
// 	const { ext, ...rest } = params;
// 	return { ...rest, format: ext === 'png' ? 'png' : 'jpg' };
// }
