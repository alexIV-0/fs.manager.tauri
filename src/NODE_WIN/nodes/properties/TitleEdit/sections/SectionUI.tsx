// Мелкие элементы секций титров, которых нет в PanelUI: переключатель с подписью и
// выпадающий список. Раньше каждая секция собирала их из MUI сама — одинаково.

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';
import { Switch } from '@kit/ui/switch';
import { cn } from '@kit/ui/cn';

// Re-export from shared location. Import from '../../PanelUI' directly.
export { SectionAccordion, Row, ColorRow, SliderRow } from '../../PanelUI';

/** Выпадашки — над модалкой (у MUI было `MenuProps.style.zIndex: 10001`). */
export const SECTION_POPUP_Z = 'z-[10001]';

/** Переключатель + подпись; кликабельна вся строка (как FormControlLabel). */
export function SwitchRow({
	label,
	checked,
	onChange,
	className,
}: {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	className?: string;
}) {
	return (
		<label className={cn('inline-flex cursor-pointer select-none items-center gap-2', className)}>
			<Switch size='sm' checked={checked} onCheckedChange={onChange} />
			<span className='text-[0.6875rem] text-ws-4'>{label}</span>
		</label>
	);
}

/** Выпадающий список секции: значения — строки из словаря `constants.ts`. */
export function SectionSelect({
	value,
	options,
	onChange,
}: {
	value: string;
	options: readonly { value: string; label: string }[];
	onChange: (value: string) => void;
}) {
	return (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger className='h-7 w-full py-0 text-[0.75rem] text-ws-2 hover:border-ws-4'>
				<SelectValue />
			</SelectTrigger>
			<SelectContent className={cn(SECTION_POPUP_Z, 'bg-ws-panel')}>
				{options.map((o) => (
					<SelectItem key={o.value} value={o.value} className='py-1 text-[0.75rem] text-ws-2'>
						{o.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
