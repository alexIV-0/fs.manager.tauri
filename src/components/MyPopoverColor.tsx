// Выбор цвета: квадратик-образец и всплывающий цветовой круг react-colorful.
// Tailwind-версия src/MAIN_WIN/Universal/MyPopoverColor.tsx на @kit/ui/popover
// (openspec/changes/move-node-win-to-tailwind, задача 6.1). Логика та же: локальный цвет для
// мгновенного отклика пикера, наружу — не чаще раза в THROTTLE_MS, закрытие — по клику вне.
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { HexColorPicker } from 'react-colorful';
import { Popover, PopoverAnchor, PopoverContent } from '@kit/ui/popover';

interface PopoverPickerProps {
	color: string;
	onChange: (color: string) => void;
	size?: number;
	popoverOffset?: [number, number]; // оставляем для обратной совместимости, но не используем
	onOpenChange?: (isOpen: boolean) => void;
}

const THROTTLE_MS = 80;

const MARGIN = 8; // отступ от кнопки и от края окна

export const MyPopoverColor = memo<PopoverPickerProps>(({ color, onChange, size = 30, onOpenChange }) => {
	const buttonRef = useRef<HTMLDivElement>(null);
	const [isOpen, setIsOpen] = useState(false);

	// Локальный цвет для мгновенной отзывчивости пикера
	const [localColor, setLocalColor] = useState(color);
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const lastEmitRef = useRef(0);
	const pendingRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	// Синхронизируем localColor с внешним color (когда пикер закрыт)
	useEffect(() => {
		if (!isOpen) setLocalColor(color);
	}, [color, isOpen]);

	// ── Flush при закрытии / unmount ─────────────────────────────────────────
	useEffect(() => {
		return () => {
			if (pendingRef.current) {
				clearTimeout(pendingRef.current);
				pendingRef.current = null;
			}
		};
	}, []);

	// ── Открытие ─────────────────────────────────────────────────────────────
	// Положение считает Radix: под кнопкой от её левого края, не влезает снизу — вверх,
	// у края окна — сдвиг внутрь (как прежний расчёт вручную).

	const handleOpen = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			e.preventDefault();

			if (!buttonRef.current) return;

			setIsOpen(true);
			onOpenChange?.(true);
		},
		[onOpenChange],
	);

	// ── Закрытие по клику вне ────────────────────────────────────────────────
	// Radix зовёт onOpenChange(false) на нажатие вне окна (и на Escape).
	const handleOpenChange = useCallback(
		(next: boolean) => {
			if (next) return;
			setIsOpen(false);
			onOpenChange?.(false);
		},
		[onOpenChange],
	);

	const handleColorChange = useCallback((newColor: string) => {
		setLocalColor(newColor);

		const now = Date.now();
		if (now - lastEmitRef.current >= THROTTLE_MS) {
			lastEmitRef.current = now;
			onChangeRef.current(newColor);
		} else {
			if (pendingRef.current) clearTimeout(pendingRef.current);
			pendingRef.current = setTimeout(() => {
				lastEmitRef.current = Date.now();
				onChangeRef.current(newColor);
				pendingRef.current = null;
			}, THROTTLE_MS);
		}
	}, []);

	return (
		<div className='relative ml-3 inline-block'>
			<Popover open={isOpen} onOpenChange={handleOpenChange}>
				<PopoverAnchor asChild>
					<div
						ref={buttonRef}
						className='aspect-square shrink-0 cursor-pointer rounded-sm border-[0.5px] border-ws-1'
						style={{ height: `${size}px`, backgroundColor: localColor }}
						onClick={handleOpen}
					/>
				</PopoverAnchor>

				{/* z-index выше окон настроек нод (ModalShell — 9999), как у прежней версии. */}
				<PopoverContent
					side='bottom'
					align='start'
					sideOffset={MARGIN}
					collisionPadding={MARGIN}
					className='z-[99999] w-auto rounded-md p-1'
					// Фокус в пикер не переводим и по уходу фокуса не закрываем: прежняя версия
					// закрывалась только нажатием мыши вне окна.
					onOpenAutoFocus={(e) => e.preventDefault()}
					onCloseAutoFocus={(e) => e.preventDefault()}
					onFocusOutside={(e) => e.preventDefault()}
					// Нажатие на сам образец — не «вне»: окно остаётся открытым, как раньше.
					onPointerDownOutside={(e) => {
						if (buttonRef.current?.contains(e.target as Node)) e.preventDefault();
					}}
					onClick={(e) => e.stopPropagation()}
				>
					<HexColorPicker color={localColor} onChange={handleColorChange} />
				</PopoverContent>
			</Popover>
		</div>
	);
});
