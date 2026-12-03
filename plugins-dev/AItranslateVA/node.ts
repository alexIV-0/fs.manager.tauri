// AItranslateVA 0.3 — описание ноды (формат v2, openspec/changes/move-plugins-to-v2, волна 5).
// Прошлая линия — v1 0.2. id входа и полей — как у 0.2: по ним идут связи графа.
//
// Локальные маски $ISO/$language в «Куда сохранить» сохранены: их раскрывает хозяин —
// ctx.output({ vars: { ISO, language } }) подставляет их как временные алиасы пути
// (остальные токены — strict). Если маски языка в пути нет, run добавляет суффикс _<ISO>,
// как 0.2.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';

const LANGS = [
	'Arabic', 'Bulgarian', 'Chinese', 'Croatian', 'Czech', 'Danish', 'Dutch', 'English', 'Filipino', 'Finnish',
	'French', 'German', 'Greek', 'Hindi', 'Indonesian', 'Italian', 'Japanese', 'Korean', 'Malay', 'Polish',
	'Portuguese', 'Romanian', 'Russian', 'Slovak', 'Spanish', 'Swedish', 'Tamil', 'Turkish', 'Ukrainian',
];
const SOURCE_LANGS = ['auto', ...LANGS];

export default defineNode({
	// Внешний сервис через http/fs программы — только машина.
	hosts: ['machine'],
	title: { ru: 'AI Translate VA', en: 'AI Translate VA' },
	description: {
		ru:
			'Перевод видео/аудио (дубляж) на выбранные языки; нескольких спикеров сразу, можно убрать фоновый звук. ' +
			'В «Куда сохранить» работают маски $ISO (код языка) и $language (имя языка); без них к имени добавляется _<ISO>.',
		en: 'Dubs video/audio into the selected languages.',
	},
	colorType: 'ai',
	inputs: [{ id: 'inputFile', type: ['video', 'audio'], label: { ru: 'Файлы', en: 'Input File' }, required: true, list: true }],
	outputs: [{ id: 'translated', type: ['video', 'audio'], label: { ru: 'Переводы', en: 'Translated' } }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru:
					'Папка для сохранения в виде маски. Локальные маски ноды: $ISO — короткий код языка (ru, en, ja…), ' +
					'$language — полное имя (Russian, English…). Если ни $ISO, ни $language в маске нет — к имени добавляется _<ISO>. ' +
					'Пусто — рабочая папка, имя «$clearName ($random(3))» (у 0.2 — «$fileName ($random(3))»).',
				en: 'Where to save; $ISO/$language masks are supported, otherwise _<ISO> is appended.',
			},
			default: [],
			input: true,
		},
		{
			id: 'sourceLang',
			kind: 'select',
			label: { ru: 'Исходный язык', en: 'Source Language' },
			hint: { ru: 'auto — определяется автоматически.', en: 'auto — detect automatically.' },
			default: 'auto',
			options: SOURCE_LANGS.map((value) => ({ value })),
		},
		{
			id: 'translateLang',
			kind: 'tags',
			label: { ru: 'Языки перевода', en: 'Translate Language' },
			hint: { ru: 'Можно выбрать несколько языков — по файлу на язык.', en: 'One output per selected language.' },
			default: [],
			options: LANGS.map((value) => ({ value })),
		},
		{
			id: 'numSpeakers',
			kind: 'slider',
			label: { ru: 'Число спикеров', en: 'Num Speakers' },
			hint: { ru: 'Количество спикеров в файле. 0 = автоопределение.', en: '0 — auto.' },
			default: 0,
			min: 0,
			max: 5,
			step: 1,
		},
		{
			id: 'dropBackgroundAudio',
			kind: 'checkbox',
			label: { ru: 'Убрать фоновый звук', en: 'Drop Background Audio' },
			hint: { ru: 'Убрать фоновый звук (музыку, шумы) из оригинала.', en: 'Remove background audio.' },
			default: false,
		},
	],
});

/** Части пути: список строк; одна строка — одна часть. */
function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

/** Перевод настроек с 0.2 (v1): имена те же; языки — из вариантов, спикеры — 0…5. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.2') return params;
	const source = Array.isArray(params.sourceLang) ? params.sourceLang[0] : params.sourceLang;
	const langs = Array.isArray(params.translateLang) ? params.translateLang : [];
	const speakers = Number(params.numSpeakers);
	return {
		...params,
		targetPath: parts(params.targetPath),
		sourceLang: typeof source === 'string' && SOURCE_LANGS.includes(source) ? source : 'auto',
		translateLang: langs.filter((l): l is string => typeof l === 'string' && LANGS.includes(l)),
		numSpeakers: Number.isFinite(speakers) ? Math.min(5, Math.max(0, Math.floor(speakers))) : 0,
		dropBackgroundAudio: params.dropBackgroundAudio === true,
	};
}
