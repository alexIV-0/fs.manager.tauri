// Общие числа и время для кадров (add-scene-widgets 2.1, design Д12): переехали из плагина «График»
// (`plugins-dev/chart/render/format.ts`) без изменений — график и «Сцена» (плашки, подстановки в тексте)
// печатают одной функцией. Без toLocaleString и Intl: у браузера сайта и у окна программы разные локали и пояса,
// а кадр должен совпадать. Пояс задаёт хозяин (`utcOffset`).
//
// ПЕРЕНОС: модуль создан копией; плагин «График» пока берёт свой `render/format.ts` — переключение импортов
// ждёт конца правки графика (add-chart-3d 6.2), чтобы не пересобирать его в чужой работе (2026-12-22).

export type Lang = 'ru' | 'en';

const MONTHS_DATE: Record<Lang, string[]> = {
	ru: ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'],
	en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};
const MONTHS: Record<Lang, string[]> = {
	ru: ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'],
	en: MONTHS_DATE.en,
};

/**
 * Сколько знаков после запятой нужно, чтобы записать шаг без потерь (не больше 10). Допуск —
 * относительный: шаг 0,00000001 (SHIBUSDT) — 8 знаков, а не 0.
 */
export function decimalsOf(step: number): number {
	const a = Math.abs(step);
	if (!(a > 0) || !Number.isFinite(a)) return 0;
	for (let d = 0; d <= 10; d++) {
		const scaled = a * 10 ** d;
		const whole = Math.round(scaled);
		if (whole >= 1 && Math.abs(whole - scaled) < 1e-6 * scaled) return d;
	}
	return 10;
}

/** Знаков у цены, чтобы видно было около пяти значащих цифр. */
export function significantDecimals(price: number): number {
	const a = Math.abs(price);
	if (!a || !Number.isFinite(a)) return 0;
	return Math.min(8, Math.max(0, 4 - Math.floor(Math.log10(a))));
}

/** Число с разрядами: ru — «45 480,5», en — «45,480.5»; минус — типографский. */
export function formatNumber(v: number, decimals: number, lang: Lang): string {
	const fixed = Math.abs(v).toFixed(Math.max(0, Math.min(10, decimals)));
	const [int, frac] = fixed.split('.');
	const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'ru' ? ' ' : ',');
	const sign = v < 0 && Number(fixed) !== 0 ? '−' : '';
	return sign + grouped + (frac ? (lang === 'ru' ? ',' : '.') + frac : '');
}

/** Изменение в процентах: «+1,23 %». */
export function formatChange(ratio: number, lang: Lang): string {
	const pct = ratio * 100;
	const text = formatNumber(pct, 2, lang);
	return `${pct > 0 && text !== '0,00' && text !== '0.00' ? '+' : ''}${text}${lang === 'ru' ? ' %' : '%'}`;
}

/** Части даты в поясе стиля. */
export function partsOf(t: number, utcOffsetHours: number): { y: number; mo: number; d: number; h: number; mi: number; s: number; day: number } {
	const shifted = t + utcOffsetHours * 3_600_000;
	const x = new Date(shifted);
	return {
		y: x.getUTCFullYear(),
		mo: x.getUTCMonth(),
		d: x.getUTCDate(),
		h: x.getUTCHours(),
		mi: x.getUTCMinutes(),
		s: x.getUTCSeconds(),
		day: Math.floor(shifted / 86_400_000),
	};
}

const p2 = (n: number) => String(n).padStart(2, '0');

export function timeText(t: number, off: number, seconds: boolean): string {
	const p = partsOf(t, off);
	return seconds ? `${p2(p.h)}:${p2(p.mi)}:${p2(p.s)}` : `${p2(p.h)}:${p2(p.mi)}`;
}

export function dateText(t: number, off: number, lang: Lang): string {
	const p = partsOf(t, off);
	return lang === 'ru' ? `${p.d} ${MONTHS_DATE.ru[p.mo]}` : `${MONTHS_DATE.en[p.mo]} ${p.d}`;
}

export function monthText(t: number, off: number, lang: Lang): string {
	return MONTHS[lang][partsOf(t, off).mo];
}

export function yearText(t: number, off: number): string {
	return String(partsOf(t, off).y);
}
