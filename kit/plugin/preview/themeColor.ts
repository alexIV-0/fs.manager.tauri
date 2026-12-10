// Цвет темы строкой — для того, что красится не классами Tailwind (canvas, wavesurfer).
// Переменные темы задаёт хозяин (программа — src/ui-theme.css, сайт — globals.css) в виде
// «H S% L%»; читаем их у живого элемента окна, чтобы попасть в ту же тему, что и классы.

/** `hsl(var(--name) / alpha)` в готовом виде или `fallback`, если переменной нет. */
export function themeColor(element: Element | null | undefined, name: string, fallback: string, alpha = 1): string {
	if (!element || typeof getComputedStyle !== 'function') return fallback;
	const value = getComputedStyle(element).getPropertyValue(`--${name}`).trim();
	if (!value) return fallback;
	return alpha >= 1 ? `hsl(${value})` : `hsl(${value} / ${alpha})`;
}
