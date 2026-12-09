// transcribeVA 0.2 — описание ноды v2. id входа и полей сохранены для связей графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const OUTPUT_FORMATS = ['srt', 'vtt', 'JSONfull', 'json', 'txt', 'Detect Language'];

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Транскрипция аудио и видео', en: 'Transcribe VA' },
	description: {
		ru: 'Локальная транскрипция через whisper-cli: пословный JSON, фразы с таймингами, SRT/VTT, текст или только язык. Модели настраиваются в путях программы.',
		en: 'Local Whisper transcription to JSON, SRT/VTT, plain text, or detected language.',
	},
	colorType: 'ai',
	inputs: [{ id: 'inputFile', type: ['video', 'audio'], label: { ru: 'Файл', en: 'Input File' }, required: true }],
	outputs: [{ id: 'transcribed', type: 'file', label: { ru: 'Результат', en: 'Transcript' }, typeFrom: { field: 'outputFormat', by: 'extension' } }],
	fields: [
		{
			id: 'targetPath', kind: 'saveTo', label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'База пути результата. Пусто — рабочая папка и «$clearName ($random(3))»; суффикс результата добавляет плагин.', en: 'Base output path; the plugin adds the transcript suffix.' },
			default: [], input: true,
		},
		{
			id: 'whisperModel', kind: 'select', label: { ru: 'Модель Whisper', en: 'Whisper model' },
			hint: { ru: 'Модель из папок Settings → Paths. Большая модель точнее, но медленнее.', en: 'Whisper model from the configured model folders.' },
			default: 'ggml-large-v3-turbo.bin', optionsFrom: 'whisperModels', options: [{ value: 'Custom File...' }],
		},
		{
			id: 'vadThreshold', kind: 'slider', label: { ru: 'Чувствительность к паузам', en: 'VAD Threshold' },
			hint: { ru: '0 — коррекция таймингов выключена; рабочий диапазон 0.2–0.35. Разметка пауз Silero VAD, распознавание идёт по всему файлу.', en: 'Silero VAD threshold for timing correction; zero disables it.' },
			default: 0.3, min: 0, max: 0.9, step: 0.05,
		},
		{
			id: 'crossContext', kind: 'checkbox', label: { ru: 'Контекст между окнами', en: 'Cross Context' },
			hint: { ru: 'Переносить до 224 токенов текста между 30-секундными окнами Whisper: связнее пунктуация, но возможен дрейф таймкодов.', en: 'Carry text context between Whisper windows.' },
			default: false,
		},
		{
			id: 'promptHint', kind: 'textarea', label: { ru: 'Подсказка (initial prompt)', en: 'Initial Prompt' },
			hint: { ru: 'Подсказка на языке записи для стиля, пунктуации, имён и терминов. Пусто — без подсказки.', en: 'Optional initial prompt in the recording language.' },
			default: '',
		},
		{
			id: 'outputFormat', kind: 'select', label: { ru: 'Формат', en: 'Output Format' },
			hint: { ru: 'srt/vtt — субтитры; json — фразы; JSONfull — пословный JSON; txt — проза; Detect Language — только язык в имени txt.', en: 'Transcript representation or language detection only.' },
			default: 'JSONfull', options: OUTPUT_FORMATS.map((value) => ({ value })),
		},
	],
});

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}
function text(value: unknown, fallback: string): string {
	const v = first(value);
	return typeof v === 'string' ? v : fallback;
}

/** Перевод настроек 0.1: имена прежние, значения приведены к видам полей v2. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const rawVad = Number(first(params.vadThreshold));
	const rawFormat = text(params.outputFormat, 'JSONfull');
	return {
		...params,
		targetPath: parts(params.targetPath),
		whisperModel: text(params.whisperModel, 'ggml-large-v3-turbo.bin') || 'ggml-large-v3-turbo.bin',
		vadThreshold: Number.isFinite(rawVad) ? Math.min(0.9, Math.max(0, rawVad)) : 0.3,
		crossContext: Boolean(first(params.crossContext)),
		promptHint: text(params.promptHint, ''),
		outputFormat: OUTPUT_FORMATS.includes(rawFormat) ? rawFormat : 'JSONfull',
	};
}
