/**
 * Редактор подсказки свойства в конструкторе плагинов.
 *
 * Формат подсказки — markdown (тот же контракт, что у описания проекта), а не
 * HTML: раньше здесь стоял `RichTextEditor` на `document.execCommand`
 * (deprecated) и писал теги. Показ понимает оба формата (`TooltipBody`), но
 * писать новое имеет смысл только в одном — том, который выживает в чужом
 * рендерере и на сайте.
 *
 * Редактор — `MarkdownMiniEditor`, урезанный: в подсказке нет таблиц, картинок
 * и блок-схем (их вырежет `tooltipSanitizeSchema` при показе), зато есть цвет.
 */

import { useEffect, useState } from 'react';
import { Button } from '@kit/ui/button';
import { MarkdownMiniEditor } from '@/components/markdown/MarkdownMiniEditor';
import { BuilderDialog, dialogButtonClass } from './jsonUi';

interface TooltipEditorModalProps {
	open: boolean;
	value: string;
	onClose: () => void;
	onChange: (v: string) => void;
}

export function TooltipEditorModal({ open, value, onClose, onChange }: TooltipEditorModalProps) {
	const [localValue, setLocalValue] = useState(value);

	useEffect(() => {
		if (open) {
			setLocalValue(value);
		}
	}, [open, value]);

	const handleSaveAndClose = () => {
		onChange(localValue);
		onClose();
	};

	return (
		<BuilderDialog
			open={open}
			onClose={onClose}
			hostsMui
			title='tooltip — Markdown'
			titleClassName='text-xs font-medium text-ws-3'
			className='max-w-xl'
			footer={
				<>
					<Button variant='ghost' className={dialogButtonClass} onClick={onClose}>
						Закрыть
					</Button>
					<Button className={dialogButtonClass} onClick={handleSaveAndClose}>
						Сохранить и закрыть
					</Button>
				</>
			}
		>
			{/* key: при открытии окна редактор пересобирается — иначе история правок
			    и выделение остаются от предыдущего свойства. */}
			<MarkdownMiniEditor
				key={open ? 'open' : 'closed'}
				value={localValue}
				onChange={setLocalValue}
				minRows={6}
				maxRows={18}
				onSubmit={handleSaveAndClose}
				onCancel={onClose}
			/>
		</BuilderDialog>
	);
}
