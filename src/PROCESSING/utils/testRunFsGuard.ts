// Тестовый прогон (▷ в шапке ноды, runNodeTest) не трогает IN проекта.
//
// processItem в тесте не удаляет и не помечает исходник сам, но шаги плагинов исполняются
// по-настоящему — и плагин мог убрать свой вход: Copy File с галочкой «Удалить исходник после
// копирования» удалял файл из IN сразу после копирования, autoPostVK переносит опубликованное.
// На время теста у шага своя `fs`: удаление внутри IN пропускается, перенос из IN становится
// копированием — следующие шаги получают файл там же, где получили бы после переноса, а
// исходник остаётся на месте. Временные файлы плагинов (вне IN) удаляются как обычно.

import type { PluginContext } from '@/PluginAPI/host';
import { basename } from '@/Utils/path';

type HostFs = PluginContext['fs'];

/** Сравнение путей без учёта разделителя, хвостового слеша и регистра (macOS и Windows к регистру безразличны). */
function norm(p: string): string {
	return p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();
}

/** Путь совпадает с одним из корней или лежит внутри него. */
export function isUnderAny(path: string, roots: readonly string[]): boolean {
	const p = norm(path);
	return roots.some((root) => {
		const r = norm(root);
		return r !== '' && (p === r || p.startsWith(`${r}/`));
	});
}

/** `fs` шага тестового прогона: IN (`roots`) не удаляется и не переносится. */
export function guardFsForTest(fs: HostFs, roots: readonly string[], notify: (text: string) => void): HostFs {
	return {
		...fs,
		remove: async (p) => {
			if (!isUnderAny(p, roots)) return fs.remove(p);
			notify(`Тест: «${basename(p)}» в IN не удалён — в тесте исходник не трогаем`);
			return false;
		},
		move: async (src, dst, opts) => {
			if (!isUnderAny(src, roots)) return fs.move(src, dst, opts);
			notify(`Тест: «${basename(src)}» скопирован, а не перенесён — в тесте IN не трогаем`);
			return fs.copy(src, dst, opts);
		},
	};
}
