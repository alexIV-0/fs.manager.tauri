import path from 'path';
import { nanoid } from 'nanoid';

import { getIDandNameFile } from './getIDandNameFile';
import { FIND_TIME_PATTERN, formatStamp, stampFrom, stampPartsOf } from './timeStamp';

/**
 * ЕДИНЫЙ ИСТОЧНИК ПРАВДЫ по маскам имён ($-переменным).
 *
 * Отсюда ВЫВОДИТСЯ всё остальное — добавил маску здесь → она появилась везде,
 * убрал → пропала везде:
 *   • резолверы подстановки           → RESOLVERS  (formatNameByPattern.ts)
 *   • список автокомплита (глобальный) → GLOBAL_MASK_TOKENS  (searchTypes.filePathNamePattern)
 *   • список автокомплита (всё)        → MASK_TOKENS  (PluginBuilder PATTERN_OPTIONS)
 *   • список для pathPattern/filePattern нод → pathPatternTokens()  (useResolveOptions)
 *   • HTML-тултип по умолчанию         → buildMasksTooltipHtml()  (PluginBuilder)
 *   • таблица в plugins-dev/_template/ui.md → `npm run masks:docs`  (scripts/gen-masks-doc.mjs)
 *
 * Второго движка подстановки больше НЕТ. До 2026-09-17 маски дублировались в Rust
 * (`db_analytics.rs` → `apply_vars`, 14 масок против здешних 21) и синхронились вручную:
 * добавленная здесь маска в путях архивов статистики не раскрывалась и доезжала до
 * файловой системы буквально. Теперь пути считает фронт
 * (`src/PROCESSING/utils/statsArchivePaths.ts`), а Rust получает их готовыми.
 */

export interface Description {
	id?: string | number;
	findTime?: string;
	clearName?: string;
	finalFile?: string[];
	curItem?: string;
	/** Найденный элемент — папка: у неё точка в имени не отделяет расширение. */
	isFolder?: boolean;
	projectName?: string;
	projectPathGD?: string;
	mainFolderName?: string;
	mainFolderPath?: string;
	workFolder?: string;
	localFolder: string;
	pathAliases?: Record<string, string>;
	/**
	 * Момент прогона (epoch ms, UTC) — источник ВСЕХ временных масок этого элемента.
	 * Снимается один раз в точке входа обработки, см. `Utils/timeStamp.ts`.
	 */
	stampedAt?: number;
	/** Смещение опорного пояса от UTC в момент `stampedAt`, минуты на восток. */
	tzOffsetMin?: number;
	/** IANA-имя опорного пояса; `''`/отсутствует — пояс машины. */
	tz?: string;
	loopIndex?: number; // выставляется в executeLoop на каждую итерацию (через spread, чтобы не мутировать родительский ctx).
}

export type ReplacerArgs = {
	description?: Partial<Description>;
	file?: string;
};

export interface MaskDef {
	/** ключ без ведущего `$` (токен = `$` + key). Для спец-масок — просто метка. */
	key: string;
	/** человекочитаемое описание (RU) — для тултипа и ui.md. */
	desc: string;
	/** короткая подпись в пару слов — справа в пункте выпадашки (полное `desc` — по наведению). */
	short?: string;
	/**
	 * резолвер для основного прохода подстановки.
	 * НЕ указывать для спец-масок (напр. `$random`), у которых своя логика в formatNameByPattern.
	 */
	resolve?: (args: ReplacerArgs) => unknown;
	/** токены для АВТОКОМПЛИТА (то, что реально вставляется); по умолчанию `['$' + key]`. */
	tokens?: string[];
	/** токены для доков/тултипа (человекочитаемая форма); по умолчанию = `tokens`. */
	docTokens?: string[];
	/**
	 * показывать в статичном глобальном списке (TabPaths/TabMain, `filePathNamePattern`).
	 * По умолчанию true. `loopIndex` — false (значим только внутри Loop-ноды).
	 */
	globalList?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// ЕДИНЫЙ СПИСОК МАСОК. Добавляешь запись здесь — обновляется всё (см. шапку файла).
// ─────────────────────────────────────────────────────────────────────────────
export const MASKS: MaskDef[] = [
	{
		key: 'clearName',
		desc: 'Чистое имя найденного элемента в папке IN (без эмодзи, скобок и кавычек)',
		short: 'чистое имя элемента',
		resolve: ({ description }) => description?.clearName?.trim() ?? nanoid(10),
	},
	{
		key: 'findTime',
		desc: 'Время обнаружения элемента в папке IN',
		short: 'время обнаружения',
		resolve: ({ description }) => description?.findTime ?? formatStamp(FIND_TIME_PATTERN, stampFrom(description)),
	},
	{
		key: 'curItemName',
		desc: 'Текущее имя элемента как есть (с эмодзи, без расширения)',
		short: 'имя элемента как есть',
		resolve: ({ description }) => {
			const cur = description?.curItem;
			if (!cur) return nanoid(10);
			// У папки точка — часть имени (`news 09.28-07.22`), а не расширение.
			return description?.isFolder ? path.basename(cur) : path.basename(cur, path.extname(cur));
		},
	},
	{
		key: 'id',
		desc: 'Уникальный id элемента, если он есть в имени',
		short: 'id элемента',
		resolve: ({ description }) => description?.id ?? nanoid(10),
	},
	{
		key: 'projectName',
		desc: 'Название папки проекта (папка, в которой лежит папка IN)',
		short: 'название проекта',
		resolve: ({ description }) => description?.projectName ?? 'default',
	},
	{
		key: 'projectPathGD',
		desc: 'Полный путь до папки проекта на Google Drive',
		short: 'путь до проекта',
		resolve: ({ description }) => description?.projectPathGD ?? '',
	},
	{
		key: 'mainFolderName',
		desc: 'Название главной папки (верхний уровень)',
		short: 'название главной папки',
		resolve: ({ description }) => description?.mainFolderName ?? '',
	},
	{
		key: 'mainFolderPath',
		desc: 'Полный путь до главной папки',
		short: 'путь до главной папки',
		resolve: ({ description }) => description?.mainFolderPath ?? '',
	},
	{
		key: 'index',
		desc: 'Порядковый индекс элемента, если файлов несколько',
		short: 'номер файла',
		resolve: ({ description, file }) =>
			file && description?.finalFile ? description.finalFile.indexOf(file) + 1 : 1,
	},
	{
		key: 'loopIndex',
		desc: 'Номер текущей итерации ближайшего Loop (1-based); доступен только внутри Loop-ноды',
		short: 'номер итерации Loop',
		resolve: ({ description }) => description?.loopIndex ?? '',
		globalList: false,
	},
	{
		key: 'fileName',
		desc: 'Имя текущего файла без расширения как есть',
		short: 'имя файла как есть',
		resolve: ({ file }) => (file ? path.basename(file, path.extname(file)) : nanoid(10)),
	},
	{
		key: 'clearFileName',
		desc: 'Чистое имя файла без расширения, скобок и эмодзи',
		short: 'чистое имя файла',
		resolve: ({ file }) => (file ? getIDandNameFile(path.basename(file)).clearName : nanoid(10)),
	},
	{
		key: 'curMonthStr',
		desc: 'Текущий месяц строкой (January, February, ...)',
		short: 'месяц словом',
		resolve: ({ description }) => stampPartsOf(stampFrom(description)).monthStr,
	},
	{
		key: 'localFolder',
		desc: 'Рабочая локальная папка (из настроек)',
		short: 'локальная рабочая папка',
		resolve: ({ description }) => description?.localFolder ?? '',
	},
	// Все шесть — из ОДНОЙ метки прогона, а не из `new Date()` на каждое обращение:
	// иначе имя папки и имя файла одного элемента расходятся на границе минуты, а
	// две машины в разных поясах печатают разные цифры для одного момента.
	// Пояс задаётся настройкой `time.zone`, см. `Utils/timeStamp.ts`.
	{ key: 'YYYY', desc: 'Год (4 цифры)', short: 'год', resolve: ({ description }) => stampPartsOf(stampFrom(description)).YYYY },
	{ key: 'YY', desc: 'Год, последние 2 цифры', short: 'год, 26', resolve: ({ description }) => stampPartsOf(stampFrom(description)).YY },
	{ key: 'MM', desc: 'Месяц (2 цифры)', short: 'месяц, 01', resolve: ({ description }) => stampPartsOf(stampFrom(description)).MM },
	{ key: 'DD', desc: 'День (2 цифры)', short: 'день, 01', resolve: ({ description }) => stampPartsOf(stampFrom(description)).DD },
	{ key: 'HH', desc: 'Часы (2 цифры)', short: 'часы, 00', resolve: ({ description }) => stampPartsOf(stampFrom(description)).HH },
	{ key: 'mm', desc: 'Минуты (2 цифры)', short: 'минуты, 00', resolve: ({ description }) => stampPartsOf(stampFrom(description)).mm },
	{ key: 'ss', desc: 'Секунды (2 цифры)', short: 'секунды, 00', resolve: ({ description }) => stampPartsOf(stampFrom(description)).ss },
	{
		key: 'random',
		desc: 'Случайная строка: `$random()` = 10 символов, `$random(N)` = N символов',
		short: 'случайные символы',
		// В автокомплит вставляется НЕЗАКРЫТЫМ ('$random('), чтобы сразу дописать число и скобку.
		tokens: ['$random('],
		docTokens: ['$random()', '$random(N)'],
		// resolve НЕ указан: $random обрабатывается отдельным regex-проходом в formatNameByPattern.
	},
];

/** Токены маски для автокомплита (учитывает `tokens`-override). */
const tokensOf = (m: MaskDef): string[] => m.tokens ?? [`$${m.key}`];

/** Токены маски для доков/тултипа — читаемая форма (docTokens ?? tokens). */
export const docTokensOf = (m: MaskDef): string[] => m.docTokens ?? tokensOf(m);

/** Резолверы для основного прохода подстановки (только маски с `resolve`). */
export const RESOLVERS: Record<string, (args: ReplacerArgs) => unknown> = Object.fromEntries(
	MASKS.filter((m) => m.resolve).map((m) => [m.key, m.resolve!]),
);

/** Все токены для автокомплита. */
export const MASK_TOKENS: string[] = MASKS.flatMap(tokensOf);

/** Токены для статичного глобального списка (TabPaths/TabMain) — без loopIndex и т.п. */
export const GLOBAL_MASK_TOKENS: string[] = MASKS.filter((m) => m.globalList !== false).flatMap(tokensOf);

/**
 * Токены для автокомплита в свойствах pathPattern/filePattern нод.
 * `$loopIndex` показываем только внутри Loop; `$random` — как триггер `$random(`.
 */
export function pathPatternTokens(insideLoop: boolean): string[] {
	return MASKS.filter((m) => m.key !== 'loopIndex' || insideLoop).flatMap(tokensOf);
}

export type MaskHint = { short: string; full: string };

/** Токен автокомплита → пояснение маски (для выпадающих списков). */
const MASK_HINT_BY_TOKEN: Map<string, MaskHint> = new Map(
	MASKS.flatMap((m) => {
		const full = m.desc.replace(/`/g, '');
		return tokensOf(m).map((t) => [t, { short: m.short ?? full, full }] as [string, MaskHint]);
	}),
);

/** Пояснение маски по токену (`$YYYY` → короткое + полное), либо undefined, если это не маска. */
export function maskHintOf(token: string): MaskHint | undefined {
	return MASK_HINT_BY_TOKEN.get(token);
}

/** HTML-тултип со всеми масками (дефолт для autocomplete-свойств в PluginBuilder). */
export function buildMasksTooltipHtml(): string {
	const rows = MASKS.map((m) => {
		const tok = docTokensOf(m).join(' / ');
		// desc может содержать `код` в обратных кавычках — оставляем как есть, тултип рендерится как HTML.
		return `<div><font color="#ffff00">${tok}</font> — ${m.desc}</div>`;
	}).join('');
	return `Папка для сохранения. Указывается в виде маски. Все маски начинаются с $.<br>${rows}`;
}
