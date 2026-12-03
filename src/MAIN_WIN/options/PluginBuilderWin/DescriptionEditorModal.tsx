// Окно правки description плагина (rich text).
import { useEffect, useState } from 'react';
import { Button } from '@kit/ui/button';
import { RichTextEditor } from '@/components/RichTextEditor';
import { BuilderDialog, dialogButtonClass } from './jsonUi';

interface DescriptionEditorModalProps {
	open: boolean;
	value: string;
	onClose: () => void;
	onChange: (v: string) => void;
}

export function DescriptionEditorModal({ open, value, onClose, onChange }: DescriptionEditorModalProps) {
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
			title='description — Rich Text'
			titleClassName='text-xs font-medium text-ws-3'
			className='max-w-3xl'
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
			<RichTextEditor key={open ? 'open' : 'closed'} value={localValue} onChange={setLocalValue} minHeight={240} />
		</BuilderDialog>
	);
}
