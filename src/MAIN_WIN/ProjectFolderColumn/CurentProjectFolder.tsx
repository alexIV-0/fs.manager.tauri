// CurentProjectFolder.tsx
import { cn } from '@kit/ui/cn';
import { COLUMN_BOX } from '../MainFolderColumn/columnClasses';
import { DndContext, DragEndEvent, DragStartEvent, PointerSensor, useSensor, useSensors, DragOverlay } from '@dnd-kit/core';
import { useState, useRef, useEffect } from 'react';
import { DragData } from '../hooks/useDnDContext';
import { Plus } from 'lucide-react';
import { useColumnView_Store } from '@/Store/MainWin/useColumnView_store';
import { useColumnFocus_store } from '@/Store/MainWin/columnFocus_store';
import { columnBorder } from '../columnFocusStyle';
import { options_store } from '@/Store/MainWin/options_store';
import { CurrentFileItem } from '../FileExplorerColumn/CurentFileItem';
import { CurentFolderItem } from '../FileExplorerColumn/CurentFolderItem';
import { UniversalFolderView } from '../FileExplorerColumn/UniversalFolderView';
import { joinPath } from '@/Utils/joinPath';
import { commands, unwrap } from '@/Utils/specta';
import { ensureLocal, isInMirror, moveInCloud } from '@/Utils/storageSeam';
import { invalidateDirCache } from '@/Store/helpers/readDirContent';
import { ensureMirrorDir } from '@/Utils/storageSeam';
import { hydrateForCopy } from '@/Utils/hydrateForCopy';

export function CurentProjectFolder() {
	const [activeItem, setActiveItem] = useState<{
		name: string;
		path: string;
		type: 'file' | 'folder';
	} | null>(null);

	const [dragIntent, setDragIntent] = useState<'move' | 'copy' | null>(null);
	const [multiDragCount, setMultiDragCount] = useState(1);
	const [isResizingHeight, setIsResizingHeight] = useState(false);

	// ✅ ПРАВИЛЬНО - используем хук в компоненте
	const { refreshAffectedColumns } = useColumnView_Store();
	// Рамка всей 3-й колонки подсвечивается, когда в фокусе любая из её панелей (gd/local)
	const isColumnFocused = useColumnFocus_store((s) => s.focusedColumn === 'gd' || s.focusedColumn === 'local');
	const { optionsObj, updateOptions } = options_store();

	const containerRef = useRef<HTMLDivElement>(null);

	const sensors = useSensors(
		useSensor(PointerSensor, {
			activationConstraint: {
				distance: 5,
			},
		}),
	);

	// ==============================
	// 🔹 Ресайз по высоте
	// ==============================
	const startResizingHeight = (e: React.MouseEvent) => {
		e.preventDefault();
		setIsResizingHeight(true);
	};

	const stopResizingHeight = () => setIsResizingHeight(false);

	const resizeHeight = (e: MouseEvent) => {
		if (!isResizingHeight || !containerRef.current) return;
		const containerRect = containerRef.current.getBoundingClientRect();

		const newHeight = e.clientY - containerRect.top;
		if (newHeight > 100 && newHeight < containerRect.height - 100) {
			updateOptions('gdFolderHeight', newHeight);
		}
	};

	useEffect(() => {
		if (!isResizingHeight) return;

		document.addEventListener('mousemove', resizeHeight);
		document.addEventListener('mouseup', stopResizingHeight);

		return () => {
			document.removeEventListener('mousemove', resizeHeight);
			document.removeEventListener('mouseup', stopResizingHeight);
		};
	}, [isResizingHeight]);

	const handleDragStart = (event: DragStartEvent) => {
		const { active, activatorEvent } = event;
		const dragData = active.data.current as DragData;

		const isShiftPressed = activatorEvent instanceof MouseEvent || activatorEvent instanceof PointerEvent ? activatorEvent.shiftKey : false;

		const intent = isShiftPressed ? 'copy' : 'move';
		const multiSelected = useColumnView_Store.getState().instances[dragData.source].multiSelectedPaths;
		const count = multiSelected.length > 0 && multiSelected.includes(dragData.path) ? multiSelected.length : 1;

		setMultiDragCount(count);
		setDragIntent(intent);
		setActiveItem({
			name: dragData.name,
			path: dragData.path,
			type: dragData.type,
		});
	};

	const handleDragEnd = async (event: DragEndEvent) => {
		const { active, over, activatorEvent } = event;

		console.log('[DnD] dragEnd', { activeId: active?.id, overId: over?.id });

		if (!over) {
			console.warn('[DnD] no drop target — drop ignored');
			resetDragState();
			return;
		}

		const dragData = active.data.current as DragData | undefined;
		const dropData = over.data.current as { targetPath: string; targetSource: 'gd' | 'local' } | undefined;

		// Учитываем актуальное состояние shift на момент отпускания —
		// если пользователь зажал/отпустил shift во время перетаскивания,
		// финальное решение copy vs move берём из текущего события.
		const shiftAtEnd =
			activatorEvent instanceof MouseEvent || activatorEvent instanceof PointerEvent
				? (activatorEvent as MouseEvent).shiftKey
				: false;
		const isCopy = shiftAtEnd || dragIntent === 'copy';

		try {
			if (!dragData) {
				console.warn('[DnD] dragData missing — drop ignored', active);
				return;
			}
			if (!dropData) {
				console.warn('[DnD] dropData missing — drop ignored', over);
				return;
			}

			const storeState = useColumnView_Store.getState();
			const multiSelected = storeState.instances[dragData.source].multiSelectedPaths;
			const isDraggingMultiSelected = multiSelected.length > 0 && multiSelected.includes(dragData.path);
			const sources = isDraggingMultiSelected ? multiSelected : [dragData.path];

			// Дроп — то же копирование/перемещение, значит и байты нужны те же: облачная
			// папка существует в каталоге, а на диске её может не быть вовсе, и без
			// гидрации переехала бы пустая структура. Одна пауза на весь дроп, а не по
			// файлу: окно прогресса должно открыться один раз (`HydrateGateOverlay`).
			//
			// Перенос ВНУТРИ облака байтов не требует вовсе — там меняется только папка
			// в каталоге, поэтому такие пути в гидрацию не попадают.
			const целевойВЗеркале = await isInMirror(dropData.targetPath);
			const черезДиск: string[] = [];
			for (const srcPath of sources) {
				if (!isCopy && целевойВЗеркале && (await isInMirror(srcPath))) continue;
				черезДиск.push(srcPath);
			}
			if (черезДиск.length > 0) {
				const готово = await hydrateForCopy(черезДиск, isCopy ? 'Копирование' : 'Перемещение');
				if (готово === false) return;
			}

			if (isDraggingMultiSelected) {
				for (const srcPath of sources) {
					const name = srcPath.split(/[\\/]/).pop() ?? '';
					await handleFileOperation({ ...dragData, path: srcPath, name }, dropData, isCopy);
				}
				storeState.clearMultiSelection(dragData.source);
			} else {
				await handleFileOperation(dragData, dropData, isCopy);
			}
		} finally {
			resetDragState();
		}
	};

	const resetDragState = () => {
		setActiveItem(null);
		setDragIntent(null);
		setMultiDragCount(1);
	};

	const handleFileOperation = async (
		dragData: DragData,
		dropData: { targetPath: string; targetSource: 'gd' | 'local' },
		isCopy: boolean,
	) => {
		try {
			// Локальный dirname вместо IPC — устойчив к расхождениям POSIX/UNC
			// и убирает шанс упасть на сетевом таймауте перед самой операцией.
			const lastSep = Math.max(dragData.path.lastIndexOf('/'), dragData.path.lastIndexOf('\\'));
			const fromFolder = lastSep > 0 ? dragData.path.substring(0, lastSep) : dragData.path;

			console.log('[DnD] op', {
				op: isCopy ? 'copy' : 'move',
				from: dragData.path,
				fromFolder,
				to: dropData.targetPath,
				dragSource: dragData.source,
				targetSource: dropData.targetSource,
			});

			// Drop в ту же папку — нечего делать
			if (fromFolder === dropData.targetPath) {
				console.log('[DnD] same folder — skip');
				return;
			}

			const pathTo = joinPath(dropData.targetPath, dragData.name);

			// Папка-приёмник может быть облачной и существовать только в каталоге.
			await ensureMirrorDir(dropData.targetPath);

			if (isCopy) {
				// Облачный источник мог быть не скачан — гидратируем (вне зеркала no-op).
				unwrap(await commands.copyItem(await ensureLocal(dragData.path), pathTo, { overwrite: true }));
			} else {
				// Внутри облака перенос идёт через каталог — 0 байт и связь не рвётся.
				// `pathTo` это итоговый путь, переносу нужна папка-приёмник.
				// Папка-приёмник здесь известна напрямую: это цель дропа.
				if (!(await moveInCloud(dragData.path, dropData.targetPath))) {
					unwrap(await commands.moveItem(await ensureLocal(dragData.path), pathTo, { overwrite: true }));
				}
			}

			// Сбрасываем кэш для папок, которых коснулась операция —
			// без этого refreshColumn вернёт устаревший cached список и UI не обновится.
			invalidateDirCache(fromFolder);
			invalidateDirCache(dropData.targetPath);

			// Обновляем оба экземпляра (gd и local), т.к. перенос мог быть между ними.
			refreshAffectedColumns('gd', [fromFolder, dropData.targetPath]);
			refreshAffectedColumns('local', [fromFolder, dropData.targetPath]);
		} catch (error) {
			console.error('❌ Ошибка при операции с файлом:', error);
		}
	};

	const gdHeight = optionsObj.gdFolderHeight || 300;

	return (
		<DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
			<div
				ref={containerRef}
				className={cn(
					COLUMN_BOX,
					// Сдвиг на -1px: схлопываем стык с колонкой проектов в одну линию.
					'-ml-px flex-1 overflow-hidden',
					isColumnFocused ? 'z-[2]' : 'z-[1]',
					activeItem ? 'cursor-grabbing' : 'cursor-default',
				)}
				style={{
					// Рамка меняет цвет, когда фокус на gd/local (см. columnFocusStyle.ts)
					border: columnBorder(isColumnFocused),
				}}
			>
				{/* GD панель с фиксированной высотой */}
				<div className='shrink-0' style={{ height: gdHeight }}>
					<UniversalFolderView type='gd' containerHeight='100%' onStartResize={startResizingHeight} />
				</div>

				{/* Ресайз хендл */}
				<div
					className={cn(
						'relative flex h-[6px] shrink-0 cursor-row-resize items-center justify-center hover:bg-primary',
						"before:absolute before:-bottom-[10px] before:left-0 before:right-0 before:top-[2px] before:z-[1] before:content-['']",
						isResizingHeight ? 'bg-primary' : 'bg-transparent',
					)}
					onMouseDown={startResizingHeight}
				/>

				{/* Local панель занимает оставшуюся высоту */}
				<div className='min-h-0 flex-1'>
					<UniversalFolderView type='local' containerHeight='100%' />
				</div>
			</div>

			<DragOverlay
				style={{
					pointerEvents: 'none',
					cursor: 'grabbing',
				}}
			>
				{activeItem ? (
					<div
						className={cn(
							'relative scale-105 overflow-visible rounded-6 border-2 border-ws-3 bg-ws-panel opacity-80',
							dragIntent === 'copy' ? 'border-solid' : 'border-dashed',
						)}
					>
						{dragIntent === 'copy' && (
							<div className='absolute right-0 top-0 z-[2147483647] flex h-[25px] w-[25px] -translate-y-1/2 translate-x-1/2 items-center justify-center rounded-full bg-ws-bubble'>
								<Plus size={20} strokeWidth={3} />
							</div>
						)}
						{multiDragCount > 1 && (
							<div className='absolute left-0 top-0 z-[2147483647] flex h-[20px] min-w-[20px] -translate-x-[40%] -translate-y-[40%] items-center justify-center rounded-[10px] bg-primary px-1 text-[0.6875rem] font-bold leading-none text-primary-foreground'>
								{multiDragCount}
							</div>
						)}

						{activeItem.type === 'folder' ? (
							<CurentFolderItem name={activeItem.name} path={activeItem.path} isSelected={false} onSelect={() => {}} />
						) : (
							<CurrentFileItem name={activeItem.name} path={activeItem.path} isSelected={false} onSelect={() => {}} />
						)}
					</div>
				) : null}
			</DragOverlay>
		</DndContext>
	);
}
