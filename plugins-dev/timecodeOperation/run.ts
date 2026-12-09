// timecodeOperation 0.2 — исполнение (формат v2). Один и тот же run.js выполняют программа
// на машине и сервер сайта.
//
// Где выполняется — машина и сайт: только арифметика, ни файлов, ни возможностей машины.
//
// Поведение — как у 0.1 (сверяет plugins:check, scripts/plugin-cases/timecodeOperation.mjs).
// Отличия от 0.1:
//   - таймкод на выходе — строкой («12.5», а не число 12.5): выход v2 по договору — строки.
//     Ноды ниже читают таймкод через Number / convertTimecodeToSeconds — значение то же;
//   - второе число со связью разбирает хозяин программы (`toNumber` в runPluginV2): «2,5» —
//     это 2.5, у 0.1 — NaN; число в ноде — как было;
//   - операция не из списка (у 0.1 — результат без изменений) переводится upgrade в «＋ Summ»;
//     из интерфейса такую не выбрать.
// Тип входа и выхода в NODE_WIN — строка: вида «таймкод» у портов договора нет (у 0.1 —
// `timecode`). Это видно только при подключении в программе, не в исполнении.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const inputTc = inputs.inputFile ?? [];
	if (inputTc.length === 0) {
		ctx.log('warn', 'timecodeOperation: нет входящего таймкода');
		return { timecode: [] };
	}

	const mainTc = Number(inputTc[0]);
	const operation = typeof params.operation === 'string' ? params.operation : '＋ Summ';
	// Второе число — из связи (таймкод в секундах) или из ноды; связь хозяин уже подставил в params.
	const arg2 = typeof params.slider === 'number' ? params.slider : Number(params.slider ?? 0);

	let result: number;
	switch (operation) {
		case '＋ Summ':
		case '－ Substract': {
			// Секунды бывают дробными: считаем в миллисекундах, без ошибок плавающей точки.
			const mainMs = Math.round(mainTc * 1000);
			const arg2Ms = Math.round(arg2 * 1000);
			result = (operation === '＋ Summ' ? mainMs + arg2Ms : mainMs - arg2Ms) / 1000;
			break;
		}
		case '✕ Multiply':
			result = mainTc * arg2;
			break;
		case '÷ Divide':
			if (arg2 === 0) {
				ctx.log('error', 'timecodeOperation: деление на ноль');
				return { timecode: [] };
			}
			result = mainTc / arg2;
			break;
		default:
			result = mainTc;
	}

	// Таймкод не бывает отрицательным; точность — до миллисекунд.
	result = Math.round(Math.max(0, result) * 1000) / 1000;

	ctx.progress(operation);
	ctx.log('info', `timecodeOperation: ${mainTc}s ${operation} ${arg2} = ${result}s`);
	return { timecode: [String(result)] };
});
