import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * Склейка классов — как `cn` сайта (innovation-hub/lib/utils.ts), плюс знание своих шкал.
 *
 * В пресете (kit/tailwind-preset.cjs) есть скругления `rounded-2…18`, `rounded-lgx` и отступ `block`.
 * Стандартный tailwind-merge их не знает и не снимает встроенный `rounded-md` элемента, когда
 * снаружи передали `rounded-3`, — оба класса остаются, и побеждает тот, что позже в CSS.
 */
const twMerge = extendTailwindMerge({
	extend: {
		theme: {
			borderRadius: ['lgx', '2', '3', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '18'],
			spacing: ['block'],
		},
	},
});

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}
