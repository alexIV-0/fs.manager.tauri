// Выбор опций автокомплита: #-теги, $-маски, специальные значения.
import { useState } from 'react';
import { Button } from '@kit/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { HASH_OPTIONS, PATTERN_OPTIONS, SPECIAL_OPTIONS } from './types';
import { BuilderDialog, ToggleChip, dialogButtonClass } from './jsonUi';

interface OptionsPickerModalProps {
	open: boolean;
	title?: string;
	currentOptions: string[];
	onClose: () => void;
	onApply: (options: string[]) => void;
}

export function OptionsPickerModal({ open, title = 'Выбор опций', currentOptions, onClose, onApply }: OptionsPickerModalProps) {
	const [selected, setSelected] = useState<string[]>(currentOptions);

	const toggle = (val: string) => {
		setSelected((prev) => (prev.includes(val) ? prev.filter((o) => o !== val) : [...prev, val]));
	};

	const handleApply = () => {
		onApply(selected);
		onClose();
	};

	const renderSection = (label: string, items: { value: string; desc: string }[] | string[]) => (
		<div className='mb-3'>
			<div className='mb-1 text-xs font-semibold text-ws-3'>{label}</div>
			<div className='flex flex-wrap gap-1'>
				{items.map((item) => {
					const value = typeof item === 'string' ? item : item.value;
					const desc = typeof item === 'string' ? '' : item.desc;
					const chip = (
						<ToggleChip key={value} active={selected.includes(value)} onClick={() => toggle(value)}>
							{value}
						</ToggleChip>
					);
					return desc ? (
						<Tooltip key={value}>
							<TooltipTrigger asChild>{chip}</TooltipTrigger>
							<TooltipContent className='max-w-xs text-xs'>{desc}</TooltipContent>
						</Tooltip>
					) : (
						chip
					);
				})}
			</div>
		</div>
	);

	return (
		<BuilderDialog
			open={open}
			onClose={onClose}
			title={title}
			className='max-w-xl'
			footer={
				<div className='flex w-full items-center justify-between'>
					<span className='text-xs text-ws-4'>Выбрано: {selected.length}</span>
					<div className='flex gap-2'>
						<Button variant='ghost' className={dialogButtonClass} onClick={onClose}>
							Отмена
						</Button>
						<Button className={dialogButtonClass} onClick={handleApply}>
							Применить
						</Button>
					</div>
				</div>
			}
		>
			{renderSection('#-теги (динамические источники)', HASH_OPTIONS)}
			{renderSection('$-паттерны (маски имён)', PATTERN_OPTIONS)}
			{renderSection('Специальные', SPECIAL_OPTIONS)}
		</BuilderDialog>
	);
}
