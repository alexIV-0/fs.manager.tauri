import { JsonNavigatorProperty, CustomNodeData, Property, isDynamicProperty, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';
import { commands, unwrap } from '@/Utils/specta';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useCascadeValidation } from '@/NODE_WIN/hooks/useCascadeValidation';
import { usePathStore } from '@/Store/Node/usePathStore';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@kit/ui/popover';
import { useEdges, useNodesData, useReactFlow, useStore, useUpdateNodeInternals } from '@xyflow/react';
import { ChevronRight, Braces, FileJson, Brackets, Search } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import InputHandle from '../components/InputHandle';
import PropertyLabelEditor from './PropertyLabelEditor';
import TooltipOrDelete from './TooltipOrDelete';
import { joinPath } from '@/Utils/joinPath';
import { afterFlowCommit } from '@/NODE_WIN/utils/afterFlowCommit';

interface JsonNavigatorProps {
	property: JsonNavigatorProperty;
	onChange?: (value: string) => void;
}

interface SearchResult {
	path: string[];
	displayPath: string;
	valuePreview: string;
	isLeaf: boolean;
}

// Возвращает ключи/индексы на заданном уровне (поддерживает массивы)
function getKeysAtPath(json: any, keyPath: string[]): string[] {
	let current = json;
	for (const key of keyPath) {
		if (current === null || typeof current !== 'object') return [];
		current = (current as any)[key];
	}
	if (current === null || typeof current !== 'object') return [];
	if (Array.isArray(current)) return current.map((_, i) => String(i));
	return Object.keys(current);
}

function isArrayAtPath(json: any, keyPath: string[]): boolean {
	let current = json;
	for (const key of keyPath) {
		if (current === null || typeof current !== 'object') return false;
		current = (current as any)[key];
	}
	return Array.isArray(current);
}

function getValueType(json: any, keyPath: string[]): string {
	let current = json;
	for (const key of keyPath) {
		if (current === null || typeof current !== 'object') return '';
		current = (current as any)[key];
	}
	if (current === null) return 'null';
	if (Array.isArray(current)) return 'array';
	return typeof current;
}

function buildDisplayPath(path: string[], json: any): string {
	const parts: string[] = [];
	let current = json;
	for (const key of path) {
		const parentIsArr = Array.isArray(current);
		parts.push(parentIsArr ? `[${key}]` : key);
		if (current !== null && typeof current === 'object') {
			current = (current as any)[key];
		}
	}
	return parts.join('.');
}

function searchJson(json: any, query: string): SearchResult[] {
	if (!query || query.length < 2) return [];
	const q = query.toLowerCase();
	const results: SearchResult[] = [];

	function traverse(obj: any, path: string[]) {
		if (results.length >= 50) return;
		if (obj === null || typeof obj !== 'object') return;

		const keys = Array.isArray(obj) ? obj.map((_, i) => String(i)) : Object.keys(obj);
		for (const key of keys) {
			if (results.length >= 50) return;
			const val = (obj as any)[key];
			const newPath = [...path, key];
			const isLeaf = val === null || typeof val !== 'object';

			const keyMatches = !Array.isArray(obj) && key.toLowerCase().includes(q);
			const valMatches = isLeaf && String(val).toLowerCase().includes(q);

			if (keyMatches || valMatches) {
				results.push({
					path: newPath,
					displayPath: buildDisplayPath(newPath, json),
					valuePreview: isLeaf ? String(val).slice(0, 40) : '',
					isLeaf,
				});
			}

			if (!isLeaf) traverse(val, newPath);
		}
	}

	traverse(json, []);
	return results;
}

// "key.subkey.leaf:video" -> { keys: ["key","subkey","leaf"], suffix: ":video" }
function parseValue(val: string): { keys: string[]; suffix: string } {
	const colonIdx = val.lastIndexOf(':');
	if (colonIdx !== -1) {
		const keysStr = val.slice(0, colonIdx);
		const suffix = val.slice(colonIdx);
		return { keys: keysStr ? keysStr.split('.').filter(Boolean) : [], suffix };
	}
	return { keys: val ? val.split('.').filter(Boolean) : [], suffix: '' };
}

function JsonNavigator({ property, onChange }: JsonNavigatorProps) {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const updateNodeInternals = useUpdateNodeInternals();
	const { handleEdgeRemoval, handleNodePropertyChange } = useCascadeValidation();
	const { path: projectPath } = usePathStore();
	// useViewport() ре-рендерит на каждый pan-tick. Подписываемся только на zoom.
	const zoom = useStore((s) => s.transform[2]);
	const edges = useEdges();

	const { controlProps } = property;
	// Переименование: динамическим — как было, «сайтовым» контролам — новое (см. isPropertyTextEditable)
	const canRename = isPropertyTextEditable(property);
	const tooltip = controlProps?.tooltip ?? '';
	const isDynamic = isDynamicProperty(property);

	const [value, setValue] = useState<string>(controlProps.value ?? '');
	const [jsonData, setJsonData] = useState<any>(null);
	const [jsonLoadError, setJsonLoadError] = useState<string>('');
	const [activeKeyIndex, setActiveKeyIndex] = useState<number | null>(null);
	const [dropdownKeys, setDropdownKeys] = useState<string[]>([]);
	const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
	const [searchQuery, setSearchQuery] = useState<string>('');

	const containerRef = useRef<HTMLDivElement>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const popperRef = useRef<HTMLDivElement>(null);
	const valueRef = useRef(value);

	const { keys: keySegments } = parseValue(value);

	// Реактивно читаем значение source property (pathNavigator или другого)
	const nodeSnapshot = useNodesData(nodeId);
	const jsonSourcePath = useMemo(() => {
		if (!nodeSnapshot) return '';
		const props = (nodeSnapshot.data as CustomNodeData).properties as Property[];
		const sourceId = controlProps.jsonSourcePropertyId;
		if (sourceId) {
			const sourceProp = props.find((p) => p.id === sourceId);
			if (sourceProp) {
				const val = (sourceProp.controlProps as any)?.value;
				return Array.isArray(val) ? (val[0] ?? '') : (val ?? '');
			}
		}
		for (const p of props) {
			if (p.id === property.id) continue;
			if (p.controlType === 'pathNavigator') {
				const val = (p.controlProps as any)?.value ?? '';
				if (val) return val as string;
			}
		}
		for (const p of props) {
			if (p.id === property.id) continue;
			const val = (p.controlProps as any)?.value;
			const strVal = Array.isArray(val) ? val[0] : val;
			if (typeof strVal === 'string' && strVal.endsWith('.json')) return strVal;
		}
		return '';
	}, [nodeSnapshot, controlProps.jsonSourcePropertyId, property.id]);

	// Тип из подключённого inputHandle
	const inputType = useMemo(() => {
		const edge = edges.find((e) => e.target === nodeId && e.targetHandle === property.id);
		if (!edge) return '';
		const sourceNode = reactFlow.getNode(edge.source);
		const co = sourceNode?.data?.computedOutput as Record<string, { type: string }> | null;
		return co?.[edge.sourceHandle ?? '']?.type ?? '';
	}, [edges, nodeId, property.id, reactFlow]);

	useEffect(() => {
		setValue(controlProps.value ?? '');
	}, [controlProps.value]);

	// Синхронизируем ref чтобы не было stale closure в эффекте ниже
	useEffect(() => {
		valueRef.current = value;
	}, [value]);

	// При смене JSON обрезаем путь до ближайшего валидного сегмента
	useEffect(() => {
		if (!jsonData) return;
		const currentValue = valueRef.current;
		if (!currentValue) return;

		const { keys } = parseValue(currentValue);
		if (keys.length === 0) return;

		let validLength = 0;
		let current = jsonData;
		for (const key of keys) {
			if (current === null || typeof current !== 'object') break;
			if (Array.isArray(current)) {
				const idx = parseInt(key);
				if (isNaN(idx) || idx >= current.length) break;
			} else {
				if (!(key in current)) break;
			}
			current = (current as any)[key];
			validLength++;
		}

		if (validLength === keys.length) return; // путь полностью валиден

		const newValue = keys.slice(0, validLength).join('.');
		setValue(newValue);
		onChange?.(newValue);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [jsonData]);

	const buildFullJsonPath = useCallback(
		async (relativePath: string): Promise<string> => {
			if (!relativePath) return '';
			if (relativePath.startsWith('/') || /^[A-Za-z]:\\/.test(relativePath)) return relativePath;
			if (!projectPath) return relativePath;
			return joinPath(projectPath, relativePath);
		},
		[projectPath],
	);

	useEffect(() => {
		const loadJson = async () => {
			if (!jsonSourcePath) {
				setJsonData(null);
				setJsonLoadError('No JSON file found in node');
				return;
			}
			try {
				const fullPath = await buildFullJsonPath(jsonSourcePath);
				if (!fullPath) {
					setJsonLoadError('Cannot resolve JSON path');
					setJsonData(null);
					return;
				}
				const content = unwrap(await commands.readFileSync(fullPath));
				if (!content) {
					setJsonLoadError('File is empty or not found');
					setJsonData(null);
					return;
				}
				const parsed = JSON.parse(content);
				setJsonData(parsed);
				setJsonLoadError('');
			} catch {
				setJsonData(null);
				setJsonLoadError('Failed to parse JSON');
			}
		};
		loadJson();
	}, [jsonSourcePath, buildFullJsonPath]);

	// Авто-открытие при загрузке JSON если путь не выбран
	useEffect(() => {
		if (!jsonData || value || !containerRef.current) return;
		const keys = getKeysAtPath(jsonData, []);
		if (keys.length === 0) return;
		setDropdownKeys(keys);
		setActiveKeyIndex(0);
		setAnchorEl(containerRef.current);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [jsonData]);

	// Фокус на поиск при открытии дропдауна
	useEffect(() => {
		if (activeKeyIndex !== null && anchorEl) {
			setTimeout(() => searchInputRef.current?.focus(), 50);
		} else {
			setSearchQuery('');
		}
	}, [activeKeyIndex, anchorEl]);

	const saveValue = useCallback(
		(newValue: string) => {
			setValue(newValue);
			onChange?.(newValue);
		},
		[onChange],
	);

	const closeDropdown = useCallback(() => {
		setActiveKeyIndex(null);
		setAnchorEl(null);
		setSearchQuery('');
	}, []);

	const handleKeySegmentClick = useCallback(
		(segIndex: number, e: React.MouseEvent<HTMLElement>) => {
			e.stopPropagation();
			if (!jsonData) return;
			if (activeKeyIndex === segIndex) {
				closeDropdown();
				return;
			}
			const pathToHere = keySegments.slice(0, segIndex);
			const keys = getKeysAtPath(jsonData, pathToHere);
			setDropdownKeys(keys);
			setActiveKeyIndex(segIndex);
			setAnchorEl(e.currentTarget);
			setSearchQuery('');
		},
		[jsonData, activeKeyIndex, keySegments, closeDropdown],
	);

	const handleAppendClick = useCallback(
		(e: React.MouseEvent<HTMLElement>) => {
			e.stopPropagation();
			if (!jsonData) return;
			const nextIndex = keySegments.length;
			if (activeKeyIndex === nextIndex) {
				closeDropdown();
				return;
			}
			const keys = getKeysAtPath(jsonData, keySegments);
			if (keys.length === 0) return;
			setDropdownKeys(keys);
			setActiveKeyIndex(nextIndex);
			setAnchorEl(containerRef.current);
			setSearchQuery('');
		},
		[jsonData, activeKeyIndex, keySegments, closeDropdown],
	);

	const handleSelectKey = useCallback(
		(key: string) => {
			if (activeKeyIndex === null) return;
			const newKeys = [...keySegments.slice(0, activeKeyIndex), key];
			const valueType = getValueType(jsonData, newKeys);
			const isLeaf = valueType !== 'object' && valueType !== 'array' && valueType !== '';

			if (isLeaf) {
				const suffix = inputType ? `:${inputType}` : `:${valueType}`;
				saveValue(newKeys.join('.') + suffix);
				closeDropdown();
			} else {
				saveValue(newKeys.join('.'));
				const nextKeys = getKeysAtPath(jsonData, newKeys);
				setDropdownKeys(nextKeys);
				setActiveKeyIndex(newKeys.length);
				setAnchorEl(containerRef.current);
				setSearchQuery('');
			}
		},
		[activeKeyIndex, keySegments, jsonData, inputType, saveValue, closeDropdown],
	);

	const handleSelectSearchResult = useCallback(
		(result: SearchResult) => {
			if (result.isLeaf) {
				const suffix = inputType ? `:${inputType}` : '';
				saveValue(result.path.join('.') + suffix);
				closeDropdown();
			} else {
				saveValue(result.path.join('.'));
				const nextKeys = getKeysAtPath(jsonData, result.path);
				setDropdownKeys(nextKeys);
				setActiveKeyIndex(result.path.length);
				setAnchorEl(containerRef.current);
				setSearchQuery('');
			}
		},
		[inputType, jsonData, saveValue, closeDropdown],
	);

	useEffect(() => {
		const handler = (e: MouseEvent) => {
			const inContainer = containerRef.current?.contains(e.target as Node);
			const inPopper = popperRef.current?.contains(e.target as Node);
			if (!inContainer && !inPopper) closeDropdown();
		};
		document.addEventListener('mousedown', handler);
		return () => document.removeEventListener('mousedown', handler);
	}, [closeDropdown]);

	const handleSaveLabel = useCallback(
		(newLabel: string) => {
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;
				const updatedProperties = (nodeData.properties as Property[]).map((p) =>
					p.id === property.id ? { ...p, controlProps: { ...p.controlProps, label: newLabel } } : p,
				);
				return { ...node, data: { ...nodeData, properties: updatedProperties } };
			});
		},
		[nodeId, property.id, reactFlow],
	);

	const handleDelete = useCallback(() => {
		const incomingEdges = reactFlow.getEdges().filter((e) => e.target === nodeId && e.targetHandle === property.id);
		if (incomingEdges.length > 0) {
			reactFlow.setEdges((eds) => eds.filter((e) => !(e.target === nodeId && e.targetHandle === property.id)));
		}
		reactFlow.updateNode(nodeId, (node) => {
			const nodeData = node.data as CustomNodeData;
			const updatedProperties = (nodeData.properties as Property[]).filter((p) => p.id !== property.id);
			return { ...node, data: { ...nodeData, properties: updatedProperties } };
		});
		afterFlowCommit(() => {
			incomingEdges.forEach((edge) => handleEdgeRemoval(edge));
			handleNodePropertyChange(nodeId);
			updateNodeInternals(nodeId);
		});
	}, [nodeId, property.id, reactFlow, handleEdgeRemoval, handleNodePropertyChange, updateNodeInternals]);

	const hasNextLevel = jsonData && keySegments.length > 0 && getKeysAtPath(jsonData, keySegments).length > 0;
	const isAtLeaf = jsonData && keySegments.length > 0 && !hasNextLevel;

	const searchResults = useMemo(() => (jsonData && searchQuery.length >= 2 ? searchJson(jsonData, searchQuery) : []), [jsonData, searchQuery]);
	const isSearchActive = searchQuery.length >= 2;

	// Строка выпадашки: ключ или найденный путь.
	const ITEM_CLASS = 'flex w-full cursor-pointer items-center gap-2 px-3 py-[3px] text-ws-2 hover:bg-ws-hover hover:text-ws-1';

	return (
		<div className='nodrag flex flex-col gap-1 px-3'>
			<div className='relative flex items-center gap-2'>
				{property.isInput && <InputHandle property={property} />}
				<PropertyLabelEditor label={controlProps?.label ?? ''} canRename={canRename} onSave={handleSaveLabel} />
				<TooltipOrDelete isDynamic={isDynamic} tooltip={tooltip} onDelete={handleDelete} property={property} />
			</div>

			{jsonLoadError && <span className='px-1 text-sm italic text-ws-4'>{jsonLoadError}</span>}

			{/* Закрытие — подложкой ниже и слушателем mousedown на документе, поэтому свои закрытия
			    Radix выключены. Фокус в поиск ставит эффект выше, не Radix. */}
			<Popover open={activeKeyIndex !== null && Boolean(anchorEl)}>
				<PopoverAnchor asChild>
					<div
						ref={containerRef}
						onClick={handleAppendClick}
						className={cn(
							'flex min-h-8 select-none flex-wrap items-center gap-0.5 rounded border border-foreground/10 bg-ws-control px-2 py-1',
							jsonData ? 'cursor-pointer' : 'cursor-default opacity-50',
						)}
					>
						{keySegments.length === 0 && (
							<span className='pointer-events-none flex-1 text-sm text-ws-5'>
								{jsonData ? 'Click to select key...' : 'Waiting for JSON...'}
							</span>
						)}

						{keySegments.map((seg, i) => {
							const isActive = activeKeyIndex === i;
							const parentIsArr = i > 0 && isArrayAtPath(jsonData, keySegments.slice(0, i));
							const displaySeg = parentIsArr ? `[${seg}]` : seg;
							const segIsArr = isArrayAtPath(jsonData, keySegments.slice(0, i + 1));
							return (
								<div key={i} className='flex items-center gap-0.5'>
									{i > 0 && <ChevronRight size={12} className='shrink-0 text-ws-5' />}
									<div
										onClick={(e) => handleKeySegmentClick(i, e)}
										className={cn(
											'flex items-center gap-1 rounded-sm px-1 py-px text-sm',
											isActive ? 'bg-ws-select/35 text-ws-1' : 'text-ws-2',
											jsonData ? 'cursor-pointer hover:bg-ws-hover hover:text-ws-1' : 'cursor-default',
										)}
									>
										{i === 0 &&
											(segIsArr ? (
												<Brackets size={12} className='shrink-0 text-ws-4' />
											) : (
												<Braces size={12} className='shrink-0 text-ws-4' />
											))}
										{displaySeg}
									</div>
								</div>
							);
						})}

						{/* Следующий уровень: стрелка если есть дети, :type если лист */}
						{hasNextLevel && (
							<div onClick={(e) => e.stopPropagation()} className='flex items-center px-0.5 text-ws-5'>
								<ChevronRight size={12} />
							</div>
						)}
						{isAtLeaf && inputType && <span className='pointer-events-none ml-0.5 text-sm italic text-primary'>:{inputType}</span>}
					</div>
				</PopoverAnchor>

				{/* Backdrop — блокирует скролл канваса и клики вне дропдауна */}
				{activeKeyIndex !== null && (
					<div onMouseDown={() => closeDropdown()} onWheel={(e) => e.stopPropagation()} className='fixed inset-0 z-[1299]' />
				)}

				{/* Внешний слой — только место (ширина поля без масштаба); видимая выпадашка внутри
				    масштабирована под zoom холста от левого верхнего угла — как раньше в Popper. */}
				<PopoverContent
					side='bottom'
					align='start'
					sideOffset={4}
					className='z-[1300] w-auto rounded-none border-0 bg-transparent p-0 shadow-none'
					style={{ width: containerRef.current?.offsetWidth }}
					onOpenAutoFocus={(e) => e.preventDefault()}
					onCloseAutoFocus={(e) => e.preventDefault()}
					onInteractOutside={(e) => e.preventDefault()}
					onEscapeKeyDown={(e) => e.preventDefault()}
				>
					<div
						ref={popperRef}
						className='nowheel flex max-h-[320px] w-full flex-col overflow-hidden rounded-md border border-foreground/10 bg-popover text-popover-foreground'
						style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
					>
						{/* Поиск */}
						<div className='flex items-center gap-2 border-b border-foreground/10 px-3 py-1.5'>
							<Search size={13} className='shrink-0 text-ws-4' />
							<Input
								ref={searchInputRef}
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								placeholder='Search keys & values...'
								onMouseDown={(e) => e.stopPropagation()}
								className='h-auto flex-1 border-0 bg-transparent p-0 text-sm text-ws-2 placeholder:text-ws-5 md:text-sm'
							/>
						</div>

						<div className='flex-1 overflow-y-auto'>
							{isSearchActive ? (
								searchResults.length === 0 ? (
									<div className='px-3 py-2 text-sm italic text-ws-4'>No results</div>
								) : (
									searchResults.map((result, idx) => (
										<div
											key={idx}
											onMouseDown={(e) => {
												e.preventDefault();
												handleSelectSearchResult(result);
											}}
											className={ITEM_CLASS}
										>
											{result.isLeaf ? (
												<FileJson size={13} className='shrink-0 text-ws-4' />
											) : (
												<Braces size={13} className='shrink-0 text-ws-3' />
											)}
											<div className='min-w-0 flex-1'>
												<div className='text-sm leading-tight'>{result.displayPath}</div>
												{result.valuePreview && (
													<div className='truncate text-xs leading-tight text-primary opacity-80'>{result.valuePreview}</div>
												)}
											</div>
										</div>
									))
								)
							) : (
								dropdownKeys.map((key) => {
									const parentPath = keySegments.slice(0, activeKeyIndex ?? 0);
									const parentIsArray = isArrayAtPath(jsonData, parentPath);
									const pathToKey = [...parentPath, key];
									const valType = getValueType(jsonData, pathToKey);
									const isObj = valType === 'object';
									const isArr = valType === 'array';
									const displayKey = parentIsArray ? `[${key}]` : key;

									return (
										<div
											key={key}
											onMouseDown={(e) => {
												e.preventDefault();
												handleSelectKey(key);
											}}
											className={ITEM_CLASS}
										>
											{isArr ? (
												<Brackets size={13} className='shrink-0 text-ws-3' />
											) : isObj ? (
												<Braces size={13} className='shrink-0 text-ws-3' />
											) : (
												<FileJson size={13} className='shrink-0 text-ws-4' />
											)}
											<span className='flex-1 text-sm leading-snug'>{displayKey}</span>
											{!isObj && <span className='shrink-0 text-xs italic text-primary'>{valType}</span>}
										</div>
									);
								})
							)}
						</div>
					</div>
				</PopoverContent>
			</Popover>
		</div>
	);
}

export default memo(JsonNavigator);
