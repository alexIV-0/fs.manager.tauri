import { badgeVariants } from '@kit/ui/badge';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { cn } from '@kit/ui/cn';
import { X } from 'lucide-react';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { mainFolders_stor } from '@/Store/MainWin/mainFolders_store';
import { setActiveFolders_store } from '@/Store/MainWin/activeFolder_store';
import { useProjectSearch_store } from '@/Store/MainWin/projectSearch_store';
import { plugin_Store } from '@/Store/MainWin/plugin_store';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { complimentColor } from '@/NODE_WIN/utils/complimentColor';
import { withAlpha } from '@/Utils/color';
import { ProjectListItem, type RowState } from './ProjectListItem';
import { useProjectPlugins, type PluginInfo } from '../hooks/useProjectPlugins';
import { loadFromLocalStorage } from '@/Utils/loadSaveToLS';
import { commands, unwrap } from '@/Utils/specta';
import { listFolder } from '@/Utils/storageSeam';
import { basename } from '@/Utils/path';
import { joinPath } from '@/Utils/joinPath';

/**
 * Одна строка списка целиком: и адрес проекта, и его плагины, и состояние чтения.
 *
 * Модель держится ПЛОСКИМ списком, а группировка по главным папкам считается на
 * отрисовке. Обратный порядок (дерево в состоянии) заставлял бы лезть внутрь двух
 * уровней ради обновления одной строки — а строки здесь обновляются поштучно, по
 * мере дочитывания `options.json`.
 */
interface ProjectRow {
	/** Ключ строки: главная папка + имя проекта. Имена проектов уникальны только внутри своей главной. */
	key: string;
	mainFolderId: string;
	mainFolderName: string;
	mainFolderPath: string;
	projectName: string;
	plugins: PluginInfo[];
	state: RowState;
}

/**
 * Сколько `options.json` читаем одновременно.
 *
 * Последовательное чтение на нескольких сотнях проектов заполняло список заметными
 * рывками, а неограниченный параллелизм упирается в облачный шов: у нескачанного
 * проекта `ensureLocal` — это сетевой запрос, и сотня разом означала бы сотню
 * запросов. Восемь — компромисс, заметно быстрее очереди и без залпа.
 */
const READ_CONCURRENCY = 8;

/** Фокус чипа: кольцо только с клавиатуры, не после щелчка мышью (как в ProjectListItem). */
const CHIP_FOCUS = 'focus:ring-0 focus:ring-offset-0 focus-visible:ring-2 focus-visible:ring-offset-1';

export const ProjectSearchModal = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
	const { searchQuery, selectedPlugins, setSearchQuery, togglePlugin, clearFilters } = useProjectSearch_store();
	const { mainFolderArr } = mainFolders_stor();
	const { plugins: installedPlugins } = plugin_Store();
	const colorTypes = colorTypes_store((state) => state.colorTypes);
	const { getPluginsForProject } = useProjectPlugins();

	const [rows, setRows] = useState<ProjectRow[]>([]);
	const [loadingFolders, setLoadingFolders] = useState(false);
	const [allPlugins, setAllPlugins] = useState<Array<{ id: string; name: string; colorType: string }>>([]);
	/** Выключенные проекты по каждой главной папке (off-список в LS, ключ = id главной папки). */
	const [disabledByMain, setDisabledByMain] = useState<Record<string, string[]>>({});

	// ── Облако плагинов: цвет берём из UI.json установленного плагина ──────────
	useEffect(() => {
		let cancelled = false;

		const loadPluginColors = async () => {
			const list: Array<{ id: string; name: string; colorType: string }> = [];

			for (const p of installedPlugins) {
				if (!p.type || p.type.includes('empty')) continue;
				try {
					const uiJsonPath = joinPath(p.path, 'UI.json');
					const uiData = JSON.parse(unwrap(await commands.readFileSync(uiJsonPath)));
					list.push({ id: p.id, name: p.name, colorType: uiData.data?.colorType || 'unknown' });
				} catch {
					// UI.json нет или не разобрался — это не ошибка, а плагин старого вида:
					// цвет берём из объявленного типа. Падать здесь нельзя, иначе один
					// кривой плагин унёс бы всё облако фильтров целиком.
					list.push({ id: p.id, name: p.name, colorType: p.type?.[0] || 'unknown' });
				}
			}

			list.sort((a, b) => a.colorType.localeCompare(b.colorType));
			if (!cancelled) setAllPlugins(list);
		};

		void loadPluginColors();
		return () => {
			cancelled = true;
		};
	}, [installedPlugins]);

	// ── Галочки «проект включён» ──────────────────────────────────────────────
	// Читаем сами, а не хуком `useFoldersFromLS`: тот привязан к ОДНОЙ главной папке,
	// а здесь на экране сразу все. Слушаем то же событие, что рассылает хук, — иначе
	// галочки протухли бы, если проект выключили в колонке при открытой модалке.
	useEffect(() => {
		if (!open) return;

		const read = () => {
			const map: Record<string, string[]> = {};
			for (const mf of mainFolderArr) map[mf.id] = loadFromLocalStorage(mf.id) || [];
			setDisabledByMain(map);
		};

		read();
		window.addEventListener('folders-off-list-changed', read);
		return () => window.removeEventListener('folders-off-list-changed', read);
	}, [open, mainFolderArr]);

	// ── Проекты и их плагины: ОДИН проход на открытие модалки ─────────────────
	// Ключевое отличие от прежней версии: чтение не зависит от фильтров вообще.
	// Фильтр — это просто взгляд на уже прочитанное, поэтому клик по чипу больше
	// не перечитывает диск.
	useEffect(() => {
		if (!open) {
			setRows([]);
			return;
		}

		let cancelled = false;

		const load = async () => {
			setLoadingFolders(true);
			const base: ProjectRow[] = [];

			for (const mainFolder of mainFolderArr) {
				try {
					// Через шов: у онлайн-главной папки список проектов знает каталог, а не
					// диск — нескачанный проект в поиске иначе не находился бы.
					const res = (await listFolder(mainFolder.path, [{ type: 'folders', ext: [] }])) as { folders: string[] };
					for (const folderName of res.folders || []) {
						base.push({
							key: `${mainFolder.id}/${folderName}`,
							mainFolderId: mainFolder.id,
							mainFolderName: basename(mainFolder.path),
							mainFolderPath: mainFolder.path,
							projectName: folderName,
							plugins: [],
							state: 'loading',
						});
					}
				} catch (err) {
					console.error(`[ProjectSearch] не прочитан список проектов: ${mainFolder.path}`, err);
				}
			}

			if (cancelled) return;
			setRows(base);
			setLoadingFolders(false);

			// Плагины дочитываем пачками, обновляя строки по мере готовности: список
			// уже на экране и заполняется, а не висит пустым до последнего проекта.
			let next = 0;
			const worker = async () => {
				for (;;) {
					const idx = next++;
					if (idx >= base.length || cancelled) return;
					const row = base[idx];
					try {
						const plugins = await getPluginsForProject(row.mainFolderPath, row.projectName);
						plugins.sort((a, b) => a.colorType.localeCompare(b.colorType));
						if (!cancelled) patchRow(row.key, { plugins, state: 'ok' });
					} catch (err) {
						console.warn(`[ProjectSearch] плагины проекта не прочитаны: ${row.projectName}`, err);
						if (!cancelled) patchRow(row.key, { plugins: [], state: 'error' });
					}
				}
			};

			await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, base.length) }, worker));
		};

		void load();
		return () => {
			cancelled = true;
		};
		// `patchRow` в зависимостях не нужен: он стабилен (`useCallback` без зависимостей),
		// а внесение его сюда лишь маскировало бы этот факт.
	}, [open, mainFolderArr, getPluginsForProject]);

	const patchRow = useCallback((key: string, patch: Partial<ProjectRow>) => {
		setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
	}, []);

	/** Перечитать плагины ОДНОГО проекта (кнопка ↺ в строке с ошибкой). */
	const retryRow = useCallback(
		async (row: ProjectRow) => {
			patchRow(row.key, { state: 'loading', plugins: [] });
			try {
				const plugins = await getPluginsForProject(row.mainFolderPath, row.projectName);
				plugins.sort((a, b) => a.colorType.localeCompare(b.colorType));
				patchRow(row.key, { plugins, state: 'ok' });
			} catch (err) {
				console.warn(`[ProjectSearch] повторное чтение плагинов не удалось: ${row.projectName}`, err);
				patchRow(row.key, { plugins: [], state: 'error' });
			}
		},
		[getPluginsForProject, patchRow],
	);

	const openProject = useCallback(
		(row: ProjectRow) => {
			const state = setActiveFolders_store.getState();
			state.setMainFolderId(row.mainFolderId);
			// Кадр задержки обязателен: `setActiveProjectFolder` читает уже установленную
			// главную папку, и без него переход уезжал на первый проект вместо нужного.
			requestAnimationFrame(() => {
				state.setActiveProjectFolder(row.projectName);
				onClose();
			});
		},
		[onClose],
	);

	// ── Фильтрация: одно место, где решается «показывать или нет» ─────────────
	const visibleRows = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();

		return rows.filter((row) => {
			if (q && !row.projectName.toLowerCase().includes(q) && !row.mainFolderName.toLowerCase().includes(q)) {
				return false;
			}

			if (selectedPlugins.length > 0) {
				// Строку, чьи плагины ещё не прочитаны или не прочитались, под фильтром не
				// показываем: мы не знаем, подходит ли она, и «показать на всякий случай»
				// означало бы мусор в выдаче под видом совпадения.
				if (row.state !== 'ok') return false;
				const ids = new Set(row.plugins.map((p) => p.id));
				if (!selectedPlugins.every((id) => ids.has(id))) return false;
			}

			return true;
		});
	}, [rows, searchQuery, selectedPlugins]);

	/** Группировка для отрисовки. Порядок главных папок — как в списке главных папок. */
	const grouped = useMemo(() => {
		const groups = new Map<string, ProjectRow[]>();
		for (const row of visibleRows) {
			const list = groups.get(row.mainFolderId);
			if (list) list.push(row);
			else groups.set(row.mainFolderId, [row]);
		}
		return groups;
	}, [visibleRows]);

	const stillReading = rows.some((r) => r.state === 'loading');

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				// Щелчок мимо окна и Esc — как прежний onClose модалки.
				if (!next) onClose();
			}}
		>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				className='flex h-[90%] w-[90%] max-w-none flex-col gap-0 overflow-hidden rounded border-2 border-border bg-popover p-0 sm:rounded'
			>
				{/* Заголовок */}
				<div className='flex shrink-0 items-center justify-between border-b border-border p-4'>
					<div className='flex items-baseline gap-3'>
						<DialogTitle className='text-lg font-semibold leading-normal tracking-normal'>Поиск проектов</DialogTitle>
						{/* Счётчик теперь честный: показываем ровно то, что на экране. */}
						{rows.length > 0 && (
							<span className='text-xs text-ws-4'>
								{visibleRows.length} из {rows.length}
								{stillReading ? ' · читаем плагины…' : ''}
							</span>
						)}
					</div>
					<button type='button' onClick={onClose} className='flex items-center p-1 hover:opacity-70'>
						<X size={20} />
					</button>
				</div>

				{/* Контент */}
				<div className='flex flex-1 flex-col overflow-hidden p-4'>
					{loadingFolders ? (
						<div className='flex flex-1 items-center justify-center'>
							<p className='text-base text-ws-4'>Загрузка проектов...</p>
						</div>
					) : rows.length === 0 ? (
						<div className='flex flex-1 items-center justify-center'>
							<p className='text-base text-ws-4'>Нет проектов</p>
						</div>
					) : (
						<>
							<Input
								placeholder='Поиск по имени папки или главной папки...'
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								className='mb-4 shrink-0'
							/>

							{/* Облако плагинов */}
							{allPlugins.length > 0 && (
								<div className='mb-4 flex shrink-0 flex-wrap gap-2 rounded bg-black/15 p-3'>
									{allPlugins.map((plugin) => {
										const isSelected = selectedPlugins.includes(plugin.id);
										const bgColor = colorTypes[plugin.colorType] || '#666666';
										return (
											// Чип — кнопка с видом Badge: как MUI Chip, доступен с клавиатуры.
											<button
												type='button'
												key={plugin.id}
												onClick={() => togglePlugin(plugin.id)}
												className={cn(
													badgeVariants({ variant: 'outline' }),
													CHIP_FOCUS,
													'h-6 cursor-pointer border-none px-2 py-0 text-[0.8125rem] hover:opacity-90',
													isSelected ? 'font-semibold' : 'font-normal',
												)}
												// Цвет чипа — цвет типа плагина из словаря.
												style={{
													backgroundColor: isSelected ? bgColor : withAlpha(bgColor, 0.25),
													color: complimentColor(bgColor),
												}}
											>
												{plugin.id}
											</button>
										);
									})}
									{selectedPlugins.length > 0 && (
										<button
											type='button'
											onClick={clearFilters}
											className={cn(
												badgeVariants({ variant: 'outline' }),
												CHIP_FOCUS,
												'h-6 cursor-pointer gap-1 py-0 pl-1 pr-2 text-[0.8125rem] font-normal hover:bg-ws-1/10',
											)}
										>
											<X size={16} />
											Очистить
										</button>
									)}
								</div>
							)}

							{/* Список проектов, сгруппированный по главным папкам */}
							<div className='flex flex-1 flex-col overflow-hidden rounded border border-border'>
								{visibleRows.length > 0 ? (
									<ul className='relative m-0 flex-1 list-none overflow-auto p-0'>
										{Array.from(grouped.entries()).map(([mainFolderId, rowsInMain]) => (
											<div key={mainFolderId}>
												<div className='border-b border-border bg-muted px-4 py-2 text-xs font-semibold text-ws-3'>
													📁 {rowsInMain[0].mainFolderName}
												</div>

												{rowsInMain.map((row) => (
													<ProjectListItem
														key={row.key}
														projectName={row.projectName}
														isActive={!(disabledByMain[row.mainFolderId] ?? []).includes(row.projectName)}
														plugins={row.plugins}
														state={row.state}
														selectedPlugins={selectedPlugins}
														colorTypes={colorTypes}
														onOpen={() => openProject(row)}
														onTogglePlugin={togglePlugin}
														onRetry={() => void retryRow(row)}
													/>
												))}
											</div>
										))}
									</ul>
								) : (
									<div className='p-4 text-center text-ws-4'>
										{stillReading ? 'Читаем плагины проектов…' : 'Проекты не найдены'}
									</div>
								)}
							</div>
						</>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
};
