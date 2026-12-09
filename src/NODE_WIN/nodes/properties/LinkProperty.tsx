import { Property, CustomNodeData, isDynamicProperty } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useCascadeValidation } from '@/NODE_WIN/hooks/useCascadeValidation';
import { cn } from '@kit/ui/cn';
import { Input } from '@kit/ui/input';
import { useEdges, useNodesData, useReactFlow, useUpdateNodeInternals } from '@xyflow/react';
import { useEffect, useState, useRef, useCallback } from 'react';

import TooltipOrDelete from './TooltipOrDelete';
import { CustomNode } from '@/NODE_WIN/definitions/types';
import InputHandle from '../components/InputHandle';
import { afterFlowCommit } from '@/NODE_WIN/utils/afterFlowCommit';

export default function LinkProperty({ property }: { property: Property }) {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const updateNodeInternals = useUpdateNodeInternals();
	const edges = useEdges();
	const { handleEdgeRemoval, handleNodePropertyChange } = useCascadeValidation();

	// Раньше тут было голое useNodes() — широкая подписка на любое изменение в любой ноде.
	// Плюс useEffect ниже не имел `nodes` в deps, так что подписка работала впустую
	// (re-render без обновления label). Теперь — точечная подписка на source-ноду,
	// и sourceData в deps useEffect, чтобы label корректно обновлялся при изменении источника.
	const incomingEdge = edges.find((e) => e.target === nodeId && e.targetHandle === property.id);
	const sourceData = useNodesData(incomingEdge?.source ?? '');

	const [label, setLabel] = useState('');

	// --- editLabel state ---
	const editLabel = property.controlType === 'link' ? ((property.controlProps as any).editLabel ?? false) : false;
	const tooltip = property.controlProps?.tooltip ?? '';

	// Свойство добавлено пользователем через «+» → своя подсказка + корзина
	const isDynamic = isDynamicProperty(property);

	const [isEditingLabel, setIsEditingLabel] = useState(false);
	const [labelValue, setLabelValue] = useState(property.controlProps?.label ?? '');
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		const edge = edges.find((e) => e.target === nodeId && e.targetHandle === property.id);

		if (!edge) {
			setLabel('');
			return;
		}

		const sourceNode = reactFlow.getNode(edge.source) as CustomNode;
		if (!sourceNode?.data?.computedOutput) {
			setLabel('');
			return;
		}

		const computedOutput = sourceNode.data.computedOutput as Record<string, { value: any; type: string }>;
		const sourceProperty = computedOutput[edge.sourceHandle ?? ''];
		if (!sourceProperty) {
			setLabel('');
			return;
		}

		const displayValue = sourceProperty.value || sourceProperty.type || '';
		setLabel(Array.isArray(displayValue) ? displayValue.join(', ') : String(displayValue));
	}, [edges, sourceData, nodeId, property.id, reactFlow]);

	// Сохраняем label в node data
	const saveLabel = useCallback(
		(newLabel: string) => {
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;
				const updatedProperties = nodeData.properties.map((p) => {
					if (p.id !== property.id) return p;
					return {
						...p,
						controlProps: { ...p.controlProps, label: newLabel },
					};
				});
				return { ...node, data: { ...nodeData, properties: updatedProperties } };
			});
		},
		[nodeId, property.id, reactFlow],
	);

	// Удаляем этот динамический компонент и все его входящие edges
	const handleDelete = useCallback(() => {
		// 1. Находим все входящие edges на этот handle
		const incomingEdges = reactFlow.getEdges().filter((e) => e.target === nodeId && e.targetHandle === property.id);

		// 2. Удаляем edges из reactFlow
		if (incomingEdges.length > 0) {
			reactFlow.setEdges((eds) => eds.filter((e) => !(e.target === nodeId && e.targetHandle === property.id)));
		}

		// 3. Удаляем property из ноды
		reactFlow.updateNode(nodeId, (node) => {
			const nodeData = node.data as CustomNodeData;
			const updatedProperties = nodeData.properties.filter((p) => p.id !== property.id) as Property[];
			return { ...node, data: { ...nodeData, properties: updatedProperties } };
		});

		// 4. Каскадная валидация и обновление internals
		afterFlowCommit(() => {
			incomingEdges.forEach((edge) => handleEdgeRemoval(edge));
			handleNodePropertyChange(nodeId);
			updateNodeInternals(nodeId);
		});
	}, [nodeId, property.id, reactFlow, handleEdgeRemoval, handleNodePropertyChange, updateNodeInternals]);

	const handleLabelDoubleClick = () => {
		if (!editLabel) return;
		setIsEditingLabel(true);
		setTimeout(() => inputRef.current?.focus(), 0);
	};

	const handleLabelBlur = () => {
		setIsEditingLabel(false);
		saveLabel(labelValue);
	};

	const handleLabelKeyDown = (e: React.KeyboardEvent) => {
		if (e.key === 'Enter') {
			setIsEditingLabel(false);
			saveLabel(labelValue);
		}
		if (e.key === 'Escape') {
			setIsEditingLabel(false);
			setLabelValue(property.controlProps?.label ?? '');
		}
	};

	return (
		<div className='nodrag flex flex-col px-3'>
			<div className='relative flex flex-row items-center gap-2'>
				{property.isInput && <InputHandle property={property} />}

				{isEditingLabel ? (
					<Input
						ref={inputRef}
						value={labelValue}
						onChange={(e) => setLabelValue(e.target.value)}
						onBlur={handleLabelBlur}
						onKeyDown={handleLabelKeyDown}
						className='nodrag h-auto min-w-0 flex-1 px-0 py-0 text-sm md:text-sm'
					/>
				) : (
					// Подпись — тот же вид, что у остальных свойств (PropertyLabelEditor).
					<span
						className={cn(
							'nodrag min-w-0 flex-1 truncate text-[0.6875rem] font-semibold uppercase tracking-[0.09em] text-ws-3',
							editLabel ? 'cursor-text border-b border-dashed border-transparent hover:border-ws-3' : 'cursor-default',
						)}
						onDoubleClick={handleLabelDoubleClick}
					>
						{labelValue}
					</span>
				)}

				{/* Общий трейлинг: своя подсказка + корзина у динамического, tooltip у статического. */}
				<TooltipOrDelete isDynamic={isDynamic} tooltip={tooltip} onDelete={handleDelete} property={property} />
			</div>

			<p className='text-xs'>{label || '...'}</p>
		</div>
	);
}
