// ModalPropertyHeader — шапка строки «модального» свойства: имя слева, трейлинг справа.
//
// Модальные контролы (`EXPOSABLE_MODAL_CONTROL_TYPES`: titleSettings, overlaySettings,
// videoAdjustment, keying, convertSettings, collectScheme) устроены одинаково — имя,
// под ним кнопка «Open … Settings», а всё значение это JSON из отдельного окна.
// Шапку каждый из шести рисовал сам, и они разъехались: у трёх подсказки не было
// вообще (при том что автор её в `ui.json` написал — текст просто не доходил до
// экрана), у трёх она была только на чтение, и ни один не давал переименовать
// параметр. Теперь шапка одна на всех и ведёт себя как у обычных свойств.
//
// Переименование и своя подсказка нужны здесь ровно затем же, зачем простым
// контролам: авторский текст в `ui.json` написан для того, кто собирает граф, а
// клиенту на сайте параметр надо назвать его словами. Ключ при этом не трогается —
// у свойства из `ui.json` ключ всегда `id`, label только показывается.

import { useCallback } from 'react';
import { Stack } from '@mui/material';
import { useReactFlow, useUpdateNodeInternals } from '@xyflow/react';
import { CustomNodeData, Property, isDynamicProperty, isPropertyTextEditable } from '@/NODE_WIN/definitions/types';
import { useNodeContext } from '@/NODE_WIN/hooks/useNodeContext';
import { useCascadeValidation } from '@/NODE_WIN/hooks/useCascadeValidation';
import { afterFlowCommit } from '@/NODE_WIN/utils/afterFlowCommit';
import InputHandle from '../components/InputHandle';
import PropertyLabelEditor from './PropertyLabelEditor';
import TooltipOrDelete from './TooltipOrDelete';

interface ModalPropertyHeaderProps {
	property: Property;
}

export default function ModalPropertyHeader({ property }: ModalPropertyHeaderProps) {
	const nodeId = useNodeContext();
	const reactFlow = useReactFlow();
	const updateNodeInternals = useUpdateNodeInternals();
	const { handleEdgeRemoval, handleNodePropertyChange } = useCascadeValidation();

	const controlProps = property.controlProps as { label?: string; tooltip?: string } | undefined;
	const canRename = isPropertyTextEditable(property);
	const isDynamic = isDynamicProperty(property);
	const tooltip = controlProps?.tooltip ?? '';

	const handleSaveLabel = useCallback(
		(newLabel: string) => {
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;
				const properties = nodeData.properties.map((p) =>
					p.id === property.id ? { ...p, controlProps: { ...p.controlProps, label: newLabel } } : p,
				) as Property[];
				return { ...node, data: { ...nodeData, properties } };
			});
		},
		[nodeId, property.id, reactFlow],
	);

	// Через «+» модальный контрол не добавить (см. `AddNewPropertyButton`), значит
	// `isDynamic` у него false и корзины не будет. Удаление всё равно реализовано
	// честно: `TooltipOrDelete` решает показ сам, и заглушка здесь молча сломалась
	// бы ровно в тот день, когда набор добавляемых типов расширят.
	const handleDelete = useCallback(() => {
		const incomingEdges = reactFlow.getEdges().filter((e) => e.target === nodeId && e.targetHandle === property.id);
		if (incomingEdges.length > 0) {
			reactFlow.setEdges((eds) => eds.filter((e) => !(e.target === nodeId && e.targetHandle === property.id)));
		}

		reactFlow.updateNode(nodeId, (node) => {
			const nodeData = node.data as CustomNodeData;
			const properties = nodeData.properties.filter((p) => p.id !== property.id) as Property[];
			return { ...node, data: { ...nodeData, properties } };
		});

		afterFlowCommit(() => {
			incomingEdges.forEach((edge) => handleEdgeRemoval(edge));
			handleNodePropertyChange(nodeId);
			updateNodeInternals(nodeId);
		});
	}, [nodeId, property.id, reactFlow, handleEdgeRemoval, handleNodePropertyChange, updateNodeInternals]);

	return (
		// `position: relative` — якорь для InputHandle, он позиционируется абсолютно.
		<Stack direction='row' alignItems='center' position='relative' gap={1}>
			{property.isInput && <InputHandle property={property} />}

			<PropertyLabelEditor label={controlProps?.label ?? ''} canRename={canRename} onSave={handleSaveLabel} />

			{/* Галочка «на сайт» приходит отсюда же — своей у компонентов больше нет. */}
			<TooltipOrDelete isDynamic={isDynamic} tooltip={tooltip} onDelete={handleDelete} property={property} />
		</Stack>
	);
}
