// Полные названия валют и главных монет для подстановки `{fullname}` (add-chart-title-layout): «BTC / USDT» →
// «Биткоин · Тезер» / «Bitcoin · Tether» (заглавными — полем стиля). Источник без пар (Мосбиржа) даёт название
// сам — оно и берётся. Незнакомый код — сам код.

import { QUOTES } from './sources/common';

type Lang = 'ru' | 'en';

const NAMES: Readonly<Record<string, readonly [string, string]>> = {
	// Валюты
	USD: ['Доллар США', 'US Dollar'],
	EUR: ['Евро', 'Euro'],
	RUB: ['Российский рубль', 'Russian Ruble'],
	UAH: ['Украинская гривна', 'Ukrainian Hryvnia'],
	BYN: ['Белорусский рубль', 'Belarusian Ruble'],
	AMD: ['Армянский драм', 'Armenian Dram'],
	GBP: ['Фунт стерлингов', 'Pound Sterling'],
	JPY: ['Японская иена', 'Japanese Yen'],
	CNY: ['Китайский юань', 'Chinese Yuan'],
	CHF: ['Швейцарский франк', 'Swiss Franc'],
	CAD: ['Канадский доллар', 'Canadian Dollar'],
	AUD: ['Австралийский доллар', 'Australian Dollar'],
	TRY: ['Турецкая лира', 'Turkish Lira'],
	KZT: ['Казахстанский тенге', 'Kazakhstani Tenge'],
	AED: ['Дирхам ОАЭ', 'UAE Dirham'],
	BRL: ['Бразильский реал', 'Brazilian Real'],
	// Металлы (PAXG на Binance — золото за Tether)
	XAU: ['Золото', 'Gold'],
	XAG: ['Серебро', 'Silver'],
	// Стейблкоины
	USDT: ['Тезер', 'Tether'],
	USDC: ['USD Coin', 'USD Coin'],
	FDUSD: ['First Digital USD', 'First Digital USD'],
	DAI: ['Dai', 'Dai'],
	// Главные монеты
	BTC: ['Биткоин', 'Bitcoin'],
	ETH: ['Эфириум', 'Ethereum'],
	SOL: ['Солана', 'Solana'],
	BNB: ['BNB', 'BNB'],
	XRP: ['XRP', 'XRP'],
	DOGE: ['Догикоин', 'Dogecoin'],
	ADA: ['Кардано', 'Cardano'],
	TON: ['Тонкоин', 'Toncoin'],
	TRX: ['Трон', 'TRON'],
	LTC: ['Лайткоин', 'Litecoin'],
	DOT: ['Полкадот', 'Polkadot'],
	AVAX: ['Аваланч', 'Avalanche'],
	LINK: ['Чейнлинк', 'Chainlink'],
	XLM: ['Стеллар', 'Stellar'],
	BCH: ['Биткоин кэш', 'Bitcoin Cash'],
	ATOM: ['Космос', 'Cosmos'],
	SHIB: ['Шиба-ину', 'Shiba Inu'],
	PEPE: ['Пепе', 'Pepe'],
	SUI: ['Суи', 'Sui'],
	NEAR: ['Ниар', 'NEAR'],
	APT: ['Аптос', 'Aptos'],
	ARB: ['Арбитрум', 'Arbitrum'],
	OP: ['Оптимизм', 'Optimism'],
};

/** Полное название кода; незнакомый — сам код. */
export function currencyName(code: string, lang: Lang): string {
	const n = NAMES[code.toUpperCase()];
	return n ? n[lang === 'en' ? 1 : 0] : code;
}

/** База и котировка: из названия «BTC / USDT», символа «BTC-USDT» или слитного «BTCUSDT»; не делится — null. */
export function pairCodes(title: string | undefined, symbol: string): [string, string] | null {
	const bySlash = title?.split('/').map((x) => x.trim()).filter(Boolean);
	if (bySlash && bySlash.length === 2) return [bySlash[0], bySlash[1]];
	const byDash = symbol.split(/[-_/]/).filter(Boolean);
	if (byDash.length === 2) return [byDash[0], byDash[1]];
	const s = symbol.toUpperCase();
	for (const q of QUOTES) if (s.length > q.length && s.endsWith(q)) return [s.slice(0, -q.length), q];
	return null;
}

/**
 * `{fullname}`: биржи крипты — полные названия базы и котировки через « · »; источник без пар (Мосбиржа) — его
 * название инструмента (`name`); не делится — `name`.
 */
export function fullNameOf(args: { title?: string; symbol: string; name: string; pairs: boolean; lang: Lang }): string {
	if (!args.pairs) return args.name;
	const codes = pairCodes(args.title, args.symbol);
	if (!codes) return args.name;
	return `${currencyName(codes[0], args.lang)} · ${currencyName(codes[1], args.lang)}`;
}
