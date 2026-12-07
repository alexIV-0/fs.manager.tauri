/**
 * Имя, расширение и вид файла по пути — чистые функции для плагинов v2, которым
 * `path` и модули программы недоступны (openspec/changes/add-portable-plugins).
 *
 * Разбор пути — как у полифила `src/PluginAPI/path.ts`, которым пользуются плагины v1
 * в программе: делитель — и `/`, и `\`. У полифила на macOS обратная косая черта
 * делит путь только если она в пути есть, а без неё разбор по обоим делителям даёт то
 * же самое — поэтому результат совпадает на любой системе и на сервере сайта.
 */

/** Очищенное имя без расширения — то же правило, что у прежнего Utils/clearFileName. */
export function clearFileName(fileName: string): string {
	const name = baseName(fileName, extName(fileName));
	return name.replace(/[^\p{L}\p{N}\s\[\]()._\-]/gu, '').replace(/\s+/g, ' ').trim();
}

/** Первые квадратные скобки — id; остаток имени — очищенное имя. */
export function getIDandNameFile(fileName: string): { id: string; clearName: string } {
	const firstBracketMatch = fileName.match(/^\[(.*?)\]/);
	const withoutId = fileName.replace(/^\[.*?\]/, '');
	return { id: firstBracketMatch?.[1] ?? '', clearName: clearFileName(withoutId) };
}

/** Последняя часть пути. С `ext` — без этого окончания (без учёта регистра, как в программе). */
export function baseName(p: string, ext?: string): string {
	const parts = p.split(/[\\/]/);
	let name = parts[parts.length - 1] || parts[parts.length - 2] || '';
	if (ext && name.toLowerCase().endsWith(ext.toLowerCase())) {
		name = name.slice(0, name.length - ext.length);
	}
	return name;
}

/** Папка пути без последней части; делитель — `/` или `\`. */
export function dirName(p: string): string {
	const index = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
	if (index < 0) return '';
	if (index === 0) return p[0];
	return p.slice(0, index);
}

/** Расширение с точкой (`.mp4`) или пустая строка. Имя, начинающееся с точки, расширения не имеет. */
export function extName(p: string): string {
	const name = baseName(p);
	const dot = name.lastIndexOf('.');
	if (dot <= 0) return '';
	return name.slice(dot);
}

/**
 * Виды файлов по расширению — словарь программы по умолчанию (`defaultFileTypes` в
 * `src/Store/MainWin/pathPattern_store.ts`). Дубль сознательный: плагину v2 словарь
 * настроек машины не приходит (в `SiteContext` его нет), а сайту — тем более. Правишь
 * умолчания там — поправь и здесь.
 */
export const DEFAULT_FILE_KINDS: Readonly<Record<string, readonly string[]>> = {
	video: ['avi', 'mov', 'mp4', 'mpeg', 'mpg', 'm2v', 'm4v', 'ts', 'mxf', 'mkv'],
	audio: ['mp3', 'wav'],
	image: ['jpg', 'jpeg', 'png', 'tiff', 'tga', 'pdf', 'gif', 'pgf'],
	text: ['txt', 'json'],
	title: ['lrc', 'srt'],
	xlsx: ['tsv', 'csv'],
	aep: ['aep'],
	moho: ['moho'],
	scripts: ['js', 'jsx', 'lua'],
};

/** Вид файла по расширению (`video`, `image`…); незнакомое — `files`, как `getFileTypeByExt` программы. */
export function fileKindByExt(p: string, kinds: Readonly<Record<string, readonly string[]>> = DEFAULT_FILE_KINDS): string {
	const ext = extName(p).replace(/^\./, '').toLowerCase();
	for (const [kind, exts] of Object.entries(kinds)) {
		if (exts.includes(ext)) return kind;
	}
	return 'files';
}
