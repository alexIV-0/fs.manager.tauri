import React, { useEffect, useMemo, useState } from 'react';
import { commands, unwrap } from '@/Utils/specta';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { plugin_Store, PluginItem } from '@/Store/MainWin/plugin_store';
import { typeOfNodes_store } from '@/Store/MainWin/pathPattern_store';
import { Plus, Search } from 'lucide-react';

import { greyColor } from '@/Store/Color/grayColor';
import { compareNodeGroups } from '@/Utils/nodeGroupOrder';
import { AppUpdaterAccordion } from './AppUpdaterAccordion';
import { useStore } from 'zustand';

import { PluginSortableListItem } from './PluginSortableListItem';
import { PluginInstallDialog, type InstallRow } from './PluginInstallDialog';
import { ensureLocal } from '@/Utils/storageSeam';
import { PluginTypeAccordion } from './PluginTypeAccordion';
import { pluginKey, usePluginNodeTypes, UNTYPED_GROUP } from './usePluginNodeTypes';
import { PluginCatalogBlock } from './PluginCatalogBlock';
import { usePluginCatalogStatus } from './usePluginCatalogStatus';
import { buildsByLine } from '@/Utils/pluginBuildText';

/** Группа версий одного плагина (то, что отдаёт стор). */
type PluginGroup = { id: string; plugins: PluginItem[] };

/** Строка списка: конкретная версия плагина. */
type PluginRow = { plugin: PluginItem; isMainVersion: boolean };

const OPEN_TYPES_KEY = 'plugins-type-accordions';

export const PluginSortableList: React.FC = () => {
	// Реактивное состояние
	const plugins = useStore(plugin_Store, (state) => state.plugins);
	const searchQuery = useStore(plugin_Store, (state) => state.searchQuery);
	const isLoading = useStore(plugin_Store, (state) => state.isLoading);
	const patterns = typeOfNodes_store((s) => s.patternStore);

	const hasUpdaterPlugin = useMemo(
		() => plugins.some((p) => p.id === 'updater' && p.enabled && p.exists),
		[plugins],
	);

	// Получаем методы из стора
	const { setSearchQuery, getFilteredGroups, addOrUpdatePlugin } = plugin_Store();

	// Каталог: какой набор действует и откуда каждая сборка (use-plugin-catalog, 5.5).
	// Строка списка — плагин и линия (`version` в списке — это линия), сборки линии —
	// по тому же ключу `id@линия`. Пока состояние не прочитано — `null`: пометок нет,
	// удалять с диска нечего.
	const catalog = usePluginCatalogStatus();
	const lineBuilds = useMemo(() => (catalog.status ? buildsByLine(catalog.status.builds) : null), [catalog.status]);

	// Тип ноды каждого плагина — та же раскладка, что в боковой панели NODE_WIN
	const nodeTypes = usePluginNodeTypes(plugins);

	// Цвет группы берём у типа ноды в настройках (Nodes) — как в нодовом редакторе
	const typeColors = useMemo(() => {
		const map = new Map<string, string>();
		for (const pattern of patterns) {
			if (pattern.color) map.set(pattern.name, pattern.color);
		}
		return map;
	}, [patterns]);

	// Получаем отфильтрованные группы
	const filteredGroups = useMemo(() => getFilteredGroups(), [plugins, searchQuery, getFilteredGroups]);

	// Раскладка по типам нод: аккордеон = тип, внутри сразу плагины по алфавиту.
	// Версии одного плагина идут подряд — стор отдаёт их одной группой (свежая первой).
	const typeGroups = useMemo(() => {
		const byType = new Map<string, PluginGroup[]>();

		for (const group of filteredGroups) {
			// Тип берём у актуальной (самой свежей) версии — на неё смотрит и NODE_WIN
			const nodeType = nodeTypes.get(pluginKey(group.plugins[0])) ?? UNTYPED_GROUP;
			if (!byType.has(nodeType)) byType.set(nodeType, []);
			byType.get(nodeType)!.push(group);
		}

		return Array.from(byType.entries())
			.sort(([a], [b]) => compareNodeGroups(a, b))
			.map(([nodeType, groups]) => {
				const rows: PluginRow[] = [...groups]
					.sort((a, b) =>
						(a.plugins[0]?.name ?? a.id).toLowerCase().localeCompare((b.plugins[0]?.name ?? b.id).toLowerCase()),
					)
					.flatMap((group) =>
						group.plugins.map((plugin, index) => ({ plugin, isMainVersion: group.plugins.length > 1 && index === 0 })),
					);

				return { nodeType, color: typeColors.get(nodeType) ?? greyColor(45), rows };
			});
	}, [filteredGroups, nodeTypes, typeColors]);

	// Открытые/закрытые аккордеоны типов — помним между сессиями
	const [openTypes, setOpenTypes] = useState<Record<string, boolean>>(() => {
		try {
			const saved = localStorage.getItem(OPEN_TYPES_KEY);
			return saved ? JSON.parse(saved) : {};
		} catch {
			return {};
		}
	});

	useEffect(() => {
		try {
			localStorage.setItem(OPEN_TYPES_KEY, JSON.stringify(openTypes));
		} catch {}
	}, [openTypes]);

	// При активном поиске раскрываем все типы — иначе находки прячутся в закрытых
	const isTypeOpen = (nodeType: string) => {
		if (searchQuery.trim()) return true;
		return openTypes[nodeType] ?? true;
	};

	const toggleType = (nodeType: string) => {
		setOpenTypes((prev) => ({ ...prev, [nodeType]: !isTypeOpen(nodeType) }));
	};

	// Поиск
	const handleSearch = (query: string) => {
		setSearchQuery(query);
	};

	const [installRows, setInstallRows] = useState<InstallRow[]>([]);

	// Установка плагина из .fsmplug
	const handleAddPlugin = async () => {
		const filePaths = unwrap(await commands.selectFiles({
			multiSelect: true,
			filters: [{ name: 'FSM Plugin', extensions: ['fsmplug'] }],
		}));

		if (!filePaths || filePaths.length === 0) return;

		// Ход установки — в окне PluginInstallDialog, по строке на файл.
		setInstallRows(filePaths.map((path) => ({ path, stage: 'queued' as const })));
		const setRow = (path: string, patch: Partial<InstallRow>) =>
			setInstallRows((rows) => rows.map((r) => (r.path === path ? { ...r, ...patch } : r)));

		for (const filePath of filePaths) {
			try {
				// Файл из облачной папки сначала скачиваем: синхронизатор мог ещё не положить
				// его байты на диск. Вне зеркала ensureLocal ничего не делает.
				setRow(filePath, { stage: 'downloading' });
				const localPath = await ensureLocal(filePath);
				setRow(filePath, { stage: 'installing' });
				const pluginInfo = await window.plugins.installPlugin(localPath);
				addOrUpdatePlugin(pluginInfo);
				// Ручная сборка встаёт отдельной папкой `<id>@<линия>.dev` и перекрывает
				// остальные сборки этой линии, пока её не снимут.
				setRow(filePath, { stage: 'done', message: `${pluginInfo.id} ${pluginInfo.version} — вручную` });
			} catch (err: any) {
				console.error(`[PluginSortableList] Failed to install plugin from ${filePath}:`, err);
				setRow(filePath, { stage: 'error', message: String(err?.message ?? err) });
			}
		}
	};

	// Если идет загрузка, показываем скелетон или заглушку
	if (isLoading) {
		return <div className='p-4 text-center text-muted-foreground'>Загрузка плагинов...</div>;
	}

	return (
		<div className='flex h-full w-full flex-col overflow-hidden'>
			<PluginInstallDialog rows={installRows} onClose={() => setInstallRows([])} />

			{/* Каталог плагинов: набор, подключение, последняя проверка, «Проверить сейчас» */}
			<div className='shrink-0 px-4 pt-4'>
				<PluginCatalogBlock
					status={catalog.status}
					loadError={catalog.loadError}
					checkingNow={catalog.checkingNow}
					manualCheck={catalog.manualCheck}
					onCheckNow={catalog.checkNow}
				/>
			</div>

			{/* App updater accordion — показывается только если установлен плагин updater */}
			{hasUpdaterPlugin && (
				<div className='shrink-0 px-4'>
					<AppUpdaterAccordion />
				</div>
			)}

			{/* Шапка с поиском и добавлением */}
			<div className='flex shrink-0 items-center gap-2 border-b border-border p-4'>
				<div className='relative flex-1'>
					<Search strokeWidth={0.5} size={20} className='pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 text-ws-3' />
					<Input
						value={searchQuery}
						onChange={(e) => handleSearch(e.target.value)}
						placeholder='Поиск плагинов...'
						className='h-9 pl-7 text-base md:text-sm'
					/>
				</div>
				<Button
					variant='ghost'
					size='icon'
					onClick={handleAddPlugin}
					className='h-auto w-auto p-1 text-ws-3 hover:bg-transparent hover:text-ws-2 active:scale-100 disabled:text-ws-5 [&_svg]:size-auto'
					title='Добавить плагин (.fsmplug)'
				>
					<Plus strokeWidth={2} size={24} />
				</Button>
			</div>

			{/* Список: аккордеон на каждый тип ноды */}
			<div className='flex-1 overflow-auto p-4 [&::-webkit-scrollbar-thumb]:rounded [&::-webkit-scrollbar-thumb]:bg-black/20 [&::-webkit-scrollbar]:w-2'>
				{typeGroups.length > 0 ? (
					<div className='flex flex-col gap-1.5'>
						{typeGroups.map(({ nodeType, color, rows }) => (
							<PluginTypeAccordion
								key={nodeType}
								nodeType={nodeType}
								color={color}
								count={rows.length}
								open={isTypeOpen(nodeType)}
								onToggle={() => toggleType(nodeType)}
							>
								{rows.map(({ plugin, isMainVersion }) => (
									<PluginSortableListItem
										key={pluginKey(plugin)}
										plugin={plugin}
										isMainVersion={isMainVersion}
										builds={lineBuilds ? (lineBuilds.get(pluginKey(plugin)) ?? []) : null}
										currentSet={catalog.status?.currentSet ?? null}
										starterSet={catalog.status?.starterSet ?? null}
									/>
								))}
							</PluginTypeAccordion>
						))}
					</div>
				) : (
					<div className='rounded border border-dashed border-border bg-card p-8 text-center text-muted-foreground'>
						{searchQuery ? 'Ничего не найдено' : 'Список плагинов пуст. Нажмите + чтобы добавить тестовый плагин'}
					</div>
				)}
			</div>
		</div>
	);
};
