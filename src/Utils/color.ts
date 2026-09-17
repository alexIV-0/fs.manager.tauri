// Цветовые утилиты общего пользования.
//
// `withAlpha` жил двумя дословными копиями — в `ProjectSearchModal` и в
// `ProjectListItem`, — и обе красили одни и те же чипы плагинов. Копия внутри
// строки списка при этом ничем не отличалась от копии в облаке фильтров, так что
// расхождение было вопросом времени.
//
// ВАЖНО: `withAlpha` из `components/markdown/markdownFormat.ts` — НЕ эта функция и
// сюда не переезжает. Та приписывает к цвету восьмизначный hex и верна ровно
// потому, что её палитра закрыта и целиком hex'овая; на `rgb(...)` она вернула бы
// мусор. Здесь же на вход приходят пользовательские цвета типов из настроек, где
// встречаются и hex, и rgb, и hsl. Две функции с одним именем — это не дубль, а
// два разных контракта.

/** Цвет любого формата (hex / rgb(a) / hsl(a)) + прозрачность. */
export function withAlpha(color: string, alpha: number): string {
	const fallback = `rgba(102, 102, 102, ${alpha})`;
	if (!color) return fallback;

	if (color.startsWith('#')) {
		const hex = color.replace('#', '');
		// Короткая запись (#abc) тоже встречается — разворачиваем в полную.
		const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
		if (full.length < 6) return fallback;
		const r = parseInt(full.substring(0, 2), 16);
		const g = parseInt(full.substring(2, 4), 16);
		const b = parseInt(full.substring(4, 6), 16);
		if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return fallback;
		return `rgba(${r}, ${g}, ${b}, ${alpha})`;
	}

	// rgb/rgba и hsl/hsla: берём первые три составляющие, прежнюю альфу отбрасываем.
	const match = color.match(/^(rgb|hsl)a?\(([^)]+)\)/);
	if (match) {
		const parts = match[2].split(',').map((p) => p.trim());
		if (parts.length < 3) return fallback;
		return `${match[1]}a(${parts.slice(0, 3).join(', ')}, ${alpha})`;
	}

	return fallback;
}
