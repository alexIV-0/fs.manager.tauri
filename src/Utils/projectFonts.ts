// projectFonts — шрифты, живущие в самом проекте: `<project>/options/fonts`.
//
// Зачем папка в проекте, когда есть машинная `app_data/fonts`: проект ездит между
// машинами целиком (зеркало хранилища), а `app_data` не ездит никуда. Шрифт,
// выбранный в модалке титров на одной машине, обязан найтись и на воркере, взявшем
// задачу, и у коллеги — без установки в систему и без похода в интернет. Поэтому
// модалка при сохранении кладёт файл сюда, а разрешение шрифта на прогоне смотрит
// сюда ПЕРВЫМ делом (`ctx.fonts.ensure`), и только не найдя — в машинную папку,
// в систему и уже в последнюю очередь на Google Fonts.
//
// Папка обычная, не сайдкар: сайдкаром `Sidecar::from_logical` признаёт только три
// известных имени ПРЯМО в `options/`, а `options/fonts/X.ttf` лежит глубже — значит
// едет обычным файлом (presign → PUT → notify), как `options/_post/*.jsonl`.
//
// Читать состав папки ОБЯЗАТЕЛЬНО через шов (`listFolder`), а не через
// `fonts_get_list`: та команда обходит диск, а в облачном проекте файла на диске
// может не быть вовсе — именно в этом случае, ради которого всё и затевалось.

import { commands, unwrap } from '@/Utils/specta';
import { basename, join } from '@/Utils/path';
import { ensureDir, ensureLocal, listFolder, markUploads, pathInfo } from '@/Utils/storageSeam';

/** Что считаем шрифтом. `.ttc` читает libass, но не WebView — см. `loadable`. */
export const FONT_EXTS = ['ttf', 'otf', 'ttc', 'woff', 'woff2'];

/** Что WebView может зарегистрировать через `FontFace` — то есть показать в превью. */
const LOADABLE_EXTS = ['ttf', 'otf', 'woff', 'woff2'];

/** Та же форма, что у `FontInfo` из `fonts_get_list`, — списки смешиваются. */
export interface ProjectFont {
	/** Имя = stem файла, как и у системного списка: по нему шрифт ищут в настройках. */
	name: string;
	path: string;
	loadable: boolean;
}

/**
 * Единый способ сравнить имена шрифтов: без регистра, дефисов, подчёркиваний и
 * пробелов. Тот же, что был в `ctx.fonts.find`, — иначе папка проекта и системный
 * список отвечали бы на один и тот же запрос по-разному.
 */
export function normalizeFontName(name: string): string {
	return name.toLowerCase().replace(/[-_ ]/g, '');
}

export function projectFontsDir(projectPath: string): string {
	return join(projectPath, 'options', 'fonts');
}

function extOf(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function stemOf(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * Что лежит в папке шрифтов проекта. Файлы НЕ скачиваются — это только список:
 * выпадашке в модалке хватает имени, а байты нужны лишь выбранному шрифту.
 *
 * Папки нет → пустой список, а не ошибка: у проекта без титров её и не должно быть.
 */
export async function listProjectFonts(projectPath: string): Promise<ProjectFont[]> {
	if (!projectPath) return [];
	const dir = projectFontsDir(projectPath);
	try {
		const res = await listFolder(dir, [{ type: 'fonts', ext: FONT_EXTS }]);
		const names: string[] = res.fonts ?? [];
		return names.map((name) => ({
			name: stemOf(name),
			path: join(dir, name),
			loadable: LOADABLE_EXTS.includes(extOf(name)),
		}));
	} catch {
		return [];
	}
}

/**
 * Найти шрифт в папке проекта и положить его НА ДИСК.
 *
 * Гидрация здесь обязательна и вызывающего не касается: и libass (`fontsdir=`), и
 * измеритель ширины строк, и `FontFace` в превью открывают файл сами, мимо нашего
 * кода. Путь в зеркале без скачанных байтов для них — «файла нет».
 */
export async function ensureProjectFont(projectPath: string, fontName: string): Promise<ProjectFont | null> {
	if (!projectPath || !fontName) return null;
	const target = normalizeFontName(fontName);
	const hit = (await listProjectFonts(projectPath)).find((f) => normalizeFontName(f.name) === target);
	if (!hit) return null;

	const path = await ensureLocal(hit.path);
	// `ensureLocal` сбой прощает и отдаёт тот же путь — для обработки это верно, но
	// здесь «файл в каталоге есть, а байтов нет» отдавать наверх нельзя: вызывающий
	// примет путь за найденный шрифт и уедет рендерить с подменой. Проверяем факт.
	const info = await pathInfo(path);
	if (info && !info.local) return null;
	return { ...hit, path };
}

/**
 * Положить файл шрифта в проект. Возвращает путь копии (или уже лежащей там).
 *
 * Перезаписи нет намеренно: имя файла у шрифта уникально по смыслу, а повторная
 * заливка тех же байтов — лишний трафик на каждое сохранение модалки.
 */
export async function copyFontToProject(projectPath: string, sourcePath: string): Promise<string | null> {
	if (!projectPath || !sourcePath) return null;
	const fileName = basename(sourcePath);
	if (!FONT_EXTS.includes(extOf(fileName))) return null;

	const dir = projectFontsDir(projectPath);
	const dest = join(dir, fileName);

	// Уже есть в каталоге (пусть и не скачан на эту машину) — копировать нечего.
	const present = await listProjectFonts(projectPath);
	if (present.some((f) => normalizeFontName(f.name) === normalizeFontName(stemOf(fileName)))) return dest;

	// Через шов: папка, созданная мимо каталога, для облака не существует.
	await ensureDir(dir);
	unwrap(await commands.copyItem(sourcePath, dest, { overwrite: false }));
	// Вотчер подхватил бы и сам, но он ждёт затишья: говорим прямо.
	await markUploads([dest]);
	return dest;
}

/**
 * Сложить в проект шрифты, на которые ссылаются настройки титров.
 *
 * Зовётся при сохранении модалки — то есть на машине, где шрифт заведомо есть
 * (его только что показали в превью). Это единственный момент, когда байты и
 * решение «этим шрифтом рисуем» находятся в одном месте; на прогоне машина может
 * быть уже другой.
 *
 * Копируем РОВНО выбранное начертание, без остальных лиц семейства. Следствие
 * знать надо: на машине без системного шрифта переключатели Bold/Italic в
 * настройках libass отрисует синтетикой (наклоном и утолщением), а не настоящим
 * лицом — настоящее просто неоткуда взять.
 *
 * Не бросает никогда: настройки титров — работа пользователя, и терять её из-за
 * незакопировавшегося шрифта нельзя. Прогон на отсутствующий шрифт пожалуется сам.
 */
export async function stashFontsInProject(projectPath: string, fontNames: string[]): Promise<void> {
	if (!projectPath) return;
	const wanted = Array.from(new Set(fontNames.filter(Boolean).map((n) => normalizeFontName(n))));
	if (wanted.length === 0) return;

	try {
		const present = new Set((await listProjectFonts(projectPath)).map((f) => normalizeFontName(f.name)));
		const missing = wanted.filter((n) => !present.has(n));
		if (missing.length === 0) return;

		const system = unwrap(await commands.fontsGetList());
		for (const name of missing) {
			const hit = system.find((f) => normalizeFontName(f.name) === name);
			if (!hit) continue;
			// Каждый шрифт отдельно: три формата могут ссылаться на три разных, и
			// споткнувшийся первый не должен оставить остальные два вне проекта.
			try {
				await copyFontToProject(projectPath, hit.path);
			} catch (e) {
				console.warn(`[projectFonts] «${hit.name}» не скопирован в проект:`, e);
			}
		}
	} catch (e) {
		console.warn('[projectFonts] шрифты не сложились в проект:', e);
	}
}
