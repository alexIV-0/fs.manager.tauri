// autoPostVK 0.2 — описание ноды v2. id полей и входа сохранены для связей графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Публикация видео в VK', en: 'VK Post Video' },
	description: {
		ru: 'Публикует один входной файл на стену профиля или сообщества VK; после публикации оставляет, удаляет или переносит исходник.',
		en: 'Posts one video to a VK profile or community and optionally deletes or moves the source.',
	},
	colorType: 'posting',
	inputs: [{ id: 'inputFile', type: 'video', label: { ru: 'Видео', en: 'Input Video' }, required: true }],
	outputs: [{ id: 'posted', type: 'video', label: { ru: 'Опубликованный файл', en: 'Posted Video' } }],
	fields: [
		{
			id: 'description',
			kind: 'textarea',
			label: { ru: 'Описание', en: 'Description' },
			hint: { ru: 'Текст поста. Значение со связи главнее напечатанного; пусто — без описания.', en: 'Post text; a connected value wins.' },
			default: '',
			input: true,
		},
		{
			id: 'account',
			kind: 'select',
			label: { ru: 'Аккаунт', en: 'Account' },
			hint: { ru: 'Аккаунт VK этой главной папки.', en: 'VK account of this main folder.' },
			default: '',
			optionsFrom: 'vkAccounts',
			options: [{ value: '---' }, { value: 'Add New Account' }, { value: 'Вставить токен вручную' }],
		},
		{
			id: 'target',
			kind: 'select',
			label: { ru: 'Куда', en: 'Target' },
			hint: { ru: 'Profile — своя стена; сообщества загружаются по выбранному аккаунту.', en: 'Profile or a community of the selected account.' },
			default: 'Profile',
			optionsFrom: 'vkGroups',
			options: [{ value: 'Profile' }, { value: '---' }],
		},
		{
			id: 'afterPost',
			kind: 'tags',
			label: { ru: 'После публикации', en: 'After post' },
			hint: {
				ru: 'Первый чип решает: Keep in folder — оставить, Delete after — удалить, иначе весь список — путь переноса от корня проекта. Разрешён один ../ к соседнему проекту. Маски раскрываются по файлу.',
				en: 'Keep, delete, or move the original after publishing.',
			},
			default: ['Keep in folder'],
			optionsFrom: 'folders',
			options: [
				{ value: '---Что сделать с оригиналом' },
				{ value: 'Keep in folder' },
				{ value: 'Delete after' },
				{ value: '---Или перенести: путь от корня проекта' },
				{ value: '#pathPattern' },
			],
			free: true,
		},
	],
});

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);
const text = (value: unknown, fallback: string): string => {
	const v = first(value);
	return typeof v === 'string' ? v : fallback;
};
const list = (value: unknown): string[] => {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
};

/** Перевод настроек 0.1: id прежние; description/afterPost приводятся к видам v2. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	return {
		...params,
		description: text(params.description, ''),
		account: text(params.account, ''),
		target: text(params.target, 'Profile') || 'Profile',
		afterPost: params.afterPost === undefined ? ['Keep in folder'] : list(params.afterPost),
	};
}
