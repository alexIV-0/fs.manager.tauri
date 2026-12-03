// Общие кусочки интерфейса билдера: строки «"ключ": значение» в виде JSON, строковое значение,
// поле ввода внутри строки, выбор из списка, кнопка правки, метка-переключатель, окно.
//
// Подсветка «как в JSON» — токенами темы: ключи `text-info`, строки `text-success`, числа
// `text-warning`, знаки препинания `text-ws-4`.
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { badgeVariants } from '@kit/ui/badge';
import { cn } from '@kit/ui/cn';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogPortal, DialogTitle } from '@kit/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@kit/ui/select';

/** Поле ввода внутри JSON-строки: без рамки, моноширинное. Ширина и цвет — классами у вызова. */
export const jsonInputClass = 'nodrag min-w-0 border-none bg-transparent px-1 py-0.5 font-mono text-[0.8125rem] outline-none';

/** Строка «"ключ": значение». `labelClassName` — ширина колонки ключей (панели справа выравнивают ключи). */
export function JsonField({
	label,
	children,
	comma = false,
	labelClassName,
	small = false,
}: {
	label: string;
	children?: ReactNode;
	/** Запятая в конце строки — как в файле (вкладка plugin.json). */
	comma?: boolean;
	labelClassName?: string;
	/** Кегль 12 вместо 13 (панель ноды). */
	small?: boolean;
}) {
	const text = small ? 'text-xs' : 'text-[0.8125rem]';
	return (
		<div className='flex items-start px-1 py-0.5 hover:bg-ws-hover/40'>
			<span className='w-4 shrink-0' />
			<span className={cn('shrink-0 pt-0.5 font-mono text-info', text, labelClassName)}>"{label}"</span>
			<span className={cn('mx-1 shrink-0 pt-0.5 font-mono text-ws-4', text)}>:</span>
			<div className='ml-2 flex min-w-0 flex-1 items-center gap-2'>{children}</div>
			{comma && <span className={cn('font-mono text-ws-4', text)}>,</span>}
		</div>
	);
}

/** Строковое значение в кавычках; пустое — серым курсивом. */
export function JsonString({ value, placeholder, className }: { value: string; placeholder?: string; className?: string }) {
	return value ? (
		<span className={cn('font-mono text-[0.8125rem] text-success', className)}>"{value}"</span>
	) : (
		<span className={cn('font-mono text-[0.8125rem] italic text-ws-4', className)}>{placeholder ?? '""'}</span>
	);
}

/** Подзаголовок-комментарий внутри панели: `// link options`. */
export function JsonComment({ children }: { children: ReactNode }) {
	return (
		<div className='mt-1 border-t border-border px-1 pb-0.5 pt-1.5'>
			<span className='font-mono text-[0.6875rem] text-ws-4'>// {children}</span>
		</div>
	);
}

/** Маленькая кнопка «править» рядом со значением. */
export function EditButton({ onClick, title = 'Править' }: { onClick: () => void; title?: string }) {
	return (
		<Button variant='ghost' size='icon' className='h-5 w-5 shrink-0 text-ws-2' onClick={onClick} title={title}>
			<Pencil className='!size-3' />
		</Button>
	);
}

// Radix Select не принимает пустую строку значением пункта — пустое значение подменяем.
const EMPTY = '__empty__';

/** Выбор из списка внутри JSON-строки. Пустая строка — допустимое значение (`(по colorType)`, `— не выбран —`). */
export function JsonSelect({
	value,
	options,
	onChange,
	className,
}: {
	value: string;
	options: { value: string; label?: string }[];
	onChange: (value: string) => void;
	className?: string;
}) {
	return (
		<Select value={value === '' ? EMPTY : value} onValueChange={(v) => onChange(v === EMPTY ? '' : v)}>
			<SelectTrigger
				variant='box'
				className={cn('h-6 w-auto min-w-[90px] gap-1.5 rounded border-border px-1.5 py-0 font-mono text-[0.8125rem] focus:ring-0 focus:ring-offset-0', className)}
			>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((o) => (
					<SelectItem key={o.value || EMPTY} value={o.value === '' ? EMPTY : o.value} className='font-mono text-[0.8125rem]'>
						{o.label ?? o.value}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/**
 * Метка-переключатель (бывший MUI `Chip`). `color` — цвет из словаря (тип файла, тип контрола):
 * он задаётся инлайн-стилем, как цвета групп нод; без него — цвета темы. Ref и прочие props
 * пробрасываются — метку можно отдать в `TooltipTrigger asChild`.
 */
export const ToggleChip = forwardRef<
	HTMLSpanElement,
	Omit<HTMLAttributes<HTMLSpanElement>, 'color'> & {
		active: boolean;
		color?: string | null;
		onRemove?: () => void;
	}
>(function ToggleChip({ active, color, onClick, onRemove, children, className, style, ...rest }, ref) {
	const colorStyle = color && active ? { color, borderColor: color, backgroundColor: `${color}33` } : undefined;
	return (
		<span
			ref={ref}
			{...rest}
			className={cn(
				badgeVariants({ variant: 'outline' }),
				'gap-1 px-2 py-0 font-mono text-[0.6875rem] font-normal',
				onClick && 'cursor-pointer hover:bg-ws-hover',
				active && !color ? 'border-primary bg-primary/15 text-primary' : 'border-border text-ws-2',
				className,
			)}
			style={{ ...colorStyle, ...style }}
			onClick={onClick}
		>
			{children}
			{onRemove && (
				<button
					type='button'
					className='-mr-1 ml-0.5 text-ws-4 hover:text-destructive'
					onClick={(e) => {
						e.stopPropagation();
						onRemove();
					}}
					aria-label='Удалить'
				>
					×
				</button>
			)}
		</span>
	);
});

/**
 * Окно билдера на `kit/ui` Dialog: заголовок, содержимое, подвал.
 *
 * `hostsMui` — внутри окна редактор на MUI (`RichTextEditor`, `MarkdownMiniEditor` из
 * `NODE_WIN/shared`, пока они не переписаны, задача 6.1). Его всплывашки (цвет, ссылка) живут в
 * портале MUI вне окна, а модальный Radix-диалог гасит события мыши и фокус вне себя — всплывашки
 * перестали бы нажиматься. Поэтому такое окно немодальное: затемнение рисуем сами, клик по нему
 * закрывает окно, а клики во всплывашки MUI окно не закрывают.
 */
export function BuilderDialog({
	open,
	onClose,
	title,
	titleClassName,
	className,
	footer,
	hostsMui = false,
	children,
}: {
	open: boolean;
	onClose: () => void;
	title: ReactNode;
	titleClassName?: string;
	className?: string;
	footer?: ReactNode;
	hostsMui?: boolean;
	children: ReactNode;
}) {
	return (
		<Dialog open={open} onOpenChange={(o) => !o && onClose()} modal={!hostsMui}>
			{hostsMui && open && (
				<DialogPortal>
					<div className='fixed inset-0 z-50 bg-black/80' onClick={onClose} />
				</DialogPortal>
			)}
			<DialogContent
				aria-describedby={undefined}
				onInteractOutside={hostsMui ? (e) => e.preventDefault() : undefined}
				className={cn('max-h-[90vh] gap-3 overflow-hidden border-border bg-ws-panel p-4 sm:rounded-md', className)}
			>
				<DialogHeader>
					<DialogTitle className={cn('text-sm font-semibold', titleClassName)}>{title}</DialogTitle>
				</DialogHeader>
				<div className='min-h-0 overflow-auto'>{children}</div>
				{footer && <DialogFooter className='gap-2'>{footer}</DialogFooter>}
			</DialogContent>
		</Dialog>
	);
}

/** Кнопка подвала окна — компактная. */
export const dialogButtonClass = 'h-8 px-3 text-xs';
