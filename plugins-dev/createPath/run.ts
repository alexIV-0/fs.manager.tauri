// createPath 0.2 — исполнение (формат v2, только машина).
//
// Путь по маске, как у 0.1: части маски через `/`, перед ними — путь со входа `path`, а без
// него папка без маски в начале считается от папки проекта (`$projectPathGD`). Маски
// раскрывает движок программы (`ctx.machine.masks`, не строго — как у 0.1), затем путь
// нормализуется (`..` схлопывается против настоящего пути). Вход `dinamicPath` (первое
// значение) дописывается в конец. На диске ничего не создаётся.
//
// Отличия от 0.1 (сверяет scripts/plugin-cases/createPath.mjs):
//   - связь и маска — разные строки ноды: вход `path` и поле `pathMask` (у 0.1 — одно свойство);
//   - пустые части маски (`''`) хозяин убирает до run (метки — список без пустых строк): у 0.1
//     маска `['']` без связи давала папку проекта, у 0.2 — пустой путь `.`, как маска `[]` у обеих.
//     Из NODE_WIN пустую метку не поставить — значение бывает только в старом графе;
//   - своей строки статуса нет — её пишет хозяин при старте шага (у 0.1 — `[create Path]`);
//   - у выхода в NODE_WIN нет маркера `$$DINAMIC` (у портов v2 нет `outputMarker`).

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { isAbsolutePath, joinPath, normalizePath } from '../../kit/utils/filePath';

/** Запас под MAX_PATH Windows: внутри папки ещё лягут имена файлов (~40+ символов). */
const WIN_MAX_PATH = 200;

const isWindows = () => typeof process !== 'undefined' && process.platform === 'win32';

function strings(value: unknown): string[] {
	if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
	return typeof value === 'string' && value !== '' ? [value] : [];
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	const cur = strings(params.pathMask);
	const linked = inputs.path ?? [];

	if (linked.length > 0) {
		cur.unshift(...linked);
	} else if (cur.length > 0 && !isAbsolutePath(cur[0]) && !cur[0].startsWith('$')) {
		// Папка без маски (выбрана через #folders) — от папки проекта.
		cur.unshift('$projectPathGD');
	}

	// Простым '/', не joinPath: иначе '..' схлопнулся бы против нераскрытой маски
	// ('$projectPathGD' + '../foo' → 'foo'). Сначала маски, затем нормализация.
	const merged = cur.filter((s) => s != null && s !== '').join('/');
	const byPattern = normalizePath(ctx.machine.masks.format({ string: merged }));

	const dinamic = inputs.dinamicPath?.[0];
	const finalPath = dinamic ? joinPath(byPattern, dinamic) : byPattern;

	if (isWindows() && finalPath.length > WIN_MAX_PATH) {
		const msg = `Path too long for Windows (${finalPath.length} chars, limit ${WIN_MAX_PATH}): ${finalPath}`;
		ctx.log('error', msg);
		throw new Error(msg);
	}

	ctx.log('info', `Result:\n${finalPath}`);
	return { folder: [finalPath] };
});
