import { nanoid } from 'nanoid';

import { MASKS } from './masks';
import type { Description, MaskDef, ReplacerArgs } from './masks';

// Ре-экспорт типов: плагины и createPathForFileByPattern импортируют Description отсюда.
export type { Description, ReplacerArgs };

interface FormatNameOptions {
	string: string;
	description?: Partial<Description>;
	file?: string;
	/**
	 * Бросать на нераскрытом токене вместо предупреждения.
	 *
	 * Включается там, где строка становится ПУТЁМ (`createPathForFileByPattern`):
	 * там нераскрытый токен превращается в настоящую папку с именем `$footage`.
	 * Для остальных строк (имена, аргументы) остаётся предупреждение — через эту
	 * функцию проходят и строки, пришедшие от плагинов и из имён файлов.
	 */
	strict?: boolean;
}

/**
 * Что делать с незнакомой маской во входной строке: `keep` — оставить текстом и предупредить в
 * консоль (как программа без `strict`), `empty` — убрать, `error` — бросить (как `strict`).
 */
export type UnknownMode = 'keep' | 'empty' | 'error';

export interface ApplyMasksOptions {
	/** То же, что `unknown: 'error'`; важнее `unknown`. */
	strict?: boolean;
	unknown?: UnknownMode;
	/** Алиасы машины (`$footage` → путь): первым проходом, значение может само содержать маски. */
	aliases?: Record<string, string>;
	/** Длина `$random` / `$random()` без числа; по умолчанию 10. */
	randomDefault?: number;
}

// Токен вида `$name`. Набор символов тот же, по которому фильтруются имена алиасов
// (`readMachineLocals`) и строятся ключи RESOLVERS.
const TOKEN_RE = /\$([A-Za-z0-9_]+)/g;

// `$random` живёт отдельным проходом и резолвера у него нет — иначе он выглядел бы
// незнакомым токеном.
const RANDOM_KEY = 'random';

/** Ключи масок с резолвером и спец-масок (`$random`), которые есть в списке. */
function knownKeysOf<A>(defs: readonly MaskDef<A>[], aliases?: Record<string, string>): string[] {
	return [
		...defs.filter((m) => m.resolve).map((m) => m.key),
		...defs.filter((m) => m.key === RANDOM_KEY && !m.resolve).map((m) => m.key),
		...Object.keys(aliases ?? {}),
	];
}

/**
 * Токены `$name`, которые в этой строке подставить НЕЧЕМ — по переданному списку масок.
 *
 * Зачем: незнакомый токен доезжает до файловой системы буквально. Оба прохода
 * подстановки строят regex из ИЗВЕСТНЫХ ключей, поэтому `$footage` на машине, где
 * такого алиаса нет, просто остаётся в строке — и дальше создаётся папка с именем
 * `$footage`, куда молча уезжает результат витка. Особенно легко получить на воркере:
 * имя алиаса зашито в граф, а значение живёт в настройках каждой машины отдельно.
 *
 * Проверяется ВХОДНАЯ строка, а не результат: в результате уже стоят подставленные
 * значения, и файл с именем `promo$bc` выглядел бы как нераскрытый токен.
 *
 * Совпадение по ПРЕФИКСУ — так работает сама подстановка: альтернация с длинными
 * ключами впереди берёт `$YYYY` из `$YYYYMM` и оставляет `MM` текстом. Значит токен,
 * начинающийся с известного ключа, раскроется хотя бы частично и ошибкой не является.
 */
export function findUnknownTokensIn<A>(string: string, defs: readonly MaskDef<A>[], aliases?: Record<string, string>): string[] {
	const known = knownKeysOf(defs, aliases);
	const unknown = new Set<string>();
	for (const match of string.matchAll(TOKEN_RE)) {
		const key = match[1];
		if (known.some((k) => key.startsWith(k))) continue;
		unknown.add(key);
	}
	return [...unknown];
}

/** То же по реестру программы (`MASKS`) — для существующих читателей. */
export function findUnknownTokens(string: string, aliases?: Record<string, string>): string[] {
	return findUnknownTokensIn(string, MASKS, aliases);
}

/**
 * Подстановка масок из переданного списка (общие маски реестра и свои у вызывающего, например
 * у сайта). Алгоритм — один для всех: проверка нераскрытых до подстановки → алиасы машины (длинные
 * раньше) → `$random(N)` (если `random` в списке) → маски списка (длинные ключи раньше, совпадение
 * по префиксу). Резолвер, который бросил, даёт пустую строку.
 */
export function applyMasks<A extends ReplacerArgs>(string: string, defs: readonly MaskDef<A>[], args: A, options: ApplyMasksOptions = {}): string {
	const mode: UnknownMode = options.strict ? 'error' : (options.unknown ?? 'keep');
	const aliases = options.aliases;

	// Проверяем ДО подстановки: после неё в строке стоят значения, а не токены.
	const unknown = findUnknownTokensIn(string, defs, aliases);
	let result = string;
	if (unknown.length > 0) {
		const list = unknown.map((k) => `$${k}`).join(', ');
		const where = `нераскрытые маски ${list} в "${string}"`;
		if (mode === 'error') {
			throw new Error(
				`[formatNameByPattern] ${where}. ` +
				`Так путь превратился бы в папку с этим именем. Если это алиас — определи его ` +
				`в настройках путей НА ЭТОЙ машине (Settings → Paths), иначе убери токен из шаблона.`,
			);
		}
		if (mode === 'keep') console.warn(`[formatNameByPattern] ${where}`);
		else {
			const known = knownKeysOf(defs, aliases);
			result = result.replace(TOKEN_RE, (token, key: string) => (known.some((k) => key.startsWith(k)) ? token : ''));
		}
	}

	// Пользовательские алиасы из pathPattern_store (например, $footage → /path/to/footage).
	// Делается ПЕРВЫМ проходом, чтобы значение алиаса могло само содержать встроенные
	// $-токены ($localFolder, $projectName и т.п.) — они раскроются на основном проходе ниже.
	if (aliases) {
		const aliasNames = Object.keys(aliases).filter((n) => /^[A-Za-z0-9_]+$/.test(n));
		if (aliasNames.length > 0) {
			// длинные имена первыми, иначе $foo съест начало $foobar в regex-альтернации
			aliasNames.sort((a, b) => b.length - a.length);
			const aliasPattern = new RegExp(`\\$(${aliasNames.map(escapeRegExp).join('|')})`, 'g');
			result = result.replace(aliasPattern, (_, key: string) => aliases[key] ?? '');
		}
	}

	// Обрабатываем random(): $random / $random() → `randomDefault` символов, $random(N) → N символов.
	// \d* (а не \d+) — чтобы пустые скобки $random() тоже поглощались, а не оставляли "()".
	if (defs.some((m) => m.key === RANDOM_KEY)) {
		const randomDefault = options.randomDefault ?? 10;
		const randomRegex = /\$random(?:\((\d*)\))?/g;
		result = result.replace(randomRegex, (_, lenStr) => {
			const length = lenStr ? parseInt(lenStr, 10) : randomDefault;
			return nanoid(length);
		});
	}

	// Обрабатываем остальные ключи списка. Длинные ключи первыми, чтобы короткий не съел начало
	// длинного в альтернации. Ключ встретился дважды — берётся первый (своя маска вызывающего
	// перекрывает общую, только если стоит раньше в списке).
	const resolvers = new Map<string, (args: A) => unknown>();
	for (const m of defs) if (m.resolve && !resolvers.has(m.key)) resolvers.set(m.key, m.resolve);
	const keys = [...resolvers.keys()].sort((a, b) => b.length - a.length);
	if (keys.length === 0) return result;
	const keysPattern = new RegExp(`\\$(${keys.map(escapeRegExp).join('|')})`, 'g');

	result = result.replace(keysPattern, (_, key: string) => {
		const replacer = resolvers.get(key);
		if (!replacer) return '';
		try {
			return String(replacer(args) ?? '');
		} catch {
			return '';
		}
	});

	return result;
}

/** Подстановка по реестру программы (`MASKS`) с алиасами машины из `description.pathAliases`. */
export function formatNameByPattern({ string, description = {}, file, strict }: FormatNameOptions): string {
	return applyMasks(string, MASKS, { description, file }, { strict, aliases: description?.pathAliases });
}

function escapeRegExp(string: string): string {
	return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
