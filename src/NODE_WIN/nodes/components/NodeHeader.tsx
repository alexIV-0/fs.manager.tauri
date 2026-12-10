import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useCascadeValidation } from '@/NODE_WIN/hooks/useCascadeValidation';
import { complimentColor } from '@/NODE_WIN/utils/complimentColor';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { defGray } from '@/Store/Color/grayColor';
import { Button } from '@kit/ui/button';
import { cn } from '@kit/ui/cn';
import { useNodesData, useReactFlow } from '@xyflow/react';
import { Power, X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';

import { NodeName } from './NodeName';
import { NodePluginInfo, type PluginInfoOverride } from './NodePluginInfo';
import NodeFinalFlag, { useFinalState } from './NodeFinalFlag';
import NodeEncodeSettings from './NodeEncodeSettings';
import NodeTestRun from './NodeTestRun';
import { afterFlowCommit } from '@/NODE_WIN/utils/afterFlowCommit';

// Нода переключаема, если не unique (или явно disablable) — та же логика,
// что и для показа кнопки Power в шапке.
const isToggleable = (n: { data: any }) => !n.data.isUnique || n.data.disablable;

// Кнопки-иконки шапки: цвет — инлайн (контрастный к цвету шапки), притушены до наведения.
// Без фона на hover, без нажатия-масштаба; фокус — обводкой, не кольцом (кольцо = тень,
// а тени внутри ноды гасит node-win.css). Размер иконки задаёт сама иконка.
const HEADER_ICON_BUTTON =
	'h-[26px] w-[26px] rounded-full p-0 opacity-55 hover:bg-transparent hover:opacity-100 active:scale-100 disabled:opacity-30 focus-visible:outline focus-visible:outline-1 focus-visible:outline-current [&_svg]:size-auto';

function NodeHeader() {
	const nodeId = useNodeContext();
	const node = useNodesData(nodeId) as any;

	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const defColor = colorTypes.default as string;
	const [backgroundColor, setBackgroundColor] = useState<string>(defColor);

	const textColor = complimentColor(backgroundColor);

	const { hasOutgoing, isFinal } = useFinalState(nodeId);

	const { deleteElements, getNodes, setNodes, setEdges } = useReactFlow();
	const { handleNodePropertyChange } = useCascadeValidation();

	const handleRemove = useCallback(() => {
		deleteElements({ nodes: [{ id: nodeId }] });
	}, [nodeId, deleteElements]);

	const isDisabled = !!node.data.disabled;

	const handleToggleDisabled = useCallback(
		(e: React.MouseEvent) => {
			// stopPropagation чтобы клик не доходил до react-flow и не селектил ноду
			e.stopPropagation();
			const newDisabled = !isDisabled;

			// Если кликнутая нода входит в мультивыделение — применяем одно и то же
			// целевое состояние (задаётся кликнутой нодой) ко ВСЕМ выделенным
			// переключаемым нодам, даже если они уже в этом состоянии. Иначе —
			// действуем только на кликнутую.
			const selectedToggleable = getNodes().filter((n) => n.selected && isToggleable(n));
			const clickedIsSelected = selectedToggleable.some((n) => n.id === nodeId);
			const targetIds =
				clickedIsSelected && selectedToggleable.length > 1 ? selectedToggleable.map((n) => n.id) : [nodeId];
			const targetSet = new Set(targetIds);

			setNodes((nodes) =>
				nodes.map((n) =>
					targetSet.has(n.id)
						? {
								...n,
								data: newDisabled
									? { ...n.data, disabled: true, isValid: false, computedOutput: null }
									: { ...n.data, disabled: false },
							}
						: n,
				),
			);

			// Флипаем active на всех edges, связанных с target-нодами.
			setEdges((edges) => {
				if (newDisabled) {
					// Disable: все edges target-нод → inactive.
					return edges.map((edge) =>
						targetSet.has(edge.source) || targetSet.has(edge.target)
							? { ...edge, data: { ...(edge.data as any), active: false } }
							: edge,
					);
				}
				// Enable: пытаемся активировать edges. Если target-слот уже занят
				// другим активным коннектором (замена) — оставляем неактивным.
				// Это conservative conflict avoidance; явный resolver — этап 4.
				const occupiedSlots = new Set<string>();
				for (const edge of edges) {
					const isOurs = targetSet.has(edge.source) || targetSet.has(edge.target);
					const active = (edge.data as any)?.active !== false;
					if (!isOurs && active) {
						occupiedSlots.add(`${edge.target}::${edge.targetHandle ?? ''}`);
					}
				}
				return edges.map((edge) => {
					const isOurs = targetSet.has(edge.source) || targetSet.has(edge.target);
					if (!isOurs) return edge;
					const slot = `${edge.target}::${edge.targetHandle ?? ''}`;
					if (occupiedSlots.has(slot)) {
						return { ...edge, data: { ...(edge.data as any), active: false } };
					}
					occupiedSlots.add(slot);
					return { ...edge, data: { ...(edge.data as any), active: true } };
				});
			});

			// Ждём коммита: иначе cascade прочитает stale node и normal-path
			// validateAndUpdateNode перезатрёт disabled:true (он спредит nodeData,
			// захваченный в начале функции, через ...nodeData).
			afterFlowCommit(() => {
				for (const id of targetIds) handleNodePropertyChange(id);
			});
		},
		[nodeId, isDisabled, getNodes, setNodes, setEdges, handleNodePropertyChange],
	);

	useEffect(() => {
		// ✅ Читаем isValid из node.data
		const nodeColorType = node.data.colorType;

		if (node.data.isValid && !isDisabled) {
			setBackgroundColor(colorTypes[nodeColorType] as string);
		} else {
			setBackgroundColor(defColor);
		}
	}, [node.data.isValid, node.data.colorType, colorTypes, defColor, isDisabled]);

	// Версия видна у каждой ноды плагина (раньше — только когда загружено несколько линий):
	// по клику на неё — справка о плагине, чтобы переименованную ноду можно было опознать.
	const pluginId = node.data?.pluginId as string | undefined;
	const pluginVersion = node.data?.pluginVersion as string | undefined;

	// Правый край шапки показывает финальность: зелёный (цвет main-нод) — результат витка,
	// серый — тупик, чей результат нигде не учитывается, однотонная шапка — нода отдаёт дальше
	// по ребру и финалом быть не может. Градиент СТАТИЧЕСКИЙ: любые transition/анимации внутри
	// ноды перекрашивают весь слой канваса и полотно мигает (см. NODE_WIN/CLAUDE.md).
	const headerBackground = useMemo(() => {
		if (hasOutgoing) return backgroundColor;
		const edgeColor = isFinal ? ((colorTypes.main as string) ?? backgroundColor) : defGray;
		// Переход короткий и завершается ДО правого края: дальше идёт сплошной edgeColor.
		// Если растягивать градиент до 100%, чистый цвет есть только в крайнем пикселе,
		// и серый на тёмных colorType не читается вовсе.
		return `linear-gradient(to right, ${backgroundColor} 0%, ${backgroundColor} 68%, ${edgeColor} 87%, ${edgeColor} 100%)`;
	}, [hasOutgoing, isFinal, backgroundColor, colorTypes.main]);

	return (
		<div
			className='flex flex-row items-center rounded-t-[14px] px-3.5 py-2.5'
			style={{ background: headerBackground, transition: 'none', color: textColor }}
		>
			{(!node.data.isUnique || (node.data as any).disablable) && (
				<Button
					variant='ghost'
					size='icon'
					onClick={handleToggleDisabled}
					className={cn(HEADER_ICON_BUTTON, '-ml-1 mr-1')}
					style={{ color: textColor }}
					title={isDisabled ? 'Включить ноду' : 'Выключить ноду'}
				>
					<Power size={16} strokeWidth={2} />
				</Button>
			)}
			<NodeName />
			<span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center' }}>
				<NodeTestRun textColor={textColor} />
			</span>
			{/* Версия справа — после запуска, перед «финальной»; по клику — справка о плагине. */}
			{pluginId && pluginVersion && (
				<NodePluginInfo
					pluginId={pluginId}
					pluginVersion={pluginVersion}
					label={String(node.data.label ?? '')}
					textColor={textColor}
					override={(node.data as { pluginInfo?: PluginInfoOverride }).pluginInfo}
				/>
			)}
			<NodeFinalFlag textColor={textColor} />
			<NodeEncodeSettings textColor={textColor} />
			{node.data.isUnique ? null : (
				<Button variant='ghost' size='icon' onClick={handleRemove} className={HEADER_ICON_BUTTON} style={{ color: textColor }}>
					<X />
				</Button>
			)}
		</div>
	);
}

export default memo(NodeHeader);
