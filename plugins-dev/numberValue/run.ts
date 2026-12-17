// numberValue 0.1 — исполнение (формат v2). Один и тот же run.js выполняют программа на машине и
// сервер сайта.
//
// Где выполняется — машина и сайт: только арифметика. Вход «set» по ссылке (`ref`): файлы не
// читаются, берётся только длина списка. Случайное — `kit/utils/random`.
//
// Поведение (сверяет plugins:check, scripts/plugin-cases/numberValue.mjs):
//   1. в «Наборе» есть элементы — пределы 0 и длина минус 1 (номер в наборе, как в «Конкретном»
//      у «Выбора из списка»). Пустой набор = набора нет: оба хозяина дают неподключённый вход
//      пустым списком, отличить «не подключён» от «пуст» нельзя;
//   2. «Конкретное» — «value» (целое от 0); с набором за его концом — ошибка;
//   3. «Случайное» — целое в пределах включительно; без набора пределы — «range» [от, до],
//      перевёрнутые — меняются местами;
//   4. выход «number» — одно число строкой.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { getRandomInt } from '../../kit/utils/random';

/** Значение «mode» для случайного — как в node.ts. */
const MODE_RANDOM = 'random';
const RANGE_DEFAULT: [number, number] = [0, 10];

/** Целое из значения поля: число или строка с числом (связь). Не число — undefined. */
function intOf(value: unknown): number | undefined {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value.trim().replace(',', '.')) : NaN;
	return Number.isFinite(n) ? Math.round(n) : undefined;
}

/** Пределы «От — до»: пара чисел, иначе умолчание. */
function rangeOf(value: unknown): [number, number] {
	if (!Array.isArray(value) || value.length < 2) return RANGE_DEFAULT;
	const from = intOf(value[0]);
	const to = intOf(value[1]);
	if (from === undefined || to === undefined) return RANGE_DEFAULT;
	return from <= to ? [from, to] : [to, from];
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	// Неподключённый вход хозяин отдаёт пустым списком — пустой набор и «нет набора» одно и то же.
	const list = inputs.set ?? [];
	const set = list.length > 0 ? list : undefined;
	const random = params.mode === MODE_RANDOM;

	const [min, max] = set !== undefined ? [0, set.length - 1] : rangeOf(params.range);

	let result: number;
	if (random) {
		result = getRandomInt(min, max);
	} else {
		const value = intOf(params.value);
		if (value === undefined || value < 0) throw new Error('[numberValue] Значение должно быть целым числом от 0');
		if (set !== undefined && value > set.length - 1) throw new Error(`[numberValue] Номер ${value} вне набора (номера с 0 по ${set.length - 1})`);
		result = value;
	}

	const how = random ? `random ${min}…${max}` : 'fixed';
	ctx.progress(`${result} (${how})`);
	ctx.log('info', `Number: ${result} (${how}${set !== undefined ? `, set ${set.length}` : ''})`);
	return { number: [String(result)] };
});
