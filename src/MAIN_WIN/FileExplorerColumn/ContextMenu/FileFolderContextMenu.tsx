// components/ContextMenu/FileFolderContextMenu.tsx
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@kit/ui/dropdown-menu';
import { LucideIcon } from 'lucide-react';
import { Fragment, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useGlobalMenu } from './GlobalMenuContext';

export interface ContextMenuItem {
	id: string;
	label: string;
	icon: LucideIcon;
	onClick: () => void;
	dividerBefore?: boolean;
	color?: string;
	disabled?: boolean;
}

interface FileFolderContextMenuProps {
	open: boolean;
	position: { mouseX: number; mouseY: number } | null;
	onClose: () => void;
	items: ContextMenuItem[];
	type: 'file' | 'folder' | 'empty' | 'project';
	menuId: string;
}

export function FileFolderContextMenu({ open, position, onClose, items, type, menuId }: FileFolderContextMenuProps) {
	const { activeMenuId, closeMenu } = useGlobalMenu();

	// Закрываем меню при клике вне его области
	useEffect(() => {
		const handleClickOutside = () => {
			if (open) {
				closeMenu();
				onClose();
			}
		};

		document.addEventListener('click', handleClickOutside);
		document.addEventListener('contextmenu', handleClickOutside);

		return () => {
			document.removeEventListener('click', handleClickOutside);
			document.removeEventListener('contextmenu', handleClickOutside);
		};
	}, [open, closeMenu, onClose]);

	// Меню есть у каждой строки колонки, поэтому закрытое не рисуем вовсе (как MUI Menu).
	if (!open || position === null) return null;

	// Глобальные горячие клавиши (useKeyboardShortcut) молчат, пока фокус в модальном окне. Меню —
	// role="menu", а не диалог, поэтому клавиши из меню дальше не пускаем: иначе Enter на пункте
	// заодно запускал бы переименование выделенной строки, а стрелки двигали бы выделение в колонке.
	const stopKeys = (e: React.KeyboardEvent) => e.stopPropagation();

	return (
		<DropdownMenu open onOpenChange={(next) => !next && onClose()}>
			{/* Якорь — невидимая точка в месте клика. В портале: position: fixed внутри строки
			    с transform (сортировка dnd-kit) считался бы от строки, а не от окна. */}
			{createPortal(
				<DropdownMenuTrigger asChild>
					<span aria-hidden className='pointer-events-none fixed h-0 w-0' style={{ left: position.mouseX, top: position.mouseY }} />
				</DropdownMenuTrigger>,
				document.body,
			)}
			<DropdownMenuContent
				side='bottom'
				align='start'
				sideOffset={0}
				// z — как у MUI Menu: выше ручек ресайза колонок (z 100/300) и прочих слоёв окна.
				className='z-[1300] min-w-[200px]'
				// Фокус после закрытия не возвращаем на якорь: «Переименовать» сразу ставит фокус в поле,
				// и возврат фокуса следом закрыл бы его (onBlur сохраняет и выходит из правки).
				onCloseAutoFocus={(e) => e.preventDefault()}
				onKeyDown={stopKeys}
				onKeyUp={stopKeys}
			>
				{items.map((item) => {
					const IconComponent = item.icon;
					return (
						<Fragment key={item.id}>
							{item.dividerBefore && <DropdownMenuSeparator className='bg-border' />}
							<DropdownMenuItem
								disabled={item.disabled}
								onSelect={() => {
									if (item.disabled) return;
									item.onClick();
									onClose();
								}}
								// Radix выбирает пункт и по отпусканию кнопки без нажатия на нём. Меню открывается
								// под курсором (у края окна оно сдвигается на курсор), и отпускание той же кнопки,
								// что открыла меню, срабатывало бы как выбор. Выбор — только настоящим кликом или
								// клавишей, как у MUI Menu.
								onPointerUp={(e) => e.preventDefault()}
								// Цвет пункта (красное «Удалить») приходит из описания меню.
								style={item.color ? { color: item.color } : undefined}
								className='text-sm focus:bg-ws-1/10 focus:text-popover-foreground data-[disabled]:opacity-40'
							>
								<IconComponent />
								{item.label}
							</DropdownMenuItem>
						</Fragment>
					);
				})}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
