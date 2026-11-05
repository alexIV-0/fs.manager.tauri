// ── Метка времени прогона ────────────────────────────────────────────────────
//
// Один момент и один пояс на весь виток обработки — источник для всех временных
// масок (`$YYYY/$YY/$MM/$DD/$HH/$mm/$ss`, `$curMonthStr`, `$findTime`).
//
// ── Зачем
// Раньше каждая временная маска звала `new Date()` В МОМЕНТ СВОЕГО ОБРАЩЕНИЯ и
// печатала локальное время ТОЙ машины, что исполняет шаг. Два следствия, и оба
// вылезают ровно тогда, когда машин становится больше одной:
//
//   1. Пояс. Воркер в другом часовом поясе кладёт результат той же партии в
//      папку `17.08-09.42` вместо `17.08-20.42`. По именам уже не видно, что это
//      один прогон, а «когда обработали» читается неверно.
//   2. Момент. Внутри одного элемента маска раскрывается многократно (имя папки,
//      имя файла, аргументы шага), а рендер AE идёт сорок минут. На границе
//      минуты или часа `$HH.$mm` в имени папки и в имени файла разъезжались.
//
// Лечится одинаково: момент снимается ОДИН РАЗ на элемент (`stampedAt`), а
// печатается он в ОДНОМ опорном поясе (настройка `time.zone`), не в поясе
// исполнителя.
//
// ── Почему в description едет смещение, а не имя пояса
// `tzOffsetMin` — смещение опорного пояса от UTC ИМЕННО В ЭТОТ МОМЕНТ. Считается
// здесь, где есть `Intl` с базой поясов, и дальше едет числом. Так вторая сторона
// (Rust `apply_vars`) печатает те же цифры простым сложением, без своей копии базы
// поясов и без второго набора правил перехода на летнее время. Имя пояса едет
// рядом справочно — для логов и для случая, когда смещение не пришло.
//
// ── Почему модуль чистый
// Ни сторов, ни IPC, ни React. Плагины бандлятся esbuild'ом отдельно и получают
// СВОЮ копию каждого импорта — модульная переменная, выставленная приложением, в
// той копии осталась бы пустой. Поэтому до плагина значения доезжают внутри
// `description`, а `setReferenceTz` обслуживает только realm самого приложения.

/** Формат метки прогона, принятый в программе: `17.08-20.42` — день.месяц-часы.минуты. */
export const FIND_TIME_PATTERN = '$DD.$MM-$HH.$mm';

const MONTHS = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December',
];

export interface RunStamp {
	/** Момент прогона, epoch ms (UTC). */
	stampedAt: number;
	/** Смещение опорного пояса от UTC в этот момент, минуты на восток (МСК = 180). */
	tzOffsetMin: number;
	/** IANA-имя опорного пояса; `''` — пояс машины (поведение до появления настройки). */
	tz: string;
}

export interface StampParts {
	YYYY: string;
	YY: string;
	MM: string;
	DD: string;
	HH: string;
	mm: string;
	ss: string;
	monthStr: string;
}

/** Поля `description`, из которых восстанавливается метка. */
export interface StampFields {
	stampedAt?: number;
	tzOffsetMin?: number;
	tz?: string;
}

// ── Опорный пояс ─────────────────────────────────────────────────────────────

let referenceTz = '';

/**
 * Выставить опорный пояс для этого realm'а. Зовётся из стора настроек при загрузке
 * и после каждого патча; всё остальное только читает.
 *
 * Непонятное имя пояса не принимаем: молча печатать время машины под видом
 * студийного хуже, чем шумнуть в консоль и остаться на прежнем поведении.
 */
export function setReferenceTz(zone: string | null | undefined): void {
	const next = (zone ?? '').trim();
	if (next && !isValidTimeZone(next)) {
		console.warn('[timeStamp] неизвестный часовой пояс, остаёмся на поясе машины:', next);
		referenceTz = '';
		return;
	}
	referenceTz = next;
}

export function getReferenceTz(): string {
	return referenceTz;
}

export function isValidTimeZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

// ── Смещение пояса ───────────────────────────────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat | null {
	const cached = formatters.get(zone);
	if (cached) return cached;
	try {
		const f = new Intl.DateTimeFormat('en-US', {
			timeZone: zone,
			hourCycle: 'h23',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
		});
		formatters.set(zone, f);
		return f;
	} catch {
		console.warn('[timeStamp] неизвестный часовой пояс:', zone);
		return null;
	}
}

/**
 * Смещение пояса `zone` от UTC в момент `at`, минуты на восток.
 *
 * Считается для КОНКРЕТНОГО момента, а не для пояса вообще — иначе переход на
 * летнее время (`Europe/Berlin` и подобные) давал бы час мимо полгода в году.
 * Пустой `zone` — пояс машины, то есть прежнее поведение.
 */
export function tzOffsetMinutesAt(at: number, zone: string): number {
	if (!zone) return -new Date(at).getTimezoneOffset();

	const f = formatterFor(zone);
	if (!f) return -new Date(at).getTimezoneOffset();

	const parts: Record<string, number> = {};
	for (const p of f.formatToParts(new Date(at))) {
		if (p.type !== 'literal') parts[p.type] = Number(p.value);
	}
	const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
	// Миллисекунды в `asUtc` не попадают (у формата нет такого поля) — срезаем их и
	// у исходного момента, иначе смещение уезжало бы на доли минуты при округлении.
	return Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60000);
}

// ── Снятие и разбор метки ────────────────────────────────────────────────────

/** Снять метку прогона. Зовётся ОДИН раз на элемент — в точке входа обработки. */
export function makeRunStamp(at: number = Date.now(), zone: string = referenceTz): RunStamp {
	return { stampedAt: at, tzOffsetMin: tzOffsetMinutesAt(at, zone), tz: zone };
}

/**
 * Метка из `description`. Нет `stampedAt` — снимаем новую: через `formatNameByPattern`
 * проходят и строки без описания (сам вызов, который метку и снимает; вызовы из UI).
 */
export function stampFrom(description?: StampFields | null): RunStamp {
	const at = description?.stampedAt;
	if (typeof at === 'number' && Number.isFinite(at)) {
		const tz = description?.tz ?? referenceTz;
		const offset = description?.tzOffsetMin;
		return {
			stampedAt: at,
			tzOffsetMin: typeof offset === 'number' && Number.isFinite(offset) ? offset : tzOffsetMinutesAt(at, tz),
			tz,
		};
	}
	return makeRunStamp();
}

/** Разложить метку на составляющие. Единственное место, где момент превращается в цифры. */
export function stampPartsOf(stamp: RunStamp): StampParts {
	// Сдвигаем момент на смещение и читаем UTC-геттерами: так цифры гарантированно
	// соответствуют тому самому `tzOffsetMin`, который уехал в description и в Rust.
	const shifted = new Date(stamp.stampedAt + stamp.tzOffsetMin * 60_000);
	const p2 = (n: number) => String(n).padStart(2, '0');
	return {
		YYYY: String(shifted.getUTCFullYear()),
		YY: String(shifted.getUTCFullYear()).slice(-2),
		MM: p2(shifted.getUTCMonth() + 1),
		DD: p2(shifted.getUTCDate()),
		HH: p2(shifted.getUTCHours()),
		mm: p2(shifted.getUTCMinutes()),
		ss: p2(shifted.getUTCSeconds()),
		monthStr: MONTHS[shifted.getUTCMonth()],
	};
}

/** Подставить `$YYYY/$YY/$MM/$DD/$HH/$mm/$ss` из метки. Регистр значим: `$MM` — месяц, `$mm` — минуты. */
export function formatStamp(pattern: string, stamp: RunStamp): string {
	const parts = stampPartsOf(stamp);
	return pattern.replace(
		/\$(YYYY|YY|MM|DD|HH|mm|ss)/g,
		(match, key: keyof StampParts) => parts[key] ?? match,
	);
}

/** Метка + производные, которые нужны точкам входа обработки. */
export interface RunStampInfo extends RunStamp {
	/** Год из метки — уезжает в запись БД (`description.year`). */
	year: string;
	/** Метка прогона строкой — компонент имени папки (`description.findTime`). */
	findTime: string;
}

/**
 * Снять метку и сразу разложить на то, что кладут в `description` точки входа
 * обработки: сам момент, смещение пояса, год и `findTime`.
 */
export function makeRunStampInfo(at?: number): RunStampInfo {
	const stamp = makeRunStamp(at);
	const parts = stampPartsOf(stamp);
	return { ...stamp, year: parts.YYYY, findTime: formatStamp(FIND_TIME_PATTERN, stamp) };
}
