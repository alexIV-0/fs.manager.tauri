// AIrevoicer 0.3 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 5).
// Прошлая линия — v1 0.2. id входа и полей — как у 0.2 (включая опечатку «voiseId»:
// по id идут связи и настройки графов, поэтому она сохранена).

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const VOICE_MODELS = ['eleven_multilingual_v2', 'eleven_turbo_v2_5', 'eleven_flash_v2_5', 'eleven_v3'];

export default defineNode({
	// Внешний сервис через http/fs программы — только машина.
	hosts: ['machine'],
	title: { ru: 'AI revoicer', en: 'AI revoicer' },
	description: {
		ru: 'Отправляем текст для озвучивания в revoicer. На выходе получаем mp3 файл (или несколько — построчно).',
		en: 'Text-to-speech through the revoicer service; outputs mp3 files.',
	},
	colorType: 'ai',
	inputs: [
		{
			id: 'inputFile',
			// Строка или текстовый файл, как у 0.2 (string/text).
			type: ['text', 'file'],
			label: { ru: 'Текст', en: 'Input Text' },
			required: true,
			list: true,
		},
	],
	outputs: [{ id: 'audio', type: 'audio', label: { ru: 'Озвучка', en: 'Audio' } }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Папка для сохранения финального файла. Пусто — рабочая папка, имя «$clearName ($random(3))».',
				en: 'Where to save the result.',
			},
			default: [],
			input: true,
		},
		{
			id: 'splitByLines',
			kind: 'checkbox',
			label: { ru: 'Построчно', en: 'Split By Lines' },
			hint: {
				ru: 'Вкл: каждая непустая строка озвучивается отдельно (на выходе много файлов с префиксом 0001-…). Текст длиннее 9000 символов отправляется построчно в любом случае.',
				en: 'One audio file per non-empty line; long text is always split.',
			},
			default: false,
		},
		{
			id: 'voiseId',
			kind: 'text',
			label: { ru: 'Имя голоса', en: 'Voice name' },
			hint: {
				ru: 'Имя голоса с сайта сервиса (…/revoice). voice_id подставляется по имени автоматически.',
				en: 'Voice name from the service site.',
			},
			default: '',
		},
		{
			id: 'voiceModel',
			kind: 'select',
			label: { ru: 'Модель голоса', en: 'Voice Model' },
			hint: { ru: 'Выбор модели для озвучки.', en: 'TTS model.' },
			default: 'eleven_multilingual_v2',
			options: VOICE_MODELS.map((value) => ({ value })),
		},
		{
			id: 'stability',
			kind: 'slider',
			label: { ru: 'Стабильность', en: 'Stability' },
			hint: {
				ru: 'Ниже — шире эмоциональный диапазон и случайность между генерациями; выше — однороднее и монотоннее. Для длинных фрагментов рекомендуется уменьшить.',
				en: 'Voice stability.',
			},
			default: 0.5,
			min: 0,
			max: 1,
			step: 0.05,
		},
		{
			id: 'speed',
			kind: 'slider',
			label: { ru: 'Скорость', en: 'Speed' },
			hint: { ru: 'Скорость речи.', en: 'Speech speed.' },
			default: 1,
			min: 0.5,
			max: 1.5,
			step: 0.05,
		},
		{
			id: 'style',
			kind: 'slider',
			label: { ru: 'Стиль', en: 'Style' },
			hint: {
				ru: 'Степень стилистической преувеличенности голоса. Отличное от 0 значение увеличивает задержку; 0 — самая быстрая генерация.',
				en: 'Style exaggeration.',
			},
			default: 0.7,
			min: 0,
			max: 1,
			step: 0.05,
		},
		{
			id: 'convertTimeStamp',
			kind: 'checkbox',
			label: { ru: 'Таймкоды в тексте', en: 'Convert Timestamp' },
			hint: {
				ru: 'Вкл: таймкоды в тексте не озвучиваются — сервис старается вписать голос в эти таймкоды.',
				en: 'Fit voice into timestamps instead of reading them.',
			},
			default: false,
		},
		{
			id: 'useSpeakerBoost',
			kind: 'checkbox',
			label: { ru: 'Speaker Boost', en: 'Use Speaker Boost' },
			hint: {
				ru: 'Повышает сходство с исходным голосом ценой дополнительных вычислений и задержки.',
				en: 'Boost speaker similarity.',
			},
			default: false,
		},
	],
});

/** Части пути: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/** Число ползунка: число как есть, строка-число — числом, остальное — умолчание. */
function num(value: unknown, fallback: number): number {
	const v = Array.isArray(value) ? value[0] : value;
	const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
	return Number.isFinite(n) ? n : fallback;
}

/** Перевод настроек с 0.2 (v1): имена те же; значения — к виду полей v2. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.2') return params;
	const model = Array.isArray(params.voiceModel) ? params.voiceModel[0] : params.voiceModel;
	return {
		...params,
		targetPath: parts(params.targetPath),
		splitByLines: params.splitByLines === true,
		voiseId: typeof params.voiseId === 'string' ? params.voiseId : '',
		voiceModel: typeof model === 'string' && VOICE_MODELS.includes(model) ? model : 'eleven_multilingual_v2',
		stability: num(params.stability, 0.5),
		speed: num(params.speed, 1),
		style: num(params.style, 0.7),
		convertTimeStamp: params.convertTimeStamp === true,
		useSpeakerBoost: params.useSpeakerBoost === true,
	};
}
