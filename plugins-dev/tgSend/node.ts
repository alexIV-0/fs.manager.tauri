// tgSend 0.2 — описание ноды v2. id входов и полей сохранены для связей графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Отправить в Telegram', en: 'TG Send' },
	description: {
		ru: 'Сразу отправляет каждый входной файл в выбранные каналы, темы форум-групп или чаты, без расписания и дедупа.',
		en: 'Immediately sends every input file to selected Telegram channels, topics, or chats.',
	},
	colorType: 'posting',
	inputs: [
		{ id: 'inputFile', type: ['video', 'audio', 'image'], label: { ru: 'Файл', en: 'Input File' }, required: true },
		{ id: 'caption', type: 'text', label: { ru: 'Подпись', en: 'Caption' } },
	],
	outputs: [{ id: 'sent', type: ['video', 'audio', 'image'], label: { ru: 'Отправленные файлы', en: 'Sent Files' } }],
	fields: [
		{
			id: 'account', kind: 'select', label: { ru: 'Бот', en: 'Bot' },
			hint: { ru: 'Бот Telegram этой главной папки, общий с постингом и сбором.', en: 'Telegram bot of this main folder.' },
			default: '', optionsFrom: 'tgAccounts', options: [{ value: '---' }, { value: 'Add Bot' }],
		},
		{
			id: 'channels', kind: 'tags', label: { ru: 'Куда', en: 'Target' },
			hint: { ru: 'Каналы, темы или чаты выбранного бота; можно найти или добавить вручную.', en: 'Channels, topics, or chats of the selected bot.' },
			default: [], optionsFrom: 'tgChannels',
		},
		{
			id: 'sendAs', kind: 'select', label: { ru: 'Видео как', en: 'Video as' },
			hint: { ru: 'Только для видео: Video — плеер, Document — оригинал. Фото и аудио идут по своему типу.', en: 'Video or original Document; photos and audio ignore this.' },
			default: 'Video', options: [{ value: 'Video' }, { value: 'Document' }],
		},
	],
});

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);
const text = (value: unknown, fallback: string): string => {
	const v = first(value);
	return typeof v === 'string' ? v : fallback;
};

/** Перевод настроек 0.1: id прежние, channels — список строк, выбор — скаляр. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const sendAs = text(params.sendAs, 'Video');
	return {
		...params,
		account: text(params.account, ''),
		channels: Array.isArray(params.channels)
			? params.channels.filter((v): v is string => typeof v === 'string')
			: typeof params.channels === 'string' && params.channels !== '' ? [params.channels] : [],
		sendAs: ['Video', 'Document'].includes(sendAs) ? sendAs : 'Video',
	};
}
