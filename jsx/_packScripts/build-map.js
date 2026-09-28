import path from 'path';
import fs from 'fs/promises';
import { root } from './jsx-builder.js';

// ─────────────────────────────────────────────────────────────────────────────
// Генератор индекса утилит: jsx/utils/** → jsx/UTILS_INDEX.md
//
// Зачем: держать в голове полсотни функций невозможно, а рукописный список
// устаревает ровно в тот момент, когда добавили функцию и забыли дописать строку.
// Этот файл собирается из кода, поэтому врать не может.
//
// Что попадает в индекс:
//   • функция, её файл и описание (первая осмысленная строка шапки-комментария);
//   • строка возврата (та, что начинается с '→'), если она есть;
//   • кто эту функцию использует — по импортам в jsx/utils и jsx/dev;
//   • отдельный список «никем не используется» — кандидаты на удаление.
//
// Инкрементальность: разбор файла кэшируется по mtime+размеру в .map-cache.json,
// поэтому на повторном прогоне перечитываются только изменившиеся файлы.
// Граф импортов всё равно строится целиком — он дешёвый, это лишь склейка.
// ─────────────────────────────────────────────────────────────────────────────

const utilsDir = path.join(root, 'jsx', 'utils');
const devDir = path.join(root, 'jsx', 'dev');
const outFile = path.join(root, 'jsx', 'UTILS_INDEX.md');
const cacheFile = path.join(root, 'jsx', '_packScripts', '.map-cache.json');

/** Рекурсивный обход папки: отдаёт абсолютные пути всех .ts. */
async function listTs(dir) {
	let entries;
	try {
		entries = await fs.readdir(dir, { withFileTypes: true });
	} catch {
		return [];
	}
	const out = [];
	for (const e of entries) {
		const full = path.join(dir, e.name);
		if (e.isDirectory()) {
			out.push(...(await listTs(full)));
		} else if (e.name.endsWith('.ts')) {
			out.push(full);
		}
	}
	return out;
}

/**
 * Строка коммента → чистый текст; '' если это только разделитель.
 *
 * Декоративные чёрточки снимаются и по краям тоже: строку вида
 * `── выбор ОС и разделителя ──` надо отдать без рамки, иначе рамка уедет
 * в описание функции.
 */
function commentText(line) {
	const t = line
		.trim()
		.replace(/^\/\*\*?/, '')
		.replace(/\*\/$/, '')
		.replace(/^\*\s?/, '')
		.replace(/^\/\/\s?/, '')
		.replace(/^[=\-─\s]+/, '')
		.replace(/[=\-─\s]+$/, '')
		.trim();
	return t;
}

/** Экранирование для ячейки markdown-таблицы: одиночная `|` рвёт колонки. */
function cell(text) {
	return String(text || '').replace(/\|/g, '\\|');
}

/** Первая осмысленная строка блока + строка возврата ('→ …'), если есть. */
function digest(block) {
	const meaningful = block.map(commentText).filter((t) => t !== '');
	const ret = meaningful.find((t) => t.startsWith('→'));
	return {
		descr: meaningful.length ? meaningful[0] : '',
		ret: ret ? ret.replace(/^→\s*/, '') : '',
	};
}

/**
 * Шапка файла — верхний блок комментариев до первого кода.
 * Нужна как запасной источник описания: между шапкой и функцией часто стоят
 * импорты или константы, и обход «вверх от функции» до неё не доходит.
 */
function fileHeaderBlock(lines) {
	const block = [];
	for (const line of lines) {
		const t = line.trim();
		if (t === '') {
			if (block.length) break;
			continue;
		}
		if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) {
			block.push(line);
			continue;
		}
		break;
	}
	return block;
}

/** Блок комментариев непосредственно над строкой i (пропуская импорты и пустые). */
function blockAbove(lines, i) {
	const block = [];
	for (let j = i - 1; j >= 0; j--) {
		const t = lines[j].trim();

		if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) {
			block.unshift(lines[j]);
			continue;
		}
		// пока блок пуст, перешагиваем пустые строки и импорты:
		// шапка часто стоит НАД импортами, а не вплотную к функции
		if (block.length === 0 && (t === '' || t.startsWith('import '))) {
			continue;
		}
		break;
	}
	return block;
}

/**
 * Разбор одного файла: экспортируемые функции с описанием + список импортов.
 * Overload-объявления (`export function f(): T;` без тела) схлопываются в одну запись.
 */
function parseFile(code) {
	const lines = code.split('\n');
	const header = fileHeaderBlock(lines);
	const funcs = [];
	const seen = new Set();

	for (let i = 0; i < lines.length; i++) {
		const m = lines[i].match(/^export\s+function\s+([A-Za-z_$][\w$]*)\s*\(/);
		if (!m) continue;

		const name = m[1];
		if (seen.has(name)) continue; // TS-overload: сигнатура + реализация
		seen.add(name);

		let info = digest(blockAbove(lines, i));
		// описания рядом нет — берём шапку файла, но только для ПЕРВОЙ функции:
		// для остальных шапка файла описывала бы не их
		if (!info.descr && funcs.length === 0) {
			info = digest(header);
		}

		funcs.push({ name, descr: info.descr, ret: info.ret });
	}

	const imports = [];
	const importRe = /from\s+'([^']+)'/g;
	let im;
	while ((im = importRe.exec(code)) !== null) {
		imports.push(im[1]);
	}

	return { funcs, imports };
}

async function loadCache() {
	try {
		return JSON.parse(await fs.readFile(cacheFile, 'utf8'));
	} catch {
		return {};
	}
}

/** Путь импорта → абсолютный путь файла (с добавлением .ts или /index.ts). */
async function resolveImport(fromFile, spec) {
	if (!spec.startsWith('.')) return null;
	const base = path.resolve(path.dirname(fromFile), spec);
	for (const cand of [base + '.ts', path.join(base, 'index.ts')]) {
		try {
			await fs.access(cand);
			return cand;
		} catch {}
	}
	return null;
}

export async function buildMap() {
	const utilFiles = await listTs(utilsDir);
	const devFiles = await listTs(devDir);
	const cache = await loadCache();
	const nextCache = {};

	// 1. разбор файлов утилит (с кэшем по mtime+size)
	const parsed = new Map();
	let reparsed = 0;
	for (const file of utilFiles) {
		const st = await fs.stat(file);
		const key = path.relative(root, file);
		const stamp = `${st.mtimeMs}:${st.size}`;

		if (cache[key] && cache[key].stamp === stamp) {
			parsed.set(file, cache[key].data);
		} else {
			parsed.set(file, parseFile(await fs.readFile(file, 'utf8')));
			reparsed++;
		}
		nextCache[key] = { stamp, data: parsed.get(file) };
	}

	// 2. граф: кто кого импортирует (по всем utils + dev).
	//    Set, потому что один файл может импортировать модуль дважды — например
	//    index.ts и реэкспортирует функцию, и импортирует её для объекта path
	const usedBy = new Map();
	for (const file of [...utilFiles, ...devFiles]) {
		const data = parsed.has(file) ? parsed.get(file) : parseFile(await fs.readFile(file, 'utf8'));
		for (const spec of data.imports) {
			const target = await resolveImport(file, spec);
			if (!target || !target.startsWith(utilsDir)) continue;
			if (target === file) continue;
			if (!usedBy.has(target)) usedBy.set(target, new Set());
			usedBy.get(target).add(path.relative(path.join(root, 'jsx'), file));
		}
	}

	// 3. группировка по папке
	const groups = new Map();
	for (const file of utilFiles) {
		const rel = path.relative(utilsDir, file);
		const dir = path.dirname(rel) === '.' ? '(корень)' : path.dirname(rel);
		if (!groups.has(dir)) groups.set(dir, []);
		groups.get(dir).push({ file, rel, ...parsed.get(file) });
	}

	// 4. markdown
	const now = new Date().toISOString().slice(0, 10);
	const out = [];
	out.push('# Индекс утилит `jsx/utils`');
	out.push('');
	out.push('⚠️ **Файл собирается автоматически — не редактируй.** Источник: код в `jsx/utils`.');
	out.push('Пересобрать: `npm run jsx:map`; на `npm run jsx:watch` обновляется сам.');
	out.push('');
	out.push(`Обновлено ${now}. Описание — первая осмысленная строка шапки-комментария функции`);
	out.push('(или шапки файла). «нет описания» = шапки нет, это повод её дописать.');
	out.push('');
	out.push('Как пользоваться: ищи по колонке «Что делает», прежде чем писать новую функцию.');
	out.push('');

	const orphans = [];
	for (const dir of [...groups.keys()].sort()) {
		out.push(`## ${dir}`);
		out.push('');
		out.push('| Функция | Файл | Что делает | Возвращает | Кто использует |');
		out.push('|---|---|---|---|---|');

		for (const entry of groups.get(dir).sort((a, b) => a.rel.localeCompare(b.rel))) {
			const users = [...(usedBy.get(entry.file) || [])].sort();
			if (users.length === 0) orphans.push(entry.rel);
			const userTxt = users.length ? users.map((u) => `\`${u}\``).join('<br>') : '—';

			if (entry.funcs.length === 0) {
				out.push(`| — | \`${entry.rel}\` | (нет экспортируемых функций) | | ${userTxt} |`);
				continue;
			}
			for (const f of entry.funcs) {
				out.push(
					`| \`${f.name}\` | \`${entry.rel}\` | ${cell(f.descr) || '**нет описания**'} | ${cell(f.ret)} | ${userTxt} |`
				);
			}
		}
		out.push('');
	}

	if (orphans.length) {
		out.push('## Никем не используется');
		out.push('');
		out.push('Не импортируется ни из `jsx/utils`, ни из `jsx/dev`. Либо ещё пригодится,');
		out.push('либо кандидат на удаление — решать по месту.');
		out.push('');
		for (const o of orphans.sort()) {
			out.push(`- \`${o}\``);
		}
		out.push('');
	}

	await fs.writeFile(outFile, out.join('\n'), 'utf8');
	await fs.writeFile(cacheFile, JSON.stringify(nextCache), 'utf8');

	const total = [...parsed.values()].reduce((n, p) => n + p.funcs.length, 0);
	const noDescr = [...parsed.values()].reduce((n, p) => n + p.funcs.filter((f) => !f.descr).length, 0);
	console.log(
		`   🗺  индекс: ${total} функций в ${utilFiles.length} файлах` +
			` (перечитано ${reparsed}, без описания ${noDescr}) → jsx/UTILS_INDEX.md`
	);
}

// Прямой запуск: node jsx/_packScripts/build-map.js (npm run jsx:map).
if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
	await buildMap();
}
