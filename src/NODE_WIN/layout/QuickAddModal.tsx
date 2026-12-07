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

interface QuickAddModalProps {
	open: boolean;
	position: { x: number; y: number };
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
};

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

function QuickAddModal({ open, position, onClose, onAddNode }: QuickAddModalProps) {
	const [query, setQuery] = useState('');
	const [selectedIndex, setSelectedIndex] = useState(0);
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
					};
				});
		},
		// rebuild when modal opens to pick up any new plugin definitions
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[open],
	);

	const displayedItems = useMemo<NodeOption[]>(() => {
		if (!query.trim()) {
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
		}

		const terms = query.split(/\s+/).filter(Boolean);
		const matches = allNodes.filter((n) => matchesQuery(n.label, terms));
		matches.sort((a, b) => {
			const diff = (usageCount[b.type] ?? 0) - (usageCount[a.type] ?? 0);
			return diff !== 0 ? diff : a.label.localeCompare(b.label);
		});
		return matches.slice(0, 15);
	}, [query, allNodes, lastUsed, usageCount]);

	useEffect(() => {
		if (open) {
			setQuery('');
			setSelectedIndex(0);
			requestAnimationFrame(() => inputRef.current?.focus());
		}
	}, [open]);

	useEffect(() => {
		setSelectedIndex(0);
	}, [displayedItems]);

	useEffect(() => {
		if (!listRef.current) return;
		const item = listRef.current.children[selectedIndex] as HTMLElement | undefined;
		item?.scrollIntoView({ block: 'nearest' });
	}, [selectedIndex]);

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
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
		[displayedItems, selectedIndex, onAddNode, onClose],
	);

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
				className='w-[280px] overflow-hidden rounded-sm border-border bg-popover p-0 shadow-ws-menu'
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

				{displayedItems.length > 0 && (
					<ul ref={listRef} role='listbox' className='max-h-[200px] overflow-y-auto'>
						{displayedItems.map((item, i) => {
							const color = (colorTypes[item.colorType] as string) ?? (colorTypes.default as string);
							const isSelected = i === selectedIndex;
							const build = item.pluginId && item.line ? activeBuilds.get(`${item.pluginId}@${item.line}`) : undefined;
							return (
								<li
									key={item.id}
									role='option'
									aria-selected={isSelected}
									title={build ? buildTitle(build, { currentSet, starterSet }) : undefined}
									onMouseDown={(e) => {
										e.preventDefault();
										onAddNode(item.id);
									}}
									onMouseEnter={() => setSelectedIndex(i)}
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
										<span
											className={cn('ml-auto select-none text-[0.625rem] font-semibold', !isSelected && 'text-warning')}
											style={isSelected ? { color } : undefined}
										>
											вручную
										</span>
									)}
									{/* Версия — только когда версий несколько: иначе в списке две
									    неразличимые строки, и выбрать нужную нельзя. */}
									{item.version && (
										<span
											className={cn('select-none font-mono text-[0.6875rem] opacity-50', !isSelected && 'text-ws-2')}
											style={isSelected ? { color } : undefined}
										>
											{item.version}
										</span>
									)}
								</li>
							);
						})}
					</ul>
				)}

				{query.trim() && displayedItems.length === 0 && (
					<div className='px-3 py-1.5'>
						<p className='text-[0.6875rem] text-ws-4'>No matching nodes</p>
					</div>
				)}

				{!query.trim() && displayedItems.length === 0 && (
					<div className='px-3 py-1.5'>
						<p className='text-[0.6875rem] text-ws-4'>Start typing to search nodes</p>
					</div>
				)}
			</PopoverContent>
		</Popover>
	);
}

export default memo(QuickAddModal);
