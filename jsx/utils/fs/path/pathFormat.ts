// ====================================================================
// pathFormat(obj) — собрать путь из { root|dir, base|name+ext }. Обратное pathParse().
// path.format({ dir:'/a/b', name:'clip', ext:'.mov' }) → '/a/b/clip.mov'
// ====================================================================
import { _format, SEP, FormatInputPathObject } from './_core';

export function pathFormat(pathObject: FormatInputPathObject): string {
	return _format(SEP, pathObject);
}
