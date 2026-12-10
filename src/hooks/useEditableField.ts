import { useState, useCallback, useEffect, ChangeEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { caretAfterClean } from '@kit/utils/safeFileName';

interface UseEditableFieldOptions {
	initialValue: string;
	onSave: (value: string) => void | Promise<void>;
	/**
	 * Чистка значения: по ходу ввода (`final = false`) и перед сохранением (`final = true`).
	 * Имена файлов, папок, проектов — `safeFileName` (kit/utils/safeFileName.ts): запрещённые
	 * для файловых систем знаки заменяются (`19:30` → `19.30`). Без неё — как было.
	 */
	sanitize?: (value: string, final: boolean) => string;
}

export interface EditableFieldInputProps {
	value: string;
	autoFocus: boolean;
	onChange: (e: ChangeEvent<HTMLInputElement>) => void;
	onBlur: () => void;
	// HTMLElement — совместимо с TextField (onKeyDown получает HTMLDivElement)
	onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => void;
}

export interface UseEditableFieldReturn {
	isEditing: boolean;
	value: string;
	startEditing: () => void;
	cancelEditing: () => void;
	handleSave: () => void;
	inputProps: EditableFieldInputProps;
}

/**
 * Управляет состоянием inline-редактирования текстового поля.
 *
 * - Enter / onBlur → сохранение (вызов onSave), если значение изменилось и не пустое
 * - Escape → отмена, восстановление initialValue
 * - Синхронизирует value с initialValue при внешнем изменении (пока не в режиме редактирования)
 */
export function useEditableField({ initialValue, onSave, sanitize }: UseEditableFieldOptions): UseEditableFieldReturn {
	const [isEditing, setIsEditing] = useState(false);
	const [value, setValue] = useState(initialValue);

	// Синхронизация при внешнем изменении initialValue (например, данные обновились снаружи)
	useEffect(() => {
		if (!isEditing) setValue(initialValue);
	}, [initialValue, isEditing]);

	const startEditing = useCallback(() => {
		setValue(initialValue);
		setIsEditing(true);
	}, [initialValue]);

	const cancelEditing = useCallback(() => {
		setValue(initialValue);
		setIsEditing(false);
	}, [initialValue]);

	const handleSave = useCallback(async () => {
		const trimmed = sanitize ? sanitize(value.trim(), true).trim() : value.trim();
		if (!trimmed || trimmed === initialValue) {
			cancelEditing();
			return;
		}
		await onSave(trimmed);
		setIsEditing(false);
	}, [value, initialValue, onSave, cancelEditing, sanitize]);

	const inputProps: EditableFieldInputProps = {
		value,
		autoFocus: true,
		onChange: (e) => {
			const input = e.target;
			const raw = input.value;
			if (!sanitize) return setValue(raw);
			const clean = sanitize(raw, false);
			setValue(clean);
			// Убранный знак (`?`) сдвигает курсор — ставим его туда, где набирали.
			if (clean !== raw) {
				const pos = caretAfterClean(raw, clean, input.selectionStart);
				requestAnimationFrame(() => input.setSelectionRange(pos, pos));
			}
		},
		onBlur: handleSave,
		onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
			if (e.key === 'Enter') handleSave();
			if (e.key === 'Escape') cancelEditing();
		},
	};

	return { isEditing, value, startEditing, cancelEditing, handleSave, inputProps };
}
