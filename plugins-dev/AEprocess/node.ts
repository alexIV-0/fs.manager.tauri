// aeProcess 0.2 — описание ноды v2. Динамические свойства «Input files» сохраняют
// прежние имена человека и передаются в JSX как inObj.aeInput.

import type { RunParams } from '../../kit/plugin/contract';
import { defineNode } from '../../kit/plugin/define';
import { convertTimecodeToSeconds } from '../../kit/utils/timecode';

export default defineNode({
	hosts: ['machine'],
	platforms: ['mac', 'win'],
	title: { ru: 'Обработка в After Effects', en: 'AE process' },
	description: {
		ru: 'Запускает JSX-скрипт в After Effects. Добавленные входы и значения попадают в inObj.aeInput по своим именам.',
		en: 'Runs a JSX script in After Effects with named custom inputs in inObj.aeInput.',
	},
	colorType: 'afterEffect',
	inputs: [],
	outputs: [{ id: 'result', type: 'video', label: { ru: 'Результат AE', en: 'AE result' }, typeFrom: 'operation' }],
	fields: [
		{
			id: 'aeScript',
			kind: 'path',
			pick: 'file',
			label: { ru: 'JSX-скрипт', en: 'AE script' },
			hint: { ru: 'Файл скрипта After Effects; можно подать связью.', en: 'After Effects script file; a linked path wins.' },
			default: '',
			input: true,
		},
		{
			id: 'targetPath',
			kind: 'saveTo',
			label: { ru: 'Куда сохранить', en: 'Target Path' },
			hint: { ru: 'Путь финального файла. Пусто — рабочая папка и случайное имя.', en: 'Final file path; empty uses the work folder and a random name.' },
			default: [],
			input: true,
		},
		{
			id: 'maxWaitTime',
			kind: 'timecode',
			label: { ru: 'Лимит работы AE', en: 'Max AE work time' },
			hint: { ru: 'Лимит зависания, а не время рендера. По умолчанию 10 минут.', en: 'Hang limit rather than render duration; 10 minutes by default.' },
			default: 600,
			input: true,
		},
		{
			id: 'killPreviousAE',
			kind: 'checkbox',
			label: { ru: 'Завершить прежний AE', en: 'Kill previous AE before run' },
			hint: { ru: 'Гарантирует холодный запуск скрипта; выключите для отладки с открытым AE.', en: 'Ensures a cold script start; disable for debugging with AE open.' },
			default: true,
		},
	],
	customInputs: [
		{
			id: 'operation',
			label: { ru: 'Входы AE', en: 'Input files' },
			hint: {
				ru: 'Добавьте входы и значения для JSX. Их имена станут ключами inObj.aeInput. Выпадашка задаёт вид результата ноды.',
				en: 'Add script inputs and values; their names become inObj.aeInput keys. The dropdown selects the result kind.',
			},
			kinds: ['link', 'text', 'timecode', 'number', 'checkbox', 'timeRange', 'range'],
			defaultType: 'video',
		},
	],
});

function strings(value: unknown, fallback: string[]): string[] {
	if (Array.isArray(value)) {
		const out = value.filter((v): v is string => typeof v === 'string' && v !== '');
		return out.length ? out : fallback;
	}
	return typeof value === 'string' && value ? [value] : fallback;
}

function seconds(value: unknown): number {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? convertTimecodeToSeconds(value) : 0;
	return Number.isFinite(n) && n > 0 ? n : 600;
}

/** Перевод настроек 0.1; добавленные человеком свойства переносит кнопка «Обновить». */
export function upgrade(params: RunParams, fromLine: string): RunParams {
	if (fromLine !== '0.1') return params;
	const { aeScript, targetPath, operation, maxWaitTime, killPreviousAE, ...rest } = params;
	return {
		...rest,
		aeScript: typeof aeScript === 'string' ? aeScript : '',
		targetPath: Array.isArray(targetPath) ? targetPath.filter((v): v is string => typeof v === 'string') : typeof targetPath === 'string' && targetPath ? [targetPath] : [],
		operation: strings(operation, ['video']),
		maxWaitTime: seconds(maxWaitTime),
		killPreviousAE: killPreviousAE !== false,
	};
}
