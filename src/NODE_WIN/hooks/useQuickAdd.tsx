import { useCallback, useEffect, useRef, useState } from 'react';
import { Node, useReactFlow } from '@xyflow/react';
import { nanoid } from 'nanoid';
import { findAddableDefinition } from '../definitions';
import { Property } from '../definitions/types';
import { isValueValid } from '../utils/validation';
import { getPropertyValueAndType } from '../utils/getPropertyData';
import { initialOutputType } from '@/NODE_WIN/utils/selectedTypeOf';
import { findSingletonDuplicate } from '../utils/singletonGuard';
import { useNodeWarning_store } from '@/Store/Node/useNodeWarning_store';
import { useNodeQuickAdd_store } from '@/Store/Node/useNodeQuickAdd_store';
import type { FinalConnectionState } from '@xyflow/react';
import type { QuickAddMode } from '../layout/QuickAddModal';
import { acceptsTypes, outputTypesOf } from '@/NODE_WIN/utils/selectedTypeOf';
import { afterFlowCommit } from '@/NODE_WIN/utils/afterFlowCommit';
import { useConnection } from './useConnection';

const MODAL_W = 280;
const MODAL_H = 260;
/** Меню по группам (список до 320 + поиск, строка связи и подсказка) — выше. */
const MODAL_H_ALL = 420;
const MODAL_W_ALL = 440;

/** Связь, брошенная в пустоту: откуда она и какие типы несёт. */
type ConnectFrom = { source: string; sourceHandle: string; types: string[] };

function findParentLoopNode(nodes: Node[], position: { x: number; y: number }): Node | undefined {
	return nodes.find((node) => {
		if ((node.data as any)?.executionType !== 'loop') return false;
		const nodeX = node.position.x;
		const nodeY = node.position.y;
		const nodeW = node.measured?.width ?? (node as any).width ?? 600;
		const nodeH = node.measured?.height ?? (node as any).height ?? 400;
		return position.x >= nodeX && position.x <= nodeX + nodeW && position.y >= nodeY && position.y <= nodeY + nodeH;
	});
}

export function useQuickAdd() {
	const reactFlow = useReactFlow();
	const addUsed = useNodeQuickAdd_store((s) => s.addUsed);

	const { onConnect } = useConnection();
	const [open, setOpen] = useState(false);
	const [modalPos, setModalPos] = useState({ x: 0, y: 0 });
	const [mode, setMode] = useState<QuickAddMode>('recent');
	const [connectFrom, setConnectFrom] = useState<ConnectFrom | null>(null);
	const mouseScreenPosRef = useRef({ x: 0, y: 0 });
	const capturedScreenPosRef = useRef({ x: 0, y: 0 });

	/**
	 * Открыть меню в точке экрана; нода встанет в эту точку. Tab — недавние, меню по центру
	 * курсора (как было); правая кнопка и связь в пустоту — все ноды по группам, меню левым
	 * верхним углом в точке, как контекстное.
	 */
	const openAt = useCallback((screenPos: { x: number; y: number }, nextMode: QuickAddMode, from: ConnectFrom | null = null) => {
		capturedScreenPosRef.current = { ...screenPos };
		const { innerWidth, innerHeight } = window;
		// Меню в два уровня шире (группы + ноды, QuickAddModal w-[440px]).
		const width = nextMode === 'recent' ? MODAL_W : MODAL_W_ALL;
		let x = nextMode === 'recent' ? screenPos.x - MODAL_W / 2 : screenPos.x;
		let y = screenPos.y;
		if (x + width > innerWidth) x = innerWidth - width - 10;
		if (x < 0) x = 10;
		if (nextMode === 'recent') {
			if (y + MODAL_H > innerHeight) y = screenPos.y - MODAL_H;
		} else if (y + MODAL_H_ALL > innerHeight) {
			y = innerHeight - MODAL_H_ALL - 10;
		}
		if (y < 0) y = 0;
		setModalPos({ x, y });
		setMode(nextMode);
		setConnectFrom(from);
		setOpen(true);
	}, []);

	/** Правая кнопка по пустому холсту — все ноды по группам (как меню нод на сайте). */
	const openFromContextMenu = useCallback(
		(event: { preventDefault: () => void; clientX: number; clientY: number }) => {
			event.preventDefault();
			openAt({ x: event.clientX, y: event.clientY }, 'all');
		},
		[openAt],
	);

	/**
	 * Связь с выхода отпустили на пустом холсте — меню только с нодами, которые её примут;
	 * выбранная нода встаёт в точку и сразу соединяется (`addNodeToCanvas`). Связь со входа,
	 * на ноду или с хендлов Loop — как раньше, без меню.
	 */
	const onConnectEnd = useCallback(
		(event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
			if (state.isValid || state.toNode || !state.fromNode || !state.fromHandle) return;
			if (state.fromHandle.type !== 'source' || !state.fromHandle.id) return;
			const fromNode = reactFlow.getNode(state.fromNode.id);
			if (!fromNode || (fromNode.data as any)?.executionType === 'loop') return;
			// Отпустили на теле ноды (мимо входа) — это промах, а не «в пустоту»: меню не нужно.
			if ((event.target as Element | null)?.closest?.('.react-flow__node')) return;
			const point = 'changedTouches' in event ? event.changedTouches[0] : event;
			if (!point) return;
			const co = (fromNode.data as any)?.computedOutput as Record<string, { type?: unknown; types?: unknown }> | null | undefined;
			const types = outputTypesOf(co?.[state.fromHandle.id]);
			openAt({ x: point.clientX, y: point.clientY }, 'all', { source: fromNode.id, sourceHandle: state.fromHandle.id, types });
		},
		[openAt, reactFlow],
	);

	useEffect(() => {
		const onMouseMove = (e: MouseEvent) => {
			mouseScreenPosRef.current = { x: e.clientX, y: e.clientY };
		};
		window.addEventListener('mousemove', onMouseMove);
		return () => window.removeEventListener('mousemove', onMouseMove);
	}, []);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== 'Tab') return;
			if (open) {
				e.preventDefault();
				return;
			}
			const target = e.target as HTMLElement;
			const tag = target.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;

			e.preventDefault();
			openAt(mouseScreenPosRef.current, 'recent');
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	const addNodeToCanvas = useCallback(
		(defId: string) => {
			// Ищем по id (`type@version`), а не по type: при двух версиях одного плагина
			// поиск по type всегда возвращал первую, и выбрать вторую было нельзя.
			// Фолбэк по type — для списка недавних, он хранит именно тип. У плагина ставится
			// всегда последняя линия: тип старой линии из недавних ведёт на новую.
			const nodeReference = findAddableDefinition(defId);
			if (!nodeReference) return;

			// Нода-одиночка уже на холсте — второй такой во флоу быть не должно.
			// Модалку показываем ПОСЛЕ закрытия списка: иначе она откроется под ним.
			const duplicate = findSingletonDuplicate(reactFlow.getNodes(), nodeReference);
			if (duplicate) {
				const label = (nodeReference.data as { label?: string })?.label ?? nodeReference.type;
				setOpen(false);
				useNodeWarning_store
					.getState()
					.showWarning(`Нода «${label}» может быть во флоу только одна — она уже есть на холсте.`);
				return;
			}

			const nodeWidth = typeof nodeReference.width === 'number' ? nodeReference.width : 0;
			const screenPos = capturedScreenPosRef.current;

			const cursorFlowPos = reactFlow.screenToFlowPosition(screenPos);
			// От связи — левым краем (входы там) в точку отпускания; иначе — по центру курсора.
			const flowPosition = connectFrom
				? { x: cursorFlowPos.x + 8, y: cursorFlowPos.y - 60 }
				: { x: cursorFlowPos.x - nodeWidth / 2, y: cursorFlowPos.y - 18 };

			const allNodes = reactFlow.getNodes();
			const parentLoopNode = findParentLoopNode(allNodes, flowPosition);

			const newId = nanoid(5);
			const isValid = (nodeReference.data.properties as Property[]).filter((p) => p.required).every(isValueValid);

			let computedOutput = null;
			if (isValid) {
				const outputPropertyId = (nodeReference.data as any).output?.sourceProperty;
				if (outputPropertyId) {
					const outputProperty = (nodeReference.data.properties as Property[]).find((p) => p.id === outputPropertyId);
					if (outputProperty) {
						const { value, type } = getPropertyValueAndType(outputProperty);
						computedOutput = { [outputPropertyId]: { value, ...initialOutputType(type, nodeReference.data.properties as Property[], (nodeReference.data as any).output) } };
					}
				}
			}

			let position = flowPosition;
			let parentId: string | undefined;

			if (parentLoopNode) {
				position = {
					x: flowPosition.x - parentLoopNode.position.x,
					y: flowPosition.y - parentLoopNode.position.y,
				};
				parentId = parentLoopNode.id;
			}

			const newNode: Node = {
				...nodeReference,
				position,
				id: newId,
				// extent НЕ задаём: иначе ноду нельзя будет вытащить из Loop (onNodeDragStop отвяжет её сам).
				...(parentId ? { parentId } : {}),
				data: {
					...nodeReference.data,
					id: newId,
					isValid,
					computedOutput,
					disabled: false,
					pluginId: (nodeReference as any).pluginId,
					pluginVersion: (nodeReference as any).pluginVersion,
				},
			};

			reactFlow.setNodes((nodes) => [...nodes, newNode]);

			// Связь, брошенная в пустоту: соединяем с первым входом, который примет её типы.
			// После коммита ноды — onConnect читает её из стора.
			if (connectFrom) {
				const target = (nodeReference.data.properties as Property[]).find((p) => p.isInput && acceptsTypes(p.acceptedTypes, connectFrom.types));
				if (target) {
					const { source, sourceHandle } = connectFrom;
					afterFlowCommit(() => onConnect({ source, sourceHandle, target: newId, targetHandle: target.id }));
				}
			}

			addUsed({
				type: nodeReference.type as string,
				label: (nodeReference.data as any).label ?? nodeReference.type,
			});

			setOpen(false);
			setConnectFrom(null);
		},
		[reactFlow, addUsed, connectFrom, onConnect],
	);

	const close = useCallback(() => {
		setOpen(false);
		setConnectFrom(null);
	}, []);

	return { open, modalPos, mode, connectTypes: connectFrom?.types ?? null, addNodeToCanvas, close, openFromContextMenu, onConnectEnd };
}
