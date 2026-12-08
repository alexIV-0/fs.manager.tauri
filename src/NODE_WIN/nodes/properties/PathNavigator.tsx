import { PathNavigatorProperty, CustomNodeData, Property, isDynamicProperty, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';
import { commands, unwrap } from '@/Utils/specta';
import { listFolder } from '@/Utils/storageSeam';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useCascadeValidation } from '@/NODE_WIN/hooks/useCascadeValidation';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { typeOfFile_store } from '@/Store/MainWin/pathPattern_store';
import { usePathStore } from '@/Store/Node/usePathStore';
import { cn } from '@kit/ui/cn';
import { Popover, PopoverAnchor, PopoverContent } from '@kit/ui/popover';
import { useReactFlow, useStore, useUpdateNodeInternals } from '@xyflow/react';
import { Folder, File, ChevronRight } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import InputHandle from '../components/InputHandle';
import PropertyLabelEditor from './PropertyLabelEditor';
import TooltipOrDelete from './TooltipOrDelete';
import { joinPath } from '@/Utils/joinPath';
import { toStoredPath } from '@/Utils/projectPath';
import { afterFlowCommit } from '@/NODE_WIN/utils/afterFlowCommit';

interface PathNavigatorProps {
	property: PathNavigatorProperty;
	onChange?: (value: string) => void;
}

interface FsItem {
	name: string;
	isDir: boolean;
}

const CUSTOM_FILE = 'Custom File...';
const CUSTOM_FOLDER = 'Custom Folder...';

function PathNavigator({ property, onChange }: PathNavigatorProps) {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const updateNodeInternals = useUpdateNodeInternals();
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const defColor = colorTypes.default as string;
	const fileTypes = typeOfFile_store((s) => s.patternStore);
	// useViewport() ре-рендерит на каждый pan-tick. Подписываемся только на zoom.
	const zoom = useStore((s) => s.transform[2]);
	const { handleEdgeRemoval, handleNodePropertyChange } = useCascadeValidation();
	const { path: projectPath } = usePathStore();

	const { controlProps } = property;
	// Переименование: динамическим — как было, «сайтовым» контролам — новое (см. isPropertyTextEditable)
	const canRename = isPropertyTextEditable(property);
	const tooltip = controlProps?.tooltip ?? '';
	const isDynamic = isDynamicProperty(property);

	const [value, setValue] = useState<string>(controlProps.value ?? '');
	const [activeSegIndex, setActiveSegIndex] = useState<number | null>(null);
	const [items, setItems] = useState<FsItem[]>([]);
	const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);

	const containerRef = useRef<HTMLDivElement>(null);
	const segRefs = useRef<Map<number, HTMLElement>>(new Map());

	const segments = value ? value.split('/').filter(Boolean) : [];

	// Флаг пишется при выборе. У графов, сохранённых до его появления, его нет —
	// для них откатываемся на старую эвристику, иначе уже выбранный файл начал бы
	// рисоваться папкой.
	const isFolderValue = controlProps.isFolder ?? (segments.length > 0 ? !segments[segments.length - 1].includes('.') : false);

	useEffect(() => {
		setValue(controlProps.value ?? '');
	}, [controlProps.value]);

	const loadItems = useCallback(
		async (segsUpTo: string[]) => {
			if (!projectPath) return;
			const dirPath = segsUpTo.length > 0 ? joinPath(projectPath, ...segsUpTo) : projectPath;
			try {
				// Через шов состава: корень навигатора — папка проекта ($projectPathGD),
				// а она может быть в облачном зеркале. Читая диск, навигатор не показывал
				// бы нескачанные папки — то есть выбрать онлайн-папку было нельзя в
				// принципе. Локальный проект как читался с диска, так и читается.
				const result = (await listFolder(dirPath, [
					{ type: 'folders', ext: [] },
					{ type: 'files', ext: [] },
				])) as { folders: string[]; files: string[] };
				const folders: FsItem[] = (result?.folders ?? []).map((name) => ({ name, isDir: true }));
				const files: FsItem[] = (result?.files ?? []).map((name) => ({ name, isDir: false }));
				setItems([...folders, ...files]);
			} catch {
				setItems([]);
			}
		},
		[projectPath],
	);

	const handleSegmentClick = useCallback(
		async (segIndex: number, e: React.MouseEvent<HTMLElement>) => {
			e.stopPropagation();
			if (activeSegIndex === segIndex) {
				setActiveSegIndex(null);
				setAnchorEl(null);
				return;
			}
			setActiveSegIndex(segIndex);
			setAnchorEl(e.currentTarget);
			await loadItems(segments.slice(0, segIndex));
		},
		[activeSegIndex, loadItems, segments],
	);

	const handleAppendClick = useCallback(
		async (e: React.MouseEvent<HTMLElement>) => {
			e.stopPropagation();
			const nextIndex = segments.length;
			if (activeSegIndex === nextIndex) {
				setActiveSegIndex(null);
				setAnchorEl(null);
				return;
			}
			setActiveSegIndex(nextIndex);
			setAnchorEl(containerRef.current);
			await loadItems(segments);
		},
		[activeSegIndex, segments, loadItems],
	);

	// Единая запись значения (стейт + нода). Раньше этот блок лежал тремя копиями —
	// по одной на каждую ветку выбора, и флаг папки пришлось бы дублировать так же.
	const commitValue = useCallback(
		(newValue: string, isFolder: boolean) => {
			setValue(newValue);
			onChange?.(newValue);
			const nodeData = reactFlow.getNode(nodeId)?.data as CustomNodeData;
			if (!nodeData) return;
			const updatedProps = (nodeData.properties as Property[]).map((p) =>
				p.id === property.id ? { ...p, controlProps: { ...p.controlProps, value: newValue, isFolder } } : p,
			);
			reactFlow.updateNode(nodeId, (n) => ({ ...n, data: { ...n.data, properties: updatedProps } }));
			afterFlowCommit(() => handleNodePropertyChange(nodeId));
		},
		[nodeId, property.id, reactFlow, onChange, handleNodePropertyChange],
	);

	const handleSelectItem = useCallback(
		async (item: FsItem) => {
			if (activeSegIndex === null) return;

			if (item.name === CUSTOM_FILE || item.name === CUSTOM_FOLDER) {
				const pickFolder = item.name === CUSTOM_FOLDER;
				const paths = unwrap(
					pickFolder ? await commands.selectFolders({ multiSelect: false }) : await commands.selectFiles({ multiSelect: false }),
				);
				if (paths?.length) {
					// Диалог отдаёт абсолютный путь этой машины — если он внутри проекта,
					// сохраняем относительным (как при обычном browse), иначе граф не переживёт
					// перенос проекта на другую машину/диск.
					commitValue(toStoredPath(paths[0], projectPath ?? ''), pickFolder);
				}
				setActiveSegIndex(null);
				setAnchorEl(null);
				return;
			}

			const newSegs = [...segments.slice(0, activeSegIndex), item.name];
			commitValue(newSegs.join('/'), item.isDir);

			if (item.isDir) {
				await loadItems(newSegs);
				setActiveSegIndex(newSegs.length);
				setAnchorEl(containerRef.current);
				return;
			}

			setActiveSegIndex(null);
			setAnchorEl(null);
		},
		[activeSegIndex, segments, projectPath, commitValue, loadItems],
	);

	useEffect(() => {
		const handler = (e: MouseEvent) => {
			if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
				setActiveSegIndex(null);
				setAnchorEl(null);
			}
		};
		document.addEventListener('mousedown', handler);
		return () => document.removeEventListener('mousedown', handler);
	}, []);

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

	return (
		<div className='nodrag flex flex-col gap-1 px-3'>
			<div className='relative flex items-center gap-2'>
				{property.isInput && <InputHandle property={property} />}
				<PropertyLabelEditor label={controlProps?.label ?? ''} canRename={canRename} onSave={handleSaveLabel} />
				<TooltipOrDelete isDynamic={isDynamic} tooltip={tooltip} onDelete={handleDelete} property={property} />
			</div>

			{/* Закрытие — подложкой ниже и слушателем mousedown на документе, поэтому свои
			    закрытия Radix выключены. */}
			<Popover open={activeSegIndex !== null && Boolean(anchorEl)}>
				<PopoverAnchor asChild>
					<div
						ref={containerRef}
						onClick={handleAppendClick}
						className='flex min-h-8 cursor-pointer select-none flex-wrap items-center gap-0.5 rounded border border-foreground/10 bg-ws-control px-2 py-1'
					>
						{segments.length === 0 && <span className='pointer-events-none flex-1 text-sm text-ws-5'>Click to browse...</span>}

						{segments.map((seg, i) => {
							const isLast = i === segments.length - 1;
							const isActive = activeSegIndex === i;
							return (
								<div key={i} className='flex items-center gap-0.5'>
									{i > 0 && <ChevronRight size={12} className='shrink-0 text-ws-5' />}
									<div
										onClick={(e) => handleSegmentClick(i, e)}
										className={cn(
											'flex cursor-pointer items-center gap-1 rounded-sm px-1 py-px text-sm hover:bg-ws-hover hover:text-ws-1',
											isActive ? 'bg-ws-select/35 text-ws-1' : 'text-ws-2',
										)}
									>
										{isLast ? isFolderValue ? <Folder size={12} /> : <File size={12} /> : null}
										{seg}
									</div>
								</div>
							);
						})}

						{segments.length > 0 && isFolderValue && (
							<div onClick={(e) => e.stopPropagation()} className='flex items-center rounded-sm px-1 py-px text-ws-5'>
								<ChevronRight size={12} />
							</div>
						)}
					</div>
				</PopoverAnchor>

				{/* Backdrop — перехватывает клики и скролл канваса пока дропдаун открыт */}
				{activeSegIndex !== null && (
					<div
						onMouseDown={() => {
							setActiveSegIndex(null);
							setAnchorEl(null);
						}}
						onWheel={(e) => e.stopPropagation()}
						className='fixed inset-0 z-[1299]'
					/>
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
						className='nowheel max-h-[280px] w-full overflow-y-auto rounded-md border border-foreground/10 bg-popover text-popover-foreground'
						style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
					>
						{items.map((item) => {
							const ext = item.name.includes('.') ? item.name.split('.').pop()?.toLowerCase() : '';
							const typeColor = !item.isDir && ext ? fileTypes.find((ft) => ft.path.includes(ext))?.color : undefined;
							return (
								<div
									key={item.name}
									onMouseDown={(e) => {
										e.preventDefault();
										handleSelectItem(item);
									}}
									className='flex w-full cursor-pointer items-center gap-2 px-3 py-[3px] text-sm text-ws-2 hover:bg-ws-hover hover:text-ws-1'
								>
									{item.isDir ? (
										<Folder size={14} className='shrink-0 text-ws-3' />
									) : (
										// Цвет точки — цвет типа файла из словаря; без типа — нейтральный
										<span
											className={cn('h-2 w-2 shrink-0 rounded-full', !typeColor && 'bg-ws-4')}
											style={typeColor ? { backgroundColor: typeColor } : undefined}
										/>
									)}
									<span className='leading-snug'>{item.name}</span>
								</div>
							);
						})}
						{[
							{ name: CUSTOM_FILE, isDir: false },
							{ name: CUSTOM_FOLDER, isDir: true },
						].map((item) => (
							<div
								key={item.name}
								onMouseDown={(e) => {
									e.preventDefault();
									handleSelectItem(item);
								}}
								className='flex w-full cursor-pointer items-center px-3 py-[3px] text-sm italic leading-snug text-ws-3 hover:bg-ws-hover'
							>
								{item.name}
							</div>
						))}
					</div>
				</PopoverContent>
			</Popover>
		</div>
	);
}

export default memo(PathNavigator);
