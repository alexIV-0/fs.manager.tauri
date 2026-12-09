// Поле с метками — общие части для программы и окон плагинов.
//
// Здесь только вид и поведение отдельных частей: рамка поля (`ChipBox`), метка (`Chip`),
// строка выпадающего списка с пояснением справа (`ChipOptionRow`) и класс самого списка.
// Из них собраны поле ноды программы (src/NODE_WIN/nodes/properties/ChipAutocompleteProperty.tsx —
// маски, пути, история) и простой выбор из списка `ChipSelect` (./chip-select.tsx) для окон
// плагинов. Вид у всех один — правится здесь.
//
// Только kit/ui, React и lucide: файл собирается и в программу, и в window.js плагина.

import { X } from 'lucide-react';
import { forwardRef, memo, useEffect, useRef, type PropsWithChildren } from 'react';
import { Badge, badgeVariants } from './badge';
import { cn } from './cn';
import { Input } from './input';

/**
 * Вид выпадающего списка. Он уходит в портал вне холста, поэтому правило `.node-shell *`
 * (без теней и анимаций) на него не действует — тень и появление у него от `PopoverContent`.
 * z-index — как у Popper MUI (1300): поле бывает и внутри окон.
 */
export const CHIP_DROPDOWN_CLASS =
	'z-[1300] max-h-[250px] w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border-foreground/10 p-1';

interface ChipBoxProps extends PropsWithChildren {
	onClickAway: (event: MouseEvent | TouchEvent) => void;
	boxRef: React.RefObject<HTMLDivElement | null>;
	onClick: React.MouseEventHandler<HTMLDivElement>;
	isFocused?: boolean;
}

/**
 * Рамка поля с метками: метки, строка ввода и выпадающий список (Popover в портале).
 *
 * «Клик снаружи» ловится здесь же — так раньше работал ClickAwayListener MUI: слушатель
 * click / touchend на документе. Клик по выпадашке снаружи не считается, хотя она
 * лежит в портале: React-событие идёт по дереву компонентов и успевает пометить клик
 * как «свой» (флаг insideReactTree) до того, как его увидит документ.
 */
export function ChipBox(props: ChipBoxProps) {
	const { boxRef } = props;
	const insideReactTree = useRef(false);
	const onClickAwayRef = useRef(props.onClickAway);

	useEffect(() => {
		onClickAwayRef.current = props.onClickAway;
	});

	useEffect(() => {
		// Слушатель включается в следующей задаче — чтобы не поймать клик, который смонтировал поле.
		let activated = false;
		let moved = false;
		const timer = setTimeout(() => {
			activated = true;
		}, 0);

		const handleClickAway = (event: MouseEvent | TouchEvent) => {
			const inside = insideReactTree.current;
			insideReactTree.current = false;
			const box = boxRef.current;
			if (!activated || !box) return;
			// Клик по полосе прокрутки окна — не клик снаружи.
			if ('clientX' in event) {
				const root = document.documentElement;
				if (root.clientWidth < event.clientX || root.clientHeight < event.clientY) return;
			}
			if (moved) {
				moved = false;
				return;
			}
			const target = event?.target as Node | null;
			// Клик внутри рамки — не «снаружи».
			if (inside || box.contains(target)) return;
			onClickAwayRef.current(event);
		};
		const handleTouchMove = () => {
			moved = true;
		};

		document.addEventListener('click', handleClickAway);
		document.addEventListener('touchend', handleClickAway);
		document.addEventListener('touchmove', handleTouchMove);
		return () => {
			clearTimeout(timer);
			document.removeEventListener('click', handleClickAway);
			document.removeEventListener('touchend', handleClickAway);
			document.removeEventListener('touchmove', handleTouchMove);
		};
	}, [boxRef]);

	return (
		<div
			ref={boxRef}
			className={cn(
				// relative — контекст позиционирования, если понадобится
				'nodrag relative flex w-full cursor-text flex-wrap items-center gap-1.5 rounded-md border bg-ws-control p-1.5',
				props.isFocused ? 'border-ring' : 'border-foreground/10',
			)}
			onClick={(e) => {
				insideReactTree.current = true;
				props.onClick(e);
			}}
			onTouchEnd={() => {
				insideReactTree.current = true;
			}}
		>
			{props.children}
		</div>
	);
}

interface ChipProps {
	label: React.ReactNode;
	disabled?: boolean;
	/** Есть — у метки крестик, и её можно удалить Backspace / Delete, когда она в фокусе. */
	onDelete?: (event: React.SyntheticEvent) => void;
	onDoubleClick?: React.MouseEventHandler<HTMLDivElement>;
	className?: string;
	style?: React.CSSProperties;
	isEditing: boolean;
	editingValue?: string;
	chipRef?: React.RefObject<HTMLDivElement>;
	onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
	onBlur?: () => void;
	onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

const isDeleteKey = (e: React.KeyboardEvent) => e.key === 'Backspace' || e.key === 'Delete';

/**
 * Метка поля (`Badge` kit/ui). Повторяет поведение Chip MUI, на котором была раньше:
 * - с `onDelete` метка фокусируется (tabIndex 0), Backspace / Delete по ней удаляют её,
 *   Escape снимает фокус; события от вложенного поля ввода не считаются;
 * - клик по крестику не всплывает к рамке поля;
 * - `disabled` (унаследованные значения) — полупрозрачная и не реагирует на мышь.
 */
export const Chip = memo<ChipProps>((props) => {
	const { isEditing, editingValue, chipRef, onChange, onBlur, onKeyDown, label, disabled, onDelete, onDoubleClick, className, style } =
		props;

	const deleteButton = onDelete ? (
		<button
			type='button'
			tabIndex={-1}
			aria-label='Удалить'
			className='-mr-0.5 flex shrink-0 items-center justify-center rounded-sm text-ws-4 hover:text-ws-1'
			onClick={(e) => {
				// Клик по крестику не всплывает к метке и рамке.
				e.stopPropagation();
				onDelete(e);
			}}
		>
			<X size={14} />
		</button>
	) : null;

	const chipProps = {
		role: onDelete ? 'button' : undefined,
		tabIndex: onDelete ? 0 : undefined,
		'aria-disabled': disabled || undefined,
		onDoubleClick,
		onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
			// Удаление — на keyup; здесь только гасим навигацию браузера по Backspace.
			if (e.currentTarget === e.target && isDeleteKey(e)) e.preventDefault();
		},
		onKeyUp: (e: React.KeyboardEvent<HTMLDivElement>) => {
			if (e.currentTarget !== e.target) return;
			if (onDelete && isDeleteKey(e)) onDelete(e);
			else if (e.key === 'Escape') e.currentTarget.blur();
		},
		style,
	};

	const chipClass = cn(
		'nodrag min-h-7 max-w-full cursor-pointer gap-1 rounded-md border-transparent bg-ws-select/35 px-2 py-0.5 text-sm font-normal text-ws-1 hover:bg-ws-select/50 focus:outline-none focus-visible:border-ring',
		disabled && 'pointer-events-none opacity-40',
	);

	if (isEditing) {
		return (
			// Правимая метка растягивается на всю строку. Это не `Badge`, а его классы на div:
			// снаружи нужен ref на метку (по нему ищут поле ввода и ставят выпадашку),
			// а `Badge` ref не пробрасывает.
			<div {...chipProps} ref={chipRef} className={cn(badgeVariants({ variant: 'secondary' }), chipClass, 'w-full min-w-[50px]', className)}>
				<Input
					autoFocus
					value={editingValue}
					onChange={onChange}
					onBlur={onBlur}
					onKeyDown={onKeyDown}
					autoComplete='off'
					autoCorrect='off'
					autoCapitalize='off'
					spellCheck={false}
					data-1p-ignore='true'
					data-lpignore='true'
					data-form-type='other'
					className='h-auto min-w-0 flex-1 border-0 bg-transparent p-0 text-inherit text-sm md:text-sm'
				/>
				{deleteButton}
			</div>
		);
	}

	return (
		<Badge {...chipProps} variant='secondary' className={cn(chipClass, className)}>
			<span className='min-w-0 truncate'>{label}</span>
			{deleteButton}
		</Badge>
	);
});
Chip.displayName = 'Chip';

interface ChipOptionRowProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onSelect'> {
	label: React.ReactNode;
	/** Короткое пояснение справа, приглушённо и с обрезкой: описание маски, расширения типа. */
	hint?: React.ReactNode;
	highlighted: boolean;
	onSelect: () => void;
	/** Кнопка в конце строки (например, «удалить из истории»). */
	trailing?: React.ReactNode;
	/** Свой ref строки (прокрутка к выделенной), вдобавок к ref от `TooltipTrigger asChild`. */
	rowRef?: (el: HTMLDivElement | null) => void;
}

/**
 * Строка выпадающего списка: значение слева, пояснение справа. Выбор — на mousedown,
 * чтобы поле ввода не теряло фокус. Остальные свойства и ref уходят на саму строку:
 * её оборачивают в `TooltipTrigger asChild` ради полного пояснения.
 */
export const ChipOptionRow = forwardRef<HTMLDivElement, ChipOptionRowProps>(
	({ label, hint, highlighted, onSelect, trailing, rowRef, className, ...rest }, ref) => (
		<div
			{...rest}
			ref={(el) => {
				rowRef?.(el);
				if (typeof ref === 'function') ref(el);
				else if (ref) ref.current = el;
			}}
			role='option'
			aria-selected={highlighted}
			onMouseDown={(e) => {
				e.preventDefault();
				onSelect();
			}}
			className={cn(
				'group flex w-full cursor-pointer items-center rounded-sm py-1 pl-2 pr-1 text-sm',
				highlighted ? 'bg-ws-select/35 text-ws-1' : 'text-ws-2 hover:bg-ws-hover',
				className,
			)}
		>
			<span className='max-w-full shrink-0 truncate font-medium'>{label}</span>
			<span className='ml-3 min-w-0 flex-1 truncate text-right text-[0.85em] text-ws-4'>{hint}</span>
			{trailing}
		</div>
	),
);
ChipOptionRow.displayName = 'ChipOptionRow';
