import { useState, useCallback, useEffect, ChangeEvent, FocusEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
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
	/**
	 * Что выделить, когда поле открылось (как в Finder): `all` — имя целиком (папка, проект),
	 * `name` — до расширения (файл: `clip.mp4` → выделено `clip`). Стрелки при выделении ставят
	 * курсор на его край: → — в конец (перед `.mp4`), ← — в начало. Без опции — как было.
	 */
	select?: 'all' | 'name';
}

/** Конец имени без расширения: последняя точка, но не первая (`.gitignore` — имя целиком). */
function stemEnd(value: string): number {
	const dot = value.lastIndexOf('.');
	return dot > 0 ? dot : value.length;
}

export interface EditableFieldInputProps {
	value: string;
	autoFocus: boolean;
	onChange: (e: ChangeEvent<HTMLInputElement>) => void;
	onBlur: () => void;
	// HTMLElement — совместимо с TextField (onKeyDown получает HTMLDivElement)
	onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => void;
	onFocus?: (e: FocusEvent<HTMLInputElement>) => void;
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
export function useEditableField({ initialValue, onSave, sanitize, select }: UseEditableFieldOptions): UseEditableFieldReturn {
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
			// Есть выделение — стрелка ставит курсор на его край (→ конец, ← начало), как в Finder.
			// С Shift/Cmd/Alt — обычное поведение (расширить выделение, прыжок по словам).
			const input = e.currentTarget;
			if (select && input instanceof HTMLInputElement && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.shiftKey && !e.metaKey && !e.altKey && !e.ctrlKey) {
				const start = input.selectionStart ?? 0;
				const end = input.selectionEnd ?? start;
				if (start !== end) {
					e.preventDefault();
					const pos = e.key === 'ArrowRight' ? end : start;
					input.setSelectionRange(pos, pos);
				}
			}
		},
		...(select
			? {
					// Поле открылось — выделено имя: целиком или до расширения.
					onFocus: (e: FocusEvent<HTMLInputElement>) => {
						const input = e.currentTarget;
						input.setSelectionRange(0, select === 'name' ? stemEnd(input.value) : input.value.length);
					},
				}
			: {}),
	};

	return { isEditing, value, startEditing, cancelEditing, handleSave, inputProps };
}
