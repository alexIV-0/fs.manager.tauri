import { Badge, badgeVariants } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { X } from 'lucide-react';
import { memo } from 'react';

interface ControlledChipProps {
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
const ControlledChip = memo<ControlledChipProps>((props) => {
	const { isEditing, editingValue, chipRef, onChange, onBlur, onKeyDown, label, disabled, onDelete, onDoubleClick, className, style } =
		props;

	const deleteButton = onDelete ? (
		<button
			type='button'
			tabIndex={-1}
			aria-label='Удалить'
			className='-mr-0.5 flex shrink-0 items-center justify-center rounded-sm text-ws-4 hover:text-ws-1'
			onClick={(e) => {
				// Stop the event from bubbling up to the chip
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

export default ControlledChip;
