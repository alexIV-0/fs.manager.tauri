// autoPostTG 0.2 — описание ноды v2. id входов и полей сохранены: по ним идут связи графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { convertTimecodeToSeconds } from '../../kit/utils/timecode';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ORDERS = ['by Time', 'by Name', 'Random'];

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Автопостинг видео в Telegram', en: 'TG aPosting Video' },
	description: {
		ru: 'По расписанию публикует один файл во все выбранные каналы: одна загрузка, затем file_id для остальных.',
		en: 'Publishes one video to all selected Telegram channels per schedule slot.',
	},
	colorType: 'posting',
	inputs: [
		{ id: 'inputFile', type: 'video', label: { ru: 'Видео', en: 'Input Video' }, required: true },
		{ id: 'caption', type: 'text', label: { ru: 'Подпись', en: 'Caption' } },
	],
	outputs: [{ id: 'posted', type: 'video', label: { ru: 'Опубликованный файл', en: 'Posted Video' } }],
	fields: [
		{
			id: 'account',
			kind: 'select',
			label: { ru: 'Бот', en: 'Bot' },
			hint: { ru: 'Бот Telegram этой главной папки. Он должен быть админом каналов с правом публикации.', en: 'Telegram bot of this main folder.' },
			default: '',
			optionsFrom: 'tgAccounts',
			options: [{ value: '---' }, { value: 'Add Bot' }],
		},
		{
			id: 'channels',
			kind: 'tags',
			label: { ru: 'Каналы', en: 'Channels' },
			hint: { ru: 'Каналы и темы выбранного бота. Можно найти или добавить вручную; проверяется право постить.', en: 'Channels of the selected bot.' },
			default: [],
			optionsFrom: 'tgChannels',
		},
		{
			id: 'sendAs',
			kind: 'select',
			label: { ru: 'Отправить как', en: 'Send as' },
			hint: { ru: 'Video — стримится в клиенте; Document — оригинал без перекодирования.', en: 'Video streams in the client; Document keeps the original.' },
			default: 'Video',
			options: [{ value: 'Video' }, { value: 'Document' }],
		},
		{
			id: 'interval',
			kind: 'timecode',
			label: { ru: 'Интервал', en: 'Interval' },
			hint: { ru: 'Шаг между постами. Число — секунды; можно HH:MM:SS.', en: 'Delay between posts, in seconds or HH:MM:SS.' },
			default: 60,
			min: 0,
		},
		{
			id: 'daysOfWeek',
			kind: 'tags',
			label: { ru: 'Дни недели', en: 'Days of week' },
			hint: { ru: 'Пусто — все дни.', en: 'Empty means every day.' },
			default: DAYS,
			options: DAYS.map((value) => ({ value })),
		},
		{
			id: 'window',
			kind: 'range',
			label: { ru: 'Окно времени', en: 'Time window' },
			hint: { ru: 'Время суток для постинга. 00:00:00–24:00:00 — весь день.', en: 'Daily posting window.' },
			default: [0, 86400],
			min: 0,
			max: 86400,
			step: 60,
			format: 'timecode',
		},
		{
			id: 'order',
			kind: 'select',
			label: { ru: 'Порядок', en: 'Order' },
			hint: { ru: 'Порядок выбора файлов из очереди.', en: 'How the next file is selected.' },
			default: 'by Time',
			options: ORDERS.map((value) => ({ value })),
		},
	],
});

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);
const text = (value: unknown, fallback: string): string => {
	const v = first(value);
	return typeof v === 'string' ? v : fallback;
};
const list = (value: unknown): string[] | undefined => {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' ? [value] : undefined;
};
const seconds = (value: unknown, fallback: number): number => {
	const v = first(value);
	if (v === undefined || v === null || v === '') return fallback;
	const n = convertTimecodeToSeconds(v);
	return Number.isFinite(n) ? n : fallback;
};
function range(value: unknown): [number, number] {
	const pair = Array.isArray(value) ? value : [];
	if (pair.length < 2) return [0, 86400];
	const lo = seconds(pair[0], 0);
	const hi = seconds(pair[1], 86400);
	return lo <= hi ? [lo, hi] : [0, 86400];
}

/** Перевод настроек 0.1: id те же, значения приводятся к видам полей v2. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const days = list(params.daysOfWeek);
	return {
		...params,
		account: text(params.account, ''),
		channels: list(params.channels) ?? [],
		sendAs: ['Video', 'Document'].includes(text(params.sendAs, 'Video')) ? text(params.sendAs, 'Video') : 'Video',
		interval: seconds(params.interval, 60),
		daysOfWeek: days ? days.filter((day) => DAYS.includes(day)) : [...DAYS],
		window: range(params.window),
		order: ORDERS.includes(text(params.order, 'by Time')) ? text(params.order, 'by Time') : 'by Time',
	};
}
