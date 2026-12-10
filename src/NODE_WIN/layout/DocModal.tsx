import { createContext, useContext, memo, useState, useMemo, useRef, useCallback, useEffect, useLayoutEffect } from 'react';
import { Badge } from '@kit/ui/badge';
import { Collapsible, CollapsibleContent } from '@kit/ui/collapsible';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Separator } from '@kit/ui/separator';
import { ToggleGroup, ToggleGroupItem } from '@kit/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@kit/ui/tooltip';
import { cn } from '@kit/ui/cn';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { ReactFlow, ReactFlowProvider, NodeProps, NodeChange, applyNodeChanges, Background, useReactFlow } from '@xyflow/react';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { getNodeDefinitions } from '@/NODE_WIN/definitions';
import { CustomNodeData, Property } from '@/NODE_WIN/definitions/types';
import { complimentColor } from '@/NODE_WIN/utils/complimentColor';
import { NodeContextProvider } from '@/NODE_WIN/hooks/useNodeContext';
import { Comment, GenericProperty, NodeHeader, NodeResize, NodeShell, OutputHandle } from '@/NODE_WIN/nodes/components';
import '@/NODE_WIN/nodes/index.css';
import SidebarAccordion from './SidebarAccordion';
import MyDivider from '@/components/myDivider';
import { inlineLayout } from '@/Utils/pluginNodeV2';
import { TooltipBody } from '@/NODE_WIN/nodes/properties/CustomTooltip';
import { PREVIEW_SCOPE_CLASS, ensurePreviewStyles } from '@/NODE_WIN/utils/flowPreviewStyles';

/** Detect if a string contains HTML tags */
function isHtml(s: string): boolean {
	return /<[a-z][^>]*>/i.test(s);
}

// ── DocContext ────────────────────────────────────────────────────────────────
// Shared context between DocGenericNode (inside mini ReactFlow) and DocModal

interface DocContextValue {
	activePropertyId: string | null;
	onPropertyClick: (id: string) => void;
}

const DocContext = createContext<DocContextValue>({
	activePropertyId: null,
	onPropertyClick: () => {},
});

const useDocContext = () => useContext(DocContext);

// ── DocGenericNode ────────────────────────────────────────────────────────────
// Same as GenericNode. Each property wrapper gets a data-prop-id attribute
// so DocMiniFlow can detect which property was clicked via onNodeClick +
// DOM traversal — without wrapping with onClick (which would block inner controls).

function DocGenericNodeInner(props: NodeProps) {
	const properties = props.data.properties as Property[];
	const { activePropertyId } = useDocContext();
	// Как на холсте (GenericNode): поле в строке другого (`inlineBefore`) — в его строке.
	const { rows, inlineOf } = useMemo(() => inlineLayout(properties), [properties]);

	return (
		<NodeContextProvider nodeId={props.id}>
			<NodeShell nodeId={props.id} sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
				<NodeHeader />
				{rows.map((property) => {
					const inline = inlineOf.get(property.id);
					// Описание поля «в строке» подсвечивает строку, где оно стоит.
					const active = activePropertyId === property.id || !!inline?.some((p) => p.id === activePropertyId);
					return (
						<div
							key={property.id}
							data-prop-id={property.id}
							data-inline-ids={inline?.map((p) => p.id).join(' ')}
							className={cn('relative', active ? 'bg-primary/10' : 'bg-transparent')}
						>
							{/* Полоска — как у выбранного описания справа (border-l-primary). */}
							{active && <span aria-hidden className='pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-primary' />}
							<GenericProperty property={property} inline={inline} />
						</div>
					);
				})}
				<Comment />
				<div className='nodrag output-handlers'>
					<OutputHandle />
				</div>
				{/* Высота — по содержимому, как на холсте. Без followSkin нода держала высоту из
				    определения (у v2 — прикидка по числу строк), содержимое вылезало за рамку,
				    а выход вставал посреди ноды. */}
				<NodeResize followSkin />
			</NodeShell>
		</NodeContextProvider>
	);
}

const DocGenericNode = memo(DocGenericNodeInner);

// ── DocSidebar ────────────────────────────────────────────────────────────────
// Left-side sidebar mirroring the main Sidebar behavior:
// resize by dragging right edge, ON/OFF/AUTO modes, same content.

type SidebarMode = 'on' | 'off' | 'auto';
const PEEK_W = 16;
const MIN_W = 160;
const MAX_W = 400;

interface DocSection {
	name: string;
	files: { name: string; fileName: string }[];
}

interface SelectedDoc {
	section: string;
	file: string;
}

interface DocSidebarProps {
	selectedNodeType: string | null;
	onNodeSelect: (type: string) => void;
	selectedDoc: SelectedDoc | null;
	onDocSelect: (section: string, file: string) => void;
}

/** Кнопка режима сайдбара — как в основном Sidebar. */
const MODE_ITEM =
	'h-6 min-w-0 rounded-none border-l border-border px-3 text-[0.6875rem] font-medium text-ws-3 first:border-l-0 hover:bg-ws-1/10 hover:text-ws-2 data-[state=on]:bg-ws-1/15 data-[state=on]:text-ws-1';

/**
 * Оформление документа из docs/ (ReactMarkdown без плагинов, как и было). Сброс Tailwind
 * снимает у заголовков размер, у списков маркеры — здесь они заданы явно.
 */
const DOC_CSS = `
.nw-doc { max-width: 820px; color: hsl(var(--ws-text-3)); font-size: 14px; line-height: 1.65; }
.nw-doc h1 { font-size: 24px; font-weight: 700; margin: 0 0 12px; color: hsl(var(--ws-text-1)); }
.nw-doc h2 { font-size: 19px; font-weight: 700; margin: 20px 0 8px; color: hsl(var(--ws-text-1)); }
.nw-doc h3 { font-size: 16px; font-weight: 600; margin: 16px 0 6px; color: hsl(var(--ws-text-1)); }
.nw-doc p { margin: 0 0 10px 0; }
.nw-doc ul, .nw-doc ol { padding-left: 24px; margin: 8px 0; }
.nw-doc ul { list-style: disc; }
.nw-doc ol { list-style: decimal; }
.nw-doc li { margin-bottom: 4px; }
.nw-doc li p { margin: 0; }
.nw-doc img { max-width: 100%; border-radius: 4px; display: block; margin: 12px 0; }
.nw-doc strong { color: hsl(var(--ws-text-1)); font-weight: 700; }
.nw-doc em { font-style: italic; }
.nw-doc code { background-color: hsl(var(--ws-panel)); padding: 1px 4px; border-radius: 4px; font-family: monospace; font-size: 12px; }
.nw-doc pre { background-color: hsl(var(--ws-panel)); padding: 12px; border-radius: 4px; overflow: auto; font-size: 12px; line-height: 1.5; }
.nw-doc blockquote { border-left: 3px solid hsl(var(--primary)); padding-left: 16px; margin: 10px 0; font-style: italic; }
.nw-doc a { color: hsl(var(--primary)); text-decoration: underline; }
`;

function DocSidebar({ selectedNodeType, onNodeSelect, selectedDoc, onDocSelect }: DocSidebarProps) {
	const [mode, setMode] = useState<SidebarMode>('on');
	const [width, setWidth] = useState(220);
	const [visible, setVisible] = useState(true);
	const [docSections, setDocSections] = useState<DocSection[]>([]);
	const [search, setSearch] = useState('');
	const [openDocGroups, setOpenDocGroups] = useState<Record<string, boolean>>(() => {
		try {
			const saved = localStorage.getItem('doc-sidebar-groups');
			return saved ? JSON.parse(saved) : {};
		} catch {
			return {};
		}
	});

	useEffect(() => {
		localStorage.setItem('doc-sidebar-groups', JSON.stringify(openDocGroups));
	}, [openDocGroups]);

	useEffect(() => {
		window.docs
			.list()
			.then((sections) => setDocSections(sections))
			.catch((err) => {
				console.error('[DocSidebar] Failed to load docs:', err);
				setDocSections([]);
			});
	}, []);

	// Filter doc sections by search (match section name or any file name)
	const filteredDocSections = useMemo(() => {
		const q = search.trim().toLowerCase();
		if (!q) return docSections;
		return docSections
			.map((section) => {
				const sectionMatches = section.name.toLowerCase().includes(q);
				const matchingFiles = section.files.filter((f) => f.name.toLowerCase().includes(q));
				if (sectionMatches) return section;
				if (matchingFiles.length > 0) return { ...section, files: matchingFiles };
				return null;
			})
			.filter((s): s is DocSection => s !== null);
	}, [docSections, search]);

	const isDocGroupOpen = (sectionName: string) => {
		if (search.trim()) return true;
		return openDocGroups[sectionName] ?? true;
	};

	const toggleDocGroup = (sectionName: string) => {
		setOpenDocGroups((prev) => ({ ...prev, [sectionName]: !isDocGroupOpen(sectionName) }));
	};

	// Resize by dragging right edge
	const isResizing = useRef(false);
	const startX = useRef(0);
	const startW = useRef(0);

	const onResizeStart = useCallback(
		(e: React.MouseEvent) => {
			isResizing.current = true;
			startX.current = e.clientX;
			startW.current = width;
			e.preventDefault();
		},
		[width],
	);

	useEffect(() => {
		const onMove = (e: MouseEvent) => {
			if (!isResizing.current) return;
			const delta = e.clientX - startX.current; // right-drag grows the left sidebar
			setWidth(Math.min(MAX_W, Math.max(MIN_W, startW.current + delta)));
		};
		const onUp = () => {
			isResizing.current = false;
		};
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', onUp);
		return () => {
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onUp);
		};
	}, []);

	// Mode effects
	useEffect(() => {
		if (mode === 'on') setVisible(true);
		if (mode === 'off') setVisible(false);
		if (mode === 'auto') setVisible(false);
	}, [mode]);

	const onPeekEnter = () => {
		if (mode === 'auto') setVisible(true);
	};
	const onPeekLeave = () => {
		if (mode === 'auto') setVisible(false);
	};
	const onPeekClick = () => {
		if (mode === 'off') setVisible((v) => !v);
	};

	return (
		<div
			onMouseEnter={onPeekEnter}
			onMouseLeave={onPeekLeave}
			className='relative flex h-full shrink-0 select-none flex-col overflow-hidden border-r border-border bg-ws-panel transition-[width] [transition-duration:250ms] [transition-timing-function:ease]'
			style={{ width: visible ? width : PEEK_W }}
		>
			{/* Content — hidden when collapsed */}
			{visible && (
				<>
					<div className='flex flex-1 flex-col overflow-auto pt-1'>
						{/* Поиск — общий для Programm и Nodes */}
						<div className='p-2'>
							<div className='relative'>
								<Search size={14} className='pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 text-muted-foreground' />
								<Input placeholder='Search...' value={search} onChange={(e) => setSearch(e.target.value)} className='h-7 pl-6 text-xs md:text-xs' />
							</div>
						</div>

						<MyDivider text='Programm' />
						{filteredDocSections.length === 0 ? (
							<div className='px-4 py-3 opacity-40'>
								<span className='text-xs italic'>{search.trim() ? 'Ничего не найдено' : 'Документация не найдена'}</span>
							</div>
						) : (
							<div className='flex flex-col gap-1 px-2 py-1'>
								{filteredDocSections.map((section) => {
									const open = isDocGroupOpen(section.name);
									return (
										<div key={section.name}>
											<div
												className='flex cursor-pointer select-none flex-row items-center gap-1 rounded border-l-[3px] border-primary bg-primary/20 px-2 py-[2.4px] text-primary hover:bg-primary/[0.33]'
												onClick={() => toggleDocGroup(section.name)}
											>
												{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
												<span className='text-[0.6875rem] font-semibold uppercase'>{section.name}</span>
												<span className='ml-auto text-[0.625rem] text-ws-2 opacity-50'>{section.files.length}</span>
											</div>

											<Collapsible open={open}>
												<CollapsibleContent>
													<div className='flex flex-col gap-[1.6px] py-[2.4px]'>
														{section.files.map((file) => {
															const isActive = selectedDoc?.section === section.name && selectedDoc?.file === file.fileName;
															return (
																<div
																	key={file.fileName}
																	onClick={() => onDocSelect(section.name, file.fileName)}
																	className={cn(
																		'cursor-pointer rounded border-l-2 px-3 py-1 text-xs transition-colors duration-150 hover:bg-ws-1/[0.04]',
																		isActive ? 'border-l-primary bg-ws-1/[0.06] text-ws-2' : 'border-l-transparent bg-transparent text-ws-3',
																	)}
																>
																	{file.name}
																</div>
															);
														})}
													</div>
												</CollapsibleContent>
											</Collapsible>
										</div>
									);
								})}
							</div>
						)}

						<MyDivider text='Nodes' />
						<div className='min-h-0 flex-1'>
							<SidebarAccordion onNodeClick={onNodeSelect} selectedNodeType={selectedNodeType} externalSearch={search} />
						</div>
					</div>

					{/* Mode buttons at bottom */}
					<div className='flex flex-col items-center border-t border-border py-2'>
						<ToggleGroup
							type='single'
							value={mode}
							onValueChange={(val) => {
								if (val) setMode(val as SidebarMode);
							}}
							className='gap-0 overflow-hidden rounded-md border border-border'
						>
							<Tooltip>
								<TooltipTrigger asChild>
									<ToggleGroupItem value='on' className={MODE_ITEM}>
										ON
									</ToggleGroupItem>
								</TooltipTrigger>
								<TooltipContent className='text-xs'>Always visible</TooltipContent>
							</Tooltip>
							<Tooltip>
								<TooltipTrigger asChild>
									<ToggleGroupItem value='off' className={MODE_ITEM}>
										OFF
									</ToggleGroupItem>
								</TooltipTrigger>
								<TooltipContent className='text-xs'>Hidden</TooltipContent>
							</Tooltip>
							<Tooltip>
								<TooltipTrigger asChild>
									<ToggleGroupItem value='auto' className={MODE_ITEM}>
										AUTO
									</ToggleGroupItem>
								</TooltipTrigger>
								<TooltipContent className='text-xs'>Show on hover</TooltipContent>
							</Tooltip>
						</ToggleGroup>
					</div>

					{/* Resize handle — right edge */}
					<div
						onMouseDown={onResizeStart}
						className='absolute bottom-0 right-0 top-0 z-10 w-[5px] cursor-ew-resize transition-colors hover:bg-ws-1/[0.08]'
					/>
				</>
			)}

			{/* Peek strip when hidden */}
			{!visible && (
				<div
					onClick={onPeekClick}
					className={cn(
						'absolute bottom-0 right-0 top-0 flex cursor-pointer items-center justify-center',
						"after:block after:h-10 after:w-[3px] after:rounded-[2px] after:bg-ws-1/[0.13] after:transition-colors after:content-[''] hover:after:bg-ws-1/30",
					)}
					style={{ width: PEEK_W }}
				/>
			)}
		</div>
	);
}

// ── DocDescriptionEntry ───────────────────────────────────────────────────────

interface DocDescriptionEntryProps {
	property: Property;
	isActive: boolean;
	entryRef: (el: HTMLDivElement | null) => void;
	/** Клик по описанию — выделить его и подсветить свойство на ноде. */
	onSelect: () => void;
}

function DocDescriptionEntry({ property, isActive, entryRef, onSelect }: DocDescriptionEntryProps) {
	const cp = (property as any).controlProps ?? {};
	const label: string = cp.label ?? property.id;
	const tooltip: string = cp.tooltip ?? '';

	return (
		<>
			<div
				ref={entryRef}
				onClick={(e) => {
					// Ссылка в описании ведёт по ссылке, а не выделяет.
					if ((e.target as HTMLElement).closest('a')) return;
					onSelect();
				}}
				className={cn(
					'scroll-mt-2 cursor-pointer border-l-[3px] px-4 py-3 transition-colors duration-300',
					isActive ? 'border-l-primary bg-ws-1/[0.06]' : 'border-l-transparent bg-transparent hover:bg-ws-1/[0.03]',
				)}
			>
				<p className='mb-1.5 text-sm font-semibold text-ws-2'>{label}</p>
				{tooltip ? (
					<div className='text-[0.8125rem] leading-[1.6] text-ws-4'>
						{isHtml(tooltip) ? (
							<div
								// eslint-disable-next-line react/no-danger
								dangerouslySetInnerHTML={{ __html: tooltip }}
								// Сброс Tailwind снимает маркеры списков и жирность — возвращаем.
								className='text-[0.8125rem] leading-[1.6] [&_b]:font-bold [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mb-1.5 [&_strong]:font-bold [&_ul]:list-disc [&_ul]:pl-6'
							/>
						) : (
							<ReactMarkdown
								components={{
									p: ({ node, ...props }) => <p className='mb-1.5' {...props} />,
									ul: ({ node, ...props }) => <ul className='my-1.5 list-disc pl-5' {...props} />,
									ol: ({ node, ...props }) => <ol className='my-1.5 list-decimal pl-5' {...props} />,
									li: ({ node, ...props }) => <li className='mb-1' {...props} />,
									strong: ({ node, ...props }) => <strong className='font-bold text-ws-1' {...props} />,
									em: ({ node, ...props }) => <em className='italic' {...props} />,
									code: ({ node, ...props }) => <code className='rounded bg-ws-panel px-1 py-px font-mono text-xs' {...props} />,
									blockquote: ({ node, ...props }) => <blockquote className='my-2 border-l-[3px] border-primary pl-3 italic' {...props} />,
									a: ({ node, ...props }) => <a className='text-primary underline' {...props} />,
									h1: ({ node, ...props }) => <h1 className='mb-1 mt-2 text-base font-bold' {...props} />,
									h2: ({ node, ...props }) => <h2 className='mb-1 mt-2 text-[0.9375rem] font-bold' {...props} />,
									h3: ({ node, ...props }) => <h3 className='mb-1 mt-1.5 text-sm font-semibold' {...props} />,
								}}
							>
								{tooltip}
							</ReactMarkdown>
						)}
					</div>
				) : (
					<span className='text-xs text-ws-4 opacity-50'>No description</span>
				)}
			</div>
			<Separator className='opacity-25' />
		</>
	);
}

// ── DocMiniFlow ───────────────────────────────────────────────────────────────
// Isolated mini ReactFlow that renders a single doc node.
// Wrapped in its own ReactFlowProvider so it doesn't interfere with main flow.

const DOC_VIEWPORT = { x: 20, y: 20, zoom: 1 };

interface DocMiniFlowProps {
	selectedNode: ReturnType<typeof getNodeDefinitions>[number];
	onWidthChange: (w: number) => void;
}

function DocMiniFlow({ selectedNode, onWidthChange }: DocMiniFlowProps) {
	const { onPropertyClick, activePropertyId } = useDocContext();
	const flowRef = useRef<HTMLDivElement>(null);
	const { getViewport, setViewport } = useReactFlow();

	// Выбрали описание справа, а свойство ноды за краем области — двигаем ноду по вертикали,
	// чтобы оно было видно. Выше начального положения не уводим: шапка не уезжает вниз.
	useEffect(() => {
		const box = flowRef.current;
		if (!activePropertyId || !box) return;
		const id = CSS.escape(activePropertyId);
		const el = box.querySelector<HTMLElement>(`[data-prop-id="${id}"], [data-inline-ids~="${id}"]`);
		if (!el) return;
		const area = box.getBoundingClientRect();
		const r = el.getBoundingClientRect();
		const pad = 20;
		let dy = 0;
		if (r.top < area.top + pad) dy = area.top + pad - r.top;
		else if (r.bottom > area.bottom - pad) dy = Math.max(area.bottom - pad - r.bottom, area.top + pad - r.top);
		if (!dy) return;
		const vp = getViewport();
		setViewport({ ...vp, y: Math.min(DOC_VIEWPORT.y, vp.y + dy) }, { duration: 200 });
	}, [activePropertyId, getViewport, setViewport]);

	const initialWidth = selectedNode.width ?? 350;
	const initialHeight = selectedNode.height ?? 400;

	const initialNodes = useMemo(
		() => [
			{
				id: 'doc-preview',
				type: selectedNode.type ?? 'description',
				position: { x: 0, y: 0 },
				width: initialWidth,
				height: initialHeight,
				data: {
					...(selectedNode.data as CustomNodeData),
					isValid: true, // colored header
					isUnique: true, // no delete button in header
				},
				selected: false,
				draggable: false,
				deletable: false,
			},
		],
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[selectedNode.type],
	);

	const [nodes, setNodes] = useState(initialNodes);

	useEffect(() => {
		setNodes(initialNodes);
	}, [initialNodes]);

	const onNodesChange = useCallback(
		(changes: NodeChange[]) => {
			setNodes((nds) => applyNodeChanges(changes, nds) as typeof nds);
			changes.forEach((c) => {
				if (c.type === 'dimensions' && (c as any).dimensions?.width) {
					onWidthChange((c as any).dimensions.width);
				}
			});
		},
		[onWidthChange],
	);

	// Walk up the DOM from click target to find [data-prop-id] attribute
	const handleNodeClick = useCallback(
		(event: React.MouseEvent) => {
			let el = event.target as HTMLElement | null;
			while (el) {
				const propId = el.dataset.propId;
				if (propId) {
					onPropertyClick(propId);
					break;
				}
				el = el.parentElement;
			}
		},
		[onPropertyClick],
	);

	// All node types → DocGenericNode
	const allDefinitions = getNodeDefinitions();
	const docNodeTypes = useMemo(() => {
		const types: Record<string, typeof DocGenericNode> = {};
		allDefinitions.forEach((n) => {
			if (n.type) types[n.type] = DocGenericNode;
		});
		return types;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	return (
		<ReactFlow
			ref={flowRef}
			nodes={nodes}
			edges={[]}
			nodeTypes={docNodeTypes}
			onNodesChange={onNodesChange}
			onNodeClick={handleNodeClick}
			nodesDraggable={false}
			panOnDrag={false}
			zoomOnScroll={false}
			zoomOnPinch={false}
			zoomOnDoubleClick={false}
			preventScrolling={false}
			proOptions={{ hideAttribution: true }}
			defaultViewport={DOC_VIEWPORT}
			style={{ background: 'hsl(var(--ws-control))' }}
			// Do NOT set elementsSelectable={false} — it adds pointer-events:none to nodes,
			// which blocks all clicks to inner property controls.
		/>
	);
}

// ── DocModal ──────────────────────────────────────────────────────────────────

interface DocModalProps {
	open: boolean;
	onClose: () => void;
}

function DocModal({ open, onClose }: DocModalProps) {
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	// Стили холста (React Flow + NODE_WIN) внутри обёртки мини-холста — те же, что у холста и
	// превью конструктора. В главном окне без них хендлеры квадратные (flowPreviewStyles.ts).
	useLayoutEffect(ensurePreviewStyles, []);

	const [selectedType, setSelectedType] = useState<string | null>(null);
	const [activePropertyId, setActivePropertyId] = useState<string | null>(null);
	const [selectedDoc, setSelectedDoc] = useState<SelectedDoc | null>(null);
	const [docContent, setDocContent] = useState<string>('');
	// Width of the mini ReactFlow container — tracks node resize
	const [canvasWidth, setCanvasWidth] = useState(370);

	// Refs to description entries for scroll-into-view
	const descRefs = useRef<Record<string, HTMLDivElement | null>>({});

	useEffect(() => {
		if (!open) {
			setSelectedType(null);
			setActivePropertyId(null);
			setSelectedDoc(null);
			setDocContent('');
		}
	}, [open]);

	useEffect(() => {
		if (!selectedDoc) {
			setDocContent('');
			return;
		}
		let cancelled = false;
		window.docs
			.read(selectedDoc.section, selectedDoc.file)
			.then((content) => {
				if (!cancelled) setDocContent(content);
			})
			.catch((err) => {
				console.error('[DocModal] Failed to read doc:', err);
				if (!cancelled) setDocContent(`_Не удалось загрузить: ${err?.message ?? 'unknown error'}_`);
			});
		return () => {
			cancelled = true;
		};
	}, [selectedDoc]);

	const nodes = getNodeDefinitions();

	const selectedNode = useMemo(() => (selectedType ? (nodes.find((n) => n.type === selectedType) ?? null) : null), [selectedType, nodes]);

	const selectedData = selectedNode?.data as CustomNodeData | undefined;
	// Описание плагина v2 (`description` в node.ts); у старых плагинов его нет — там описание в комментарии.
	const pluginDescription = ((selectedNode as { pluginDescription?: string } | null)?.pluginDescription ?? '').trim();
	const nodeColor = selectedData ? ((colorTypes[selectedData.colorType] as string) ?? (colorTypes.default as string)) : null;
	const nodeTc = nodeColor ? complimentColor(nodeColor) : '#fff';

	// Properties that have tooltip → shown in description panel
	const propertiesWithDesc = useMemo(() => (selectedData?.properties ?? []).filter((p) => !!(p as any).controlProps?.tooltip), [selectedData]);

	const handlePropertyClick = useCallback((propertyId: string) => {
		setActivePropertyId(propertyId);
		// Scroll description entry into view
		setTimeout(() => {
			descRefs.current[propertyId]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		}, 0);
	}, []);

	const handleNodeSelect = useCallback((type: string) => {
		setSelectedType(type);
		setActivePropertyId(null);
		setSelectedDoc(null);
		setCanvasWidth(370);
	}, []);

	const handleDocSelect = useCallback((section: string, file: string) => {
		setSelectedDoc({ section, file });
		setSelectedType(null);
		setActivePropertyId(null);
	}, []);

	const handleWidthChange = useCallback((w: number) => {
		setCanvasWidth(w + 40); // node width + padding
	}, []);

	const docContextValue = useMemo(() => ({ activePropertyId, onPropertyClick: handlePropertyClick }), [activePropertyId, handlePropertyClick]);

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
		>
			<DialogContent
				aria-describedby={undefined}
				showClose={false}
				className='flex h-[88vh] w-[96vw] max-w-none flex-row gap-0 overflow-hidden rounded-sm border-border bg-ws-panel p-0 sm:rounded-sm'
			>
				<DialogTitle className='sr-only'>Документация</DialogTitle>
				<style href='nw-doc-md' precedence='nw-prose'>
					{DOC_CSS}
				</style>

				{/* ── Left: sidebar ──────────────────────────────────────────── */}
				<DocSidebar selectedNodeType={selectedType} onNodeSelect={handleNodeSelect} selectedDoc={selectedDoc} onDocSelect={handleDocSelect} />

				{/* ── Right: content ─────────────────────────────────────────── */}
				<div className='flex min-w-0 flex-1 flex-col overflow-hidden'>
					{selectedDoc ? (
						<div className='flex-1 overflow-auto px-8 py-6'>
							<div className='nw-doc'>
								<ReactMarkdown>{docContent}</ReactMarkdown>
							</div>
						</div>
					) : !selectedNode ? (
						<div className='flex flex-1 items-center justify-center opacity-40'>
							<p className='text-sm'>Выберите документ или ноду слева</p>
						</div>
					) : (
						<>
							{/* Node info header */}
							<div className='shrink-0 border-b border-border px-5 py-3'>
								<div className={cn('flex flex-row items-center gap-3', pluginDescription || selectedData!.comment ? 'mb-1' : 'mb-0')}>
									{/* Цвет группы — из словаря (colorTypes_store) */}
									<div className='rounded px-3 py-[3.2px]' style={{ backgroundColor: nodeColor ?? 'transparent' }}>
										<span className='text-base font-bold leading-[1.3]' style={{ color: nodeTc }}>
											{selectedData!.label}
										</span>
									</div>
									<Badge
										variant='outline'
										className='h-5 border-border px-2 py-0 text-[0.65rem] font-normal text-ws-3'
										style={nodeColor ? { borderColor: nodeColor, color: nodeColor } : undefined}
									>
										{selectedData!.colorType}
									</Badge>
								</div>
								{/* Описание плагина v2 (поле description) — общее описание ноды, сверху. У старых
								    плагинов его нет: описание вшито в комментарий ниже. Отрисовка — как во
								    всплывающем окне версии в шапке ноды (TooltipBody: markdown и старый HTML). */}
								{pluginDescription && (
									<div className='mt-1 text-sm leading-normal text-ws-3'>
										<TooltipBody tooltip={pluginDescription} />
									</div>
								)}
								{selectedData!.comment && (
									<div
										className='mt-1 text-sm leading-normal text-ws-3 [&_em]:italic [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-1 [&_strong]:font-bold [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5'
										dangerouslySetInnerHTML={{ __html: selectedData!.comment }}
									/>
								)}
							</div>

							{/* Two-area row: node preview + descriptions (no visual separator) */}
							<DocContext.Provider value={docContextValue}>
								<div className='flex flex-1 overflow-hidden'>
									{/* Mini ReactFlow — width tracks node resize */}
									<div className={cn(PREVIEW_SCOPE_CLASS, 'shrink-0 overflow-hidden transition-[width] duration-100')} style={{ width: canvasWidth }}>
										{/* key — у каждой ноды свой холст: сдвиг к свойству у прошлой ноды не переезжает. */}
										<ReactFlowProvider key={selectedType ?? ''}>
											<DocMiniFlow selectedNode={selectedNode} onWidthChange={handleWidthChange} />
										</ReactFlowProvider>
									</div>

									{/* Descriptions — fills remaining width */}
									<div className='min-w-0 flex-1 overflow-auto'>
										{propertiesWithDesc.length === 0 ? (
											<div className='p-6 opacity-40'>
												<p className='text-sm'>No property descriptions available</p>
											</div>
										) : (
											propertiesWithDesc.map((property) => (
												<DocDescriptionEntry
													key={property.id}
													property={property}
													isActive={activePropertyId === property.id}
													// Справа — без прокрутки: описание уже перед глазами; ноду к свойству подвинет DocMiniFlow.
													onSelect={() => setActivePropertyId(property.id)}
													entryRef={(el) => {
														descRefs.current[property.id] = el;
													}}
												/>
											))
										)}
									</div>
								</div>
							</DocContext.Provider>
						</>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
}

export default memo(DocModal);
