import { useEditableField } from '@/hooks/useEditableField';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';

interface PropertyLabelEditorProps {
	label: string;
	/**
	 * Имя можно править двойным кликом. Кто именно может — решает
	 * `isPropertyTextEditable` (динамические свойства + контролы, уходящие на сайт),
	 * а не флаг `editLabel`: у последнего другой смысл (label = ключ для плагина).
	 */
	canRename?: boolean;
	onSave: (newLabel: string) => void;
}

/**
 * Мини-компонент для отображения и редактирования label свойства.
 * Двойной клик → поле ввода. Enter/Blur → сохранение. Escape → отмена.
 *
 * Подпись — как на сайте: мелкие прописные, разреженные, приглушённые.
 */
export default function PropertyLabelEditor({ label, canRename = false, onSave }: PropertyLabelEditorProps) {
	const { isEditing, startEditing, inputProps } = useEditableField({ initialValue: label, onSave });

	if (isEditing) {
		return <Input {...inputProps} className='nodrag h-auto min-w-0 flex-1 px-0 py-0 text-sm md:text-sm' />;
	}

	return (
		<span
			className={cn(
				'nodrag min-w-0 flex-1 truncate text-[0.6875rem] font-semibold uppercase tracking-[0.09em] text-ws-3',
				canRename ? 'cursor-text border-b border-dashed border-transparent hover:border-ws-3' : 'cursor-default',
			)}
			onDoubleClick={() => canRename && startEditing()}
		>
			{label}
		</span>
	);
}
