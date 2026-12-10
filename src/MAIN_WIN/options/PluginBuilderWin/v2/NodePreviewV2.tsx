// Превью ноды v2 во вкладке «Нода»: описание → `uiNodeFromDescription` (как на холсте) → те же
// части NODE_WIN, что рисует превью вкладки полей v1 (NodeShell, NodeHeader, GenericProperty,
// Comment, OutputHandle, NodeResize). Стили холста — только внутри обёртки (NODE_WIN/utils/flowPreviewStyles.ts).
//
// Превью живое: элементы управления работают на ЛОКАЛЬНЫХ значениях (состояние React Flow
// превью). В node.ts они не попадают и сбрасываются при новой загрузке плагина или кнопкой.
// Новое описание (правка в панели) пересобирает ноду, но значения, которые человек поменял в
// превью, переносятся (если свойство с тем же id и видом осталось). Так видно, как по `showIf`
// появляются и пропадают строки. Выбор строки для настройки — клик по подписи или строке вне
// элемента управления; накладок поверх элементов нет.

import { Component, createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ReactFlow, ReactFlowProvider, applyNodeChanges, useNodesData, type Node, type NodeChange, type NodeProps } from '@xyflow/react';
import { AlertCircle, RotateCcw, Settings2 } from 'lucide-react';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { localText, type NodeDescription } from '@kit/plugin/contract';
import { fieldVisible, type FieldLike } from '@kit/plugin/fields';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { NodeContextProvider } from '@/NODE_WIN/hooks/useNodeContext';
import { Comment, GenericProperty, NodeHeader, NodeResize, NodeShell, OutputHandle } from '@/NODE_WIN/nodes/components';
import ModalPropertyHeader from '@/NODE_WIN/nodes/properties/ModalPropertyHeader';
import type { Property } from '@/NODE_WIN/definitions/types';
import { loadPluginManifest } from '@/PluginAPI/loader';
import { uiNodeFromDescription, type V2UINode } from '@/Utils/pluginNodeV2';
import { sameJson } from './model';
import { PREVIEW_SCOPE_CLASS, ensurePreviewStyles } from '@/NODE_WIN/utils/flowPreviewStyles';

const PREVIEW_NODE_ID = 'builder-v2-preview';

/** Значения свойств превью для условий показа: id → значение (у списка — первое, как в GenericProperty). */
export type PreviewValues = Record<string, unknown>;

interface PreviewContextValue {
	/** id свойств NODE_WIN, подсвеченных как выбранные. */
	selectedPropIds: readonly string[];
	/** Клик по строке (id свойства) или по шапке (null — нода). */
	onPick: (propId: string | null) => void;
}

const PreviewContext = createContext<PreviewContextValue>({ selectedPropIds: [], onPick: () => {} });

/** Элементы управления: клик по ним — работа с превью, а не выбор строки. */
const CONTROLS =
	'input,textarea,select,button,a,label[for],[role="button"],[role="combobox"],[role="slider"],[role="checkbox"],[role="switch"],[role="listbox"],[role="option"],[role="menuitem"],[contenteditable="true"],.react-flow__handle,.monaco-editor';

/** Клик выбирает строку: внутри самой строки (не из портала меню/окна) и не по элементу управления. */
function isPickClick(e: React.MouseEvent): boolean {
	const target = e.target as HTMLElement | null;
	if (!target || !(e.currentTarget as HTMLElement).contains(target)) return false;
	return !target.closest(CONTROLS);
}

/** Значение для условий — как `conditionValue` в GenericProperty. */
function conditionValue(p: Property): unknown {
	const value = (p.controlProps as { value?: unknown } | undefined)?.value;
	return Array.isArray(value) ? value[0] : value;
}

// ── Окно плагина (`kind: 'window'`) ─────────────────────────────────────────

/**
 * Окно открывается тем же PluginWindowProperty, что на холсте, — но его берут из собранной
 * линии в distr-plugins. Сборки (или окна в ней) нет — вместо невнятной ошибки загрузки
 * кнопка объясняет, что делать. Проверка повторяется по нажатию (после «Build & Load»).
 */
function PreviewWindowProperty({ property }: { property: Property }) {
	const { pluginId, pluginVersion } = property.controlProps as { pluginId: string; pluginVersion: string };
	const [state, setState] = useState<'checking' | 'ok' | 'missing' | 'nowindow'>('checking');
	const [hint, setHint] = useState(false);
	// Условие показа — как у ConditionalProperty (GenericProperty): пока окна нет, рисуем замену сами.
	const node = useNodesData(useNodeContext());
	const all = ((node?.data as { properties?: Property[] } | undefined)?.properties ?? []) as Property[];
	const visible =
		!property.showIf ||
		fieldVisible(
			{ id: property.id, showIf: property.showIf },
			Object.fromEntries(all.map((p) => [p.id, conditionValue(p)])),
			all.filter((p) => p.showIf).map((p): FieldLike => ({ id: p.id, showIf: p.showIf })),
		);

	const check = useCallback(async () => {
		try {
			const m = await loadPluginManifest(pluginId, pluginVersion);
			setState(m.apiVersion === 2 && m.files?.window === true ? 'ok' : 'nowindow');
		} catch {
			setState('missing');
		}
	}, [pluginId, pluginVersion]);

	useEffect(() => {
		void check();
	}, [check]);

	if (state === 'ok') return <GenericProperty property={property} />;
	if (!visible) return null;
	return (
		<div className='nodrag flex flex-col gap-1 px-3'>
			<ModalPropertyHeader property={property} />
			<Button
				variant='outline'
				size='sm'
				onClick={() => {
					setHint(true);
					void check();
				}}
				className='h-8 justify-start bg-transparent px-2.5 text-base'
			>
				<Settings2 size={16} strokeWidth={1.5} />
				Настроить
			</Button>
			{hint && state !== 'checking' && (
				<span className='text-xs text-warning'>
					Окно берётся из сборки {pluginId}@{pluginVersion} (distr-plugins){state === 'missing' ? ' — её нет' : ' — в ней нет window.js'}: соберите плагин (Build &amp; Load).
				</span>
			)}
		</div>
	);
}

function PreviewProperty({ property }: { property: Property }) {
	return property.controlType === 'pluginWindow' ? <PreviewWindowProperty property={property} /> : <GenericProperty property={property} />;
}

// ── Нода ─────────────────────────────────────────────────────────────────────

function PreviewNodeInner(props: NodeProps) {
	const properties = (props.data.properties as Property[]) ?? [];
	const { selectedPropIds, onPick } = useContext(PreviewContext);

	return (
		<NodeContextProvider nodeId={props.id}>
			<NodeShell nodeId={props.id} sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
				<div onClick={(e) => isPickClick(e) && onPick(null)} title='Клик по заголовку — настройки ноды'>
					<NodeHeader />
				</div>

				{properties.map((p, i) => (
					<div
						key={`${i}:${p.id}`}
						data-prop-id={p.id}
						onClick={(e) => isPickClick(e) && onPick(p.id)}
						className={cn(
							'relative border-l-[3px]',
							selectedPropIds.includes(p.id) ? 'border-l-primary bg-primary/10' : 'border-l-transparent hover:bg-white/[0.025]',
						)}
					>
						<PreviewProperty property={p} />
					</div>
				))}
				{properties.length === 0 && <div className='p-6 text-center text-[0.6875rem] text-ws-4'>Нет входов и полей</div>}

				<Comment />

				<div className='nodrag output-handlers'>
					<OutputHandle />
				</div>

				<NodeResize followSkin />
			</NodeShell>
		</NodeContextProvider>
	);
}

const PreviewNode = memo(PreviewNodeInner);
const PREVIEW_NODE_TYPES = { builderV2Node: PreviewNode };

function toFlowNode(ui: V2UINode, desc: NodeDescription, width?: number): Node {
	return {
		id: PREVIEW_NODE_ID,
		type: 'builderV2Node',
		position: { x: 40, y: 30 },
		width: width ?? ui.width,
		height: ui.height,
		data: {
			...ui.data,
			isUnique: true, // без кнопки удаления в шапке
			isValid: true, // цвет шапки и выхода — как у готовой ноды
			// Версия в шапке, как на холсте; справка — из правимого описания, а не из сборки.
			pluginId: desc.id,
			pluginVersion: desc.line,
			pluginInfo: {
				title: localText(desc.title, 'en'),
				description: localText(desc.description, 'ru'),
				note: 'Номер версии — поле version на вкладке plugin.json.',
			},
		},
		selected: false,
		draggable: false,
		deletable: false,
	};
}

type UIProp = V2UINode['data']['properties'][number];

/**
 * Перенос значений превью в пересобранную ноду: только то, что человек поменял (значение
 * отличается от умолчания прошлой сборки), и только у свойства с тем же id и видом.
 * Остальное — новое умолчание из описания.
 */
function carryValues(next: Node, old: Node | undefined, oldBuilt: V2UINode | undefined): Node {
	if (!old || !oldBuilt) return next;
	const oldProps = (old.data.properties as UIProp[]) ?? [];
	const oldDefaults = new Map(oldBuilt.data.properties.map((p) => [p.id, p]));
	const props = (next.data.properties as UIProp[]).map((p) => {
		const cur = oldProps.find((o) => o.id === p.id && o.controlType === p.controlType);
		const def = oldDefaults.get(p.id);
		if (!cur || !def || def.controlType !== p.controlType) return p;
		const value = (cur.controlProps as { value?: unknown }).value;
		if (sameJson(value, (def.controlProps as { value?: unknown }).value)) return p;
		return { ...p, controlProps: { ...p.controlProps, value } };
	});
	return { ...next, data: { ...next.data, properties: props } };
}

/** Ловушка ошибок рендера превью: неудачная правка не роняет конструктор. Сброс — при новой правке. */
class PreviewBoundary extends Component<{ resetKey: unknown; children: ReactNode }, { error: string | null }> {
	state = { error: null as string | null };
	static getDerivedStateFromError(e: unknown) {
		return { error: e instanceof Error ? e.message : String(e) };
	}
	componentDidUpdate(prev: { resetKey: unknown }) {
		if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
	}
	render() {
		if (this.state.error) return <div className='p-6 text-xs text-destructive'>Превью не нарисовалось: {this.state.error}</div>;
		return this.props.children;
	}
}

function PreviewCanvas({ ui, desc, resetToken, onValues }: { ui: V2UINode; desc: NodeDescription; resetToken: number; onValues: (values: PreviewValues) => void }) {
	const [nodes, setNodes] = useState<Node[]>(() => [toFlowNode(ui, desc)]);
	const nodesRef = useRef(nodes);
	nodesRef.current = nodes;
	const builtRef = useRef(ui);
	const resetRef = useRef(resetToken);

	// Новое описание — новая нода: ширину и значения, поменянные в превью, сохраняем.
	// Сброс — только умолчания описания.
	useEffect(() => {
		const old = nodesRef.current[0];
		const reset = resetRef.current !== resetToken;
		const oldBuilt = builtRef.current;
		resetRef.current = resetToken;
		builtRef.current = ui;
		const fresh = toFlowNode(ui, desc, old?.width);
		setNodes([reset ? fresh : carryValues(fresh, old, oldBuilt)]);
		// ui пересобирается из desc — вместе с ним меняется и desc.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ui, resetToken]);

	// Значения — наверх: по ним список строк помечает скрытые условием.
	useEffect(() => {
		const props = (nodes[0]?.data.properties as Property[] | undefined) ?? [];
		onValues(Object.fromEntries(props.map((p) => [p.id, conditionValue(p)])));
	}, [nodes, onValues]);

	const onNodesChange = useCallback((changes: NodeChange[]) => {
		// Без выделения (рамка холста не нужна); нода всегда «готова», как в превью v1 —
		// иначе правка значения без подключённых входов перекрашивала бы шапку.
		const relevant = changes.filter((c) => c.type !== 'select');
		if (!relevant.length) return;
		setNodes((nds) => applyNodeChanges(relevant, nds).map((n) => (n.data.isValid ? n : { ...n, data: { ...n.data, isValid: true } })));
	}, []);

	return (
		<ReactFlow
			nodes={nodes}
			edges={[]}
			nodeTypes={PREVIEW_NODE_TYPES}
			onNodesChange={onNodesChange}
			nodesDraggable={false}
			nodesConnectable={false}
			panOnDrag={false}
			panOnScroll
			zoomOnScroll={false}
			zoomOnPinch={false}
			zoomOnDoubleClick={false}
			proOptions={{ hideAttribution: true }}
			defaultViewport={{ x: 20, y: 20, zoom: 1 }}
			style={{ background: 'hsl(var(--ws-well))' }}
		/>
	);
}

export function NodePreviewV2({
	desc,
	colorType,
	cost,
	costUnit,
	selectedPropIds,
	onPick,
	onValues,
}: {
	desc: NodeDescription;
	colorType?: string;
	cost?: string;
	costUnit?: string;
	selectedPropIds: readonly string[];
	onPick: (propId: string | null) => void;
	onValues: (values: PreviewValues) => void;
}) {
	useLayoutEffect(ensurePreviewStyles, []);
	const [resetToken, setResetToken] = useState(0);

	const built = useMemo((): { ui: V2UINode; error?: undefined } | { ui?: undefined; error: string } => {
		try {
			return { ui: uiNodeFromDescription(desc, { colorType, cost, costUnit }) };
		} catch (e) {
			return { error: e instanceof Error ? e.message : String(e) };
		}
	}, [desc, colorType, cost, costUnit]);

	const ctx = useMemo(() => ({ selectedPropIds, onPick }), [selectedPropIds, onPick]);

	return (
		<div className='flex h-full min-w-0 flex-1 flex-col overflow-hidden'>
			<div className={cn(PREVIEW_SCOPE_CLASS, 'relative min-h-0 flex-1')}>
				<PreviewBoundary resetKey={desc}>
					{built.ui ? (
						<PreviewContext.Provider value={ctx}>
							<ReactFlowProvider>
								<PreviewCanvas ui={built.ui} desc={desc} resetToken={resetToken} onValues={onValues} />
							</ReactFlowProvider>
						</PreviewContext.Provider>
					) : (
						<div className='p-6 text-xs text-destructive'>Превью не построено: {built.error}</div>
					)}
				</PreviewBoundary>
			</div>
			<div className='flex shrink-0 items-center gap-1.5 border-t border-border bg-ws-panel px-3 py-1'>
				{built.error && <AlertCircle className='h-3.5 w-3.5 text-destructive' />}
				<span className='min-w-0 truncate text-[0.6562rem] text-ws-4' title='Значения в превью — только для проверки, в node.ts не попадают; клик по подписи строки — её настройки'>Значения в превью — только для проверки, в node.ts не попадают; клик по подписи строки — её настройки</span>
				<Button variant='ghost' className='h-5 shrink-0 gap-1 px-1.5 text-[0.625rem] text-ws-3 [&_svg]:size-3' onClick={() => setResetToken((t) => t + 1)}>
					<RotateCcw />
					сбросить значения
				</Button>
				<span className='ml-auto shrink-0 font-mono text-[0.625rem] text-ws-4'>
					type: {desc.id} · line {desc.line}
				</span>
			</div>
		</div>
	);
}
