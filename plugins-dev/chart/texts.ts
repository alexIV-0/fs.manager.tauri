// Тексты на графике (доработка 2026-12-17): заголовок и подпись источника — шаблоны из стиля (`titleText`,
// `captionText`) с переменными; название инструмента — человеческое, не код.
//
// Переменные: {source} — источник, {name} — название инструмента, {symbol} — код, {interval} — интервал,
// {delay} — задержка данных («задержка 15 мин»; у бирж пусто), {fullname} — полные названия пары («Биткоин · Тезер»,
// `names.ts`; у Мосбиржи — её название). Язык — поле стиля `lang`. Пустая переменная исчезает вместе с
// разделителем (правило — в `kit/text/template.ts`, add-scene-widgets 2.1: шаблон `fillTemplate` общий с «Сценой»).

import { fullNameOf } from './names';
import { sourceName } from './net';
import type { ChartSource } from './sources/types';
import type { ChartInstrument } from './types';

export { fillTemplate } from '../../kit/text/template';

export type TemplateVars = { source: string; name: string; symbol: string; interval: string; delay: string; fullname: string };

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
