// Тексты на графике (доработка 2026-12-17): заголовок и подпись источника — шаблоны из стиля
// (`titleText`, `captionText`) с переменными; название инструмента — человеческое, не код.
//
// Переменные: {source} — источник, {name} — название инструмента, {symbol} — код, {interval} —
// интервал, {delay} — задержка данных («задержка 15 мин»; у бирж пусто), {fullname} — полные названия
// пары («Биткоин · Тезер», `names.ts`; у Мосбиржи — её название). Язык — поле стиля `lang`.
// Пустая переменная исчезает вместе с разделителем: разделитель — текст между переменными без
// букв и цифр (« · », « | », «, »). Текст с буквами остаётся как написан. Чужое `{слово}` —
// обычный текст.

import { fullNameOf } from './names';
import { sourceName } from './net';
import type { ChartSource } from './sources/types';
import type { ChartInstrument } from './types';

export type TemplateVars = { source: string; name: string; symbol: string; interval: string; delay: string; fullname: string };

const VAR = /\{(source|name|symbol|interval|delay|fullname)\}/g;

const isSeparator = (text: string) => !/[\p{L}\p{N}]/u.test(text);

/** Шаблон с переменными → текст (правила — в шапке файла). */
export function fillTemplate(template: string, vars: TemplateVars): string {
	// lits[i] стоит перед vals[i]; lits[n] — после последней переменной.
	const lits: string[] = [];
	const vals: string[] = [];
	let at = 0;
	for (const m of template.matchAll(VAR)) {
		lits.push(template.slice(at, m.index));
		vals.push((vars[m[1] as keyof TemplateVars] ?? '').trim());
		at = (m.index ?? 0) + m[0].length;
	}
	lits.push(template.slice(at));
	const n = vals.length;
	if (!n) return template.trim();
	const kept: number[] = [];
	for (let i = 0; i < n; i++) if (vals[i]) kept.push(i);
	// Текст между выброшенными переменными: одни разделители — прочь, иначе только текст с буквами.
	const textOnly = (from: number, to: number) => lits.slice(from, to).filter((x) => !isSeparator(x)).join('');
	if (!kept.length) return (lits[0] + textOnly(1, n) + lits[n]).trim();
	let out = lits[0] + textOnly(1, kept[0] + 1) + vals[kept[0]];
	for (let j = 1; j < kept.length; j++) {
		const a = kept[j - 1];
		const b = kept[j];
		const between = lits.slice(a + 1, b + 1);
		// Между оставшимися — одни разделители: ставим тот, что стоял перед следующей переменной.
		out += (between.every(isSeparator) ? lits[b] : between.join('')) + vals[b];
	}
	const z = kept[kept.length - 1];
	out += textOnly(z + 1, n) + lits[n];
	return out.trim();
}

/** Значения переменных для инструмента. Нет инструмента — всё пусто. */
export function templateVars(inst: ChartInstrument | null, src: ChartSource | undefined, lang: 'ru' | 'en'): TemplateVars {
	if (!inst) return { source: '', name: '', symbol: '', interval: '', delay: '', fullname: '' };
	const en = lang === 'en';
	const source = src ? (en && typeof src.title !== 'string' ? (src.title.en ?? src.title.ru) : sourceName(src)) : inst.source;
	// Название от хозяина (из `listInstruments`), иначе — что источник знает без сети, в крайнем случае код.
	const name = inst.title?.trim() || src?.nameOf(inst.symbol, lang) || inst.symbol;
	const delay = src?.delayMinutes ? (en ? `delayed ${src.delayMinutes} min` : `задержка ${src.delayMinutes} мин`) : '';
	const fullname = fullNameOf({ title: inst.title, symbol: inst.symbol, name, pairs: src?.roundTheClock ?? true, lang });
	return { source, name, symbol: inst.symbol, interval: inst.interval, delay, fullname };
}
