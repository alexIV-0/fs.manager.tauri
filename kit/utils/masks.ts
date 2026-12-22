import { nanoid } from 'nanoid';

import { basename, extname } from './path';
import { getIDandNameFile } from './fileName';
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
 *   • копия на сайте → `innovation-hub/lib/kit/utils/` (побайтно, вместе с formatNameByPattern.ts,
 *     timeStamp.ts, fileName.ts, path.ts; расхождение ловит `npm run plugins:check` сайта)
 *
 * Подписи — на двух языках: `desc`/`short` — русские (программа), `en` — английские (сайт на
 * английском). Маска без `en` — ошибка `npm run masks:docs -- --check`.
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

export type MaskLang = 'ru' | 'en';

/**
 * Маска. `A` — контекст подстановки вызывающего: программа и плагины — `ReplacerArgs`, сайт —
 * свой тип, расширяющий `ReplacerArgs` (общие маски получают тот же объект).
 */
export interface MaskDef<A = ReplacerArgs> {
	/** ключ без ведущего `$` (токен = `$` + key). Для спец-масок — просто метка. */
	key: string;
	/** человекочитаемое описание (RU) — для тултипа и ui.md. */
	desc: string;
	/** короткая подпись в пару слов — справа в пункте выпадашки (полное `desc` — по наведению). */
	short?: string;
	/** Подписи на английском — для сайта на английском (программа показывает русские). */
	en: { desc: string; short: string };
	/**
	 * резолвер для основного прохода подстановки.
	 * НЕ указывать для спец-масок (напр. `$random`), у которых своя логика в formatNameByPattern.
	 */
	resolve?: (args: A) => unknown;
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
		en: { desc: 'Clean name of the found item in the IN folder (no emoji, brackets or quotes)', short: 'clean item name' },
		resolve: ({ description }) => description?.clearName?.trim() ?? nanoid(10),
	},
	{
		key: 'findTime',
		desc: 'Время обнаружения элемента в папке IN',
		short: 'время обнаружения',
		en: { desc: 'Time the item was found in the IN folder', short: 'found time' },
		resolve: ({ description }) => description?.findTime ?? formatStamp(FIND_TIME_PATTERN, stampFrom(description)),
	},
	{
		key: 'curItemName',
		desc: 'Текущее имя элемента как есть (с эмодзи, без расширения)',
		short: 'имя элемента как есть',
		en: { desc: 'Current item name as is (with emoji, without extension)', short: 'item name as is' },
		resolve: ({ description }) => {
			const cur = description?.curItem;
			if (!cur) return nanoid(10);
			// У папки точка — часть имени (`news 09.28-07.22`), а не расширение.
			return description?.isFolder ? basename(cur) : basename(cur, extname(cur));
		},
	},
	{
		key: 'id',
		desc: 'Уникальный id элемента, если он есть в имени',
		short: 'id элемента',
		en: { desc: 'Unique item id, if the name has one', short: 'item id' },
		resolve: ({ description }) => description?.id ?? nanoid(10),
	},
	{
		key: 'projectName',
		desc: 'Название папки проекта (папка, в которой лежит папка IN)',
		short: 'название проекта',
		en: { desc: 'Project folder name (the folder that holds the IN folder)', short: 'project name' },
		resolve: ({ description }) => description?.projectName ?? 'default',
	},
	{
		key: 'projectPathGD',
		desc: 'Полный путь до папки проекта на Google Drive',
		short: 'путь до проекта',
		en: { desc: 'Full path to the project folder on Google Drive', short: 'project path' },
		resolve: ({ description }) => description?.projectPathGD ?? '',
	},
	{
		key: 'mainFolderName',
		desc: 'Название главной папки (верхний уровень)',
		short: 'название главной папки',
		en: { desc: 'Main folder name (top level)', short: 'main folder name' },
		resolve: ({ description }) => description?.mainFolderName ?? '',
	},
	{
		key: 'mainFolderPath',
		desc: 'Полный путь до главной папки',
		short: 'путь до главной папки',
		en: { desc: 'Full path to the main folder', short: 'main folder path' },
		resolve: ({ description }) => description?.mainFolderPath ?? '',
	},
	{
		key: 'index',
		desc: 'Порядковый индекс элемента, если файлов несколько',
		short: 'номер файла',
		en: { desc: 'Item index when there are several files', short: 'file number' },
		resolve: ({ description, file }) =>
			file && description?.finalFile ? description.finalFile.indexOf(file) + 1 : 1,
	},
	{
		key: 'loopIndex',
		desc: 'Номер текущей итерации ближайшего Loop (1-based); доступен только внутри Loop-ноды',
		short: 'номер итерации Loop',
		en: { desc: 'Current iteration of the nearest Loop (from 1); only inside a Loop node', short: 'Loop iteration' },
		resolve: ({ description }) => description?.loopIndex ?? '',
		globalList: false,
	},
	{
		key: 'fileName',
		desc: 'Имя текущего файла без расширения как есть',
		short: 'имя файла как есть',
		en: { desc: 'Current file name without extension, as is', short: 'file name as is' },
		resolve: ({ file }) => (file ? basename(file, extname(file)) : nanoid(10)),
	},
	{
		key: 'clearFileName',
		desc: 'Чистое имя файла без расширения, скобок и эмодзи',
		short: 'чистое имя файла',
		en: { desc: 'Clean file name without extension, brackets or emoji', short: 'clean file name' },
		resolve: ({ file }) => (file ? getIDandNameFile(basename(file)).clearName : nanoid(10)),
	},
	{
		key: 'curMonthStr',
		desc: 'Текущий месяц строкой (January, February, ...)',
		short: 'месяц словом',
		en: { desc: 'Current month as a word (January, February, ...)', short: 'month name' },
		resolve: ({ description }) => stampPartsOf(stampFrom(description)).monthStr,
	},
	{
		key: 'localFolder',
		desc: 'Рабочая локальная папка (из настроек)',
		short: 'локальная рабочая папка',
		en: { desc: 'Local working folder (from settings)', short: 'local work folder' },
		resolve: ({ description }) => description?.localFolder ?? '',
	},
	// Все шесть — из ОДНОЙ метки прогона, а не из `new Date()` на каждое обращение:
	// иначе имя папки и имя файла одного элемента расходятся на границе минуты, а
	// две машины в разных поясах печатают разные цифры для одного момента.
	// Пояс задаётся настройкой `time.zone`, см. `Utils/timeStamp.ts`.
	{ key: 'YYYY', desc: 'Год (4 цифры)', short: 'год', en: { desc: 'Year (4 digits)', short: 'year' }, resolve: ({ description }) => stampPartsOf(stampFrom(description)).YYYY },
	{ key: 'YY', desc: 'Год, последние 2 цифры', short: 'год, 26', en: { desc: 'Year, last 2 digits', short: 'year, 26' }, resolve: ({ description }) => stampPartsOf(stampFrom(description)).YY },
	{ key: 'MM', desc: 'Месяц (2 цифры)', short: 'месяц, 01', en: { desc: 'Month (2 digits)', short: 'month, 01' }, resolve: ({ description }) => stampPartsOf(stampFrom(description)).MM },
	{ key: 'DD', desc: 'День (2 цифры)', short: 'день, 01', en: { desc: 'Day (2 digits)', short: 'day, 01' }, resolve: ({ description }) => stampPartsOf(stampFrom(description)).DD },
	{ key: 'HH', desc: 'Часы (2 цифры)', short: 'часы, 00', en: { desc: 'Hours (2 digits)', short: 'hours, 00' }, resolve: ({ description }) => stampPartsOf(stampFrom(description)).HH },
	{ key: 'mm', desc: 'Минуты (2 цифры)', short: 'минуты, 00', en: { desc: 'Minutes (2 digits)', short: 'minutes, 00' }, resolve: ({ description }) => stampPartsOf(stampFrom(description)).mm },
	{ key: 'ss', desc: 'Секунды (2 цифры)', short: 'секунды, 00', en: { desc: 'Seconds (2 digits)', short: 'seconds, 00' }, resolve: ({ description }) => stampPartsOf(stampFrom(description)).ss },
	{
		key: 'random',
		desc: 'Случайная строка: `$random()` = 10 символов, `$random(N)` = N символов',
		short: 'случайные символы',
		en: { desc: 'Random string: `$random()` = 10 characters, `$random(N)` = N characters', short: 'random characters' },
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

/** Подписи маски на языке: русские — `desc`/`short`, английские — `en`. */
export function maskLabelsOf(m: Pick<MaskDef<never>, 'desc' | 'short' | 'en'>, lang: MaskLang = 'ru'): MaskHint {
	// Без `en` (тип требует, но чужая копия или плагин могли не дописать) — русские: реестр должен
	// загрузиться, а о пропуске скажет `npm run masks:docs -- --check`.
	const en = lang === 'en' ? m.en : undefined;
	const full = (en?.desc ?? m.desc).replace(/`/g, '');
	return { short: (en ? en.short : m.short) ?? full, full };
}

/** Токен автокомплита → пояснение маски (для выпадающих списков), по языкам — один раз. */
const MASK_HINT_BY_TOKEN: Record<MaskLang, Map<string, MaskHint>> = {
	ru: new Map(MASKS.flatMap((m) => tokensOf(m).map((t) => [t, maskLabelsOf(m, 'ru')] as [string, MaskHint]))),
	en: new Map(MASKS.flatMap((m) => tokensOf(m).map((t) => [t, maskLabelsOf(m, 'en')] as [string, MaskHint]))),
};

/**
 * Пояснение маски по токену (`$YYYY` → короткое + полное), либо undefined, если это не маска.
 * Язык по умолчанию — русский: так подсказки показывает программа.
 */
export function maskHintOf(token: string, lang: MaskLang = 'ru'): MaskHint | undefined {
	return MASK_HINT_BY_TOKEN[lang].get(token);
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
