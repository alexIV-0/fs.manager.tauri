// elementFromArray 0.3 — исполнение (формат v2). Один и тот же run.js выполняют программа на
// машине и сервер сайта.
//
// Где выполняется — машина и сайт: логика над списком путей. Файлы НЕ читаются: вход «inputFile»
// по ссылке (`ref`), плагину нужны только имя, расширение и подпись (`ctx.files.label`). Пути
// уходят на выход как есть — хозяин передаёт их дальше теми же файлами. Вид файла — по словарю
// хозяина (`ctx.fileKinds`), случайное — `kit/utils/random`.
//
// Поведение (сверяет plugins:check, scripts/plugin-cases/elementFromArray.mjs):
//   1. вид файлов выбран — остаются только файлы этого вида (вида нет в словаре — ошибка);
//   2. текст «Подпись или имя содержит» — слова через запятую; файл проходит, если его подпись
//      или имя без расширения содержит хоть одно слово, регистр не важен (с галочкой «Наоборот» —
//      наоборот); пусто — фильтра нет. Связь в поле разбирает хозяин: файл — его имя без
//      расширения, текст — как есть;
//   3. из оставшихся — все, первый, последний, кроме первого или последнего, «count» случайных
//      без повторов, все вперемешку, «Конкретный» — один с номером «index» (с 0). Номер за
//      концом списка или не целое ≥ 0 — ошибка (add-number-pick-plugins).
// Отличия от 0.2:
//   - вход «inputFile» по ссылке: на сайте файлы списка не скачиваются, выбранные уходят дальше
//     теми же элементами (с подписью и связью с библиотекой); в программе — как и было, пути;
//   - текст — одно поле «textInFName» (строка) со связью на самом поле, а не чипы «nameText» плюс
//     вход «textInFName»; «файл или текст» решает хозяин (`fromFile: 'name'`), а не плагин
//     через `ctx.files.kind`. Чипы 0.2 переводит upgrade (строка через «, »);
//   - сравнивается не только имя, но и подпись файла (`ctx.files.label`; на машине её нет);
//   - «Random» берёт «count» файлов без повторов (перемешать и взять n), а не один; при том же
//     Math.random выбранный файл другой, чем у 0.2;
//   - новый режим «Shuffle» — все вперемешку.

import type node from './node';
import { defineRun } from '../../kit/plugin/define';
import { baseName, extName } from '../../kit/utils/fileName';
import { getRandomInt } from '../../kit/utils/random';

/** Границы «count» — как в node.ts. */
const COUNT_MIN = 1;
const COUNT_MAX = 100;

/** Имя файла без расширения, как `path.parse(p).name`. */
const stem = (p: string): string => baseName(p, extName(p));

function filterByType(files: string[], type: string, kinds: Record<string, string[]>): string[] {
	if (!type) return files;
	const exts = (kinds[type] ?? []).map((e) => e.toLowerCase().replace(/^\./, ''));
	if (exts.length === 0) {
		// Вид выбран, но его нет в словаре — молча отдать всё или ничего было бы неправдой.
		throw new Error(`[elementFromArray] Тип «${type}» не найден в настройках типов файлов`);
	}
	return files.filter((f) => exts.includes(extName(f).slice(1).toLowerCase()));
}

/** Текст фильтра — строка; список (на всякий случай) — через запятую. */
function textOf(value: unknown): string {
	if (typeof value === 'string') return value;
	if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join(',');
	return '';
}

/** Сколько случайных: целое в 1…100, мусор — 1. */
function countOf(value: unknown): number {
	const n = Math.round(Number(value));
	if (!Number.isFinite(n)) return COUNT_MIN;
	return Math.min(COUNT_MAX, Math.max(COUNT_MIN, n));
}

/** Номер «Конкретного»: целое ≥ 0 числом или строкой (связь на машине приходит строкой, если не число). */
function indexOf(value: unknown): number | undefined {
	const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value.trim()) : NaN;
	return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** Перемешать копию (Фишер — Йетс): каждый файл — не больше одного раза. */
function shuffle<T>(list: readonly T[]): T[] {
	const copy = list.slice();
	for (let i = copy.length - 1; i > 0; i--) {
		const j = getRandomInt(i);
		[copy[i], copy[j]] = [copy[j], copy[i]];
	}
	return copy;
}

export default defineRun<typeof node>(async ({ inputs, params }, ctx) => {
	/** Подпись файла у хозяина. Хозяин без `files.label` (старая программа) — подписи нет. */
	const label = (p: string): string => (typeof ctx.files.label === 'function' ? (ctx.files.label(p) ?? '') : '');

	// 1. Вид файлов: пусто — участвуют все.
	const fileType = typeof params.fileType === 'string' ? params.fileType : '';
	const inputArr = filterByType(inputs.inputFile ?? [], fileType, ctx.fileKinds);

	// 2. Подпись или имя содержит: слова через запятую, любое совпадение.
	const exclude = params.excludeText === true;
	const words = textOf(params.textInFName)
		.split(',')
		.map((w) => w.trim().toLowerCase())
		.filter(Boolean);
	// Пустой фильтр не отсеивает ничего: тогда нода работает только выбором по позиции.
	const filtered =
		words.length === 0
			? inputArr
			: inputArr.filter((f) => {
					const haystack = `${label(f)} ${stem(f)}`.toLowerCase();
					return words.some((w) => haystack.includes(w)) !== exclude;
				});

	// 3. Что взять. Режим не из списка (из интерфейса не выбрать) — «All», как у 0.2.
	const mode = typeof params.ddm === 'string' ? params.ddm : 'All';
	const count = countOf(params.count);
	let finalFile: string[];
	switch (mode) {
		case 'First':
			finalFile = filtered.slice(0, 1);
			break;
		case 'Last':
			finalFile = filtered.slice(-1);
			break;
		case 'Except First':
			finalFile = filtered.slice(1);
			break;
		case 'Except Last':
			finalFile = filtered.slice(0, -1);
			break;
		case 'Random':
			finalFile = shuffle(filtered).slice(0, count);
			break;
		case 'Shuffle':
			finalFile = shuffle(filtered);
			break;
		case 'Index': {
			const index = indexOf(params.index);
			if (index === undefined) throw new Error('[elementFromArray] Номер должен быть целым числом от 0');
			if (index >= filtered.length) throw new Error(`[elementFromArray] Номер ${index}, а в списке ${filtered.length} (номера с 0 по ${Math.max(0, filtered.length - 1)})`);
			finalFile = [filtered[index]];
			break;
		}
		default:
			finalFile = filtered.slice();
	}

	ctx.progress(mode === 'Random' ? `${mode} ${count}` : mode === 'Index' ? `${mode} ${indexOf(params.index) ?? ''}` : mode);
	ctx.log('info', `Filter: type=${fileType || '—'}, text=${words.length ? words.join(' | ') : '—'}${exclude ? ' (except)' : ''}, ${mode}${mode === 'Random' ? ` ${count}` : ''}`);
	ctx.log('info', `Result:\n${finalFile.join('\n')}`);
	return { files: finalFile };
});
