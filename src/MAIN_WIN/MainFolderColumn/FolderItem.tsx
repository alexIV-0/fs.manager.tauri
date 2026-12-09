import { Button } from '@kit/ui/button';
import { Checkbox } from '@kit/ui/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { Cloud, ListRestart, X } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { mainFolders_stor } from '@/Store/MainWin/mainFolders_store';
import { setActiveFolders_store } from '@/Store/MainWin/activeFolder_store';
import { useColumnFocus_store } from '@/Store/MainWin/columnFocus_store';
import { reloadFolders } from '@/PROCESSING/reloadFolders';
import { loadFromLocalStorage } from '@/Utils/loadSaveToLS';
import { greenColor } from '@/Store/Color/grayColor';
import { ownerDisplayName, storage_store } from '@/Store/MainWin/storage_store';
import { syncNow, dropOwnerLocal } from '@/Utils/storageSeam';
import { basename } from '@/Utils/path';

/** Кнопки строки: появляются при наведении на строку, стоят поверх неё справа. */
const ROW_ICON_BUTTON =
	'absolute top-1/2 h-auto w-auto -translate-y-1/2 rounded-full p-px text-ws-1 opacity-0 transition-opacity duration-300 hover:bg-ws-1/10 hover:text-ws-1 group-hover:opacity-100 [&_svg]:size-auto';

type FolderItemProps = {
	obj: any;
	isActive?: boolean;
	onClick?: (id: string) => void;
	onRemove?: (id: string) => void;
	onRestart?: (id: string) => void;
	scrollIntoView?: boolean;
};

export const FolderItem = memo(function FolderItem({ obj, isActive = false, onClick, onRemove, onRestart, scrollIntoView = false }: FolderItemProps) {
	const [name, setName] = useState('');
	// Команда облачной папки владельца или «Личное»; `undefined` — не облачная или владелец неизвестен.
	const team = storage_store((s) => (obj.online ? s.ownerTeams[name.toLowerCase()] : undefined));
	const listItemRef = useRef<HTMLLIElement>(null);

	const scrollToMainFolder = setActiveFolders_store((s) => s.scrollToMainFolder);
	const isColumnFocused = useColumnFocus_store((s) => s.focusedColumn === 'main');

	useEffect(() => {
		setName(basename(obj.path));
	}, [obj.path]);

	useEffect(() => {
		const shouldScroll = scrollIntoView || scrollToMainFolder === obj.id;
		if (shouldScroll && listItemRef.current) {
			listItemRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
			if (scrollToMainFolder === obj.id) {
				setActiveFolders_store.getState().setScrollToMainFolder(null);
			}
		}
	}, [scrollIntoView, scrollToMainFolder, obj.id]);

	const handleRemoveClick = async (e: React.MouseEvent) => {
		e.stopPropagation();

		// Облачная папка: убрать её из колонки значит «на этой машине больше не нужна».
		// Онлайн не трогаем — записи каталога остаются, добавить обратно можно всегда,
		// файлы скачаются заново. Но локальные копии надо унести, иначе гигабайты
		// останутся на диске мусором, о котором никто не помнит.
		if (obj.online) {
			const ok = window.confirm(
				`Убрать «${basename(obj.path)}» из списка?\n\n` +
					`Локальные копии его проектов будут удалены с диска. В облаке всё останется — ` +
					`папку можно добавить снова в любой момент.`,
			);
			if (!ok) return;
			try {
				const report = await dropOwnerLocal(obj.path);
				if (report && report.keptUnsafe > 0) {
					window.alert(
						`Освобождено файлов: ${report.removed}. ` +
							`Осталось ${report.keptUnsafe} — они ещё не залиты в облако, и стирать их нельзя.`,
					);
				}
			} catch (err) {
				console.error('Не удалось освободить локальные копии:', err);
			}
		}

		const { mainFolderArr, removeFolderFromMainArr } = mainFolders_stor.getState();
		const { setMainFolderId } = setActiveFolders_store.getState();

		const index = mainFolderArr.findIndex((folder) => folder.id === obj.id);
		removeFolderFromMainArr(obj.id);
		localStorage.removeItem(obj.id);

		const { mainFolderArr: newArr } = mainFolders_stor.getState();

		if (newArr.length === 0) {
			setMainFolderId(null);
		} else if (index >= newArr.length) {
			setMainFolderId(newArr[newArr.length - 1].id);
		} else {
			setMainFolderId(newArr[index].id);
		}
	};

	const handleReloadFolders = async (e: React.MouseEvent) => {
		e.stopPropagation();
		// Делаем папку активной, чтобы пересобранный список проектов сразу был виден в колонке.
		setActiveFolders_store.getState().setMainFolderId(obj.id);
		try {
			// У облачной папки список проектов знает каталог, а он обновляется только
			// запросом к хранилищу. Без этого кнопка перечитывала бы локальный индекс
			// и новые проекты не появлялись бы никогда.
			if (obj.online) {
				// Список проектов — из `/projects`; содержимое проектов — дельтами по
				// тёплым. Без второго кнопка обновляла бы только колонку 2, а внутри
				// проектов данные оставались бы такими, какими их застал последний заход.
				await storage_store.getState().refreshProjects();
				await syncNow();
			}
			const finalArr = await reloadFolders(obj);
			console.log('[refresh]', basename(obj.path), '→ прочитано с диска:', finalArr.length, finalArr);
			mainFolders_stor.getState().updateParameters({
				id: obj.id,
				projectFolders: finalArr,
			});
		} catch (err) {
			// getSomeFromFolder бросает «Invalid directory», если папку не прочитать
			// (Google Drive ещё не примонтировал Shared drive, путь переименован и т.п.).
			// Раньше это уходило в молчаливый unhandled-rejection — кнопка «не работала».
			console.error('Не удалось обновить список папок — папка недоступна:', obj.path, err);
		}
	};

	const handleMainClick = () => {
		setActiveFolders_store.getState().setMainFolderId(obj.id);
		useColumnFocus_store.getState().setFocusedColumn('main');
	};

	const handleChekboxClick = (e: React.MouseEvent) => {
		e.stopPropagation();
		mainFolders_stor.getState().updateParameters({ id: obj.id, active: !obj.active });
	};

	// Подсветка жёлтым: папка активна, но все подпапки отключены — нечего сканировать.
	// off-список проектов лежит в LS под ключом obj.id (тот же, что использует ProjectFolderItem).
	// Слушаем кастомное событие чтобы перерисоваться когда ProjectFolderItem меняет off-список.
	const [offListVersion, setOffListVersion] = useState(0);
	useEffect(() => {
		const handler = (e: Event) => {
			if ((e as CustomEvent).detail?.key === obj.id) setOffListVersion((v) => v + 1);
		};
		window.addEventListener('folders-off-list-changed', handler);
		return () => window.removeEventListener('folders-off-list-changed', handler);
	}, [obj.id]);

	const offArr: string[] = loadFromLocalStorage(obj.id) || [];
	const hasProjects = Array.isArray(obj.projectFolders) && obj.projectFolders.length > 0;
	const allProjectsOff = hasProjects && obj.projectFolders.every((n: string) => offArr.includes(n));
	const idleHighlight = obj.active && allProjectsOff;

	return (
		<li
			ref={listItemRef}
			className={cn(
				'group relative flex h-[34px] w-full items-center text-left',
				isActive && idleHighlight
					? 'bg-warning/25'
					: isActive
						? isColumnFocused
							? 'bg-primary/30'
							: 'bg-muted-foreground/[0.22]'
						: idleHighlight
							? 'bg-warning/15'
							: 'bg-transparent',
				// Наведение перекрывает и подсветку выбранной строки — как было.
				idleHighlight ? 'hover:bg-warning/25' : 'hover:bg-ws-1/[0.04]',
			)}
			onClick={handleMainClick}
		>
			<Checkbox checked={obj.active} onClick={handleChekboxClick} className='mx-3' />

			<div
				className={cn(
					'my-1 w-full min-w-0 flex-auto cursor-pointer truncate text-base',
					isActive && 'font-semibold text-primary',
				)}
			>
				{ownerDisplayName(name, team)}
				{team !== undefined && (
					<span className='ml-1.5 whitespace-nowrap text-[0.625rem] font-normal text-ws-4'>{team ?? 'Личное'}</span>
				)}
			</div>
			{/* Единственное отличие облачной папки от локальной — значок. Поведение
			    (чекбокс, on/off all, обход при обработке) полностью общее: меняется
			    только место, откуда берутся файлы.
			    Стоит на месте кнопки удаления и раньше неё в разметке — поэтому при
			    наведении появляющиеся иконки перекрывают его, а не толкают строку. */}
			{obj.online && (
				<Tooltip>
					<TooltipTrigger asChild>
						<Cloud
							size={20}
							strokeWidth={1}
							className='absolute right-[8px] top-1/2 -translate-y-1/2'
							style={{ color: greenColor(65) }}
						/>
					</TooltipTrigger>
					<TooltipContent side='left' className='text-xs'>
						Папка в облачном хранилище
					</TooltipContent>
				</Tooltip>
			)}
			<Button
				variant='ghost'
				size='icon'
				onClick={handleReloadFolders}
				className={cn(ROW_ICON_BUTTON, 'right-[30px]')}
			>
				<ListRestart strokeWidth={1} />
			</Button>
			<Button
				variant='ghost'
				size='icon'
				onClick={handleRemoveClick}
				className={cn(ROW_ICON_BUTTON, 'right-[4px]')}
			>
				<X strokeWidth={1} />
			</Button>
		</li>
	);
});
