// Шаблон с переменными (add-scene-widgets 2.1, design Д12): общая часть `fillTemplate` плагина «График» —
// переменные `\{имя\}` по ключам объекта значений. Пустая переменная исчезает вместе с разделителем: разделитель —
// текст между переменными без букв и цифр (« · », « | », «, »); текст с буквами остаётся как написан; чужое
// `{слово}` (нет ключа) — обычный текст.
//
// График зовёт с переменными инструмента (`source`, `name`, `symbol`, `interval`, `delay`, `fullname`) — поведение
// заголовка и подписи прежнее; «Сцена» — со значениями источника. ПЕРЕНОС: модуль создан из `plugins-dev/chart/texts.ts`;
// график пока берёт свой — переключение ждёт конца правки графика (add-chart-3d 6.2).

/** Регулярное выражение переменных по ключам (ключи — литералы). */
function varsOf(keys: readonly string[]): RegExp {
	const names = keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
	return new RegExp(`\\{(${names})\\}`, 'g');
}

const isSeparator = (text: string) => !/[\p{L}\p{N}]/u.test(text);

/**
 * Шаблон с переменными → текст (правила — в шапке файла). `vars` — ключ → значение; пустое или `undefined` —
 * переменная пустая. Ключей нет — шаблон возвращается без изменений (обрезаны края).
 */
export function fillTemplate<V extends Record<string, string | undefined>>(template: string, vars: V): string {
	const keys = Object.keys(vars);
	if (!keys.length) return template.trim();
	const VAR = varsOf(keys);
	// lits[i] стоит перед vals[i]; lits[n] — после последней переменной.
	const lits: string[] = [];
	const vals: string[] = [];
	let at = 0;
	for (const m of template.matchAll(VAR)) {
		lits.push(template.slice(at, m.index));
		vals.push((vars[m[1] as keyof V] ?? '').trim());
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
