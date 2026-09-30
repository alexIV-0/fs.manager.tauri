import { TextField, Typography } from '@mui/material';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { useEditableField } from '@/hooks/useEditableField';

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
 * Двойной клик → TextField. Enter/Blur → сохранение. Escape → отмена.
 */
export default function PropertyLabelEditor({ label, canRename = false, onSave }: PropertyLabelEditorProps) {
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const defColor = colorTypes.default as string;

	const { isEditing, startEditing, inputProps } = useEditableField({ initialValue: label, onSave });

	if (isEditing) {
		return (
			<TextField
				{...inputProps}
				variant='standard'
				size='small'
				className='nodrag'
				sx={{ fontSize: '14px', flex: 1 }}
				slotProps={{ input: { style: { fontSize: '14px' } } }}
			/>
		);
	}

	return (
		<Typography
			variant='subtitle2'
			className='nodrag node-prop-label'
			fontWeight={400}
			noWrap
			color={defColor}
			sx={{
				cursor: canRename ? 'text' : 'default',
				flex: 1,
				borderBottom: canRename ? '1px dashed transparent' : 'none',
				'&:hover': canRename ? { borderBottomColor: 'rgba(255,255,255,0.3)' } : {},
			}}
			onDoubleClick={() => canRename && startEditing()}
		>
			{label}
		</Typography>
	);
}
