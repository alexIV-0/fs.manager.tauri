// merge2files 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 2).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json. Почему машина и сайт — в шапке run.ts.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['machine', 'site'],
	title: { ru: 'Сведение двух файлов', en: 'Merge 2 Files' },
	description: {
		ru: 'Накладывает звук на видео, картинку или другой звук: замена дорожки, смешивание, стоп-кадр под звук.',
		en: 'Puts audio over a video, an image or another audio: replace, mix, or a still frame for the audio length.',
	},
	colorType: 'ffmpeg',
	inputs: [
		{ id: 'inputVA', type: ['video', 'audio', 'image'], label: { ru: 'Видео, звук или картинка', en: 'Input Video/Audio/Image File' }, required: true },
		{ id: 'inputA', type: 'audio', label: { ru: 'Звук', en: 'Input Audio File' }, required: true },
	],
	// Видео (mp4) или звук (mp3, wav) — по «Формату». Программа берёт тип по входу «Видео, звук или
	// картинка» (выход двух типов), сайт — по самому файлу.
	outputs: [{ id: 'file', type: ['video', 'audio'], label: { ru: 'Результат', en: 'Result' }, list: true }],
	fields: [
		{
			id: 'durationMode',
			kind: 'select',
			label: { ru: 'Длительность', en: 'Duration Mode' },
			hint: {
				ru:
					'Откуда брать длительность результата: с видео, со звука, короче или длиннее из двух. ' +
					'У картинки — всегда длина звука.',
				en: 'Where the result length comes from.',
			},
			default: 'video',
			options: [
				{ value: 'video', label: { ru: 'По видео', en: 'video' } },
				{ value: 'audio', label: { ru: 'По звуку', en: 'audio' } },
				{ value: 'min', label: { ru: 'Короче из двух', en: 'min' } },
				{ value: 'max', label: { ru: 'Длиннее из двух', en: 'max' } },
			],
		},
		{
			id: 'changeVideoSpeed',
			kind: 'checkbox',
			label: { ru: 'Подогнать скорость видео', en: 'Change Video Speed' },
			hint: { ru: 'Ускорить или замедлить видео под длительность (видео перекодируется).', en: 'Fit the video speed to the duration.' },
			default: false,
		},
		{
			id: 'mixAudio',
			kind: 'checkbox',
			label: { ru: 'Смешать звук', en: 'Mix Audio' },
			hint: {
				ru: 'Вкл — смешать звук видео с новым; выкл — заменить. Два звука смешиваются всегда.',
				en: 'On — mix the video sound with the new one; off — replace it.',
			},
			default: false,
		},
		{
			id: 'outputFormat',
			kind: 'select',
			label: { ru: 'Формат', en: 'Output Format' },
			hint: { ru: 'Расширение результата.', en: 'Result file extension.' },
			default: 'mp4',
			options: [{ value: 'mp4' }, { value: 'mp3' }, { value: 'wav' }],
			free: true,
		},
		{
			// «Куда сохранить»: маску разбирает хозяин (ctx.output), run это поле не читает.
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Папка и имя результата. Пусто — в рабочую папку, имя «<имя> (XXX).mp4».', en: 'Where to save the result.' },
			default: [],
			input: true,
		},
	],
});

/**
 * Перевод настроек с линии 0.1. id полей те же. «Duration Mode» у 0.1 не действовал:
 * run 0.1 читал `_item.dyrationMode` (опечатка) и всегда брал длительность «по видео».
 * Чтобы обновлённая нода давала тот же результат, выбор ставится в `video`; у новой
 * ноды поле работает.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	return { ...params, durationMode: 'video' };
}
