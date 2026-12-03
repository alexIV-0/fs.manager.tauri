/**
 * Склеить списки по порядку и оставить файлы нужных видов — чистая функция для программы и
 * плагинов v2 (перенесено из `src/Utils/mergeAndFilterByType.ts`, openspec/changes/move-plugins-to-v2,
 * решение 4: `mergeToArray` 0.2 зовёт её и на сайте). Старый путь — переэкспорт.
 *
 * Расширение — `extName` из `./fileName` (тот же разбор, что у полифила `path` программы,
 * которым пользовалась прежняя копия).
 */
import { extName } from './fileName';

/**
 * Все списки из `importObj` по порядку ключей (= порядок входов ноды сверху вниз), затем
 * только файлы, расширение которых есть у одного из видов `allowedTypes` в словаре
 * `typeOfFile` (вид → расширения без точки). Пустой `allowedTypes` — склейка без фильтра.
 */
export function mergeAndFilterByType(importObj: Record<string, any[]>, allowedTypes: string[], typeOfFile: Record<string, string[]>): string[] {
	const merged: string[] = Object.values(importObj).flatMap((arr) => (Array.isArray(arr) ? arr.map(String) : []));

	if (allowedTypes.length === 0) return merged;

	const allowedExts = new Set<string>(allowedTypes.flatMap((typeName) => (Array.isArray(typeOfFile[typeName]) ? typeOfFile[typeName] : [])));

	return merged.filter((f) => allowedExts.has(extName(f).slice(1).toLowerCase()));
}
