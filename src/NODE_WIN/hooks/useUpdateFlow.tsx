import { useReactFlow } from '@xyflow/react';
import { useCallback } from 'react';
import { CustomNodeData, Property } from '../definitions/types';
import { isValueValid } from '../utils/validation';
import { getPropertyValueAndType } from '../utils/getPropertyData';
import { selectedTypeOf } from '../utils/selectedTypeOf';

export const useUpdateFlow = () => {
	const reactFlow = useReactFlow();

	const updateNodeProperty = useCallback(
		(nodeId: string, propertyId: string, value: any) => {
			// Обновляем ноду
			reactFlow.updateNode(nodeId, (node) => {
				const nodeData = node.data as CustomNodeData;

				// Обновляем конкретное property
				const nodeProperties = nodeData.properties.map((p) => {
					if (p.id !== propertyId) return p;
					return { ...p, controlProps: { ...p.controlProps, value } };
				}) as Property[];

				// Проверяем валидность ноды
				const isValid = nodeProperties.filter((p) => p.required).every(isValueValid);

				// Получаем output property
				const outputPropertyId = nodeData.output?.sourceProperty;
				const outputProperty = outputPropertyId ? nodeProperties.find((p) => p.id === outputPropertyId) : null;

				// ✅ Вычисляем computedOutput
				let computedOutput: Record<string, { value: any; type: any }> | null = null;
				if (isValid && outputProperty) {
					const data = getPropertyValueAndType(outputProperty);
					// Тип выхода — по тем же правилам, что в useCascadeValidation: иначе правка любого
					// поля затирала тип, и проверка связи (validateConnection) отклоняла коннект.
					// link + accepted: тип приходит от ноды на входе, а не из значения (это путь файла).
					if (outputProperty.controlType === 'link' && outputProperty.outputType === 'accepted') {
						const edge = reactFlow.getEdges().find((e) => e.target === nodeId && e.targetHandle === outputProperty.id);
						const source = edge ? (reactFlow.getNode(edge.source)?.data as CustomNodeData | undefined) : undefined;
						const sourceType = (source?.computedOutput as Record<string, { type: any }> | null)?.[edge?.sourceHandle ?? '']?.type;
						if (sourceType) data.type = Array.isArray(sourceType) ? sourceType[0] : sourceType;
					}
					// Тип выхода задан отдельным свойством (Array works: фильтр по типу файла).
					const typeOverride = selectedTypeOf(nodeProperties, nodeData.output?.typeFromProperty);
					if (typeOverride) data.type = typeOverride;
					computedOutput = { [outputPropertyId as string]: data };
				}

				return {
					...node,
					data: {
						...nodeData,
						properties: nodeProperties,
						isValid,
						computedOutput, // ✅ Записываем в node.data
					},
				};
			});
		},
		[reactFlow],
	);

	return { updateNodeProperty };
};
