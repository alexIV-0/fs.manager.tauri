// speech2signal 0.2 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 2).
// Сборщик выполняет этот файл при сборке и пишет node.json; upgrade уходит в node.js.
// id и линия — из plugin.json.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	// Звук: ffmpeg astats и разбор — обе стороны (вывод фильтра — в файл временной папки).
	hosts: ['machine', 'site'],
	title: { ru: 'Речь → сигнал', en: 'Speech to signal' },
	description: {
		ru:
			'Из голосового стема (ffmpeg astats) считает огибающую громкости, интервалы речи, пик энергии и прокси ' +
			'возбуждённости (arousal) по блокам. Выход — сигнальный JSON для скорера (эмоциональная ось).',
		en: 'Loudness envelope, speech intervals, energy peak and arousal proxy by blocks of a voice stem as signal JSON.',
	},
	colorType: 'helpers',
	inputs: [{ id: 'inputFile', type: 'audio', label: { ru: 'Голосовой стем', en: 'Voice stem' }, required: true }],
	// Файл JSON (галочка «В файл») или сам JSON строкой — тип один: json.
	outputs: [{ id: 'signal', type: 'json', label: { ru: 'Сигнал', en: 'Signal' } }],
	fields: [
		{
			id: 'windowMs',
			kind: 'slider',
			label: { ru: 'Окно анализа, мс', en: 'Window, ms' },
			hint: {
				ru: 'Шаг огибающей громкости голоса. 100 мс — разумный дефолт.',
				en: 'Envelope step. 100 ms is a sane default.',
			},
			default: 100,
			min: 20,
			max: 500,
			step: 10,
		},
		{
			id: 'arousalBlockMs',
			kind: 'slider',
			label: { ru: 'Блок arousal, мс', en: 'Arousal block, ms' },
			hint: {
				ru: 'Длина блока, по которому усредняется прокси возбуждённости (уровень + вариативность энергии). 1000 мс — дефолт.',
				en: 'Block length for the arousal proxy. 1000 ms by default.',
			},
			default: 1000,
			min: 250,
			max: 4000,
			step: 250,
		},
		{
			id: 'saveToFile',
			kind: 'checkbox',
			label: { ru: 'В файл', en: 'Save to file' },
			hint: {
				ru: 'Вкл — сигнальный JSON в файл, на выход идёт путь. Выкл — JSON дальше строкой (удобно инжектить содержимым в promptUpdater).',
				en: 'On — save the JSON to a file and pass its path; off — pass the JSON itself.',
			},
			default: true,
		},
		{
			// «Куда сохранить» (при «В файл»): маску разбирает хозяин (ctx.output), run это поле не читает.
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Путь до сигнального JSON (при «В файл»). Пусто — в рабочую папку, имя «<имя> (speech2signal XXX).json».',
				en: 'Where to save the signal JSON.',
			},
			default: [],
			input: true,
		},
	],
});

/**
 * Перевод настроек с линии 0.1: id полей те же. Галочка «Save to file» бывала строкой
 * (`'false'` — выкл, как читал её run 0.1), окно и блок — строкой-числом.
 */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const out: RunParams = { ...params };
	if (typeof out.saveToFile === 'string') out.saveToFile = out.saveToFile !== 'false';
	for (const id of ['windowMs', 'arousalBlockMs']) {
		const v = out[id];
		if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) out[id] = Number(v);
	}
	return out;
}
