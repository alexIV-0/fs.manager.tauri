// ====================================================================
// path для After Effects / ExtendScript — barrel (точка входа).
//
// Два способа использования — выбирай по размеру скрипта:
//
//   1) ИМЕНОВАННЫЕ функции с префиксом path* (рекомендуется):
//        import { pathBasename, pathJoin } from '../utils/fs/path';
//        var name = pathBasename(inObj.file);
//      Префикс нужен, чтобы pathJoin не путался с arr.join, а pathParse
//      и pathFormat — с разбором чего угодно другого.
//      esbuild подтянет в .jsx ТОЛЬКО вызванные функции (tree-shaking):
//      одна функция ≈ 2.5 КБ, четыре ≈ 8 КБ.
//
//   2) Объект 'path' (как в Node, но тянет ВСЕ функции сразу ≈ 16 КБ):
//        import { path } from '../utils/fs/path';
//        var name = path.basename(inObj.file);
//      Ключи объекта — node-стиля, без префикса: сам объект уже говорит,
//      что это про путь.
//
// Обе ветки — из одного barrel; поведение одинаково. Разделитель ('\\' или '/')
// выбирается по $.os один раз внутри (см. _core.ts), звать osSep() рядом не нужно.
// ====================================================================

// — именованные функции (tree-shakeable) —
export { pathBasename } from './pathBasename';
export { pathDirname } from './pathDirname';
export { pathExtname } from './pathExtname';
export { pathNormalize } from './pathNormalize';
export { pathJoin } from './pathJoin';
export { pathIsAbsolute } from './pathIsAbsolute';
export { pathResolve } from './pathResolve';
export { pathRelative } from './pathRelative';
export { pathParse } from './pathParse';
export { pathFormat } from './pathFormat';

// — типы —
export type { ParsedPath, FormatInputPathObject, PathModule } from './_core';

// — объект 'path' (удобная обёртка, как node:path) —
import { SEP, DELIMITER, PathModule } from './_core';
import { pathBasename } from './pathBasename';
import { pathDirname } from './pathDirname';
import { pathExtname } from './pathExtname';
import { pathNormalize } from './pathNormalize';
import { pathJoin } from './pathJoin';
import { pathIsAbsolute } from './pathIsAbsolute';
import { pathResolve } from './pathResolve';
import { pathRelative } from './pathRelative';
import { pathParse } from './pathParse';
import { pathFormat } from './pathFormat';

export var path: PathModule = {
	basename: pathBasename,
	dirname: pathDirname,
	extname: pathExtname,
	normalize: pathNormalize,
	join: pathJoin,
	isAbsolute: pathIsAbsolute,
	resolve: pathResolve,
	relative: pathRelative,
	parse: pathParse,
	format: pathFormat,
	// На posix это no-op, на Windows '\\?\'-формат в AE не нужен — отдаём как есть.
	toNamespacedPath: function (p: any): any {
		return p;
	},
	sep: SEP,
	delimiter: DELIMITER
};
