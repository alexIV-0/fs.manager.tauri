// Всплывающее окно, привязанное к элементу из состояния — замена MUI `Popover anchorEl={…}`
// на @kit/ui/popover (openspec/changes/move-node-win-to-tailwind, задача 6.1).
//
// Зачем не PopoverTrigger: редакторы хранят «от какой кнопки открыто» в состоянии
// (`anchor: HTMLElement | null`), а кнопки панели сами решают, когда открыть, — и на
// mousedown гасят уход фокуса из поля. Radix умеет привязываться к готовому элементу
// через `virtualRef`; открыто — пока `anchor` не null.
//
// Фокус в окно не переводится и обратно на кнопку не возвращается: иначе текстовое поле
// редактора теряет выделение, по которому работает команда. z-index — выше окон настроек
// нод (ModalShell — 9999): редакторы живут и там.
import type { ReactNode } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@kit/ui/popover';
import { cn } from '@kit/ui/cn';

interface AnchoredPopoverProps {
	anchor: HTMLElement | null;
	onClose: () => void;
	className?: string;
	children: ReactNode;
}

export function AnchoredPopover({ anchor, onClose, className, children }: AnchoredPopoverProps) {
	return (
		<Popover
			open={!!anchor}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			{anchor && <PopoverAnchor virtualRef={{ current: anchor }} />}
			<PopoverContent
				side='bottom'
				align='start'
				collisionPadding={8}
				className={cn('z-[99999] w-auto p-0', className)}
				onOpenAutoFocus={(e) => e.preventDefault()}
				onCloseAutoFocus={(e) => e.preventDefault()}
				// Нажатие на ту же кнопку — не «вне»: иначе окно закрылось бы и тут же открылось
				// заново её обработчиком (мигание).
				onPointerDownOutside={(e) => {
					if (anchor?.contains(e.target as Node)) e.preventDefault();
				}}
			>
				{children}
			</PopoverContent>
		</Popover>
	);
}

export default AnchoredPopover;
