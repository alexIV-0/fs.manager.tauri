import { typeOfFile_store } from '@/Store/MainWin/pathPattern_store';
import { clipboardFs_store } from '@/Store/MainWin/clipboardFs_store';
import { Input } from '@kit/ui/input';
import { cn } from '@kit/ui/cn';
import { File, FileAudio, FileBadge2, FileImage, FileKey2, FileSpreadsheet, FileText, FileType2, FileVideo, FolderOpenDot } from 'lucide-react';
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
	openFile,
	pasteFromClipboardFs,
	renameFile,
	showInFinder,
} from '@/PROCESSING/utils/fileSystemActions';
import { joinPath } from '@/Utils/joinPath';
import { dirname } from '@/Utils/path';
import { selectionTargets } from '@/Store/MainWin/useColumnView_store';
import type { FileItem } from '@/Store/helpers/readDirContent';
import { handleDragOutMouseDown } from '@/Utils/dragOut';
import { StorageBadge } from '@/MAIN_WIN/Storage/StorageBadge';
import { SyncChoice } from '@/MAIN_WIN/Storage/SyncChoice';
import { идётПередача, нуженВыбор, pullFromCloud, pushToCloud } from '@/MAIN_WIN/Storage/fileActions';
import { storageSelectionItems } from '@/MAIN_WIN/Storage/useStorageMenuItems';
import { safeFileName } from '@kit/utils/safeFileName';

interface CurrentFileItemProps {
	name: string;
	path: string;
	isSelected: boolean;
	isActiveSelection?: boolean;
	isMultiSelected?: boolean;
	onSelect: () => void;
	onMultiSelectToggle?: () => void;
	onMultiSelectRange?: () => void;
	onRenamed?: (oldName: string, newName: string) => void;
	/** Состояние в облачном зеркале. Есть только у записей из зеркала — у обычных
	    локальных файлов поля нет, и строка выглядит ровно как раньше. */
	storage?: import('@/Store/helpers/readDirContent').FileItem['storage'];
}

export function CurrentFileItem({
	name,
	path,
	storage,
	isSelected,
	isActiveSelection = true,
	isMultiSelected,
	onSelect,
	onMultiSelectToggle,
	onMultiSelectRange,
	onRenamed,
}: CurrentFileItemProps) {
	const { isEditing, startEditing, inputProps } = useEditableField({
		initialValue: name,
		// Запрещённые для файловых систем знаки — по смыслу (`19:30` → `19.30`), kit/utils/safeFileName.ts.
		sanitize: (value, final) => safeFileName(value, { final }),
		// Выделено имя до расширения, стрелки — на край выделения.
		select: 'name',
		onSave: async (newName) => {
			const parentPath = dirname(path);
			const newPath = joinPath(parentPath, newName);
			await renameFile(path, newPath, onRenamed);
		},
	});

	const listItemRef = useRef<HTMLLIElement>(null);

	// Enter/F2 на выделенном файле — начать переименование
	useKeyboardShortcut({
		key: ['Enter', 'F2'],
		enabled: isSelected,
		skipOnInput: true,
		callback: (e) => {
			e.preventDefault();
			setTimeout(() => startEditing(), 0);
		},
	});

	const menuId = `file-${path}`;
	const { menuPosition, handleContextMenu, handleMenuClose, isMenuOpen } = useContextMenu(menuId);

	const hasClipboard = clipboardFs_store((s) => s.type !== null && s.paths.length > 0);
	const isCut = clipboardFs_store((s) => s.type === 'cut' && s.paths.includes(path));

	// Строка, по которой кликнули, — в том же виде, что и строки в колонке.
	const me: FileItem = useMemo(() => ({ name, path, isDir: false, storage }), [name, path, storage]);

	// На что подействует меню. Считается в момент ОТКРЫТИЯ, а не при отрисовке:
	// строки мемоизированы (`DraggableFileItem` сравнивает пропсы вручную), и уже
	// выделенная строка не перерисовывается, когда к выделению добавляют соседнюю, —
	// посчитанный в рендере список остался бы коротким.
	const [targets, setTargets] = useState<FileItem[] | null>(null);
	const acting = targets ?? [me];
	const selection = menuSelection(acting);
	const actingPaths = acting.map((t) => t.path);

	// Вставить рядом (в ту же папку что и файл)
	const handlePaste = async () => {
		const parentPath = dirname(path);
		await pasteFromClipboardFs(parentPath);
	};

	const menuItems = useMenuItems({
		type: 'file',
		selection,
		onOpen: () => {
			for (const p of actingPaths) void openFile(p);
		},
		onRename: () => {
			handleMenuClose();
			setTimeout(() => startEditing(), 0);
		},
		// Несколько путей — по строке на каждый: так их вставляют в терминал и в чат.
		onCopyPath: () => copyPath(actingPaths.join('\n')),
		// Системе показываем ОДИН элемент: десять окон Finder'а никто не просил.
		onShowInFinder: () => showInFinder(actingPaths[0]),
		onDelete: () => void deleteItems(actingPaths),
		onCopy: () => copyToClipboardFs(actingPaths),
		onCut: () => cutToClipboardFs(actingPaths),
		onPaste: handlePaste,
		hasClipboard,
	});

	// Облачные действия добавляются к обычному меню, а не заменяют его: облачный
	// файл — тот же файл, отличаются только три действия.
	const allMenuItems = [...menuItems, ...storageSelectionItems(acting)];

	// Клик по значку — самое очевидное действие для этого состояния, и только оно.
	// Там, где сторон две (расхождение), угадывать за человека нельзя: выбор
	// остаётся стрелкам, которые стоят рядом.
	const badgeAction = useMemo(() => {
		const st = storage?.state;
		if (!st || идётПередача(st) || нуженВыбор(st)) return null;
		if (st === 'cloud') {
			return { hint: 'нажмите, чтобы скачать', run: () => void pullFromCloud(path, st) };
		}
		if (st === 'localOnly') {
			return { hint: 'нажмите, чтобы отправить в облако', run: () => void pushToCloud(path, st) };
		}
		return null;
	}, [storage?.state, path]);

	const { type: detectedType, color: iconColor } = useMemo(() => {
		const fileTypes = typeOfFile_store.getState().patternStore;
		const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() : '';
		const matchedType = fileTypes.find((t) => t.path.length > 0 && t.path.some((p) => p.toLowerCase() === ext));

		if (!matchedType) return { type: 'other', color: '#838bffff' };

		return {
			type: matchedType.id,
			color: matchedType.color || '#838bffff',
		};
	}, [name]);

	const getIconByType = () => {
		const iconProps = { style: { flexShrink: 0, opacity: isCut ? 0.4 : 1, transition: 'opacity 0.2s ease' }, size: 22, color: iconColor };

		switch (detectedType) {
			case 'video':
				return <FileVideo {...iconProps} />;
			case 'audio':
				return <FileAudio {...iconProps} />;
			case 'image':
				return <FileImage {...iconProps} />;
			case 'text':
				return <FileText {...iconProps} />;
			case 'title':
				return <FileType2 {...iconProps} />;
			case 'xlsx':
				return <FileSpreadsheet {...iconProps} />;
			case 'aep':
				return <FileKey2 {...iconProps} />;
			case 'moho':
				return <FileBadge2 {...iconProps} />;
			case 'folders':
				return <FolderOpenDot {...iconProps} />;
			default:
				return <File {...iconProps} />;
		}
	};

	return (
		<>
			<li
				ref={listItemRef}
				data-item-path={path}
				onContextMenu={(e) => {
					const t = selectionTargets(me);
					setTargets(t);
					// Клик по строке ВНЕ выделения — обычный выбор одной строки (выделение
					// снимется сам `onSelect`). Клик внутри выделения его не ломает.
					handleContextMenu(e, t.length > 1 ? undefined : onSelect);
				}}
				className={cn(
					'relative flex h-[34px] w-full items-center transition-colors duration-100',
					// Наведение заменяет подсветку выбора бледной — как было в MUI-версии.
					isMultiSelected
						? 'bg-primary/20 outline outline-1 outline-primary/40 hover:bg-primary/25'
						: cn(isSelected ? (isActiveSelection ? 'bg-primary/30' : 'bg-ws-1/[0.08]') : 'bg-transparent', 'hover:bg-ws-1/[0.04]'),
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
					onDoubleClick={() => openFile(path)}
					className='flex min-h-8 min-w-0 flex-1 items-center gap-2 px-4 py-0.5 outline-none hover:bg-ws-1/[0.08] focus-visible:bg-ws-1/[0.12]'
				>
					{getIconByType()}

					{isEditing ? (
						<Input
							{...inputProps}
							onKeyDown={(e) => {
								inputProps.onKeyDown(e);
								e.stopPropagation();
							}}
							className='h-7 min-w-0 flex-1 px-1 py-0 text-base md:text-base'
						/>
					) : (
						<span
							className={cn(
								'min-w-0 flex-auto cursor-pointer truncate text-[1.2rem] text-ws-2 transition-[color,opacity] duration-200 hover:text-ws-1',
								isSelected ? 'font-semibold' : 'font-normal',
								isCut ? 'opacity-40' : 'opacity-100',
							)}
						>
							{name}
						</span>
					)}

					{/* Значок состояния — то, чем облачный файл отличается от обычного:
					    видно, лежит он только в облаке или уже синхронизирован.
					    `ml-auto` прижимает значок вправо, чтобы он не лип к имени. */}
					{storage?.state && (
						<div className='ml-auto flex shrink-0 items-center pl-2'>
							{/* Любое расхождение требует ВЫБОРА, а не повтора, — поэтому выбор
							    стоит прямо в строке, рядом со значком, а не спрятан в
							    контекстном меню: иначе строка остаётся уведомлением без выхода. */}
							{нуженВыбор(storage.state) && <SyncChoice path={path} state={storage.state} />}
							<StorageBadge
								state={storage.state}
								pinned={storage.pinned}
								progress={storage.progress}
								error={storage.error}
								onAction={badgeAction?.run}
								actionHint={badgeAction?.hint}
							/>
						</div>
					)}
				</div>
			</li>

			<FileFolderContextMenu
				open={isMenuOpen}
				position={menuPosition}
				onClose={handleMenuClose}
				items={allMenuItems}
				type='file'
				menuId={menuId}
			/>
		</>
	);
}
