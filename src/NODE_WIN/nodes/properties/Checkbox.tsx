import { CheckboxProperty, CustomNodeData, Property, isDynamicProperty, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useCascadeValidation } from '@/NODE_WIN/hooks/useCascadeValidation';
import { colorTypes_store } from '@/Store/Color/colorTypes_store';
import { cn } from '@kit/ui/cn';
import { Check } from 'lucide-react';
import { useReactFlow, useUpdateNodeInternals } from '@xyflow/react';
import { useState, useCallback } from 'react';
import InputHandle from '../components/InputHandle';
import PropertyLabelEditor from './PropertyLabelEditor';
import TooltipOrDelete from './TooltipOrDelete';
import { afterFlowCommit } from '@/NODE_WIN/utils/afterFlowCommit';

interface CheckboxPropertyProps {
	property: CheckboxProperty;
	onChange?: (e: React.ChangeEvent<HTMLInputElement>, checked: boolean) => void;
}

export default function CheckboxPropertyComponent({ property, onChange }: CheckboxPropertyProps) {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const updateNodeInternals = useUpdateNodeInternals();
	const colorTypes = colorTypes_store((s) => s.colorTypes);
	const { handleEdgeRemoval, handleNodePropertyChange } = useCascadeValidation();

	const { controlProps } = property;
	const initialValue = controlProps?.value ?? false;
	const [checked, setChecked] = useState<boolean>(Boolean(initialValue));

	// Переименование: динамическим — как было, «сайтовым» контролам — новое (см. isPropertyTextEditable)
	const canRename = isPropertyTextEditable(property);
	const tooltip = controlProps?.tooltip ?? '';
	const isDynamic = isDynamicProperty(property);

	// Сохраняем label в node data
	const handleSaveLabel = useCallback(
		(newLabel: string) => {
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;
				const updatedProperties = nodeData.properties.map((p) => {
					if (p.id !== property.id) return p;
					return { ...p, controlProps: { ...p.controlProps, label: newLabel } };
				});
				return { ...node, data: { ...nodeData, properties: updatedProperties } };
			});
		},
		[nodeId, property.id, reactFlow],
	);

	// Удаляем этот динамический компонент
	const handleDelete = useCallback(() => {
		const incomingEdges = reactFlow.getEdges().filter((e) => e.target === nodeId && e.targetHandle === property.id);

		if (incomingEdges.length > 0) {
			reactFlow.setEdges((eds) => eds.filter((e) => !(e.target === nodeId && e.targetHandle === property.id)));
		}

		reactFlow.updateNode(nodeId, (node) => {
			const nodeData = node.data as CustomNodeData;
			const updatedProperties = nodeData.properties.filter((p) => p.id !== property.id) as Property[];
			return { ...node, data: { ...nodeData, properties: updatedProperties } };
		});

		afterFlowCommit(() => {
			incomingEdges.forEach((edge) => handleEdgeRemoval(edge));
			handleNodePropertyChange(nodeId);
			updateNodeInternals(nodeId);
		});
	}, [nodeId, property.id, reactFlow, handleEdgeRemoval, handleNodePropertyChange, updateNodeInternals]);

	const handleChange = (e: React.ChangeEvent<HTMLInputElement>, newChecked: boolean) => {
		setChecked(newChecked);
		onChange?.(e, newChecked);
	};

	return (
		<div className='nodrag relative flex flex-row items-center px-3' style={{ color: colorTypes.default as string }}>
			{property.isInput && <InputHandle property={property} />}

			<PropertyLabelEditor label={controlProps?.label ?? ''} canRename={canRename} onSave={handleSaveLabel} />

			{/* Нативный input в виде чекбокса kit/ui: onChange свойства отдаёт ChangeEvent, а
			    радиксовый Checkbox события не даёт. Галочка — поверх, видна при checked. */}
			<span className={cn('relative mx-2 inline-flex h-4 w-4 shrink-0', !isDynamic && 'ml-auto')}>
				<input
					type='checkbox'
					checked={checked}
					onChange={(e) => handleChange(e, e.target.checked)}
					className='peer h-4 w-4 shrink-0 cursor-pointer appearance-none rounded-sm border border-primary checked:bg-primary focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ring'
				/>
				<Check className='pointer-events-none absolute inset-0 hidden h-4 w-4 text-primary-foreground peer-checked:block' />
			</span>

			<TooltipOrDelete isDynamic={isDynamic} tooltip={tooltip} onDelete={handleDelete} property={property} />
		</div>
	);
}
