// ffSwitch 0.2 — описание ноды и upgrade с v1 0.1.
// ddm 0.1 был и выбором Min/Max, и timecode-входом. В v2 id не повторяются: вход ddm
// сохраняет старые связи, а литеральный выбор переезжает в durationMode через upgrade.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { defaultVideoAdjustSettings, normalizeVideoAdjustSettings, videoAdjustSettingsObject } from './settings';

const asObject = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Смена формата кадра', en: 'Frame Format Switch' },
	description: {
		ru: 'Меняет 16:9 на 9:16 и обратно: FG вписывается в новый кадр, BG заполняет фон; поддерживает копии, тень и настройки кодирования.',
		en: 'Switches landscape and portrait formats with foreground slots, background tiles and adjustable output encoding.',
	},
	colorType: 'ffmpeg',
	inputs: [
		{ id: 'inputFG', type: ['video', 'image'], label: { ru: 'Основное видео', en: 'Foreground Video' }, required: true },
		{ id: 'inputBG', type: ['video', 'image'], label: { ru: 'Фоновое видео', en: 'Background Video' } },
		{ id: 'ddm', type: 'timecode', label: { ru: 'Длительность со связи', en: 'Duration (linked timecode)' } },
	],
	outputs: [{ id: 'output', type: 'video', label: { ru: 'Видео нового формата', en: 'Switched Video' } }],
	fields: [
		{
			id: 'targetPath', kind: 'saveTo', label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Путь до финального файла. Пусто — рабочая папка и имя «$clearName (switch $random(3))».', en: 'Where to save the result.' },
			default: [], input: true,
		},
		{
			id: 'videoAdjustSettings', kind: 'window', label: { ru: 'Настройки формата', en: 'Video Adjust Settings' },
			hint: { ru: 'Формат, копии FG/BG, заполнение, эффекты фона, тень и кодирование. Окно использует тот же граф, что рендер.', en: 'Frame format, layers, effects and output encoding.' },
			default: asObject(defaultVideoAdjustSettings()),
		},
		{
			id: 'durationMode', kind: 'select', label: { ru: 'Длительность', en: 'Duration' },
			hint: { ru: 'Без связи ddm: Min — по самому короткому FG, Max — по самому длинному. Связь-timecode важнее выбора.', en: 'Min or Max FG duration; a linked timecode wins.' },
			default: 'Min', options: [{ value: 'Min' }, { value: 'Max' }],
		},
	],
});

function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value ? [value] : [];
}

export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { ddm, ...rest } = params;
	const requested = rest.durationMode ?? ddm;
	return {
		...rest,
		targetPath: parts(params.targetPath),
		videoAdjustSettings: videoAdjustSettingsObject(params.videoAdjustSettings)
			? asObject(normalizeVideoAdjustSettings(params.videoAdjustSettings))
			: {},
		durationMode: requested === 'Max' ? 'Max' : 'Min',
	};
}
