// Общий вид колонок главных папок и проектов (Tailwind).
// Раньше обе колонки брали одни и те же sx-объекты из `../mainStyles`; классы
// живут здесь, чтобы колонки не разошлись. Рамка колонки — `columnBorder` из
// `../columnFocusStyle` (считается в коде, поэтому идёт в `style`).

/** Контейнер колонки. Ширина, рамка и z-index считаются в коде — в `style`/условных классах. */
export const COLUMN_BOX = 'relative flex h-full flex-col rounded-8';

/** Верхняя полоса колонки с тенью вниз. */
export const COLUMN_TOP_BAR = 'z-[1] shadow-[0_7px_10px_0_rgb(0_0_0/0.5)]';

/** Нижняя полоса колонки с тенью вверх. */
export const COLUMN_BOTTOM_BAR = 'z-[1] shadow-[0_-7px_10px_0_rgb(0_0_0/0.5)]';

/** Текстовая кнопка полосы (как MUI Button variant="text"): заглавные, цвет акцента. */
export const COLUMN_TEXT_BUTTON =
	'h-[26px] rounded px-2 py-0 text-sm font-medium uppercase tracking-wide text-primary hover:bg-primary/10 hover:text-primary [&_svg]:size-auto';

/** Круглая кнопка-иконка без отступов (как MUI IconButton с p: 0). */
export const COLUMN_ICON_BUTTON =
	'h-auto w-auto rounded-full p-0 text-ws-1 hover:bg-ws-1/10 hover:text-ws-1 [&_svg]:size-auto';

/** Обёртка списка: занимает всё место между полосами и разрешает сжатие. */
export const COLUMN_LIST_BOX = 'flex min-h-0 flex-1 flex-col overflow-hidden';

/** Сам список: прокрутка только внутри, полоса прокрутки скрыта. */
export const COLUMN_LIST = 'relative m-0 h-full w-full flex-auto list-none overflow-y-auto p-1 [&::-webkit-scrollbar]:hidden';

/** Ручка ширины колонки на правом крае. */
export const COLUMN_RESIZE_HANDLE =
	'absolute -right-[2px] bottom-0 top-0 z-[300] w-[4px] cursor-col-resize hover:bg-primary hover:opacity-80 active:bg-primary-hover';
