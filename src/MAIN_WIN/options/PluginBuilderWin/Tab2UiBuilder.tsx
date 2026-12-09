// Вкладка полей (ui.json): мини-полотно React Flow с одной нодой, собранной из настоящих частей
// ноды NODE_WIN (NodeShell, NodeHeader, GenericProperty, Comment, OutputHandle, NodeResize) — как
// GenericNode, но свойства можно перетаскивать, выбирать и удалять. Слева — типы контролов,
// справа — настройки выбранного свойства или ноды и её JSON.
//
// Нода собрана ровно как GenericNode на холсте (включая NodeResize followSkin: высота — по
// содержимому, тянется только ширина), поэтому в превью она выглядит так же, как на полотне.

import { useState, useCallback, useRef, useEffect, memo, createContext, useContext } from 'react';
import { cn } from '@kit/ui/cn';
import type { UiJsonData, UiPropertyData } from './types';
import { makeDefaultProperty, validateUiJson } from './types';
import { SidebarComponentList } from './SidebarComponentList';
import { PropertySettingsPanel } from './PropertySettingsPanel';
import { NodeSettingsPanel } from './NodeSettingsPanel';
import { ComponentJsonEditor } from './ComponentJsonEditor';
import {
	DndContext,
	DragEndEvent,
	DragStartEvent,
	DragOverlay,
	closestCenter,
	PointerSensor,
	useSensor,
	useSensors,
	useDroppable,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ReactFlow, ReactFlowProvider, NodeProps, NodeChange, applyNodeChanges } from '@xyflow/react';
import { NodeContextProvider } from '@/NODE_WIN/hooks/useNodeContext';
import { Comment, GenericProperty, NodeHeader, NodeResize, NodeShell, OutputHandle } from '@/NODE_WIN/nodes/components';
import type { Property } from '@/NODE_WIN/definitions/types';
import { GripVertical, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const BUILD_NODE_ID = 'builder-preview';

// ─────────────────────────────────────────────────────────────────────────────
// Builder Context — shared between Tab2Inner and BuilderGenericNode
// ─────────────────────────────────────────────────────────────────────────────

interface BuilderContextValue {
	selectedPropId: string | null;
	setSelectedPropId: (id: string | null) => void;
	setPanelMode: (mode: 'types' | 'prop' | 'node') => void;
	deleteProperty: (id: string) => void;
	onChange: (uiJson: UiJsonData) => void;
}

const BuilderContext = createContext<BuilderContextValue>({
	selectedPropId: null,
	setSelectedPropId: () => {},
	setPanelMode: () => {},
	deleteProperty: () => {},
	onChange: () => {},
});

const useBuilderContext = () => useContext(BuilderContext);

// ─────────────────────────────────────────────────────────────────────────────
// BuilderPropertyWrapper — wraps real GenericProperty with sortable + selection
// ─────────────────────────────────────────────────────────────────────────────

function BuilderPropertyWrapper({ property }: { property: Property }) {
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: property.id });
	const { selectedPropId, setSelectedPropId, setPanelMode, deleteProperty } = useBuilderContext();
	const isSelected = selectedPropId === property.id;

	// Сдвиг при перетаскивании считает dnd-kit — в style.
	const style: React.CSSProperties = {
		transform: CSS.Transform.toString(transform),
		transition,
		opacity: isDragging ? 0.3 : 1,
	};

	const handleClick = useCallback(
		(e: React.MouseEvent) => {
			e.stopPropagation();
			if (isSelected) return;
			setSelectedPropId(property.id);
			setPanelMode('prop');
		},
		[isSelected, property.id, setSelectedPropId, setPanelMode],
	);

	return (
		<div
			ref={setNodeRef}
			style={style}
			data-prop-id={property.id}
			onClick={handleClick}
			className={cn(
				'nodrag relative cursor-pointer border-l-[3px]',
				isSelected ? 'border-l-primary bg-primary/10 hover:bg-primary/15' : 'border-l-transparent hover:bg-white/[0.025]',
			)}
		>
			{/* Ручка перетаскивания (левый край): видна при наведении на ноду */}
			<div
				{...attributes}
				{...listeners}
				className='absolute left-0 top-1/2 z-[2] -translate-y-1/2 cursor-grab p-0.5 opacity-0 hover:!opacity-70 [.react-flow__node:hover_&]:opacity-35'
			>
				<GripVertical size={20} />
			</div>

			{/* Удалить свойство (правый край) */}
			<button
				type='button'
				onClick={(e) => {
					e.stopPropagation();
					deleteProperty(property.id);
				}}
				className='absolute right-0.5 top-0.5 z-[2] rounded p-0.5 opacity-0 hover:!opacity-80 hover:text-destructive [.react-flow__node:hover_&]:opacity-20'
				aria-label='Удалить свойство'
			>
				<Trash2 size={16} />
			</button>

			{/* Настоящий GenericProperty */}
			<GenericProperty property={property} />
		</div>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// BuilderGenericNode — uses actual node components (same as GenericNode)
// ─────────────────────────────────────────────────────────────────────────────

function BuilderGenericNodeInner(props: NodeProps) {
	const properties = (props.data.properties as Property[]) ?? [];
	const { setNodeRef: setDropRef, isOver } = useDroppable({ id: 'builder-drop-zone' });

	return (
		<NodeContextProvider nodeId={props.id}>
			<NodeShell nodeId={props.id} sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
				<NodeHeader />

				<SortableContext items={properties.map((p) => p.id)} strategy={verticalListSortingStrategy}>
					<div ref={setDropRef} className={cn('min-h-10', isOver && 'outline-dashed outline-2 outline-primary [outline-offset:-2px]')}>
						{properties.map((p) => (
							<BuilderPropertyWrapper key={p.id} property={p} />
						))}
						{properties.length === 0 && (
							<div className='p-6 text-center text-[0.6875rem] text-ws-4'>Перетащите компонент из панели слева</div>
						)}
					</div>
				</SortableContext>

				<Comment />

				<div className='nodrag output-handlers'>
					<OutputHandle />
				</div>

				<NodeResize followSkin />
			</NodeShell>
		</NodeContextProvider>
	);
}

const BuilderGenericNode = memo(BuilderGenericNodeInner);

const BUILDER_NODE_TYPES: Record<string, typeof BuilderGenericNode> = {
	builderNode: BuilderGenericNode,
};

// ─────────────────────────────────────────────────────────────────────────────
// Helpers: convert between UiJsonData and ReactFlow node
// ─────────────────────────────────────────────────────────────────────────────

function uiJsonToNode(uiJson: UiJsonData) {
	return {
		id: BUILD_NODE_ID,
		type: 'builderNode' as const,
		position: { x: 40, y: 40 },
		width: uiJson.width,
		height: uiJson.height,
		data: {
			...uiJson.data,
			isUnique: true, // hides delete button in NodeHeader
			isValid: true, // always valid in builder so color is applied
		},
		selected: false,
		draggable: false,
		deletable: false,
	};
}

function nodeToUiJson(node: any, baseUiJson: UiJsonData): UiJsonData {
	const d = node.data ?? {};
	return {
		...baseUiJson,
		width: node.width ?? node.measured?.width ?? baseUiJson.width,
		height: node.height ?? node.measured?.height ?? baseUiJson.height,
		data: {
			label: d.label ?? baseUiJson.data.label,
			colorType: d.colorType ?? baseUiJson.data.colorType,
			comment: d.comment ?? baseUiJson.data.comment,
			properties: (d.properties ?? baseUiJson.data.properties) as UiPropertyData[],
			output: d.output ?? baseUiJson.data.output,
			isValid: d.isValid ?? baseUiJson.data.isValid,
		},
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab2Inner — lives inside ReactFlowProvider, uses CONTROLLED state
// ─────────────────────────────────────────────────────────────────────────────

interface Tab2InnerProps {
	initialUiJson: UiJsonData;
	onDragEndRef: React.MutableRefObject<((e: DragEndEvent) => void) | null>;
	onSyncRef: React.MutableRefObject<(() => UiJsonData) | null>;
	rightPanelWidth: number;
	onChange: (uiJson: UiJsonData) => void;
}

function Tab2Inner({ initialUiJson, onDragEndRef, onSyncRef, rightPanelWidth, onChange }: Tab2InnerProps) {
	// ── Controlled ReactFlow nodes state (same pattern as DocModal) ──
	const [nodes, setNodes] = useState(() => [uiJsonToNode(initialUiJson)]);

	const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
	const [panelMode, setPanelMode] = useState<'types' | 'prop' | 'node'>('types');
	const uiJsonRef = useRef(initialUiJson);

	// ── Resizable JSON editor pane (bottom of right panel) ──
	const [jsonHeight, setJsonHeight] = useState(300);
	const isJsonResizing = useRef(false);
	const startJY = useRef(0);
	const startJH = useRef(0);
	const onJsonResizeStart = useCallback(
		(e: React.MouseEvent) => {
			isJsonResizing.current = true;
			startJY.current = e.clientY;
			startJH.current = jsonHeight;
			e.preventDefault();
		},
		[jsonHeight],
	);
	useEffect(() => {
		const onMove = (e: MouseEvent) => {
			if (!isJsonResizing.current) return;
			const delta = startJY.current - e.clientY; // drag up → taller editor
			setJsonHeight(Math.min(700, Math.max(120, startJH.current + delta)));
		};
		const onUp = () => {
			isJsonResizing.current = false;
		};
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', onUp);
		return () => {
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onUp);
		};
	}, []);

	// ── Handle ReactFlow node changes (resize, etc.) ──
	const onNodesChange = useCallback((changes: NodeChange[]) => {
		setNodes((nds) => applyNodeChanges(changes, nds) as typeof nds);
	}, []);

	// ── Sync back: extract uiJson from node state ──
	useEffect(() => {
		onSyncRef.current = () => {
			const node = nodes[0];
			if (!node) return uiJsonRef.current;
			return nodeToUiJson(node, uiJsonRef.current);
		};
	});

	// ── DnD end handler (bridge from DndContext outside ReactFlowProvider) ──
	useEffect(() => {
		onDragEndRef.current = (event: DragEndEvent) => {
			const { active, over } = event;
			if (!over) return;
			const activeId = String(active.id);
			const overId = String(over.id);

			if (activeId.startsWith('template-')) {
				// Drop from sidebar → add new property
				const controlType = active.data.current?.controlType as string;
				if (!controlType) return;
				let newPropId: string | null = null;
				setNodes((nds) =>
					nds.map((n) => {
						if (n.id !== BUILD_NODE_ID) return n;
						const existingIds = ((n.data as any).properties as UiPropertyData[]).map((p) => p.id);
						const newProp = makeDefaultProperty(controlType, existingIds);
						newPropId = newProp.id;
						const props = [...((n.data as any).properties as UiPropertyData[])];
						if (overId !== 'builder-drop-zone') {
							const idx = props.findIndex((p) => p.id === overId);
							if (idx >= 0) props.splice(idx, 0, newProp);
							else props.push(newProp);
						} else {
							props.push(newProp);
						}
						return { ...n, data: { ...n.data, properties: props } };
					}),
				);
				if (newPropId) {
					setSelectedPropId(newPropId);
					setPanelMode('prop');
				}
			} else if (activeId !== overId) {
				// Reorder properties within node
				setNodes((nds) =>
					nds.map((n) => {
						if (n.id !== BUILD_NODE_ID) return n;
						const props = (n.data as any).properties as UiPropertyData[];
						const oldIdx = props.findIndex((p) => p.id === activeId);
						const newIdx = props.findIndex((p) => p.id === overId);
						if (oldIdx < 0 || newIdx < 0) return n;
						return { ...n, data: { ...n.data, properties: arrayMove(props, oldIdx, newIdx) } };
					}),
				);
			}
		};
	});

	// ── Delete property ──
	const deleteProperty = useCallback(
		(id: string) => {
			setNodes((nds) =>
				nds.map((n) => {
					if (n.id !== BUILD_NODE_ID) return n;
					return {
						...n,
						data: {
							...n.data,
							properties: ((n.data as any).properties as UiPropertyData[]).filter((p) => p.id !== id),
						},
					};
				}),
			);
			if (selectedPropId === id) {
				setSelectedPropId(null);
				setPanelMode('types');
			}
		},
		[selectedPropId],
	);

	// ── Handle click on node background → show node settings ──
	const handleNodeClick = useCallback((_event: React.MouseEvent) => {
		// If a property wrapper was clicked, it handles it via stopPropagation
		// This fires only for node background clicks
		setSelectedPropId(null);
		setPanelMode('node');
	}, []);

	// ── Current node data ──
	const currentNode = nodes[0];
	const nodeData = currentNode?.data as any;
	const properties = (nodeData?.properties as UiPropertyData[]) ?? [];
	const selectedProp = selectedPropId ? properties.find((p) => p.id === selectedPropId) : null;

	// ── Build current uiJson for panels ──
	const currentUiJson: UiJsonData = currentNode ? nodeToUiJson(currentNode, uiJsonRef.current) : uiJsonRef.current;

	// ── Update property from right panel ──
	const updateProperty = useCallback(
		(updated: UiPropertyData) => {
			setNodes((nds) =>
				nds.map((n) => {
					if (n.id !== BUILD_NODE_ID) return n;
					const props = ((n.data as any).properties as UiPropertyData[]).map((p) => (p.id === selectedPropId ? updated : p));
					return { ...n, data: { ...n.data, properties: props } };
				}),
			);
			if (updated.id !== selectedPropId) setSelectedPropId(updated.id);
		},
		[selectedPropId],
	);

	// ── Update node data from NodeSettingsPanel ──
	const updateUiJson = useCallback((newUiJson: UiJsonData) => {
		uiJsonRef.current = newUiJson;
		setNodes((nds) =>
			nds.map((n) => {
				if (n.id !== BUILD_NODE_ID) return n;
				return {
					...n,
					width: newUiJson.width,
					height: newUiJson.height,
					data: {
						...n.data,
						label: newUiJson.data.label,
						colorType: newUiJson.data.colorType,
						comment: newUiJson.data.comment,
						output: newUiJson.data.output,
						properties: newUiJson.data.properties, // let raw-JSON edits reach the node
						isValid: true, // always valid in builder so color is applied
					},
				};
			}),
		);
	}, []);

	// ── Sync nodes back to parent on every change ──
	useEffect(() => {
		const current = onSyncRef.current?.();
		if (current) onChange(current);
	}, [nodes, onChange, onSyncRef]);

	// ── Validation ─
	const validationErrors = validateUiJson(currentUiJson);
	const isValid = validationErrors.length === 0;

	return (
		<BuilderContext.Provider value={{ selectedPropId, setSelectedPropId, setPanelMode, deleteProperty, onChange }}>
			<div className='flex h-full min-w-0 flex-1 overflow-hidden'>
				{/* ── Центр: полотно ── */}
				<div className='flex min-w-0 flex-1 flex-col overflow-hidden'>
					<div className='relative flex-1'>
						<ReactFlow
							nodes={nodes}
							edges={[]}
							nodeTypes={BUILDER_NODE_TYPES}
							onNodesChange={onNodesChange}
							onNodeClick={handleNodeClick}
							nodesDraggable={false}
							panOnDrag={false}
							zoomOnScroll={false}
							zoomOnPinch={false}
							zoomOnDoubleClick={false}
							preventScrolling={false}
							proOptions={{ hideAttribution: true }}
							defaultViewport={{ x: 20, y: 20, zoom: 1 }}
							style={{ background: 'hsl(var(--ws-well))' }}
							// Do NOT set elementsSelectable={false} — it adds pointer-events:none to nodes
						/>
					</div>

					{/* Строка проверки */}
					<div className='flex shrink-0 items-center gap-1.5 border-t border-border bg-ws-panel px-3 py-1'>
						{isValid ? (
							<>
								<CheckCircle2 className='h-3.5 w-3.5 text-success' />
								<span className='text-[0.6562rem] text-success'>Нода валидна</span>
							</>
						) : (
							<>
								<AlertCircle className='h-3.5 w-3.5 text-destructive' />
								<span className='text-[0.6562rem] text-destructive'>{validationErrors.join(' · ')}</span>
							</>
						)}
						<span className='ml-auto font-mono text-[0.625rem] text-ws-4'>
							type: {currentUiJson.type} · {currentUiJson.width}×{currentUiJson.height}
						</span>
					</div>
				</div>

				{/* ── Справа: настройки ── */}
				<div className='flex shrink-0 flex-col overflow-hidden border-l border-border bg-ws-panel' style={{ width: rightPanelWidth }}>
					{panelMode === 'types' || (panelMode === 'prop' && !selectedProp) ? (
						<div className='p-6 text-center text-[0.6875rem] text-ws-4'>
							Кликни на ноду для настроек
							<br />
							или на свойство для редактирования
						</div>
					) : (
						<>
							{/* Верх: поля */}
							<div className='flex min-h-0 flex-1 flex-col'>
								{panelMode === 'prop' && selectedProp ? (
									<PropertySettingsPanel
										property={selectedProp}
										outputSourceId={nodeData?.output?.sourceProperty}
										allPropertyIds={properties.map((p) => p.id)}
										onChange={updateProperty}
										onClose={() => {
											setSelectedPropId(null);
											setPanelMode('types');
										}}
									/>
								) : (
									<NodeSettingsPanel uiJson={currentUiJson} onChange={updateUiJson} onClose={() => setPanelMode('types')} />
								)}
							</div>

							{/* Разделитель по высоте */}
							<div onMouseDown={onJsonResizeStart} className='h-[5px] shrink-0 cursor-ns-resize bg-border transition-colors hover:bg-primary' />

							{/* Низ: JSON выбранного */}
							<div className='min-h-0 shrink-0' style={{ height: jsonHeight }}>
								{panelMode === 'node' ? (
									<ComponentJsonEditor editorKey='node' value={currentUiJson} onValidChange={updateUiJson} />
								) : (
									<ComponentJsonEditor editorKey={`prop:${selectedProp!.id}`} value={selectedProp} onValidChange={updateProperty} />
								)}
							</div>
						</>
					)}
				</div>
			</div>
		</BuilderContext.Provider>
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab2UiBuilder — DndContext wrapper + sidebar + ReactFlowProvider
// ─────────────────────────────────────────────────────────────────────────────

interface Tab2Props {
	uiJson: UiJsonData;
	onChange: (uiJson: UiJsonData) => void;
}

export function Tab2UiBuilder({ uiJson, onChange }: Tab2Props) {
	const [activeDragId, setActiveDragId] = useState<string | null>(null);

	// Refs that bridge DndContext ↔ ReactFlowProvider
	const onDragEndRef = useRef<((e: DragEndEvent) => void) | null>(null);
	const onSyncRef = useRef<(() => UiJsonData) | null>(null);

	// DnD
	const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
	const handleDragStart = (event: DragStartEvent) => setActiveDragId(String(event.active.id));
	const handleDragEnd = (event: DragEndEvent) => {
		setActiveDragId(null);
		onDragEndRef.current?.(event);
		// Sync after DnD
		setTimeout(() => {
			const current = onSyncRef.current?.();
			if (current) onChange(current);
		}, 50);
	};

	// Resizable right panel
	const [rightPanelWidth, setRightPanelWidth] = useState(420);
	const isResizing = useRef(false);
	const startRX = useRef(0);
	const startRW = useRef(0);

	const onResizeStart = useCallback(
		(e: React.MouseEvent) => {
			isResizing.current = true;
			startRX.current = e.clientX;
			startRW.current = rightPanelWidth;
			e.preventDefault();
		},
		[rightPanelWidth],
	);

	useEffect(() => {
		const onMove = (e: MouseEvent) => {
			if (!isResizing.current) return;
			const delta = startRX.current - e.clientX;
			setRightPanelWidth(Math.min(600, Math.max(240, startRW.current + delta)));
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

	return (
		<DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
			<div className='relative flex h-full overflow-hidden'>
				{/* ── Слева: типы контролов ── */}
				<div className='flex w-[200px] shrink-0 flex-col overflow-hidden border-r border-border bg-ws-panel'>
					<SidebarComponentList />
				</div>

				{/* ── Центр + справа: внутри ReactFlowProvider ── */}
				<ReactFlowProvider>
					<Tab2Inner
						initialUiJson={uiJson}
						onDragEndRef={onDragEndRef}
						onSyncRef={onSyncRef}
						rightPanelWidth={rightPanelWidth}
						onChange={onChange}
					/>
				</ReactFlowProvider>

				{/* ── Ручка ширины правой панели (поверх) ── */}
				<div
					onMouseDown={onResizeStart}
					className='absolute bottom-0 top-0 z-10 w-1.5 cursor-ew-resize transition-colors hover:bg-white/5'
					style={{ right: rightPanelWidth - 3 }}
				/>
			</div>

			{/* DragOverlay */}
			<DragOverlay>
				{activeDragId?.startsWith('template-') && (
					<div className='rounded border border-primary/30 bg-ws-raised px-3 py-1 text-xs font-medium text-primary'>
						+ {activeDragId.replace('template-', '')}
					</div>
				)}
			</DragOverlay>
		</DndContext>
	);
}
