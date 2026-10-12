// Выбор облачной папки для добавления в первую колонку.
//
// Облачная папка — обычная главная папка, просто лежащая в зеркале. Поэтому
// диалог только выбирает клиента и заводит запись; дальше она живёт в общем
// списке наравне с локальными: чекбокс, on/off all, обход при обработке.
//
// Клиенты, уже добавленные в список, здесь не показываются — второй раз добавить
// ту же папку нельзя (как и локальную).

import {
	Box,
	Dialog,
	DialogContent,
	DialogTitle,
	InputAdornment,
	List,
	ListItemButton,
	TextField,
	Typography,
} from '@mui/material';
import { Cloud, Search } from 'lucide-react';
import { useEffect, useState } from 'react';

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
		<Dialog open={open} onClose={onClose} maxWidth='xs' fullWidth>
			<DialogTitle component='div' sx={{ pb: 1 }}>
				<Typography variant='subtitle2'>Добавить папку из облака</Typography>
			</DialogTitle>

			<DialogContent dividers sx={{ p: 0 }}>
				{!status.connected ? (
					<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'text.disabled' }}>
						Хранилище не подключено. Настройки → Хранилище.
					</Typography>
				) : error ? (
					<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'error.main' }}>
						{error}
					</Typography>
				) : available.length === 0 ? (
					<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'text.disabled' }}>
						{rows.length === 0 ? 'В хранилище нет папок' : 'Все папки уже добавлены'}
					</Typography>
				) : (
					<>
						<TextField
							fullWidth
							size='small'
							autoFocus
							placeholder='Поиск…'
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							variant='standard'
							sx={{ px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}
							slotProps={{
								input: {
									disableUnderline: true,
									sx: { fontSize: 13 },
									startAdornment: (
										<InputAdornment position='start' sx={{ mr: 0.5 }}>
											<Search size={14} strokeWidth={1.5} opacity={0.55} />
										</InputAdornment>
									),
								},
							}}
						/>
						{filtered.length === 0 ? (
							<Typography variant='caption' sx={{ display: 'block', p: 2, color: 'text.disabled' }}>
								Ничего не найдено
							</Typography>
						) : (
							<List disablePadding>
								{filtered.map((r) => (
									<ListItemButton key={r.id} onClick={() => void add(r.path)} sx={{ gap: 1, py: '4px' }}>
										<Cloud size={14} strokeWidth={1} opacity={0.55} />
										<Typography variant='body2' noWrap sx={{ flex: 1, minWidth: 0, fontSize: 13 }}>
											{ownerDisplayName(r.name, ownerTeams[r.name.toLowerCase()])}
										</Typography>
										{/* Хранитель папок команды и так называется командой — дважды не пишем. */}
										{ownerTeams[r.name.toLowerCase()] !== undefined && ownerTeams[r.name.toLowerCase()] !== r.name && (
											<Typography variant='caption' sx={{ color: 'text.disabled', fontSize: 10, whiteSpace: 'nowrap' }}>
												{ownerTeams[r.name.toLowerCase()] ?? 'Личное'}
											</Typography>
										)}
										{countOf(r.id) > 0 && (
											<Typography variant='caption' sx={{ color: 'text.disabled', fontSize: 10 }}>
												{countOf(r.id)}
											</Typography>
										)}
									</ListItemButton>
								))}
							</List>
						)}
					</>
				)}
			</DialogContent>

			{status.mock && (
				<Box sx={{ px: 2, py: '4px' }}>
					<Typography variant='caption' sx={{ color: 'warning.main', fontSize: 10 }}>
						демо-данные, не настоящее хранилище
					</Typography>
				</Box>
			)}
		</Dialog>
	);
}
