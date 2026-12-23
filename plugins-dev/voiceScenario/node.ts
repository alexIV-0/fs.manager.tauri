// voiceScenario 0.1 — описание ноды v2: озвучка сценария на машине через llama-tts.
// Сборщик выполняет файл при сборке и пишет node.json; только данные и чистые выражения.

import { defineNode } from '../../kit/plugin/define';
import { DEFAULT_TTS_MODEL, TTS_LANGUAGES, TTS_MODELS } from './models';

const LANGUAGE_LABELS: Record<(typeof TTS_LANGUAGES)[number], { ru: string; en: string }> = {
	ru: { ru: 'Русский', en: 'Russian' },
	en: { ru: 'Английский', en: 'English' },
};

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Озвучка сценария', en: 'Scenario Voiceover' },
	description: {
		ru: 'Локальная озвучка сценария scripts/NN.json через llama.cpp (llama-tts) и Qwen3-TTS: WAV-файл на каждую непустую реплику vo_clean. Движок и модель устанавливаются в «Настройках → Пути → Озвучка (TTS)».',
		en: 'Local scenario voiceover (scripts/NN.json) via llama.cpp (llama-tts) and Qwen3-TTS: one WAV per non-empty vo_clean line. Install engine and model in Settings → Paths → Voiceover (TTS).',
	},
	colorType: 'ai',
	inputs: [
		{
			id: 'script',
			type: 'json',
			label: { ru: 'Сценарий (JSON)', en: 'Scenario (JSON)' },
			required: true,
		},
		{
			id: 'speaker',
			type: 'audio',
			label: { ru: 'Голосовой образец', en: 'Speaker Sample' },
			required: true,
		},
	],
	outputs: [
		{
			id: 'audio',
			type: 'audio',
			label: { ru: 'Озвучка', en: 'Voiceover' },
			list: true,
		},
	],
	fields: [
		{
			id: 'model',
			kind: 'select',
			label: { ru: 'Модель TTS', en: 'TTS Model' },
			hint: {
				ru: 'Фиксированная пара Qwen3-TTS (модель + mmproj) из папки «Озвучка (TTS)». По умолчанию — рекомендуемая Q8_0.',
				en: 'Fixed Qwen3-TTS pair (model + mmproj) from the Voiceover (TTS) folder. Default is the recommended Q8_0.',
			},
			default: DEFAULT_TTS_MODEL,
			options: TTS_MODELS.map((model) => ({
				value: model.filename,
				label: { ru: model.name, en: model.name },
			})),
		},
		{
			id: 'language',
			kind: 'select',
			label: { ru: 'Язык озвучки', en: 'Voiceover Language' },
			hint: {
				ru: 'Язык реплик сценария — передаётся в llama-tts как --tts-lang.',
				en: 'Language of the scenario lines, passed to llama-tts as --tts-lang.',
			},
			default: 'ru',
			options: TTS_LANGUAGES.map((value) => ({
				value,
				label: LANGUAGE_LABELS[value],
			})),
		},
		{
			id: 'speakerText',
			kind: 'textarea',
			label: { ru: 'Текст голосового образца', en: 'Speaker Sample Text' },
			hint: {
				ru: 'Расшифровка образца для моделей, которым она нужна для клонирования. Пусто — без --tts-speaker-text.',
				en: 'Transcript of the sample for models that need it for cloning. Empty — omit --tts-speaker-text.',
			},
			default: '',
		},
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Папка и маска имён WAV-файлов. Пусто — рабочая папка и имя «<сценарий> (scene-NN XXXXX).wav».',
				en: 'Folder and name mask for WAV files. Empty — work folder with “<scenario> (scene-NN XXXXX).wav”.',
			},
			default: [],
			input: true,
		},
	],
});
