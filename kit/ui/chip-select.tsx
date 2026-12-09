// Выбор нескольких значений из списка метками — для окон плагинов.
//
// Собран из тех же частей, что поле ноды программы (./chip-field.tsx): рамка, метки,
// строки списка с пояснением справа. Отличие — только в логике: здесь нет масок, путей
// и истории, только «выбрать из списка» и, по желанию, вписать своё значение.
//
// Набор текста фильтрует список; стрелки водят по нему, Enter выбирает (без выделенного
// пункта — точное совпадение или своё значение), Escape закрывает, Backspace в пустом
// поле снимает последнюю метку. После выбора список остаётся открытым — можно взять ещё.

import { useEffect, useRef, useState } from 'react';
import { CHIP_DROPDOWN_CLASS, Chip, ChipBox, ChipOptionRow } from './chip-field';
import { Input } from './input';
import { Popover, PopoverAnchor, PopoverContent } from './popover';

export type ChipSelectOption = {
	value: string;
	/** Пояснение справа в строке списка: расширения типа, описание. */
	hint?: string;
};

export interface ChipSelectProps {
	value: readonly string[];
	options: readonly ChipSelectOption[];
	onChange: (next: string[]) => void;
	/** Своё значение по Enter: `true` — любой непустой текст, функция — проверка текста. */
	allowCustom?: boolean | ((text: string) => boolean);
	/** Сколько меток снять нельзя: при 1 последняя метка остаётся без крестика. */
	minCount?: number;
	/** Подсказка в пустом поле (меток нет). */
	placeholder?: string;
	'aria-label'?: string;
}

export function ChipSelect({ value, options, onChange, allowCustom = false, minCount = 0, placeholder, ...rest }: ChipSelectProps) {
	const [text, setText] = useState('');
	const [open, setOpen] = useState(false);
	const [highlighted, setHighlighted] = useState(-1);
	const boxRef = useRef<HTMLDivElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const rowRefs = useRef<(HTMLDivElement | null)[]>([]);

	const chosen = new Set(value);
	const query = text.trim().toLowerCase();
	const visible = options.filter((option) => !chosen.has(option.value) && (!query || option.value.toLowerCase().includes(query)));

	// Стрелками ушли за край видимой части — подкручиваем список.
	useEffect(() => {
		if (highlighted >= 0) rowRefs.current[highlighted]?.scrollIntoView({ block: 'nearest' });
	}, [highlighted]);

	const customAllowed = (candidate: string) =>
		candidate.length > 0 && !chosen.has(candidate) && (typeof allowCustom === 'function' ? allowCustom(candidate) : allowCustom);

	const add = (next: string) => {
		if (chosen.has(next)) return;
		onChange([...value, next]);
		setText('');
		setHighlighted(-1);
	};

	const removeAt = (index: number) => {
		if (value.length <= minCount) return;
		onChange(value.filter((_, i) => i !== index));
	};

	const close = () => {
		setOpen(false);
		setHighlighted(-1);
	};

	const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.key === 'Escape') {
			close();
			return;
		}
		if (e.key === 'Backspace' && !text && value.length > 0) {
			e.preventDefault();
			removeAt(value.length - 1);
			return;
		}
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			setOpen(true);
			if (!visible.length) return;
			const step = e.key === 'ArrowDown' ? 1 : -1;
			// -1 — «ничего не выделено»: как в поле ноды, круг проходит и через него.
			setHighlighted((current) => {
				const next = current + step;
				if (next < -1) return visible.length - 1;
				if (next >= visible.length) return -1;
				return next;
			});
			return;
		}
		if (e.key === 'Enter') {
			e.preventDefault();
			const picked = visible[highlighted];
			if (picked) return add(picked.value);
			const typed = text.trim();
			const exact = visible.find((option) => option.value.toLowerCase() === typed.toLowerCase());
			if (exact) return add(exact.value);
			if (customAllowed(typed)) add(typed);
		}
	};

	return (
		<ChipBox
			boxRef={boxRef}
			onClickAway={close}
			onClick={(e) => {
				// Только клик по пустому месту рамки, не по метке.
				if (e.target !== e.currentTarget) return;
				inputRef.current?.focus();
				setOpen(true);
			}}
			isFocused={open}
		>
			{value.map((item, index) => (
				<Chip key={item} label={item} isEditing={false} onDelete={value.length > minCount ? () => removeAt(index) : undefined} />
			))}
			<Input
				ref={inputRef}
				value={text}
				aria-label={rest['aria-label']}
				placeholder={value.length === 0 ? placeholder : ''}
				onChange={(e) => {
					setText(e.target.value);
					setOpen(true);
					setHighlighted(-1);
				}}
				onFocus={() => setOpen(true)}
				onClick={() => setOpen(true)}
				// Фокус ушёл (Tab, другое поле) — список закрывается. Пункты списка выбираются
				// на mousedown без смены фокуса, поэтому выбор мышью сюда не попадает.
				onBlur={close}
				onKeyDown={onKeyDown}
				autoComplete='off'
				autoCorrect='off'
				autoCapitalize='off'
				spellCheck={false}
				className='h-7 w-auto min-w-[120px] flex-1 border-0 bg-transparent p-0 text-sm text-ws-1 placeholder:text-ws-5 md:text-sm'
			/>
			{/* Закрытие по клику снаружи — в ChipBox, Escape — в onKeyDown, поэтому свои закрытия
			    Radix выключены; фокус остаётся в поле ввода. Ширина — по рамке поля. */}
			<Popover open={open && visible.length > 0}>
				<PopoverAnchor virtualRef={{ current: boxRef.current as HTMLElement }} />
				<PopoverContent
					side='bottom'
					align='start'
					sideOffset={4}
					className={CHIP_DROPDOWN_CLASS}
					onOpenAutoFocus={(e) => e.preventDefault()}
					onCloseAutoFocus={(e) => e.preventDefault()}
					onInteractOutside={(e) => e.preventDefault()}
					onEscapeKeyDown={(e) => e.preventDefault()}
				>
					{visible.map((option, index) => (
						<ChipOptionRow
							key={option.value}
							rowRef={(el) => {
								rowRefs.current[index] = el;
							}}
							label={option.value}
							hint={option.hint}
							highlighted={index === highlighted}
							onSelect={() => add(option.value)}
							title={option.hint || undefined}
						/>
					))}
				</PopoverContent>
			</Popover>
		</ChipBox>
	);
}
