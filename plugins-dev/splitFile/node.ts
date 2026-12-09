// splitFile 0.2 — описание ноды и перевод настроек с 0.1.
// id входа и полей сохранены: связи графа переносит кнопка «Обновить».

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { defaultSplitEncode, normalizeSplitEncode } from './settings';

const asObject = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

export default defineNode({
	// Нарезка перекодирует файл; сцены и чёрные кадры — сервисы машины.
	hosts: ['machine'],
	title: { ru: 'Нарезка файла', en: 'Split File' },
	description: {
		ru: 'Делит видео или звук на части по длительности, случайному диапазону длительности, сценам и чёрным кадрам.',
		en: 'Splits video or audio by duration, a random duration range, scenes and black frames.',
	},
	colorType: 'ffmpeg',
	isFinal: false,
	inputs: [{ id: 'inputFile', type: ['video', 'audio'], label: { ru: 'Файл', en: 'Input File' }, required: true, list: true }],
	outputs: [{ id: 'output', type: ['video', 'audio'], label: { ru: 'Части файла', en: 'File Parts' }, list: true }],
	fields: [
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: {
				ru: 'Папка и базовое имя частей; к имени добавляется «-1», «-2»… Пусто — запасное имя «<имя> (split XXX)».',
				en: 'Folder and base name; parts receive -1, -2… suffixes.',
			},
			default: [],
			input: true,
		},
		{
			id: 'splitBy',
			kind: 'range',
			label: { ru: 'Длительность, с', en: 'Duration (in sec.)' },
			hint: {
				ru: 'Одинаковые значения — строгая длительность; диапазон — случайная длительность каждого сегмента. 0 и 0 — по сценам/чёрным кадрам.',
				en: 'Equal values set a fixed duration; a range chooses each duration randomly. 0 and 0 select scene mode.',
			},
			default: [0, 0],
			min: 0,
			max: 3600,
			step: 1,
			format: 'timecode',
			input: true,
		},
		{
			id: 'sceneDetection',
			kind: 'checkbox',
			label: { ru: 'Учитывать сцены', en: 'Split by scenes' },
			hint: { ru: 'Учитывать стыки сцен при нарезке.', en: 'Respect scene cuts when splitting.' },
			default: false,
		},
		{
			id: 'blackFrames',
			kind: 'checkbox',
			label: { ru: 'Искать чёрные кадры', en: 'Black Frames detection' },
			hint: { ru: 'Искать чёрные кадры и использовать их как стыки частей.', en: 'Use black frames as split points.' },
			default: false,
		},
		{
			// В 0.1 это было невидимое encodeSettings с попапом в шапке. В общем договоре
			// такого вида нет: то же значение теперь редактирует переносимое окно.
			id: 'encode',
			kind: 'window',
			label: { ru: 'Кодирование', en: 'Encode' },
			hint: { ru: 'Контейнер, кодек, качество и аппаратное кодирование выходных сегментов.', en: 'Container, codec, quality and hardware encoding of the segments.' },
			default: asObject(defaultSplitEncode()),
		},
	],
});

function parts(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '');
	return typeof value === 'string' && value ? [value] : [];
}

const enabled = (value: unknown): boolean => value === true || value === 'true';

function numberOr(value: unknown, fallback: number): number {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
	return Number.isFinite(n) ? n : fallback;
}

/** Число 0.1 → равные границы; диапазон остаётся парой чисел. */
function durationRange(value: unknown): [number, number] {
	if (Array.isArray(value)) return [numberOr(value[0], 0), numberOr(value[1], 0)];
	const n = numberOr(value, 0);
	return [n, n];
}

/** JSON encode 0.1 → объект окна 0.2; остальные id не меняются. */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	return {
		...params,
		targetPath: parts(params.targetPath),
		splitBy: durationRange(params.splitBy),
		sceneDetection: enabled(params.sceneDetection),
		blackFrames: enabled(params.blackFrames),
		encode: asObject(normalizeSplitEncode(params.encode)),
	};
}
