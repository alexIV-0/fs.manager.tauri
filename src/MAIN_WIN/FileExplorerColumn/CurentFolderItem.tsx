import { prefetchDir } from '@/Store/helpers/readDirContent';
import { clipboardFs_store } from '@/Store/MainWin/clipboardFs_store';
import { Input } from '@kit/ui/input';
import { cn } from '@kit/ui/cn';
import { Folder } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { FileFolderContextMenu } from './ContextMenu/FileFolderContextMenu';
import { useContextMenu } from '../hooks/useContextMenu';
import { menuSelection, useMenuItems } from '../hooks/useMenuItems';
import { useEditableField } from '@/hooks/useEditableField';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';
import {
	copyPath,
	copyToClipboardFs,
	cutToClipboardFs,
	deleteItems,
	pasteFromClipboardFs,
	renameFolder,
	showInFinder,
	createFolder,
} from '@/PROCESSING/utils/fileSystemActions';
import { joinPath } from '@/Utils/joinPath';
import { dirname } from '@/Utils/path';
import { StorageBadge } from '@/MAIN_WIN/Storage/StorageBadge';
import { downloadFolder, uploadFolder } from '@/MAIN_WIN/Storage/bulkActions';
import { storageSelectionItems } from '@/MAIN_WIN/Storage/useStorageMenuItems';
import { selectionTargets } from '@/Store/MainWin/useColumnView_store';
import type { FileItem } from '@/Store/helpers/readDirContent';
import { handleDragOutMouseDown } from '@/Utils/dragOut';
import { safeFileName } from '@kit/utils/safeFileName';

interface CurentFolderItemProps {
	name: string;
	path: string;
	isSelected: boolean;
	isActiveSelection?: boolean;
	isMultiSelected?: boolean;
	rename?: boolean;
	onSelect: () => void;
	onMultiSelectToggle?: () => void;
	onMultiSelectRange?: () => void;
	onRenamed?: (oldName: string, newName: string) => void;
	/** Агрегат по поддереву в облачном зеркале. У локальных папок поля нет. */
	storage?: import('@/Store/helpers/readDirContent').FileItem['storage'];
}

export function CurentFolderItem({
	name,
	path,
	storage,
	isSelected,
	isActiveSelection = true,
	isMultiSelected,
	rename = true,
	onSelect,
	onMultiSelectToggle,
	onMultiSelectRange,
	onRenamed,
}: CurentFolderItemProps) {
	const { isEditing, startEditing, inputProps } = useEditableField({
		initialValue: name,
		// Запрещённые для файловых систем знаки — по смыслу (`19:30` → `19.30`), kit/utils/safeFileName.ts.
		sanitize: (value, final) => safeFileName(value, { final }),
		// Выделено имя целиком, стрелки — на край выделения.
		select: 'all',
		onSave: async (newName) => {
			const parentDir = dirname(path);
			const newPath = joinPath(parentDir, newName);
			await renameFolder(path, newPath, onRenamed);
		},
	});

	const listItemRef = useRef<HTMLLIElement>(null);

	// Enter/F2 на выделенном элементе — начать переименование
	useKeyboardShortcut({
		key: ['Enter', 'F2'],
		enabled: isSelected,
		skipOnInput: true,
		callback: (e) => {
			e.preventDefault();
			setTimeout(() => startEditing(), 0);
		},
	});

	const menuId = `folder-${path}`;
	const { menuPosition, handleContextMenu, handleMenuClose, isMenuOpen } = useContextMenu(menuId);

	const hasClipboard = clipboardFs_store((s) => s.type !== null && s.paths.length > 0);
	const isCut = clipboardFs_store((s) => s.type === 'cut' && s.paths.includes(path));

	// Строка, по которой кликнули, — в том же виде, что и строки в колонке.
	const me: FileItem = useMemo(() => ({ name, path, isDir: true, storage }), [name, path, storage]);

	// На что подействует меню. Считается в момент ОТКРЫТИЯ, а не при отрисовке:
	// строки мемоизированы (`DraggableFolderItem` сравнивает пропсы вручную), и уже
	// выделенная строка не перерисовывается, когда к выделению добавляют соседнюю, —
	// посчитанный в рендере список остался бы коротким.
	const [targets, setTargets] = useState<FileItem[] | null>(null);
	const acting = targets ?? [me];
	const selection = menuSelection(acting);
	const actingPaths = acting.map((t) => t.path);

	const menuItems = useMenuItems({
		type: 'folder',
		selection,
		onRename: () => {
			handleMenuClose();
			// Откладываем до следующего тика, чтобы меню успело закрыться,
			// иначе autoFocus на поле немедленно потеряет фокус и onBlur скроет поле
			setTimeout(() => startEditing(), 0);
		},
		// Несколько путей — по строке на каждый: так их вставляют в терминал и в чат.
		onCopyPath: () => copyPath(actingPaths.join('\n')),
		// Системе показываем ОДНУ папку: десять окон Finder'а никто не просил.
		onShowInFinder: () => showInFinder(actingPaths[0]),
		onDelete: () => void deleteItems(actingPaths),
		// Создать и вставить можно только в ОДНУ папку — при выделении пункты серые.
		onCreateFolder: () => createFolder(path),
		onCopy: () => copyToClipboardFs(actingPaths),
		onCut: () => cutToClipboardFs(actingPaths),
		onPaste: () => pasteFromClipboardFs(path),
		hasClipboard,
	});

	// Облачные пункты — только у строк зеркала. Признак «облачная» берём из наличия
	// данных каталога у строки: они появляются только у того, что пришло из зеркала.
	const allMenuItems = [...menuItems, ...storageSelectionItems(acting)];

	// Клик по значку папки = рекурсивное действие над всем поддеревом, поэтому оно
	// всегда спрашивает подтверждение с числами (`bulkActions`). Там, где внутри
	// конфликт или ошибка, клика нет: массово это не решается, надо зайти внутрь.
	const aggregate = storage?.aggregate;
	const badgeAction = useMemo(() => {
		if (aggregate === 'allCloud' || aggregate === 'mixed') {
			return {
				hint: 'нажмите, чтобы скачать папку целиком',
				run: () => void downloadFolder(path),
			};
		}
		if (aggregate === 'needsUpload') {
			return {
				hint: 'нажмите, чтобы отправить незалитое в облако',
				run: () => void uploadFolder(path),
			};
		}
		return null;
	}, [aggregate, path]);

	return (
		<>
			<li
				ref={listItemRef}
				data-item-path={path}
				onContextMenu={(e) => {
					const t = selectionTargets(me);
					setTargets(t);
					// Клик по строке ВНЕ выделения — обычный выбор одной строки; клик
					// внутри выделения его не ломает.
					handleContextMenu(e, t.length > 1 ? undefined : onSelect);
				}}
				onMouseEnter={() => prefetchDir(path)}
				className={cn(
					'relative flex h-[34px] w-full items-center transition-colors duration-100',
					// Наведение заменяет подсветку выбора бледной — как было в MUI-версии.
					isMultiSelected
						? 'bg-primary/20 outline outline-1 outline-primary/40 hover:bg-primary/25'
						: cn(isSelected ? (isActiveSelection ? 'bg-primary/30' : 'bg-ws-3/[0.22]') : 'bg-transparent', 'hover:bg-ws-1/[0.04]'),
				)}
			>
				<div
					role='button'
					tabIndex={0}
					onClick={(e) => {
						if (e.shiftKey) {
							e.preventDefault();
							onMultiSelectRange?.();
						} else if (e.ctrlKey || e.metaKey) {
							e.preventDefault();
							onMultiSelectToggle?.();
						} else {
							onSelect();
						}
					}}
					className='flex min-w-0 flex-1 items-center gap-2 px-4 py-1 outline-none hover:bg-ws-1/[0.08] focus-visible:bg-ws-1/[0.12]'
				>
					<Folder
						size={24}
						className={cn(
							'folder-icon shrink-0 transition-opacity duration-200',
							isSelected && isActiveSelection ? 'fill-primary text-primary' : 'fill-ws-2 text-ws-2',
							isCut ? 'opacity-40' : 'opacity-100',
						)}
					/>

					{isEditing && rename ? (
						<Input
							{...inputProps}
							onKeyDown={(e) => {
								inputProps.onKeyDown(e);
								e.stopPropagation();
							}}
							onClick={(e) => e.stopPropagation()}
							className='h-7 min-w-0 flex-1 px-1 py-0 text-base md:text-base'
						/>
					) : (
						<span
							className={cn(
								'min-w-0 flex-auto cursor-pointer truncate text-[1.2rem] transition-[color,opacity] duration-200',
								isSelected ? 'font-semibold text-primary' : 'font-normal text-ws-1/85',
								isSelected && isActiveSelection ? 'hover:text-primary-hover' : 'hover:text-ws-1',
								isCut ? 'opacity-40' : 'opacity-100',
							)}
						>
							{name}
						</span>
					)}

					{/* Агрегат поддерева: сразу видно, скачана папка целиком или нет.
					    Значок ещё и нажимается — это самый короткий путь «забери мне
					    эту папку», ради которого раньше приходилось обходить каждый файл. */}
					{storage?.aggregate && (
						<StorageBadge
							aggregate={storage.aggregate}
							onAction={badgeAction?.run}
							actionHint={badgeAction?.hint}
						/>
					)}
				</div>
			</li>

			<FileFolderContextMenu
				menuId={menuId}
				type='folder'
				position={menuPosition}
				open={isMenuOpen}
				onClose={handleMenuClose}
				items={allMenuItems}
			/>
		</>
	);
}
