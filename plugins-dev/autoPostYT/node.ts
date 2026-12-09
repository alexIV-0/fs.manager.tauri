// autoPostYT 0.2 — описание ноды v2. id входа и полей сохранены для связей графа.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const CATEGORIES = [
	'1 — Film & Animation', '2 — Autos & Vehicles', '10 — Music', '15 — Pets & Animals',
	'17 — Sports', '19 — Travel & Events', '20 — Gaming', '22 — People & Blogs',
	'23 — Comedy', '24 — Entertainment', '25 — News & Politics', '26 — Howto & Style',
	'27 — Education', '28 — Science & Technology', '29 — Nonprofits & Activism',
];
const DEFAULT_CATEGORY = '22 — People & Blogs';

export default defineNode({
	hosts: ['machine'],
	title: { ru: 'Публикация видео на YouTube', en: 'YouTube Post Video' },
	description: {
		ru: 'Публикует один файл на выбранный YouTube-канал. Заголовок, описание и теги принимают маски и значения со связей.',
		en: 'Uploads one video to the selected YouTube channel.',
	},
	colorType: 'posting',
	inputs: [{ id: 'inputFile', type: 'video', label: { ru: 'Видео', en: 'Input Video' }, required: true }],
	outputs: [{ id: 'posted', type: 'video', label: { ru: 'Опубликованный файл', en: 'Posted Video' } }],
	fields: [
		{ id: 'title', kind: 'text', label: { ru: 'Заголовок', en: 'Title' }, hint: { ru: 'До 100 символов, маски раскрываются по файлу. Пусто — имя файла.', en: 'Up to 100 characters; empty uses the file name.' }, default: '', input: true },
		{ id: 'description', kind: 'textarea', label: { ru: 'Описание', en: 'Description' }, hint: { ru: 'До 5000 символов, поддерживает маски и связь.', en: 'Up to 5000 characters.' }, default: '', input: true },
		{ id: 'tags', kind: 'text', label: { ru: 'Теги', en: 'Tags' }, hint: { ru: 'Через запятую; поддерживает маски и связь.', en: 'Comma-separated tags.' }, default: '', input: true },
		{
			id: 'thumbnail', kind: 'path', pick: 'file', label: { ru: 'Обложка', en: 'Thumbnail' },
			hint: { ru: 'Картинка-обложка или связь с нодой-картинкой. Пусто — авто-кадр YouTube.', en: 'Optional custom thumbnail image.' },
			default: '', input: true,
		},
		{
			id: 'account', kind: 'select', label: { ru: 'Канал', en: 'Channel' },
			hint: { ru: 'YouTube-канал этой главной папки; access token обновляется по refresh token.', en: 'YouTube channel of this main folder.' },
			default: '', optionsFrom: 'youtubeAccounts', options: [{ value: '---' }, { value: 'Добавить канал' }],
		},
		{
			id: 'categoryId', kind: 'select', label: { ru: 'Категория', en: 'Category' },
			hint: { ru: 'Категория ролика на YouTube.', en: 'YouTube video category.' },
			default: DEFAULT_CATEGORY, options: CATEGORIES.map((value) => ({ value })),
		},
		{ id: 'madeForKids', kind: 'checkbox', label: { ru: 'Для детей', en: 'Made for kids' }, hint: { ru: 'Декларация COPPA.', en: 'COPPA declaration.' }, default: false },
	],
});

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);
const text = (value: unknown): string => {
	const v = first(value);
	return typeof v === 'string' ? v : '';
};

/** Перевод настроек 0.1: id прежние, текстовые значения распаковываются из списков. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const category = text(params.categoryId) || DEFAULT_CATEGORY;
	return {
		...params,
		title: text(params.title),
		description: text(params.description),
		tags: text(params.tags),
		thumbnail: text(params.thumbnail),
		account: text(params.account),
		categoryId: CATEGORIES.includes(category) ? category : DEFAULT_CATEGORY,
		madeForKids: Boolean(first(params.madeForKids)),
	};
}
