// Мосбиржа (MOEX ISS), задержка 15 минут без подписки. ВНИМАНИЕ: 2026-12-17 ISS с машины владельца
// не ответила (корпоративный VPN) — разбор написан по документированной форме ISS и проверен на
// ручных ответах (design, Open Questions).
//   группы — режимы торгов: акции TQBR, облигации и ОФЗ TQOB + TQCB, валюта CETS, металлы (CETS:
//     GLDRUB_TOM, SLVRUB_TOM), фонды и паи TQTF, индексы SNDX;
//   инструменты — /iss/engines/<e>/markets/<m>/boards/<b>/securities.json, ответ — columns + data;
//   история — …/securities/<SECID>/candles.json?interval&from&till&start=<смещение>, по 500 строк;
//     время в ответе — московское (UTC+3) строкой; `from`/`till` — даты по Москве;
//   потока нет — опрос раз в 30 с.
// У облигаций два режима, а инструмент держит только SECID, поэтому их свечи — без режима
// (`…/markets/bonds/securities/<SECID>/candles.json`, основной режим бумаги).

import { ChartSourceError, candleOf, getJson } from '../net';
import type { Candle, ChartGroup, ChartInstrumentInfo } from '../types';
import { codeOf, isRecord, sortInstruments } from './common';
import type { ChartSource } from './types';

const REF = { id: 'moex', title: { ru: 'Мосбиржа', en: 'Moscow Exchange' } };
const ISS = 'https://iss.moex.com/iss';
const MSK_MS = 3 * 3_600_000;

type Board = { engine: string; market: string; board: string };
type MoexGroup = ChartGroup & { boards: Board[]; candlesBoard: boolean; fixed?: ChartInstrumentInfo[]; skip?: RegExp };

const METALS = /^(GLD|SLV|PLD|PLT)RUB_/;

const GROUPS: MoexGroup[] = [
	{ id: 'shares', title: { ru: 'Акции', en: 'Shares' }, boards: [{ engine: 'stock', market: 'shares', board: 'TQBR' }], candlesBoard: true },
	{
		id: 'bonds',
		title: { ru: 'Облигации и ОФЗ', en: 'Bonds' },
		boards: [
			{ engine: 'stock', market: 'bonds', board: 'TQOB' },
			{ engine: 'stock', market: 'bonds', board: 'TQCB' },
		],
		candlesBoard: false,
	},
	{ id: 'currency', title: { ru: 'Валюта', en: 'Currency' }, boards: [{ engine: 'currency', market: 'selt', board: 'CETS' }], candlesBoard: true, skip: METALS },
	{
		id: 'metals',
		title: { ru: 'Металлы', en: 'Metals' },
		boards: [{ engine: 'currency', market: 'selt', board: 'CETS' }],
		candlesBoard: true,
		fixed: [
			{ symbol: 'GLDRUB_TOM', title: 'Золото' },
			{ symbol: 'SLVRUB_TOM', title: 'Серебро' },
		],
	},
	{ id: 'etf', title: { ru: 'Фонды и паи', en: 'Funds' }, boards: [{ engine: 'stock', market: 'shares', board: 'TQTF' }], candlesBoard: true },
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

function candlesUrl(group: MoexGroup, symbol: string): string {
	const b = group.boards[0];
	const where = group.candlesBoard ? `engines/${b.engine}/markets/${b.market}/boards/${b.board}` : `engines/${b.engine}/markets/${b.market}`;
	return `${ISS}/${where}/securities/${encodeURIComponent(symbol)}/candles.json`;
}

export const moex: ChartSource = {
	...REF,
	delayMinutes: 15,
	intervals: Object.keys(CODES),
	pageDelayMs: 100,
	roundTheClock: false,
	pollMs: 30_000,
	groups: async () => GROUPS.map(({ id, title }) => ({ id, title })),
	async instruments(groupId, env) {
		const group = groupOf(groupId);
		if (group.fixed) return group.fixed.map((x) => ({ ...x }));
		const out: ChartInstrumentInfo[] = [];
		for (const b of group.boards) {
			const url = `${ISS}/engines/${b.engine}/markets/${b.market}/boards/${b.board}/securities.json?iss.meta=off&iss.only=securities`;
			for (const row of table(await getJson(REF, url, env), 'securities', 'список инструментов')) {
				const symbol = typeof row.SECID === 'string' ? row.SECID : '';
				if (!symbol || row.STATUS === 'N' || group.skip?.test(symbol)) continue;
				const title = [row.SHORTNAME, row.SECNAME, row.NAME].find((x): x is string => typeof x === 'string' && x.trim() !== '') ?? symbol;
				out.push({ symbol, title: title.trim() });
			}
		}
		return sortInstruments(out);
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

