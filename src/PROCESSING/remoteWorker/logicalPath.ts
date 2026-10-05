// Путь машины → логический путь от корня проекта для `taskDone.outFiles`.
//
// Сравнение строкой (`startsWith(projectPath + '/')`) ломалось на Windows: `path.join`
// в плагинах даёт `C:\…\OUT\…`, префикс собирался с `/`, и все файлы уходили в «вне
// проекта» — сайт получал `outFiles: []` (`DISTRIBUTED_QUEUE_PLAN.md`, 2026-10-05).
// Поэтому: разделители к `/`, сравнение по сегментам (иначе `…/reels2` сойдёт за
// `…/reels`), на Windows без учёта регистра.

const isWindowsPath = (p: string) => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\');

function segments(p: string): string[] {
	return p
		.replace(/[\\/]+/g, '/')
		.replace(/\/+$/, '')
		.split('/')
		.filter((s, i) => s !== '.' && (s !== '' || i === 0));
}

/**
 * Логический путь `target` от `root` с `/`, без ведущего `/`.
 * `''` — это сам корень, `null` — путь вне корня.
 */
export function toLogicalPath(root: string, target: string): string | null {
	const caseless = isWindowsPath(root) || isWindowsPath(target);
	const r = segments(root);
	const t = segments(target);
	if (t.length < r.length) return null;
	const eq = caseless ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase() : (a: string, b: string) => a === b;
	for (let i = 0; i < r.length; i++) if (!eq(r[i], t[i])) return null;
	return t.slice(r.length).join('/');
}
