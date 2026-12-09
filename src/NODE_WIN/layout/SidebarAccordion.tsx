// src/NODE_WIN/components/Sidebar/SidebarAccordion.tsx
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { CustomNodeData } from '@/NODE_WIN/definitions/types';
import { getAddableNodeDefinitions, getNodeDefinitions, useNodeDefinitionsRevision } from '@/NODE_WIN/definitions';
import { Collapsible, CollapsibleContent } from '@kit/ui/collapsible';
import { Input } from '@kit/ui/input';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { DragEvent, memo, useEffect, useMemo, useState } from 'react';
import SideNode from './SidebarList';
import { compareNodeGroups } from '@/Utils/nodeGroupOrder';

interface GroupedNodes {
	colorType: string;
	color: string;
	nodes: ReturnType<typeof getNodeDefinitions>;
}

interface SidebarAccordionProps {
	/** Optional: called when a node label is clicked (for doc mode) */
	onNodeClick?: (nodeType: string) => void;
	/** Optional: highlights the selected node type */
	selectedNodeType?: string | null;
	/** Optional: if provided, uses external search value and hides internal search field */
	externalSearch?: string;
}

function SidebarAccordion({ onNodeClick, selectedNodeType, externalSearch }: SidebarAccordionProps = {}) {
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const [internalSearch, setInternalSearch] = useState('');
	const search = externalSearch ?? internalSearch;
	const hideSearchField = externalSearch !== undefined;
	const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
		try {
			const saved = localStorage.getItem('sidebar-accordion-groups');
			return saved ? JSON.parse(saved) : {};
		} catch {
			return {};
		}
	});

	useEffect(() => {
		localStorage.setItem('sidebar-accordion-groups', JSON.stringify(openGroups));
	}, [openGroups]);

	// Только последняя линия каждого плагина: новые ноды ставятся из неё, а ноды старых
	// линий в графах работают дальше и переводятся кнопкой «Обновить» (add-plugin-catalog, 3а).
	// Ревизия — чтобы после `plugins-changed` (новый набор, снятая ручная сборка) список
	// перестроился сразу, а не при следующем вводе в поиск (use-plugin-catalog, 5.6).
	const definitionsRevision = useNodeDefinitionsRevision();
	// eslint-disable-next-line react-hooks/exhaustive-deps
	const nodes = useMemo(() => getAddableNodeDefinitions(), [definitionsRevision]);

	// Группируем по colorType
	const groups = useMemo<GroupedNodes[]>(() => {
		const filtered = nodes.filter((n) => {
			const label = (n.data as CustomNodeData)?.label ?? '';
			return label.toLowerCase().includes(search.toLowerCase());
		});

		const map = new Map<string, typeof filtered>();
		filtered.forEach((node) => {
			const ct = (node.data as CustomNodeData)?.colorType ?? 'default';
			if (!map.has(ct)) map.set(ct, []);
			map.get(ct)!.push(node);
		});

		return Array.from(map.entries())
			.sort(([a], [b]) => compareNodeGroups(a, b))
			.map(([colorType, nodes]) => ({
				colorType,
				color: (colorTypes[colorType] as string) ?? (colorTypes.default as string),
				nodes: [...nodes].sort((a, b) => {
					const labelA = ((a.data as CustomNodeData)?.label ?? '').toLowerCase();
					const labelB = ((b.data as CustomNodeData)?.label ?? '').toLowerCase();
					return labelA.localeCompare(labelB);
				}),
			}));
	}, [nodes, colorTypes, search]);

	// Если есть поиск — раскрываем все группы
	const isGroupOpen = (colorType: string) => {
		if (search.trim()) return true;
		return openGroups[colorType] ?? true; // по умолчанию открыты
	};

	const toggleGroup = (colorType: string) => {
		setOpenGroups((prev) => ({ ...prev, [colorType]: !isGroupOpen(colorType) }));
	};

	return (
		<div className='flex h-full flex-col overflow-hidden'>
			{!hideSearchField && (
				<div className='p-2'>
					<div className='relative'>
						<Search size={14} className='pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 text-muted-foreground' />
						<Input
							placeholder='Search nodes...'
							value={internalSearch}
							onChange={(e) => setInternalSearch(e.target.value)}
							className='h-7 pl-6 text-xs md:text-xs'
						/>
					</div>
				</div>
			)}

			{/* Группы */}
			<div className='flex flex-1 flex-col gap-1 overflow-y-auto px-2'>
				{groups.map(({ colorType, color, nodes }) => {
					const open = isGroupOpen(colorType);

					return (
						<div key={colorType}>
							{/* Заголовок группы. Цвет группы — из словаря, фон и наведение — его прозрачные оттенки. */}
							<div
								className='flex cursor-pointer select-none flex-row items-center gap-1 rounded px-2 py-[2.4px] [background-color:var(--grp-bg)] hover:[background-color:var(--grp-hover)]'
								style={
									{
										'--grp-bg': color + '33', // прозрачный фон
										'--grp-hover': color + '55',
										borderLeft: `3px solid ${color}`,
									} as React.CSSProperties
								}
								onClick={() => toggleGroup(colorType)}
							>
								{open ? <ChevronDown size={14} color={color} /> : <ChevronRight size={14} color={color} />}
								<span className='text-[0.6875rem] font-semibold uppercase' style={{ color }}>
									{colorType}
								</span>
								<span className='ml-auto text-[0.625rem] opacity-50'>{nodes.length}</span>
							</div>

							{/* Ноды группы */}
							<Collapsible open={open}>
								<CollapsibleContent>
									<div className='flex flex-col gap-[2.4px] pb-1 pt-[2.4px]'>
										{nodes.map((node) => (
											<SideNode
												key={node.id}
												onDragStart={(event: DragEvent) => {
													if (!node.type) return;
													// id определения (`type@линия`), а не тип: у линий одного плагина тип
													// может совпадать (useDragAndDrop ищет по id, тип — запасной путь).
													event.dataTransfer.setData('application/reactflow', node.id ?? node.type);
													event.dataTransfer.effectAllowed = 'move';
												}}
												onClick={onNodeClick && node.type ? () => onNodeClick(node.type!) : undefined}
												nodeData={(node.data as CustomNodeData) ?? {}}
												draggable={node.deletable === undefined || node.deletable}
												style={
													selectedNodeType && selectedNodeType === node.type
														? { outline: `2px solid ${colorTypes[node.data.colorType as string] ?? colorTypes.default}`, outlineOffset: 1 }
														: undefined
												}
											/>
										))}
									</div>
								</CollapsibleContent>
							</Collapsible>
						</div>
					);
				})}
			</div>
		</div>
	);
}

export default memo(SidebarAccordion);
