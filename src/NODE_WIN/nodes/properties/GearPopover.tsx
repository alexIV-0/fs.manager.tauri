// src/NODE_WIN/nodes/properties/GearPopover.tsx
//
// Общие примитивы «выпадающих настроек» — иконка-кнопка + попап с монопространственными
// строками. Внешний вид задан один раз здесь, чтобы все такие попапы выглядели одинаково:
//   • DefaultSettingsGear — дефолтные настройки числового свойства (slider / valueRange);
//   • NodeEncodeSettings  — настройки кодирования в шапке ноды.
//
// Здесь только оболочка и строки. Что внутри — дело вызывающего.

import type { CSSProperties, ReactNode } from 'react';
import { useState } from 'react';
import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@kit/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';

/** Классы `SelectTrigger` внутри попапа (моноширинный, низкий). */
export const gearSelClass = 'h-7 w-auto gap-2 py-0 font-mono text-[0.8125rem]';

/** Классы числового/текстового поля внутри попапа; ширина — `style`, она у каждого поля своя. */
export const gearBoxClass = 'h-7 px-1 py-0 text-center font-mono text-[0.8125rem] md:text-[0.8125rem]';

interface GearPopoverProps {
	/** Подсказка на кнопке. */
	tooltip: string;
	/** Иконка кнопки. */
	icon: ReactNode;
	/** Классы кнопки — цвет наследуется от места (шапка ноды / строка свойства). */
	iconClassName?: string;
	/** Вычисляемый стиль кнопки (цвет шапки ноды из словаря). */
	iconStyle?: CSSProperties;
	/** Ширина попапа, px. */
	width?: number;
	/** Строка-комментарий сверху (в стиле `// …`). */
	caption?: string;
	children: ReactNode;
}

/** Кнопка + попап с настройками (открывается под кнопкой, выравнивание по правому краю). */
export function GearPopover({ tooltip, icon, iconClassName, iconStyle, width = 330, caption, children }: GearPopoverProps) {
	const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);

	return (
		<Popover open={Boolean(anchorEl)} onOpenChange={(open) => !open && setAnchorEl(null)}>
			<Tooltip>
				<TooltipTrigger asChild>
					<PopoverTrigger asChild>
						<Button
							variant='ghost'
							size='icon'
							className={cn(
								// Фокус внутри ноды — рамкой: кольцо kit/ui это box-shadow, а его в нодах гасит node-win.css.
								'nodrag h-7 w-7 rounded-full p-[5px] text-inherit hover:bg-foreground/10 hover:text-inherit focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-ring',
								iconClassName,
							)}
							style={iconStyle}
							onClick={(e) => {
								// Чтобы клик не дошёл до react-flow и не выделил ноду.
								e.stopPropagation();
								setAnchorEl(e.currentTarget);
							}}
						>
							{icon}
						</Button>
					</PopoverTrigger>
				</TooltipTrigger>
				<TooltipContent side='top'>{tooltip}</TooltipContent>
			</Tooltip>

			<PopoverContent align='end' className='nodrag border-border p-3' style={{ width }}>
				<div className='flex flex-col gap-2'>
					{caption && <span className='font-mono text-xs text-ws-3'>{caption}</span>}
					{children}
				</div>
			</PopoverContent>
		</Popover>
	);
}

/** Многоточие-разделитель между границами диапазона. */
export function Dots() {
	return <span className='font-mono text-ws-4'>…</span>;
}

/** Строка «подпись — контрол». */
export function LabeledRow({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className='flex flex-row items-center justify-between gap-2'>
			<span className='font-mono text-xs text-ws-2'>{label}</span>
			{children}
		</div>
	);
}

/** Строка-галочка. */
export function CheckRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
	return (
		<Label className='flex cursor-pointer items-center gap-1 font-normal'>
			<Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} />
			<span className='font-mono text-xs text-ws-2'>{label}</span>
		</Label>
	);
}

/** Комментарий-подсказка в стиле `// …`. */
export function GearHint({ children }: { children: ReactNode }) {
	return <span className='font-mono text-xs text-ws-4'>{children}</span>;
}

/**
 * Число с коммитом на blur/Enter (как `TcBox` рядом и как `NumInput` в pluginBuilder).
 *
 * Раньше поле было полностью управляемым `type='number'` и коммитило каждое
 * нажатие. Пустая строка даёт `Number('') === 0`, поэтому стереть значение
 * целиком было нельзя — в поле тут же впечатывался нуль; промежуточные `0.` и
 * `-` тоже отдаются невалидными, и набранная точка терялась. Пока поле в фокусе,
 * его содержимое — черновик, наружу уходит только готовое число.
 */
export function NumBox({
	value,
	onChange,
	w = 70,
	integer,
	min,
	max,
}: {
	value: number;
	onChange: (v: number) => void;
	w?: number;
	integer?: boolean;
	min?: number;
	max?: number;
}) {
	const [text, setText] = useState(String(value));
	const [editing, setEditing] = useState(false);

	const revert = () => {
		setText(String(value));
		setEditing(false);
	};

	const commit = () => {
		setEditing(false);
		const t = text.trim().replace(',', '.');
		const n = Number(t);
		if (t === '' || !Number.isFinite(n)) {
			setText(String(value)); // пусто или мусор — возвращаем прежнее
			return;
		}
		let next = integer ? Math.round(n) : n;
		if (min !== undefined) next = Math.max(min, next);
		if (max !== undefined) next = Math.min(max, next);
		setText(String(next));
		onChange(next);
	};

	return (
		<Input
			// Именно text, а не number: number-поле не умеет держать черновик.
			type='text'
			inputMode='decimal'
			value={editing ? text : String(value)}
			onFocus={() => {
				setText(String(value));
				setEditing(true);
			}}
			onChange={(e) => setText(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
				if (e.key === 'Escape') revert();
			}}
			className={gearBoxClass}
			style={{ width: w }}
		/>
	);
}
