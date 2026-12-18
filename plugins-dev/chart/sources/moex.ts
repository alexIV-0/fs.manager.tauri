// Мосбиржа (MOEX ISS), задержка 15 минут без подписки. ВНИМАНИЕ: 2026-12-17 ISS с машины владельца
// не ответила (корпоративный VPN) — разбор написан по документированной форме ISS и проверен на
// ручных ответах (design, Open Questions). Список CETS (валюта, металлы) записан вживую 2026-12-17.
//   группы — режимы торгов: акции TQBR, облигации и ОФЗ TQOB + TQCB, валюта CETS, металлы (CETS:
//     золото, серебро, палладий, платина за рубль), фонды и паи — TQBR (+ TQTF про запас), индексы SNDX;
//   фонды и акции (задача 9.8, 2026-12-18): фонды переехали в TQBR (у TMOS режим TQTF `is_traded 0`,
//     TQTF пуст), поэтому их отличает тип бумаги — колонка SECTYPE списка (справочник ISS
//     `securitytypes.stock_type`): фонды — 9 (открытый ПИФ), A (интервальный), B (закрытый), J (биржевой
//     ПИФ, «… ETF»), E (ETF); остальное — акции (1 — обыкновенные, 2 — привилегированные, D — ГДР; типа
//     нет — тоже акция). TQTF остаётся вторым источником фондов: что там торгуется — в список; не
//     ответил — фонды только из TQBR. Свечи фондов — без режима (основной режим бумаги), как у облигаций;
//   инструменты — /iss/engines/<e>/markets/<m>/boards/<b>/securities.json, ответ — columns + data;
//     название — SHORTNAME (у валюты и металлов — пара по-человечески, см. «Валюта CETS» ниже);
//     шаг цены — DECIMALS (знаков, как показывает биржа), нет — MINSTEP;
//     только нужные колонки (`securities.columns`, `marketdata.columns`): облигации TQCB — 0,5 МБ
//     вместо 1,9 МБ; незнакомую колонку ISS молча пропускает (проверено 2026-12-18);
//   активность (задача 9.7) — блок marketdata в том же запросе (`iss.only=securities,marketdata`):
//     NUMTRADES — сделок сегодня (0 — не было; у индексов колонки нет — не известно), VALTODAY_RUR,
//     нет — VALTODAY — оборот сегодня в рублях (у валюты CETS пуст — только сделки), SYSTIME — когда
//     снято, по Москве; данные с задержкой 15 минут. Металлам (список без сети) — один запрос
//     marketdata CETS по четырём кодам, через кеш на 5 минут. Проверено вживую 2026-12-18;
//   история — …/securities/<SECID>/candles.json?interval&from&till&start=<смещение>, по 500 строк;
//     время в ответе — московское (UTC+3) строкой; `from`/`till` — даты по Москве;
//   потока нет — опрос раз в 30 с.
// У облигаций два режима, а инструмент держит только SECID, поэтому их свечи — без режима
// (`…/markets/bonds/securities/<SECID>/candles.json`, основной режим бумаги).
//
// Валюта CETS (2026-12-17, вторая проверка владельцем): в режиме CETS, кроме курса, торгуются свопы
// и особые расчёты — владелец выбрал `JPY_TODTOM` (своп «сегодня → завтра»), а это не курс. Тип
// бумаги ISS у свопа тот же (`currency`, группа `currency_selt`), различие — только в коде и
// названии, поэтому правило — по ним. Остаётся только курс с расчётами сегодня или завтра:
//   SHORTNAME ровно `<БАЗА><КОТИРОВКА>_TOD` или `_TOM` (USDRUB_TOM, CNYRUB_TOD, EURUSD_TOM) и в
//   SECNAME/LATNAME нет «СВОП»/«SWAP».
// Отброшены: свопы (`JPY_TODTOM`, `CNY_TOMSPT`, `USD_TOM1W`…, `EURUSDTDTM`, `USD_TMSSTS`), расчёты
// T+2 (`_SPT`), особые режимы того же курса (`_TMS`, `_STS`), поставочные фьючерсы (`_LTV`, SECID
// `…_FWD`). Металлы (GLD, SLV, PLD, PLT) — своя группа. Название — пара из кода и список валют
// `CURRENCIES` («Японская иена / рубль», TOD — «… (сегодня)»); валюты нет в списке — её код
// («XXX / рубль»: код ISS всё равно понятнее, чем SECNAME «XXX/RUB_TOM - XXX/РУБ»). Без сети
// (`nameOf`) — пара из SECID, в том числе старого вида (`USD000UTSTOM`); не делится — сам код.
// Много пар CETS ISS отдаёт без сделок (2026-12-17 за месяц свечи были у CNY, USD, KZT, BYN, TRY,
// AMD, KGS, UZS и металлов TOM): такие в списке остаются — список торгов, а не наш выбор.

import type { LayerEnv } from '../../../kit/plugin/contract';
import { inOrder } from '../intervals';
import { ChartSourceError, candleOf, getJson } from '../net';
import type { Candle, ChartGroup, ChartInstrumentInfo } from '../types';
import { type ActivityMap, activityOf, attachActivity, cachedActivity, countOf, withActivity } from './activity';
import { codeOf, isRecord, sortInstruments, tickOf, withTick } from './common';
import type { ChartSource } from './types';

const REF = { id: 'moex', title: { ru: 'Мосбиржа', en: 'Moscow Exchange' } };
const ISS = 'https://iss.moex.com/iss';
const MSK_MS = 3 * 3_600_000;

/**
 * Режим торгов группы. `only` — какие бумаги режима брать по типу (SECTYPE): фонды или всё, кроме
 * фондов; нет — все. `fallback` — запасной режим: не ответил — группа без него, а не ошибка.
 */
type Board = { engine: string; market: string; board: string; only?: 'funds' | 'shares'; fallback?: boolean };

/** Типы бумаг ISS (SECTYPE), которые — фонды: паи ПИФов (9, A, B, J) и ETF (E). */
const FUND_TYPES = new Set(['9', 'A', 'B', 'J', 'E']);

function boardTakes(b: Board, row: Record<string, unknown>): boolean {
	if (!b.only) return true;
	const fund = typeof row.SECTYPE === 'string' && FUND_TYPES.has(row.SECTYPE.trim());
	return b.only === 'funds' ? fund : !fund;
}
type MoexGroup = ChartGroup & { boards: Board[]; candlesBoard: boolean; fixed?: ChartInstrumentInfo[]; spot?: boolean };

type Name = { ru: string; en: string };

/** Валюты CETS по-человечески. Котировка в паре — с маленькой буквы по-русски («… / рубль»). */
const CURRENCIES: Readonly<Record<string, Name>> = {
	RUB: { ru: 'Рубль', en: 'ruble' },
	USD: { ru: 'Доллар США', en: 'US dollar' },
	EUR: { ru: 'Евро', en: 'Euro' },
	CNY: { ru: 'Китайский юань', en: 'Chinese yuan' },
	JPY: { ru: 'Японская иена', en: 'Japanese yen' },
	GBP: { ru: 'Фунт стерлингов', en: 'Pound sterling' },
	CHF: { ru: 'Швейцарский франк', en: 'Swiss franc' },
	HKD: { ru: 'Гонконгский доллар', en: 'Hong Kong dollar' },
	TRY: { ru: 'Турецкая лира', en: 'Turkish lira' },
	KZT: { ru: 'Казахстанский тенге', en: 'Kazakhstani tenge' },
	BYN: { ru: 'Белорусский рубль', en: 'Belarusian ruble' },
	AMD: { ru: 'Армянский драм', en: 'Armenian dram' },
	AED: { ru: 'Дирхам ОАЭ', en: 'UAE dirham' },
	AZN: { ru: 'Азербайджанский манат', en: 'Azerbaijani manat' },
	KGS: { ru: 'Киргизский сом', en: 'Kyrgyz som' },
	TJS: { ru: 'Таджикский сомони', en: 'Tajikistani somoni' },
	UZS: { ru: 'Узбекский сум', en: 'Uzbekistani som' },
	ZAR: { ru: 'Южноафриканский рэнд', en: 'South African rand' },
	UAH: { ru: 'Украинская гривна', en: 'Ukrainian hryvnia' },
	INR: { ru: 'Индийская рупия', en: 'Indian rupee' },
	GLD: { ru: 'Золото', en: 'Gold' },
	SLV: { ru: 'Серебро', en: 'Silver' },
	PLD: { ru: 'Палладий', en: 'Palladium' },
	PLT: { ru: 'Платина', en: 'Platinum' },
};
const METALS = new Set(['GLD', 'SLV', 'PLD', 'PLT']);

/** Курс CETS: база, котировка и расчёты (TOD — сегодня, TOM — завтра). */
type SpotPair = { base: string; quote: string; settle: 'TOD' | 'TOM' };

/** Код SHORTNAME курса: ровно `<БАЗА><КОТИРОВКА>_TOD|_TOM`, остальное (свопы, T+2, фьючерсы) — не курс. */
const SPOT_SHORTNAME = /^([A-Z]{3})([A-Z]{3})_(TOD|TOM)$/;
/**
 * SECID курса без сети (`nameOf`): у части пар SECID старого вида — `USD000UTSTOM`, `USD000000TOD`,
 * `EUR_RUB__TOM`, `CNY000000TOD`, `EURUSD000TOD`; котировки нет — рубль.
 */
const SPOT_SECID = /^([A-Z]{3})_?([A-Z]{3})?[_0]*(?:UTS)?(TOD|TOM)$/;

function spotOfShortName(shortName: unknown): SpotPair | null {
	const m = typeof shortName === 'string' ? SPOT_SHORTNAME.exec(shortName) : null;
	return m ? { base: m[1], quote: m[2], settle: m[3] as SpotPair['settle'] } : null;
}

function spotOfSecid(secid: string): SpotPair | null {
	const m = SPOT_SECID.exec(secid);
	// «USD_TODTOM» не курс: «котировкой» тут оказался бы TOD.
	if (!m || m[2] === 'TOD' || m[2] === 'TOM') return null;
	return { base: m[1], quote: m[2] ?? 'RUB', settle: m[3] as SpotPair['settle'] };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** «Японская иена / рубль», TOD — «… (сегодня)»; валюты нет в списке — её код. */
function pairName(pair: SpotPair, lang: 'ru' | 'en'): string {
	const base = CURRENCIES[pair.base]?.[lang] ?? pair.base;
	const quoteName = CURRENCIES[pair.quote]?.[lang];
	const quote = quoteName ? (lang === 'ru' ? lowerFirst(quoteName) : quoteName) : pair.quote;
	return `${base} / ${quote}${pair.settle === 'TOD' ? (lang === 'ru' ? ' (сегодня)' : ' (today)') : ''}`;
}

/** Своп по названию ISS (страховка к правилу по коду). */
function isSwap(row: Record<string, unknown>): boolean {
	return [row.SECNAME, row.LATNAME].some((x) => typeof x === 'string' && /СВОП|SWAP/i.test(x));
}

/** Порядок курсов: к рублю — первыми, по названию базы (валюты без названия — в конце); внутри пары TOM раньше TOD. */
function spotOrder(a: { pair: SpotPair }, b: { pair: SpotPair }): number {
	const rank = (p: SpotPair) => (p.quote === 'RUB' ? 0 : 2) + (CURRENCIES[p.base] && CURRENCIES[p.quote] ? 0 : 1);
	if (rank(a.pair) !== rank(b.pair)) return rank(a.pair) - rank(b.pair);
	// Сравнение строк без `Intl` (как числа и даты слоя): в названиях нет «Ё», порядок кодов — алфавитный.
	const ka = pairName({ ...a.pair, settle: 'TOM' }, 'ru');
	const kb = pairName({ ...b.pair, settle: 'TOM' }, 'ru');
	if (ka !== kb) return ka < kb ? -1 : 1;
	return a.pair.settle === b.pair.settle ? 0 : a.pair.settle === 'TOM' ? -1 : 1;
}

const metal = (code: string): ChartInstrumentInfo => ({ symbol: `${code}RUB_TOM`, title: pairName({ base: code, quote: 'RUB', settle: 'TOM' }, 'ru') });

/** Шаг цены бумаги: DECIMALS — столько знаков показывает биржа; нет — MINSTEP. */
function moexTick(row: Record<string, unknown>): number | undefined {
	const d = typeof row.DECIMALS === 'number' ? row.DECIMALS : typeof row.DECIMALS === 'string' && row.DECIMALS.trim() !== '' ? Number(row.DECIMALS) : NaN;
	if (Number.isInteger(d) && d >= 0 && d <= 10) return Number((10 ** -d).toFixed(d));
	return tickOf(row.MINSTEP);
}

const GROUPS: MoexGroup[] = [
	{ id: 'shares', title: { ru: 'Акции', en: 'Shares' }, boards: [{ engine: 'stock', market: 'shares', board: 'TQBR', only: 'shares' }], candlesBoard: true },
	{
		id: 'bonds',
		title: { ru: 'Облигации и ОФЗ', en: 'Bonds' },
		boards: [
			{ engine: 'stock', market: 'bonds', board: 'TQOB' },
			{ engine: 'stock', market: 'bonds', board: 'TQCB' },
		],
		candlesBoard: false,
	},
	{ id: 'currency', title: { ru: 'Валюта', en: 'Currency' }, boards: [{ engine: 'currency', market: 'selt', board: 'CETS' }], candlesBoard: true, spot: true },
	{
		id: 'metals',
		title: { ru: 'Металлы', en: 'Metals' },
		boards: [{ engine: 'currency', market: 'selt', board: 'CETS' }],
		candlesBoard: true,
		// Список без сети: металлов четыре, у каждого торгуется расчёт «завтра».
		fixed: ['GLD', 'SLV', 'PLD', 'PLT'].map(metal),
	},
	{
		id: 'etf',
		title: { ru: 'Фонды и паи', en: 'Funds' },
		boards: [
			{ engine: 'stock', market: 'shares', board: 'TQBR', only: 'funds' },
			{ engine: 'stock', market: 'shares', board: 'TQTF', fallback: true },
		],
		// Фонд из TQTF торгуется не в TQBR: свечи — с основного режима бумаги.
		candlesBoard: false,
	},
	{ id: 'index', title: { ru: 'Индексы', en: 'Indices' }, boards: [{ engine: 'stock', market: 'index', board: 'SNDX' }], candlesBoard: true },
];

/** Общее обозначение → interval ISS. 10 минут у ISS есть, но в общих обозначениях его нет. */
const CODES: Readonly<Record<string, string>> = { '1m': '1', '1h': '60', '1d': '24', '1w': '7', '1M': '31' };

function groupOf(id: string): MoexGroup {
	const g = GROUPS.find((x) => x.id === id);
	if (!g) throw new ChartSourceError(REF, `нет группы «${id}»`);
	return g;
}

/** Таблица ISS `{ columns, data }` → строки-объекты. */
function table(body: unknown, name: string, what: string): Record<string, unknown>[] {
	const block = isRecord(body) ? body[name] : undefined;
	if (!isRecord(block) || !Array.isArray(block.columns) || !Array.isArray(block.data)) throw new ChartSourceError(REF, `непонятный ответ на ${what}`);
	const columns = block.columns.map(String);
	return block.data.filter(Array.isArray).map((row) => Object.fromEntries(columns.map((c, i) => [c, (row as unknown[])[i]])));
}

/** Дата по Москве для `from`/`till`. */
function mskDate(ms: number): string {
	const d = new Date(ms + MSK_MS);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** «2026-12-01 10:00:00» по Москве → мс UTC. */
function fromMsk(text: unknown): number {
	const m = typeof text === 'string' ? /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text) : null;
	if (!m) return NaN;
	return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - MSK_MS;
}

/** Колонки списка бумаг, которые читает плагин, и колонки активности. */
const SECURITY_COLUMNS = 'SECID,SHORTNAME,SECNAME,NAME,LATNAME,STATUS,DECIMALS,MINSTEP,SECTYPE';
const MARKET_COLUMNS = 'SECID,NUMTRADES,VALTODAY,VALTODAY_RUR,SYSTIME';

function boardUrl(b: Board): string {
	return `${ISS}/engines/${b.engine}/markets/${b.market}/boards/${b.board}/securities.json`;
}

/**
 * Активность из блока marketdata ISS: сделки и оборот сегодня (рубли). Бумага на двух режимах —
 * первый (как и в списке). Блока нет — ошибка (её ловит вызывающий: список без активности).
 */
function marketActivity(body: unknown, into: ActivityMap = new Map()): ActivityMap {
	const now = Date.now();
	for (const r of table(body, 'marketdata', 'активность торгов')) {
		const symbol = typeof r.SECID === 'string' ? r.SECID : '';
		if (!symbol || into.has(symbol)) continue;
		const at = fromMsk(r.SYSTIME);
		const a = activityOf(countOf(r.NUMTRADES), countOf(r.VALTODAY_RUR ?? r.VALTODAY), Number.isFinite(at) ? at : now, 'RUB');
		if (a) into.set(symbol, a);
	}
	return into;
}

/** Металлы: marketdata CETS по четырём кодам одним запросом. */
async function metalsActivity(group: MoexGroup, env: LayerEnv): Promise<ActivityMap> {
	const codes = (group.fixed ?? []).map((x) => x.symbol).join(',');
	const url = `${boardUrl(group.boards[0])}?iss.meta=off&iss.only=marketdata&securities=${codes}&marketdata.columns=${MARKET_COLUMNS}`;
	return marketActivity(await getJson(REF, url, env));
}

function candlesUrl(group: MoexGroup, symbol: string): string {
	const b = group.boards[0];
	const where = group.candlesBoard ? `engines/${b.engine}/markets/${b.market}/boards/${b.board}` : `engines/${b.engine}/markets/${b.market}`;
	return `${ISS}/${where}/securities/${encodeURIComponent(symbol)}/candles.json`;
}

export const moex: ChartSource = {
	...REF,
	delayMinutes: 15,
	intervals: inOrder((i) => i in CODES),
	pageDelayMs: 100,
	roundTheClock: false,
	pollMs: 30_000,
	nameOf: (symbol, lang) => {
		const pair = spotOfSecid(symbol);
		return pair ? pairName(pair, lang) : symbol;
	},
	groups: async () => GROUPS.map(({ id, title }) => ({ id, title })),
	async instruments(groupId, env) {
		const group = groupOf(groupId);
		if (group.fixed) {
			const fixed = group.fixed.map((x) => ({ ...x }));
			return withActivity(REF, env, Promise.resolve(fixed), cachedActivity(`${REF.id}:${group.id}`, () => metalsActivity(group, env)));
		}
		const out: ChartInstrumentInfo[] = [];
		const spot: { pair: SpotPair; info: ChartInstrumentInfo }[] = [];
		// Активность — из того же ответа; не разобралась — список без неё.
		let activity: ActivityMap | null = new Map();
		for (const b of group.boards) {
			const url = `${boardUrl(b)}?iss.meta=off&iss.only=securities,marketdata&securities.columns=${SECURITY_COLUMNS}&marketdata.columns=${MARKET_COLUMNS}`;
			let body: unknown;
			let rows: Record<string, unknown>[];
			try {
				body = await getJson(REF, url, env);
				rows = table(body, 'securities', 'список инструментов');
			} catch (e) {
				if (!b.fallback || (e instanceof Error && e.name === 'AbortError')) throw e;
				const title = typeof group.title === 'string' ? group.title : group.title.ru;
				env.log('warn', `График: Мосбиржа, режим ${b.board} не ответил — «${title}» без него (${e instanceof Error ? e.message : String(e)})`);
				continue;
			}
			if (activity) {
				try {
					marketActivity(body, activity);
				} catch (e) {
					// Запасной режим без marketdata не отнимает активность у основного.
					if (!b.fallback) {
						activity = null;
						env.log('warn', `График: активность торгов не загрузилась — список без неё (${e instanceof Error ? e.message : String(e)})`);
					}
				}
			}
			for (const row of rows) {
				const symbol = typeof row.SECID === 'string' ? row.SECID : '';
				if (!symbol || row.STATUS === 'N' || !boardTakes(b, row)) continue;
				const issName = [row.SHORTNAME, row.SECNAME, row.NAME].find((x): x is string => typeof x === 'string' && x.trim() !== '')?.trim() ?? symbol;
				if (group.spot) {
					// Валюта CETS: только курс с расчётами сегодня или завтра (правило — в шапке файла);
					// металлы — своя группа.
					const pair = spotOfShortName(row.SHORTNAME) ?? spotOfShortName(symbol);
					if (!pair || isSwap(row) || METALS.has(pair.base)) continue;
					spot.push({ pair, info: withTick(symbol, pairName(pair, 'ru'), moexTick(row)) });
					continue;
				}
				out.push(withTick(symbol, issName, moexTick(row)));
			}
		}
		let list: ChartInstrumentInfo[];
		if (group.spot) {
			const seen = new Set<string>();
			list = spot
				.sort(spotOrder)
				.filter((x) => {
					if (seen.has(x.info.symbol)) return false;
					seen.add(x.info.symbol);
					return true;
				})
				.map((x) => x.info);
		} else list = sortInstruments(out);
		return activity ? attachActivity(list, activity) : list;
	},
	// Курсор Мосбиржи — смещение строки (`start=`), период — в самом запросе.
	firstCursor: () => 0,
	async page(req, env) {
		const code = codeOf(REF, CODES, req.interval);
		const url = `${candlesUrl(groupOf(req.group), req.symbol)}?interval=${code}&from=${mskDate(req.from)}&till=${mskDate(req.to - 1)}&start=${req.cursor}&iss.meta=off`;
		const rows = table(await getJson(REF, url, env), 'candles', 'запрос свечей');
		const candles: Candle[] = [];
		for (const r of rows) {
			const c = candleOf(fromMsk(r.begin), r.open, r.high, r.low, r.close, r.volume);
			if (c) candles.push(c);
		}
		// Размер страницы ISS не зашиваем: конец — пустая страница.
		return { candles, next: rows.length ? req.cursor + rows.length : null };
	},
};

