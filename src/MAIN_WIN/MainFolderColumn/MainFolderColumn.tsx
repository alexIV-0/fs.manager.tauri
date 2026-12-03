import { mainFolders_stor } from '@/Store/MainWin/mainFolders_store';
import { commands, unwrap } from '@/Utils/specta';
import { options_store } from '@/Store/MainWin/options_store';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { restrictToParentElement } from '@dnd-kit/modifiers';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { ChevronDown, ChevronUp, Cloud, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { setActiveFolders_store } from '@/Store/MainWin/activeFolder_store';
import { useColumnFocus_store } from '@/Store/MainWin/columnFocus_store';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';
import { columnBorder } from '../columnFocusStyle';
import { isScanningStore } from '@/Store/MainWin/isScaning_store';

import { ownerDisplayName, storage_store } from '@/Store/MainWin/storage_store';
import { AddOnlineFolderDialog } from '../Storage/AddOnlineFolderDialog';
import { FolderItem } from './FolderItem';
import { SortableItem } from './SortableItem';
import { COLUMN_BOX, COLUMN_BOTTOM_BAR, COLUMN_ICON_BUTTON, COLUMN_LIST, COLUMN_LIST_BOX, COLUMN_RESIZE_HANDLE, COLUMN_TEXT_BUTTON, COLUMN_TOP_BAR } from './columnClasses';

export function MainFolderColumn() {
	const { optionsObj, updateOptions } = options_store();
	const { isScanning } = isScanningStore();
	const { mainFolderArr, moveFolderInMainArr, addFolderToMainArr, updateParameters } = mainFolders_stor();

	const [onOffVal, setOnOffVal] = useState(true);
	const [sortMode, setSortMode] = useState<'asc' | 'desc' | 'manual'>('manual');
	const [isResizing, setIsResizing] = useState(false);
	const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
	const [scrollToFolderId, setScrollToFolderId] = useState<string | null>(null);
	const [filter, setFilter] = useState('');
	const [addOnlineOpen, setAddOnlineOpen] = useState(false);

	const getBasename = (p: string) => p.replace(/\\/g, '/').split('/').pop() || p;

	// Фильтр по колонке. Именно по колонке, а не по всему хранилищу: кросс-проектный
	// поиск уже есть в отдельной модалке, и дублировать его тут значит сделать
	// непонятными оба.
	// У облачной папки владельца ищем и по команде (или «Личное») — она видна в строке.
	const ownerTeams = storage_store((s) => s.ownerTeams);
	const matches = (name: string) => {
		const q = filter.trim().toLowerCase();
		if (!q) return true;
		const team = ownerTeams[name.toLowerCase()];
		const hay = team === undefined ? name : `${ownerDisplayName(name, team)} ${team ?? 'Личное'}`;
		return hay.toLowerCase().includes(q);
	};

	const sortedFolders =
		sortMode === 'asc'
			? [...mainFolderArr].sort((a, b) => getBasename(a.path).localeCompare(getBasename(b.path)))
			: sortMode === 'desc'
				? [...mainFolderArr].sort((a, b) => getBasename(b.path).localeCompare(getBasename(a.path)))
				: mainFolderArr;

	const displayedFolders = sortedFolders.filter((f) => matches(getBasename(f.path)));

	const cycleSortMode = () => {
		setSortMode((prev) => (prev === 'manual' ? 'asc' : prev === 'asc' ? 'desc' : 'manual'));
	};
	const { activeMainFolder, activeProjectFolder, setActiveProjectFolder, setMainFolderId } = setActiveFolders_store();
	const boxRef = useRef<HTMLDivElement>(null);

	// Хранилище подключено — значит кнопку «добавить онлайн папку» есть смысл
	// показывать. Отдельной секции для облачных папок нет: они лежат в общем
	// списке и ведут себя как все остальные, отличаясь только значком.
	const storageStatus = storage_store((s) => s.status);

	// ==============================
	// 🔹 Навигация с клавиатуры (когда фокус на главной колонке)
	// ==============================
	const isFocused = () => useColumnFocus_store.getState().focusedColumn === 'main';
	const isColumnFocused = useColumnFocus_store((s) => s.focusedColumn === 'main');

	const moveMainSelection = (delta: number) => {
		if (displayedFolders.length === 0) return;
		const curIdx = displayedFolders.findIndex((f) => f.id === activeMainFolder);
		const nextIdx = curIdx === -1 ? 0 : Math.min(displayedFolders.length - 1, Math.max(0, curIdx + delta));
		const next = displayedFolders[nextIdx];
		setMainFolderId(next.id);
		setActiveFolders_store.getState().setScrollToMainFolder(next.id);
	};

	useKeyboardShortcut({
		key: 'ArrowDown',
		skipOnInput: true,
		callback: (e) => {
			if ((e as any).__navHandled || !isFocused()) return;
			e.preventDefault();
			(e as any).__navHandled = true;
			moveMainSelection(1);
		},
	});

	useKeyboardShortcut({
		key: 'ArrowUp',
		skipOnInput: true,
		callback: (e) => {
			if ((e as any).__navHandled || !isFocused()) return;
			e.preventDefault();
			(e as any).__navHandled = true;
			moveMainSelection(-1);
		},
	});

	useKeyboardShortcut({
		key: 'ArrowRight',
		skipOnInput: true,
		callback: (e) => {
			if ((e as any).__navHandled || !isFocused()) return;
			e.preventDefault();
			(e as any).__navHandled = true;
			useColumnFocus_store.getState().setFocusedColumn('project');
		},
	});

	const sensors = useSensors(
		useSensor(PointerSensor, {
			activationConstraint: {
				distance: 5, // 👈 drag активируется только после движения на 5px
			},
		}),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	);

	const handleFolderClick = (id: string) => {
		setActiveFolderId(id);
		setScrollToFolderId(id);
	};

	const onOffAllAutomation = () => {
		mainFolderArr.forEach((folder: any) => {
			updateParameters({ id: folder.id, active: onOffVal });
		});
		setOnOffVal(!onOffVal);
	};

	// const openOptions = () => {
	//     setOpen(true);
	// };

	// const handleClose = () => {
	//     setOpen(false);
	// };

	const addNewFolder = async () => {
		try {
			const folderPaths = unwrap(await commands.selectFolders({ multiSelect: true }));
			if (folderPaths && Array.isArray(folderPaths) && folderPaths.length > 0) {
				// Отсекаем уже добавленные пути — одну и ту же папку нельзя держать в списке дважды.
				const norm = (p: string) => p.replace(/\/+$/, '');
				const existing = new Set(mainFolders_stor.getState().mainFolderArr.map((f) => norm(f.path)));
				const newPaths = folderPaths.filter((p) => !existing.has(norm(p)));
				const skipped = folderPaths.length - newPaths.length;
				if (skipped > 0) {
					console.warn(`Пропущено уже добавленных папок: ${skipped} из ${folderPaths.length}`);
				}
				if (newPaths.length === 0) return;

				for (const folderPath of newPaths) {
					addFolderToMainArr(folderPath);
				}

				const batch = unwrap(await commands.listSubfolders(newPaths)) as unknown as Record<string, string[]>;

				const { mainFolderArr, updateParameters } = mainFolders_stor.getState();
				for (const folderPath of newPaths) {
					const foldersArr = (batch?.[folderPath] ?? []).slice();
					foldersArr.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
					const newMain = mainFolderArr.find((f) => f.path === folderPath);
					if (newMain) {
						updateParameters({ id: newMain.id, projectFolders: foldersArr });
					}
				}

				const latest = mainFolders_stor.getState().mainFolderArr;
				setMainFolderId(latest[latest.length - 1].id);
			}
		} catch (error) {
			console.error('Ошибка при выборе папок:', error);
		}
	};

	const handleDragEnd = (event: any) => {
		const { active, over } = event;
		if (!over || active.id === over.id) return;

		if (sortMode !== 'manual') {
			const oldIndex = displayedFolders.findIndex((f) => f.id === active.id);
			const newIndex = displayedFolders.findIndex((f) => f.id === over.id);
			if (oldIndex === -1 || newIndex === -1) return;
			const updated = [...displayedFolders];
			const [moved] = updated.splice(oldIndex, 1);
			updated.splice(newIndex, 0, moved);
			setSortMode('manual');
			mainFolders_stor.setState({ mainFolderArr: updated });
		} else {
			const oldIndex = mainFolderArr.findIndex((folder) => folder.id === active.id);
			const newIndex = mainFolderArr.findIndex((folder) => folder.id === over.id);
			moveFolderInMainArr(oldIndex, newIndex);
		}
	};

	const startResizing = (e: React.MouseEvent) => {
		e.preventDefault();
		setIsResizing(true);
	};

	const stopResizing = () => {
		setIsResizing(false);
	};

	const resize = (e: MouseEvent) => {
		if (!isResizing || !boxRef.current) return;
		const newWidth = e.clientX - boxRef.current.getBoundingClientRect().left;
		if (newWidth > 100) {
			updateOptions('mainFolderWidth', newWidth);
		}
	};

	useEffect(() => {
		if (isResizing) {
			document.addEventListener('mousemove', resize);
			document.addEventListener('mouseup', stopResizing);
		} else {
			document.removeEventListener('mousemove', resize);
			document.removeEventListener('mouseup', stopResizing);
		}
		return () => {
			document.removeEventListener('mousemove', resize);
			document.removeEventListener('mouseup', stopResizing);
		};
	}, [isResizing]);

	return (
		<div
			ref={boxRef}
			onMouseDown={() => useColumnFocus_store.getState().setFocusedColumn('main')}
			className={cn(
				COLUMN_BOX,
				// Фокусная колонка рисуется поверх соседних, чтобы её голубая рамка
				// перекрывала серую рамку соседа на стыке (колонки сдвинуты на -1px).
				isColumnFocused ? 'z-[2]' : 'z-[1]',
			)}
			style={{
				width: optionsObj.mainFolderWidth,
				// Рамка меняет цвет, когда колонка в фокусе (см. columnFocusStyle.ts)
				border: columnBorder(isColumnFocused),
				// pointerEvents: isScanning ? 'none' : 'auto',
			}}
		>
			<div className={cn(COLUMN_TOP_BAR, 'flex flex-row')}>
				<Button variant='ghost' onClick={onOffAllAutomation} className={cn(COLUMN_TEXT_BUTTON, 'w-full flex-1 px-0.5')}>
					on/off all
				</Button>
				<Button variant='ghost' size='icon' className={cn(COLUMN_ICON_BUTTON, 'mx-2.5')} onClick={cycleSortMode} disabled={isScanning}>
					{sortMode === 'manual' ? (
						<span className='select-none text-[0.8125rem] font-bold leading-none'>M</span>
					) : sortMode === 'asc' ? (
						<ChevronDown size={20} />
					) : (
						<ChevronUp size={20} />
					)}
				</Button>
			</div>

			<div className='relative shrink-0'>
				<Search size={12} strokeWidth={1} className='pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 opacity-40' />
				<Input
					value={filter}
					onChange={(e) => setFilter(e.target.value)}
					placeholder='фильтр'
					className='h-[28px] py-0 pl-6 pr-6 text-xs md:text-xs'
				/>
				{filter ? (
					<X
						size={12}
						strokeWidth={1}
						className='absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer opacity-50'
						onClick={() => setFilter('')}
					/>
				) : null}
			</div>

			<div className={COLUMN_LIST_BOX}>
				<DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd} modifiers={[restrictToParentElement]}>
					<SortableContext items={displayedFolders} strategy={verticalListSortingStrategy}>
						<ul className={COLUMN_LIST}>
							{displayedFolders.map((folder) => (
								<SortableItem key={folder.id} id={folder.id}>
									<FolderItem obj={folder} isActive={folder.id === activeMainFolder} />
								</SortableItem>
							))}
						</ul>
					</SortableContext>
				</DndContext>
			</div>

			{/* Две кнопки добавления одинаковой ширины. Отдельной кнопки обновления
			    здесь нет намеренно: у каждой папки своя, на строке при наведении, и
			    для облачной она заодно обновляет каталог.

			    Без подключённого хранилища облачной кнопки нет совсем (раньше висела
			    погашенной): тому, кто облаком не пользуется, она не объясняет ничего,
			    а «+ папка» при этом занимает всю ширину. */}
			<div className={cn(COLUMN_BOTTOM_BAR, 'flex items-center')}>
				<Tooltip>
					<TooltipTrigger asChild>
						<span className='flex flex-1'>
							<Button variant='ghost' onClick={addNewFolder} className={cn(COLUMN_TEXT_BUTTON, 'min-w-0 flex-1 p-0')} disabled={isScanning}>
								+ папка
							</Button>
						</span>
					</TooltipTrigger>
					<TooltipContent side='top' className='text-xs'>
						Добавить локальную папку с диска
					</TooltipContent>
				</Tooltip>

				{storageStatus.connected && (
					<Tooltip>
						<TooltipTrigger asChild>
							<span className='flex flex-1'>
								<Button
									variant='ghost'
									onClick={() => setAddOnlineOpen(true)}
									className={cn(COLUMN_TEXT_BUTTON, 'min-w-0 flex-1 p-0')}
									disabled={isScanning}
								>
									<Cloud size={13} strokeWidth={1} />
									+ из облака
								</Button>
							</span>
						</TooltipTrigger>
						<TooltipContent side='top' className='text-xs'>
							Добавить папку из облака
						</TooltipContent>
					</Tooltip>
				)}
			</div>

			<AddOnlineFolderDialog open={addOnlineOpen} onClose={() => setAddOnlineOpen(false)} />
			<div className={COLUMN_RESIZE_HANDLE} onMouseDown={startResizing} />
		</div>
	);
}
