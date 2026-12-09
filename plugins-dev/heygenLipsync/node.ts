// heygenLipsync 0.1 — описание ноды: HeyGen-липсинк для сайта и машины
// (openspec/changes/add-plugin-service-calls, design Д8). Повторяет встроенную ноду сайта
// `heygen-lipsync` (innovation-hub lib/playground/heygen/adapter.ts): входы видео и аудио,
// режим «быстро / точно», длина по видео или по аудио; выходы — видео и субтитры.

import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['site', 'machine'],
	title: { ru: 'HeyGen: липсинк', en: 'HeyGen: lipsync' },
	description: {
		ru: 'Новое аудио на готовое видео: HeyGen подгоняет губы под речь. Длины видео и аудио должны отличаться не больше чем на 15 %.',
		en: 'New audio on an existing video: HeyGen matches the lips to the speech. Video and audio lengths must differ by at most 15%.',
	},
	colorType: 'ai',
	inputs: [
		{ id: 'video', type: 'video', label: { ru: 'Видео', en: 'Video' }, required: true },
		{ id: 'audio', type: 'audio', label: { ru: 'Аудио', en: 'Audio' }, required: true },
	],
	outputs: [
		{ id: 'video', type: 'video', label: { ru: 'Видео', en: 'Video' } },
		{ id: 'subtitles', type: 'file', label: { ru: 'Субтитры', en: 'Subtitles' } },
	],
	fields: [
		{
			id: 'account',
			kind: 'select',
			optionsFrom: 'services:heygen',
			label: { ru: 'Учётка HeyGen', en: 'HeyGen account' },
			hint: { ru: 'Ключ подставляет хозяин по учётке; в проект сохраняется только метка.', en: 'The host supplies the key for this account; only its label is saved.' },
			default: '',
		},
		{
			id: 'mode',
			kind: 'select',
			label: { ru: 'Режим', en: 'Mode' },
			options: [
				{ value: 'speed', label: { ru: 'Быстро', en: 'Fast' } },
				{ value: 'precision', label: { ru: 'Точно', en: 'Precise' } },
			],
			default: 'speed',
		},
		{
			id: 'duration',
			kind: 'select',
			label: { ru: 'Длина результата', en: 'Result length' },
			options: [
				{ value: 'video', label: { ru: 'По видео', en: 'Video' } },
				{ value: 'audio', label: { ru: 'По аудио', en: 'Audio' } },
			],
			default: 'audio',
		},
	],
});
