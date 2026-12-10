// mergeToArray 0.2 — исполнение (формат v2). Один и тот же run.js выполняют программа на
// машине и сервер сайта.
//
// Где выполняется — машина и сайт: склейка списков и фильтр по расширению. Склейка и фильтр —
// `kit/utils/mergeAndFilterByType` (та же функция, что звал 0.1, перенесена из src/Utils),
// словарь видов — `ctx.fileKinds`.
//
// Поведение — как у 0.1 (сверяет plugins:check, scripts/plugin-cases/mergeToArray.mjs): все
// входы по порядку сверху вниз (повторяемый вход: сам вход, затем копии «+» — хозяин отдаёт их
// одним списком `inputs.inputFile`), затем только файлы выбранных видов; видов нет — всё.
// Отличия от 0.1:
//   - вид файлов — в поле «fileTypes», а не в значении «+» (переводит upgrade); выбрать можно
//     несколько видов или ни одного (у 0.1 «+» давал выбрать один);
//   - словарь видов — `ctx.fileKinds`: расширения в нижнем регистре и без точки, даже если в
//     настройках программы записаны иначе (0.1 сравнивал с записью как есть);
//   - копии входа принимают типы входа (файлы и строки), а не любой тип: связь с выхода
//     другого типа (таймкод, папка, свой вид файлов из настроек) кнопка «Обновить» снимет с
//     сообщением;
//   - тип выхода в NODE_WIN — выбранные виды (`typeFrom: 'fileTypes'`): один — как у 0.1;
//     несколько — выход несёт все, и связь примет только вход, который берёт каждый из них
//     (программа 0.4.1+; 0.4.0 видит только первый); ничего не выбрано — «файлы» (`files`).
//     В исполнении разницы нет.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { mergeAndFilterByType } from '../../kit/utils/mergeAndFilterByType';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const allowed = Array.isArray(params.fileTypes) ? params.fileTypes.filter((v): v is string => typeof v === 'string' && v !== '') : [];
	const merged = mergeAndFilterByType({ inputFile: inputs.inputFile ?? [] }, allowed, ctx.fileKinds);

	ctx.progress(`merge ${merged.length}`);
	ctx.log('info', `Result:\n${merged.join('\n')}`);
	return { files: merged };
});
