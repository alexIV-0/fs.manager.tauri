import path from 'path';

import { getAppSettings } from '@/Store/Settings/appSettings_client';
import { formatNameByPattern } from '@kit/utils/formatNameByPattern';
import type { Description } from '@kit/utils/formatNameByPattern';

/**
 * Пути архивов статистики — считаются ЗДЕСЬ и уезжают в Rust готовыми строками.
 *
 * Раньше маски разворачивал Rust (`db_analytics.rs` → `apply_vars`): фронт слал сырые
 * сегменты вида `["$projectPathGD", "options", "_stats", "$YYYY.$MM"]`, а Rust держал
 * ВТОРОЙ движок подстановки на 14 масок против 21 здешней. Это наследие electron-родителя,
 * и держалось оно только привычкой: команду инициирует фронт, все данные у него есть.
 * Расплатой был ручной дубль — маска, добавленная в `Utils/masks.ts`, в Rust не появлялась,
 * и путь архива у человека молча уезжал не туда (нераскрытый `$curItemName` становился
 * настоящей папкой с этим именем).
 *
 * Теперь источник масок ровно один. Rust получает путь и только пишет в него.
 */

/**
 * Встроенный архив проекта — пишется ВСЕГДА, независимо от настроек.
 *
 * Формат имени (`$YYYY.$MM`) согласован с сайтом и с `ideasAndTest/+STATS_SCHEMA_PLAN.md`
 * (сайт склеивает `options/_stats/*.jsonl` по проекту) — менять его в одиночку нельзя.
 * Константа продублирована в `db_analytics.rs` (`PROJECT_STATS_DIR`), где по ней опознаются
 * настроечные дубли; там же лежит и защита от двойной записи.
 */
export const PROJECT_STATS_SEGMENTS = ['$projectPathGD', 'options', '_stats', '$YYYY.$MM'];

/** Папка встроенного архива внутри проекта. */
const PROJECT_STATS_DIR = ['options', '_stats'];

/**
 * `$curItem` — маска, которая была только в Rust: полное имя элемента С расширением.
 * В `MASKS` её нет (там `$curItemName` — без расширения), и добавлять её туда ради
 * совместимости нельзя: она бы всплыла во всех автокомплитах и доках как живая маска.
 * Поэтому подставляем точечно, прямо здесь, ради уже настроенных у людей путей.
 *
 * Граница токена обязательна: `$curItemName` НАЧИНАЕТСЯ с `$curItem`, и замена без
 * `(?![A-Za-z0-9_])` превратила бы её в «<имя файла>Name».
 */
const CUR_ITEM_COMPAT = /\$curItem(?![A-Za-z0-9_])/g;

/**
 * Разворачивает сегменты в готовый путь файла.
 *
 * Повторяет правила прежнего `resolve_path` дословно, включая два неочевидных:
 *   • пустой сегмент ВЫБРАСЫВАЕТСЯ (а не превращается в пустую папку);
 *   • имени принудительно дописывается `.json`, если расширение не ровно `json`.
 *
 * Второе выглядит лишним — ведь `local-archive` пишет `.jsonl`. Но пишет он через
 * `with_extension("jsonl")`, а тот отрезает всё после ПОСЛЕДНЕЙ точки: пришли сюда
 * `2026.08` без расширения, и статистика за август ушла бы в `2026.jsonl`. Расширение
 * здесь — то, за что цепляется замена на стороне Rust.
 *
 * `strict` не включаем намеренно: незнакомый токен здесь стоит предупреждения, но не
 * исключения. Бросок означал бы, что статистика прогона не записана вообще никуда —
 * это хуже, чем файл с кривым именем, который видно глазами.
 */
export function resolveArchivePath(segments: string[], description: Partial<Description>): string | null {
	if (segments.length === 0) return null;

	const curItem = description.curItem ?? '';
	const resolved = segments
		.map((seg) => formatNameByPattern({ string: seg.replace(CUR_ITEM_COMPAT, curItem), description }))
		.filter((s) => s !== '');

	if (resolved.length === 0) return null;

	// Склейка простым '/' с последующей нормализацией — как в `createPathForFileByPattern`:
	// path.join схлопнул бы '..' против ещё не раскрытых токенов.
	let result = path.normalize(resolved.join('/'));

	const base = path.basename(result) || 'stats';
	// Сравнение регистрозависимое — как `Path::extension()` в Rust, который на `.JSON`
	// тоже не совпадёт и допишет второе расширение. Повторяем поведение, а не чиним его.
	if (path.extname(base) !== '.json') {
		result = path.join(path.dirname(result), `${base}.json`);
	}

	return result;
}

/** Ведёт ли путь в папку встроенного архива проекта. */
function isProjectStatsDir(filePath: string, projectPathGD: string): boolean {
	if (!projectPathGD) return false;
	const expected = path.normalize(path.join(projectPathGD, ...PROJECT_STATS_DIR));
	return path.normalize(path.dirname(filePath)) === expected;
}

export interface ArchiveTarget {
	templateId: string;
	path: string;
}

export interface StatsTargets {
	/** Встроенный архив проекта. `null` — не разобран `projectPathGD`. */
	projectStats: string | null;
	/** Дополнительные архивы из настроек, уже без дублей встроенного. */
	archives: ArchiveTarget[];
}

/**
 * Куда писать статистику этого элемента. Вызывается на `item:end`.
 *
 * Дубли встроенного архива отсеиваются и здесь, и повторно в Rust. Это не лишнее:
 * здесь — чтобы не гонять заведомо ненужную цель через IPC, там — потому что запись
 * файла обязана защищать себя сама (иначе в `_stats` лягут два файла с одними и теми
 * же строками, и сайт посчитает каждую работу дважды).
 */
export function buildStatsTargets(description: Partial<Description>): StatsTargets {
	const projectPathGD = description.projectPathGD ?? '';

	const projectStats = projectPathGD ? resolveArchivePath(PROJECT_STATS_SEGMENTS, description) : null;

	const archives: ArchiveTarget[] = [];
	for (const entry of getAppSettings().storage?.localArchives ?? []) {
		if (!entry.enabled) continue;
		if (!entry.path?.length) continue;

		const resolved = resolveArchivePath(entry.path, description);
		if (!resolved) {
			console.warn(`[statsArchivePaths] путь не разобран, шаблон ${entry.templateId}:`, entry.path);
			continue;
		}
		if (isProjectStatsDir(resolved, projectPathGD)) continue;

		archives.push({ templateId: entry.templateId, path: resolved });
	}

	return { projectStats, archives };
}
