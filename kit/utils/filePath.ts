/**
 * Склейка и нормализация пути — чистые функции для плагинов v2, которым `path` и модули
 * программы недоступны (openspec/changes/move-plugins-to-v2, волна 3: `createPath`,
 * `getFileFromFolder`).
 *
 * Смысл — ровно как у `join`, `normalize`, `isAbsolute` полифила `src/PluginAPI/path.ts`,
 * которым пользовались плагины v1 в программе: делитель выбирается по виду пути (Windows —
 * `C:\`, `\\UNC`, `\`; POSIX — `/` в начале), неоднозначный путь — по системе.
 *
 * Копия сознательная, как `baseName`/`extName` в `fileName.ts`: полный чистый полифил живёт
 * в `kit/utils/path.ts`, а `src/PluginAPI/path.ts` реэкспортирует его для v1. Совпадение с
 * полифилом сверяет случай `scripts/plugin-cases/createPath.mjs`. Правишь полифил — поправь
 * и здесь.
 */

/** Делитель для неоднозначного пути — как у полифила: Windows по userAgent, иначе `/`. */
const OS_DEFAULT_SEP: '\\' | '/' = (() => {
	const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '') ?? '';
	return ua.includes('Windows') ? '\\' : '/';
})();

function isWindowsPath(p: string): boolean {
	return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.includes('\\');
}

function sepOf(p: string): string {
	if (isWindowsPath(p)) return '\\';
	if (p.startsWith('/')) return '/';
	return OS_DEFAULT_SEP;
}

/** Абсолютный путь: `/…`, `C:\…` / `C:/…`, `\\UNC`. */
export function isAbsolutePath(p: string): boolean {
	return p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\');
}

/** Родительская папка (`dirname` полифила программы), включая его поведение на краях. */
export function dirName(p: string): string {
	const idx = OS_DEFAULT_SEP === '\\' || isWindowsPath(p) ? Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')) : p.lastIndexOf('/');
	if (idx <= 0) return isWindowsPath(p) ? p : '/';
	return p.slice(0, idx);
}

/**
 * Склеить части пути (`join` полифила): пустые части пропускаются, делители внутри частей
 * приводятся к одному, `..` НЕ схлопывается (это — `normalizePath`).
 */
export function joinPath(...segments: string[]): string {
	const parts = segments.filter((s) => s != null && s !== '');
	if (parts.length === 0) return '';

	const looksWindows = parts.some((p) => /^[a-zA-Z]:/.test(p) || p.startsWith('\\\\') || p.includes('\\'));
	const looksPosix = !looksWindows && parts.some((p) => p.startsWith('/'));
	const s = looksWindows ? '\\' : looksPosix ? '/' : OS_DEFAULT_SEP;

	let prefix = '';
	const first = parts[0];
	if (first.startsWith('\\\\')) prefix = '\\\\';
	else if (/^[a-zA-Z]:[\\/]/.test(first)) prefix = first.slice(0, 2) + s;
	else if (/^[a-zA-Z]:/.test(first)) prefix = first.slice(0, 2);
	else if (first.startsWith('/')) prefix = '/';
	else if (first.startsWith('\\')) prefix = '\\';

	const cleaned = parts
		.map((p, i) => {
			let segment = i === 0 && prefix ? p.slice(prefix.length) : p;
			segment = segment.replace(/[\\/]+/g, s);
			return segment.replace(/^[\\/]+|[\\/]+$/g, '');
		})
		.filter((p) => p !== '');

	return prefix + cleaned.join(s);
}

/** Нормализовать путь (`normalize` полифила): один делитель, без `.`, `..` схлопнуты; пусто — `.`. */
export function normalizePath(p: string): string {
	if (!p) return '.';
	const s = sepOf(p);

	let root = '';
	let rest = p;
	if (rest.startsWith('\\\\')) {
		root = '\\\\';
		rest = rest.slice(2);
	} else {
		const drive = rest.match(/^([a-zA-Z]:)([\\/])?/);
		if (drive) {
			root = drive[1] + (drive[2] ? s : '');
			rest = rest.slice(drive[0].length);
		} else if (rest.startsWith('/') || rest.startsWith('\\')) {
			root = s;
			rest = rest.replace(/^[\\/]+/, '');
		}
	}

	const isAbs = root.length > 0;
	const result: string[] = [];
	for (const part of rest.split(/[\\/]+/)) {
		if (!part || part === '.') continue;
		if (part === '..') {
			if (result.length > 0 && result[result.length - 1] !== '..') result.pop();
			else if (!isAbs) result.push('..');
		} else {
			result.push(part);
		}
	}
	return root + result.join(s) || '.';
}
