// Выбор облачной папки для добавления в первую колонку.
//
// Облачная папка — обычная главная папка, просто лежащая в зеркале. Поэтому
// диалог только выбирает клиента и заводит запись; дальше она живёт в общем
// списке наравне с локальными: чекбокс, on/off all, обход при обработке.
//
// Клиенты, уже добавленные в список, здесь не показываются — второй раз добавить
// ту же папку нельзя (как и локальную).

import { Cloud, Search } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';

import { mainFolders_stor } from '@/Store/MainWin/mainFolders_store';
import { setActiveFolders_store } from '@/Store/MainWin/activeFolder_store';
import { ownerDisplayName, storage_store } from '@/Store/MainWin/storage_store';
import { browseMirror } from '@/Utils/storageSeam';
import { reloadFolders } from '@/PROCESSING/reloadFolders';

interface Props {
	open: boolean;
	onClose: () => void;
}

/** Папка верхнего уровня зеркала: то, что реально можно добавить. */
interface RootFolder {
	id: string;
	name: string;
	path: string;
}

export function AddOnlineFolderDialog({ open, onClose }: Props) {
	const { status, clients, projects, ownerTeams } = storage_store();
	const { mainFolderArr } = mainFolders_stor();
	const [rows, setRows] = useState<RootFolder[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [query, setQuery] = useState('');

	// Запрос не переживает закрытие: при следующем открытии список снова полный.
	useEffect(() => {
		if (!open) setQuery('');
	}, [open]);

	// Источник истины — листинг корня зеркала, тот же, что рисует колонки: правила
	// раскладки имён живут в Rust, и повторять их здесь нельзя — разъедутся.
	//
	// Раньше список строился из `clients` (ответ бэкенда), а листинг использовался
	// только за путями. Это ломалось на живых данных: если у проектов нет
	// `client_id`, клиентов ноль, и диалог писал «В хранилище нет клиентов» при
	// полном облаке — добавить папку было нельзя вообще. Такие проекты лежат в
	// папке «Без клиента», и она приходит именно из листинга.
	useEffect(() => {
		if (!open || !status.connected || !status.mirrorRoot) return;
		setError(null);
		void browseMirror(status.mirrorRoot).then((list) => {
			if (!list) {
				setError('Не удалось прочитать корень зеркала');
				return;
			}
			setRows(
				list
					.filter((r) => r.isDir)
					.map((r) => ({ id: r.storage?.fileId ?? r.path, name: r.name, path: r.path })),
			);
		});
	}, [open, status.connected, status.mirrorRoot, clients.length, projects.length]);

	const norm = (p: string) => p.replace(/\/+$/, '').toLowerCase();
	const added = new Set(mainFolderArr.map((f) => norm(f.path)));
	const available = rows.filter((r) => !added.has(norm(r.path)));
	const q = query.trim().toLowerCase();
	// Ищем и по команде (или «Личное») — она видна в строке рядом с именем.
	const filtered = available.filter((r) => {
		if (!q) return true;
		const team = ownerTeams[r.name.toLowerCase()];
		const hay = team === undefined ? r.name : `${ownerDisplayName(r.name, team)} ${team ?? 'Личное'}`;
		return hay.toLowerCase().includes(q);
	});
	/**
	 * Сколько проектов у владельца. Первый уровень зеркала — владелец, и `id`
	 * строки — его id, поэтому сравниваем с `userId`, а не с `clientId`:
	 * клиентов в живых данных нет, и счётчик был всегда нулём.
	 */
	const countOf = (id: string) => projects.filter((p) => p.userId === id).length;

	const add = async (path: string) => {
		if (!path) return;
		const id = mainFolders_stor.getState().ensureOnlineFolder(path);

		// Проекты заполняем ДО выбора папки. Иначе колонка проектов на мгновение
		// видит пустой список, сохраняет выбор от предыдущей папки, и третья колонка
		// продолжает показывать её содержимое.
		const entry = mainFolders_stor.getState().mainFolderArr.find((f) => f.id === id);
		if (entry) {
			try {
				const projectNames = await reloadFolders(entry);
				mainFolders_stor.getState().updateParameters({ id, projectFolders: projectNames });
			} catch (e) {
				console.error('Не удалось прочитать проекты облачной папки', path, e);
			}
		}

		setActiveFolders_store.getState().setMainFolderId(id);
		onClose();
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(v) => {
				if (!v) onClose();
			}}
		>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				className='flex max-h-[calc(100%-4rem)] max-w-[444px] flex-col gap-0 bg-popover p-0'
			>
				<DialogHeader className='px-6 pb-2 pt-4 text-left'>
					<DialogTitle className='text-sm font-medium leading-normal'>Добавить папку из облака</DialogTitle>
				</DialogHeader>

				<div className='flex-auto overflow-y-auto border-y border-border'>
					{!status.connected ? (
						<p className='p-4 text-xs text-ws-4'>Хранилище не подключено. Настройки → Хранилище.</p>
					) : error ? (
						<p className='p-4 text-xs text-destructive'>{error}</p>
					) : available.length === 0 ? (
						<p className='p-4 text-xs text-ws-4'>
							{rows.length === 0 ? 'В хранилище нет папок' : 'Все папки уже добавлены'}
						</p>
					) : (
						<>
							<div className='flex items-center gap-1 border-b border-border px-4 py-2'>
								<Search size={14} strokeWidth={1.5} opacity={0.55} className='shrink-0' />
								<Input
									autoFocus
									placeholder='Поиск…'
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									className='h-auto border-0 px-0 py-0.5 text-[0.8125rem] md:text-[0.8125rem]'
								/>
							</div>
							{filtered.length === 0 ? (
								<p className='p-4 text-xs text-ws-4'>Ничего не найдено</p>
							) : (
								<div>
									{filtered.map((r) => (
										<button
											key={r.id}
											type='button'
											onClick={() => void add(r.path)}
											className='flex w-full items-center gap-2 px-4 py-1 text-left hover:bg-ws-hover focus-visible:bg-ws-hover focus-visible:outline-none'
										>
											<Cloud size={14} strokeWidth={1} opacity={0.55} className='shrink-0' />
											<span className='min-w-0 flex-1 truncate text-[0.8125rem]'>
												{ownerDisplayName(r.name, ownerTeams[r.name.toLowerCase()])}
											</span>
											{/* Хранитель папок команды и так называется командой — дважды не пишем. */}
											{ownerTeams[r.name.toLowerCase()] !== undefined && ownerTeams[r.name.toLowerCase()] !== r.name && (
												<span className='whitespace-nowrap text-[0.625rem] text-ws-4'>
													{ownerTeams[r.name.toLowerCase()] ?? 'Личное'}
												</span>
											)}
											{countOf(r.id) > 0 && <span className='text-[0.625rem] text-ws-4'>{countOf(r.id)}</span>}
										</button>
									))}
								</div>
							)}
						</>
					)}
				</div>

				{status.mock && (
					<div className='px-4 py-1'>
						<span className='text-[0.625rem] text-warning'>демо-данные, не настоящее хранилище</span>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}
