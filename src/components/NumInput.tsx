// Числовое поле NODE_WIN на Tailwind (openspec/changes/move-node-win-to-tailwind, задача 6.1).
// Логика — как у версии главного окна (src/components/NumInput.tsx): значение уходит наружу
// только по выходу из поля и Enter, Escape возвращает прежнее. Вид по умолчанию — поле kit/ui;
// всё, что передано в `style`, его перебивает (окна настроек задают свой компактный вид).
import { useEffect, useState } from 'react';
import { cn } from '@kit/ui/cn';

interface NumInputProps {
	value: number;
	onChange: (v: number) => void;
	min?: number;
	max?: number;
	integer?: boolean;
	style?: React.CSSProperties;
	disabled?: boolean;
	autoFocus?: boolean;
	onEscape?: () => void;
}

/**
 * Number input that commits (calls onChange) only on blur or Enter.
 * Uses type='text' to avoid browser spinner arrows.
 */
export function NumInput({ value, onChange, min, max, integer, style, disabled, autoFocus, onEscape }: NumInputProps) {
	const [local, setLocal] = useState(String(value));

	useEffect(() => {
		setLocal(String(value));
	}, [value]);

	const commit = () => {
		// Запятая как десятичный разделитель: parseFloat('0,5') дал бы 0.
		const raw = integer ? local : local.replace(',', '.');
		const n = integer ? parseInt(raw, 10) : parseFloat(raw);
		if (!isNaN(n)) {
			let v = n;
			if (min !== undefined) v = Math.max(min, v);
			if (max !== undefined) v = Math.min(max, v);
			onChange(v);
			setLocal(String(v));
		} else {
			setLocal(String(value));
		}
	};

	return (
		<input
			type='text'
			inputMode={integer ? 'numeric' : 'decimal'}
			value={local}
			onChange={(e) => setLocal(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === 'Enter') commit();
				if (e.key === 'Escape') {
					setLocal(String(value));
					onEscape?.();
				}
			}}
			className={cn(
				'w-full min-w-0 rounded-md border border-input bg-transparent px-2 py-1 text-sm tabular-nums text-foreground outline-none',
				'placeholder:text-muted-foreground focus-visible:border-ring disabled:cursor-not-allowed disabled:opacity-50',
			)}
			style={style}
			disabled={disabled}
			autoFocus={autoFocus}
		/>
	);
}
