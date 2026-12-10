// Имена без знаков, запрещённых файловыми системами (Windows, macOS, Linux) и облаком.
//
// Замена — по смыслу, а не «всё в подчёркивание»: время `19:30` → `19.30`, разделители
// `/ \ |` → `-`, `"` → `'`, `< >` → `( )`, `*` → `-`; `?` и невидимые служебные символы
// убираются. Папка «19:30» на Mac создаётся, но Finder показывает её как «19/30», а на
// Windows её не создать вовсе — отсюда «всё отработало, а файлов нет».
//
// Два режима:
//   - по ходу ввода (`final` не задан) — только замена знаков, длина почти не меняется,
//     курсор не прыгает; хвостовую точку не трогаем — человек может как раз набирать `.mp4`;
//   - итог (`final: true`) — плюс снятые точки и пробелы в конце (Windows их отрезает) и
//     `_` к зарезервированным именам Windows (`CON`, `NUL`, `COM1`…).
//
// Копия правил — innovation-hub/lib/safe-file-name.ts (поле пути на сайте). Меняются вместе.
// Общий модуль для программы и сайта и чистка в облачном хранилище — openspec/IDEAS.md сайта.

const REPLACE: Record<string, string> = {
	':': '.',
	'|': '-',
	'"': "'",
	'<': '(',
	'>': ')',
	'*': '-',
	'?': '',
};

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;
/** Буква диска в начале пути (`C:` перед разделителем или в конце) — двоеточие там законное. */
const DRIVE = /^[A-Za-z]:(?=[\\/]|$)/;

function cleanChars(text: string, keepSeparators: boolean): string {
	let out = '';
	for (const ch of text.replace(CONTROL, '')) {
		if (ch in REPLACE) out += REPLACE[ch];
		else if (!keepSeparators && (ch === '/' || ch === '\\')) out += '-';
		else out += ch;
	}
	return out;
}

/** Итог для одной папки или файла: без хвостовых точек и пробелов, зарезервированное имя — с `_`. */
function finishSegment(segment: string): string {
	if (segment === '' || segment === '.' || segment === '..') return segment;
	let s = segment.replace(/[. ]+$/, '');
	if (s === '') return '_';
	if (RESERVED.test(s)) s = s.replace(/^[^.]*/, (base) => `${base}_`);
	return s;
}

/** Одно имя (файл, папка, проект): разделители пути тоже заменяются (`a/b` → `a-b`). */
export function safeFileName(name: string, opts: { final?: boolean } = {}): string {
	const clean = cleanChars(name, false);
	return opts.final ? finishSegment(clean) : clean;
}

/**
 * Путь, набранный руками (поле «Куда сохранить»): `/` и `\` остаются разделителями, буква диска
 * `C:` — как есть, маски (`$name`, `$random(3)`) этих знаков не содержат и не меняются.
 */
export function safePathText(text: string, opts: { final?: boolean } = {}): string {
	const drive = DRIVE.exec(text)?.[0] ?? '';
	const pieces = text.slice(drive.length).split(/([\\/])/);
	return (
		drive +
		pieces.map((piece, i) => (i % 2 === 1 ? piece : opts.final ? finishSegment(cleanChars(piece, true)) : cleanChars(piece, true))).join('')
	);
}

/**
 * Позиция курсора после замены по ходу ввода: убранные знаки (`?`) сдвигают его влево.
 * Замены «знак на знак» длину не меняют — курсор остаётся там же.
 */
export function caretAfterClean(raw: string, clean: string, caret: number | null): number {
	const pos = caret ?? raw.length;
	return Math.max(0, Math.min(clean.length, pos - (raw.length - clean.length)));
}
