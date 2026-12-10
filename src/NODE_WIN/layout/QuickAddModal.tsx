import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { findAddableDefinition, getAddableNodeDefinitions, getMultiVersionPlugins } from '../definitions';
import { CustomNodeData } from '../definitions/types';
import { useNodeQuickAdd_store } from '@/Store/Node/useNodeQuickAdd_store';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { Input } from '@kit/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@kit/ui/popover';
import { cn } from '@kit/ui/cn';
import { usePluginBuilds_store } from '@/Store/Node/usePluginBuilds_store';
import { buildTitle } from '@/Utils/pluginBuildText';
import { ChevronRight } from 'lucide-react';
import { compareNodeGroups } from '@/Utils/nodeGroupOrder';
import { acceptsTypes } from '@/NODE_WIN/utils/selectedTypeOf';

/**
 * `recent` — Tab: без поиска недавние ноды (как было);
 * `all` — правая кнопка по холсту или связь, брошенная в пустоту: меню в два уровня — слева
 * группы, как в колонке справа (порядок — `compareNodeGroups`), справа ноды выбранной группы;
 * сверху поиск — с ним список плоский, по всем группам (как меню нод на сайте).
 */
export type QuickAddMode = 'recent' | 'all';

interface QuickAddModalProps {
	open: boolean;
	position: { x: number; y: number };
	mode: QuickAddMode;
	/**
	 * Связь, брошенная в пустоту: типы её выхода. В меню — только ноды, у которых есть вход,
	 * принимающий их все (пусто — тип ещё не известен: любые ноды со входом). `null` — не связь.
	 */
	connectTypes: string[] | null;
	onClose: () => void;
	/** id определения (`type@version` у плагинов), а не тип: версий одного плагина может быть несколько. */
	onAddNode: (defId: string) => void;
}

type NodeOption = {
	/** `type@version` у плагинных нод, `type` у встроенных — по нему и добавляем. */
	id: string;
	type: string;
	label: string;
	colorType: string;
	/** Не null, только когда у плагина загружено несколько версий (как в шапке ноды и в сайдбаре). */
	version: string | null;
	/** Плагин и линия — по ним ищется действующая сборка (номер, «вручную»). */
	pluginId?: string;
	line?: string;
	/** Входы ноды — для отбора по связи, брошенной в пустоту. */
	inputs?: { acceptedTypes?: string[] }[];
};

type Row = { key: string; item: NodeOption; index: number };
type Group = { colorType: string; items: NodeOption[] };

const flatRows = (items: NodeOption[]): Row[] => items.map((item, index) => ({ key: item.id, item, index }));

/** Есть ли у ноды вход, который примет связь этих типов (типов нет — любой вход). */
function acceptsConnect(item: NodeOption, types: string[]): boolean {
	return (item.inputs ?? []).some((p) => acceptsTypes(p.acceptedTypes, types));
}

function matchesQuery(label: string, terms: string[]): boolean {
	// Дефис — НЕ разделитель: им оформлены декоративные лейблы управляющих нод
	// («-= Loop =-»). Пока он резал строку, `split` оставлял на месте ведущего и
	// хвостового дефиса пустые слова (['', '=', 'Loop', '=', '']), слово «Loop»
	// уезжало на третью позицию, и позиционное сравнение ниже до него не доходило —
	// нода не находилась вовсе. Теперь «-=» остаётся целым словом: по нему ищутся
	// все помеченные так ноды, а «loop» ловится поблажкой на следующее слово.
	const words = label.split(/[\s._]+/);
	if (words.length < terms.length) return false;

	for (let i = 0; i < terms.length; i++) {
		const term = terms[i].toLowerCase();
		const word = words[i].toLowerCase();
		const nextWord = (words[i + 1] ?? words[i]).toLowerCase();
		if (!word.startsWith(term) && !nextWord.startsWith(term)) return false;
	}
	return true;
}

function QuickAddModal({ open, position, mode, connectTypes, onClose, onAddNode }: QuickAddModalProps) {
	const [query, setQuery] = useState('');
	const [selectedIndex, setSelectedIndex] = useState(0);
	// Меню в два уровня: выбранная группа и где сейчас стрелки — в группах или в нодах.
	const [groupIndex, setGroupIndex] = useState(0);
	const [side, setSide] = useState<'groups' | 'nodes'>('groups');
	const twoLevel = (mode === 'all' || connectTypes !== null) && !query.trim();
	const inputRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLUListElement>(null);

	const lastUsed = useNodeQuickAdd_store((s) => s.lastUsed);
	const usageCount = useNodeQuickAdd_store((s) => s.usageCount);
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	// Действующие сборки линий (use-plugin-catalog, 5.6): номер — в подсказке, ручная — меткой.
	const activeBuilds = usePluginBuilds_store((s) => s.active);
	const currentSet = usePluginBuilds_store((s) => s.currentSet);
	const starterSet = usePluginBuilds_store((s) => s.starterSet);

	// eslint-disable-next-line react-hooks/exhaustive-deps
	const allNodes = useMemo<NodeOption[]>(
		() => {
			const multi = getMultiVersionPlugins();
			// Только последняя линия каждого плагина (add-plugin-catalog, решение 3а).
			return getAddableNodeDefinitions()
				.filter((n) => n.deletable !== false)
				.map((n) => {
					const pluginId = (n as any).pluginId as string | undefined;
					const pluginVersion = (n as any).pluginVersion as string | undefined;
					return {
						id: ((n as any).id as string) ?? (n.type as string),
						type: n.type as string,
						label: (n.data as CustomNodeData).label,
						colorType: (n.data as CustomNodeData).colorType,
						version: pluginId && pluginVersion && multi.has(pluginId) ? pluginVersion : null,
						pluginId,
						line: pluginVersion,
						inputs: ((n.data as CustomNodeData).properties ?? []).filter((p) => p.isInput),
					};
				});
		},
		// rebuild when modal opens to pick up any new plugin definitions
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[open],
	);

	const pool = useMemo(() => (connectTypes ? allNodes.filter((n) => acceptsConnect(n, connectTypes)) : allNodes), [allNodes, connectTypes]);

	// Группы — как в колонке справа: по colorType, порядок групп — compareNodeGroups, ноды по алфавиту.
	const groups = useMemo<Group[]>(() => {
		const byGroup = new Map<string, NodeOption[]>();
		for (const n of pool) {
			const ct = n.colorType || 'default';
			if (!byGroup.has(ct)) byGroup.set(ct, []);
			byGroup.get(ct)!.push(n);
		}
		return [...byGroup.keys()].sort(compareNodeGroups).map((colorType) => ({
			colorType,
			items: byGroup.get(colorType)!.sort((a, b) => a.label.localeCompare(b.label)),
		}));
	}, [pool]);
	const activeGroup = twoLevel ? groups[Math.min(groupIndex, groups.length - 1)] : undefined;

	const { displayedItems, rows } = useMemo<{ displayedItems: NodeOption[]; rows: Row[] }>(() => {
		if (query.trim()) {
			const terms = query.split(/\s+/).filter(Boolean);
			const matches = pool.filter((n) => matchesQuery(n.label, terms));
			matches.sort((a, b) => {
				const diff = (usageCount[b.type] ?? 0) - (usageCount[a.type] ?? 0);
				return diff !== 0 ? diff : a.label.localeCompare(b.label);
			});
			const top = matches.slice(0, mode === 'all' ? 40 : 15);
			return { displayedItems: top, rows: flatRows(top) };
		}

		if (mode === 'all' || connectTypes) {
			// Два уровня: справа — ноды выбранной группы.
			const items = activeGroup?.items ?? [];
			return { displayedItems: items, rows: flatRows(items) };
		}

		const recent = (() => {
			// Недавние хранят тип. Тип старой линии плагина ведёт на его последнюю линию;
			// если ею уже пользовались, второй строкой она не появляется.
			const seen = new Set<string>();
			return [...lastUsed]
				.sort((a, b) => (usageCount[b.type] ?? 0) - (usageCount[a.type] ?? 0))
				.map((entry) => {
					const def = findAddableDefinition(entry.type);
					const defId = def ? (((def as any).id as string | undefined) ?? (def.type as string)) : undefined;
					return (
						allNodes.find((n) => n.id === defId) ??
						allNodes.find((n) => n.type === entry.type) ?? {
							id: entry.type,
							type: entry.type,
							label: entry.label,
							colorType: 'default',
							version: null,
						}
					);
				})
				.filter((item) => {
					if (seen.has(item.id)) return false;
					seen.add(item.id);
					return true;
				});
		})();
		return { displayedItems: recent, rows: flatRows(recent) };
	}, [query, allNodes, pool, activeGroup, lastUsed, usageCount, mode, connectTypes]);

	useEffect(() => {
		if (open) {
			setQuery('');
			setSelectedIndex(0);
			setGroupIndex(0);
			setSide('groups');
			requestAnimationFrame(() => inputRef.current?.focus());
		}
	}, [open]);

	useEffect(() => {
		setSelectedIndex(0);
	}, [displayedItems]);

	useEffect(() => {
		if (!listRef.current) return;
		// По data-index: в списке по группам между строками нод — заголовки групп.
		const item = listRef.current.querySelector<HTMLElement>(`[data-index="${selectedIndex}"]`);
		item?.scrollIntoView({ block: 'nearest' });
	}, [selectedIndex]);

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			// Два уровня: ↑↓ по группам, → (или Enter) — в ноды группы, ← — обратно к группам.
			if (twoLevel && side === 'groups') {
				switch (e.key) {
					case 'ArrowDown':
						e.preventDefault();
						setGroupIndex((i) => Math.min(i + 1, groups.length - 1));
						return;
					case 'ArrowUp':
						e.preventDefault();
						setGroupIndex((i) => Math.max(i - 1, 0));
						return;
					case 'ArrowRight':
					case 'Enter':
						e.preventDefault();
						if (displayedItems.length) {
							setSide('nodes');
							setSelectedIndex(0);
						}
						return;
				}
			}
			if (twoLevel && side === 'nodes' && e.key === 'ArrowLeft') {
				e.preventDefault();
				setSide('groups');
				return;
			}
			switch (e.key) {
				case 'ArrowDown':
					e.preventDefault();
					setSelectedIndex((i) => Math.min(i + 1, displayedItems.length - 1));
					break;
				case 'ArrowUp':
					e.preventDefault();
					setSelectedIndex((i) => Math.max(i - 1, 0));
					break;
				case 'Enter':
					e.preventDefault();
					if (displayedItems[selectedIndex]) onAddNode(displayedItems[selectedIndex].id);
					break;
				case 'Escape':
				case 'Tab':
					e.preventDefault();
					onClose();
					break;
			}
		},
		[displayedItems, selectedIndex, onAddNode, onClose, twoLevel, side, groups.length],
	);

	// Строка ноды — одна для плоского списка (Tab, поиск) и для правой колонки меню в два уровня.
	const renderItem = (row: Row, isSelected: boolean) => {
		const { item, index: i } = row;
		const color = (colorTypes[item.colorType] as string) ?? (colorTypes.default as string);
		const build = item.pluginId && item.line ? activeBuilds.get(`${item.pluginId}@${item.line}`) : undefined;
		return (
			<li
				key={row.key}
				data-index={i}
				role='option'
				aria-selected={isSelected}
				title={build ? buildTitle(build, { currentSet, starterSet }) : undefined}
				onMouseDown={(e) => {
					e.preventDefault();
					onAddNode(item.id);
				}}
				onMouseEnter={() => {
					setSelectedIndex(i);
					if (twoLevel) setSide('nodes');
				}}
				// Цвет группы — из словаря: полоска слева и подсветка выбранной строки.
				className='flex cursor-pointer select-none items-center justify-between gap-2 px-3 py-[3px] [background-color:var(--qa-bg)] hover:[background-color:var(--qa-hover)]'
				style={
					{
						borderLeft: `3px solid ${isSelected ? color : 'transparent'}`,
						'--qa-bg': isSelected ? color + '20' : 'transparent',
						'--qa-hover': isSelected ? color + '30' : 'hsl(var(--ws-text-1) / 0.08)',
					} as React.CSSProperties
				}
			>
				<span className={cn('text-xs', isSelected ? 'font-semibold' : 'font-normal text-ws-2')} style={isSelected ? { color } : undefined}>
					{item.label}
				</span>
				{/* Ручная сборка перекрывает каталог для своей линии — видно и здесь. */}
				{build?.source === 'manual' && (
					<span className={cn('ml-auto select-none text-[0.625rem] font-semibold', !isSelected && 'text-warning')} style={isSelected ? { color } : undefined}>
						вручную
					</span>
				)}
				{/* Версия — только когда версий несколько: иначе в списке две
				    неразличимые строки, и выбрать нужную нельзя. */}
				{item.version && (
					<span className={cn('select-none font-mono text-[0.6875rem] opacity-50', !isSelected && 'text-ws-2')} style={isSelected ? { color } : undefined}>
						{item.version}
					</span>
				)}
			</li>
		);
	};

	// Точка, где открыли окно: к ней привязано всплывающее окно kit/ui (левый верхний угол — в точке).
	const anchorRef = useMemo(
		() => ({ current: { getBoundingClientRect: () => DOMRect.fromRect({ x: position.x, y: position.y, width: 0, height: 0 }) } }),
		[position.x, position.y],
	);

	if (!open) return null;

	return (
		// modal: щелчок мимо окна только закрывает его и не доходит до холста — как прежняя
		// прозрачная подложка. Слой — общий для kit/ui (z-50), без своих z-index.
		<Popover
			open
			modal
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
		>
			<PopoverAnchor virtualRef={anchorRef} />
			<PopoverContent
				side='bottom'
				align='start'
				sideOffset={0}
				avoidCollisions={false}
				// Фокус в поле ставит эффект выше (requestAnimationFrame), как и раньше.
				onOpenAutoFocus={(e) => e.preventDefault()}
				className={cn('overflow-hidden rounded-sm border-border bg-popover p-0 shadow-ws-menu', twoLevel ? 'w-[440px]' : 'w-[280px]')}
			>
				<div className='border-b border-border px-3 py-1.5'>
					<Input
						ref={inputRef}
						variant='box'
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={handleKeyDown}
						placeholder='Add node...'
						className='h-auto rounded-none border-0 bg-transparent p-0 text-[0.8125rem] text-ws-1 placeholder:text-xs placeholder:text-ws-4 focus-visible:ring-0 focus-visible:ring-offset-0 md:text-[0.8125rem]'
					/>
				</div>

				{connectTypes && (
					<div className='border-b border-border px-3 py-1 text-[0.6875rem] text-ws-4'>
						Connect: <span className='font-mono text-ws-2'>{connectTypes.length ? connectTypes.join(' + ') : 'any'}</span>
					</div>
				)}

				{twoLevel ? (
					groups.length > 0 && (
						// Два уровня: слева группы (как в колонке справа), справа — ноды выбранной группы.
						<div className='flex max-h-[320px]'>
							<ul role='listbox' className='w-[150px] shrink-0 overflow-y-auto border-r border-border py-1'>
								{groups.map((group, gi) => {
									const color = (colorTypes[group.colorType] as string) ?? (colorTypes.default as string);
									const active = group === activeGroup;
									return (
										<li
											key={group.colorType}
											role='option'
											aria-selected={active}
											onMouseEnter={() => {
												setGroupIndex(gi);
												setSide('groups');
											}}
											onMouseDown={(e) => {
												e.preventDefault();
												setGroupIndex(gi);
												setSide('nodes');
												setSelectedIndex(0);
											}}
											className='flex cursor-pointer select-none items-center gap-1.5 px-2.5 py-[3px]'
											style={{ borderLeft: `3px solid ${color}`, backgroundColor: active ? color + (side === 'groups' ? '33' : '1f') : undefined }}
										>
											<span className='min-w-0 flex-1 truncate text-[0.6875rem] font-semibold uppercase' style={{ color }}>
												{group.colorType}
											</span>
											<span className='shrink-0 text-[0.625rem] text-ws-4'>{group.items.length}</span>
											<ChevronRight size={12} className='shrink-0 opacity-70' style={{ color }} />
										</li>
									);
								})}
							</ul>
							<ul ref={listRef} role='listbox' className='min-w-0 flex-1 overflow-y-auto py-1'>
								{rows.map((row) => renderItem(row, side === 'nodes' && row.index === selectedIndex))}
							</ul>
						</div>
					)
				) : (
					displayedItems.length > 0 && (
						<ul ref={listRef} role='listbox' className={cn('overflow-y-auto', mode === 'all' || connectTypes ? 'max-h-[320px]' : 'max-h-[200px]')}>
							{rows.map((row) => renderItem(row, row.index === selectedIndex))}
						</ul>
					)
				)}

				{query.trim() && displayedItems.length === 0 && (
					<div className='px-3 py-1.5'>
						<p className='text-[0.6875rem] text-ws-4'>No matching nodes</p>
					</div>
				)}

				{!query.trim() && connectTypes && groups.length === 0 && (
					<div className='px-3 py-1.5'>
						<p className='text-[0.6875rem] text-ws-4'>No nodes accept this type</p>
					</div>
				)}

				{(mode === 'all' || connectTypes) && (
					<div className='border-t border-border px-3 py-1 text-[0.6562rem] text-ws-4'>
						{twoLevel ? '↑↓ select · → nodes · ← groups · Enter add · Esc close' : '↑↓ select · Enter add · Esc close'}
					</div>
				)}

				{!query.trim() && !connectTypes && mode === 'recent' && displayedItems.length === 0 && (
					<div className='px-3 py-1.5'>
						<p className='text-[0.6875rem] text-ws-4'>Start typing to search nodes</p>
					</div>
				)}
			</PopoverContent>
		</Popover>
	);
}

export default memo(QuickAddModal);
